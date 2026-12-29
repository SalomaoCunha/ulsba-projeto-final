import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './apiClient';
import { criarOcorrencia, criarOcorrenciaVisita, getOcorrencias, getTiposOcorrencia, type TipoOcorrencia } from './ocorrenciaService';
import { getVisitasAgenda, registarHorariosReaisVisita } from './voltaService';

vi.mock('./apiClient', () => ({ apiFetch: vi.fn() }));
const mock = vi.mocked(apiFetch);

const tipo: TipoOcorrencia = { id: 4, codigo: 'NOTA_CLINICA', designacao: 'Nota clínica', visibilidade_padrao: 'CLINICA' };
const visita = {
  visita_id: 100, volta_id: 10, data_volta: '2026-12-02', volta_estado: 'CONFIRMADA',
  utente_id: 1, utente_nome: 'Utente fictício', utente_numero: '10001', visita_estado: 'PLANEADA',
  inicio_previsto: null, fim_previsto: null, inicio_real: null, fim_real: null,
  equipa_codigo: 'A', viatura_matricula: null, local_nome: null, local_morada: null,
};

describe('Visit execution API', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('loads the occurrence catalog', async () => {
    mock.mockResolvedValueOnce([tipo]);
    await expect(getTiposOcorrencia()).resolves.toEqual([tipo]);
    expect(mock).toHaveBeenCalledWith('/ocorrencias/tipos');
  });

  it('posts a general volta occurrence with volta_id only', async () => {
    mock.mockResolvedValueOnce({ id: 12 });
    await criarOcorrencia({ voltaId: 15 }, tipo, 'Carro com furo', null);
    expect(mock).toHaveBeenCalledWith('/ocorrencias', {
      method: 'POST', body: JSON.stringify({ volta_id: 15, tipo_ocorrencia_id: 4, visibilidade: 'CLINICA', texto: 'Carro com furo', minutos_atraso: null }),
    });
  });

  it('posts the selected visit and type, without sending an author', async () => {
    mock.mockResolvedValueOnce({ id: 11 });
    await criarOcorrenciaVisita(100, tipo, 'Nota fictícia', null);
    expect(mock).toHaveBeenCalledWith('/ocorrencias', {
      method: 'POST', body: JSON.stringify({ visita_id: 100, tipo_ocorrencia_id: 4, visibilidade: 'CLINICA', texto: 'Nota fictícia', minutos_atraso: null }),
    });
  });

  it('reads occurrences for the selected visit', async () => {
    mock.mockResolvedValueOnce([{ id: 11, visita_id: 100, volta_id: null, tipo_codigo: 'NOTA_CLINICA', tipo_designacao: 'Nota clínica', visibilidade: 'CLINICA', texto: 'Nota fictícia', minutos_atraso: null, criada_em: '2026-12-02T10:00:00Z', autor_nome: 'Enf. Teste' }]);
    await expect(getOcorrencias({ visitaId: 100 })).resolves.toMatchObject([{ id: 11, visitaId: 100, autorNome: 'Enf. Teste' }]);
    expect(mock).toHaveBeenCalledWith('/ocorrencias?visita_id=100');
  });

  it('uses server authorization flags and fails closed if flags are missing', async () => {
    mock.mockResolvedValueOnce([visita, { ...visita, visita_id: 101, pode_registar_ocorrencias: true, pode_registar_horarios: false }]);
    const lista = await getVisitasAgenda({ dataInicio: '2026-12-01', dataFim: '2026-12-31' });
    expect(lista[0]).toMatchObject({ podeRegistarOcorrencias: false, podeRegistarHorarios: false });
    expect(lista[1]).toMatchObject({ podeRegistarOcorrencias: true, podeRegistarHorarios: false });
  });

  it('passes team and vehicle filters to the visits endpoint', async () => {
    mock.mockResolvedValueOnce([]);
    await getVisitasAgenda({
      dataInicio: '2026-12-01',
      dataFim: '2026-12-31',
      utenteId: 5,
      equipaId: 7,
      viaturaId: 12,
      estado: 'CONCLUIDA',
    });

    expect(mock).toHaveBeenCalledWith(
      '/voltas/visitas?data_inicio=2026-12-01&data_fim=2026-12-31&utente_id=5&equipa_id=7&viatura_id=12&estado=CONCLUIDA',
    );
  });

  it('does not swallow API authorization errors', async () => {
    mock.mockRejectedValueOnce(new Error('Não pertence à equipa'));
    await expect(registarHorariosReaisVisita(10,100,{ inicioReal:'2026-12-02T09:30:00Z', tokenPrevisao:'abc' })).rejects.toThrow('Não pertence à equipa');
    expect(mock).toHaveBeenCalledWith('/voltas/10/visitas/100/horarios-reais', { method:'PUT', body:JSON.stringify({inicio_real:'2026-12-02T09:30:00Z',fim_real:null,confirmar:true,token_previsao:'abc'}) });
  });
});
