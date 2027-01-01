"""Voltas: consulta (lista, agenda de visitas, ficha) e planeamento (criar, confirmar, concluir).

Cancelar e reagendar uma volta está em voltas_alteracao.py e o registo da
execução (horários reais, cancelar e retirar visitas) em voltas_execucao.py; as funções partilhadas em app/services/voltas_comum.py.
"""
from datetime import date, datetime, time, timedelta
from typing import Optional

import psycopg
from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import (
    VisitaAgendaResumo, VoltaCriar, VoltaHorariosPrever, VoltaHorariosPrevisao, VoltaResumo,
)
from app.services.horarios_volta import calcular_resumo_volta, planear_horarios_volta
from app.services.permissoes_visitas import (
    MEMBRO_VISITA_SQL, MEMBRO_VOLTA_SQL, LEITURA_VISITA_SQL, LEITURA_VOLTA_SQL,
    ESTADO_OCORRENCIA_SQL, ESTADO_HORARIOS_SQL, parametros_permissao,
    exigir_execucao_volta,
)
from app.services.voltas_comum import (
    DURACAO_VISITA_PADRAO_MIN,
    LISBOA,
    carregar_visitas_para_ajuste,
    commit_ou_erro,
    exigir_utentes_livres,
    estimar_rota_volta,
    mensagem_conflito_confirmacao,
    obter_fator_tempo_viagem,
    obter_hora_limite_beja,
    obter_limites_duracao_visita,
    percurso_de_geojson,
    limites_horarios_reais,
    percurso_wkt,
    tratar_erro_bd,
    validar_viatura_para_data,
)

router = APIRouter(prefix="/voltas", tags=["voltas"])


def _mensagem_inativos(nomes: list[str]) -> str:
    return (
        f"{', '.join(nomes)}: utente(s) inativo(s), não podem ter visitas marcadas. "
        "Retire-os da volta ou reative-os na lista de utentes."
    )


def _agrupar_utentes_por_local(utente_ids: list[int], conn) -> dict[int, list[int]]:
    # Agrupa os utentes pelo local onde vivem: utentes no mesmo local_id
    # partilham uma única paragem física. Usado pelo prever-horarios e pelo
    # criar, para que os dois aceitem e rejeitem exatamente os mesmos pedidos.
    #
    # Utentes inexistentes ou sem local dão 400 em vez de serem ignorados:
    # ignorá-los criava a volta sem essas visitas e o utente ficava por visitar
    # sem ninguém ser avisado.
    if not utente_ids:
        raise HTTPException(status_code=400, detail="Seleciona pelo menos um utente para criar a volta.")

    if len(set(utente_ids)) != len(utente_ids):
        raise HTTPException(status_code=400, detail="A lista de utentes contém duplicados.")

    utentes = conn.execute(
        "SELECT id, nome, estado::text AS estado, local_id FROM utente WHERE id = ANY(%s)",
        (utente_ids,),
    ).fetchall()
    # RF07: um utente inativo sai do planeamento.
    inativos = [utente["nome"] for utente in utentes if utente.get("estado") == "INATIVO"]
    if inativos:
        raise HTTPException(status_code=409, detail=_mensagem_inativos(inativos))
    local_por_utente = {utente["id"]: utente["local_id"] for utente in utentes}
    agrupado: dict[int, list[int]] = {}

    inexistentes = []
    sem_local = []

    # A ordem das paragens segue a ordem de utente_ids (ordem de seleção no
    # frontend): o SELECT acima não garante nenhuma ordem (ANY(%s) não
    # preserva a ordem do array em Postgres), por isso itera-se sobre
    # utente_ids e não sobre o resultado da query.
    for utente_id in utente_ids:
        if utente_id not in local_por_utente:
            inexistentes.append(utente_id)
            continue
        local_id = local_por_utente[utente_id]
        if local_id is None:
            sem_local.append(utente_id)
            continue
        agrupado.setdefault(local_id, []).append(utente_id)

    if inexistentes or sem_local:
        # Mensagem só com as partes que se aplicam; ids e não nomes, porque o
        # erro pode chegar a quem não tem acesso aos dados do utente.
        frases = []
        if inexistentes:
            frases.append(f"Utentes inexistentes: {', '.join(str(i) for i in inexistentes)}.")
        if sem_local:
            frases.append(f"Utentes sem local associado: {', '.join(str(i) for i in sem_local)}.")
        raise HTTPException(status_code=400, detail=" ".join(frases))

    return agrupado


def _hora_local(instante: datetime) -> time:
    # Hora de parede em Lisboa (sem fuso), para o contrato do prever-horarios.
    return instante.astimezone(LISBOA).time()


def _tempos_viagem_planeados(rota: dict, conn) -> list[int]:
    fator = obter_fator_tempo_viagem(conn)
    return [round(troco["duracao_min"] * fator) for troco in rota["trocos"]]


def _validar_horarios_personalizados(
    *,
    dados: VoltaCriar,
    agrupado: dict[int, list[int]],
    partida: datetime,
    tempos_viagem_min: list[int],
    duracao_min: int,
    duracao_max: int,
) -> tuple[list[list[tuple[datetime, datetime]]], datetime]:
    pedidos = dados.horarios_visitas or []
    horarios_por_utente = {horario.utente_id: horario for horario in pedidos}
    utentes_esperados = [utente_id for utentes in agrupado.values() for utente_id in utentes]

    if len(pedidos) != len(horarios_por_utente) or set(horarios_por_utente) != set(utentes_esperados):
        raise HTTPException(
            status_code=400,
            detail="Os horários editados têm de incluir exatamente uma entrada para cada utente selecionado.",
        )

    horarios: list[list[tuple[datetime, datetime]]] = []
    inicio_minimo = partida + timedelta(minutes=tempos_viagem_min[0])
    ultimo_fim: Optional[datetime] = None

    for indice, utente_ids in enumerate(agrupado.values()):
        janelas: list[tuple[datetime, datetime]] = []
        for utente_id in utente_ids:
            horario = horarios_por_utente[utente_id]
            inicio = datetime.combine(dados.data, horario.inicio, tzinfo=LISBOA)
            fim = datetime.combine(dados.data, horario.fim, tzinfo=LISBOA)
            if fim <= inicio:
                raise HTTPException(
                    status_code=400,
                    detail=f"A hora de fim da visita do utente {utente_id} tem de ser posterior à hora de início.",
                )
            duracao = (fim - inicio) / timedelta(minutes=1)
            if not duracao_min <= duracao <= duracao_max:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"A visita do utente {utente_id} dura {duracao:.0f} min; "
                        f"tem de durar entre {duracao_min} e {duracao_max} min."
                    ),
                )
            if inicio < inicio_minimo:
                raise HTTPException(
                    status_code=400,
                    detail=f"A visita do utente {utente_id} começa antes do tempo mínimo de deslocação.",
                )
            janelas.append((inicio, fim))
            inicio_minimo = fim
            ultimo_fim = fim

        horarios.append(janelas)
        if indice < len(agrupado) - 1:
            inicio_minimo += timedelta(minutes=tempos_viagem_min[indice + 1])

    if ultimo_fim is None:
        raise HTTPException(status_code=400, detail="Seleciona pelo menos um utente para criar a volta.")

    regresso = ultimo_fim + timedelta(minutes=tempos_viagem_min[-1])
    return horarios, regresso


@router.post(
    "/prever-horarios",
    response_model=VoltaHorariosPrevisao,
    dependencies=[Depends(get_current_user)],
)
def prever_horarios(
    dados: VoltaHorariosPrever,
    conn=Depends(get_conn, scope="function"),
):
    agrupado = _agrupar_utentes_por_local(dados.utente_ids, conn)
    # Sem rota por estrada (ORS em baixo, sem quota, local sem coordenadas),
    # a previsão degrada como o criar: horários seguidos sem deslocação e
    # campos da rota a None, para o frontend avisar mas deixar criar a volta.
    rota = estimar_rota_volta(conn, list(agrupado))
    tempos_viagem_min = _tempos_viagem_planeados(rota, conn) if rota is not None else None
    duracao_min, duracao_max = obter_limites_duracao_visita(conn)
    partida = datetime.combine(dados.data, dados.hora_partida, tzinfo=LISBOA)
    horarios, regresso_previsto = planear_horarios_volta(
        partida=partida,
        visitas_por_paragem=[len(utente_ids) for utente_ids in agrupado.values()],
        duracao_visita_min=DURACAO_VISITA_PADRAO_MIN,
        tempos_viagem_min=tempos_viagem_min,
    )
    horarios_visitas = [
        {
            "utente_id": utente_id,
            "paragem_ordem": indice + 1,
            "inicio": _hora_local(inicio),
            "fim": _hora_local(fim),
        }
        for indice, utente_ids in enumerate(agrupado.values())
        for utente_id, (inicio, fim) in zip(utente_ids, horarios[indice])
    ]

    return {
        "distancia_km": rota["distancia_km"] if rota is not None else None,
        "geometria": rota["geometria"] if rota is not None else None,
        "tempos_viagem_min": tempos_viagem_min,
        "horarios_visitas": horarios_visitas,
        "regresso_previsto": _hora_local(regresso_previsto),
        # Limites que o criar vai aplicar aos horários editados, para o
        # frontend avisar logo em vez de só falhar ao agendar.
        "duracao_visita_min": duracao_min,
        "duracao_visita_max": duracao_max,
    }


@router.get("", response_model=list[VoltaResumo])
def listar(
    data_inicio: date,
    data_fim: date,
    equipa_id: Optional[int] = None,
    viatura_id: Optional[int] = None,
    profissional_id: Optional[int] = None,
    estado: Optional[str] = None,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Lista voltas no intervalo [data_inicio, data_fim], com filtros
    # opcionais por equipa/viatura/profissional/estado. O filtro por
    # profissional_id é indireto: não há profissional_id na tabela volta,
    # por isso traduz-se para "a equipa da volta tem este profissional como
    # membro em vigor" via subquery a equipa_membro.
    base = """
        SELECT v.id, v.data, v.designacao, v.estado, v.motivo_cancelamento,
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
    equipa_id: Optional[int] = None,
    viatura_id: Optional[int] = None,
    profissional_id: Optional[int] = None,
    estado: Optional[str] = None,
    conn=Depends(get_conn, scope="function"),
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
               l.localidade AS local_localidade,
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

    if equipa_id is not None:
        condicoes.append("v.equipa_id = %s")
        parametros.append(equipa_id)

    if viatura_id is not None:
        condicoes.append("v.viatura_id = %s")
        parametros.append(viatura_id)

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


@router.post("", status_code=201)
def criar(dados: VoltaCriar, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # A viatura é escolhida autonomamente para esta volta, sem associação
    # permanente à equipa. Validar também no backend (não só no React).
    validar_viatura_para_data(dados.viatura_id, dados.data, conn)

    # Cria uma volta já em RASCUNHO (fica pendente de confirmação — ver
    # confirmar() abaixo) a partir de uma lista de utentes a visitar: agrupa
    # os utentes por local (várias visitas no mesmo local tornam-se uma
    # única paragem), gera o horário sequencial de cada visita e já atribui
    # a equipa inteira como escala por omissão.
    agrupado = _agrupar_utentes_por_local(dados.utente_ids, conn)

    # A hora de partida é hora local de Portugal: tem de ficar associada ao
    # fuso (Europe/Lisbon), senão o psycopg envia-a "nua" e o Postgres (sessão
    # em UTC) grava-a como se já fosse UTC — desvio de 1h no horário de verão.
    partida = datetime.combine(dados.data, dados.hora_partida, tzinfo=LISBOA)

    total_visitas = sum(len(utente_ids) for utente_ids in agrupado.values())

    # Deslocações por estrada (OpenRouteService): Base -> paragens -> Base,
    # com o tempo corrigido por FATOR_TEMPO_VIAGEM. Se não for possível
    # (ORS em baixo, local sem coordenadas, ...), a volta é criada na mesma
    # sem tempo de deslocação, como antes, e a ficha mostra "Por calcular".
    local_ids = list(agrupado.keys())
    rota = estimar_rota_volta(conn, local_ids)
    tempos_viagem_min: Optional[list[int]] = None
    if rota is not None:
        tempos_viagem_min = _tempos_viagem_planeados(rota, conn)

    # Horário de cada visita (DURACAO_VISITA_PADRAO_MIN cada; ainda não há
    # duração por utente, RF39/RF21) com a deslocação até cada paragem, e
    # regresso previsto = fim da última visita + regresso à base.
    if dados.horarios_visitas is not None:
        if tempos_viagem_min is None:
            raise HTTPException(
                status_code=503,
                detail="Não foi possível validar os tempos de deslocação por estrada desta volta.",
            )
        duracao_min, duracao_max = obter_limites_duracao_visita(conn)
        horarios, regresso_previsto = _validar_horarios_personalizados(
            dados=dados,
            agrupado=agrupado,
            partida=partida,
            tempos_viagem_min=tempos_viagem_min,
            duracao_min=duracao_min,
            duracao_max=duracao_max,
        )
    else:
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
    hora_limite = obter_hora_limite_beja(conn)
    limite = datetime.combine(dados.data, hora_limite, tzinfo=LISBOA)
    if regresso_previsto > limite:
        if dados.horarios_visitas is not None:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Os horários selecionados fazem esta volta terminar às "
                    f"{regresso_previsto.strftime('%H:%M')}, depois da hora-limite de regresso a Beja "
                    f"({hora_limite.strftime('%H:%M')}). Ajusta a hora de partida ou os horários das visitas."
                ),
            )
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

    exigir_utentes_livres(conn, [
        (utente_id, inicio, fim)
        for indice, utente_ids in enumerate(agrupado.values())
        for utente_id, (inicio, fim) in zip(utente_ids, horarios[indice])
    ])

    # distancia_estimada_km e metodo_distancia têm de ir juntos (constraint
    # ck_volta_distancia_estimada), tal como ficam ambos nulos sem rota.
    distancia_estimada_km = rota["distancia_km"] if rota is not None else None
    metodo_distancia = "ENCAMINHAMENTO_EXTERNO" if rota is not None else None
    tempo_deslocacao_min = sum(tempos_viagem_min) if tempos_viagem_min is not None else None

    with tratar_erro_bd(conn):
        volta_id = conn.execute(
            """
            INSERT INTO volta (data, equipa_id, viatura_id, partida_prevista, regresso_previsto, criada_por,
                               distancia_estimada_km, metodo_distancia, tempo_deslocacao_estimado_min,
                               percurso_estimado)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s::metodo_distancia, %s, ST_GeogFromText(%s))
            RETURNING id
            """,
            (dados.data, dados.equipa_id, dados.viatura_id, partida, regresso_previsto, utilizador["id"],
             distancia_estimada_km, metodo_distancia, tempo_deslocacao_min, percurso_wkt(rota)),
        ).fetchone()["id"]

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


@router.put("/{volta_id}/confirmar")
def confirmar(volta_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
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
        validar_viatura_para_data(detalhes["viatura_id"], detalhes["data"], conn)

    inativos = conn.execute(
        """
        SELECT DISTINCT u.nome FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        JOIN utente u ON u.id = vis.utente_id
        WHERE p.volta_id = %s AND vis.estado <> 'CANCELADA' AND u.estado = 'INATIVO'
        ORDER BY u.nome
        """,
        (volta_id,),
    ).fetchall()
    if inativos:
        raise HTTPException(status_code=409, detail=_mensagem_inativos([i["nome"] for i in inativos]))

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
        raise HTTPException(status_code=409, detail=mensagem_conflito_confirmacao(erro, volta_id, conn)) from erro

    commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)


@router.put("/{volta_id}/concluir")
def concluir(volta_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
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
    commit_ou_erro(conn)
    return obter(volta_id, conn, utilizador)


@router.get("/{volta_id}")
def obter(volta_id: int, conn=Depends(get_conn, scope="function"), utilizador: dict = Depends(get_current_user)):
    # Ficha completa de uma volta: dados da volta + todas as paragens (com
    # coordenadas para o mapa) + todas as visitas de cada paragem + um
    # resumo calculado (durações, distâncias, alertas de coerência,
    # hora-limite de Beja) produzido pelo serviço horarios_volta. Também é
    # reutilizado como função auxiliar (não só como endpoint): confirmar(),
    # concluir() e, em voltas_execucao.py, registar_horarios_reais_volta/visita(),
    # cancelar_visita() e retirar_visita() chamam-na no final para devolver a
    # ficha já atualizada, em vez de duplicar esta query de leitura.
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [*parametros_permissao(utilizador), *parametros_permissao(utilizador), volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    volta = conn.execute(
        f"""
        SELECT v.id, v.data, v.designacao, v.estado, v.motivo_cancelamento,
               v.equipa_id, e.codigo AS equipa_codigo,
               v.viatura_id, vi.matricula AS viatura_matricula,
               v.partida_prevista, v.regresso_previsto,
               v.partida_real, v.regresso_real,
               v.distancia_estimada_km, v.metodo_distancia,
               v.distancia_real_km, v.fonte_distancia_real,
               v.tempo_deslocacao_estimado_min,
               ST_AsGeoJSON(v.percurso_estimado) AS percurso_geojson,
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
               l.nome AS local_nome, l.morada AS local_morada, l.localidade AS local_localidade,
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
                "local_localidade": linha["local_localidade"],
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

    # Horas aceites para o início e o fim reais de cada visita, para a saída e
    # para o regresso (as mesmas regras de deslocação que o registo valida),
    # para o frontend limitar os campos. Só nas voltas onde se registam horas.
    limites = {"inicio_minimo": {}, "fim_maximo": {}, "partida_maxima": None, "regresso_minimo": None}
    if volta["estado"] in ("CONFIRMADA", "EM_CURSO"):
        limites = limites_horarios_reais(
            conn,
            volta_id=volta_id,
            partida_real=volta.get("partida_real"),
            visitas=carregar_visitas_para_ajuste(volta_id, conn),
        )
    for paragem in lista_paragens:
        for visita in paragem["visitas"]:
            visita["inicio_real_minimo"] = limites["inicio_minimo"].get(visita["visita_id"])
            visita["fim_real_maximo"] = limites["fim_maximo"].get(visita["visita_id"])
    volta["partida_real_maxima"] = limites["partida_maxima"]
    volta["regresso_real_minimo"] = limites["regresso_minimo"]
    volta["pode_concluir"] = volta["estado"] in ("CONFIRMADA", "EM_CURSO") and (
        utilizador["perfil"] == "COORDENADOR" or volta["pode_registar_horarios"]
    )
    hora_limite_beja = obter_hora_limite_beja(conn)

    volta["paragens"] = lista_paragens
    # Percurso por estrada gravado no planeamento, já em [lat, lng] para o
    # Leaflet; None nas voltas sem rota (o mapa usa então a linha reta).
    volta["percurso"] = percurso_de_geojson(volta.pop("percurso_geojson", None))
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
