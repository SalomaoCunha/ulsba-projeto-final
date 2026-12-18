import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './apiClient';
import { criarVolta, getVoltaDetalhe, preverHorariosVolta } from './voltaService';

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
        { utente_id: 7, paragem_ordem: 1, inicio: '09:53:00', fim: '10:23:00' },
      ],
      regresso_previsto: '10:58:00',
      duracao_visita_min: 10,
      duracao_visita_max: 180,
    });

    const previsao = await preverHorariosVolta('2026-12-09', [7], '09:30');

    expect(mock).toHaveBeenCalledWith('/voltas/prever-horarios', {
      method: 'POST',
      body: JSON.stringify({ data: '2026-12-09', utente_ids: [7], hora_partida: '09:30' }),
    });
    expect(previsao.horariosVisitas[0]).toEqual({
      utenteId: 7,
      paragemOrdem: 1,
      inicio: '09:53',
      fim: '10:23',
    });
    expect(previsao.regressoPrevisto).toBe('10:58');
    expect([previsao.duracaoVisitaMin, previsao.duracaoVisitaMax]).toEqual([10, 180]);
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

  it('omits visit windows when there are no road travel times', async () => {
    mock.mockResolvedValueOnce({ id: 13 });

    await criarVolta({
      data: '2026-12-09',
      equipaId: 2,
      viaturaId: 3,
      utenteIds: [7],
      horaPartida: '09:30',
    });

    const corpo = JSON.parse(String(mock.mock.calls[0][1]?.body));
    expect(corpo).not.toHaveProperty('horarios_visitas');
    expect(corpo.hora_partida).toBe('09:30');
  });

  it('keeps a preview without a road route (ORS unavailable)', async () => {
    mock.mockResolvedValueOnce({
      distancia_km: null,
      geometria: null,
      tempos_viagem_min: null,
      horarios_visitas: [
        { utente_id: 7, paragem_ordem: 1, inicio: '09:30:00', fim: '10:00:00' },
      ],
      regresso_previsto: '10:00:00',
      duracao_visita_min: 10,
      duracao_visita_max: 180,
    });

    const previsao = await preverHorariosVolta('2026-12-09', [7], '09:30');

    expect(previsao.temposViagemMin).toBeNull();
    expect(previsao.geometria).toBeNull();
    expect(previsao.horariosVisitas).toHaveLength(1);
  });

  it('maps the stored road route of a volta (null when there is none)', async () => {
    const base = { id: 5, data: '2026-12-09', estado: 'RASCUNHO', paragens: [] };
    mock.mockResolvedValueOnce({ ...base, percurso: [[38.016, -7.872], [37.944, -7.597]] });
    mock.mockResolvedValueOnce({ ...base, percurso: null });

    expect((await getVoltaDetalhe(5)).percurso).toEqual([[38.016, -7.872], [37.944, -7.597]]);
    expect((await getVoltaDetalhe(5)).percurso).toBeNull();
  });
});
