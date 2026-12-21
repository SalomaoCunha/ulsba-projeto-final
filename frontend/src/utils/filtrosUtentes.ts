import type { Utente } from '../types/utente';
import { BASE_BEJA } from '@/config/baseBeja';
import { distanciaKm, type Coordenadas } from './distancia';
import type { EstadoVisitasMapa } from './estadoVisitasMapa';

// Conjunto de filtros aplicáveis à listagem de utentes (todos opcionais/nulos = sem filtro).
export interface FiltrosUtentes {
  // Vários níveis em simultâneo (OR entre eles); vazio = todos.
  prioridades: string[];
  complexidade: string | null;
  estado: string | null;
  equipa: string | null;
  tipoLocal: string | null;
  estadoVisitas: EstadoVisitasMapa | null;
  raioKm: number | null;
  // Ponto a partir do qual se mede o raio; null = Base de Beja.
  referencia: (Coordenadas & { nome: string }) | null;
  // Várias localidades selecionáveis em simultâneo (OR entre elas); vazio = todas.
  // "Localidade" é o texto livre da morada (ex.: freguesia/povoação); é
  // diferente de "concelho" (abaixo), que é o concelho administrativo —
  // várias localidades distintas podem pertencer ao mesmo concelho.
  localidades: string[];
  // Vários concelhos selecionáveis em simultâneo (OR entre eles); vazio = todos.
  concelhos: string[];
  dataDe: string;
  dataAte: string;
}

// Estado inicial/"sem filtros" de FiltrosUtentes, usado para repor a listagem completa.
export const filtrosVazios: FiltrosUtentes = {
  prioridades: [],
  complexidade: null,
  estado: null,
  equipa: null,
  tipoLocal: null,
  estadoVisitas: null,
  raioKm: null,
  referencia: null,
  localidades: [],
  concelhos: [],
  dataDe: '',
  dataAte: '',
};

// Os mapas abrem só com os utentes ativos (RF03); os inativos e referenciados
// continuam acessíveis no filtro de estado ou limpando os filtros.
export const filtrosMapaIniciais: FiltrosUtentes = { ...filtrosVazios, estado: 'Ativo' };

// Número de critérios ativos (vários valores no mesmo critério contam um).
export function contarFiltrosAtivos(filtros: FiltrosUtentes): number {
  return [
    filtros.prioridades.length, filtros.complexidade, filtros.estado, filtros.equipa, filtros.tipoLocal,
    filtros.estadoVisitas, filtros.raioKm, filtros.localidades.length, filtros.concelhos.length,
    filtros.dataDe, filtros.dataAte,
  ].filter(Boolean).length;
}

// Aplica o conjunto de FiltrosUtentes a uma lista de utentes, devolvendo apenas os
// que cumprem todas as condições ativas (prioridade, complexidade, estado, equipa,
// localidades e intervalo de datas da última visita).
export function filtrarUtentes(utentes: Utente[], filtros: FiltrosUtentes, visitasPorUtente: Record<string, EstadoVisitasMapa>): Utente[] {
  return utentes.filter((u) => {
    if (filtros.prioridades.length > 0 && !filtros.prioridades.includes(u.prioridade)) {
      return false;
    }
    if (filtros.complexidade && u.complexidade !== filtros.complexidade) {
      return false;
    }
    if (filtros.estado === 'Sem equipa atribuída' && u.equipaResponsavel) {
      return false;
    }
    if (filtros.estado && filtros.estado !== 'Sem equipa atribuída' && u.estado !== filtros.estado) {
      return false;
    }
    if (filtros.equipa && u.equipaResponsavel !== filtros.equipa) {
      return false;
    }
    if (filtros.tipoLocal && u.tipoLocal !== filtros.tipoLocal) {
      return false;
    }
    if (filtros.estadoVisitas && (visitasPorUtente[String(u.id)] ?? 'SEM_VISITA') !== filtros.estadoVisitas) {
      return false;
    }
    if (filtros.raioKm !== null) {
      if (u.lat === null || u.lng === null) return false;
      if (distanciaKm(filtros.referencia ?? BASE_BEJA, { lat: u.lat, lng: u.lng }) > filtros.raioKm) return false;
    }
    if (filtros.localidades.length > 0 && !filtros.localidades.includes(u.localidade)) {
      return false;
    }
    if (filtros.concelhos.length > 0 && !filtros.concelhos.includes(u.concelho)) {
      return false;
    }

    // ultimaVisita vem do backend em ISO (ex.: "2026-10-02T09:50:00Z"), não
    // em "DD-MM-YYYY" — o Date já sabe interpretar ISO diretamente.
    if (!u.ultimaVisita) {
      return !filtros.dataDe && !filtros.dataAte;
    }

    const dataVisita = new Date(u.ultimaVisita);

    if (filtros.dataDe && dataVisita < new Date(`${filtros.dataDe}T00:00:00.000Z`)) {
      return false;
    }
    // "Até" é inclusivo do próprio dia — comparar com a meia-noite UTC desse
    // dia (como `new Date(filtros.dataAte)` fazia) excluía qualquer visita
    // ocorrida depois das 00:00 UTC nesse dia, ou seja, quase todas.
    if (filtros.dataAte && dataVisita > new Date(`${filtros.dataAte}T23:59:59.999Z`)) {
      return false;
    }

    return true;
  });
}
