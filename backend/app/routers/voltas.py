from contextlib import contextmanager
from datetime import date, datetime, time
from typing import Optional
from zoneinfo import ZoneInfo

import psycopg
from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import (
    VisitaAgendaResumo,
    VisitaCancelar,
    VisitaHorariosReaisAtualizar,
    VoltaCriar,
    VoltaHorariosReaisAtualizar,
    VoltaResumo,
)
from app.services.horarios_volta import (
    HORA_LIMITE_BEJA_PADRAO,
    VisitaAgendaItem,
    _garantir_tz,
    ajustar_por_atraso_saida,
    ajustar_por_atraso_visita,
    ajustar_por_retirada_visita,
    calcular_resumo_volta,
    planear_horarios_volta,
)
from app.services.rotas_ors import RotaIndisponivel, calcular_rota

from app.services.permissoes_visitas import (
    MEMBRO_VISITA_SQL, MEMBRO_VOLTA_SQL, LEITURA_VISITA_SQL, LEITURA_VOLTA_SQL,
    ESTADO_OCORRENCIA_SQL, ESTADO_HORARIOS_SQL, parametros_permissao,
    exigir_execucao_visita, exigir_execucao_volta,
)

router = APIRouter(prefix="/voltas", tags=["voltas"])

LISBOA = ZoneInfo("Europe/Lisbon")
DURACAO_VISITA_PADRAO_MIN = 30
# O ORS é conservador nas estradas nacionais (ex.: Beja -> Serpa, 33 min no
# ORS contra ~22 min reais, por assumir ~60 km/h na IP8). Hipótese de
# trabalho até validar com a ULSBA: multiplicar o tempo do ORS por 0,7.
# Configurável em parametro_sistema (chave FATOR_TEMPO_VIAGEM).
FATOR_TEMPO_VIAGEM_PADRAO = 0.7


def _normalizar_dt(dt: Optional[datetime]) -> Optional[datetime]:
    return _garantir_tz(dt) if dt is not None else None


@contextmanager
def _tratar_erro_bd(conn):
    try:
        yield
    except psycopg.Error as erro:
        conn.rollback()
        mensagem = str(erro).split("\n", 1)[0]
        raise HTTPException(status_code=400, detail=mensagem) from erro


def _auditar_horarios_reais(conn, entidade, entidade_id, utilizador_id, inicio_anterior, fim_anterior, inicio_novo, fim_novo):
    campos = ("partida_real", "regresso_real") if entidade == "volta" else ("inicio_real", "fim_real")
    conn.execute("""
        INSERT INTO auditoria (entidade, entidade_id, operacao, utilizador_id,
                               valores_anteriores, valores_novos, motivo)
        VALUES (%s, %s, 'UPDATE', %s,
                jsonb_build_object(%s::text, %s::timestamptz, %s::text, %s::timestamptz),
                jsonb_build_object(%s::text, %s::timestamptz, %s::text, %s::timestamptz),
                'Registo de horários reais')
    """, (entidade, str(entidade_id), utilizador_id,
          campos[0], inicio_anterior, campos[1], fim_anterior,
          campos[0], inicio_novo, campos[1], fim_novo))


def _obter_hora_limite_beja(conn) -> time:
    # Hora-limite de regresso a Beja (RF19/RF39) é um parâmetro de sistema
    # configurável, não uma constante fixa no código. parametro_sistema
    # guarda histórico de valores (várias linhas com valido_desde
    # diferentes); por isso filtra-se por "valido_desde <= now()" e
    # escolhe-se o mais recente (valido_desde DESC) — o valor em vigor
    # agora, não todo o histórico. 'HORARIO_FIM_VISITAS' é um nome de chave
    # legado que ainda pode existir em bases de dados mais antigas; a
    # ordenação por CASE garante que, se ambas as chaves existirem,
    # 'HORA_LIMITE_REGRESSO_BEJA' (o nome atual) tem sempre prioridade.
    row = conn.execute(
        """
        SELECT valor
        FROM parametro_sistema
        WHERE chave IN ('HORA_LIMITE_REGRESSO_BEJA', 'HORARIO_FIM_VISITAS')
          AND valido_desde <= now()
        ORDER BY CASE WHEN chave = 'HORA_LIMITE_REGRESSO_BEJA' THEN 0 ELSE 1 END,
                 valido_desde DESC
        LIMIT 1
        """
    ).fetchone()

    if row and row.get("valor"):
        try:
            partes = str(row["valor"]).strip().split(":")
            return time(int(partes[0]), int(partes[1]))
        except (ValueError, IndexError):
            # Valor gravado em formato inesperado (não "HH:MM") — cai para o
            # padrão em vez de rebentar o pedido inteiro por um parâmetro
            # mal configurado.
            pass

    return HORA_LIMITE_BEJA_PADRAO


def _obter_fator_tempo_viagem(conn) -> float:
    # Mesmo padrão da hora-limite: valor em vigor (o mais recente já válido),
    # com o padrão se não existir ou estiver mal configurado.
    row = conn.execute(
        """
        SELECT valor
        FROM parametro_sistema
        WHERE chave = 'FATOR_TEMPO_VIAGEM'
          AND valido_desde <= now()
        ORDER BY valido_desde DESC
        LIMIT 1
        """
    ).fetchone()
    if row and row.get("valor"):
        try:
            fator = float(str(row["valor"]).replace(",", "."))
            if 0 < fator <= 2:
                return fator
        except ValueError:
            pass
    return FATOR_TEMPO_VIAGEM_PADRAO


def _estimar_rota_volta(conn, local_ids: list[int]) -> Optional[dict]:
    # Rota por estrada Base -> locais (pela ordem das paragens) -> Base.
    # Devolve None (sem bloquear a criação da volta) se faltar a base ou as
    # coordenadas de algum local, ou se o ORS estiver indisponível.
    linhas = conn.execute(
        """
        SELECT id, tipo::text AS tipo,
               ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng
        FROM local
        WHERE (id = ANY(%s) OR tipo = 'BASE') AND geom IS NOT NULL
        ORDER BY id
        """,
        (local_ids,),
    ).fetchall()
    base = next((l for l in linhas if l["tipo"] == "BASE"), None)
    coordenadas = {l["id"]: (l["lat"], l["lng"]) for l in linhas}
    if base is None or any(local_id not in coordenadas for local_id in local_ids):
        return None

    ponto_base = (base["lat"], base["lng"])
    pontos = [ponto_base, *(coordenadas[local_id] for local_id in local_ids), ponto_base]
    try:
        return calcular_rota(pontos)
    except RotaIndisponivel:
        return None


def _carregar_visitas_para_ajuste(volta_id: int, conn) -> list[VisitaAgendaItem]:
    # Carrega todas as visitas da volta (de todas as paragens) no formato
    # VisitaAgendaItem esperado pelas funções de ajuste de horário do
    # serviço horarios_volta — a conversão linha SQL -> dataclass fica aqui
    # para o serviço continuar sem depender do formato das queries.
    linhas = conn.execute(
        """
        SELECT vis.id AS visita_id,
               p.ordem AS paragem_ordem,
               vis.estado,
               vis.inicio_previsto,
               vis.fim_previsto,
               vis.inicio_real,
               vis.fim_real
        FROM paragem p
        JOIN visita vis ON vis.paragem_id = p.id
        WHERE p.volta_id = %s
        ORDER BY p.ordem, vis.inicio_previsto NULLS LAST, vis.id
        """,
        (volta_id,),
    ).fetchall()

    return [
        VisitaAgendaItem(
            visita_id=linha["visita_id"],
            paragem_ordem=linha["paragem_ordem"],
            estado=linha["estado"],
            inicio_previsto=linha["inicio_previsto"],
            fim_previsto=linha["fim_previsto"],
            inicio_real=linha["inicio_real"],
            fim_real=linha["fim_real"],
        )
        for linha in linhas
    ]


@router.get("", response_model=list[VoltaResumo])
def listar(
    data_inicio: date,
    data_fim: date,
    equipa_id: Optional[int] = None,
    viatura_id: Optional[int] = None,
    profissional_id: Optional[int] = None,
    estado: Optional[str] = None,
    conn=Depends(get_conn),
    utilizador: dict = Depends(get_current_user),
):
    # Lista voltas no intervalo [data_inicio, data_fim], com filtros
    # opcionais por equipa/viatura/profissional/estado. O filtro por
    # profissional_id é indireto: não há profissional_id na tabela volta,
    # por isso traduz-se para "a equipa da volta tem este profissional como
    # membro em vigor" via subquery a equipa_membro.
    base = """
        SELECT v.id, v.data, v.designacao, v.estado,
               v.equipa_id, e.codigo AS equipa_codigo,
               v.viatura_id, vi.matricula AS viatura_matricula,
               v.partida_prevista, v.regresso_previsto
        FROM volta v
        LEFT JOIN equipa e ON e.id = v.equipa_id
        LEFT JOIN viatura vi ON vi.id = v.viatura_id
    """
    condicoes = ["v.data BETWEEN %s AND %s"]
    parametros = [data_inicio, data_fim]

    if equipa_id is not None:
        condicoes.append("v.equipa_id=%s")
        parametros.append(equipa_id)

    if viatura_id is not None:
        condicoes.append("v.viatura_id=%s")
        parametros.append(viatura_id)

    if profissional_id is not None:
        condicoes.append("""
            v.equipa_id IN (
                SELECT em_prof.equipa_id
                FROM equipa_membro em_prof
                WHERE em_prof.profissional_id = %s AND em_prof.valido_ate IS NULL
            )
        """)
        parametros.append(profissional_id)

    if estado is not None:
        condicoes.append("v.estado=%s")
        parametros.append(estado)

    # Inclui a escala histórica para que uma mudança de equipa não retire
    # ao profissional o acesso às voltas em que efetivamente participou.
    if not utilizador["vista_geral"]:
        condicoes.append(LEITURA_VOLTA_SQL)
        parametros.extend([utilizador["id"], utilizador["id"]])

    query = base + " WHERE " + " AND ".join(condicoes) + " ORDER BY v.partida_prevista"
    return conn.execute(query, parametros).fetchall()


@router.get("/visitas", response_model=list[VisitaAgendaResumo])
def listar_visitas(
    data_inicio: date,
    data_fim: date,
    utente_id: Optional[int] = None,
    profissional_id: Optional[int] = None,
    estado: Optional[str] = None,
    conn=Depends(get_conn),
    utilizador: dict = Depends(get_current_user),
):
    # Agenda de visitas (não de voltas): uma linha por visita individual,
    # para calendários/listas onde a unidade relevante é "quem vai a casa
    # de quem e quando", não a volta inteira. equipa_executante_id permite
    # que uma visita concreta seja reatribuída a uma equipa diferente da
    # equipa da volta (ex. troca pontual) — por isso o "dono" da visita para
    # efeitos de filtro/scoping é sempre COALESCE(vis.equipa_executante_id,
    # v.equipa_id): usa a equipa específica da visita se existir, senão cai
    # para a equipa da volta.
    base = f"""
        SELECT vis.id AS visita_id,
               v.id AS volta_id,
               v.data AS data_volta,
               v.estado AS volta_estado,
               vis.utente_id,
               u.nome AS utente_nome,
               u.numero_utente AS utente_numero,
               vis.estado AS visita_estado,
               vis.inicio_previsto,
               vis.fim_previsto,
               vis.inicio_real,
               vis.fim_real,
               e.codigo AS equipa_codigo,
               vi.matricula AS viatura_matricula,
               l.nome AS local_nome,
               l.morada AS local_morada,
               (perm.membro AND ({ESTADO_OCORRENCIA_SQL})) AS pode_registar_ocorrencias,
               (perm.membro AND ({ESTADO_HORARIOS_SQL})) AS pode_registar_horarios
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        JOIN volta v ON v.id = p.volta_id
        JOIN utente u ON u.id = vis.utente_id
        JOIN local l ON l.id = p.local_id
        LEFT JOIN equipa e ON e.id = COALESCE(vis.equipa_executante_id, v.equipa_id)
        LEFT JOIN viatura vi ON vi.id = v.viatura_id
        CROSS JOIN LATERAL (SELECT (%s AND {MEMBRO_VISITA_SQL}) AS membro) perm
    """
    condicoes = ["v.data BETWEEN %s AND %s"]
    parametros = [*parametros_permissao(utilizador), data_inicio, data_fim]

    if utente_id is not None:
        condicoes.append("vis.utente_id = %s")
        parametros.append(utente_id)

    if profissional_id is not None:
        condicoes.append("""
            COALESCE(vis.equipa_executante_id, v.equipa_id) IN (
                SELECT em_prof.equipa_id
                FROM equipa_membro em_prof
                WHERE em_prof.profissional_id = %s AND em_prof.valido_ate IS NULL
            )
        """)
        parametros.append(profissional_id)

    if estado is not None:
        condicoes.append("vis.estado = %s")
        parametros.append(estado)

    if not utilizador["vista_geral"]:
        condicoes.append(LEITURA_VISITA_SQL)
        parametros.extend([utilizador["id"], utilizador["id"]])

    query = (
        base
        + " WHERE "
        + " AND ".join(condicoes)
        + " ORDER BY COALESCE(vis.inicio_previsto, v.partida_prevista), p.ordem"
    )
    return conn.execute(query, parametros).fetchall()


def _validar_viatura_para_data(viatura_id: int, data: date, conn) -> None:
    """Valida a viatura da frota para a volta, sem consultar a equipa.

    A viatura é um recurso da volta; as visitas dessa volta partilham-na
    através de paragem.volta_id. A validação não depende de equipa_id.
    """
    viatura = conn.execute(
        "SELECT estado FROM viatura WHERE id = %s",
        (viatura_id,),
    ).fetchone()
    if viatura is None:
        raise HTTPException(status_code=404, detail="Viatura não encontrada.")
    if viatura["estado"] != "OPERACIONAL":
        raise HTTPException(status_code=409, detail="A viatura não está operacional.")

    bloqueio = conn.execute(
        """
        SELECT 1 FROM viatura_bloqueio
        WHERE viatura_id = %s AND data_inicio <= %s AND data_fim >= %s
        LIMIT 1
        """,
        (viatura_id, data, data),
    ).fetchone()
    if bloqueio:
        raise HTTPException(status_code=409, detail="A viatura está bloqueada na data selecionada.")


@router.post("", status_code=201)
def criar(dados: VoltaCriar, conn=Depends(get_conn), utilizador: dict = Depends(get_current_user)):
    # A viatura é escolhida autonomamente para esta volta, sem associação
    # permanente à equipa. Validar também no backend (não só no React).
    _validar_viatura_para_data(dados.viatura_id, dados.data, conn)

    # Cria uma volta já em RASCUNHO (fica pendente de confirmação — ver
    # confirmar() abaixo) a partir de uma lista de utentes a visitar: agrupa
    # os utentes por local (várias visitas no mesmo local tornam-se uma
    # única paragem), gera o horário sequencial de cada visita e já atribui
    # a equipa inteira como escala por omissão.
    utentes = conn.execute(
        "SELECT id, local_id FROM utente WHERE id = ANY(%s)",
        (dados.utente_ids,),
    ).fetchall()
    local_por_utente = {u["id"]: u["local_id"] for u in utentes}

    # Agrupa os utentes pelo local onde vivem: utentes no mesmo local_id
    # partilham uma única paragem física (não faz sentido criar duas
    # paragens para a mesma morada).
    agrupado: dict[int, list[int]] = {}

    # A ordem das paragens segue a ordem de dados.utente_ids (ordem de
    # seleção no frontend) — o SELECT acima não garante nenhuma ordem
    # (ANY(%s) não preserva a ordem do array em Postgres), por isso não se
    # pode iterar sobre `utentes` diretamente.
    for utente_id in dados.utente_ids:
        local_id = local_por_utente.get(utente_id)
        if local_id is None:
            # Utente inexistente ou sem local associado — não entra em
            # nenhuma paragem (silenciosamente ignorado, não gera erro 404
            # para não bloquear a criação da volta por um único id inválido).
            continue

        if local_id not in agrupado:
            agrupado[local_id] = []

        agrupado[local_id].append(utente_id)

    # 9:30 é a hora local de Portugal em que a equipa parte de Beja: tem de
    # ficar associada ao fuso (Europe/Lisbon), senão o psycopg envia-a "nua" e
    # o Postgres (sessão em UTC) grava-a como se já fosse UTC — desvio de 1h
    # no horário de verão (DST).
    partida = datetime.combine(dados.data, time(9, 30), tzinfo=LISBOA)

    total_visitas = sum(len(utente_ids) for utente_ids in agrupado.values())
    if total_visitas == 0:
        raise HTTPException(status_code=400, detail="Seleciona pelo menos um utente para criar a volta.")

    # Deslocações por estrada (OpenRouteService): Base -> paragens -> Base,
    # com o tempo corrigido por FATOR_TEMPO_VIAGEM. Se não for possível
    # (ORS em baixo, local sem coordenadas, ...), a volta é criada na mesma
    # sem tempo de deslocação, como antes, e a ficha mostra "Por calcular".
    local_ids = list(agrupado.keys())
    rota = _estimar_rota_volta(conn, local_ids)
    tempos_viagem_min: Optional[list[int]] = None
    if rota is not None:
        fator = _obter_fator_tempo_viagem(conn)
        tempos_viagem_min = [round(t["duracao_min"] * fator) for t in rota["trocos"]]

    # Horário de cada visita (DURACAO_VISITA_PADRAO_MIN cada; ainda não há
    # duração por utente, RF39/RF21) com a deslocação até cada paragem, e
    # regresso previsto = fim da última visita + regresso à base.
    horarios, regresso_previsto = planear_horarios_volta(
        partida=partida,
        visitas_por_paragem=[len(utente_ids) for utente_ids in agrupado.values()],
        duracao_visita_min=DURACAO_VISITA_PADRAO_MIN,
        tempos_viagem_min=tempos_viagem_min,
    )

    # Janela horária (RF19/RF39): rejeita criar uma volta cujas visitas e
    # deslocações já ultrapassariam a hora-limite de regresso a Beja. Ao
    # contrário do atraso registado numa volta já em curso (esse só avisa,
    # nunca bloqueia — já aconteceu e tem de poder ser registado na mesma),
    # aqui ainda há tempo de ajustar o plano antes de o confirmar.
    hora_limite = _obter_hora_limite_beja(conn)
    limite = datetime.combine(dados.data, hora_limite, tzinfo=LISBOA)
    if regresso_previsto > limite:
        deslocacao = (
            f" e {sum(tempos_viagem_min)} min de deslocação" if tempos_viagem_min is not None else ""
        )
        raise HTTPException(
            status_code=400,
            detail=(
                f"Com {total_visitas} visita(s) de {DURACAO_VISITA_PADRAO_MIN} min cada{deslocacao}, "
                f"esta volta só terminaria às {regresso_previsto.strftime('%H:%M')}, depois da hora-limite "
                f"de regresso a Beja ({hora_limite.strftime('%H:%M')}). Reduz o número de utentes ou cria "
                f"mais do que uma volta."
            ),
        )

    # distancia_estimada_km e metodo_distancia têm de ir juntos (constraint
    # ck_volta_distancia_estimada), tal como ficam ambos nulos sem rota.
    distancia_estimada_km = rota["distancia_km"] if rota is not None else None
    metodo_distancia = "ENCAMINHAMENTO_EXTERNO" if rota is not None else None
    tempo_deslocacao_min = sum(tempos_viagem_min) if tempos_viagem_min is not None else None

    try:
        volta_id = conn.execute(
            """
            INSERT INTO volta (data, equipa_id, viatura_id, partida_prevista, regresso_previsto, criada_por,
                               distancia_estimada_km, metodo_distancia, tempo_deslocacao_estimado_min)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s::metodo_distancia, %s)
            RETURNING id
            """,
            (dados.data, dados.equipa_id, dados.viatura_id, partida, regresso_previsto, utilizador["id"],
             distancia_estimada_km, metodo_distancia, tempo_deslocacao_min),
        ).fetchone()["id"]
    except psycopg.Error as erro:
        conn.rollback()
        raise HTTPException(status_code=400, detail=str(erro).split("\n", 1)[0]) from erro

    # Escala por omissão: a composição atual da equipa (ajustável depois).
    # Sem isto, volta_profissional fica sempre vazia e uma visita nunca
    # consegue passar a CONCLUIDA (exige pelo menos um participante, e o
    # participante é inferido daqui quando não é registado à mão).
    conn.execute(
        """
        INSERT INTO volta_profissional (volta_id, profissional_id)
        SELECT %s, em.profissional_id
        FROM equipa_membro em
        WHERE em.equipa_id = %s AND em.valido_ate IS NULL
        """,
        (volta_id, dados.equipa_id),
    )

    # Cada visita tem o seu horário próprio (calculado acima). Antes, todas as
    # visitas ficavam com o horário da volta toda (9:30-16:00) repetido —
    # parecia um erro a quem via a ficha e desencadeava alertas de
    # sobreposição/soma sem sentido no resumo.
    for indice, (local_id, utente_ids) in enumerate(agrupado.items()):
        # Distância por estrada desde a paragem anterior (ou desde a Base).
        distancia_troco = rota["trocos"][indice]["distancia_km"] if rota is not None else None
        paragem_id = conn.execute(
            """
            INSERT INTO paragem (volta_id, ordem, local_id, distancia_desde_anterior_km)
            VALUES (%s, %s, %s, %s)
            RETURNING id
            """,
            (volta_id, indice + 1, local_id, distancia_troco),
        ).fetchone()["id"]

        for utente_id, (inicio_visita, fim_visita) in zip(utente_ids, horarios[indice]):
            # Se o utente tem uma visita PENDENTE (ex.: retirada de outra
            # volta para ajustar o regresso a Beja), é essa que fica agendada
            # aqui, em vez de se criar outra e deixar a pendente esquecida.
            reaproveitada = conn.execute(
                """
                UPDATE visita
                SET paragem_id = %s, equipa_executante_id = %s, estado = 'PLANEADA',
                    inicio_previsto = %s, fim_previsto = %s
                WHERE id = (
                    SELECT id FROM visita
                    WHERE utente_id = %s AND estado = 'PENDENTE'
                    ORDER BY criada_em, id
                    LIMIT 1
                    FOR UPDATE
                )
                RETURNING id
                """,
                (paragem_id, dados.equipa_id, inicio_visita, fim_visita, utente_id),
            ).fetchone()
            if reaproveitada is not None:
                continue
            conn.execute(
                """
                INSERT INTO visita (utente_id, paragem_id, equipa_executante_id, estado, inicio_previsto, fim_previsto, criada_por)
                VALUES (%s, %s, %s, 'PLANEADA', %s, %s, %s)
                """,
                (utente_id, paragem_id, dados.equipa_id, inicio_visita, fim_visita, utilizador["id"]),
            )

    return {"id": volta_id}


def _procurar_volta_em_conflito(volta_id: int, campo: str, conn):
    # Devolve a outra volta (CONFIRMADA/EM_CURSO) que partilha a mesma
    # viatura/equipa desta e cujo horário se sobrepõe — para a mensagem de
    # erro poder dizer exatamente qual é o conflito, em vez de só recusar.
    coluna = "viatura_id" if campo == "viatura" else "equipa_id"
    return conn.execute(
        f"""
        SELECT v2.id, v2.partida_prevista, v2.regresso_previsto
        FROM volta v1
        JOIN volta v2
            ON v2.{coluna} = v1.{coluna}
           AND v2.id != v1.id
           AND v2.estado IN ('CONFIRMADA', 'EM_CURSO')
           AND tstzrange(v2.partida_prevista, v2.regresso_previsto)
               && tstzrange(v1.partida_prevista, v1.regresso_previsto)
        WHERE v1.id = %s
        LIMIT 1
        """,  # nosec: `coluna` vem só de uma constante interna, nunca de input do pedido
        (volta_id,),
    ).fetchone()


def _mensagem_conflito_confirmacao(erro: psycopg.Error, volta_id: int, conn) -> str:
    # ex_volta_viatura_sem_sobreposicao / ex_volta_equipa_sem_sobreposicao
    # (migração 0001) só se aplicam a voltas CONFIRMADA/EM_CURSO — por isso
    # só disparam agora, ao confirmar, não na criação em RASCUNHO. Ao
    # contrário dos triggers DEFERRABLE INITIALLY DEFERRED, uma violação de
    # EXCLUDE dá erro imediato no próprio INSERT/UPDATE, não só no commit.
    texto = str(erro)
    if "ex_volta_viatura_sem_sobreposicao" in texto:
        campo = "viatura"
    elif "ex_volta_equipa_sem_sobreposicao" in texto:
        campo = "equipa"
    else:
        return texto.split("\n", 1)[0]

    conflito = _procurar_volta_em_conflito(volta_id, campo, conn)
    if conflito is None:
        return f"Esta {campo} já está confirmada noutra volta com horário sobreposto nesta data."

    inicio = conflito["partida_prevista"].astimezone(LISBOA).strftime("%H:%M")
    fim = conflito["regresso_previsto"].astimezone(LISBOA).strftime("%H:%M")
    return (
        f"Esta {campo} já está confirmada na Volta #{conflito['id']}, das {inicio} às {fim}. "
        f"Ajusta o horário ou escolhe outra {campo} antes de confirmar."
    )


def _commit_ou_erro(conn):
    # get_conn() só faz commit quando a dependência do FastAPI é fechada, o
    # que acontece DEPOIS da resposta HTTP já ter sido enviada ao cliente —
    # uma falha nesse commit (p.ex. um trigger DEFERRABLE INITIALLY DEFERRED
    # como trg_volta_validar_confirmacao, que só corre no COMMIT) fica
    # invisível ao cliente, que recebe sempre 200 mesmo sem nada ter sido
    # gravado. Ao comitar aqui dentro do próprio handler, uma falha é
    # apanhada antes da resposta ser construída e devolvida como erro real.
    try:
        conn.commit()
    except psycopg.Error as erro:
        conn.rollback()
        mensagem = str(erro).split("\n", 1)[0]
        raise HTTPException(status_code=400, detail=mensagem) from erro


@router.put("/{volta_id}/confirmar")
def confirmar(volta_id: int, conn=Depends(get_conn), utilizador: dict = Depends(get_current_user)):
    # ck_volta_confirmada_completa (migração 0001) exige confirmada_por e
    # confirmada_em preenchidos para qualquer estado que não seja
    # RASCUNHO/CANCELADA — sem este passo, nunca é possível avançar uma
    # volta para CONFIRMADA/EM_CURSO/CONCLUIDA.
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    volta = conn.execute(f"SELECT estado FROM volta v WHERE v.id = %s {ambito} FOR UPDATE OF v", parametros).fetchone()
    if volta is None:
        raise HTTPException(status_code=404, detail="Volta não encontrada")
    if volta["estado"] != "RASCUNHO":
        raise HTTPException(status_code=400, detail="Só é possível confirmar uma volta em rascunho")

    detalhes = conn.execute(
        "SELECT viatura_id, data FROM volta WHERE id = %s", (volta_id,)
    ).fetchone()
    if detalhes and detalhes["viatura_id"] is not None:
        _validar_viatura_para_data(detalhes["viatura_id"], detalhes["data"], conn)

    try:
        conn.execute(
            """
            UPDATE volta
            SET estado = 'CONFIRMADA', confirmada_por = %s, confirmada_em = now()
            WHERE id = %s
            """,
            (utilizador["id"], volta_id),
        )
    except psycopg.Error as erro:
        conn.rollback()
        raise HTTPException(status_code=409, detail=_mensagem_conflito_confirmacao(erro, volta_id, conn)) from erro

    _commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)


@router.put("/{volta_id}/concluir")
def concluir(volta_id: int, conn=Depends(get_conn), utilizador: dict = Depends(get_current_user)):
    # Concluir é uma operação administrativa/da tripulação, mas nunca fabrica
    # horários reais nem participantes. Cada visita é registada antes de fechar.
    if utilizador["perfil"] != "COORDENADOR":
        exigir_execucao_volta(conn, utilizador, volta_id)
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    volta = conn.execute(f"SELECT estado FROM volta v WHERE v.id = %s {ambito} FOR UPDATE OF v", parametros).fetchone()
    if volta is None:
        raise HTTPException(404, "Volta não encontrada")
    if volta["estado"] not in ("CONFIRMADA", "EM_CURSO"):
        raise HTTPException(409, "Só é possível concluir uma volta confirmada ou em curso.")
    pendentes = conn.execute("""
        SELECT EXISTS (SELECT 1 FROM visita vis JOIN paragem pa ON pa.id = vis.paragem_id
                       WHERE pa.volta_id = %s AND vis.estado NOT IN ('CONCLUIDA','CANCELADA')) AS tem
    """, (volta_id,)).fetchone()["tem"]
    if pendentes:
        raise HTTPException(409, "Registe os horários reais das visitas por um profissional autorizado ou cancele as visitas não realizadas antes de concluir a volta.")
    conn.execute("UPDATE volta SET estado = 'CONCLUIDA' WHERE id = %s", (volta_id,))
    _commit_ou_erro(conn)
    return obter(volta_id, conn, utilizador)


@router.get("/{volta_id}")
def obter(volta_id: int, conn=Depends(get_conn), utilizador: dict = Depends(get_current_user)):
    # Ficha completa de uma volta: dados da volta + todas as paragens (com
    # coordenadas para o mapa) + todas as visitas de cada paragem + um
    # resumo calculado (durações, distâncias, alertas de coerência,
    # hora-limite de Beja) produzido pelo serviço horarios_volta. Também é
    # reutilizado como função auxiliar (não só como endpoint): confirmar(),
    # concluir(), registar_horarios_reais_volta/visita() e
    # cancelar_visita() chamam-na diretamente no final para devolver a
    # ficha já atualizada, em vez de duplicar esta query de leitura.
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [*parametros_permissao(utilizador), *parametros_permissao(utilizador), volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    volta = conn.execute(
        f"""
        SELECT v.id, v.data, v.designacao, v.estado,
               v.equipa_id, e.codigo AS equipa_codigo,
               v.viatura_id, vi.matricula AS viatura_matricula,
               v.partida_prevista, v.regresso_previsto,
               v.partida_real, v.regresso_real,
               v.distancia_estimada_km, v.metodo_distancia,
               v.distancia_real_km, v.fonte_distancia_real,
               v.tempo_deslocacao_estimado_min,
               (%s AND {MEMBRO_VOLTA_SQL} AND v.estado IN ('CONFIRMADA','EM_CURSO')) AS pode_registar_horarios,
               -- Ocorrências gerais da volta: mesmos estados aceites em POST /ocorrencias.
               (%s AND {MEMBRO_VOLTA_SQL} AND v.estado IN ('CONFIRMADA','EM_CURSO','CONCLUIDA')) AS pode_registar_ocorrencias
        FROM volta v
        LEFT JOIN equipa e ON e.id = v.equipa_id
        LEFT JOIN viatura vi ON vi.id = v.viatura_id
        WHERE v.id = %s {ambito}
        """,
        parametros,
    ).fetchone()

    if volta is None:
        raise HTTPException(status_code=404, detail="Volta não encontrada")

    linhas = conn.execute(
        f"""
        SELECT p.id AS paragem_id, p.ordem, p.local_id,
               p.distancia_desde_anterior_km,
               l.nome AS local_nome, l.morada AS local_morada,
               ST_Y(l.geom::geometry) AS lat, ST_X(l.geom::geometry) AS lng,
               vis.id AS visita_id, vis.utente_id, u.nome AS utente_nome,
               vis.estado AS visita_estado,
               vis.inicio_previsto, vis.fim_previsto,
               vis.duracao_estimada_min,
               vis.inicio_real, vis.fim_real,
               vis.duracao_real_min,
               ficha.urgencia_designacao, ficha.urgencia_cor, ficha.urgencia_ordem, ficha.ultima_visita,
               COALESCE(perm.membro AND ({ESTADO_OCORRENCIA_SQL}), FALSE) AS pode_registar_ocorrencias,
               COALESCE(perm.membro AND ({ESTADO_HORARIOS_SQL}), FALSE) AS pode_registar_horarios
        FROM paragem p
        JOIN volta v ON v.id = p.volta_id
        JOIN local l ON l.id = p.local_id
        LEFT JOIN visita vis ON vis.paragem_id = p.id
        LEFT JOIN utente u ON u.id = vis.utente_id
        LEFT JOIN vw_utente_ficha ficha ON ficha.utente_id = vis.utente_id
        CROSS JOIN LATERAL (SELECT (%s AND {MEMBRO_VISITA_SQL}) AS membro) perm
        WHERE p.volta_id = %s
        ORDER BY p.ordem, vis.inicio_previsto NULLS LAST, vis.id
        """,
        (*parametros_permissao(utilizador), volta_id),
    ).fetchall()

    paragens = {}

    # A query devolve uma linha por (paragem, visita) — mesmo padrão de
    # _agrupar_equipas em equipas.py: agrupa-se aqui por paragem_id, com as
    # visitas de cada paragem juntas numa lista.
    for linha in linhas:
        paragem_id = linha["paragem_id"]

        if paragem_id not in paragens:
            paragens[paragem_id] = {
                "ordem": linha["ordem"],
                "local_nome": linha["local_nome"],
                "local_morada": linha["local_morada"],
                "lat": linha["lat"],
                "lng": linha["lng"],
                "distancia_desde_anterior_km": (
                    float(linha["distancia_desde_anterior_km"])
                    if linha.get("distancia_desde_anterior_km") is not None
                    else None
                ),
                "visitas": [],
            }

        if linha["visita_id"] is not None:
            paragens[paragem_id]["visitas"].append({
                "visita_id": linha["visita_id"],
                "utente_id": linha["utente_id"],
                "utente_nome": linha["utente_nome"],
                "visita_estado": linha["visita_estado"],
                "pode_registar_ocorrencias": linha["pode_registar_ocorrencias"],
                "pode_registar_horarios": linha["pode_registar_horarios"],
                "inicio_previsto": linha["inicio_previsto"],
                "fim_previsto": linha["fim_previsto"],
                "duracao_estimada_min": linha.get("duracao_estimada_min"),
                "inicio_real": linha["inicio_real"],
                "fim_real": linha["fim_real"],
                "duracao_real_min": (
                    float(linha["duracao_real_min"])
                    if linha.get("duracao_real_min") is not None
                    else None
                ),
                "urgencia_designacao": linha["urgencia_designacao"],
                "urgencia_cor": linha["urgencia_cor"],
                "urgencia_ordem": linha.get("urgencia_ordem"),
                "ultima_visita": linha.get("ultima_visita"),
            })

    lista_paragens = list(paragens.values())
    volta["pode_concluir"] = volta["estado"] in ("CONFIRMADA", "EM_CURSO") and (
        utilizador["perfil"] == "COORDENADOR" or volta["pode_registar_horarios"]
    )
    hora_limite_beja = _obter_hora_limite_beja(conn)

    volta["paragens"] = lista_paragens
    volta["resumo"] = calcular_resumo_volta(
        data_volta=volta["data"],
        partida_prevista=volta["partida_prevista"],
        regresso_previsto=volta["regresso_previsto"],
        partida_real=volta.get("partida_real"),
        regresso_real=volta.get("regresso_real"),
        distancia_estimada_km=volta.get("distancia_estimada_km"),
        distancia_real_km=volta.get("distancia_real_km"),
        paragens=lista_paragens,
        hora_limite_beja=hora_limite_beja,
        tempo_deslocacao_estimado_min=volta.get("tempo_deslocacao_estimado_min"),
    )
    return volta


@router.put("/{volta_id}/horarios-reais")
def registar_horarios_reais_volta(
    volta_id: int,
    dados: VoltaHorariosReaisAtualizar,
    conn=Depends(get_conn),
    utilizador: dict = Depends(get_current_user),
):
    # Regista a hora real de saída e/ou de regresso da volta. Registar a
    # saída real tardia desencadeia o ajuste em cascata de todas as visitas
    # ainda planeadas (via ajustar_por_atraso_saida) e, se a volta ainda só
    # estava CONFIRMADA, transita-a automaticamente para EM_CURSO — o
    # mesmo pedido que regista a saída real já é o "arranque" da volta, sem
    # precisar de um passo explícito separado.
    exigir_execucao_volta(conn, utilizador, volta_id)

    if dados.partida_real is None and dados.regresso_real is None:
        raise HTTPException(
            status_code=400,
            detail="Indique pelo menos a hora de saída real ou a hora de regresso real.",
        )

    volta = conn.execute(
        """
        SELECT id, data, estado, partida_prevista, regresso_previsto, partida_real, regresso_real
        FROM volta
        WHERE id = %s FOR UPDATE
        """,
        (volta_id,),
    ).fetchone()

    if volta is None:
        raise HTTPException(status_code=404, detail="Volta não encontrada")

    if volta["estado"] not in ("CONFIRMADA", "EM_CURSO"):
        raise HTTPException(
            status_code=400,
            detail=f"Só é possível registar horários reais em voltas confirmadas ou em curso (estado atual: {volta['estado']}).",
        )

    # Campos não enviados no pedido mantêm o valor já gravado (permite
    # atualizar só a saída, só o regresso, ou os dois).
    nova_partida_real = _normalizar_dt(dados.partida_real if dados.partida_real is not None else volta["partida_real"])
    novo_regresso_real = _normalizar_dt(dados.regresso_real if dados.regresso_real is not None else volta["regresso_real"])

    if novo_regresso_real is not None and nova_partida_real is None:
        raise HTTPException(400, "Registe a saída real antes do regresso real.")
    if nova_partida_real is not None and novo_regresso_real is not None and novo_regresso_real < nova_partida_real:
        raise HTTPException(
            status_code=400,
            detail="O regresso real não pode ser anterior à saída real.",
        )

    hora_limite_beja = _obter_hora_limite_beja(conn)
    novo_regresso_previsto = volta["regresso_previsto"]

    if dados.partida_real is not None and volta["partida_prevista"] is not None:
        visitas = _carregar_visitas_para_ajuste(volta_id, conn)
        try:
            ajuste = ajustar_por_atraso_saida(
                data_volta=volta["data"],
                partida_prevista=volta["partida_prevista"],
                regresso_previsto=volta["regresso_previsto"],
                partida_real_anterior=volta["partida_real"],
                nova_partida_real=dados.partida_real,
                visitas=visitas,
                hora_limite_beja=hora_limite_beja,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        novo_regresso_previsto = ajuste.novo_regresso_previsto

        # Atualiza por ordem inversa para nunca provocar sobreposição transitória no trigger de participantes.
        # Ao avançar os horários previstos um a um na ordem normal (primeiro a visita mais antiga), existiria
        # um instante em que essa visita já teria o novo horário (mais tarde) enquanto a visita seguinte ainda
        # teria o horário antigo — uma sobreposição momentânea que o trigger de validação poderia apanhar
        # indevidamente. Atualizando de trás para a frente, a visita mais tardia muda primeiro para um horário
        # que já não colide com nenhuma outra, e cada UPDATE seguinte nunca cria sobreposição com o que já foi
        # atualizado.
        with _tratar_erro_bd(conn):
            for v_ajustada in reversed(ajuste.visitas_ajustadas):
                conn.execute(
                    """
                    UPDATE visita
                    SET inicio_previsto = %s,
                        fim_previsto = %s
                    WHERE id = %s
                    """,
                    (v_ajustada.inicio_previsto, v_ajustada.fim_previsto, v_ajustada.visita_id),
                )

    # Transição automática CONFIRMADA -> EM_CURSO: registar uma saída real
    # é, por si só, a confirmação de que a volta já começou.
    novo_estado = volta["estado"]
    if volta["estado"] == "CONFIRMADA" and nova_partida_real is not None:
        novo_estado = "EM_CURSO"

    with _tratar_erro_bd(conn):
        conn.execute(
            """
            UPDATE volta
            SET partida_real = %s,
                regresso_real = %s,
                regresso_previsto = %s,
                estado = %s
            WHERE id = %s
            """,
            (nova_partida_real, novo_regresso_real, novo_regresso_previsto, novo_estado, volta_id),
        )
        _auditar_horarios_reais(conn, "volta", volta_id, utilizador["id"],
                               volta["partida_real"], volta["regresso_real"], nova_partida_real, novo_regresso_real)
        _commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)


@router.put("/{volta_id}/visitas/{visita_id}/horarios-reais")
def registar_horarios_reais_visita(
    volta_id: int,
    visita_id: int,
    dados: VisitaHorariosReaisAtualizar,
    conn=Depends(get_conn),
    utilizador: dict = Depends(get_current_user),
):
    # Regista o início e/ou fim real de uma visita concreta e propaga o
    # atraso daí resultante para as visitas seguintes da mesma volta (via
    # ajustar_por_atraso_visita). Também trata, nesta única chamada, a
    # transição de estado da visita (PLANEADA -> EM_CURSO -> CONCLUIDA) e a
    # exigência de participantes mínimos antes de poder concluir.
    exigir_execucao_visita(conn, utilizador, visita_id, volta_id=volta_id)

    if dados.inicio_real is None and dados.fim_real is None:
        raise HTTPException(
            status_code=400,
            detail="Indique pelo menos o início real ou o fim real da visita.",
        )

    volta = conn.execute(
        """
        SELECT id, data, estado, partida_prevista, regresso_previsto, partida_real, regresso_real
        FROM volta
        WHERE id = %s FOR UPDATE
        """,
        (volta_id,),
    ).fetchone()

    if volta is None:
        raise HTTPException(status_code=404, detail="Volta não encontrada")

    if volta["estado"] not in ("CONFIRMADA", "EM_CURSO"):
        raise HTTPException(
            status_code=400,
            detail=f"Só é possível registar horários reais em voltas confirmadas ou em curso (estado atual: {volta['estado']}).",
        )

    exigir_execucao_visita(conn, utilizador, visita_id, volta_id=volta_id)
    visitas = _carregar_visitas_para_ajuste(volta_id, conn)
    alvo = next((v for v in visitas if v.visita_id == visita_id), None)
    if alvo is None:
        raise HTTPException(status_code=404, detail="Visita não encontrada nesta volta")

    if alvo.estado == "CANCELADA":
        raise HTTPException(status_code=400, detail="Não é possível registar horários reais numa visita cancelada.")

    hora_limite_beja = _obter_hora_limite_beja(conn)

    try:
        ajuste = ajustar_por_atraso_visita(
            data_volta=volta["data"],
            regresso_previsto=volta["regresso_previsto"],
            visita_id=visita_id,
            novo_inicio_real=dados.inicio_real,
            novo_fim_real=dados.fim_real,
            visitas=visitas,
            hora_limite_beja=hora_limite_beja,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with _tratar_erro_bd(conn):
        for v_ajustada in reversed(ajuste.visitas_ajustadas):
            conn.execute(
                """
                UPDATE visita
                SET inicio_previsto = %s,
                    fim_previsto = %s
                WHERE id = %s
                """,
                (v_ajustada.inicio_previsto, v_ajustada.fim_previsto, v_ajustada.visita_id),
            )

        novo_inicio_real = _normalizar_dt(dados.inicio_real if dados.inicio_real is not None else alvo.inicio_real)
        novo_fim_real = _normalizar_dt(dados.fim_real if dados.fim_real is not None else alvo.fim_real)
        novo_estado = alvo.estado

        if novo_fim_real is not None:
            # Garante a integridade da migração 0003: só passa a CONCLUIDA se houver participantes.
            part_count = conn.execute(
                "SELECT count(*) AS total FROM visita_participante WHERE visita_id = %s",
                (visita_id,),
            ).fetchone()["total"]

            if part_count == 0:
                # Mantém a regra do modelo atual: na ausência de participantes
                # individualizados, o registo de fim confirma a tripulação
                # escalada como equipa executante. Se já há participantes,
                # estes são preservados e não alargados à restante equipa.
                conn.execute("""
                    INSERT INTO visita_participante (visita_id, profissional_id)
                    SELECT %s, vp.profissional_id FROM volta_profissional vp
                    WHERE vp.volta_id = %s
                    ON CONFLICT DO NOTHING
                """, (visita_id, volta_id))
                part_count = conn.execute(
                    "SELECT count(*) AS total FROM visita_participante WHERE visita_id = %s",
                    (visita_id,),
                ).fetchone()["total"]
                if part_count == 0:
                    # Volta sem profissionais escalados: a BD (ck_participacao_minima)
                    # recusaria a conclusão com um erro genérico.
                    conn.rollback()
                    raise HTTPException(
                        status_code=409,
                        detail="A volta não tem profissionais escalados; registe a escala da volta antes de concluir a visita.",
                    )
            novo_estado = "CONCLUIDA"

        elif novo_inicio_real is not None and novo_estado == "PLANEADA":
            # Só o início real foi registado (ainda sem fim) — a visita passa a
            # EM_CURSO; ck_participacao_minima só se aplica a CONCLUIDA, por
            # isso aqui não é preciso garantir participantes já.
            novo_estado = "EM_CURSO"

        conn.execute(
            """
            UPDATE visita
            SET inicio_real = %s,
                fim_real = %s,
                estado = %s
            WHERE id = %s
            """,
            (novo_inicio_real, novo_fim_real, novo_estado, visita_id),
        )

        # Propaga o novo regresso previsto da volta só se o atraso desta visita
        # efetivamente o alterou (atraso zero deixa o regresso previsto intacto).
        if ajuste.novo_regresso_previsto != volta["regresso_previsto"]:
            conn.execute(
                "UPDATE volta SET regresso_previsto = %s WHERE id = %s",
                (ajuste.novo_regresso_previsto, volta_id),
            )

        _auditar_horarios_reais(conn, "visita", visita_id, utilizador["id"],
                               alvo.inicio_real, alvo.fim_real, novo_inicio_real, novo_fim_real)
        _commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)


@router.put("/{volta_id}/visitas/{visita_id}/cancelar")
def cancelar_visita(
    volta_id: int,
    visita_id: int,
    dados: VisitaCancelar,
    conn=Depends(get_conn),
    utilizador: dict = Depends(get_current_user),
):
    # Cancela uma visita individual (não a volta toda) com motivo
    # obrigatório — não ajusta horários de outras visitas: uma visita
    # cancelada simplesmente deixa de contar para os cálculos do resumo
    # (ver calcular_resumo_volta, que ignora visitas CANCELADA).
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    if conn.execute(f"SELECT id FROM volta v WHERE v.id = %s {ambito} FOR UPDATE OF v", parametros).fetchone() is None:
        raise HTTPException(404, "Volta não encontrada.")
    visita = conn.execute(
        """
        SELECT vis.id, vis.estado
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        WHERE p.volta_id = %s AND vis.id = %s
        """,
        (volta_id, visita_id),
    ).fetchone()
    if visita is None:
        raise HTTPException(status_code=404, detail="Visita não encontrada nesta volta")
    if visita["estado"] in ("CONCLUIDA", "CANCELADA"):
        raise HTTPException(
            status_code=400,
            detail="Só é possível cancelar uma visita planeada ou em curso",
        )
    if not dados.motivo.strip():
        raise HTTPException(status_code=400, detail="Indica o motivo do cancelamento")

    conn.execute(
        "UPDATE visita SET estado = 'CANCELADA', motivo_cancelamento = %s WHERE id = %s",
        (dados.motivo.strip(), visita_id),
    )
    # fn_validar_volta_atual (trigger DEFERRABLE, migração 0003) exige pelo
    # menos uma visita não cancelada numa volta CONFIRMADA/EM_CURSO/CONCLUIDA
    # — cancelar a última visita ativa dessas volta só é detetado aqui, no
    # commit, daí usar o mesmo _commit_ou_erro das outras transições de estado.
    _commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)

def _poupanca_deslocacao_ao_saltar(conn, anterior, removida, seguinte) -> Optional[dict]:
    # Deixar de passar pela paragem `removida` (entre `anterior` e
    # `seguinte`, pontos (lat, lng)) poupa: (anterior->removida + removida->
    # seguinte) - (anterior->seguinte). Calculado por estrada (ORS), com o
    # mesmo fator de correção do planeamento. None se o ORS falhar.
    try:
        com_paragem = calcular_rota([anterior, removida, seguinte])
        sem_paragem = calcular_rota([anterior, seguinte])
    except RotaIndisponivel:
        return None
    fator = _obter_fator_tempo_viagem(conn)
    tempo_com = sum(round(t["duracao_min"] * fator) for t in com_paragem["trocos"])
    tempo_sem = round(sem_paragem["trocos"][0]["duracao_min"] * fator)
    return {
        "tempo_min": max(tempo_com - tempo_sem, 0),
        "distancia_km": max(com_paragem["distancia_km"] - sem_paragem["distancia_km"], 0),
        "nova_distancia_troco_km": sem_paragem["trocos"][0]["distancia_km"],
    }


@router.post("/{volta_id}/visitas/{visita_id}/retirar")
def retirar_visita(
    volta_id: int,
    visita_id: int,
    conn=Depends(get_conn),
    utilizador: dict = Depends(get_current_user),
):
    # Retira uma visita ainda por iniciar da volta, para ajustar o regresso
    # a Beja (feedback da Prof. Teresa). Ao contrário de cancelar, a visita
    # não fica como "não realizada": volta a PENDENTE (sem paragem nem
    # equipa, RF23) e o utente fica de novo por agendar noutra volta/dia.
    # As visitas seguintes e o regresso previsto avançam o tempo libertado.
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    volta = conn.execute(
        f"""
        SELECT v.id, v.estado, v.regresso_previsto, v.metodo_distancia,
               v.distancia_estimada_km, v.tempo_deslocacao_estimado_min
        FROM volta v WHERE v.id = %s {ambito} FOR UPDATE OF v
        """,
        parametros,
    ).fetchone()
    if volta is None:
        raise HTTPException(404, "Volta não encontrada.")
    if volta["estado"] not in ("RASCUNHO", "CONFIRMADA", "EM_CURSO"):
        raise HTTPException(409, "Só é possível retirar visitas de uma volta ainda não concluída nem cancelada.")

    linhas = conn.execute(
        """
        SELECT vis.id, vis.estado, vis.inicio_previsto, vis.fim_previsto,
               vis.inicio_real, vis.fim_real, vis.paragem_id,
               p.ordem, p.local_id,
               ST_Y(l.geom::geometry) AS lat, ST_X(l.geom::geometry) AS lng
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        JOIN local l ON l.id = p.local_id
        WHERE p.volta_id = %s
        ORDER BY p.ordem, vis.inicio_previsto, vis.id
        """,
        (volta_id,),
    ).fetchall()
    alvo = next((l for l in linhas if l["id"] == visita_id), None)
    if alvo is None:
        raise HTTPException(404, "Visita não encontrada nesta volta.")
    if alvo["estado"] != "PLANEADA" or alvo["inicio_real"] is not None:
        raise HTTPException(409, "Só é possível retirar visitas planeadas que ainda não começaram.")
    ativas = [l for l in linhas if l["estado"] != "CANCELADA"]
    if len(ativas) <= 1:
        raise HTTPException(409, "É a única visita da volta: cancele a volta em vez de retirar a visita.")

    # A paragem só deixa de ser visitada se não tiver mais visitas ativas.
    paragem_fica_vazia = not any(
        l["paragem_id"] == alvo["paragem_id"] and l["id"] != visita_id for l in ativas
    )

    # Deslocação poupada: só se aplica quando o horário foi planeado com
    # tempos de deslocação (voltas criadas com rota por estrada).
    poupanca = None
    if paragem_fica_vazia and volta["metodo_distancia"] == "ENCAMINHAMENTO_EXTERNO":
        base = conn.execute(
            """
            SELECT ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng
            FROM local WHERE tipo = 'BASE' AND geom IS NOT NULL ORDER BY id LIMIT 1
            """
        ).fetchone()
        # Paragens adjacentes que continuam a ser visitadas (ou a base).
        paragens_ativas: dict[int, tuple] = {}
        for l in ativas:
            paragens_ativas.setdefault(l["ordem"], (l["lat"], l["lng"]))
        ordens = sorted(paragens_ativas)
        posicao = ordens.index(alvo["ordem"])
        ponto_base = (base["lat"], base["lng"]) if base else None
        anterior = paragens_ativas[ordens[posicao - 1]] if posicao > 0 else ponto_base
        seguinte = paragens_ativas[ordens[posicao + 1]] if posicao + 1 < len(ordens) else ponto_base
        removida = (alvo["lat"], alvo["lng"])
        if anterior and seguinte and None not in (*anterior, *removida, *seguinte):
            poupanca = _poupanca_deslocacao_ao_saltar(conn, anterior, removida, seguinte)
            if poupanca is not None and posicao + 1 < len(ordens):
                poupanca["ordem_seguinte"] = ordens[posicao + 1]

    visitas = [
        VisitaAgendaItem(
            visita_id=l["id"], paragem_ordem=l["ordem"], estado=l["estado"],
            inicio_previsto=l["inicio_previsto"], fim_previsto=l["fim_previsto"],
            inicio_real=l["inicio_real"], fim_real=l["fim_real"],
        )
        for l in linhas
    ]
    ajustadas, libertado = ajustar_por_retirada_visita(
        visitas=visitas,
        visita_id=visita_id,
        poupanca_deslocacao_min=poupanca["tempo_min"] if poupanca else 0,
    )

    with _tratar_erro_bd(conn):
        conn.execute(
            """
            UPDATE visita
            SET estado = 'PENDENTE', paragem_id = NULL, equipa_executante_id = NULL,
                inicio_previsto = NULL, fim_previsto = NULL
            WHERE id = %s
            """,
            (visita_id,),
        )
        conn.execute(
            """
            INSERT INTO auditoria (entidade, entidade_id, operacao, utilizador_id,
                                   valores_anteriores, valores_novos, motivo)
            VALUES ('visita', %s, 'UPDATE', %s,
                    jsonb_build_object('estado', 'PLANEADA', 'volta_id', %s::integer, 'paragem_id', %s::integer,
                                       'inicio_previsto', %s::timestamptz, 'fim_previsto', %s::timestamptz),
                    jsonb_build_object('estado', 'PENDENTE'),
                    'Retirada da volta para ajustar o regresso a Beja')
            """,
            (str(visita_id), utilizador["id"], volta_id, alvo["paragem_id"],
             alvo["inicio_previsto"], alvo["fim_previsto"]),
        )
        if not any(l["paragem_id"] == alvo["paragem_id"] and l["id"] != visita_id for l in linhas):
            # Paragem sem nenhuma visita (nem cancelada): deixa de existir.
            conn.execute("DELETE FROM paragem WHERE id = %s", (alvo["paragem_id"],))
        for v in ajustadas:
            conn.execute(
                "UPDATE visita SET inicio_previsto = %s, fim_previsto = %s WHERE id = %s",
                (v.inicio_previsto, v.fim_previsto, v.visita_id),
            )
        if volta["regresso_previsto"] is not None:
            conn.execute(
                "UPDATE volta SET regresso_previsto = %s WHERE id = %s",
                (volta["regresso_previsto"] - libertado, volta_id),
            )
        if poupanca is not None:
            # A paragem seguinte passa a vir diretamente da anterior.
            if "ordem_seguinte" in poupanca:
                conn.execute(
                    "UPDATE paragem SET distancia_desde_anterior_km = %s WHERE volta_id = %s AND ordem = %s",
                    (poupanca["nova_distancia_troco_km"], volta_id, poupanca["ordem_seguinte"]),
                )
            conn.execute(
                """
                UPDATE volta
                SET distancia_estimada_km = GREATEST(distancia_estimada_km - %s, 0),
                    tempo_deslocacao_estimado_min = GREATEST(tempo_deslocacao_estimado_min - %s, 0)
                WHERE id = %s
                """,
                (poupanca["distancia_km"], poupanca["tempo_min"], volta_id),
            )
        _commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)
