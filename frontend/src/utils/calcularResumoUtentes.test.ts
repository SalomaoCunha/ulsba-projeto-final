import { describe, expect, it } from 'vitest';
import { calcularResumoUtentes } from './calcularResumoUtentes';

describe('calcularResumoUtentes', () => {
  it('só conta utentes no mapa e separa os que ainda não têm prioridade', () => {
    expect(calcularResumoUtentes([
      { lat: 38, lng: -7, prioridade: 'Urgente 0 dias' },
      { lat: null, lng: null, prioridade: 'Urgente 2 dias' },
      { lat: 37, lng: -8, prioridade: 'Não urgente 1' },
      { lat: null, lng: null, prioridade: 'Não urgente 2' },
      { lat: 38, lng: -7, prioridade: '' },
    ])).toEqual({ totalNoMapa: 3, totalUrgentes: 1, totalNaoUrgentes: 1, totalSemPrioridade: 1 });
  });
});
