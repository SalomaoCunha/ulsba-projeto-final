import { expect, it } from 'vitest';
import { gerarCsvRelatorio } from './relatorioCsv';

it('gera CSV com BOM, cabeçalho, filtros aplicados e os valores do ecrã', () => {
  const csv = gerarCsvRelatorio({
    agrupamento: 'dia',
    resumo: { totalUtentes: 12, visitasHoje: 3, urgentesPendentes: 1 },
    visitasPorPeriodo: [{ periodo: '2026-12-01', total: 4 }],
    utentesPorPrioridade: [{ nivelUrgenciaId: 1, codigo: 'U0', designacao: 'Urgente "0"', corHex: '#000000', ordem: 1, total: 5 }],
  }, { dataInicio: '2026-12-01', dataFim: '2026-12-31', equipa: 'Equipa A', concelho: '' });

  expect(csv.startsWith('\uFEFF"Indicador";"Período / categoria";"Total"\r\n')).toBe(true);
  expect(csv.split('\r\n').slice(1)).toEqual([
    '"Filtro";"Período";"2026-12-01 a 2026-12-31"', '"Filtro";"Equipa";"Equipa A"', '"Filtro";"Concelho";"Todos"',
    '"Utentes";"Resumo";"12"', '"Visitas hoje";"Resumo";"3"', '"Urgentes pendentes";"Resumo";"1"',
    '"Visitas";"2026-12-01";"4"', '"Utentes por prioridade";"Urgente ""0""";"5"',
  ]);
});
