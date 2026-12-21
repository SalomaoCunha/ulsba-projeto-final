from datetime import date

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.db import get_conn
from app.routers import relatorios
from app.routers.auth import get_current_user


class _Cursor:
    def __init__(self, *, row=None, rows=None):
        self.row = row
        self.rows = rows or []

    def fetchone(self):
        return self.row

    def fetchall(self):
        return self.rows


class _Conn:
    def __init__(self):
        self.queries = []

    def execute(self, query, params=None):
        self.queries.append((query, params))
        if "AS total_utentes" in query:
            return _Cursor(row={
                "total_utentes": 17,
                "visitas_hoje": 4,
                "urgentes_pendentes": 2,
            })
        if "generate_series" in query:
            return _Cursor(rows=[
                {"periodo": date(2026, 12, 1), "total": 3},
                {"periodo": date(2026, 12, 8), "total": 0},
            ])
        if "FROM nivel_urgencia nu" in query:
            return _Cursor(rows=[{
                "nivel_urgencia_id": 1,
                "codigo": "U0",
                "designacao": "Urgente 0 dias",
                "cor_hex": "#e0392b",
                "ordem": 1,
                "total": 5,
            }])
        raise AssertionError(f"Consulta inesperada: {query}")


def _criar_cliente(conn, *, vista_geral=True):
    app = FastAPI()
    app.include_router(relatorios.router, prefix="/api/v1")
    app.dependency_overrides[get_conn] = lambda: conn
    app.dependency_overrides[get_current_user] = lambda: {
        "id": 8,
        "perfil": "COORDENADOR",
        "ativo": True,
        "vista_geral": vista_geral,
    }
    return TestClient(app)


def test_relatorio_devolve_cartoes_series_e_distribuicao():
    conn = _Conn()
    with _criar_cliente(conn) as cliente:
        resposta = cliente.get(
            "/api/v1/relatorios/resumo"
            "?data_inicio=2026-12-01&data_fim=2026-12-31&agrupamento=semana"
        )

    assert resposta.status_code == 200
    assert resposta.json() == {
        "agrupamento": "semana",
        "resumo": {
            "total_utentes": 17,
            "visitas_hoje": 4,
            "urgentes_pendentes": 2,
        },
        "visitas_por_periodo": [
            {"periodo": "2026-12-01", "total": 3},
            {"periodo": "2026-12-08", "total": 0},
        ],
        "utentes_por_prioridade": [{
            "nivel_urgencia_id": 1,
            "codigo": "U0",
            "designacao": "Urgente 0 dias",
            "cor_hex": "#e0392b",
            "ordem": 1,
            "total": 5,
        }],
    }
    assert "generate_series" in conn.queries[1][0]
    assert conn.queries[1][1][0] == "week"


def test_relatorio_aplica_ambito_de_leitura_das_visitas():
    conn = _Conn()
    with _criar_cliente(conn, vista_geral=False) as cliente:
        resposta = cliente.get(
            "/api/v1/relatorios/resumo"
            "?data_inicio=2026-12-01&data_fim=2026-12-31&agrupamento=dia"
        )

    assert resposta.status_code == 200
    assert "equipa_membro" in conn.queries[0][0]
    assert "equipa_membro" in conn.queries[1][0]
    sem_filtros = [None, None, None, None]
    assert conn.queries[0][1] == [*sem_filtros, 8, 8, *sem_filtros, 8, 8, *sem_filtros]
    assert conn.queries[1][1][-6:] == [8, 8, *sem_filtros]


def test_relatorio_aplica_filtros_de_equipa_e_concelho_a_todas_as_metricas():
    conn = _Conn()
    with _criar_cliente(conn) as cliente:
        resposta = cliente.get(
            "/api/v1/relatorios/resumo",
            params={"data_inicio": "2026-12-01", "data_fim": "2026-12-31", "equipa": "Equipa A", "concelho": "Beja"},
        )

    assert resposta.status_code == 200
    filtros = ["Equipa A", "Equipa A", "Beja", "Beja"]
    assert conn.queries[0][1] == filtros * 3
    assert conn.queries[1][1][-4:] == filtros
    assert conn.queries[2][1] == filtros * 2


def test_relatorio_rejeita_intervalo_invertido_sem_consultar_bd():
    conn = _Conn()
    with _criar_cliente(conn) as cliente:
        resposta = cliente.get(
            "/api/v1/relatorios/resumo"
            "?data_inicio=2026-12-31&data_fim=2026-12-01"
        )

    assert resposta.status_code == 422
    assert conn.queries == []
