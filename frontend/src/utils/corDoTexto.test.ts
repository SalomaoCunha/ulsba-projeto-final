import { describe, expect, it } from 'vitest';
import { corDoTexto } from './corDoTexto';

describe('corDoTexto', () => {
  it('escolhe a cor legível sobre cada nível de prioridade da BD', () => {
    expect(corDoTexto('#EEC11D')).toBe('#212529'); // amarelo
    expect(corDoTexto('#E8D968')).toBe('#212529');
    expect(corDoTexto('#EF8A1C')).toBe('#212529'); // laranja
    expect(corDoTexto('#E0392B')).toBe('#ffffff'); // vermelho
    expect(corDoTexto('#1b4332')).toBe('#ffffff'); // verde escuro
    expect(corDoTexto('#0b5ed7')).toBe('#ffffff');
  });

  it('usa branco se a cor não for hexadecimal', () => {
    expect(corDoTexto('var(--prioridade-1-bg)')).toBe('#ffffff');
  });
});
