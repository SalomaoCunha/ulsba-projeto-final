import { apiFetch } from './apiClient';

// Resposta do backend (POST /rotas/estimativa), calculada pelo OpenRouteService.
// O tempo (duracao_min) existe mas não é usado: o ORS é conservador nas
// estradas nacionais (~1,5x o tempo real), por isso só se mostra a distância.
interface EstimativaRotaDTO {
  distancia_km: number;
  duracao_min: number;
  trocos: { distancia_km: number; duracao_min: number }[];
  geometria: [number, number][];
}

export interface RotaPorEstrada {
  distanciaKm: number;
  // Percurso rodoviário, em [lat, lng], pronto para o <Polyline> do Leaflet.
  geometria: [number, number][];
}

// `pontos` em [lat, lng], pela ordem da volta (Base -> utentes -> Base).
// Lança erro (ex.: 503 com o ORS indisponível) para quem chama decidir o
// fallback para a estimativa em linha reta.
export async function getRotaPorEstrada(pontos: [number, number][]): Promise<RotaPorEstrada> {
  const dto = await apiFetch<EstimativaRotaDTO>('/rotas/estimativa', {
    method: 'POST',
    body: JSON.stringify({ pontos: pontos.map(([lat, lng]) => ({ lat, lng })) }),
  });
  return { distanciaKm: dto.distancia_km, geometria: dto.geometria };
}
