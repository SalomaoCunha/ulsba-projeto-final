# Router de rotas: estimativa de distância/tempo por estrada para a
# pré-visualização do modal "Agendar visita" (feedback da Prof. Teresa,
# 02/12/2026: distância real por estrada em vez de linha reta).
#
# O frontend nunca fala diretamente com o ORS (a chave ficaria exposta no
# browser): envia os pontos para aqui e o backend faz o pedido.
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.auth import get_current_user
from app.services.rotas_ors import MAX_PONTOS, RotaIndisponivel, calcular_rota

router = APIRouter(prefix="/rotas", tags=["rotas"])


class PontoRota(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class EstimativaRotaPedido(BaseModel):
    # Pela ordem da volta: Base -> utentes -> Base.
    pontos: list[PontoRota] = Field(min_length=2, max_length=MAX_PONTOS)


class TrocoRota(BaseModel):
    distancia_km: float
    duracao_min: float


class EstimativaRotaResposta(BaseModel):
    distancia_km: float
    duracao_min: float
    trocos: list[TrocoRota]
    geometria: list[list[float]]  # [[lat, lng], ...], pronto para o Leaflet


# POST /rotas/estimativa — exige sessão iniciada, porque cada pedido gasta a
# quota diária do ORS. Se o ORS falhar devolve 503 e o frontend mantém a
# estimativa em linha reta, com aviso.
@router.post("/estimativa", response_model=EstimativaRotaResposta)
def estimar_rota(dados: EstimativaRotaPedido, utilizador: dict = Depends(get_current_user)):
    try:
        return calcular_rota(
            [(p.lat, p.lng) for p in dados.pontos],
            preferencia="shortest",
        )
    except RotaIndisponivel as erro:
        raise HTTPException(status_code=503, detail=f"Distância por estrada indisponível: {erro}") from erro
