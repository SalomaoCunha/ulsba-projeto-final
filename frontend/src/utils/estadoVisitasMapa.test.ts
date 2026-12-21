import { expect, it } from 'vitest';
import type { VisitaAgenda } from '../types/volta';
import { classificarVisitasMapa } from './estadoVisitasMapa';

const agora = new Date(2026, 11, 21, 12, 0);
const visita = (utenteId: number, dataVolta: string, dados: Partial<VisitaAgenda> = {}) =>
  ({ utenteId, dataVolta, visitaEstado: 'PLANEADA', voltaEstado: 'CONFIRMADA', fimPrevisto: null, ...dados }) as VisitaAgenda;

it('classifica cada utente pela visita aberta mais urgente', () => {
  expect(classificarVisitasMapa([
    visita(1, '2026-12-20'),
    visita(1, '2026-12-23'),
    visita(2, '2026-12-21', { fimPrevisto: new Date(2026, 11, 21, 11, 0).toISOString() }),
    visita(3, '2026-12-21', { fimPrevisto: new Date(2026, 11, 21, 13, 0).toISOString() }),
    visita(4, '2026-12-28'),
    visita(5, '2026-12-29'),
    visita(6, '2026-12-20', { visitaEstado: 'CONCLUIDA' }),
    visita(7, '2026-12-22', { voltaEstado: 'CANCELADA' }),
  ], agora)).toEqual({
    1: 'ATRASADAS', 2: 'ATRASADAS', 3: 'HOJE', 4: 'PROXIMOS', 5: 'FUTUROS', 6: 'SEM_VISITA', 7: 'SEM_VISITA',
  });
});
