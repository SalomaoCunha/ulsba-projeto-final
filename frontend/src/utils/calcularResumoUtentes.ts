import type { Utente } from '../types/utente';

type DadosResumoUtente = Pick<Utente, 'lat' | 'lng'> & { prioridade: string };

export interface ResumoUtentes {
  totalNoMapa: number;
  totalUrgentes: number;
  totalNaoUrgentes: number;
  // Utentes ainda sem triagem (ex.: referenciados): não contam como "não urgentes".
  totalSemPrioridade: number;
}

// Indicadores do conjunto visível no mapa (RF17): só conta quem tem coordenadas.
export function calcularResumoUtentes(utentes: DadosResumoUtente[]): ResumoUtentes {
  const prioridades = utentes
    .filter((utente) => utente.lat !== null && utente.lng !== null)
    .map((utente) => utente.prioridade.trim().toLowerCase());
  const totalSemPrioridade = prioridades.filter((prioridade) => !prioridade).length;
  const totalUrgentes = prioridades.filter((prioridade) => prioridade.startsWith('urgente')).length;

  return {
    totalNoMapa: prioridades.length,
    totalUrgentes,
    totalNaoUrgentes: prioridades.length - totalUrgentes - totalSemPrioridade,
    totalSemPrioridade,
  };
}
