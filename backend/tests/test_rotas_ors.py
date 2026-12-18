"""Serviço ORS e endpoint POST /rotas/estimativa, sem chamadas reais à rede.

O httpx.post é sempre substituído por uma função falsa: os testes correm no
CI sem chave e sem internet, e não gastam a quota diária do ORS.
"""
import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import rotas
from app.routers.auth import get_current_user
from app.services import rotas_ors
from app.services.rotas_ors import RotaIndisponivel, calcular_rota

BASE = (38.016, -7.872)
UTENTE = (37.944, -7.597)

GEOJSON = {
    "features": [{
        "properties": {
            "summary": {"distance": 52340.0, "duration": 2700.0},
            "segments": [
                {"distance": 26100.0, "duration": 1320.0},
                {"distance": 26240.0, "duration": 1380.0},
            ],
        },
        "geometry": {"coordinates": [[-7.872, 38.016], [-7.597, 37.944], [-7.872, 38.016]]},
    }]
}


class _Resposta:
    def __init__(self, status_code, dados=None):
        self.status_code = status_code
        self._dados = dados

    def json(self):
        if self._dados is None:
            raise ValueError("sem JSON")
        return self._dados


@pytest.fixture
def ors(monkeypatch):
    """Simula o ORS; devolve o registo dos pedidos feitos."""
    monkeypatch.setenv("ORS_API_KEY", "chave-teste")
    pedidos = []
    estado = {"resposta": _Resposta(200, GEOJSON)}

    def post_falso(url, json, headers, timeout):
        pedidos.append({"url": url, "json": json, "headers": headers, "timeout": timeout})
        resposta = estado["resposta"]
        if isinstance(resposta, Exception):
            raise resposta
        return resposta

    monkeypatch.setattr(rotas_ors.httpx, "post", post_falso)
    return pedidos, estado


# --- serviço ---------------------------------------------------------------

def test_converte_coordenadas_e_unidades(ors):
    pedidos, _ = ors
    resultado = calcular_rota([BASE, UTENTE, BASE])

    enviado = pedidos[0]
    assert enviado["json"]["coordinates"][0] == [-7.872, 38.016]  # ORS usa [lng, lat]
    assert enviado["json"]["radiuses"] == [-1] * len(enviado["json"]["coordinates"])
    # Sem "preference", o ORS usa "recommended" (os tempos dependem disto).
    assert "preference" not in enviado["json"]
    assert enviado["headers"] == {"Authorization": "chave-teste"}
    assert enviado["timeout"] == rotas_ors.TIMEOUT_SEGUNDOS

    assert resultado["distancia_km"] == 52.34
    assert resultado["duracao_min"] == 45.0
    assert resultado["trocos"] == [
        {"distancia_km": 26.1, "duracao_min": 22.0},
        {"distancia_km": 26.24, "duracao_min": 23.0},
    ]
    assert resultado["geometria"][0] == [38.016, -7.872]  # de volta a [lat, lng]


def test_sem_chave_nao_chama_o_ors(ors, monkeypatch):
    pedidos, _ = ors
    monkeypatch.delenv("ORS_API_KEY")
    with pytest.raises(RotaIndisponivel, match="ORS_API_KEY"):
        calcular_rota([BASE, UTENTE])
    assert pedidos == []


@pytest.mark.parametrize("pontos", [[], [BASE], [BASE] * (rotas_ors.MAX_PONTOS + 1)])
def test_numero_de_pontos_invalido_nao_chama_o_ors(ors, pontos):
    pedidos, _ = ors
    with pytest.raises(RotaIndisponivel):
        calcular_rota(pontos)
    assert pedidos == []


@pytest.mark.parametrize("resposta, mensagem", [
    (_Resposta(429), "Limite de pedidos"),
    (_Resposta(500), "estado 500"),
    (httpx.ConnectTimeout("timeout"), "contactar o ORS"),
    (_Resposta(200, None), "formato inesperado"),          # corpo não é JSON
    (_Resposta(200, {"features": []}), "formato inesperado"),
])
def test_falhas_do_ors_levantam_rota_indisponivel(ors, resposta, mensagem):
    _, estado = ors
    estado["resposta"] = resposta
    with pytest.raises(RotaIndisponivel, match=mensagem):
        calcular_rota([BASE, UTENTE])


def test_numero_de_trocos_inconsistente(ors):
    with pytest.raises(RotaIndisponivel, match="troços"):
        calcular_rota([BASE, UTENTE, BASE, UTENTE])  # 3 troços esperados, GEOJSON tem 2


def test_distancia_zero_omitida_pelo_ors(ors):
    _, estado = ors
    estado["resposta"] = _Resposta(200, {"features": [{
        "properties": {"summary": {}, "segments": [{}]},
        "geometry": {"coordinates": [[-7.872, 38.016]]},
    }]})
    resultado = calcular_rota([BASE, BASE])
    assert resultado["distancia_km"] == 0
    assert resultado["trocos"] == [{"distancia_km": 0, "duracao_min": 0}]


# --- endpoint ----------------------------------------------------------------

@pytest.fixture
def cliente():
    app = FastAPI()
    app.include_router(rotas.router, prefix="/api/v1")
    app.dependency_overrides[get_current_user] = lambda: {
        "id": 3, "perfil": "COORDENADOR", "ativo": True, "vista_geral": True,
    }
    return TestClient(app)


def _corpo(*pontos):
    return {"pontos": [{"lat": lat, "lng": lng} for lat, lng in pontos]}


def test_endpoint_devolve_estimativa(ors, cliente):
    resposta = cliente.post("/api/v1/rotas/estimativa", json=_corpo(BASE, UTENTE, BASE))
    assert resposta.status_code == 200
    dados = resposta.json()
    assert dados["distancia_km"] == 52.34
    assert len(dados["trocos"]) == 2
    assert dados["geometria"][1] == [37.944, -7.597]


def test_endpoint_devolve_503_quando_ors_falha(ors, cliente):
    _, estado = ors
    estado["resposta"] = _Resposta(429)
    resposta = cliente.post("/api/v1/rotas/estimativa", json=_corpo(BASE, UTENTE))
    assert resposta.status_code == 503
    assert "Limite de pedidos" in resposta.json()["detail"]


@pytest.mark.parametrize("corpo", [
    _corpo(BASE),                      # menos de 2 pontos
    _corpo((91, 0), UTENTE),           # latitude fora do intervalo
    _corpo(BASE, (0, 181)),            # longitude fora do intervalo
    {"pontos": [{"lat": 38}] * 2},     # falta lng
])
def test_endpoint_valida_pedido_sem_chamar_ors(ors, cliente, corpo):
    pedidos, _ = ors
    resposta = cliente.post("/api/v1/rotas/estimativa", json=corpo)
    assert resposta.status_code == 422
    assert pedidos == []


def test_endpoint_exige_autenticacao():
    app = FastAPI()
    app.include_router(rotas.router, prefix="/api/v1")
    resposta = TestClient(app).post("/api/v1/rotas/estimativa", json=_corpo(BASE, UTENTE))
    assert resposta.status_code == 401
