"""Fixtures dos testes de integração: ligação real à BD (PostgreSQL/PostGIS).

Os testes unitários usam uma ligação falsa e não detetam erros no próprio SQL
(por exemplo, um '%' literal numa query com parâmetros, que o psycopg rejeita).
Estes testes chamam os endpoints contra a BD verdadeira, numa transação que é
sempre revertida no fim de cada teste, por isso não alteram os dados.

São ignorados (skip) se DATABASE_URL não estiver definida ou a BD não responder.
Correr localmente, com o Docker ligado:
    docker compose exec backend python -m pytest tests/integracao -q
"""
import os

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.db import get_conn
from app.main import app
from app.routers.auth import get_current_user

@pytest.fixture(scope="session")
def conn_bd():
    url = os.getenv("DATABASE_URL")
    if not url:
        pytest.skip("DATABASE_URL não definida: testes de integração ignorados.")
    try:
        conn = psycopg.connect(url, row_factory=dict_row, connect_timeout=3)
    except psycopg.OperationalError as erro:
        pytest.skip(f"BD indisponível: {erro}")
    yield conn
    conn.rollback()
    conn.close()


@pytest.fixture
def conn(conn_bd):
    """Ligação partilhada; tudo o que o teste fizer é revertido no fim."""
    yield conn_bd
    conn_bd.rollback()


def _primeiro(conn, query: str):
    linha = conn.execute(query).fetchone()
    conn.rollback()
    return linha


# O login é substituído (get_current_user), por isso os utilizadores não têm de
# existir na tabela: o seed RF40 não cria contas. O que interessa é exercitar o
# SQL com e sem filtro de âmbito.
@pytest.fixture(scope="session")
def utilizador_geral():
    return {"id": 0, "nome": "Teste vista geral", "perfil": "COORDENADOR", "ativo": True, "vista_geral": True}


@pytest.fixture(scope="session")
def utilizador_restrito(conn_bd):
    # Se houver um profissional com conta, usa-o para o âmbito devolver dados;
    # senão, um id inexistente continua a executar o SQL do âmbito (sem linhas).
    linha = _primeiro(conn_bd, """
        SELECT pr.utilizador_id FROM profissional pr
        WHERE pr.ativo AND pr.utilizador_id IS NOT NULL ORDER BY pr.id LIMIT 1
    """)
    return {
        "id": linha["utilizador_id"] if linha else -1,
        "nome": "Teste âmbito restrito",
        "perfil": "PROFISSIONAL_SAUDE",
        "ativo": True,
        "vista_geral": False,
    }


@pytest.fixture(scope="session")
def ids_existentes(conn_bd):
    """Identificadores reais para os endpoints de detalhe."""
    utente = _primeiro(conn_bd, "SELECT utente_id FROM vw_utente_ficha ORDER BY utente_id LIMIT 1")
    volta = _primeiro(conn_bd, "SELECT id FROM volta ORDER BY data DESC, id LIMIT 1")
    if not utente or not volta:
        pytest.skip("A BD não tem dados (corra o seed RF40).")
    return {"utente_id": utente["utente_id"], "volta_id": volta["id"]}


@pytest.fixture
def cliente_como(conn):
    """Devolve um TestClient autenticado como o utilizador indicado."""

    def _criar(utilizador: dict) -> TestClient:
        def _conn_teste():
            yield conn

        app.dependency_overrides[get_conn] = _conn_teste
        app.dependency_overrides[get_current_user] = lambda: utilizador
        return TestClient(app)

    yield _criar
    app.dependency_overrides.clear()
