"""Cancelar uma volta inteira e as visitas marcadas de um utente inativado."""
from fastapi import HTTPException

from app.services.auditoria import auditar
from app.services.replaneamento import carregar_linhas, replanear_sem_visita


def _motivo(motivo: str) -> str:
    # Limite das colunas motivo_cancelamento.
    return motivo.strip()[:300]


def cancelar_volta(conn, volta_id: int, motivo: str, utilizador_id: int) -> None:
    """Cancela a volta e as visitas por fazer. A volta já vem bloqueada (FOR UPDATE).

    As visitas ficam CANCELADAS com o mesmo motivo, e não apagadas: a ficha da
    volta continua a mostrar o que estava planeado.
    """
    volta = conn.execute("SELECT estado::text AS estado FROM volta WHERE id = %s", (volta_id,)).fetchone()
    if volta["estado"] not in ("RASCUNHO", "CONFIRMADA", "EM_CURSO"):
        raise HTTPException(409, "Só é possível cancelar uma volta que ainda não foi concluída nem cancelada.")
    feitas = conn.execute(
        """
        SELECT EXISTS (
            SELECT 1 FROM visita vis JOIN paragem p ON p.id = vis.paragem_id
            WHERE p.volta_id = %s AND vis.estado IN ('EM_CURSO', 'CONCLUIDA')
        ) AS tem
        """,
        (volta_id,),
    ).fetchone()["tem"]
    if feitas:
        raise HTTPException(
            409, "Esta volta já tem visitas feitas ou a decorrer. Cancele as visitas que faltam e conclua a volta."
        )
    conn.execute(
        """
        UPDATE visita SET estado = 'CANCELADA', motivo_cancelamento = %s
        WHERE estado = 'PLANEADA' AND paragem_id IN (SELECT id FROM paragem WHERE volta_id = %s)
        """,
        (_motivo(f"Volta cancelada: {motivo}"), volta_id),
    )
    conn.execute(
        "UPDATE volta SET estado = 'CANCELADA', motivo_cancelamento = %s WHERE id = %s",
        (_motivo(motivo), volta_id),
    )
    auditar(
        conn, entidade="volta", entidade_id=volta_id, operacao="UPDATE", utilizador_id=utilizador_id,
        antes={"estado": volta["estado"]}, depois={"estado": "CANCELADA"}, motivo=motivo,
    )


def visitas_marcadas(conn, utente_id: int) -> list[dict]:
    """Visitas ainda por fazer do utente, de hoje em diante."""
    return conn.execute(
        """
        SELECT vis.id AS visita_id, v.id AS volta_id, v.data, vis.inicio_previsto, v.estado::text AS volta_estado,
               NOT EXISTS (
                   SELECT 1 FROM visita outra JOIN paragem po ON po.id = outra.paragem_id
                   WHERE po.volta_id = v.id AND outra.id <> vis.id AND outra.estado <> 'CANCELADA'
               ) AS unica_da_volta
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        JOIN volta v ON v.id = p.volta_id
        WHERE vis.utente_id = %s AND vis.estado IN ('PLANEADA', 'EM_CURSO')
          AND v.estado IN ('RASCUNHO', 'CONFIRMADA', 'EM_CURSO')
          AND v.data >= (now() AT TIME ZONE 'Europe/Lisbon')::date
        ORDER BY vis.inicio_previsto, vis.id
        """,
        (utente_id,),
    ).fetchall()


def cancelar_visitas_marcadas(conn, marcadas: list[dict], motivo: str, utilizador_id: int) -> None:
    """Cancela as visitas devolvidas por visitas_marcadas().

    Uma volta que fique sem visitas é cancelada também (a BD não aceita uma
    volta confirmada sem nenhuma).
    """
    for marcada in marcadas:
        visita = conn.execute(
            "SELECT estado::text AS estado FROM visita WHERE id = %s FOR UPDATE", (marcada["visita_id"],)
        ).fetchone()
        if visita["estado"] == "EM_CURSO":
            raise HTTPException(409, "O utente tem uma visita a decorrer. Registe o fim da visita antes de inativar.")
        if marcada["unica_da_volta"]:
            conn.execute("SELECT 1 FROM volta WHERE id = %s FOR UPDATE", (marcada["volta_id"],))
            cancelar_volta(conn, marcada["volta_id"], motivo, utilizador_id)
            continue
        volta = conn.execute(
            """
            SELECT v.id, v.estado, v.partida_prevista, v.partida_real, v.regresso_previsto
            FROM volta v WHERE v.id = %s FOR UPDATE
            """,
            (marcada["volta_id"],),
        ).fetchone()
        linhas = carregar_linhas(conn, marcada["volta_id"])
        conn.execute(
            "UPDATE visita SET estado = 'CANCELADA', motivo_cancelamento = %s WHERE id = %s",
            (_motivo(motivo), marcada["visita_id"]),
        )
        replanear_sem_visita(conn, volta, linhas, marcada["visita_id"])
        auditar(
            conn, entidade="visita", entidade_id=marcada["visita_id"], operacao="UPDATE", utilizador_id=utilizador_id,
            antes={"estado": visita["estado"]}, depois={"estado": "CANCELADA"}, motivo=motivo,
        )
