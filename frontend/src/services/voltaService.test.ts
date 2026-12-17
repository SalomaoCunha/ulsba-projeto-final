import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './apiClient';
import { criarVolta, preverHorariosVolta } from './voltaService';

vi.mock('./apiClient', () => ({ apiFetch: vi.fn() }));
const mock = vi.mocked(apiFetch);

describe('voltaService schedule payloads', () => {
  beforeEach(() => mock.mockReset());

  it('requests a road-based schedule preview for the selected departure time', async () => {
    mock.mockResolvedValueOnce({
      distancia_km: 42.5,
      geometria: [[38.016, -7.872], [37.944, -7.597]],
      tempos_viagem_min: [23, 35],
      horarios_visitas: [
        { utente_id: 7, paragem_ordem: 1, inicio: '2026-12-09T09:53:00+00:00', fim: '2026-12-09T10:23:00+00:00' },
      ],
      regresso_previsto: '2026-12-09T10:58:00+00:00',
    });

    const previsao = await preverHorariosVolta('2026-12-09', [7], '09:30');

    expect(mock).toHaveBeenCalledWith('/voltas/prever-horarios', {
      method: 'POST',
      body: JSON.stringify({ data: '2026-12-09', utente_ids: [7], hora_partida: '09:30' }),
    });
    expect(previsao.horariosVisitas[0]).toEqual({
      utenteId: 7,
      paragemOrdem: 1,
      inicio: '2026-12-09T09:53:00+00:00',
      fim: '2026-12-09T10:23:00+00:00',
    });
  });

  it('sends the edited departure and visit windows when creating the route', async () => {
    mock.mockResolvedValueOnce({ id: 12 });

    await criarVolta({
      data: '2026-12-09',
      equipaId: 2,
      viaturaId: 3,
      utenteIds: [7],
      horaPartida: '09:40',
      horariosVisitas: [{ utenteId: 7, inicio: '10:03', fim: '10:33' }],
    });

    expect(mock).toHaveBeenCalledWith('/voltas', {
      method: 'POST',
      body: JSON.stringify({
        data: '2026-12-09',
        equipa_id: 2,
        viatura_id: 3,
        utente_ids: [7],
        hora_partida: '09:40',
        horarios_visitas: [{ utente_id: 7, inicio: '10:03', fim: '10:33' }],
      }),
    });
  });
});
