import type {
  DadosEquipa,
  DadosProfissional,
  Equipa,
  FuncaoProfissional,
  ProfissionalEquipa,
} from '../types/equipa';
import { apiFetch } from './apiClient';

// Lista todas as equipas (ativas e, dependendo do backend, também as desativadas).
export async function getEquipas(): Promise<Equipa[]> {
  return apiFetch<Equipa[]>('/equipas');
}

// O backend devolve contacto_telefonico em snake_case; a app usa camelCase
// (tal como o resto de ProfissionalEquipa/DadosProfissional).
interface ProfissionalEquipaBruto {
  id: number;
  nome: string;
  funcao: string;
  ativo: boolean;
  contacto_telefonico: string | null;
}

function mapearProfissional(bruto: ProfissionalEquipaBruto): ProfissionalEquipa {
  return {
    id: bruto.id,
    nome: bruto.nome,
    funcao: bruto.funcao,
    ativo: bruto.ativo,
    contactoTelefonico: bruto.contacto_telefonico,
  };
}

// Lista os profissionais disponíveis para integrar equipas (para seleção em formulários).
export async function getProfissionaisEquipa(): Promise<ProfissionalEquipa[]> {
  const brutos = await apiFetch<ProfissionalEquipaBruto[]>('/equipas/profissionais');
  return brutos.map(mapearProfissional);
}

// Lista as funções clínicas de referência (médico, enfermeiro, …), para o
// seletor ao criar um novo profissional.
export async function getFuncoesProfissional(): Promise<FuncaoProfissional[]> {
  return apiFetch<FuncaoProfissional[]>('/equipas/funcoes');
}

// Cria uma nova função clínica (ex.: psicólogo, fisioterapeuta) — a equipa
// não se limita a médicos/enfermeiros.
export async function createFuncaoProfissional(designacao: string): Promise<FuncaoProfissional> {
  return apiFetch<FuncaoProfissional>('/equipas/funcoes', {
    method: 'POST',
    body: JSON.stringify({ designacao }),
  });
}

// Cria um novo profissional de raiz — até agora só existiam via seed da BD.
export async function createProfissional(dados: DadosProfissional): Promise<ProfissionalEquipa> {
  const bruto = await apiFetch<ProfissionalEquipaBruto>('/equipas/profissionais', {
    method: 'POST',
    body: JSON.stringify({
      nome: dados.nome,
      funcao_id: dados.funcaoId,
      contacto_telefonico: dados.contactoTelefonico,
    }),
  });
  return mapearProfissional(bruto);
}

// Atualiza nome, função clínica e/ou contacto de um profissional já existente.
export async function updateProfissional(
  profissionalId: number,
  dados: DadosProfissional,
): Promise<ProfissionalEquipa> {
  const bruto = await apiFetch<ProfissionalEquipaBruto>(`/equipas/profissionais/${profissionalId}`, {
    method: 'PUT',
    body: JSON.stringify({
      nome: dados.nome,
      funcao_id: dados.funcaoId,
      contacto_telefonico: dados.contactoTelefonico,
    }),
  });
  return mapearProfissional(bruto);
}

// Desativa um profissional (remoção lógica: preserva o histórico de visitas
// e equipas anteriores) e termina a sua pertença a qualquer equipa atual.
export async function deleteProfissional(profissionalId: number): Promise<{ desativado: boolean }> {
  return apiFetch<{ desativado: boolean }>(`/equipas/profissionais/${profissionalId}`, {
    method: 'DELETE',
  });
}

export async function reativarProfissional(profissionalId: number): Promise<{ reativado: boolean }> {
  return apiFetch<{ reativado: boolean }>(`/equipas/profissionais/${profissionalId}/reativar`, {
    method: 'POST',
  });
}

export async function createEquipa(dados: DadosEquipa): Promise<Equipa> {
  return apiFetch<Equipa>('/equipas', {
    method: 'POST',
    body: JSON.stringify(dados),
  });
}

export async function updateEquipa(equipaId: number, dados: DadosEquipa): Promise<Equipa> {
  return apiFetch<Equipa>(`/equipas/${equipaId}`, {
    method: 'PUT',
    body: JSON.stringify(dados),
  });
}

// Se a equipa tiver histórico (membros, utentes atribuídos ou voltas), o
// backend desativa-a em vez de apagar fisicamente (devolve "desativada").
export async function deleteEquipa(equipaId: number): Promise<{ apagada: boolean; desativada: boolean }> {
  return apiFetch<{ apagada: boolean; desativada: boolean }>(`/equipas/${equipaId}`, {
    method: 'DELETE',
  });
}
