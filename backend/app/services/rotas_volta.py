"""Rota das voltas por fazer quando a localização de um utente é corrigida."""
import time
from datetime import timedelta

import psycopg

from app.services.voltas_comum import (
    estimar_rota_volta, gravar_rota, limpar_rota, obter_fator_tempo_viagem,
)

# Com o ORS sem responder, cada pedido espera até ao limite de tempo. Ao fim
# deste total desiste-se, para não deixar quem está a gravar à espera.
ESPERA_MAXIMA_S = 8


def recalcular_rotas_do_local(conn, local_id: int) -> list[int]:
    """Refaz a rota das voltas ainda não concluídas que passam por este local.

    As horas das visitas não mudam (já podem estar combinadas); só o regresso
    previsto acompanha a última deslocação, e a ficha da volta avisa se passar
    da hora-limite. As voltas concluídas são histórico e ficam como estão.
    """
    voltas = conn.execute(
        """
        SELECT v.id FROM volta v
        WHERE v.estado IN ('RASCUNHO', 'CONFIRMADA', 'EM_CURSO')
          AND EXISTS (SELECT 1 FROM paragem p WHERE p.volta_id = v.id AND p.local_id = %s)
        ORDER BY v.data DESC, v.id DESC
        FOR UPDATE OF v
        """,
        (local_id,),
    ).fetchall()
    if not voltas:
        return []

    # A posição registada em cada paragem é a do momento do planeamento.
    conn.execute(
        """
        UPDATE paragem p SET geom_planeada = l.geom
        FROM local l
        WHERE l.id = p.local_id AND p.local_id = %s AND p.volta_id = ANY(%s)
        """,
        (local_id, [volta["id"] for volta in voltas]),
    )
    fator = obter_fator_tempo_viagem(conn)
    limite = time.monotonic() + ESPERA_MAXIMA_S
    for volta in voltas:
        paragens = conn.execute(
            "SELECT id, local_id FROM paragem WHERE volta_id = %s ORDER BY ordem", (volta["id"],)
        ).fetchall()
        rota = estimar_rota_volta(conn, [p["local_id"] for p in paragens]) if time.monotonic() < limite else None
        if rota is None:
            # rotas_em_falta.py volta a tentar quando a API arrancar.
            limpar_rota(conn, volta["id"])
            continue
        tempos = [round(troco["duracao_min"] * fator) for troco in rota["trocos"]]
        gravar_rota(conn, volta["id"], [p["id"] for p in paragens], rota, sum(tempos))
        _acertar_regresso(conn, volta["id"], tempos[-1])
    return [volta["id"] for volta in voltas]


def _acertar_regresso(conn, volta_id: int, ultima_deslocacao_min: int) -> None:
    ultimo_fim = conn.execute(
        """
        SELECT max(vis.fim_previsto) AS fim
        FROM visita vis JOIN paragem p ON p.id = vis.paragem_id
        WHERE p.volta_id = %s AND vis.estado <> 'CANCELADA'
        """,
        (volta_id,),
    ).fetchone()["fim"]
    if ultimo_fim is None:
        return
    try:
        with conn.transaction():
            conn.execute(
                "UPDATE volta SET regresso_previsto = %s WHERE id = %s",
                (ultimo_fim + timedelta(minutes=ultima_deslocacao_min), volta_id),
            )
            # Verifica já as regras diferidas: se o novo regresso chocar com
            # outra volta, fica o anterior e a localização é gravada na mesma.
            conn.execute("SET CONSTRAINTS ALL IMMEDIATE")
            conn.execute("SET CONSTRAINTS ALL DEFERRED")
    except (psycopg.errors.RaiseException, psycopg.errors.ExclusionViolation):
        pass
