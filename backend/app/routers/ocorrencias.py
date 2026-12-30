"""Ocorrências, com autorização e autoria verificadas no servidor.

Uma ocorrência nunca é alterada nem apagada (trigger na BD). Corrigir (RF45)
cria uma versão nova que aponta para a anterior em retifica_id; a listagem
mostra a versão em vigor e traz as anteriores.
"""
from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import OcorrenciaCorrigir, OcorrenciaCriar
from app.services.permissoes_visitas import (
    exigir_execucao_visita, exigir_execucao_volta,
    LEITURA_VISITA_SQL, LEITURA_VOLTA_SQL,
)

router = APIRouter(prefix="/ocorrencias", tags=["ocorrencias"])


@router.get("/tipos")
def listar_tipos(conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    return conn.execute("""
        SELECT id, codigo, designacao, visibilidade_padrao
        FROM tipo_ocorrencia WHERE ativo ORDER BY designacao
    """).fetchall()


def _texto_obrigatorio(texto: str) -> str:
    texto = texto.strip()
    if not texto:
        raise HTTPException(400, "Escreva o conteúdo da ocorrência.")
    return texto


def _validar_minutos(tipo_codigo: str, minutos: int | None) -> None:
    if tipo_codigo == "ATRASO":
        if minutos is None or not 1 <= minutos <= 32767:
            raise HTTPException(400, "Indique um atraso positivo em minutos.")
    elif minutos is not None:
        raise HTTPException(400, "Os minutos de atraso só se aplicam a ocorrências de atraso.")


@router.post("", status_code=201)
def criar(dados: OcorrenciaCriar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    if (dados.volta_id is None) == (dados.visita_id is None):
        raise HTTPException(400, "Indica exatamente um de volta_id ou visita_id.")
    if dados.visita_id is not None:
        exigir_execucao_visita(conn, utilizador, dados.visita_id, ocorrencia=True)
    else:
        # Mantém ocorrências gerais separadas das ocorrências de uma visita;
        # também não permite ao coordenador usar esta rota como alternativa.
        exigir_execucao_volta(conn, utilizador, dados.volta_id)
        estado = conn.execute("SELECT estado FROM volta WHERE id = %s", (dados.volta_id,)).fetchone()
        if estado["estado"] not in ("CONFIRMADA", "EM_CURSO", "CONCLUIDA"):
            raise HTTPException(409, "O estado da volta não permite registar ocorrências.")

    texto = _texto_obrigatorio(dados.texto)
    tipo = conn.execute("""
        SELECT codigo, visibilidade_padrao FROM tipo_ocorrencia
        WHERE id = %s AND ativo
    """, (dados.tipo_ocorrencia_id,)).fetchone()
    if tipo is None:
        raise HTTPException(400, "Tipo de ocorrência inválido ou inativo.")
    if dados.visibilidade != tipo["visibilidade_padrao"]:
        raise HTTPException(400, "A visibilidade tem de corresponder ao tipo de ocorrência.")
    _validar_minutos(tipo["codigo"], dados.minutos_atraso)

    linha = conn.execute("""
        INSERT INTO ocorrencia (volta_id, visita_id, tipo_ocorrencia_id,
                                visibilidade, texto, minutos_atraso, autor_id)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        RETURNING id
    """, (dados.volta_id, dados.visita_id, dados.tipo_ocorrencia_id,
          tipo["visibilidade_padrao"], texto, dados.minutos_atraso, utilizador["id"])).fetchone()
    return {"id": linha["id"]}


@router.post("/{ocorrencia_id}/corrigir", status_code=201)
def corrigir(ocorrencia_id: int, dados: OcorrenciaCorrigir, conn=Depends(get_conn, scope="function"),
             utilizador: dict = Depends(get_current_user)):
    # FOR UPDATE: duas correções ao mesmo tempo não criam duas versões em vigor.
    atual = conn.execute("""
        SELECT o.id, o.volta_id, o.visita_id, o.tipo_ocorrencia_id, o.visibilidade::text AS visibilidade,
               o.texto, o.minutos_atraso, t.codigo AS tipo_codigo
        FROM ocorrencia o JOIN tipo_ocorrencia t ON t.id = o.tipo_ocorrencia_id
        WHERE o.id = %s FOR UPDATE OF o
    """, (ocorrencia_id,)).fetchone()
    if atual is None or (utilizador["perfil"] == "ADMINISTRADOR" and atual["visibilidade"] != "OPERACIONAL"):
        raise HTTPException(404, "Ocorrência não encontrada.")
    if atual["visita_id"] is not None:
        exigir_execucao_visita(conn, utilizador, atual["visita_id"], ocorrencia=True)
    else:
        exigir_execucao_volta(conn, utilizador, atual["volta_id"])
    if conn.execute("SELECT 1 FROM ocorrencia WHERE retifica_id = %s", (ocorrencia_id,)).fetchone():
        raise HTTPException(409, "Esta ocorrência já foi corrigida entretanto. Atualize a página.")

    texto = _texto_obrigatorio(dados.texto)
    _validar_minutos(atual["tipo_codigo"], dados.minutos_atraso)
    if texto == atual["texto"] and dados.minutos_atraso == atual["minutos_atraso"]:
        raise HTTPException(400, "Não alterou nada na ocorrência.")

    linha = conn.execute("""
        INSERT INTO ocorrencia (volta_id, visita_id, tipo_ocorrencia_id, visibilidade,
                                texto, minutos_atraso, autor_id, retifica_id)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING id
    """, (atual["volta_id"], atual["visita_id"], atual["tipo_ocorrencia_id"], atual["visibilidade"],
          texto, dados.minutos_atraso, utilizador["id"], ocorrencia_id)).fetchone()
    return {"id": linha["id"]}


@router.get("")
def listar(volta_id: int | None = None, visita_id: int | None = None, incluir_visitas: bool = False,
           conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # Só as versões em vigor: as corrigidas vêm dentro de versoes_anteriores.
    condicoes = ["NOT EXISTS (SELECT 1 FROM ocorrencia nova WHERE nova.retifica_id = o.id)"]
    parametros = []
    if volta_id is not None:
        # incluir_visitas: também as ocorrências das visitas da volta (relatório impresso).
        condicoes.append("v.id = %s" if incluir_visitas else "o.volta_id = %s")
        parametros.append(volta_id)
    if visita_id is not None:
        condicoes.append("o.visita_id = %s")
        parametros.append(visita_id)
    if not utilizador["vista_geral"]:
        condicoes.append(f"""((o.visita_id IS NOT NULL AND {LEITURA_VISITA_SQL})
                         OR (o.volta_id IS NOT NULL AND {LEITURA_VOLTA_SQL}))""")
        parametros.extend([utilizador["id"]] * 4)
    if utilizador["perfil"] == "ADMINISTRADOR":
        condicoes.append("o.visibilidade = 'OPERACIONAL'")
    where = "WHERE " + " AND ".join(condicoes)
    return conn.execute(f"""
        SELECT o.id, o.volta_id, o.visita_id, t.codigo AS tipo_codigo,
               t.designacao AS tipo_designacao, o.visibilidade, o.texto,
               o.minutos_atraso, o.criada_em, u.nome AS autor_nome,
               COALESCE((
                   WITH RECURSIVE versoes AS (
                       SELECT a.* FROM ocorrencia a WHERE a.id = o.retifica_id
                       UNION ALL
                       SELECT a.* FROM ocorrencia a JOIN versoes ON a.id = versoes.retifica_id
                   )
                   SELECT json_agg(json_build_object(
                              'id', vo.id, 'texto', vo.texto, 'minutos_atraso', vo.minutos_atraso,
                              'criada_em', vo.criada_em, 'autor_nome', au.nome
                          ) ORDER BY vo.id DESC)
                   FROM versoes vo JOIN utilizador au ON au.id = vo.autor_id
               ), '[]'::json) AS versoes_anteriores
        FROM ocorrencia o
        JOIN tipo_ocorrencia t ON t.id = o.tipo_ocorrencia_id
        JOIN utilizador u ON u.id = o.autor_id
        LEFT JOIN visita vis ON vis.id = o.visita_id
        LEFT JOIN paragem pa ON pa.id = vis.paragem_id
        LEFT JOIN volta v ON v.id = COALESCE(o.volta_id, pa.volta_id)
        {where}
        ORDER BY o.criada_em DESC, o.id DESC
    """, parametros).fetchall()
