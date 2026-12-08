"""Regressão: a viatura é recurso da volta, não pertence à equipa."""
from contextlib import nullcontext
from datetime import date

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.routers import viaturas
from app.services import voltas_comum
from app.schemas import ViaturaCriarEditar, ViaturaResumo


DADOS = dict(
    matricula="ZZ-12-ZZ", designacao="Viatura de teste", tipo_motorizacao="GASOLEO",
    lugares=5, autonomia=350, unidade_autonomia="KM", estado="OPERACIONAL",
)


class Cursor:
    rowcount = 1

    def __init__(self, value=None):
        self.value = value

    def fetchone(self):
        return self.value

    def fetchall(self):
        return self.value or []


class ConnFicticia:
    def __init__(self, *, estado="OPERACIONAL", bloqueada=False):
        self.queries = []
        self.estado = estado
        self.bloqueada = bloqueada

    def transaction(self):
        return nullcontext()

    def execute(self, query, params=None):
        self.queries.append((query, params))
        texto = " ".join(query.split()).upper()
        if texto.startswith("INSERT INTO VIATURA"):
            return Cursor({"id": 88})
        if texto.startswith("SELECT ESTADO FROM VIATURA"):
            return Cursor(None if self.estado == "INEXISTENTE" else {"estado": self.estado})
        if texto.startswith("SELECT 1 FROM VIATURA_BLOQUEIO"):
            return Cursor({"?column?": 1} if self.bloqueada else None)
        if texto.startswith("SELECT ID, MATRICULA"):
            return Cursor({"id": 88, **DADOS, "data_ultima_revisao": None, "periodicidade_revisao_meses": None})
        if texto.startswith("UPDATE VIATURA"):
            return Cursor()
        if texto.startswith("SELECT ID FROM VIATURA WHERE"):
            return Cursor({"id": 88})
        if texto.startswith("SELECT EXISTS(SELECT 1 FROM VOLTA"):
            return Cursor({"tem": False})
        if texto.startswith("DELETE FROM"):
            return Cursor()
        if texto.startswith("SELECT ID, MATRICULA"):
            return Cursor([])
        return Cursor()


def test_resumo_viatura_nao_expoe_equipa():
    assert "equipa_codigo" not in ViaturaResumo.model_fields
    assert "equipa_codigo" not in ViaturaCriarEditar.model_fields
    with pytest.raises(ValidationError):
        ViaturaCriarEditar(**DADOS, equipa_codigo="A")


def test_criar_viatura_nao_altera_equipa():
    conn = ConnFicticia()
    criado = viaturas.criar(ViaturaCriarEditar(**DADOS), conn=conn, utilizador={"id": 1})
    assert criado["id"] == 88
    assert all("viatura_habitual_id" not in sql for sql, _ in conn.queries)
    assert all("UPDATE equipa" not in sql for sql, _ in conn.queries)


def test_editar_viatura_nao_altera_equipa():
    conn = ConnFicticia()
    viaturas.editar(88, ViaturaCriarEditar(**DADOS), conn=conn, utilizador={"id": 1})
    assert all("UPDATE equipa" not in sql for sql, _ in conn.queries)


def test_viatura_pode_ser_usada_por_qualquer_equipa():
    conn = ConnFicticia()
    voltas_comum.validar_viatura_para_data(88, date(2026, 12, 3), conn)
    assert all("equipa" not in sql.lower() for sql, _ in conn.queries)


@pytest.mark.parametrize("estado", ["INATIVA", "EM_MANUTENCAO", "INEXISTENTE"])
def test_viatura_nao_operacional_ou_inexistente_rejeitada(estado):
    conn = ConnFicticia(estado=estado)
    with pytest.raises(HTTPException) as exc:
        voltas_comum.validar_viatura_para_data(88, date(2026, 12, 3), conn)
    assert exc.value.status_code == (404 if estado == "INEXISTENTE" else 409)


def test_viatura_bloqueada_rejeitada_independentemente_da_equipa():
    conn = ConnFicticia(bloqueada=True)
    with pytest.raises(HTTPException) as exc:
        voltas_comum.validar_viatura_para_data(88, date(2026, 12, 3), conn)
    assert exc.value.status_code == 409
