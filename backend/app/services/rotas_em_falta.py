"""Preenche a rota por estrada das voltas que ainda não a têm.

Uma volta fica sem rota se for anterior às migrações 0011/0012, se o ORS
estava indisponível quando foi criada, ou se uma visita foi retirada com o
ORS indisponível. A migração não as pode preencher (o SQL não chama o ORS),
por isso isto corre em segundo plano ao arrancar a API e também no script
scripts/recalcular_deslocacoes.py.

Só grava dados da rota (distância, tempo de deslocação, percurso e troços).
Nunca altera horários: uma visita já combinada não muda de hora sozinha.
"""
import logging
import os
import threading
import time

import psycopg
from psycopg.rows import dict_row

from app.services.voltas_comum import estimar_rota_volta, obter_fator_tempo_viagem, percurso_wkt

logger = logging.getLogger(__name__)

# O plano gratuito do ORS limita os pedidos por minuto; espaça as chamadas.
PAUSA_ENTRE_ROTAS_S = 2


def ligar(url: str):
    # autocommit: cada volta é gravada na sua própria transação. Sem isto,
    # conn.transaction() seria só um savepoint, as restrições diferidas só
    # corriam no COMMIT final e uma volta inválida desfazia todas as outras.
    # prepare_threshold=None: compatível com o pooler do Supabase.
    return psycopg.connect(url, row_factory=dict_row, autocommit=True, prepare_threshold=None)


def _paragens(conn, volta_id: int) -> list[tuple[int, int]]:
    linhas = conn.execute(
        "SELECT id, local_id FROM paragem WHERE volta_id = %s ORDER BY ordem", (volta_id,)
    ).fetchall()
    return [(l["id"], l["local_id"]) for l in linhas]


def _gravar_rota(conn, volta_id: int, paragens: list[tuple[int, int]], rota: dict, tempo_min: int) -> bool:
    with conn.transaction():
        # Entre o cálculo e a gravação a volta pode ter mudado (ex.: visita
        # retirada na app). Nesse caso não se grava a rota antiga.
        por_preencher = conn.execute(
            "SELECT 1 FROM volta WHERE id = %s AND percurso_estimado IS NULL FOR UPDATE", (volta_id,)
        ).fetchone()
        if por_preencher is None or _paragens(conn, volta_id) != paragens:
            return False
        # Substitui todos os valores: uma distância guardada sem percurso pode
        # ser de outra sequência de paragens, e os dados têm de vir todos da
        # mesma rota.
        conn.execute(
            """
            UPDATE volta
            SET distancia_estimada_km = %s, metodo_distancia = 'ENCAMINHAMENTO_EXTERNO',
                tempo_deslocacao_estimado_min = %s, percurso_estimado = ST_GeogFromText(%s)
            WHERE id = %s
            """,
            (rota["distancia_km"], tempo_min, percurso_wkt(rota), volta_id),
        )
        for (paragem_id, _), troco in zip(paragens, rota["trocos"]):
            conn.execute(
                "UPDATE paragem SET distancia_desde_anterior_km = %s WHERE id = %s",
                (troco["distancia_km"], paragem_id),
            )
    return True


def preencher_rotas_em_falta(conn, *, dry_run: bool = False, pausa_s: float = PAUSA_ENTRE_ROTAS_S) -> dict:
    """Devolve {"total", "preenchidas": [ids], "sem_rota": [ids], "falhadas": [(id, erro)]}.

    `conn` tem de vir de ligar() (autocommit). Pode repetir-se à vontade: só
    trata as voltas ainda sem percurso.
    """
    fator = obter_fator_tempo_viagem(conn)
    voltas = conn.execute(
        """
        SELECT v.id FROM volta v
        WHERE v.percurso_estimado IS NULL AND EXISTS (SELECT 1 FROM paragem p WHERE p.volta_id = v.id)
        ORDER BY v.data DESC, v.id DESC
        """
    ).fetchall()

    resultado = {"total": len(voltas), "preenchidas": [], "sem_rota": [], "falhadas": []}
    for indice, volta in enumerate(voltas):
        if indice:
            time.sleep(pausa_s)
        volta_id = volta["id"]
        try:
            paragens = _paragens(conn, volta_id)
            rota = estimar_rota_volta(conn, [local_id for _, local_id in paragens])
            if rota is None or percurso_wkt(rota) is None:
                resultado["sem_rota"].append(volta_id)
                continue
            tempo_min = sum(round(t["duracao_min"] * fator) for t in rota["trocos"])
            logger.info("Volta %s: %.1f km por estrada, %d min de deslocação", volta_id, rota["distancia_km"], tempo_min)
            if dry_run or _gravar_rota(conn, volta_id, paragens, rota, tempo_min):
                resultado["preenchidas"].append(volta_id)
        except psycopg.OperationalError:
            raise  # ligação perdida: não vale a pena continuar
        except psycopg.Error as erro:
            resultado["falhadas"].append((volta_id, str(erro).splitlines()[0]))
    return resultado


def _executar(url: str) -> None:
    try:
        with ligar(url) as conn:
            resultado = preencher_rotas_em_falta(conn)
    except psycopg.Error as erro:
        logger.warning("Rotas em falta não verificadas: %s", erro)
        return
    if resultado["total"]:
        logger.warning(
            "Rotas em falta: %d voltas, %d preenchidas, sem rota %s, falhadas %s",
            resultado["total"], len(resultado["preenchidas"]), resultado["sem_rota"], resultado["falhadas"],
        )


def iniciar_em_segundo_plano(url: str | None) -> threading.Thread | None:
    # Sem chave do ORS (ex.: desenvolvimento local) não há nada a calcular.
    if not url or not os.getenv("ORS_API_KEY"):
        return None
    tarefa = threading.Thread(target=_executar, args=(url,), name="rotas-em-falta", daemon=True)
    tarefa.start()
    return tarefa
