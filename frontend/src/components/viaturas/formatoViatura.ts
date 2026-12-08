import type {
  EstadoViatura,
  TipoBloqueioViatura,
  TipoMotorizacao,
  Viatura,
} from '../../types/viatura';

export const LABEL_MOTORIZACAO: Record<TipoMotorizacao, string> = {
  GASOLINA: 'Gasolina',
  GASOLEO: 'Gasóleo',
  HIBRIDO: 'Híbrido',
  ELETRICO: 'Elétrico',
  OUTRO: 'Outro',
};

export const LABEL_ESTADO: Record<EstadoViatura, string> = {
  OPERACIONAL: 'Ativa',
  EM_MANUTENCAO: 'Em revisão',
  INATIVA: 'Inativa',
};

export const LABEL_TIPO_BLOQUEIO: Record<TipoBloqueioViatura, string> = {
  MANUTENCAO: 'Manutenção',
  INDISPONIBILIDADE: 'Indisponibilidade pontual',
};

// Calcula a data da próxima revisão a partir da última revisão + periodicidade
// (em meses). Devolve "—" se algum dos dois dados não estiver preenchido.
export const calcularProximaRevisao = (viatura: Viatura) => {
  if (!viatura.data_ultima_revisao || !viatura.periodicidade_revisao_meses) {
    return '—';
  }
  const data = new Date(viatura.data_ultima_revisao);
  data.setMonth(data.getMonth() + viatura.periodicidade_revisao_meses);
  return data.toLocaleDateString('pt-PT');
};

// Formata uma data ISO (yyyy-MM-dd ou timestamp completo) para dd/mm/aaaa,
// sem passar por Date/timezone — evita que uma data "pura" (sem hora) mude
// de dia por causa da conversão para o timezone local do browser.
export const formatarDataPt = (dataIso: string) => {
  const [ano, mes, dia] = dataIso.slice(0, 10).split('-');
  if (!ano || !mes || !dia) return dataIso;
  return `${dia}/${mes}/${ano}`;
};

// Converte uma data (ou null/undefined) para o formato yyyy-MM-dd que os
// inputs type="date" esperam.
export const formatarDataParaInput = (dataStr?: string | null) => {
  if (!dataStr) return '';
  return dataStr.slice(0, 10);
};

// Combustível com a capacidade entre parênteses, ex.: "Gasóleo (54 L)".
export const textoCombustivel = (viatura: Viatura) =>
  `${LABEL_MOTORIZACAO[viatura.tipo_motorizacao] ?? viatura.tipo_motorizacao}${
    viatura.capacidade_deposito ? ` (${viatura.capacidade_deposito})` : ''
  }`;

// Unidade da autonomia: km, % ou nada.
export const unidadeAutonomia = (viatura: Viatura) =>
  viatura.unidade_autonomia === 'KM' ? 'km' : viatura.unidade_autonomia === 'PERCENTAGEM' ? '%' : '';
