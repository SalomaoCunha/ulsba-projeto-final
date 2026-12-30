import re
import unicodedata

from fastapi import APIRouter, Depends, HTTPException
from psycopg.errors import ForeignKeyViolation, UniqueViolation

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import (
    EquipaCriarEditar,
    EquipaResumo,
    FuncaoProfissionalCriar,
    FuncaoProfissionalResumo,
    ProfissionalCriarEditar,
    ProfissionalEquipaResumo,
)

router = APIRouter(prefix="/equipas", tags=["equipas"])

# Base da listagem/detalhe de equipas: uma linha por equipa + membro atual.
# equipa_membro guarda o histórico de pertença a equipas (quem esteve numa
# equipa e quando saiu), por isso o JOIN só traz o membro "em vigor" através
# de valido_ate IS NULL (membros que já saíram ficam com valido_ate
# preenchido e são excluídos aqui). Os LEFT JOIN garantem que uma equipa sem
# membros ainda aparece (com membro_id a NULL), em vez de desaparecer da
# listagem.
_CAMPOS_EQUIPA = """
    SELECT e.id, e.codigo, e.designacao, e.ativa,
           p.id AS membro_id, p.nome AS membro_nome, f.designacao AS funcao
    FROM equipa e
    LEFT JOIN equipa_membro em ON em.equipa_id = e.id AND em.valido_ate IS NULL
    LEFT JOIN profissional p ON p.id = em.profissional_id
    LEFT JOIN funcao_profissional f ON f.id = p.funcao_id
"""


def _agrupar_equipas(linhas):
    # _CAMPOS_EQUIPA devolve uma linha por (equipa, membro) por causa do JOIN
    # a equipa_membro — uma equipa com 3 membros aparece em 3 linhas com os
    # mesmos dados de equipa repetidos. Esta função agrupa essas linhas de
    # volta num dicionário por equipa, com os membros juntos numa lista
    # "membros" (vazia se a equipa não tiver nenhum, caso em que membro_id
    # vem a NULL do LEFT JOIN).
    equipas: dict[int, dict] = {}
    for linha in linhas:
        equipa_id = linha["id"]
        if equipa_id not in equipas:
            equipas[equipa_id] = {
                "id": equipa_id,
                "codigo": linha["codigo"],
                "designacao": linha["designacao"],
                "ativa": linha["ativa"],
                "membros": [],
            }
        if linha["membro_id"] is not None:
            equipas[equipa_id]["membros"].append({
                "id": linha["membro_id"],
                "nome": linha["membro_nome"],
                "funcao": linha["funcao"],
            })
    return list(equipas.values())


def _obter_equipa(equipa_id: int, conn):
    # Recarrega uma única equipa (com membros atuais) depois de uma
    # criação/edição, para a resposta do endpoint refletir sempre o estado
    # gravado na BD e não os dados ainda em memória do pedido.
    linhas = conn.execute(
        _CAMPOS_EQUIPA + " WHERE e.id = %s ORDER BY e.codigo, p.nome",
        (equipa_id,),
    ).fetchall()
    equipas = _agrupar_equipas(linhas)
    return equipas[0] if equipas else None


def _voltas_confirmadas_bloqueantes(profissional_ids: set[int], conn, equipa_id: int | None = None):
    # Voltas já confirmadas/em curso onde algum destes profissionais está
    # escalado. Fechar agora a sua pertença à equipa (equipa_membro.valido_ate)
    # deixaria essas voltas fora do intervalo coberto, e o trigger de
    # integridade operacional (fn_validar_volta_atual, deferido até ao
    # commit) rejeitaria a transação com uma exceção de base de dados pouco
    # clara. Quando equipa_id é indicado, a verificação fica restrita às
    # voltas dessa equipa (usado ao editar a composição); quando é None,
    # aplica-se a qualquer equipa (usado ao desativar o profissional).
    if not profissional_ids:
        return []
    filtro_equipa = "AND v.equipa_id = %(equipa_id)s" if equipa_id is not None else ""
    return conn.execute(
        f"""
        SELECT DISTINCT v.id, v.data
        FROM volta v
        JOIN volta_profissional vp ON vp.volta_id = v.id
        WHERE vp.profissional_id = ANY(%(ids)s)
          AND (
            v.estado IN ('CONFIRMADA', 'EM_CURSO')
            OR (v.estado = 'CONCLUIDA' AND v.regresso_previsto > now())
          )
          {filtro_equipa}
        ORDER BY v.data
        """,
        {"ids": list(profissional_ids), "equipa_id": equipa_id},
    ).fetchall()


def _limpar_rascunhos_de_profissionais_removidos(
    profissional_ids: set[int], conn, equipa_id: int | None = None
):
    # Remove profissionais já removidos (da equipa ou do sistema) de voltas
    # ainda em RASCUNHO — rascunhos não são cobertos pelo trigger de
    # integridade (só valida CONFIRMADA/EM_CURSO/CONCLUIDA), por isso
    # ficavam com uma referência obsoleta à tripulação antiga. Quando
    # equipa_id é indicado, a limpeza fica restrita aos rascunhos dessa
    # equipa (o profissional pode continuar noutra); quando é None, aplica-se
    # a qualquer rascunho.
    if not profissional_ids:
        return
    filtro_equipa = "AND v.equipa_id = %(equipa_id)s" if equipa_id is not None else ""
    params = {"ids": list(profissional_ids), "equipa_id": equipa_id}
    conn.execute(
        f"""
        DELETE FROM visita_participante vpa
        USING visita vi, paragem pa, volta v
        WHERE vpa.visita_id = vi.id
          AND vi.paragem_id = pa.id
          AND pa.volta_id = v.id
          AND vpa.profissional_id = ANY(%(ids)s)
          AND v.estado = 'RASCUNHO'
          {filtro_equipa}
        """,
        params,
    )
    conn.execute(
        f"""
        DELETE FROM volta_profissional vp
        USING volta v
        WHERE vp.volta_id = v.id
          AND vp.profissional_id = ANY(%(ids)s)
          AND v.estado = 'RASCUNHO'
          {filtro_equipa}
        """,
        params,
    )


def _sincronizar_membros(equipa_id: int, profissional_ids: list[int], conn):
    # Ajusta a composição da equipa para corresponder exatamente à lista
    # `profissional_ids` pedida (usado tanto na criação como na edição):
    # calcula a diferença entre os membros atuais e os pretendidos e só
    # aplica essa diferença (adiciona quem falta, remove quem já não deve
    # estar lá), em vez de apagar tudo e reinserir — isso preservaria
    # incorretamente o histórico de pertença (valido_ate) dos membros que
    # não mudaram.
    if len(profissional_ids) != len(set(profissional_ids)):
        raise HTTPException(status_code=400, detail="A lista de membros contém duplicados.")

    atuais = {
        linha["profissional_id"]
        for linha in conn.execute(
            """
            SELECT profissional_id
            FROM equipa_membro
            WHERE equipa_id = %s AND valido_ate IS NULL
            """,
            (equipa_id,),
        ).fetchall()
    }
    pretendidos = set(profissional_ids)
    adicionar = pretendidos - atuais
    remover = atuais - pretendidos

    if adicionar:
        # Valida que todos os profissionais a adicionar existem e estão
        # ativos — compara o conjunto pedido com o conjunto que a query
        # confirma como ativo; se algum pedido não aparecer aqui (inexistente
        # ou inativo), `ativos != adicionar` deteta a diferença sem precisar
        # de identificar qual falhou.
        ativos = {
            linha["id"]
            for linha in conn.execute(
                "SELECT id FROM profissional WHERE ativo = true AND id = ANY(%s)",
                (list(adicionar),),
            ).fetchall()
        }
        if ativos != adicionar:
            raise HTTPException(
                status_code=400,
                detail="Só é possível adicionar profissionais ativos à equipa.",
            )

    if remover:
        voltas_confirmadas = _voltas_confirmadas_bloqueantes(remover, conn, equipa_id=equipa_id)
        if voltas_confirmadas:
            datas = ", ".join(v["data"].strftime("%d/%m/%Y") for v in voltas_confirmadas)
            raise HTTPException(
                status_code=409,
                detail=(
                    "Não é possível remover: há profissional(is) escalado(s) em volta(s) já "
                    f"confirmada(s) ou em curso desta equipa ({datas}). Reatribui essas voltas "
                    "antes de alterar a composição."
                ),
            )

        # Remoção lógica: fecha o período de pertença (valido_ate = now())
        # em vez de apagar a linha, para o histórico de "quem esteve nesta
        # equipa e durante quanto tempo" se manter consultável.
        conn.execute(
            """
            UPDATE equipa_membro
            SET valido_ate = now()
            WHERE equipa_id = %s AND valido_ate IS NULL AND profissional_id = ANY(%s)
            """,
            (equipa_id, list(remover)),
        )
        _limpar_rascunhos_de_profissionais_removidos(remover, conn, equipa_id=equipa_id)

    for profissional_id in adicionar:
        conn.execute(
            """
            INSERT INTO equipa_membro (equipa_id, profissional_id)
            VALUES (%s, %s)
            """,
            (equipa_id, profissional_id),
        )


def _gerar_codigo_funcao(designacao: str) -> str:
    # funcao_profissional.codigo é um identificador estável (ex.: MEDICO,
    # ENFERMEIRO) derivado automaticamente da designação introduzida pelo
    # utilizador — remove acentuação e pontuação, para não depender de o
    # utilizador escolher ele próprio um código técnico.
    sem_acentos = unicodedata.normalize("NFKD", designacao).encode("ascii", "ignore").decode("ascii")
    codigo = re.sub(r"[^A-Za-z0-9]+", "_", sem_acentos).strip("_").upper()
    if not codigo:
        raise HTTPException(status_code=400, detail="Designação da função inválida.")
    return codigo[:30]


def _normalizar_codigo(codigo: str) -> str:
    # Códigos de equipa são sempre guardados em maiúsculas e sem espaços
    # extra, para que o índice único (codigo) não trate "e1" e "E1" como
    # equipas diferentes.
    normalizado = codigo.strip().upper()
    if not normalizado:
        raise HTTPException(status_code=400, detail="O código da equipa é obrigatório.")
    return normalizado


def _normalizar_designacao(designacao: str | None) -> str | None:
    # Uma designação em branco é tratada como "não definida" (NULL), não
    # como uma string vazia.
    if designacao is None:
        return None
    return designacao.strip() or None


@router.get("", response_model=list[EquipaResumo])
def listar(conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # Quem tem vista_geral (coordenação) vê todas as equipas; quem não tem
    # só vê as equipas de que é atualmente membro (subquery por
    # utilizador_id -> profissional -> equipa_membro em vigor).
    if utilizador["vista_geral"]:
        linhas = conn.execute(_CAMPOS_EQUIPA + " ORDER BY e.codigo, p.nome").fetchall()
    else:
        query = _CAMPOS_EQUIPA + """
            WHERE e.id IN (
                SELECT em2.equipa_id
                FROM profissional p2
                JOIN equipa_membro em2 ON em2.profissional_id = p2.id AND em2.valido_ate IS NULL
                WHERE p2.utilizador_id = %s
            )
            ORDER BY e.codigo, p.nome
        """
        linhas = conn.execute(query, (utilizador["id"],)).fetchall()

    return _agrupar_equipas(linhas)


@router.get("/profissionais", response_model=list[ProfissionalEquipaResumo])
def listar_profissionais(conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # Lista todos os profissionais (ativos e inativos, ativos primeiro) para
    # preencher o seletor de membros ao criar/editar uma equipa — não filtra
    # por equipa, é a lista "candidata" completa.
    return conn.execute(
        """
        SELECT p.id, p.nome, f.designacao AS funcao, p.ativo, p.contacto_telefonico
        FROM profissional p
        JOIN funcao_profissional f ON f.id = p.funcao_id
        ORDER BY p.ativo DESC, p.nome
        """
    ).fetchall()


@router.get("/funcoes", response_model=list[FuncaoProfissionalResumo])
def listar_funcoes(conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # Funções clínicas de referência (médico, enfermeiro, …), para preencher
    # o seletor ao criar um novo profissional.
    return conn.execute(
        "SELECT id, designacao FROM funcao_profissional WHERE ativo ORDER BY designacao"
    ).fetchall()


@router.post("/funcoes", response_model=FuncaoProfissionalResumo, status_code=201)
def criar_funcao(
    dados: FuncaoProfissionalCriar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # A equipa não é só médicos/enfermeiros (psicólogos, fisioterapeutas,
    # etc.) — até agora a lista de funções só existia via seed, sem forma de
    # a estender a partir da aplicação.
    designacao = dados.designacao.strip()
    if not designacao:
        raise HTTPException(status_code=400, detail="A designação da função é obrigatória.")
    codigo = _gerar_codigo_funcao(designacao)

    try:
        novo_id = conn.execute(
            """
            INSERT INTO funcao_profissional (codigo, designacao)
            VALUES (%s, %s)
            RETURNING id
            """,
            (codigo, designacao),
        ).fetchone()["id"]
    except UniqueViolation as erro:
        raise HTTPException(status_code=409, detail="Já existe uma função com esse nome.") from erro

    return conn.execute(
        "SELECT id, designacao FROM funcao_profissional WHERE id = %s", (novo_id,)
    ).fetchone()


@router.post("/profissionais", response_model=ProfissionalEquipaResumo, status_code=201)
def criar_profissional(
    dados: ProfissionalCriarEditar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Cria um profissional de raiz — até agora só existiam via seed da base
    # de dados; esta é a primeira via de introdução a partir da aplicação.
    try:
        novo_id = conn.execute(
            """
            INSERT INTO profissional (nome, funcao_id, contacto_telefonico)
            VALUES (%s, %s, %s)
            RETURNING id
            """,
            (dados.nome.strip(), dados.funcao_id, dados.contacto_telefonico),
        ).fetchone()["id"]
    except ForeignKeyViolation as erro:
        raise HTTPException(status_code=400, detail="Função clínica inválida.") from erro

    return conn.execute(
        """
        SELECT p.id, p.nome, f.designacao AS funcao, p.ativo, p.contacto_telefonico
        FROM profissional p
        JOIN funcao_profissional f ON f.id = p.funcao_id
        WHERE p.id = %s
        """,
        (novo_id,),
    ).fetchone()


@router.put("/profissionais/{profissional_id}", response_model=ProfissionalEquipaResumo)
def editar_profissional(
    profissional_id: int,
    dados: ProfissionalCriarEditar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Até agora só era possível criar um profissional, nunca corrigir o nome,
    # a função clínica ou o contacto depois de criado.
    try:
        cursor = conn.execute(
            """
            UPDATE profissional
            SET nome = %s, funcao_id = %s, contacto_telefonico = %s
            WHERE id = %s
            """,
            (dados.nome.strip(), dados.funcao_id, dados.contacto_telefonico, profissional_id),
        )
    except ForeignKeyViolation as erro:
        raise HTTPException(status_code=400, detail="Função clínica inválida.") from erro

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Profissional não encontrado.")

    return conn.execute(
        """
        SELECT p.id, p.nome, f.designacao AS funcao, p.ativo, p.contacto_telefonico
        FROM profissional p
        JOIN funcao_profissional f ON f.id = p.funcao_id
        WHERE p.id = %s
        """,
        (profissional_id,),
    ).fetchone()


@router.delete("/profissionais/{profissional_id}", status_code=200)
def eliminar_profissional(
    profissional_id: int,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Remoção lógica: desativa o profissional e termina a sua pertença a
    # qualquer equipa em que esteja atualmente, em vez de apagar o registo —
    # um DELETE físico perderia o histórico de visitas/voltas já realizadas
    # por este profissional.
    profissional = conn.execute(
        "SELECT id FROM profissional WHERE id = %s", (profissional_id,)
    ).fetchone()
    if profissional is None:
        raise HTTPException(status_code=404, detail="Profissional não encontrado.")

    voltas_confirmadas = _voltas_confirmadas_bloqueantes({profissional_id}, conn)
    if voltas_confirmadas:
        datas = ", ".join(v["data"].strftime("%d/%m/%Y") for v in voltas_confirmadas)
        raise HTTPException(
            status_code=409,
            detail=(
                "Não é possível eliminar: o profissional está escalado em volta(s) já "
                f"confirmada(s) ou em curso ({datas}). Reatribui essas voltas antes de eliminar."
            ),
        )

    with conn.transaction():
        conn.execute("UPDATE profissional SET ativo = false WHERE id = %s", (profissional_id,))
        conn.execute(
            """
            UPDATE equipa_membro
            SET valido_ate = now()
            WHERE profissional_id = %s AND valido_ate IS NULL
            """,
            (profissional_id,),
        )
        _limpar_rascunhos_de_profissionais_removidos({profissional_id}, conn)

    return {"id": profissional_id, "desativado": True}


@router.post("/profissionais/{profissional_id}/reativar", status_code=200)
def reativar_profissional(
    profissional_id: int,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    """Reativa um profissional sem restaurar pertenças antigas a equipas."""
    cursor = conn.execute(
        "UPDATE profissional SET ativo = true WHERE id = %s",
        (profissional_id,),
    )
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Profissional não encontrado.")
    return {"id": profissional_id, "reativado": True}


@router.post("", response_model=EquipaResumo, status_code=201)
def criar(
    dados: EquipaCriarEditar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Cria a equipa e a sua composição inicial de membros numa única
    # transação: se _sincronizar_membros falhar (ex.: membro inativo), o
    # INSERT da equipa é revertido também, evitando equipas "fantasma" sem
    # membros válidos.
    try:
        with conn.transaction():
            equipa_id = conn.execute(
                """
                INSERT INTO equipa (codigo, designacao)
                VALUES (%s, %s)
                RETURNING id
                """,
                (_normalizar_codigo(dados.codigo), _normalizar_designacao(dados.designacao)),
            ).fetchone()["id"]
            _sincronizar_membros(equipa_id, dados.membros, conn)
            equipa = _obter_equipa(equipa_id, conn)
    except UniqueViolation as erro:
        raise HTTPException(status_code=409, detail="Já existe uma equipa com esse código.") from erro

    return equipa


@router.put("/{equipa_id}", response_model=EquipaResumo)
def editar(
    equipa_id: int,
    dados: EquipaCriarEditar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Atualiza os dados da equipa e resincroniza a lista de membros com a
    # enviada no pedido (dados.membros é a lista completa pretendida, não um
    # delta) — tudo dentro da mesma transação.
    try:
        with conn.transaction():
            cursor = conn.execute(
                """
                UPDATE equipa
                SET codigo = %s, designacao = %s
                WHERE id = %s
                """,
                (
                    _normalizar_codigo(dados.codigo),
                    _normalizar_designacao(dados.designacao),
                    equipa_id,
                ),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="Equipa não encontrada.")

            _sincronizar_membros(equipa_id, dados.membros, conn)
            equipa = _obter_equipa(equipa_id, conn)
    except UniqueViolation as erro:
        raise HTTPException(status_code=409, detail="Já existe uma equipa com esse código.") from erro

    return equipa


@router.delete("/{equipa_id}", status_code=200)
def apagar(
    equipa_id: int,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Devolve {"apagada": True/False, "desativada": True/False} para o
    # frontend poder distinguir uma remoção definitiva de uma simples
    # desativação e ajustar a mensagem mostrada ao utilizador.
    equipa = conn.execute("SELECT id FROM equipa WHERE id = %s", (equipa_id,)).fetchone()
    if equipa is None:
        raise HTTPException(status_code=404, detail="Equipa não encontrada.")

    # Equipa é referenciada por histórico (membros, utentes atribuídos,
    # voltas) sem ON DELETE CASCADE — um DELETE físico falharia por
    # violação de chave estrangeira assim que houver qualquer atividade
    # real. Só apaga de facto uma equipa sem nenhum vestígio; caso
    # contrário, desativa-a (fica fora das escolhas de equipa disponível,
    # mas preserva o histórico).
    tem_vestigios = conn.execute(
        """
        SELECT
            EXISTS(SELECT 1 FROM equipa_membro WHERE equipa_id = %(id)s)
            OR EXISTS(SELECT 1 FROM atribuicao_equipa_responsavel WHERE equipa_id = %(id)s)
            OR EXISTS(SELECT 1 FROM volta WHERE equipa_id = %(id)s)
            AS tem
        """,
        {"id": equipa_id},
    ).fetchone()["tem"]

    if tem_vestigios:
        conn.execute("UPDATE equipa SET ativa = false WHERE id = %s", (equipa_id,))
        return {"id": equipa_id, "apagada": False, "desativada": True}

    conn.execute("DELETE FROM equipa WHERE id = %s", (equipa_id,))
    return {"id": equipa_id, "apagada": True, "desativada": False}
