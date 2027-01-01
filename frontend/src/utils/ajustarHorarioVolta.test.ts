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
      { ...horarios[1], inicio: '10:31', fim: '11:01', inicioPretendido: '10:21' },
    ]);
  });

  it('ao alterar o início mantém a duração da visita e desloca as seguintes', () => {
    expect(ajustarHorarioVolta(horarios, 0, 'inicio', '09:30', '09:00', [23, 28, 35])).toEqual([
      { ...horarios[0], inicio: '09:30', fim: '10:00' },
      { ...horarios[1], inicio: '10:28', fim: '10:58', inicioPretendido: '10:21' },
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
      { ...tres[1], inicio: '10:15', fim: '10:45', inicioPretendido: '10:00' }, // mesmo local: sem deslocação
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

  describe('desfazer uma alteração', () => {
    const plano: HorarioEditavel[] = [
      { utenteId: 1, paragemOrdem: 1, inicio: '11:46', fim: '12:16' },
      { utenteId: 2, paragemOrdem: 2, inicio: '12:33', fim: '13:03' },
      { utenteId: 3, paragemOrdem: 3, inicio: '13:54', fim: '14:24' },
    ];
    const viagens = [16, 17, 51, 44];
    const mudar = (horarios: HorarioEditavel[], indice: number, campo: 'inicio' | 'fim', valor: string) =>
      ajustarHorarioVolta(horarios, indice, campo, valor, '11:30', viagens)!;
    const inicios = (horarios: HorarioEditavel[]) => horarios.map((h) => h.inicio);

    it('as visitas empurradas voltam à hora que tinham', () => {
      const empurradas = mudar(plano, 0, 'inicio', '11:56');
      expect(inicios(empurradas)).toEqual(['11:56', '12:43', '14:04']);
      const repostas = mudar(empurradas, 0, 'inicio', '11:46');
      expect(repostas).toEqual(plano);
      expect(calcularRegressoPrevisto(repostas, viagens)).toBe('15:08');
    });

    it('uma hora escrita à mão é a que fica', () => {
      const comEscrita = mudar(plano, 2, 'inicio', '14:00');
      const empurradas = mudar(comEscrita, 0, 'inicio', '12:16');
      expect(inicios(empurradas)).toEqual(['12:16', '13:03', '14:24']);
      expect(inicios(mudar(empurradas, 0, 'inicio', '11:46'))).toEqual(['11:46', '12:33', '14:00']);
    });

    it('uma visita empurrada e depois alterada já não volta à sugestão', () => {
      const empurradas = mudar(plano, 0, 'inicio', '11:56');
      const alterada = mudar(empurradas, 1, 'fim', '13:20'); // 12:43–13:20
      const repostas = mudar(alterada, 0, 'inicio', '11:46');
      expect(repostas[1]).toMatchObject({ inicio: '12:43', fim: '13:20' });
      expect(repostas[2].inicio).toBe('14:11');
    });
  });
});
