# Router de gestão de utentes (CRUD da ficha, prioridade/urgência,
# complexidade, equipa responsável e ativação/inativação). Todos os
# endpoints exigem autenticação (Depends(get_current_user)).
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from psycopg.errors import (
    CheckViolation,
    ForeignKeyViolation,
    InvalidTextRepresentation,
    StringDataRightTruncation,
    UniqueViolation,
)

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import (
    ComplexidadeAlterar,
    CoordenadasAtualizar,
    CuidadorDefinir,
    EquipaResponsavelAlterar,
    PrioridadeAlterar,
    UtenteAtivar,
    UtenteCriar,
    UtenteEditar,
    UtenteInativar,
    UtenteMudarLocal,
    UtenteResumo,
    validar_coordenadas_portugal,
)

router = APIRouter(prefix="/utentes", tags=["utentes"])

# Colunas da ficha devolvidas pela listagem e pelo detalhe (iguais nos dois,
# para o frontend usar o mesmo mapeamento). ST_Y/ST_X extraem lat/lng do
# ponto PostGIS (geography) para devolver coordenadas simples ao frontend.
COLUNAS_FICHA = """
    utente_id, numero_utente, nome, idade, estado, genero,
    data_nascimento, contacto_telefonico,
    urgencia_designacao, urgencia_cor,
    complexidade_designacao, equipa_responsavel_codigo,
    ultima_visita,
    local_id, local_tipo, local_nome,
    morada, codigo_postal, localidade, concelho,
    cuidador_principal_nome, cuidador_principal_parentesco, cuidador_principal_contacto,
    situacao_clinica, notas,
    ST_Y(geom::geometry) AS lat,
    ST_X(geom::geometry) AS lng
"""

ESTADOS_UTENTE = ("REFERENCIADO", "ATIVO", "INATIVO")


# LISTAR PACIENTES
# GET /utentes — lista utentes ativos, com filtros opcionais por nome e/ou
# número de utente (pesquisa parcial, case-insensitive via ILIKE).
# Lê da view vw_utente_ficha, que já junta utente + local + urgência atual +
# complexidade atual + equipa responsável atual, para evitar repetir esses
# JOINs em cada query.
@router.get("", response_model=list[UtenteResumo])
def listar(
    nome: str | None = None,
    numero: str | None = None,
    estado: str | None = None,
    incluir_inativos: bool = False,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # RF03/RF07: um utente inativado sai do planeamento por omissão — só
    # aparece pedindo-o explicitamente (estado=INATIVO ou incluir_inativos),
    # p.ex. na lista de utentes, para o consultar ou reativar (RF08).
    condicoes = []
    parametros = []

    if estado:
        if estado not in ESTADOS_UTENTE:
            raise HTTPException(status_code=400, detail="Estado inválido.")
        condicoes.append("estado = %s")
        parametros.append(estado)
    elif not incluir_inativos:
        condicoes.append("estado != 'INATIVO'")

    if nome:
        condicoes.append("nome ILIKE %s")
        parametros.append(f"%{nome}%")

    if numero:
        condicoes.append("numero_utente ILIKE %s")
        parametros.append(f"%{numero}%")

    where = ""

    if condicoes:
        where = "WHERE " + " AND ".join(condicoes)

    # Nota: as condições/parâmetros são construídos dinamicamente mas sempre
    # com placeholders (%s) passados separadamente ao execute(), nunca
    # interpolados no texto da query — não há risco de SQL injection aqui.
    query = f"""
        SELECT {COLUNAS_FICHA}
        FROM vw_utente_ficha
        {where}
        ORDER BY nome
    """

    return conn.execute(query, parametros).fetchall()


# FICHA INDIVIDUAL DE CADA PACIENTE
# GET /utentes/{utente_id} — ficha completa de um único utente (mesmos
# campos da listagem, mas sem filtro de estado: também devolve utentes
# inativos, para se poder consultar o histórico/ficha de quem já teve alta).
@router.get("/{utente_id}", response_model=UtenteResumo)
def obter(utente_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    query = f"""
        SELECT {COLUNAS_FICHA}
        FROM vw_utente_ficha
        WHERE utente_id = %s
    """

    result = conn.execute(query, (utente_id,)).fetchone()

    if result is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    return result


# POST /utentes — cria um novo utente associado a um local já existente
# (local_id). criado_por regista quem o criou (vem do utilizador autenticado,
# não do corpo do pedido). Devolve a ficha completa chamando obter()
# diretamente em vez de duplicar a query de leitura.
@router.post("", response_model=UtenteResumo, status_code=201)
def criar(dados: UtenteCriar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # Cada violação de regra da BD é traduzida numa mensagem clara (4xx), em
    # vez de um 500 genérico — o frontend mostra o "detail" ao utilizador.
    try:
        novo_id = conn.execute(
            """
               INSERT INTO utente (numero_utente, nome, genero, data_nascimento, local_id,
                                    contacto_telefonico, situacao_clinica, notas, criado_por)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
               RETURNING id
            """,
            (
                dados.numero_utente,
                dados.nome,
                dados.genero,
                dados.data_nascimento,
                dados.local_id,
                dados.contacto_telefonico,
                dados.situacao_clinica,
                dados.notas,
                utilizador["id"],
            ),
        ).fetchone()["id"]
    except UniqueViolation as erro:
        raise HTTPException(status_code=409, detail="Já existe um utente com este número de utente.") from erro
    except ForeignKeyViolation as erro:
        raise HTTPException(status_code=400, detail="Local inválido.") from erro
    except CheckViolation as erro:
        # ck_utente_nascimento é a única CHECK da tabela utente.
        raise HTTPException(status_code=400, detail="A data de nascimento não pode ser no futuro.") from erro
    except InvalidTextRepresentation as erro:
        # Valor fora do ENUM `genero` (FEMININO, MASCULINO, OUTRO, NAO_INDICADO).
        raise HTTPException(status_code=400, detail="Género inválido.") from erro

    return obter(novo_id, conn, utilizador)


# PUT /utentes/{utente_id} — edita os dados de contacto/clínicos de um
# utente já existente (campos não presentes em UtenteEditar não são
# alteráveis por aqui; têm endpoints próprios: prioridade, complexidade,
# equipa, estado).
@router.put("/{utente_id}", response_model=UtenteResumo)
def editar(utente_id: int, dados: UtenteEditar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    cursor = conn.execute(
        "UPDATE utente SET nome = %s, contacto_telefonico = %s, situacao_clinica = %s, notas = %s WHERE id = %s",
        (dados.nome, dados.contacto_telefonico, dados.situacao_clinica, dados.notas, utente_id),
    )

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    return obter(utente_id, conn, utilizador)


# PUT /utentes/{utente_id}/local — muda o utente para outro local (mudou de
# casa, entrou num lar, ...). Não altera o local antigo: pode ser partilhado
# por outros utentes (ex.: um lar). Corrigir a morada de um local é outro fluxo.
@router.put("/{utente_id}/local", response_model=UtenteResumo)
def mudar_local(
    utente_id: int,
    dados: UtenteMudarLocal,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # FOR UPDATE: impede que outra mudança simultânea do mesmo utente se cruze.
    utente = conn.execute(
        "SELECT local_id FROM utente WHERE id = %s FOR UPDATE",
        (utente_id,),
    ).fetchone()
    if utente is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    if utente["local_id"] == dados.local_id:
        return obter(utente_id, conn, utilizador)

    local = conn.execute("SELECT tipo FROM local WHERE id = %s", (dados.local_id,)).fetchone()
    if local is None:
        raise HTTPException(status_code=400, detail="Local inválido.")
    if local["tipo"] == "BASE":
        raise HTTPException(status_code=400, detail="Um utente não pode ficar associado à base das equipas.")

    # Visitas planeadas/em curso estão numa paragem com o local ANTIGO. A BD
    # (trg_utente_revalidar_visitas) recusa a mudança no commit nesse caso;
    # verificamos antes para dizer ao utilizador exatamente o que resolver.
    pendentes = conn.execute(
        """
        SELECT DISTINCT vo.id AS volta_id, vo.data
        FROM visita v
        JOIN paragem pa ON pa.id = v.paragem_id
        JOIN volta vo ON vo.id = pa.volta_id
        WHERE v.utente_id = %s AND v.estado IN ('PLANEADA', 'EM_CURSO')
        ORDER BY vo.data, vo.id
        """,
        (utente_id,),
    ).fetchall()
    if pendentes:
        lista = ", ".join(f"volta #{p['volta_id']} de {p['data']:%d/%m/%Y}" for p in pendentes)
        raise HTTPException(
            status_code=409,
            detail=(
                f"O utente tem visitas planeadas na morada atual ({lista}). "
                "Cancela essas visitas antes de mudar a morada."
            ),
        )

    conn.execute("UPDATE utente SET local_id = %s WHERE id = %s", (dados.local_id, utente_id))
    return obter(utente_id, conn, utilizador)


# PUT /utentes/{utente_id}/cuidador — define, altera ou remove (nome vazio)
# o cuidador principal do utente (RF02/RF03). No máximo um por utente
# (uq_cuidador_principal_utente_id), por isso é um "upsert".
@router.put("/{utente_id}/cuidador", response_model=UtenteResumo)
def definir_cuidador(
    utente_id: int,
    dados: CuidadorDefinir,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    if conn.execute("SELECT 1 FROM utente WHERE id = %s", (utente_id,)).fetchone() is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    nome = (dados.nome or "").strip()
    parentesco = (dados.parentesco or "").strip() or None
    contacto = (dados.contacto_telefonico or "").strip() or None

    if not nome:
        if parentesco or contacto:
            raise HTTPException(status_code=400, detail="Indica o nome do cuidador principal.")
        conn.execute("DELETE FROM cuidador_principal WHERE utente_id = %s", (utente_id,))
        return obter(utente_id, conn, utilizador)

    try:
        conn.execute(
            """
            INSERT INTO cuidador_principal (utente_id, nome, parentesco, contacto_telefonico)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (utente_id) DO UPDATE
            SET nome = EXCLUDED.nome,
                parentesco = EXCLUDED.parentesco,
                contacto_telefonico = EXCLUDED.contacto_telefonico
            """,
            (utente_id, nome, parentesco, contacto),
        )
    except StringDataRightTruncation as erro:
        raise HTTPException(
            status_code=400,
            detail="Dados do cuidador demasiado longos (nome até 150, parentesco até 60, contacto até 20 caracteres).",
        ) from erro

    return obter(utente_id, conn, utilizador)


# PUT /utentes/{utente_id}/coordenadas — atualiza a localização geográfica
# do utente. Nota: a coordenada não pertence à tabela `utente`, pertence ao
# `local` associado (local_id) — por isso o UPDATE é feito na tabela local,
# não na utente. origem_coordenadas fica marcada como 'MARCADA_NO_MAPA' para
# distinguir de uma coordenada obtida por geocodificação automática.
@router.put("/{utente_id}/coordenadas", response_model=UtenteResumo)
def atualizar_coordenadas(
    utente_id: int,
    dados: CoordenadasAtualizar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    validar_coordenadas_portugal(dados.lat, dados.lng)

    utente = conn.execute(
        "SELECT local_id FROM utente WHERE id = %s",
        (utente_id,),
    ).fetchone()

    if utente is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    # ST_MakePoint(x, y) espera (longitude, latitude) — ordem inversa à
    # intuitiva "lat, lng" — por isso os parâmetros vão (lng, lat).
    conn.execute(
        """
        UPDATE local
        SET geom = ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
            origem_coordenadas = 'MARCADA_NO_MAPA'
        WHERE id = %s
        """,
        (dados.lng, dados.lat, utente["local_id"]),
    )

    return obter(utente_id, conn, utilizador)


# POST /utentes/{utente_id}/prioridade — regista uma nova avaliação de
# nível de urgência (RF10). Não faz UPDATE sobre uma avaliação anterior:
# insere uma nova linha em avaliacao_triagem, preservando o histórico
# completo de avaliações (consultável em historico_prioridade). A urgência
# "atual" do utente é derivada pela view vw_utente_ficha a partir da
# avaliação mais recente.
@router.post("/{utente_id}/prioridade", response_model=UtenteResumo, status_code=201)
def alterar_prioridade(utente_id: int, dados: PrioridadeAlterar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    query = """
    INSERT INTO avaliacao_triagem (utente_id, nivel_urgencia_id, motivo, avaliada_por)
    VALUES (%s, %s, %s, %s)
    RETURNING id
    """

    exist = conn.execute("SELECT 1 FROM utente WHERE id = %s", (utente_id,)).fetchone()

    if exist is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    try:
        conn.execute(query, (utente_id, dados.nivel_urgencia_id, dados.motivo, utilizador["id"]))
    except ForeignKeyViolation as erro:
        raise HTTPException(status_code=400, detail="Nível de urgência inválido.") from erro

    return obter(utente_id, conn, utilizador)


# GET /utentes/{utente_id}/historico-prioridade — lista todas as avaliações
# de urgência do utente, mais recente primeiro, com o nome/código/cor do
# nível e quem a registou. retifica_id (quando presente) aponta para uma
# avaliação anterior que esta vem corrigir.
@router.get("/{utente_id}/historico-prioridade")
def historico_prioridade(utente_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    query = """
        SELECT
            t.id,
            t.nivel_urgencia_id,
            n.codigo       AS urgencia_codigo,
            n.designacao   AS urgencia_designacao,
            n.cor_hex      AS urgencia_cor,
            t.motivo,
            t.avaliada_em,
            u.nome         AS avaliada_por_nome,
            t.retifica_id
        FROM avaliacao_triagem t
        JOIN nivel_urgencia n ON n.id = t.nivel_urgencia_id
        JOIN utilizador u      ON u.id = t.avaliada_por
        WHERE t.utente_id = %s
        ORDER BY t.avaliada_em DESC
    """

    result = conn.execute(query, (utente_id,)).fetchall()

    if not result:
        raise HTTPException(status_code=404, detail="Utente sem histórico de avaliações")

    return result


# POST /utentes/{utente_id}/complexidade — regista uma nova avaliação de
# nível de complexidade, com a mesma lógica de histórico (insert, nunca
# update) usada em alterar_prioridade.
@router.post("/{utente_id}/complexidade", response_model=UtenteResumo, status_code=201)
def alterar_complexidade(utente_id: int, dados: ComplexidadeAlterar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    query = """
    INSERT INTO avaliacao_complexidade (utente_id, nivel_complexidade_id, observacao, avaliada_por)
    VALUES (%s, %s, %s, %s)
    RETURNING id
    """

    exist = conn.execute("SELECT 1 FROM utente WHERE id = %s", (utente_id,)).fetchone()

    if exist is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    try:
        conn.execute(query, (utente_id, dados.nivel_complexidade_id, dados.observacao, utilizador["id"]))
    except ForeignKeyViolation as erro:
        raise HTTPException(status_code=400, detail="Nível de complexidade inválido.") from erro

    return obter(utente_id, conn, utilizador)


# GET /utentes/{utente_id}/historico-complexidade — lista todas as
# avaliações de complexidade do utente, mais recente primeiro.
@router.get("/{utente_id}/historico-complexidade")
def historico_complexidade(utente_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    query = """
        SELECT
            t.id,
            t.nivel_complexidade_id,
            n.codigo       AS complexidade_codigo,
            n.designacao   AS complexidade_designacao,
            t.observacao,
            t.avaliada_em,
            u.nome         AS avaliada_por_nome
        FROM avaliacao_complexidade t
        JOIN nivel_complexidade n ON n.id = t.nivel_complexidade_id
        JOIN utilizador u      ON u.id = t.avaliada_por
        WHERE t.utente_id = %s
        ORDER BY t.avaliada_em DESC
    """

    result = conn.execute(query, (utente_id,)).fetchall()

    if not result:
        raise HTTPException(status_code=404, detail="Utente sem histórico de avaliações")

    return result


# POST /utentes/{utente_id}/equipa — reatribui a equipa responsável pelo
# utente. Ao contrário de prioridade/complexidade (que são sempre apenas
# inseridas), aqui é preciso primeiro "encerrar" a atribuição em vigor
# (valido_ate = now() na linha ainda aberta, isto é, com valido_ate IS NULL)
# antes de inserir a nova — isto mantém um histórico de períodos (valido_desde
# -> valido_ate) sem nunca haver duas atribuições abertas em simultâneo.
@router.post("/{utente_id}/equipa", response_model=UtenteResumo, status_code=201)
def alterar_equipa_responsavel(utente_id: int, dados: EquipaResponsavelAlterar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    exist = conn.execute("SELECT 1 FROM utente WHERE id = %s", (utente_id,)).fetchone()
    if exist is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    conn.execute(
        """
        UPDATE atribuicao_equipa_responsavel
        SET valido_ate = now()
        WHERE utente_id = %s AND valido_ate IS NULL
        """,
        (utente_id,),
    )

    query = """
            INSERT INTO atribuicao_equipa_responsavel (utente_id, equipa_id, motivo, registada_por)
            VALUES (%s, %s, %s, %s)
            RETURNING id
            """

    # Se a equipa não existir, o raise abaixo faz rollback da transação toda —
    # incluindo o UPDATE acima, por isso a atribuição anterior não fica fechada.
    try:
        conn.execute(query, (utente_id, dados.equipa_id, dados.motivo, utilizador["id"]))
    except ForeignKeyViolation as erro:
        raise HTTPException(status_code=400, detail="Equipa inválida.") from erro

    return obter(utente_id, conn, utilizador)


# GET /utentes/{utente_id}/historico-equipa — lista todos os períodos em
# que cada equipa foi responsável pelo utente, mais recente primeiro
# (valido_ate a NULL significa que esse período ainda está em vigor).
@router.get("/{utente_id}/historico-equipa")
def historico_equipa(utente_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    query = """
        SELECT
            a.id,
            a.equipa_id,
            e.codigo       AS equipa_codigo,
            a.valido_desde,
            a.valido_ate,
            a.motivo,
            u.nome         AS registada_por_nome
        FROM atribuicao_equipa_responsavel a
        JOIN equipa e      ON e.id = a.equipa_id
        JOIN utilizador u  ON u.id = a.registada_por
        WHERE a.utente_id = %s
        ORDER BY a.valido_desde DESC
    """

    result = conn.execute(query, (utente_id,)).fetchall()

    if not result:
        raise HTTPException(status_code=404, detail="Utente sem histórico de equipa responsável")

    return result


# PUT /utentes/{utente_id}/ativar — reativa um utente inativo. Guarda-se a
# transição em utente_transicao_estado (estado_anterior/estado_novo) para
# haver um registo auditável de quando e porquê um utente voltou a ficar
# ativo; data_transicao por omissão é a data atual mas pode ser retroativa.
@router.put("/{utente_id}/ativar", response_model=UtenteResumo)
def ativar(utente_id: int, dados: UtenteAtivar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    utente = conn.execute("SELECT estado FROM utente WHERE id = %s", (utente_id,)).fetchone()
    if utente is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    if utente["estado"] == "ATIVO":
        raise HTTPException(status_code=400, detail="Utente já está ativo")
    if not dados.motivo.strip():
        raise HTTPException(status_code=400, detail="Indica o motivo.")

    data_transicao = dados.data_transicao or date.today()

    conn.execute("UPDATE utente SET estado = 'ATIVO' WHERE id = %s", (utente_id,))

    conn.execute(
        """
        INSERT INTO utente_transicao_estado
            (utente_id, estado_anterior, estado_novo, data_transicao, motivo, registada_por)
        VALUES (%s, %s, 'ATIVO', %s, %s, %s)
        """,
        (utente_id, utente["estado"], data_transicao, dados.motivo, utilizador["id"]),
    )

    return obter(utente_id, conn, utilizador)


# PUT /utentes/{utente_id}/inativar — inativa um utente (ex. alta/óbito).
# RF03/RF07: um utente inativo deixa de aparecer na listagem por omissão e
# sai do planeamento de voltas. Mesma lógica de auditoria da transição que
# em ativar().
@router.put("/{utente_id}/inativar", response_model=UtenteResumo)
def inativar(utente_id: int, dados: UtenteInativar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    utente = conn.execute("SELECT estado FROM utente WHERE id = %s", (utente_id,)).fetchone()
    if utente is None:
        raise HTTPException(status_code=404, detail="Utente não encontrado")

    if utente["estado"] == "INATIVO":
        raise HTTPException(status_code=400, detail="Utente já está inativo")
    if not dados.motivo.strip():
        raise HTTPException(status_code=400, detail="Indica o motivo.")

    # RF03: inativar "retira o utente do planeamento". Uma visita já em curso
    # não se cancela às escondidas — tem de ser concluída primeiro.
    em_curso = conn.execute(
        """
        SELECT vo.id AS volta_id, vo.data
        FROM visita v
        JOIN paragem pa ON pa.id = v.paragem_id
        JOIN volta vo ON vo.id = pa.volta_id
        WHERE v.utente_id = %s AND v.estado = 'EM_CURSO'
        LIMIT 1
        """,
        (utente_id,),
    ).fetchone()
    if em_curso:
        raise HTTPException(
            status_code=409,
            detail=(
                f"O utente tem uma visita em curso (volta #{em_curso['volta_id']} de "
                f"{em_curso['data']:%d/%m/%Y}). Conclui-a antes de o inativar."
            ),
        )

    # Cancela as visitas pendentes/planeadas, com o motivo da inativação.
    motivo_visitas = f"Utente inativado: {dados.motivo.strip()}"[:300]
    conn.execute(
        """
        UPDATE visita SET estado = 'CANCELADA', motivo_cancelamento = %s
        WHERE utente_id = %s AND estado IN ('PENDENTE', 'PLANEADA')
        """,
        (motivo_visitas, utente_id),
    )
    # Uma volta confirmada tem de ter pelo menos uma visita não cancelada
    # (fn_validar_volta_atual). Se este utente era o único dessa volta, a
    # volta fica sem objeto e é cancelada também — senão a BD recusava a
    # inativação no commit e não haveria forma de a desbloquear.
    conn.execute(
        """
        UPDATE volta vo
        SET estado = 'CANCELADA', motivo_cancelamento = %s
        WHERE vo.estado IN ('CONFIRMADA', 'EM_CURSO')
          AND vo.id IN (
              SELECT pa.volta_id FROM paragem pa
              JOIN visita v ON v.paragem_id = pa.id
              WHERE v.utente_id = %s
          )
          AND NOT EXISTS (
              SELECT 1 FROM paragem pa
              JOIN visita v ON v.paragem_id = pa.id
              WHERE pa.volta_id = vo.id AND v.estado <> 'CANCELADA'
          )
        """,
        ("Volta sem visitas: único utente foi inativado", utente_id),
    )

    data_transicao = dados.data_transicao or date.today()

    conn.execute("UPDATE utente SET estado = 'INATIVO' WHERE id = %s", (utente_id,))

    conn.execute(
        """
        INSERT INTO utente_transicao_estado
            (utente_id, estado_anterior, estado_novo, data_transicao, motivo, registada_por)
        VALUES (%s, %s, 'INATIVO', %s, %s, %s)
        """,
        (utente_id, utente["estado"], data_transicao, dados.motivo, utilizador["id"]),
    )

    return obter(utente_id, conn, utilizador)