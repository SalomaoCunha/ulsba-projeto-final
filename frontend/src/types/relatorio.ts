export type AgrupamentoRelatorio = 'dia' | 'semana' | 'mes';

export interface ResumoRelatorio {
  totalUtentes: number;
  visitasHoje: number;
  urgentesPendentes: number;
}

export interface VisitasPorPeriodo {
  periodo: string;
  total: number;
}

export interface UtentesPorPrioridade {
  nivelUrgenciaId: number | null;
  codigo: string | null;
  designacao: string;
  corHex: string;
  ordem: number | null;
  total: number;
}

export interface RelatorioDashboard {
  agrupamento: AgrupamentoRelatorio;
  resumo: ResumoRelatorio;
  visitasPorPeriodo: VisitasPorPeriodo[];
  utentesPorPrioridade: UtentesPorPrioridade[];
}
