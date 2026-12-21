import type { Utente } from '../types/utente';

type DadosResumoUtente = Pick<Utente, 'estado' | 'lat' | 'lng' | 'prioridade'>;

export interface ResumoUtentes {
  totalAtivos: number;
  totalNoMapa: number;
  totalUrgentes: number;
  totalNaoUrgentes: number;
}

export function calcularResumoUtentes(utentes: DadosResumoUtente[]): ResumoUtentes {
  const ativos = utentes.filter((utente) => utente.estado === 'Ativo');
  const totalUrgentes = utentes.filter((utente) => utente.prioridade.startsWith('Urgente')).length;

  return {
    totalAtivos: ativos.length,
    totalNoMapa: utentes.filter((utente) => utente.lat !== null && utente.lng !== null).length,
    totalUrgentes,
    totalNaoUrgentes: utentes.length - totalUrgentes,
  };
}
