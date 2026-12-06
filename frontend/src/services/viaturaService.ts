import type {
  BloqueioViatura,
  FiltrosBloqueiosViatura,
  NovoBloqueioViatura,
  Viatura,
} from '../types/viatura';
import { apiFetch } from './apiClient';

// Todas as funções deste serviço falam só com a API: um erro (backend em
// baixo, matrícula duplicada, etc.) é propagado para a página mostrar ao
// utilizador. Antes havia um fallback em localStorage que escondia esses
// erros — a viatura/bloqueio aparecia como gravado sem existir na BD.
//
// Única exceção: a capacidade do depósito. A tabela `viatura` tem as colunas
// capacidade_deposito/unidade_deposito, mas a API ainda não as expõe — até lá,
// este campo continua guardado só no browser (mapa {viaturaId: texto}).
const STORAGE_DEPOSITOS = 'ulsba_viaturas_depositos_v1';

// Lê do localStorage o mapa {viaturaId: capacidade do depósito}.
function lerDepositosLocais(): Record<number, string> {
  try {
    const raw = localStorage.getItem(STORAGE_DEPOSITOS);
    return raw ? (JSON.parse(raw) as Record<number, string>) : {};
  } catch {
    return {};
  }
}

// Guarda (ou remove, se vazio) a capacidade do depósito de uma viatura no localStorage.
function guardarDepositoLocal(viaturaId: number, deposito?: string | null) {
  const mapa = lerDepositosLocais();
  if (deposito && deposito.trim()) {
    mapa[viaturaId] = deposito.trim();
  } else {
    delete mapa[viaturaId];
  }
  localStorage.setItem(STORAGE_DEPOSITOS, JSON.stringify(mapa));
}

// Verifica se uma viatura tem algum bloqueio que cubra o dia indicado (formato ISO).
export function viaturaBloqueadaNoDia(
  bloqueios: BloqueioViatura[],
  viaturaId: number,
  diaIso: string,
): BloqueioViatura | undefined {
  return bloqueios.find(
    (b) => b.viatura_id === viaturaId && b.data_inicio <= diaIso && b.data_fim >= diaIso,
  );
}

// Lista as viaturas da API, completando a capacidade do depósito com o valor
// guardado localmente (ver nota no topo do ficheiro).
export async function getViaturas(): Promise<Viatura[]> {
  const dados = await apiFetch<Viatura[]>('/viaturas');
  const depositos = lerDepositosLocais();
  return dados.map((v) => ({
    ...v,
    capacidade_deposito: v.capacidade_deposito ?? depositos[v.id] ?? null,
  }));
}

// Cria uma viatura na API. A capacidade do depósito só é guardada localmente
// depois de a API confirmar a criação (precisa do id real).
export async function createViatura(novaViatura: Omit<Viatura, 'id'>): Promise<Viatura> {
  const criada = await apiFetch<Viatura>('/viaturas', {
    method: 'POST',
    body: JSON.stringify({
      matricula: novaViatura.matricula,
      designacao: novaViatura.designacao,
      tipo_motorizacao: novaViatura.tipo_motorizacao,
      lugares: novaViatura.lugares,
      autonomia: novaViatura.autonomia,
      unidade_autonomia: novaViatura.unidade_autonomia,
      estado: novaViatura.estado,
      data_ultima_revisao: novaViatura.data_ultima_revisao,
      periodicidade_revisao_meses: novaViatura.periodicidade_revisao_meses,
    }),
  });
  guardarDepositoLocal(criada.id, novaViatura.capacidade_deposito);
  return { ...criada, capacidade_deposito: novaViatura.capacidade_deposito ?? null };
}

// Atualiza uma viatura na API.
export async function updateViatura(viaturaAtualizada: Viatura): Promise<Viatura> {
  const atualizada = await apiFetch<Viatura>(`/viaturas/${viaturaAtualizada.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      matricula: viaturaAtualizada.matricula,
      designacao: viaturaAtualizada.designacao,
      tipo_motorizacao: viaturaAtualizada.tipo_motorizacao,
      lugares: viaturaAtualizada.lugares,
      autonomia: viaturaAtualizada.autonomia,
      unidade_autonomia: viaturaAtualizada.unidade_autonomia,
      estado: viaturaAtualizada.estado,
      data_ultima_revisao: viaturaAtualizada.data_ultima_revisao,
      periodicidade_revisao_meses: viaturaAtualizada.periodicidade_revisao_meses,
    }),
  });
  guardarDepositoLocal(atualizada.id, viaturaAtualizada.capacidade_deposito);
  return { ...atualizada, capacidade_deposito: viaturaAtualizada.capacidade_deposito ?? null };
}

// Lista bloqueios de viaturas, com filtros opcionais (feitos no backend).
export async function getBloqueiosViaturas(
  filtros?: FiltrosBloqueiosViatura,
): Promise<BloqueioViatura[]> {
  const parametros = new URLSearchParams();
  if (filtros?.viaturaId !== undefined) {
    parametros.set('viatura_id', String(filtros.viaturaId));
  }
  if (filtros?.dataInicio) {
    parametros.set('data_inicio', filtros.dataInicio);
  }
  if (filtros?.dataFim) {
    parametros.set('data_fim', filtros.dataFim);
  }
  const qs = parametros.toString();
  return apiFetch<BloqueioViatura[]>(`/viaturas/bloqueios${qs ? `?${qs}` : ''}`);
}

// Cria um bloqueio (ex.: manutenção) para uma viatura num intervalo de datas.
// Se data_fim não for indicada, assume-se igual a data_inicio (bloqueio de um só dia).
export async function criarBloqueioViatura(
  viaturaId: number,
  dados: NovoBloqueioViatura,
): Promise<BloqueioViatura> {
  const dataFim = dados.data_fim || dados.data_inicio;
  return apiFetch<BloqueioViatura>(`/viaturas/${viaturaId}/bloqueios`, {
    method: 'POST',
    body: JSON.stringify({
      data_inicio: dados.data_inicio,
      data_fim: dataFim,
      tipo: dados.tipo,
      motivo: dados.motivo || null,
    }),
  });
}

// Remove um bloqueio de viatura (a API responde 204, sem corpo).
export async function removerBloqueioViatura(bloqueioId: number): Promise<void> {
  await apiFetch<void>(`/viaturas/bloqueios/${bloqueioId}`, {
    method: 'DELETE',
  });
}

// Se tiver voltas associadas, o backend desativa-a (INATIVA) em vez de
// apagar fisicamente (devolve "desativada").
export async function deleteViatura(viaturaId: number): Promise<{ apagada: boolean; desativada: boolean }> {
  return apiFetch<{ apagada: boolean; desativada: boolean }>(`/viaturas/${viaturaId}`, {
    method: 'DELETE',
  });
}
