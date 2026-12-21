import type { RelatorioDashboard } from '../types/relatorio';

interface FiltrosCsv {
  dataInicio: string;
  dataFim: string;
  equipa: string;
  concelho: string;
}

const escapar = (valor: string | number) => `"${String(valor).replaceAll('"', '""')}"`;

// CSV do relatório (RF34): só totais agregados, sem dados pessoais. O BOM e o
// separador ";" fazem o Excel em português abrir o ficheiro corretamente.
export function gerarCsvRelatorio(relatorio: RelatorioDashboard, filtros: FiltrosCsv): string {
  const linhas: Array<Array<string | number>> = [
    ['Indicador', 'Período / categoria', 'Total'],
    ['Filtro', 'Período', `${filtros.dataInicio} a ${filtros.dataFim}`],
    ['Filtro', 'Equipa', filtros.equipa || 'Todas'],
    ['Filtro', 'Concelho', filtros.concelho || 'Todos'],
    ['Utentes', 'Resumo', relatorio.resumo.totalUtentes],
    ['Visitas hoje', 'Resumo', relatorio.resumo.visitasHoje],
    ['Urgentes pendentes', 'Resumo', relatorio.resumo.urgentesPendentes],
    ...relatorio.visitasPorPeriodo.map((item) => ['Visitas', item.periodo, item.total]),
    ...relatorio.utentesPorPrioridade.map((item) => ['Utentes por prioridade', item.designacao, item.total]),
  ];
  return `\uFEFF${linhas.map((linha) => linha.map(escapar).join(';')).join('\r\n')}`;
}
