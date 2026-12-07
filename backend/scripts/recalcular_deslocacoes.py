"""Preenche a deslocação estimada (por estrada, OpenRouteService) das voltas
que ainda não a têm: voltas criadas antes da migração 0011 ou quando o ORS
estava indisponível na criação.

Usa a mesma rota da criação (Base -> paragens pela ordem -> Base) e o mesmo
fator de correção FATOR_TEMPO_VIAGEM. Só preenche valores em falta: não
altera distâncias já registadas.

Depois, refaz o horário previsto das voltas que ainda não começaram
(rascunho ou agendada, sem saída real nem visitas iniciadas) para incluir as
deslocações, como acontece nas voltas novas. Cada visita mantém a sua
duração; o regresso a Beja pode passar a ficar comprometido, e nesse caso o
detalhe da volta oferece "Ajustar visitas". Voltas já iniciadas ou
concluídas mantêm o horário (é histórico).

Uso (dentro do contentor do backend):
    python scripts/recalcular_deslocacoes.py            # aplica
    python scripts/recalcular_deslocacoes.py --dry-run  # só mostra
"""
import argparse
import os
import sys
import time
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from datetime import timedelta  # noqa: E402

from app.routers.voltas import _estimar_rota_volta, _obter_fator_tempo_viagem  # noqa: E402

# O plano gratuito do ORS limita os pedidos por minuto; espaça as chamadas.
PAUSA_ENTRE_ROTAS_S = 2


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="Mostra o que seria preenchido, sem gravar")
    args = parser.parse_args()

    preenchidas, sem_rota, falhadas = 0, [], []
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        fator = _obter_fator_tempo_viagem(conn)
        voltas = conn.execute(
            "SELECT id FROM volta WHERE tempo_deslocacao_estimado_min IS NULL ORDER BY id"
        ).fetchall()

        for indice, volta in enumerate(voltas):
            if indice:
                time.sleep(PAUSA_ENTRE_ROTAS_S)
            volta_id = volta["id"]
            paragens = conn.execute(
                "SELECT id, local_id FROM paragem WHERE volta_id = %s ORDER BY ordem", (volta_id,)
            ).fetchall()
            rota = _estimar_rota_volta(conn, [p["local_id"] for p in paragens]) if paragens else None
            if rota is None:
                sem_rota.append(volta_id)
                continue

            tempo_min = sum(round(t["duracao_min"] * fator) for t in rota["trocos"])
            print(f"Volta {volta_id}: {rota['distancia_km']:.1f} km, {tempo_min} min de deslocação")
            if args.dry_run:
                continue

            try:
                with conn.transaction():
                    # distancia_estimada_km e metodo_distancia vão juntos (ck_volta_distancia_estimada);
                    # uma estimativa já existente mantém-se.
                    conn.execute(
                        """
                        UPDATE volta
                        SET tempo_deslocacao_estimado_min = %s,
                            metodo_distancia = CASE WHEN distancia_estimada_km IS NULL
                                                    THEN 'ENCAMINHAMENTO_EXTERNO'::metodo_distancia
                                                    ELSE metodo_distancia END,
                            distancia_estimada_km = COALESCE(distancia_estimada_km, %s)
                        WHERE id = %s
                        """,
                        (tempo_min, rota["distancia_km"], volta_id),
                    )
                    for paragem, troco in zip(paragens, rota["trocos"]):
                        conn.execute(
                            """
                            UPDATE paragem SET distancia_desde_anterior_km = %s
                            WHERE id = %s AND distancia_desde_anterior_km IS NULL
                            """,
                            (troco["distancia_km"], paragem["id"]),
                        )
                preenchidas += 1
            except psycopg.Error as erro:
                falhadas.append((volta_id, str(erro).splitlines()[0]))

        _resumo(voltas, preenchidas, sem_rota, falhadas, args.dry_run)
        reagendar_voltas_por_comecar(conn, fator, args.dry_run)


def _resumo(voltas, preenchidas, sem_rota, falhadas, dry_run):
    acao = "a preencher" if dry_run else "preenchidas"
    print(f"\n{len(voltas)} voltas sem deslocação; {preenchidas if not dry_run else len(voltas) - len(sem_rota)} {acao}.")
    if sem_rota:
        print(f"Sem rota (coordenadas em falta ou ORS indisponível): {sem_rota}")
    for volta_id, erro in falhadas:
        print(f"Volta {volta_id} falhou: {erro}")


def reagendar_voltas_por_comecar(conn, fator: float, dry_run: bool):
    voltas = conn.execute(
        """
        SELECT v.id, v.partida_prevista, v.regresso_previsto
        FROM volta v
        WHERE v.estado IN ('RASCUNHO', 'CONFIRMADA')
          AND v.partida_real IS NULL
          AND v.partida_prevista IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM paragem p JOIN visita vis ON vis.paragem_id = p.id
              WHERE p.volta_id = v.id
                AND (vis.inicio_real IS NOT NULL OR vis.estado NOT IN ('PLANEADA', 'CANCELADA'))
          )
        ORDER BY v.id
        """
    ).fetchall()

    print(f"\nReagendar {len(voltas)} voltas por começar:")
    for indice, volta in enumerate(voltas):
        if indice:
            time.sleep(PAUSA_ENTRE_ROTAS_S)
        linhas = conn.execute(
            """
            SELECT p.id AS paragem_id, p.local_id, vis.id AS visita_id,
                   vis.inicio_previsto, vis.fim_previsto
            FROM paragem p
            JOIN visita vis ON vis.paragem_id = p.id AND vis.estado = 'PLANEADA'
            WHERE p.volta_id = %s
            ORDER BY p.ordem, vis.inicio_previsto NULLS LAST, vis.id
            """,
            (volta["id"],),
        ).fetchall()
        # Agrupa as visitas por paragem (só paragens com visitas planeadas entram na rota).
        paragens: list[list[dict]] = []
        for linha in linhas:
            if not paragens or paragens[-1][0]["paragem_id"] != linha["paragem_id"]:
                paragens.append([])
            paragens[-1].append(linha)
        if not paragens:
            continue

        rota = _estimar_rota_volta(conn, [grupo[0]["local_id"] for grupo in paragens])
        if rota is None:
            print(f"  Volta {volta['id']}: sem rota, horário mantido")
            continue
        tempos = [round(t["duracao_min"] * fator) for t in rota["trocos"]]

        # Base -> paragem 1 -> ... -> Base; cada visita mantém a duração prevista (30 min por omissão).
        novos = []
        instante = volta["partida_prevista"]
        for indice_paragem, grupo in enumerate(paragens):
            instante += timedelta(minutes=tempos[indice_paragem])
            for visita in grupo:
                duracao = (
                    visita["fim_previsto"] - visita["inicio_previsto"]
                    if visita["inicio_previsto"] and visita["fim_previsto"]
                    else timedelta(minutes=30)
                )
                novos.append((instante, instante + duracao, visita["visita_id"]))
                instante += duracao
        regresso = instante + timedelta(minutes=tempos[-1])

        if regresso == volta["regresso_previsto"]:
            print(f"  Volta {volta['id']}: já inclui as deslocações")
            continue
        print(
            f"  Volta {volta['id']}: regresso {volta['regresso_previsto']:%H:%M} -> {regresso:%H:%M} UTC"
            f" ({sum(tempos)} min de deslocação)"
        )
        if dry_run:
            continue
        with conn.transaction():
            for inicio, fim, visita_id in novos:
                conn.execute(
                    "UPDATE visita SET inicio_previsto = %s, fim_previsto = %s WHERE id = %s",
                    (inicio, fim, visita_id),
                )
            conn.execute(
                "UPDATE volta SET regresso_previsto = %s, tempo_deslocacao_estimado_min = %s WHERE id = %s",
                (regresso, sum(tempos), volta["id"]),
            )


if __name__ == "__main__":
    main()
