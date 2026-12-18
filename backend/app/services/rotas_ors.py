"""Distância e tempo de viagem por estrada, via OpenRouteService (ORS).

Usa a Directions API com as paragens pela ordem da volta (Base -> utentes ->
Base): uma só chamada devolve o total, cada troço e o desenho do percurso.
A chave fica só no backend (variável ORS_API_KEY), nunca no frontend.

Atenção à ordem das coordenadas: o ORS usa [lng, lat]; o resto do projeto
(Leaflet, BD via ST_Y/ST_X) usa (lat, lng). A conversão é feita só aqui.
"""
import copy
import logging
import os
import threading
import time

import httpx

logger = logging.getLogger(__name__)

# api.openrouteservice.org foi desligado a 2026-11-24 (responde 410) e
# substituído por api.heigit.org/openrouteservice; a chave continua a mesma.
ORS_URL = "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson"
TIMEOUT_SEGUNDOS = 10
# Limite de pontos por pedido no plano gratuito da Directions API.
MAX_PONTOS = 50

# Cache em memória das rotas calculadas, por sequência de pontos. Serve para o
# criar de uma volta reutilizar a rota que o prever-horarios acabou de pedir
# (valida os horários editados com os mesmos tempos) e para poupar a quota do
# ORS quando a mesma seleção é pedida várias vezes.
# - Só guarda sucessos: uma falha momentânea não fica "presa" na cache.
# - É por processo (cada worker do uvicorn tem a sua) e perde-se ao reiniciar.
# - Guarda e devolve cópias: quem chama pode alterar o resultado à vontade.
CACHE_VALIDADE_SEGUNDOS = 30 * 60
CACHE_MAX_ENTRADAS = 256
_cache: dict[tuple, tuple[float, dict]] = {}
_cache_lock = threading.Lock()


def limpar_cache() -> None:
    """Esvazia a cache de rotas (usado nos testes)."""
    with _cache_lock:
        _cache.clear()


def _obter_da_cache(chave: tuple) -> dict | None:
    with _cache_lock:
        entrada = _cache.get(chave)
        if entrada is None:
            return None
        guardada_em, resultado = entrada
        if time.monotonic() - guardada_em > CACHE_VALIDADE_SEGUNDOS:
            del _cache[chave]
            return None
        return copy.deepcopy(resultado)


def _guardar_na_cache(chave: tuple, resultado: dict) -> None:
    with _cache_lock:
        _cache.pop(chave, None)
        while len(_cache) >= CACHE_MAX_ENTRADAS:
            # Os dicionários mantêm a ordem de inserção: o primeiro é o mais antigo.
            del _cache[next(iter(_cache))]
        _cache[chave] = (time.monotonic(), copy.deepcopy(resultado))


class RotaIndisponivel(Exception):
    """ORS em baixo, sem chave, limite de pedidos excedido ou resposta inesperada.

    Quem chama decide o fallback (ex.: manter a linha reta com aviso), em vez
    de bloquear a criação da volta.
    """


def calcular_rota(pontos: list[tuple[float, float]]) -> dict:
    """Calcula o percurso por estrada entre pontos (lat, lng), pela ordem dada.

    Devolve:
        {
            "distancia_km": float,           # total, 2 casas decimais
            "duracao_min": float,            # total, 1 casa decimal
            "trocos": [                      # um por par de pontos consecutivos
                {"distancia_km": float, "duracao_min": float}, ...
            ],
            "geometria": [[lat, lng], ...],  # já no formato do Leaflet
        }
    """
    chave = os.getenv("ORS_API_KEY")
    if not chave:
        raise RotaIndisponivel("ORS_API_KEY não está configurada.")
    if len(pontos) < 2:
        raise RotaIndisponivel("São precisos pelo menos 2 pontos para calcular uma rota.")
    if len(pontos) > MAX_PONTOS:
        raise RotaIndisponivel(f"O ORS aceita no máximo {MAX_PONTOS} pontos por pedido.")

    chave_cache = tuple((float(lat), float(lng)) for lat, lng in pontos)
    em_cache = _obter_da_cache(chave_cache)
    if em_cache is not None:
        logger.debug("Rota ORS servida da cache (%d pontos).", len(pontos))
        return em_cache

    resultado = _pedir_rota(pontos, chave)
    _guardar_na_cache(chave_cache, resultado)
    return resultado


def _pedir_rota(pontos: list[tuple[float, float]], chave: str) -> dict:
    """Faz o pedido ao ORS e converte a resposta (ver calcular_rota)."""
    # radiuses -1: encaixa cada ponto na estrada mais próxima, sem o limite de
    # 350 m por omissão (montes alentejanos ficam muitas vezes mais longe).
    corpo = {
        "coordinates": [[lng, lat] for lat, lng in pontos],
        "radiuses": [-1] * len(pontos),
    }

    try:
        resposta = httpx.post(
            ORS_URL,
            json=corpo,
            headers={"Authorization": chave},
            timeout=TIMEOUT_SEGUNDOS,
        )
    except httpx.HTTPError as erro:
        raise RotaIndisponivel(f"Não foi possível contactar o ORS: {erro}") from erro

    if resposta.status_code == 429:
        raise RotaIndisponivel("Limite de pedidos ao ORS excedido (por minuto ou diário).")
    if resposta.status_code != 200:
        raise RotaIndisponivel(f"O ORS respondeu com o estado {resposta.status_code}.")

    try:
        feature = resposta.json()["features"][0]
        propriedades = feature["properties"]
        resumo = propriedades["summary"]
        segmentos = propriedades["segments"]
        coordenadas = feature["geometry"]["coordinates"]
    except (ValueError, KeyError, IndexError, TypeError) as erro:
        raise RotaIndisponivel("Resposta do ORS num formato inesperado.") from erro

    # Pontos repetidos seguidos podem gerar menos segmentos; nesse caso os
    # troços deixam de corresponder às paragens e não se pode confiar neles.
    if len(segmentos) != len(pontos) - 1:
        raise RotaIndisponivel("O ORS devolveu um número de troços diferente do esperado.")

    return {
        # O ORS omite distance/duration quando são 0 (ex.: pontos iguais).
        "distancia_km": round(resumo.get("distance", 0) / 1000, 2),
        "duracao_min": round(resumo.get("duration", 0) / 60, 1),
        "trocos": [
            {
                "distancia_km": round(s.get("distance", 0) / 1000, 2),
                "duracao_min": round(s.get("duration", 0) / 60, 1),
            }
            for s in segmentos
        ],
        "geometria": [[lat, lng] for lng, lat in coordenadas],
    }
