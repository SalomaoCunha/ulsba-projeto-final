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

  it('não mexe em visitas seguintes que ainda têm folga', () => {
    // A 2.ª visita foi marcada para as 11:00 de propósito: alargar a 1.ª até
    // às 10:03 ainda deixa chegar às 10:31, por isso as 11:00 mantêm-se.
    const comFolga: HorarioEditavel[] = [
      horarios[0],
      { ...horarios[1], inicio: '11:00', fim: '11:30' },
    ];
    expect(ajustarHorarioVolta(comFolga, 0, 'fim', '10:03', '09:00', [23, 28, 35])).toEqual([
      { ...horarios[0], fim: '10:03' },
      { ...horarios[1], inicio: '11:00', fim: '11:30' },
    ]);
  });

  it('empurra só até onde há conflito e pára na primeira visita com folga', () => {
    const tres: HorarioEditavel[] = [
      { utenteId: 1, paragemOrdem: 1, inicio: '09:30', fim: '10:00' },
      { utenteId: 2, paragemOrdem: 1, inicio: '10:00', fim: '10:30' }, // mesmo local
      { utenteId: 3, paragemOrdem: 2, inicio: '12:00', fim: '12:30' }, // folga grande
    ];
    expect(ajustarHorarioVolta(tres, 0, 'fim', '10:15', '09:00', [30, 20, 40])).toEqual([
      { ...tres[0], fim: '10:15' },
      { ...tres[1], inicio: '10:15', fim: '10:45' }, // mesmo local: sem deslocação
      tres[2],
    ]);
  });

  it('recusa uma duração fora dos limites recebidos do backend', () => {
    const limites = { min: 10, max: 180 };
    // 09:23 -> 09:28 = 5 min; 09:23 -> 12:24 = 181 min
    expect(ajustarHorarioVolta(horarios, 0, 'fim', '09:28', '09:00', [23, 28, 35], limites)).toBeNull();
    expect(ajustarHorarioVolta(horarios, 0, 'fim', '12:24', '09:00', [23, 28, 35], limites)).toBeNull();
    expect(ajustarHorarioVolta(horarios, 0, 'fim', '09:33', '09:00', [23, 28, 35], limites)).not.toBeNull();
  });

  it('encurtar uma visita não puxa as seguintes para trás', () => {
    expect(ajustarHorarioVolta(horarios, 0, 'fim', '09:43', '09:00', [23, 28, 35])).toEqual([
      { ...horarios[0], fim: '09:43' },
      horarios[1],
    ]);
  });
});
