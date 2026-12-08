import type { Volta, VisitaAgenda, EstadoVisita } from '../../types/volta';
import type { BloqueioViatura } from '../../types/viatura';

export const LABEL_ESTADO_VISITA: Record<EstadoVisita, string> = {
  PENDENTE: 'Pendente',
  PLANEADA: 'Planeada',
  EM_CURSO: 'Em curso',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
};

export const COR_ESTADO_VISITA: Record<EstadoVisita, string> = {
  PENDENTE: '#6c757d',
  PLANEADA: '#0d6efd',
  EM_CURSO: '#fd7e14',
  CONCLUIDA: '#198754',
  CANCELADA: '#dc3545',
};

// As três perspetivas da agenda (RF19): por unidade (todas as voltas, filtráveis
// por equipa/viatura/estado), por profissional (voltas de um profissional
// específico, que pode pertencer a várias equipas) ou por utente (as visitas
// domiciliárias desse utente, independentemente de quem as realiza).
export type VistaAgenda = 'unidade' | 'profissional' | 'utente';

export type VistaCalendario = 'month' | 'week' | 'day';

// Opção de profissional construída a partir dos membros de todas as equipas,
// já com a lista de códigos de equipa a que pertence (um profissional pode
// estar em mais do que uma equipa).
export interface ProfissionalOpcao {
  id: number;
  nome: string;
  funcao: string;
  equipasCodigos: string[];
}

// União discriminada dos três tipos de "evento" que podem aparecer no
// calendário: uma volta completa (vista Unidade/Profissional), uma visita
// isolada a um utente (vista Utente) ou um bloqueio de viatura (manutenção ou
// indisponibilidade), que é sobreposto ao calendário independentemente da vista.
export type EventoAgenda =
  | {
      tipo: 'volta';
      id: number;
      voltaId: number;
      title: string;
      start: Date;
      end: Date;
      cor: string;
      resource: Volta;
    }
  | {
      tipo: 'visita';
      id: number;
      voltaId: number;
      title: string;
      start: Date;
      end: Date;
      cor: string;
      resource: VisitaAgenda;
    }
  | {
      tipo: 'bloqueio_viatura';
      id: number;
      title: string;
      start: Date;
      end: Date;
      matricula: string;
      resource: BloqueioViatura;
    };
