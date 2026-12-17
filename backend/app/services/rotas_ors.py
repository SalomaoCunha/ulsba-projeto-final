"""Distância e tempo de viagem por estrada, via OpenRouteService (ORS).

Usa a Directions API com as paragens pela ordem da volta (Base -> utentes ->
Base): uma só chamada devolve o total, cada troço e o desenho do percurso.
A chave fica só no backend (variável ORS_API_KEY), nunca no frontend.

Atenção à ordem das coordenadas: o ORS usa [lng, lat]; o resto do projeto
(Leaflet, BD via ST_Y/ST_X) usa (lat, lng). A conversão é feita só aqui.
"""
import os
from typing import Literal

import httpx

# api.openrouteservice.org foi desligado a 2026-11-24 (responde 410) e
# substituído por api.heigit.org/openrouteservice; a chave continua a mesma.
ORS_URL = "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson"
TIMEOUT_SEGUNDOS = 10
# Limite de pontos por pedido no plano gratuito da Directions API.
MAX_PONTOS = 50


class RotaIndisponivel(Exception):
    """ORS em baixo, sem chave, limite de pedidos excedido ou resposta inesperada.

    Quem chama decide o fallback (ex.: manter a linha reta com aviso), em vez
    de bloquear a criação da volta.
    """


def calcular_rota(
    pontos: list[tuple[float, float]],
    preferencia: Literal["recommended", "fastest", "shortest"] = "recommended",
) -> dict:
    """Calcula o percurso por estrada entre pontos (lat, lng), pela ordem dada.

    `preferencia` controla se o ORS escolhe o percurso recomendado, mais rápido
    ou mais curto. O mapa da volta pede explicitamente `shortest`.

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

    # radiuses -1: encaixa cada ponto na estrada mais próxima, sem o limite de
    # 350 m por omissão (montes alentejanos ficam muitas vezes mais longe).
    corpo = {
        "coordinates": [[lng, lat] for lat, lng in pontos],
        "radiuses": [-1] * len(pontos),
        "preference": preferencia,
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
