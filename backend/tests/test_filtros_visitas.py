from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.db import get_conn
from app.routers import voltas
from app.routers.auth import get_current_user


class _Conn:
    def __init__(self):
        self.query = None
        self.params = None

    def execute(self, query, params):
        self.query = query
        self.params = params
        return self

    def fetchall(self):
        return []


@pytest.mark.parametrize(
    ("filtro", "valor", "condicao"),
    [
        ("equipa_id", 7, "v.equipa_id = %s"),
        ("viatura_id", 12, "v.viatura_id = %s"),
    ],
)
def test_listar_visitas_filtra_por_equipa_e_viatura(filtro, valor, condicao):
    app = FastAPI()
    app.include_router(voltas.router, prefix="/api/v1")
    conn = _Conn()
    app.dependency_overrides[get_conn] = lambda: conn
    app.dependency_overrides[get_current_user] = lambda: {
        "id": 3,
        "perfil": "COORDENADOR",
        "ativo": True,
        "vista_geral": True,
    }

    with TestClient(app) as cliente:
        resposta = cliente.get(
            f"/api/v1/voltas/visitas?data_inicio=2026-01-01&data_fim=2026-12-31&{filtro}={valor}"
        )

    assert resposta.status_code == 200
    assert resposta.json() == []
    assert condicao in conn.query
    assert conn.params[-1] == valor
