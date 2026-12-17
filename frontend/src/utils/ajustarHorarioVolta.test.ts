import { describe, expect, it } from 'vitest';
import {
  ajustarHorarioVolta,
  calcularRegressoPrevisto,
  type HorarioEditavel,
} from './ajustarHorarioVolta';

const horarios: HorarioEditavel[] = [
  { utenteId: 1, paragemOrdem: 1, inicio: '09:23', fim: '09:53' },
  { utenteId: 2, paragemOrdem: 2, inicio: '10:21', fim: '10:51' },
];

describe('ajustarHorarioVolta', () => {
  it('calcula o regresso com o último troço até à Base', () => {
    expect(calcularRegressoPrevisto(horarios, [23, 28, 35])).toBe('11:26');
  });

  it('propaga a alteração mantendo duração e deslocação entre paragens', () => {
    expect(ajustarHorarioVolta(horarios, 0, 'fim', '10:03', '09:00', [23, 28, 35])).toEqual([
      { ...horarios[0], fim: '10:03' },
      { ...horarios[1], inicio: '10:31', fim: '11:01' },
    ]);
  });

  it('ao alterar o início mantém a duração da visita e desloca as seguintes', () => {
    expect(ajustarHorarioVolta(horarios, 0, 'inicio', '09:30', '09:00', [23, 28, 35])).toEqual([
      { ...horarios[0], inicio: '09:30', fim: '10:00' },
      { ...horarios[1], inicio: '10:28', fim: '10:58' },
    ]);
  });

  it('recusa início anterior ao tempo mínimo de chegada à paragem', () => {
    expect(ajustarHorarioVolta(horarios, 1, 'inicio', '10:20', '09:00', [23, 28, 35])).toBeNull();
  });
});
