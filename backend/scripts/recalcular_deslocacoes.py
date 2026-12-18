"""Preenche a deslocação estimada (por estrada, OpenRouteService) das voltas
que ainda não a têm: voltas criadas antes da migração 0011 ou quando o ORS
estava indisponível na criação.

Usa a mesma rota da criação (Base -> paragens pela ordem -> Base) e o mesmo
fator de correção FATOR_TEMPO_VIAGEM. Só preenche valores em falta: não
altera distâncias já registadas.

Depois, refaz o horário previsto das visitas por iniciar das voltas ainda
não concluídas para incluir as deslocações, como acontece nas voltas novas:
a partir da saída real se já houver, mantendo as visitas já feitas e a
duração de cada visita. O regresso a Beja pode passar a ficar comprometido,
e nesse caso o detalhe da volta oferece "Ajustar visitas". Voltas
concluídas ou canceladas mantêm o horário (é histórico).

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

from app.services.voltas_comum import estimar_rota_volta, obter_fator_tempo_viagem, percurso_wkt  # noqa: E402
from app.services.horarios_volta import VisitaAgendaItem, replanear_com_deslocacoes  # noqa: E402

# O plano gratuito do ORS limita os pedidos por minuto; espaça as chamadas.
PAUSA_ENTRE_ROTAS_S = 2


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="Mostra o que seria preenchido, sem gravar")
    args = parser.parse_args()

    preenchidas, sem_rota, falhadas = 0, [], []
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        fator = obter_fator_tempo_viagem(conn)
        voltas = conn.execute(
            # Também as voltas sem percurso guardado (anteriores à migração 0012),
            # para o mapa do detalhe o poder desenhar sem chamar o ORS.
            "SELECT id FROM volta WHERE tempo_deslocacao_estimado_min IS NULL OR percurso_estimado IS NULL ORDER BY id"
        ).fetchall()

        for indice, volta in enumerate(voltas):
            if indice:
                time.sleep(PAUSA_ENTRE_ROTAS_S)
            volta_id = volta["id"]
            paragens = conn.execute(
                "SELECT id, local_id FROM paragem WHERE volta_id = %s ORDER BY ordem", (volta_id,)
            ).fetchall()
            rota = estimar_rota_volta(conn, [p["local_id"] for p in paragens]) if paragens else None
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
                    # valores já existentes (tempo, distância, percurso) mantêm-se.
                    conn.execute(
                        """
                        UPDATE volta
                        SET tempo_deslocacao_estimado_min = COALESCE(tempo_deslocacao_estimado_min, %s),
                            metodo_distancia = CASE WHEN distancia_estimada_km IS NULL
                                                    THEN 'ENCAMINHAMENTO_EXTERNO'::metodo_distancia
                                                    ELSE metodo_distancia END,
                            distancia_estimada_km = COALESCE(distancia_estimada_km, %s),
                            percurso_estimado = COALESCE(percurso_estimado, ST_GeogFromText(%s))
                        WHERE id = %s
                        """,
                        (tempo_min, rota["distancia_km"], percurso_wkt(rota), volta_id),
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
        ajustadas, regresso = replanear_com_deslocacoes(
            partida=volta["partida_real"] or volta["partida_prevista"],
            paragens=list(grupos.values()),
            tempos_viagem_min=tempos,
        )

        atuais = {l["visita_id"]: (l["inicio_previsto"], l["fim_previsto"]) for l in linhas}
        mudou = regresso != volta["regresso_previsto"] or any(
            atuais[v.visita_id] != (v.inicio_previsto, v.fim_previsto) for v in ajustadas
        )
        if not mudou:
            print(f"  Volta {volta['id']}: já inclui as deslocações")
            continue
        print(
            f"  Volta {volta['id']}: regresso {volta['regresso_previsto']:%H:%M} -> {regresso:%H:%M} UTC"
            f" ({sum(tempos)} min de deslocação)"
        )
        if dry_run:
            continue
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


if __name__ == "__main__":
    main()
