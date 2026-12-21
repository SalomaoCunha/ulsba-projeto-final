import type { Utente } from '../types/utente';

// Conjunto de filtros aplicáveis à listagem de utentes (todos opcionais/nulos = sem filtro).
export interface FiltrosUtentes {
  prioridade: string | null;
  prioridades: string[];
  complexidade: string | null;
  estado: string | null;
  equipa: string | null;
  tipoLocal: string | null;
  estadoVisitas: 'ATRASADAS' | 'HOJE' | 'PROXIMOS' | 'SEM_VISITA' | null;
  raioKm: number | null;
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
  prioridade: null,
  prioridades: [],
  complexidade: null,
  estado: null,
  equipa: null,
  tipoLocal: null,
  estadoVisitas: null,
  raioKm: null,
  localidades: [],
  concelhos: [],
  dataDe: '',
  dataAte: '',
};

// Aplica o conjunto de FiltrosUtentes a uma lista de utentes, devolvendo apenas os
// que cumprem todas as condições ativas (prioridade, complexidade, estado, equipa,
// localidades e intervalo de datas da última visita).
export function filtrarUtentes(utentes: Utente[], filtros: FiltrosUtentes, visitasPorUtente?: Record<string, string>): Utente[] {
  return utentes.filter((u) => {
    if (filtros.prioridades.length > 0 && !filtros.prioridades.includes(u.prioridade)) {
      return false;
    }
    if (filtros.prioridades.length === 0 && filtros.prioridade && u.prioridade !== filtros.prioridade) {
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
    if (filtros.estadoVisitas && visitasPorUtente && (visitasPorUtente[String(u.id)] ?? 'SEM_VISITA') !== filtros.estadoVisitas) return false;
    if (filtros.raioKm !== null) {
      if (u.lat === null || u.lng === null) return false;
      const rad = Math.PI / 180;
      const dLat = (u.lat - 38.015) * rad;
      const dLng = (u.lng - -7.863) * rad;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(38.015 * rad) * Math.cos(u.lat * rad) * Math.sin(dLng / 2) ** 2;
      const distancia = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      if (distancia > filtros.raioKm) return false;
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
