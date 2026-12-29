import { describe, expect, it } from 'vitest';
import { erroLimite, maisCedo, maisTarde, SEM_LIMITE } from './limitesHorariosReais';

describe('limitesHorariosReais', () => {
  it('maisTarde e maisCedo ignoram horas vazias', () => {
    expect(maisTarde('10:49', '', '09:59')).toBe('10:49');
    expect(maisCedo('', '10:23', '12:42')).toBe('10:23');
    expect(maisTarde('', '')).toBe('');
    expect(maisCedo()).toBe('');
  });

  it('erroLimite indica o mínimo e o máximo', () => {
    const limite = { min: '10:49', max: '15:45' };
    expect(erroLimite('10:35', limite)).toBe('Só a partir das 10:49.');
    expect(erroLimite('16:00', limite)).toBe('Só até às 15:45.');
    expect(erroLimite('10:49', limite)).toBeNull();
    expect(erroLimite('', limite)).toBeNull();
    expect(erroLimite('03:00', SEM_LIMITE)).toBeNull();
  });
});
