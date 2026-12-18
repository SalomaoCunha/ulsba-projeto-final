// Limites dos campos de hora do registo real (input type="time", "HH:MM").
// As horas mínimas que dependem da deslocação vêm calculadas pelo backend
// (inicioRealMinimo / regressoRealMinimo); aqui só se combinam com as regras
// de coerência (ex.: a saída não pode ser depois de uma visita já começada).
// '' significa "sem limite"; "HH:MM" compara-se bem como texto.

export interface LimiteHora {
  min: string;
  max: string;
}

export const SEM_LIMITE: LimiteHora = { min: '', max: '' };

// A mais tarde das horas indicadas, ignorando as vazias ('' se nenhuma).
export function maisTarde(...horas: string[]): string {
  return horas.filter(Boolean).reduce((a, b) => (b > a ? b : a), '');
}

// A mais cedo das horas indicadas, ignorando as vazias ('' se nenhuma).
export function maisCedo(...horas: string[]): string {
  return horas.filter(Boolean).reduce((a, b) => (a === '' || b < a ? b : a), '');
}

// Mensagem para mostrar no campo quando a hora sai do limite; null se está
// dentro (ou vazia, porque um campo vazio não é enviado).
export function erroLimite(hora: string, limite: LimiteHora): string | null {
  if (!hora) return null;
  if (limite.min && hora < limite.min) return `Só a partir das ${limite.min}.`;
  if (limite.max && hora > limite.max) return `Só até às ${limite.max}.`;
  return null;
}
