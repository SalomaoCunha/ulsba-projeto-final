import { describe, expect, it } from 'vitest';
import type { Utente } from '../types/utente';
import { contarFiltrosAtivos, filtrarUtentes, filtrosMapaIniciais, filtrosVazios, type FiltrosUtentes } from './filtrosUtentes';

const utente = (id: number, dados: Partial<Utente> = {}) => ({
  id, prioridade: 'Urgente 0 dias', complexidade: 'Complexo', estado: 'Ativo', equipaResponsavel: 'Equipa A',
  tipoLocal: 'Domicílio', concelho: 'Beja', localidade: 'Beja', ultimaVisita: '', lat: 38.016, lng: -7.872, ...dados,
}) as Utente;

const utentes = [
  utente(1),
  utente(2, { prioridade: 'Urgente 1 dia', concelho: 'Serpa', lat: 37.944, lng: -7.597 }),
  utente(3, { prioridade: 'Não urgente 1', equipaResponsavel: '', tipoLocal: 'Lar' }),
  utente(4, { estado: 'Inativo', lat: null, lng: null }),
];
const ids = (filtros: Partial<FiltrosUtentes>, visitas = {}) =>
  filtrarUtentes(utentes, { ...filtrosVazios, ...filtros }, visitas).map((u) => u.id);

describe('filtrarUtentes', () => {
  it('aceita várias prioridades e combina os critérios em interseção', () => {
    expect(ids({ prioridades: ['Urgente 0 dias', 'Urgente 1 dia'] })).toEqual([1, 2, 4]);
    expect(ids({ prioridades: ['Urgente 0 dias', 'Urgente 1 dia'], concelhos: ['Beja'], estado: 'Ativo' })).toEqual([1]);
    expect(ids({ estado: 'Sem equipa atribuída', tipoLocal: 'Lar' })).toEqual([3]);
  });

  it('filtra pela situação das visitas; sem registo conta como sem visita', () => {
    const visitas = { 1: 'ATRASADAS', 2: 'FUTUROS' } as const;
    expect(ids({ estadoVisitas: 'ATRASADAS' }, visitas)).toEqual([1]);
    expect(ids({ estadoVisitas: 'FUTUROS' }, visitas)).toEqual([2]);
    expect(ids({ estadoVisitas: 'SEM_VISITA' }, visitas)).toEqual([3, 4]);
  });

  it('mede o raio a partir da Base ou do ponto escolhido', () => {
    expect(ids({ raioKm: 10 })).toEqual([1, 3]);
    expect(ids({ raioKm: 50 })).toEqual([1, 2, 3]);
    expect(ids({ raioKm: 10, referencia: { lat: 37.944, lng: -7.597, nome: 'Serpa' } })).toEqual([2]);
  });
});

it('os mapas abrem só com ativos e a contagem é por critério', () => {
  expect(filtrarUtentes(utentes, filtrosMapaIniciais, {}).map((u) => u.id)).toEqual([1, 2, 3]);
  expect(contarFiltrosAtivos(filtrosVazios)).toBe(0);
  expect(contarFiltrosAtivos({ ...filtrosMapaIniciais, prioridades: ['a', 'b'], raioKm: 5 })).toBe(3);
});
