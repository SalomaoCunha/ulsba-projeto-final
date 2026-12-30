"""Preenche a rota por estrada (OpenRouteService) das voltas que ainda não a
têm e acerta o horário das que foram planeadas sem contar com as deslocações.

1. Rota (distância, tempo de deslocação, percurso e troços): igual ao que a
   API já faz ao arrancar, ver app/services/rotas_em_falta.py.
2. Horário: nas voltas ainda não concluídas em que o horário previsto não
   deixa tempo para as deslocações, refaz as visitas por iniciar, a partir da
   saída real se já houver. Mantém as visitas já feitas e a duração de cada
   visita. As voltas cujo horário já chega ficam como estão (podem ter horas
   acertadas à mão), e as concluídas ou canceladas também (são histórico).
   O regresso a Beja pode passar a ficar comprometido, e nesse caso o detalhe
   da volta oferece "Ajustar visitas".

O passo 2 muda horas de visitas já combinadas, por isso só corre à mão.

Uso (dentro do contentor do backend):
    python scripts/recalcular_deslocacoes.py --dry-run  # só mostra
    python scripts/recalcular_deslocacoes.py            # aplica
"""
import argparse
import logging
import os
import sys
import time
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.horarios_volta import (  # noqa: E402
    VisitaAgendaItem, horario_cobre_deslocacoes, replanear_com_deslocacoes,
)
from app.services.rotas_em_falta import PAUSA_ENTRE_ROTAS_S, ligar, preencher_rotas_em_falta  # noqa: E402
from app.services.voltas_comum import (  # noqa: E402
    estimar_rota_volta, hora_lisboa, obter_fator_tempo_viagem, percurso_wkt,
)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="Mostra o que seria alterado, sem gravar")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    with ligar(os.environ["DATABASE_URL"]) as conn:
        resultado = preencher_rotas_em_falta(conn, dry_run=args.dry_run, pausa_s=PAUSA_ENTRE_ROTAS_S)
        acao = "a preencher" if args.dry_run else "preenchidas"
        print(f"\n{resultado['total']} voltas sem rota; {len(resultado['preenchidas'])} {acao}.")
        if resultado["sem_rota"]:
            print(f"Sem rota (coordenadas em falta ou ORS indisponível): {resultado['sem_rota']}")
        for volta_id, erro in resultado["falhadas"]:
            print(f"Volta {volta_id} falhou: {erro}")
        reagendar_voltas_por_comecar(conn, obter_fator_tempo_viagem(conn), args.dry_run)


def reagendar_voltas_por_comecar(conn, fator: float, dry_run: bool):
    # Voltas ainda não concluídas: o horário das visitas por iniciar é refeito
    # pela rota (como ao criar ou retirar uma visita), a partir da saída real
    # se já houver; as visitas já feitas mantêm o horário.
    voltas = conn.execute(
        """
        SELECT id, partida_prevista, partida_real, regresso_previsto
        FROM volta
        WHERE estado IN ('RASCUNHO', 'CONFIRMADA', 'EM_CURSO') AND partida_prevista IS NOT NULL
        ORDER BY id
        """
    ).fetchall()

    print(f"\nReagendar {len(voltas)} voltas por concluir:")
    for indice, volta in enumerate(voltas):
        if indice:
            time.sleep(PAUSA_ENTRE_ROTAS_S)
        linhas = conn.execute(
            """
            SELECT p.id AS paragem_id, p.ordem, p.local_id, vis.id AS visita_id, vis.estado::text AS estado,
                   vis.inicio_previsto, vis.fim_previsto, vis.inicio_real, vis.fim_real
            FROM paragem p
            JOIN visita vis ON vis.paragem_id = p.id AND vis.estado <> 'CANCELADA'
            WHERE p.volta_id = %s
            ORDER BY p.ordem, vis.inicio_previsto NULLS LAST, vis.id
            """,
            (volta["id"],),
        ).fetchall()
        grupos: dict[int, list[VisitaAgendaItem]] = {}
        locais: dict[int, int] = {}
        for l in linhas:
            grupos.setdefault(l["paragem_id"], []).append(VisitaAgendaItem(
                visita_id=l["visita_id"], paragem_ordem=l["ordem"], estado=l["estado"],
                inicio_previsto=l["inicio_previsto"], fim_previsto=l["fim_previsto"],
                inicio_real=l["inicio_real"], fim_real=l["fim_real"],
            ))
            locais[l["paragem_id"]] = l["local_id"]
        if not grupos:
            continue

        rota = estimar_rota_volta(conn, [locais[pid] for pid in grupos])
        if rota is None:
            print(f"  Volta {volta['id']}: sem rota, horário mantido")
            continue
        tempos = [round(t["duracao_min"] * fator) for t in rota["trocos"]]
        partida = volta["partida_real"] or volta["partida_prevista"]
        if volta["regresso_previsto"] is not None and horario_cobre_deslocacoes(
            partida=partida, regresso=volta["regresso_previsto"],
            paragens=list(grupos.values()), tempos_viagem_min=tempos,
        ):
            print(f"  Volta {volta['id']}: horário já conta com as deslocações")
            continue
        ajustadas, regresso = replanear_com_deslocacoes(
            partida=partida, paragens=list(grupos.values()), tempos_viagem_min=tempos,
        )
        anterior = hora_lisboa(volta["regresso_previsto"]) if volta["regresso_previsto"] else "por definir"
        print(
            f"  Volta {volta['id']}: regresso {anterior} -> {hora_lisboa(regresso)}"
            f" ({sum(tempos)} min de deslocação)"
        )
        if dry_run:
            continue
        try:
            with conn.transaction():
                for v in ajustadas:
                    conn.execute(
                        "UPDATE visita SET inicio_previsto = %s, fim_previsto = %s WHERE id = %s",
                        (v.inicio_previsto, v.fim_previsto, v.visita_id),
                    )
                conn.execute(
                    """
                    UPDATE volta SET regresso_previsto = %s, tempo_deslocacao_estimado_min = %s,
                                     distancia_estimada_km = %s, metodo_distancia = 'ENCAMINHAMENTO_EXTERNO',
                                     percurso_estimado = ST_GeogFromText(%s)
                    WHERE id = %s
                    """,
                    (regresso, sum(tempos), rota["distancia_km"], percurso_wkt(rota), volta["id"]),
                )
                for paragem_id, troco in zip(grupos, rota["trocos"]):
                    conn.execute(
                        "UPDATE paragem SET distancia_desde_anterior_km = %s WHERE id = %s",
                        (troco["distancia_km"], paragem_id),
                    )
        except psycopg.Error as erro:
            # Ex.: o novo regresso sobrepõe-se a outra volta da mesma viatura.
            print(f"  Volta {volta['id']} falhou, horário mantido: {str(erro).splitlines()[0]}")


if __name__ == "__main__":
    main()
