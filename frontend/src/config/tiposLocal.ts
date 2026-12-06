import type { TipoLocalCodigo } from '../types/local';

// Rótulo legível de cada tipo de local (código da API -> texto da interface).
export const LABEL_TIPO_LOCAL: Record<TipoLocalCodigo, string> = {
  DOMICILIO: 'Domicílio',
  LAR: 'Lar',
  UNIDADE_CUIDADOS_CONTINUADOS: 'Unidade de cuidados continuados',
  UNIDADE_CUIDADOS_PALIATIVOS: 'Unidade de cuidados paliativos',
  BASE: 'Base',
};

// Tipos de local onde um utente pode estar (RF05). A base é o ponto de
// partida das voltas, nunca a morada de um utente.
export const TIPOS_LOCAL_UTENTE: TipoLocalCodigo[] = [
  'DOMICILIO',
  'LAR',
  'UNIDADE_CUIDADOS_CONTINUADOS',
  'UNIDADE_CUIDADOS_PALIATIVOS',
];
