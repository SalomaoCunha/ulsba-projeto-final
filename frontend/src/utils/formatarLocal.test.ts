import { describe, expect, it } from 'vitest';
import { formatarLocal } from './formatarLocal';

describe('formatarLocal', () => {
  it('junta a localidade à morada ou ao nome do local', () => {
    expect(formatarLocal({ localNome: null, localMorada: 'Rua A, 1', localLocalidade: 'Serpa' })).toBe('Rua A, 1, Serpa');
    expect(formatarLocal({ localNome: 'Lar B', localMorada: 'Rua A, 1', localLocalidade: 'Moura' })).toBe('Lar B, Moura');
  });

  it('não repete a localidade nem inventa texto em falta', () => {
    expect(formatarLocal({ localNome: 'Lar de Serpa', localMorada: null, localLocalidade: 'Serpa' })).toBe('Lar de Serpa');
    expect(formatarLocal({ localNome: null, localMorada: 'Rua A, 1' })).toBe('Rua A, 1');
    expect(formatarLocal({ localNome: null, localMorada: null, localLocalidade: null })).toBe('Sem morada');
  });
});
