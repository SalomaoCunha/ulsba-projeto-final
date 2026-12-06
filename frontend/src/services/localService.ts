import type { Concelho, Local, LocalDetalhe, NovoLocalPayload, TipoLocalCodigo } from '../types/local';
import { apiFetch } from './apiClient';

// Lista todos os locais (domicílios, instituições, etc.) já registados.
export async function getLocais(): Promise<Local[]> {
  return apiFetch<Local[]>('/locais');
}

// Lista os concelhos disponíveis, usados para preencher o campo "concelho" ao criar um local.
export async function getConcelhos(): Promise<Concelho[]> {
  return apiFetch<Concelho[]>('/locais/concelhos');
}

interface LocalDetalheDTO {
  id: number;
  tipo: TipoLocalCodigo;
  nome: string | null;
  morada: string;
  codigo_postal: string | null;
  localidade: string;
  concelho_id: number;
  concelho: string;
  contacto_telefonico: string | null;
  lat: number | null;
  lng: number | null;
  total_utentes: number;
}

function mapearLocalDetalhe(dto: LocalDetalheDTO): LocalDetalhe {
  return {
    id: dto.id,
    tipo: dto.tipo,
    nome: dto.nome,
    morada: dto.morada,
    codigoPostal: dto.codigo_postal,
    localidade: dto.localidade,
    concelhoId: dto.concelho_id,
    concelho: dto.concelho,
    contactoTelefonico: dto.contacto_telefonico,
    lat: dto.lat,
    lng: dto.lng,
    totalUtentes: dto.total_utentes,
  };
}

// Ficha completa de um local (para o formulário de correção da morada).
export async function getLocal(localId: number): Promise<LocalDetalhe> {
  return mapearLocalDetalhe(await apiFetch<LocalDetalheDTO>(`/locais/${localId}`));
}

// Corrige os dados de um local existente (RF06) — afeta todos os utentes que
// o partilham. lat/lng só se enviam se o pino também foi corrigido.
export async function updateLocal(
  localId: number,
  dados: Omit<NovoLocalPayload, 'lat' | 'lng'> & { lat?: number | null; lng?: number | null },
): Promise<LocalDetalhe> {
  const dto = await apiFetch<LocalDetalheDTO>(`/locais/${localId}`, {
    method: 'PUT',
    body: JSON.stringify({
      tipo: dados.tipo,
      nome: dados.nome || null,
      morada: dados.morada,
      codigo_postal: dados.codigoPostal || null,
      localidade: dados.localidade,
      concelho_id: dados.concelhoId,
      contacto_telefonico: dados.contactoTelefonico || null,
      lat: dados.lat ?? null,
      lng: dados.lng ?? null,
    }),
  });
  return mapearLocalDetalhe(dto);
}

// Cria um novo local. Converte o payload (camelCase, usado no frontend) para o
// formato snake_case que a API espera, tratando campos opcionais em branco como null.
export async function createLocal(dados: NovoLocalPayload): Promise<{ id: number }> {
  return apiFetch<{ id: number }>('/locais', {
    method: 'POST',
    body: JSON.stringify({
      tipo: dados.tipo,
      nome: dados.nome || null,
      morada: dados.morada,
      codigo_postal: dados.codigoPostal || null,
      localidade: dados.localidade,
      concelho_id: dados.concelhoId,
      contacto_telefonico: dados.contactoTelefonico || null,
      lat: dados.lat,
      lng: dados.lng,
    }),
  });
}
