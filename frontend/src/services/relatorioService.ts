import { apiFetch } from './apiClient';
import type {
  AgrupamentoRelatorio,
  RelatorioDashboard,
  UtentesPorPrioridade,
  VisitasPorPeriodo,
} from '../types/relatorio';

interface RelatorioDashboardDTO {
  agrupamento: AgrupamentoRelatorio;
  equipa?: string;
  concelho?: string;
  resumo: {
    total_utentes: number;
    visitas_hoje: number;
    urgentes_pendentes: number;
  };
  visitas_por_periodo: Array<{
    periodo: string;
    total: number;
  }>;
  utentes_por_prioridade: Array<{
    nivel_urgencia_id: number | null;
    codigo: string | null;
    designacao: string;
    cor_hex: string;
    ordem: number | null;
    total: number;
  }>;
}

export async function getRelatorioDashboard(filtros: {
  dataInicio: string;
  dataFim: string;
  agrupamento: AgrupamentoRelatorio;
  equipa?: string;
  concelho?: string;
}): Promise<RelatorioDashboard> {
  const parametros = new URLSearchParams({
    data_inicio: filtros.dataInicio,
    data_fim: filtros.dataFim,
    agrupamento: filtros.agrupamento,
  });
  if (filtros.equipa) parametros.set('equipa', filtros.equipa);
  if (filtros.concelho) parametros.set('concelho', filtros.concelho);
  const dto = await apiFetch<RelatorioDashboardDTO>(`/relatorios/resumo?${parametros.toString()}`);

  const visitasPorPeriodo: VisitasPorPeriodo[] = dto.visitas_por_periodo.map((item) => ({
    periodo: item.periodo,
    total: item.total,
  }));
  const utentesPorPrioridade: UtentesPorPrioridade[] = dto.utentes_por_prioridade.map((item) => ({
    nivelUrgenciaId: item.nivel_urgencia_id,
    codigo: item.codigo,
    designacao: item.designacao,
    corHex: item.cor_hex,
    ordem: item.ordem,
    total: item.total,
  }));

  return {
    agrupamento: dto.agrupamento,
    resumo: {
      totalUtentes: dto.resumo.total_utentes,
      visitasHoje: dto.resumo.visitas_hoje,
      urgentesPendentes: dto.resumo.urgentes_pendentes,
    },
    visitasPorPeriodo,
    utentesPorPrioridade,
  };
}
