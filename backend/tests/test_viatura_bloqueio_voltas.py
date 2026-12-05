"""Regressão: criar um bloqueio (viatura_bloqueio) para uma viatura não podia
deixar uma volta já CONFIRMADA/EM_CURSO silenciosamente a usar uma viatura
indisponível — ao contrário de viatura_indisponibilidade, esta tabela não
está ligada ao trigger de integridade operacional (migração 0003).
"""
from datetime import date

import pytest
from fastapi import HTTPException

from app.routers import viaturas
from app.schemas import BloqueioViaturaCriar


class Cursor:
    def __init__(self, value=None):
        self.value = value
        self.rowcount = 1

    def fetchone(self):
        return self.value

    def fetchall(self):
        return self.value or []


class ConnFicticia:
    def __init__(self, *, viatura_existe=True, conflito=False):
        self.queries = []
        self.viatura_existe = viatura_existe
        self.conflito = conflito

    def execute(self, query, params=None):
        texto = " ".join(query.split()).upper()
        self.queries.append((texto, params))

        if texto.startswith("SELECT 1 FROM VIATURA WHERE ID"):
            return Cursor({"?column?": 1} if self.viatura_existe else None)
        if texto.startswith("SELECT 1 FROM VOLTA WHERE VIATURA_ID"):
            return Cursor({"?column?": 1} if self.conflito else None)
        if texto.startswith("INSERT INTO VIATURA_BLOQUEIO"):
            return Cursor({
                "id": 1,
                "viatura_id": params[0],
                "data_inicio": params[1],
                "data_fim": params[2],
                "tipo": params[3],
                "motivo": params[4],
            })
        return Cursor()


def test_criar_bloqueio_viatura_inexistente():
    conn = ConnFicticia(viatura_existe=False)
    dados = BloqueioViaturaCriar(data_inicio=date(2026, 12, 10))
    with pytest.raises(HTTPException) as exc:
        viaturas.criar_bloqueio(5, dados, conn=conn, utilizador={"id": 1})
    assert exc.value.status_code == 404


def test_criar_bloqueio_rejeita_volta_confirmada_sobreposta():
    conn = ConnFicticia(conflito=True)
    dados = BloqueioViaturaCriar(
        data_inicio=date(2026, 12, 10), data_fim=date(2026, 12, 12), tipo="MANUTENCAO",
    )
    with pytest.raises(HTTPException) as exc:
        viaturas.criar_bloqueio(5, dados, conn=conn, utilizador={"id": 1})
    assert exc.value.status_code == 409
    assert not any(texto.startswith("INSERT INTO VIATURA_BLOQUEIO") for texto, _ in conn.queries)


def test_criar_bloqueio_permite_sem_conflito():
    conn = ConnFicticia(conflito=False)
    dados = BloqueioViaturaCriar(
        data_inicio=date(2026, 12, 10), data_fim=date(2026, 12, 12), tipo="MANUTENCAO",
    )
    resultado = viaturas.criar_bloqueio(5, dados, conn=conn, utilizador={"id": 1})
    assert resultado["id"] == 1


def test_criar_bloqueio_um_dia_sem_data_fim_verifica_mesmo_dia():
    conn = ConnFicticia(conflito=False)
    dados = BloqueioViaturaCriar(data_inicio=date(2026, 12, 10), tipo="INDISPONIBILIDADE")
    viaturas.criar_bloqueio(5, dados, conn=conn, utilizador={"id": 1})

    conflito_query = next(
        params for texto, params in conn.queries if texto.startswith("SELECT 1 FROM VOLTA WHERE VIATURA_ID")
    )
    # (viatura_id, data_inicio, data_fim) — data_fim deve cair para data_inicio.
    assert conflito_query[1] == conflito_query[2] == date(2026, 12, 10)
