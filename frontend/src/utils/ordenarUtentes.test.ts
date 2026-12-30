import { describe, expect, it } from 'vitest';
import type { Utente } from '../types/utente';
import { ordenarUtentes, type CampoOrdenacao } from './ordenarUtentes';

const utente = (nome: string, extra: Partial<Utente>) =>
  ({ nome, numeroUtente: '', prioridade: '', complexidade: '', ultimaVisita: '', estado: 'Ativo', ...extra }) as Utente;

const lista = [
  utente('Élia', { numeroUtente: '10', prioridade: 'Não urgente 1', ultimaVisita: '2026-11-02T10:00:00Z' }),
  utente('Zé', { numeroUtente: '9', prioridade: 'Urgente 0 dias', ultimaVisita: '2026-10-30T10:00:00Z' }),
  utente('Ana', { numeroUtente: '100', ultimaVisita: '' }),
  utente('Fábio', { numeroUtente: '2', prioridade: 'Urgente 0 dias', ultimaVisita: '2026-12-01T10:00:00Z' }),
];
const nomes = (campo: CampoOrdenacao, descendente = false) =>
  ordenarUtentes(lista, { campo, descendente }).map((u) => u.nome);

describe('ordenarUtentes', () => {
  it('ordena por nome com acentos', () => {
    expect(nomes('nome')).toEqual(['Ana', 'Élia', 'Fábio', 'Zé']);
    expect(nomes('nome', true)).toEqual(['Zé', 'Fábio', 'Élia', 'Ana']);
  });

  it('ordena a prioridade pela urgência, com empates por nome e vazios no fim', () => {
    expect(nomes('prioridade')).toEqual(['Fábio', 'Zé', 'Élia', 'Ana']);
    expect(nomes('prioridade', true)).toEqual(['Élia', 'Fábio', 'Zé', 'Ana']);
  });

  it('ordena números e datas pelo valor, com quem não tem visitas no fim', () => {
    expect(nomes('numeroUtente')).toEqual(['Fábio', 'Zé', 'Élia', 'Ana']);
    expect(nomes('ultimaVisita')).toEqual(['Zé', 'Élia', 'Fábio', 'Ana']);
    expect(nomes('ultimaVisita', true)).toEqual(['Fábio', 'Élia', 'Zé', 'Ana']);
  });

  it('não altera a lista original', () => {
    nomes('nome');
    expect(lista[0].nome).toBe('Élia');
  });
});
