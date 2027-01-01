import type {
  Volta,
  FiltrosVoltas,
  EstadoVolta,
  EstadoVisita,
  VoltaCriar,
  VoltaDetalhe,
  VoltaReagendar,
  VisitaAgenda,
  FiltrosVisitasAgenda,
  ResumoVolta,
  PrevisaoHorariosVolta,
} from '../types/volta';
import { apiFetch } from './apiClient';

// Forma real (snake_case) da volta como vem da API — uma volta é o trajeto de uma
// equipa/viatura num dia, composto por várias paragens com visitas a utentes.
interface VoltaDTO {
  id: number;
  data: string;
  designacao: string | null;
  estado: string;
  equipa_id: number | null;
  equipa_codigo: string | null;
  viatura_id: number | null;
  viatura_matricula: string | null;
  partida_prevista: string | null;
  regresso_previsto: string | null;
  partida_real?: string | null;
  regresso_real?: string | null;
  pode_registar_horarios?: boolean;
  pode_registar_ocorrencias?: boolean;
  pode_concluir?: boolean;
}

// Forma real (snake_case) de uma linha da "agenda" de visitas — junta dados da visita,
// da volta a que pertence e do utente, usada nas vistas de agenda (listagem simples, sem paragens/resumo).
interface VisitaAgendaDTO {
  visita_id: number;
  volta_id: number;
  data_volta: string;
  volta_estado: string;
  utente_id: number;
  utente_nome: string;
  utente_numero: string;
  visita_estado: string;
  pode_registar_ocorrencias?: boolean;
  pode_registar_horarios?: boolean;
  inicio_previsto: string | null;
  fim_previsto: string | null;
  inicio_real: string | null;
  fim_real: string | null;
  equipa_codigo: string | null;
  viatura_matricula: string | null;
  local_nome: string | null;
  local_morada: string | null;
  local_localidade?: string | null;
}

// Forma real (snake_case) do resumo calculado de uma volta: durações previstas vs. reais,
// distância total, e alertas sobre o cumprimento do horário de regresso a Beja.
interface ResumoVoltaDTO {
  duracao_prevista_volta_min: number | null;
  duracao_real_volta_min: number | null;
  duracao_prevista_visitas_min: number;
  duracao_real_visitas_min: number | null;
  tempo_deslocacao_previsto_min: number | null;
  atraso_saida_min: number;
  distancia_paragens_soma_km: number | null;
  hora_limite_regresso_beja: string;
  compromete_regresso_beja: boolean;
  excesso_regresso_beja_min: number;
  aviso_regresso_beja: string | null;
  alertas_coerencia: string[];
}

// Forma real (snake_case) do detalhe de uma visita dentro de uma paragem da volta
// (horários previstos/reais, duração e dados de urgência do utente para destaque visual).
interface VisitaDetalheDTO {
  visita_id: number;
  utente_id: number;
  utente_nome: string;
  visita_estado: string;
  pode_registar_ocorrencias?: boolean;
  pode_registar_horarios?: boolean;
  inicio_previsto: string | null;
  fim_previsto: string | null;
  duracao_estimada_min?: number | null;
  inicio_real: string | null;
  fim_real: string | null;
  inicio_real_minimo?: string | null;
  fim_real_maximo?: string | null;
  duracao_real_min?: number | null;
  urgencia_designacao: string | null;
  urgencia_cor: string | null;
  urgencia_ordem?: number | null;
  ultima_visita?: string | null;
}

// Forma real (snake_case) de uma paragem (local físico) dentro do detalhe de uma volta.
// Pode conter mais do que uma visita (ex.: duas utentes no mesmo local).
interface ParagemDetalheDTO {
  ordem: number;
  local_nome: string | null;
  local_morada: string;
  local_localidade?: string | null;
  lat: number | null;
  lng: number | null;
  distancia_desde_anterior_km?: number | null;
  visitas: VisitaDetalheDTO[];
}

// Forma real (snake_case) do detalhe completo de uma volta: inclui as paragens com
// as respetivas visitas e, opcionalmente, o resumo calculado (ResumoVoltaDTO).
interface VoltaDetalheDTO extends VoltaDTO {
  motivo_cancelamento?: string | null;
  distancia_estimada_km: number | null;
  distancia_real_km: number | null;
  paragens: ParagemDetalheDTO[];
  percurso?: [number, number][] | null;
  regresso_real_minimo?: string | null;
  partida_real_maxima?: string | null;
  resumo?: ResumoVoltaDTO;
}

// Converte o DTO de uma volta (snake_case, API) para o tipo Volta (camelCase, frontend).
function mapearVolta(dto: VoltaDTO): Volta {
  return {
    id: dto.id,
    data: dto.data,
    designacao: dto.designacao,
    estado: dto.estado as EstadoVolta,
    equipaId: dto.equipa_id,
    equipaCodigo: dto.equipa_codigo,
    viaturaId: dto.viatura_id,
    viaturaMatricula: dto.viatura_matricula,
    partidaPrevista: dto.partida_prevista,
    regressoPrevisto: dto.regresso_previsto,
    partidaReal: dto.partida_real ?? null,
    regressoReal: dto.regresso_real ?? null,
    podeRegistarHorarios: dto.pode_registar_horarios === true,
    podeRegistarOcorrencias: dto.pode_registar_ocorrencias === true,
    podeConcluir: dto.pode_concluir === true,
  };
}

// Converte o DTO do resumo de uma volta para o tipo ResumoVolta (camelCase).
// O resumo é opcional (undefined quando a API não o calcula/devolve).
function mapearResumo(dto?: ResumoVoltaDTO): ResumoVolta | undefined {
  if (!dto) return undefined;
  return {
    duracaoPrevistaVoltaMin: dto.duracao_prevista_volta_min,
    duracaoRealVoltaMin: dto.duracao_real_volta_min,
    duracaoPrevistaVisitasMin: dto.duracao_prevista_visitas_min,
    duracaoRealVisitasMin: dto.duracao_real_visitas_min,
    tempoDeslocacaoPrevistoMin: dto.tempo_deslocacao_previsto_min,
    atrasoSaidaMin: dto.atraso_saida_min,
    distanciaParagensSomaKm: dto.distancia_paragens_soma_km,
    horaLimiteRegressoBeja: dto.hora_limite_regresso_beja,
    comprometeRegressoBeja: dto.compromete_regresso_beja,
    excessoRegressoBejaMin: dto.excesso_regresso_beja_min,
    avisoRegressoBeja: dto.aviso_regresso_beja,
    alertasCoerencia: dto.alertas_coerencia ?? [],
  };
}

// Converte o DTO de detalhe de uma volta (incluindo paragens, visitas e resumo)
// para o tipo VoltaDetalhe usado no frontend, reaproveitando mapearVolta e mapearResumo.
function mapearVoltaDetalhe(dto: VoltaDetalheDTO): VoltaDetalhe {
  return {
    ...mapearVolta(dto),
    motivoCancelamento: dto.motivo_cancelamento ?? null,
    distanciaEstimadaKm: dto.distancia_estimada_km,
    distanciaRealKm: dto.distancia_real_km,
    percurso: dto.percurso ?? null,
    regressoRealMinimo: dto.regresso_real_minimo ?? null,
    partidaRealMaxima: dto.partida_real_maxima ?? null,
    paragens: dto.paragens.map((p) => ({
      ordem: p.ordem,
      localNome: p.local_nome,
      localMorada: p.local_morada,
      localLocalidade: p.local_localidade ?? null,
      lat: p.lat,
      lng: p.lng,
      distanciaDesdeAnteriorKm: p.distancia_desde_anterior_km ?? null,
      visitas: p.visitas.map((v) => ({
        visitaId: v.visita_id,
        utenteId: v.utente_id,
        utenteNome: v.utente_nome,
        visitaEstado: v.visita_estado,
        podeRegistarOcorrencias: v.pode_registar_ocorrencias === true,
        podeRegistarHorarios: v.pode_registar_horarios === true,
        inicioPrevisto: v.inicio_previsto,
        fimPrevisto: v.fim_previsto,
        duracaoEstimadaMin: v.duracao_estimada_min ?? null,
        inicioReal: v.inicio_real,
        fimReal: v.fim_real,
        inicioRealMinimo: v.inicio_real_minimo ?? null,
        fimRealMaximo: v.fim_real_maximo ?? null,
        duracaoRealMin: v.duracao_real_min ?? null,
        urgenciaDesignacao: v.urgencia_designacao,
        urgenciaCor: v.urgencia_cor,
        urgenciaOrdem: v.urgencia_ordem ?? null,
        ultimaVisita: v.ultima_visita ?? null,
      })),
    })),
    resumo: mapearResumo(dto.resumo),
  };
}

// Converte o DTO de uma linha de agenda de visitas para o tipo VisitaAgenda (camelCase).
function mapearVisitaAgenda(dto: VisitaAgendaDTO): VisitaAgenda {
  return {
    visitaId: dto.visita_id,
    voltaId: dto.volta_id,
    dataVolta: dto.data_volta,
    voltaEstado: dto.volta_estado as EstadoVolta,
    utenteId: dto.utente_id,
    utenteNome: dto.utente_nome,
    utenteNumero: dto.utente_numero,
    visitaEstado: dto.visita_estado as EstadoVisita,
    podeRegistarOcorrencias: dto.pode_registar_ocorrencias === true,
    podeRegistarHorarios: dto.pode_registar_horarios === true,
    inicioPrevisto: dto.inicio_previsto,
    fimPrevisto: dto.fim_previsto,
    inicioReal: dto.inicio_real,
    fimReal: dto.fim_real,
    equipaCodigo: dto.equipa_codigo,
    viaturaMatricula: dto.viatura_matricula,
    localNome: dto.local_nome,
    localMorada: dto.local_morada,
    localLocalidade: dto.local_localidade ?? null,
  };
}

// Lista voltas num intervalo de datas, com filtros opcionais por equipa, viatura,
// profissional ou estado.
export async function getVoltas(filtros: FiltrosVoltas): Promise<Volta[]> {
  const parametros = new URLSearchParams();
  parametros.set('data_inicio', filtros.dataInicio);
  parametros.set('data_fim', filtros.dataFim);

  if (filtros.equipaId !== undefined) {
    parametros.set('equipa_id', String(filtros.equipaId));
  }

  if (filtros.viaturaId !== undefined) {
    parametros.set('viatura_id', String(filtros.viaturaId));
  }

  if (filtros.profissionalId !== undefined) {
    parametros.set('profissional_id', String(filtros.profissionalId));
  }

  if (filtros.estado !== undefined) {
    parametros.set('estado', String(filtros.estado));
  }

  const dtos = await apiFetch<VoltaDTO[]>(`/voltas?${parametros.toString()}`);
  return dtos.map(mapearVolta);
}

// Lista as visitas agendadas num intervalo de datas (vista "agenda", mais leve que o
// detalhe completo da volta), com filtros opcionais por utente, equipa, viatura,
// profissional ou estado.
export async function getVisitasAgenda(filtros: FiltrosVisitasAgenda): Promise<VisitaAgenda[]> {
  const parametros = new URLSearchParams();
  parametros.set('data_inicio', filtros.dataInicio);
  parametros.set('data_fim', filtros.dataFim);

  if (filtros.utenteId !== undefined) {
    parametros.set('utente_id', String(filtros.utenteId));
  }

  if (filtros.equipaId !== undefined) {
    parametros.set('equipa_id', String(filtros.equipaId));
  }

  if (filtros.viaturaId !== undefined) {
    parametros.set('viatura_id', String(filtros.viaturaId));
  }

  if (filtros.profissionalId !== undefined) {
    parametros.set('profissional_id', String(filtros.profissionalId));
  }

  if (filtros.estado !== undefined) {
    parametros.set('estado', String(filtros.estado));
  }

  const dtos = await apiFetch<VisitaAgendaDTO[]>(`/voltas/visitas?${parametros.toString()}`);
  return dtos.map(mapearVisitaAgenda);
}

// Cria uma nova volta (em estado RASCUNHO) para uma equipa/viatura, com a lista de
// utentes a visitar; o backend determina a ordem das paragens e os horários estimados.
export async function criarVolta(dados: VoltaCriar): Promise<{ id: number }> {
  return apiFetch<{ id: number }>('/voltas', {
    method: 'POST',
    body: JSON.stringify({
      data: dados.data,
      equipa_id: dados.equipaId,
      viatura_id: dados.viaturaId,
      utente_ids: dados.utenteIds,
      hora_partida: dados.horaPartida,
      // undefined é omitido pelo JSON.stringify: sem horários, o backend
      // gera-os a partir da hora de partida.
      horarios_visitas: dados.horariosVisitas?.map((horario) => ({
        utente_id: horario.utenteId,
        inicio: horario.inicio,
        fim: horario.fim,
      })),
    }),
  });
}

interface VoltaHorariosPrevisaoDTO {
  distancia_km: number | null;
  geometria: [number, number][] | null;
  tempos_viagem_min: number[] | null;
  horarios_visitas: {
    utente_id: number;
    paragem_ordem: number;
    inicio: string;
    fim: string;
  }[];
  regresso_previsto: string;
  duracao_visita_min: number;
  duracao_visita_max: number;
}

export async function preverHorariosVolta(
  data: string,
  utenteIds: number[],
  horaPartida: string,
): Promise<PrevisaoHorariosVolta> {
  const dto = await apiFetch<VoltaHorariosPrevisaoDTO>('/voltas/prever-horarios', {
    method: 'POST',
    body: JSON.stringify({
      data,
      utente_ids: utenteIds,
      hora_partida: horaPartida,
    }),
  });
  return {
    distanciaKm: dto.distancia_km,
    geometria: dto.geometria,
    temposViagemMin: dto.tempos_viagem_min,
    // O backend devolve horas locais "HH:MM:SS"; a UI (inputs type="time")
    // trabalha com "HH:MM".
    horariosVisitas: dto.horarios_visitas.map((horario) => ({
      utenteId: horario.utente_id,
      paragemOrdem: horario.paragem_ordem,
      inicio: horario.inicio.slice(0, 5),
      fim: horario.fim.slice(0, 5),
    })),
    regressoPrevisto: dto.regresso_previsto.slice(0, 5),
    duracaoVisitaMin: dto.duracao_visita_min,
    duracaoVisitaMax: dto.duracao_visita_max,
  };
}

// Obtém o detalhe completo de uma volta: paragens, visitas e resumo calculado.
export async function getVoltaDetalhe(id: number): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${id}`);
  return mapearVoltaDetalhe(dto);
}

// Regista os horários reais de partida/regresso da volta (preenchidos pela equipa no
// terreno), distintos dos horários previstos calculados antecipadamente.
export async function registarHorariosReaisVolta(
  voltaId: number,
  dados: { partidaReal?: string | null; regressoReal?: string | null; tokenPrevisao?: string },
): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${voltaId}/horarios-reais`, {
    method: 'PUT',
    body: JSON.stringify({
      partida_real: dados.partidaReal ?? null,
      regresso_real: dados.regressoReal ?? null,
      confirmar: true,
      token_previsao: dados.tokenPrevisao,
    }),
  });
  return mapearVoltaDetalhe(dto);
}

export interface PrevisaoRecalculoHorarios {
  visitas_alteradas: Array<{ visita_id: number; utente_nome: string | null; inicio_atual: string | null; fim_atual: string | null; inicio_previsto: string | null; fim_previsto: string | null }>;
  regresso_previsto: string | null;
  compromete_regresso_beja: boolean;
  aviso_regresso_beja: string | null;
  conflitos: string[];
  token_previsao: string;
}

export async function preverHorariosReaisVolta(voltaId: number, dados: { partidaReal?: string | null; regressoReal?: string | null }): Promise<PrevisaoRecalculoHorarios> {
  return apiFetch<PrevisaoRecalculoHorarios>(`/voltas/${voltaId}/horarios-reais`, { method: 'PUT', body: JSON.stringify({ partida_real: dados.partidaReal ?? null, regresso_real: dados.regressoReal ?? null, confirmar: false }) });
}

export async function preverHorariosReaisVisita(voltaId: number, visitaId: number, dados: { inicioReal?: string | null; fimReal?: string | null }): Promise<PrevisaoRecalculoHorarios> {
  return apiFetch<PrevisaoRecalculoHorarios>(`/voltas/${voltaId}/visitas/${visitaId}/horarios-reais`, { method: 'PUT', body: JSON.stringify({ inicio_real: dados.inicioReal ?? null, fim_real: dados.fimReal ?? null, confirmar: false }) });
}

// Regista os horários reais de início/fim de uma visita específica dentro da volta.
export async function registarHorariosReaisVisita(
  voltaId: number,
  visitaId: number,
  dados: { inicioReal?: string | null; fimReal?: string | null; tokenPrevisao?: string },
): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(
    `/voltas/${voltaId}/visitas/${visitaId}/horarios-reais`,
    {
      method: 'PUT',
      body: JSON.stringify({
        inicio_real: dados.inicioReal ?? null,
        fim_real: dados.fimReal ?? null,
        confirmar: true,
        token_previsao: dados.tokenPrevisao,
      }),
    },
  );
  return mapearVoltaDetalhe(dto);
}

// confirmar/concluir são passos próprios do ciclo de vida da volta: a BD
// exige confirmada_por/confirmada_em preenchidos para qualquer estado além
// de RASCUNHO/CANCELADA (ck_volta_confirmada_completa), por isso não dá
// para "saltar" direto para concluída sem passar por confirmar primeiro.
export async function confirmarVolta(voltaId: number): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${voltaId}/confirmar`, { method: 'PUT' });
  return mapearVoltaDetalhe(dto);
}

// Marca a volta como concluída (transição final do ciclo de vida, após confirmada).
export async function concluirVolta(voltaId: number): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${voltaId}/concluir`, { method: 'PUT' });
  return mapearVoltaDetalhe(dto);
}

// Cancela a volta inteira; as visitas por fazer ficam canceladas também.
export async function cancelarVolta(voltaId: number, motivo: string): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${voltaId}/cancelar`, {
    method: 'PUT',
    body: JSON.stringify({ motivo }),
  });
  return mapearVoltaDetalhe(dto);
}

// Muda a data, a hora, a equipa ou a viatura de uma volta que ainda não começou.
// As visitas deslocam-se todas o mesmo tempo.
export async function reagendarVolta(voltaId: number, dados: VoltaReagendar): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${voltaId}/reagendar`, {
    method: 'PUT',
    body: JSON.stringify({
      data: dados.data,
      hora_partida: dados.horaPartida,
      equipa_id: dados.equipaId,
      viatura_id: dados.viaturaId,
    }),
  });
  return mapearVoltaDetalhe(dto);
}

// Cancela uma visita específica dentro de uma volta, registando o motivo do cancelamento.
export async function cancelarVisita(
  voltaId: number,
  visitaId: number,
  motivo: string,
): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${voltaId}/visitas/${visitaId}/cancelar`, {
    method: 'PUT',
    body: JSON.stringify({ motivo }),
  });
  return mapearVoltaDetalhe(dto);
}

// Retira uma visita ainda não iniciada da volta para ajustar o regresso a Beja.
// A visita volta a pendente (fica por agendar) e as seguintes avançam o tempo libertado.
export async function retirarVisita(voltaId: number, visitaId: number): Promise<VoltaDetalhe> {
  const dto = await apiFetch<VoltaDetalheDTO>(`/voltas/${voltaId}/visitas/${visitaId}/retirar`, {
    method: 'POST',
  });
  return mapearVoltaDetalhe(dto);
}
