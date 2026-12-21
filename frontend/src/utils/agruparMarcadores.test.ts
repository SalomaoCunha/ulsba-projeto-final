import { expect, it } from 'vitest';
import { agruparMarcadores } from './agruparMarcadores';

it('junta os pontos próximos no ecrã e não perde nenhum', () => {
  const pontos = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 10 }, { x: 100, y: 0 }];
  expect(agruparMarcadores(pontos, (p) => p, 40)).toEqual([[pontos[0], pontos[2]], [pontos[1], pontos[3]]]);
  expect(agruparMarcadores(pontos, (p) => p, 2)).toHaveLength(3);
});
