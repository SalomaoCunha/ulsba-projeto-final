import type { Ocorrencia } from '../types/ocorrencia';
import { apiFetch } from './apiClient';

// Forma real da resposta da API (snake_case) para uma ocorrência (registo de evento/incidente
// associado a uma volta ou visita, ex.: atraso, imprevisto, observação).
interface OcorrenciaDTO {
  id: number;
  volta_id: number | null;
  visita_id: number | null;
  tipo_codigo: string;
  tipo_designacao: string;
  visibilidade: string;
  texto: string;
  minutos_atraso: number | null;
  criada_em: string;
  autor_nome: string;
  versoes_anteriores?: { id: number; texto: string; minutos_atraso: number | null; criada_em: string; autor_nome: string }[];
}

// Converte o DTO (snake_case, como vem da API) para o tipo Ocorrencia (camelCase) usado no frontend.
function mapearOcorrencia(dto: OcorrenciaDTO): Ocorrencia {
  return {
    id: dto.id,
    voltaId: dto.volta_id,
    visitaId: dto.visita_id,
    tipoCodigo: dto.tipo_codigo,
    tipoDesignacao: dto.tipo_designacao,
    visibilidade: dto.visibilidade,
    texto: dto.texto,
    minutosAtraso: dto.minutos_atraso,
    criadaEm: dto.criada_em,
    autorNome: dto.autor_nome,
    versoesAnteriores: (dto.versoes_anteriores ?? []).map((versao) => ({
      id: versao.id,
      texto: versao.texto,
      minutosAtraso: versao.minutos_atraso,
      criadaEm: versao.criada_em,
      autorNome: versao.autor_nome,
    })),
  };
}

// Lista ocorrências filtradas por volta e/ou visita. Pelo menos um dos filtros deve
// normalmente ser fornecido para não devolver todas as ocorrências do sistema.
// `incluirVisitas` junta às ocorrências gerais da volta as de todas as suas visitas.
export async function getOcorrencias(filtro: { voltaId?: number; visitaId?: number; incluirVisitas?: boolean }): Promise<Ocorrencia[]> {
  const parametros = new URLSearchParams();
  if (filtro.voltaId !== undefined) parametros.set('volta_id', String(filtro.voltaId));
  if (filtro.visitaId !== undefined) parametros.set('visita_id', String(filtro.visitaId));
  if (filtro.incluirVisitas) parametros.set('incluir_visitas', 'true');

  const dtos = await apiFetch<OcorrenciaDTO[]>(`/ocorrencias?${parametros.toString()}`);
  return dtos.map(mapearOcorrencia);
}

export interface TipoOcorrencia {
  id: number;
  codigo: string;
  designacao: string;
  visibilidade_padrao: 'OPERACIONAL' | 'CLINICA';
}

export function getTiposOcorrencia(): Promise<TipoOcorrencia[]> {
  return apiFetch<TipoOcorrencia[]>('/ocorrencias/tipos');
}

// Uma ocorrência pertence a uma visita OU à volta (ocorrência geral), nunca às duas.
export type AlvoOcorrencia = { visitaId: number } | { voltaId: number };

export function criarOcorrenciaVisita(visitaId: number, tipo: TipoOcorrencia, texto: string, minutosAtraso: number | null): Promise<{ id: number }> {
  return criarOcorrencia({ visitaId }, tipo, texto, minutosAtraso);
}

export function criarOcorrencia(alvo: AlvoOcorrencia, tipo: TipoOcorrencia, texto: string, minutosAtraso: number | null): Promise<{ id: number }> {
  const idAlvo = 'visitaId' in alvo ? { visita_id: alvo.visitaId } : { volta_id: alvo.voltaId };
  return apiFetch<{ id: number }>('/ocorrencias', {
    method: 'POST',
    body: JSON.stringify({
      ...idAlvo,
      tipo_ocorrencia_id: tipo.id,
      visibilidade: tipo.visibilidade_padrao,
      texto,
      minutos_atraso: minutosAtraso,
    }),
  });
}

// Corrige uma ocorrência: o servidor cria uma versão nova e guarda a anterior.
export function corrigirOcorrencia(id: number, texto: string, minutosAtraso: number | null): Promise<{ id: number }> {
  return apiFetch<{ id: number }>(`/ocorrencias/${id}/corrigir`, {
    method: 'POST',
    body: JSON.stringify({ texto, minutos_atraso: minutosAtraso }),
  });
}
