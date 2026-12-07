import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './apiClient';
import { getRotaPorEstrada } from './rotaService';

vi.mock('./apiClient', () => ({ apiFetch: vi.fn() }));
const mock = vi.mocked(apiFetch);

describe('rotaService', () => {
  beforeEach(() => mock.mockReset());

  it('envia os pontos como {lat, lng} e devolve distância e geometria', async () => {
    mock.mockResolvedValueOnce({
      distancia_km: 58.72,
      duracao_min: 66,
      trocos: [],
      geometria: [[38.016, -7.872], [37.944, -7.597]],
    });

    const rota = await getRotaPorEstrada([[38.016, -7.872], [37.944, -7.597], [38.016, -7.872]]);

    expect(mock).toHaveBeenCalledWith('/rotas/estimativa', {
      method: 'POST',
      body: JSON.stringify({
        pontos: [
          { lat: 38.016, lng: -7.872 },
          { lat: 37.944, lng: -7.597 },
          { lat: 38.016, lng: -7.872 },
        ],
      }),
    });
    expect(rota).toEqual({ distanciaKm: 58.72, geometria: [[38.016, -7.872], [37.944, -7.597]] });
  });

  it('propaga o erro quando o ORS está indisponível', async () => {
    mock.mockRejectedValueOnce(new Error('Distância por estrada indisponível'));
    await expect(getRotaPorEstrada([[38, -7], [37, -7]])).rejects.toThrow('indisponível');
  });
});
