"""Preenche a deslocação estimada (por estrada, OpenRouteService) das voltas
que ainda não a têm: voltas criadas antes da migração 0011 ou quando o ORS
estava indisponível na criação.

Usa a mesma rota da criação (Base -> paragens pela ordem -> Base) e o mesmo
fator de correção FATOR_TEMPO_VIAGEM. Só preenche valores em falta: não
altera horários previstos nem distâncias já registadas.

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

    acao = "a preencher" if args.dry_run else "preenchidas"
    print(f"\n{len(voltas)} voltas sem deslocação; {preenchidas if not args.dry_run else len(voltas) - len(sem_rota)} {acao}.")
    if sem_rota:
        print(f"Sem rota (coordenadas em falta ou ORS indisponível): {sem_rota}")
    for volta_id, erro in falhadas:
        print(f"Volta {volta_id} falhou: {erro}")


if __name__ == "__main__":
    main()
