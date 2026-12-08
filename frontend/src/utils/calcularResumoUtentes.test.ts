import { describe, expect, it } from 'vitest';
import { calcularResumoUtentes } from './calcularResumoUtentes';

describe('calcularResumoUtentes', () => {
  it('counts active users, mapped users, and urgency groups from API data', () => {
    expect(calcularResumoUtentes([
      { estado: 'Ativo', lat: 38, lng: -7, prioridade: 'Urgente 0 dias' },
      { estado: 'Ativo', lat: null, lng: null, prioridade: 'Urgente 2 dias' },
      { estado: 'Ativo', lat: 37, lng: -8, prioridade: 'Não urgente 1' },
      { estado: 'Ativo', lat: null, lng: null, prioridade: 'Não urgente 2' },
      { estado: 'Inativo', lat: 38, lng: -7, prioridade: 'Urgente 1 dia' },
    ])).toEqual({
      totalAtivos: 4,
      totalNoMapa: 2,
      totalUrgentes: 2,
      totalNaoUrgentes: 2,
    });
  });
});
