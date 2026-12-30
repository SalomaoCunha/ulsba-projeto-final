import type { Utente, VisitaMarcada } from '../types/utente';
import { apiFetch } from './apiClient';

// Forma real da resposta da API (snake_case). Situação clínica e notas já
// vêm desde a migração 0005 (antes a vista vw_utente_ficha não as expunha) —
// o histórico continua por implementar no backend.
interface UtenteDTO {
  utente_id: number;
  numero_utente: string;
  nome: string;
  estado: string;
  genero: string;
  idade: number;
  data_nascimento: string;
  ultima_visita: string | null;
  contacto_telefonico: string | null;
  equipa_responsavel_codigo: string | null;
  urgencia_designacao: string | null;
  local_tipo: string | null;
  complexidade_designacao: string | null;
  morada: string | null;
  codigo_postal: string | null;
  localidade: string | null;
  concelho: string | null;
  cuidador_principal_nome: string | null;
  situacao_clinica: string | null;
  notas: string | null;
  data_referenciacao?: string | null;
  data_triagem?: string | null;
  data_admissao?: string | null;
  lat: number | null;
  lng: number | null;
}

const LABEL_GENERO: Record<string, string> = {
  FEMININO: 'Feminino',
  MASCULINO: 'Masculino',
  OUTRO: 'Outro',
  NAO_INDICADO: 'Não indicado',
};

// O histórico de prioridade/complexidade continua por implementar no
// backend — ficam com valores vazios até existirem esses endpoints.
function mapearUtente(dto: UtenteDTO): Utente {
  return {
    id: dto.utente_id,
    numeroUtente: dto.numero_utente,
    nome: dto.nome,
    genero: LABEL_GENERO[dto.genero] ?? 'Não indicado',
    idade: dto.idade ?? null,
    dataNascimento: dto.data_nascimento,
    ultimaVisita: dto.ultima_visita ?? '',
    telefone: dto.contacto_telefonico ?? '',
    equipaResponsavel: dto.equipa_responsavel_codigo ? `Equipa ${dto.equipa_responsavel_codigo}` : '',
    cuidadorPrincipal: dto.cuidador_principal_nome ?? '',
    situacaoClinica: dto.situacao_clinica ? dto.situacao_clinica.split('\n') : [],
    tipoLocal: dto.local_tipo === 'DOMICILIO' ? 'Domicílio'
      : dto.local_tipo === 'LAR' ? 'Lar'
        : dto.local_tipo === 'UNIDADE_CUIDADOS_CONTINUADOS' ? 'Unidade de Saúde'
          : dto.local_tipo === 'UNIDADE_CUIDADOS_PALIATIVOS' ? 'Unidade de Saúde' : 'Outro',
    ruaNumero: dto.morada ?? '',
    codigoPostal: dto.codigo_postal ?? '',
    localidade: dto.localidade ?? '',
    concelho: dto.concelho ?? '',
    lat: dto.lat,
    lng: dto.lng,
    notas: dto.notas ?? '',
    prioridade: (dto.urgencia_designacao ?? '') as Utente['prioridade'],
    historicoPrioridade: [],
    complexidade: (dto.complexidade_designacao ?? '') as Utente['complexidade'],
    historicoComplexidade: [],
    estado: dto.estado === 'ATIVO' ? 'Ativo' : dto.estado === 'REFERENCIADO' ? 'Referenciado' : 'Inativo',
    dataReferenciacao: dto.data_referenciacao ?? null,
    dataTriagem: dto.data_triagem ?? null,
    dataAdmissao: dto.data_admissao ?? null,
  };
}

// Lista todos os utentes, já convertidos para o formato usado no frontend.
export async function getUtentes(opcoes: { incluirInativos?: boolean } = {}): Promise<Utente[]> {
  const query = opcoes.incluirInativos ? '?incluir_inativos=true' : '';
  const dtos = await apiFetch<UtenteDTO[]>(`/utentes${query}`);
  return dtos.map(mapearUtente);
}

// Obtém a ficha completa de um utente pelo id. O servidor regista quem a abriu
// (RNF04), por isso chama-se sempre que alguém abre uma ficha, mesmo que os
// dados já tenham vindo na lista.
export async function getUtenteById(id: string): Promise<Utente> {
  const dto = await apiFetch<UtenteDTO>(`/utentes/${id}`);
  return mapearUtente(dto);
}

// O que o formulário "Novo Utente" recolhe — não é um Utente (esse só existe
// depois de a BD gerar o id e os dados derivados como idade/última visita).
export interface NovoUtentePayload {
  numeroUtente: string;
  nome: string;
  genero: string;
  dataNascimento: string;
  localId: number;
  contactoTelefonico?: string;
  situacaoClinica?: string;
  notas?: string;
}

// Cria um novo utente a partir dos dados do formulário, convertendo para snake_case
// antes de enviar à API e devolvendo já o Utente completo (com id e campos derivados).
export async function createUtente(dados: NovoUtentePayload): Promise<Utente> {
  const dto = await apiFetch<UtenteDTO>('/utentes', {
    method: 'POST',
    body: JSON.stringify({
      numero_utente: dados.numeroUtente,
      nome: dados.nome,
      genero: dados.genero,
      data_nascimento: dados.dataNascimento,
      local_id: dados.localId,
      contacto_telefonico: dados.contactoTelefonico || null,
      situacao_clinica: dados.situacaoClinica || null,
      notas: dados.notas || null,
    }),
  });
  return mapearUtente(dto);
}

// Só os campos que o PUT /utentes/{id} aceita de facto (UtenteEditar no
// backend). Antes disto enviava o Utente inteiro com chaves erradas
// (telefone/situacaoClinica em vez de contacto_telefonico/situacao_clinica)
// — o backend recebia "null" nesses campos e APAGAVA os dados existentes
// a cada edição, mesmo sem o utilizador ter mexido neles.
export async function updateUtente(utenteAtualizado: Utente): Promise<Utente> {
  const dto = await apiFetch<UtenteDTO>(`/utentes/${utenteAtualizado.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      nome: utenteAtualizado.nome,
      contacto_telefonico: utenteAtualizado.telefone || null,
      situacao_clinica: utenteAtualizado.situacaoClinica.join('\n') || null,
      notas: utenteAtualizado.notas || null,
    }),
  });
  return mapearUtente(dto);
}

// Atualiza as coordenadas (lat/lng) do local associado a este utente — usado,
// por exemplo, quando o utilizador ajusta manualmente a posição no mapa.
export async function atualizarCoordenadasUtente(
  utenteId: Utente['id'],
  lat: number,
  lng: number,
): Promise<Utente> {
  const dto = await apiFetch<UtenteDTO>(`/utentes/${utenteId}/coordenadas`, {
    method: 'PUT',
    body: JSON.stringify({ lat, lng }),
  });
  return mapearUtente(dto);
}

// Atualiza as coordenadas de um local diretamente (sem passar por um utente específico).
export async function atualizarCoordenadasLocal(
  localId: number,
  lat: number,
  lng: number,
): Promise<{ id: number; lat: number; lng: number }> {
  return apiFetch<{ id: number; lat: number; lng: number }>(`/locais/${localId}/coordenadas`, {
    method: 'PUT',
    body: JSON.stringify({ lat, lng }),
  });
}

// Alterar prioridade/complexidade/equipa são endpoints próprios (não fazem
// parte do PUT) porque cada um gera um registo de histórico auditável.
export async function alterarPrioridade(utenteId: Utente['id'], nivelUrgenciaId: number, motivo: string): Promise<void> {
  await apiFetch(`/utentes/${utenteId}/prioridade`, {
    method: 'POST',
    body: JSON.stringify({ nivel_urgencia_id: nivelUrgenciaId, motivo }),
  });
}

export async function alterarComplexidade(utenteId: Utente['id'], nivelComplexidadeId: number, observacao?: string): Promise<void> {
  await apiFetch(`/utentes/${utenteId}/complexidade`, {
    method: 'POST',
    body: JSON.stringify({ nivel_complexidade_id: nivelComplexidadeId, observacao: observacao || null }),
  });
}

export async function alterarEquipaResponsavel(utenteId: Utente['id'], equipaId: number, motivo?: string): Promise<void> {
  await apiFetch(`/utentes/${utenteId}/equipa`, {
    method: 'POST',
    body: JSON.stringify({ equipa_id: equipaId, motivo: motivo || null }),
  });
}

// Ativar/inativar são endpoints próprios (não o PUT normal) porque geram um
// registo no histórico de transições de estado do utente.
// Reativa um utente previamente inativo/referenciado, registando o motivo no histórico.
export async function ativarUtente(utenteId: Utente['id'], motivo: string): Promise<Utente> {
  const dto = await apiFetch<UtenteDTO>(`/utentes/${utenteId}/ativar`, {
    method: 'PUT',
    body: JSON.stringify({ motivo }),
  });
  return mapearUtente(dto);
}

// Inativa um utente (ex.: óbito, alta, transferência), registando o motivo no histórico.
// `cancelarVisitas` tem de ir a true quando há visitas marcadas (ver getVisitasMarcadas).
export async function inativarUtente(utenteId: Utente['id'], motivo: string, cancelarVisitas = false): Promise<Utente> {
  const dto = await apiFetch<UtenteDTO>(`/utentes/${utenteId}/inativar`, {
    method: 'PUT',
    body: JSON.stringify({ motivo, cancelar_visitas: cancelarVisitas }),
  });
  return mapearUtente(dto);
}

// Visitas ainda por fazer do utente, de hoje em diante.
export function getVisitasMarcadas(utenteId: Utente['id']): Promise<VisitaMarcada[]> {
  return apiFetch<VisitaMarcada[]>(`/utentes/${utenteId}/visitas-marcadas`);
}
