"""Voltas: cancelar a volta inteira e reagendar uma volta ainda por começar."""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.routers.auth import get_current_user
from app.routers.voltas import obter
from app.schemas import VoltaCancelar, VoltaReagendar
from app.services.auditoria import auditar_diferencas
from app.services.cancelamentos import cancelar_volta
from app.services.permissoes_visitas import LEITURA_VOLTA_SQL
from app.services.voltas_comum import (
    LISBOA,
    commit_ou_erro,
    exigir_utentes_livres,
    hora_lisboa,
    obter_hora_limite_beja,
    tratar_erro_bd,
    validar_viatura_para_data,
)

router = APIRouter(prefix="/voltas", tags=["voltas"])


def _bloquear_volta(conn, volta_id: int, utilizador: dict) -> dict:
    # Lê e bloqueia a volta até ao fim do pedido, dentro do âmbito de leitura.
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    volta = conn.execute(
        f"""
        SELECT v.id, v.data, v.estado::text AS estado, v.equipa_id, v.viatura_id,
               v.partida_prevista, v.regresso_previsto, v.partida_real
        FROM volta v WHERE v.id = %s {ambito} FOR UPDATE OF v
        """,
        parametros,
    ).fetchone()
    if volta is None:
        raise HTTPException(404, "Volta não encontrada.")
    return volta


@router.put("/{volta_id}/cancelar")
def cancelar(
    volta_id: int,
    dados: VoltaCancelar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Cancela a volta toda, com motivo obrigatório; as visitas por fazer ficam
    # canceladas também. A viatura, a equipa e os utentes ficam livres.
    if not dados.motivo.strip():
        raise HTTPException(400, "Indique o motivo do cancelamento.")
    _bloquear_volta(conn, volta_id, utilizador)
    with tratar_erro_bd(conn):
        cancelar_volta(conn, volta_id, dados.motivo.strip(), utilizador["id"])
    commit_ou_erro(conn)
    return obter(volta_id, conn, utilizador)


def _exigir_recursos_livres(conn, volta_id: int, dados: VoltaReagendar, partida: datetime, regresso: datetime) -> None:
    # A BD também o impede (ex_volta_viatura/equipa_sem_sobreposicao), mas sem
    # dizer com que volta é o conflito.
    outra = conn.execute(
        """
        SELECT id, partida_prevista, regresso_previsto, viatura_id = %s AS mesma_viatura
        FROM volta
        WHERE id <> %s AND estado IN ('CONFIRMADA', 'EM_CURSO')
          AND (viatura_id = %s OR equipa_id = %s)
          AND partida_prevista < %s AND regresso_previsto > %s
        ORDER BY partida_prevista
        LIMIT 1
        """,
        (dados.viatura_id, volta_id, dados.viatura_id, dados.equipa_id, regresso, partida),
    ).fetchone()
    if outra is not None:
        recurso = "A viatura" if outra["mesma_viatura"] else "A equipa"
        raise HTTPException(
            409,
            f"{recurso} já está na Volta #{outra['id']}, das {hora_lisboa(outra['partida_prevista'])} às "
            f"{hora_lisboa(outra['regresso_previsto'])}. Escolha outra hora, equipa ou viatura.",
        )


def _trocar_equipa(conn, volta_id: int, equipa_id: int) -> None:
    equipa = conn.execute("SELECT ativa FROM equipa WHERE id = %s", (equipa_id,)).fetchone()
    if equipa is None or not equipa["ativa"]:
        raise HTTPException(409, "A equipa escolhida não existe ou está inativa.")
    # A escala passa a ser a composição atual da nova equipa, como ao criar.
    conn.execute(
        """
        DELETE FROM visita_participante
        WHERE visita_id IN (SELECT vis.id FROM visita vis JOIN paragem p ON p.id = vis.paragem_id WHERE p.volta_id = %s)
        """,
        (volta_id,),
    )
    conn.execute("DELETE FROM volta_profissional WHERE volta_id = %s", (volta_id,))
    conn.execute(
        """
        INSERT INTO volta_profissional (volta_id, profissional_id)
        SELECT %s, profissional_id FROM equipa_membro WHERE equipa_id = %s AND valido_ate IS NULL
        """,
        (volta_id, equipa_id),
    )
    conn.execute(
        """
        UPDATE visita SET equipa_executante_id = %s
        WHERE paragem_id IN (SELECT id FROM paragem WHERE volta_id = %s)
        """,
        (equipa_id, volta_id),
    )


@router.put("/{volta_id}/reagendar")
def reagendar(
    volta_id: int,
    dados: VoltaReagendar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Muda a data, a hora de partida, a equipa ou a viatura de uma volta que
    # ainda não começou (RF19). As visitas deslocam-se todas o mesmo tempo:
    # mantêm a ordem, a duração e os intervalos, e a rota é a mesma. A volta
    # mantém o estado; uma volta confirmada é revalidada por inteiro.
    volta = _bloquear_volta(conn, volta_id, utilizador)
    if volta["estado"] not in ("RASCUNHO", "CONFIRMADA") or volta["partida_real"] is not None:
        raise HTTPException(409, "Só é possível reagendar uma volta que ainda não começou.")
    if volta["partida_prevista"] is None or volta["regresso_previsto"] is None:
        raise HTTPException(409, "Esta volta não tem horário previsto.")
    if dados.data != volta["data"] and dados.data < datetime.now(LISBOA).date():
        raise HTTPException(400, "Escolha uma data a partir de hoje.")

    partida = datetime.combine(dados.data, dados.hora_partida, tzinfo=LISBOA)
    diferenca = partida - volta["partida_prevista"]
    regresso = volta["regresso_previsto"] + diferenca

    if diferenca:
        hora_limite = obter_hora_limite_beja(conn)
        if regresso > datetime.combine(dados.data, hora_limite, tzinfo=LISBOA):
            raise HTTPException(
                400,
                f"Com esta hora de partida a volta terminaria às {hora_lisboa(regresso)}, depois da hora-limite "
                f"de regresso a Beja ({hora_limite.strftime('%H:%M')}). Escolha uma partida mais cedo.",
            )
    validar_viatura_para_data(dados.viatura_id, dados.data, conn)
    if volta["estado"] == "CONFIRMADA":
        _exigir_recursos_livres(conn, volta_id, dados, partida, regresso)

    visitas = conn.execute(
        """
        SELECT vis.id, vis.utente_id, vis.inicio_previsto, vis.fim_previsto
        FROM visita vis JOIN paragem p ON p.id = vis.paragem_id
        WHERE p.volta_id = %s AND vis.estado = 'PLANEADA'
        ORDER BY vis.inicio_previsto, vis.id
        """,
        (volta_id,),
    ).fetchall()
    exigir_utentes_livres(
        conn,
        [(v["utente_id"], v["inicio_previsto"] + diferenca, v["fim_previsto"] + diferenca) for v in visitas],
        exceto_volta_id=volta_id,
    )

    with tratar_erro_bd(conn):
        conn.execute(
            """
            UPDATE volta
            SET data = %s, partida_prevista = %s, regresso_previsto = %s, equipa_id = %s, viatura_id = %s
            WHERE id = %s
            """,
            (dados.data, partida, regresso, dados.equipa_id, dados.viatura_id, volta_id),
        )
        if dados.equipa_id != volta["equipa_id"]:
            _trocar_equipa(conn, volta_id, dados.equipa_id)
        # De trás para a frente ao adiar, da primeira para a última ao
        # antecipar: assim nunca há sobreposição entre visitas da volta.
        for v in reversed(visitas) if partida > volta["partida_prevista"] else visitas:
            conn.execute(
                "UPDATE visita SET inicio_previsto = %s, fim_previsto = %s WHERE id = %s",
                (v["inicio_previsto"] + diferenca, v["fim_previsto"] + diferenca, v["id"]),
            )
        auditar_diferencas(
            conn, entidade="volta", entidade_id=volta_id, utilizador_id=utilizador["id"], motivo="Volta reagendada",
            antes={campo: volta[campo] for campo in ("data", "partida_prevista", "regresso_previsto", "equipa_id", "viatura_id")},
            depois={
                "data": dados.data, "partida_prevista": partida, "regresso_previsto": regresso,
                "equipa_id": dados.equipa_id, "viatura_id": dados.viatura_id,
            },
        )
    commit_ou_erro(conn)
    return obter(volta_id, conn, utilizador)
