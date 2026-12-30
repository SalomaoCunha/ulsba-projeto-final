import { getNivelPrioridade } from '@/config/niveis';
import type { Utente } from '../types/utente';

export type CampoOrdenacao =
  | 'numeroUtente' | 'nome' | 'equipaResponsavel' | 'ultimaVisita' | 'prioridade' | 'complexidade' | 'estado';

export interface Ordenacao {
  campo: CampoOrdenacao;
  descendente: boolean;
}

const ORDEM_COMPLEXIDADE = ['Altamente complexo', 'Complexo', 'Não complexo'];
const ORDEM_ESTADO = ['Ativo', 'Referenciado', 'Inativo'];

// Valor a comparar; null = sem valor (fica sempre no fim, nos dois sentidos).
function valor(utente: Utente, campo: CampoOrdenacao): string | number | null {
  switch (campo) {
    case 'prioridade':
      return getNivelPrioridade(utente.prioridade)?.ordem ?? null;
    case 'complexidade': {
      const indice = ORDEM_COMPLEXIDADE.indexOf(utente.complexidade);
      return indice < 0 ? null : indice;
    }
    case 'estado':
      return ORDEM_ESTADO.indexOf(utente.estado);
    case 'ultimaVisita':
      return utente.ultimaVisita ? new Date(utente.ultimaVisita).getTime() : null;
    default:
      return utente[campo] || null;
  }
}

// RF08: ordena a lista de utentes. Prioridade e complexidade seguem a ordem
// clínica (mais urgente primeiro) e não a alfabética; empates vão por nome.
export function ordenarUtentes(utentes: Utente[], { campo, descendente }: Ordenacao): Utente[] {
  const sentido = descendente ? -1 : 1;
  return [...utentes].sort((a, b) => {
    const [va, vb] = [valor(a, campo), valor(b, campo)];
    if (va === null || vb === null) {
      if (va !== vb) return va === null ? 1 : -1;
    } else if (va !== vb) {
      return sentido * (typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), 'pt', { numeric: true }));
    }
    return a.nome.localeCompare(b.nome, 'pt');
  });
}
