from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.routers.auth import get_current_user
from app.schemas import RelatorioDashboard
from app.services.permissoes_visitas import LEITURA_VISITA_SQL

router = APIRouter(prefix="/relatorios", tags=["relatorios"])

_AGRUPAMENTOS = {
    "dia": ("day", "1 day"),
    "semana": ("week", "1 week"),
    "mes": ("month", "1 month"),
}
_MAX_DIAS_INTERVALO = 3660
_FILTRO_FICHA = " AND (%s::text IS NULL OR ('Equipa ' || ficha.equipa_responsavel_codigo) = %s) AND (%s::text IS NULL OR ficha.concelho = %s)"

_RESUMO_SQL = """
    SELECT
        (SELECT COUNT(*)::integer
         FROM vw_utente_ficha ficha
         WHERE ficha.estado <> 'INATIVO' {filtro_ficha}) AS total_utentes,
        (SELECT COUNT(*)::integer
         FROM visita vis
         JOIN paragem p ON p.id = vis.paragem_id
         JOIN volta v ON v.id = p.volta_id
         JOIN vw_utente_ficha ficha ON ficha.utente_id = vis.utente_id
         WHERE v.data = (now() AT TIME ZONE 'Europe/Lisbon')::date
           AND vis.estado <> 'CANCELADA'
           AND v.estado <> 'CANCELADA'
           {ambito_visitas} {filtro_ficha}) AS visitas_hoje,
        (SELECT COUNT(DISTINCT vis.utente_id)::integer
         FROM visita vis
         LEFT JOIN paragem p ON p.id = vis.paragem_id
         LEFT JOIN volta v ON v.id = p.volta_id
         JOIN vw_utente_ficha ficha ON ficha.utente_id = vis.utente_id
         JOIN nivel_urgencia nu ON nu.id = ficha.nivel_urgencia_id
         WHERE ficha.estado = 'ATIVO'
           AND nu.designacao ILIKE 'Urgente%%'
           AND vis.estado IN ('PENDENTE', 'PLANEADA')
           AND (v.estado IS NULL OR v.estado <> 'CANCELADA')
           {ambito_pendentes} {filtro_ficha}) AS urgentes_pendentes
"""

_VISITAS_POR_PERIODO_SQL = """
    WITH periodos AS (
        SELECT generate_series(
            date_trunc(%s, %s::timestamp),
            date_trunc(%s, %s::timestamp),
            %s::interval
        ) AS periodo
    ),
    contagens AS (
        SELECT date_trunc(%s, v.data::timestamp) AS periodo,
               COUNT(*)::integer AS total
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        JOIN volta v ON v.id = p.volta_id
        JOIN vw_utente_ficha ficha ON ficha.utente_id = vis.utente_id
        WHERE v.data BETWEEN %s AND %s
          AND vis.estado <> 'CANCELADA'
          AND v.estado <> 'CANCELADA'
          {ambito} {filtro_ficha}
        GROUP BY 1
    )
    SELECT periodos.periodo::date AS periodo,
           COALESCE(contagens.total, 0)::integer AS total
    FROM periodos
    LEFT JOIN contagens
      ON contagens.periodo = periodos.periodo
    ORDER BY periodos.periodo
"""

_UTENTES_POR_PRIORIDADE_SQL = """
    SELECT nu.id AS nivel_urgencia_id,
           nu.codigo,
           nu.designacao,
           nu.cor_hex,
           nu.ordem,
           COUNT(ficha.utente_id)::integer AS total
    FROM nivel_urgencia nu
    LEFT JOIN vw_utente_ficha ficha
      ON ficha.nivel_urgencia_id = nu.id
     AND ficha.estado <> 'INATIVO'
     {filtro_ficha}
    WHERE nu.ativo IS TRUE OR ficha.utente_id IS NOT NULL
    GROUP BY nu.id, nu.codigo, nu.designacao, nu.cor_hex, nu.ordem

    UNION ALL

    SELECT NULL::integer AS nivel_urgencia_id,
           NULL::varchar AS codigo,
           'Sem prioridade atribuída' AS designacao,
           '#6c757d'::char(7) AS cor_hex,
           NULL::integer AS ordem,
           COUNT(*)::integer AS total
    FROM vw_utente_ficha ficha
    WHERE ficha.estado <> 'INATIVO'
      AND ficha.nivel_urgencia_id IS NULL
      {filtro_ficha}
    HAVING COUNT(*) > 0
    ORDER BY ordem NULLS LAST, designacao
"""


def _parametros_ambito(utilizador: dict) -> tuple[str, list[int]]:
    if utilizador["vista_geral"]:
        return "", []
    return f" AND {LEITURA_VISITA_SQL}", [utilizador["id"], utilizador["id"]]


@router.get("/resumo", response_model=RelatorioDashboard)
def obter_resumo(
    data_inicio: date,
    data_fim: date,
    agrupamento: Literal["dia", "semana", "mes"] = "dia",
    equipa: str | None = None,
    concelho: str | None = None,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    if data_inicio > data_fim:
        raise HTTPException(status_code=422, detail="data_inicio não pode ser posterior a data_fim.")
    if (data_fim - data_inicio).days > _MAX_DIAS_INTERVALO:
        raise HTTPException(status_code=422, detail="O intervalo do relatório não pode exceder 10 anos.")

    ambito, parametros_ambito = _parametros_ambito(utilizador)
    parametros_ficha = [equipa, equipa, concelho, concelho]
    resumo = conn.execute(
        _RESUMO_SQL.format(ambito_visitas=ambito, ambito_pendentes=ambito, filtro_ficha=_FILTRO_FICHA),
        [*parametros_ficha, *parametros_ambito, *parametros_ficha, *parametros_ambito, *parametros_ficha],
    ).fetchone()

    unidade, passo = _AGRUPAMENTOS[agrupamento]
    visitas_por_periodo = conn.execute(
        _VISITAS_POR_PERIODO_SQL.format(ambito=ambito, filtro_ficha=_FILTRO_FICHA),
        [
            unidade, data_inicio, unidade, data_fim, passo,
            unidade, data_inicio, data_fim,
            *parametros_ambito, *parametros_ficha,
        ],
    ).fetchall()
    utentes_por_prioridade = conn.execute(
        _UTENTES_POR_PRIORIDADE_SQL.format(filtro_ficha=_FILTRO_FICHA),
        [*parametros_ficha, *parametros_ficha],
    ).fetchall()

    return {
        "agrupamento": agrupamento,
        "resumo": resumo,
        "visitas_por_periodo": visitas_por_periodo,
        "utentes_por_prioridade": utentes_por_prioridade,
    }
