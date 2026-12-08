import type {
  BloqueioViatura,
  FiltrosBloqueiosViatura,
  NovoBloqueioViatura,
  Viatura,
} from '../types/viatura';
import { apiFetch } from './apiClient';

interface ViaturaApi extends Omit<Viatura, 'capacidade_deposito'> {
  capacidade_deposito: number | null;
  unidade_deposito: 'LITROS' | 'KWH' | null;
}

function mapearViatura(dados: ViaturaApi): Viatura {
  return {
    ...dados,
    capacidade_deposito: dados.capacidade_deposito == null
      ? null
      : `${dados.capacidade_deposito} ${dados.unidade_deposito === 'KWH' ? 'kWh' : 'L'}`,
  };
}

function mapearPayload(viatura: Omit<Viatura, 'id'> | Viatura) {
  const deposito = viatura.capacidade_deposito?.trim();
  let capacidade_deposito: number | null = null;
  let unidade_deposito: 'LITROS' | 'KWH' | null = null;
  if (deposito) {
    const capacidade = deposito.match(/^([0-9]+(?:[.,][0-9]+)?)\s*(L|litros|kwh)?$/i);
    if (!capacidade) throw new Error('Indica a capacidade como, por exemplo, 54 L ou 50 kWh.');
    capacidade_deposito = Number(capacidade[1].replace(',', '.'));
    if (capacidade_deposito <= 0) throw new Error('A capacidade do depósito/bateria tem de ser positiva.');
    unidade_deposito = capacidade[2]?.toLowerCase() === 'kwh' ? 'KWH' : 'LITROS';
  }
  return {
    matricula: viatura.matricula,
    designacao: viatura.designacao,
    tipo_motorizacao: viatura.tipo_motorizacao,
    lugares: viatura.lugares,
    capacidade_deposito,
    unidade_deposito,
    autonomia: viatura.autonomia,
    unidade_autonomia: viatura.unidade_autonomia,
    estado: viatura.estado,
    data_ultima_revisao: viatura.data_ultima_revisao,
    periodicidade_revisao_meses: viatura.periodicidade_revisao_meses,
  };
}

export function viaturaBloqueadaNoDia(
  bloqueios: BloqueioViatura[],
  viaturaId: number,
  diaIso: string,
): BloqueioViatura | undefined {
  return bloqueios.find(
    (bloqueio) => bloqueio.viatura_id === viaturaId && bloqueio.data_inicio <= diaIso && bloqueio.data_fim >= diaIso,
  );
}

export async function getViaturas(): Promise<Viatura[]> {
  const dados = await apiFetch<ViaturaApi[]>('/viaturas');
  return dados.map(mapearViatura);
}

export async function createViatura(novaViatura: Omit<Viatura, 'id'>): Promise<Viatura> {
  const criada = await apiFetch<ViaturaApi>('/viaturas', {
    method: 'POST',
    body: JSON.stringify(mapearPayload(novaViatura)),
  });
  return mapearViatura(criada);
}

export async function updateViatura(viaturaAtualizada: Viatura): Promise<Viatura> {
  const atualizada = await apiFetch<ViaturaApi>(`/viaturas/${viaturaAtualizada.id}`, {
    method: 'PUT',
    body: JSON.stringify(mapearPayload(viaturaAtualizada)),
  });
  return mapearViatura(atualizada);
}

export async function getBloqueiosViaturas(
  filtros?: FiltrosBloqueiosViatura,
): Promise<BloqueioViatura[]> {
  const parametros = new URLSearchParams();
  if (filtros?.viaturaId !== undefined) parametros.set('viatura_id', String(filtros.viaturaId));
  if (filtros?.dataInicio) parametros.set('data_inicio', filtros.dataInicio);
  if (filtros?.dataFim) parametros.set('data_fim', filtros.dataFim);
  const query = parametros.toString();
  return apiFetch<BloqueioViatura[]>(`/viaturas/bloqueios${query ? `?${query}` : ''}`);
}

export async function criarBloqueioViatura(
  viaturaId: number,
  dados: NovoBloqueioViatura,
): Promise<BloqueioViatura> {
  return apiFetch<BloqueioViatura>(`/viaturas/${viaturaId}/bloqueios`, {
    method: 'POST',
    body: JSON.stringify({
      data_inicio: dados.data_inicio,
      data_fim: dados.data_fim || dados.data_inicio,
      tipo: dados.tipo,
      motivo: dados.motivo?.trim() || null,
    }),
  });
}

export async function removerBloqueioViatura(bloqueioId: number): Promise<void> {
  await apiFetch<void>(`/viaturas/bloqueios/${bloqueioId}`, { method: 'DELETE' });
}

export async function deleteViatura(viaturaId: number): Promise<{ apagada: boolean; desativada: boolean }> {
  return apiFetch<{ apagada: boolean; desativada: boolean }>(`/viaturas/${viaturaId}`, {
    method: 'DELETE',
  });
}
