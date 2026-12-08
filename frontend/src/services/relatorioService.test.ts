import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './apiClient';
import { getRelatorioDashboard } from './relatorioService';

vi.mock('./apiClient', () => ({ apiFetch: vi.fn() }));
const mockApiFetch = vi.mocked(apiFetch);

describe('getRelatorioDashboard', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends date and grouping filters and maps aggregated data', async () => {
    mockApiFetch.mockResolvedValueOnce({
      agrupamento: 'semana',
      resumo: { total_utentes: 41, visitas_hoje: 6, urgentes_pendentes: 3 },
      visitas_por_periodo: [{ periodo: '2026-12-01', total: 9 }],
      utentes_por_prioridade: [{
        nivel_urgencia_id: 1,
        codigo: 'U0',
        designacao: 'Urgente 0 dias',
        cor_hex: '#e0392b',
        ordem: 1,
        total: 4,
      }],
    });

    await expect(getRelatorioDashboard({
      dataInicio: '2026-11-01',
      dataFim: '2026-12-07',
      agrupamento: 'semana',
    })).resolves.toEqual({
      agrupamento: 'semana',
      resumo: { totalUtentes: 41, visitasHoje: 6, urgentesPendentes: 3 },
      visitasPorPeriodo: [{ periodo: '2026-12-01', total: 9 }],
      utentesPorPrioridade: [{
        nivelUrgenciaId: 1,
        codigo: 'U0',
        designacao: 'Urgente 0 dias',
        corHex: '#e0392b',
        ordem: 1,
        total: 4,
      }],
    });
    expect(mockApiFetch).toHaveBeenCalledWith(
      '/relatorios/resumo?data_inicio=2026-11-01&data_fim=2026-12-07&agrupamento=semana',
    );
  });
});
