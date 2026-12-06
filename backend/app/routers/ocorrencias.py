"""Ocorrências imutáveis, com autorização e autoria verificadas no servidor."""
import psycopg
from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import OcorrenciaCriar
from app.services.permissoes_visitas import (
    exigir_execucao_visita, exigir_execucao_volta,
    LEITURA_VISITA_SQL, LEITURA_VOLTA_SQL,
)

router = APIRouter(prefix="/ocorrencias", tags=["ocorrencias"])


@router.get("/tipos")
def listar_tipos(conn=Depends(get_conn), utilizador: dict = Depends(get_current_user)):
    return conn.execute("""
        SELECT id, codigo, designacao, visibilidade_padrao
        FROM tipo_ocorrencia WHERE ativo ORDER BY designacao
    """).fetchall()


@router.post("", status_code=201)
def criar(dados: OcorrenciaCriar, conn=Depends(get_conn), utilizador: dict = Depends(get_current_user)):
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

    texto = dados.texto.strip()
    if not texto:
        raise HTTPException(400, "Escreva o conteúdo da ocorrência.")
    tipo = conn.execute("""
        SELECT codigo, visibilidade_padrao FROM tipo_ocorrencia
        WHERE id = %s AND ativo
    """, (dados.tipo_ocorrencia_id,)).fetchone()
    if tipo is None:
        raise HTTPException(400, "Tipo de ocorrência inválido ou inativo.")
    if dados.visibilidade != tipo["visibilidade_padrao"]:
        raise HTTPException(400, "A visibilidade tem de corresponder ao tipo de ocorrência.")
    if tipo["codigo"] == "ATRASO":
        if dados.minutos_atraso is None or not 1 <= dados.minutos_atraso <= 32767:
            raise HTTPException(400, "Indique um atraso positivo em minutos.")
    elif dados.minutos_atraso is not None:
        raise HTTPException(400, "Os minutos de atraso só se aplicam a ocorrências de atraso.")

    try:
        linha = conn.execute("""
            INSERT INTO ocorrencia (volta_id, visita_id, tipo_ocorrencia_id,
                                    visibilidade, texto, minutos_atraso, autor_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING id
        """, (dados.volta_id, dados.visita_id, dados.tipo_ocorrencia_id,
              tipo["visibilidade_padrao"], texto, dados.minutos_atraso, utilizador["id"])).fetchone()
        conn.commit()
    except psycopg.Error as erro:
        conn.rollback()
        raise HTTPException(400, "Não foi possível registar a ocorrência.") from erro
    return {"id": linha["id"]}


@router.get("")
def listar(volta_id: int | None = None, visita_id: int | None = None,
           conn=Depends(get_conn), utilizador: dict = Depends(get_current_user)):
    condicoes = []
    parametros = []
    if volta_id is not None:
        condicoes.append("o.volta_id = %s")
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
    where = "WHERE " + " AND ".join(condicoes) if condicoes else ""
    return conn.execute(f"""
        SELECT o.id, o.volta_id, o.visita_id, t.codigo AS tipo_codigo,
               t.designacao AS tipo_designacao, o.visibilidade, o.texto,
               o.minutos_atraso, o.criada_em, u.nome AS autor_nome
        FROM ocorrencia o
        JOIN tipo_ocorrencia t ON t.id = o.tipo_ocorrencia_id
        JOIN utilizador u ON u.id = o.autor_id
        LEFT JOIN visita vis ON vis.id = o.visita_id
        LEFT JOIN paragem pa ON pa.id = vis.paragem_id
        LEFT JOIN volta v ON v.id = COALESCE(o.volta_id, pa.volta_id)
        {where}
        ORDER BY o.criada_em DESC, o.id DESC
    """, parametros).fetchall()
