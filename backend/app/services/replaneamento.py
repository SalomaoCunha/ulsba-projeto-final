"""Refaz o resto da volta quando uma visita deixa de se fazer (retirada ou cancelada)."""
from app.services.horarios_volta import (
    VisitaAgendaItem,
    ajustar_por_retirada_visita,
    replanear_com_deslocacoes,
)
from app.services.voltas_comum import estimar_rota_volta, gravar_rota, limpar_rota, obter_fator_tempo_viagem


def carregar_linhas(conn, volta_id: int) -> list[dict]:
    """Visitas da volta com a paragem e o local, pela ordem do percurso."""
    return conn.execute(
        """
        SELECT vis.id, vis.estado, vis.inicio_previsto, vis.fim_previsto,
               vis.inicio_real, vis.fim_real, vis.paragem_id,
               p.ordem, p.local_id
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        WHERE p.volta_id = %s
        ORDER BY p.ordem, vis.inicio_previsto, vis.id
        """,
        (volta_id,),
    ).fetchall()


def replanear_sem_visita(conn, volta: dict, linhas: list[dict], visita_id: int) -> None:
    """Grava os horários, o regresso e a rota da volta sem a visita indicada.

    `linhas` vem de carregar_linhas(), lidas antes de a visita mudar de estado.
    As visitas anteriores e as já começadas mantêm a hora; as seguintes são
    refeitas pela rota que sobra (Base -> paragens restantes -> Base). Sem rota,
    avançam só a duração da visita. Não faz commit.
    """
    indice = next(i for i, l in enumerate(linhas) if l["id"] == visita_id)
    visitas = [
        VisitaAgendaItem(
            visita_id=l["id"], paragem_ordem=l["ordem"], estado=l["estado"],
            inicio_previsto=l["inicio_previsto"], fim_previsto=l["fim_previsto"],
            inicio_real=l["inicio_real"], fim_real=l["fim_real"],
        )
        for l in linhas
    ]

    # Paragens por onde a equipa passa (ver PARAGEM_NA_ROTA_SQL).
    grupos: dict[int, list[VisitaAgendaItem]] = {}
    locais: dict[int, int] = {}
    for l, v in zip(linhas, visitas):
        if l["id"] != visita_id and (l["estado"] != "CANCELADA" or l["inicio_real"] is not None):
            grupos.setdefault(l["paragem_id"], []).append(v)
            locais[l["paragem_id"]] = l["local_id"]
    if not grupos:
        return

    partida = volta["partida_real"] or volta["partida_prevista"]
    rota = estimar_rota_volta(conn, [locais[pid] for pid in grupos]) if partida else None
    tempos_viagem_min: list[int] = []
    regresso = volta["regresso_previsto"]
    ajustadas: list[VisitaAgendaItem] = []
    alvo = visitas[indice]
    if rota is not None:
        fator = obter_fator_tempo_viagem(conn)
        tempos_viagem_min = [round(t["duracao_min"] * fator) for t in rota["trocos"]]
        ajustadas, regresso = replanear_com_deslocacoes(
            partida=partida, paragens=list(grupos.values()), tempos_viagem_min=tempos_viagem_min,
            manter={l["id"] for l in linhas[:indice]},
        )
    elif alvo.inicio_previsto is not None and alvo.fim_previsto is not None:
        ajustadas, libertado = ajustar_por_retirada_visita(visitas=visitas, visita_id=visita_id)
        regresso = regresso - libertado if regresso else None

    for v in ajustadas:
        conn.execute(
            "UPDATE visita SET inicio_previsto = %s, fim_previsto = %s WHERE id = %s",
            (v.inicio_previsto, v.fim_previsto, v.visita_id),
        )
    if regresso is not None:
        conn.execute("UPDATE volta SET regresso_previsto = %s WHERE id = %s", (regresso, volta["id"]))
    if rota is not None:
        # A volta passa a ter a distância, a deslocação e o percurso da rota que sobra.
        gravar_rota(conn, volta["id"], list(grupos), rota, sum(tempos_viagem_min))
    else:
        limpar_rota(conn, volta["id"])
