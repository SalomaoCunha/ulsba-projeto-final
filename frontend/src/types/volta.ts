// Ciclo de vida de uma volta: RASCUNHO (criada, ainda não confirmada) -> CONFIRMADA
// ("Agendada" na UI) -> EM_CURSO -> CONCLUIDA, com CANCELADA possível em qualquer ponto.
// Não é possível saltar etapas (ver comentário em confirmarVolta, no voltaService).
export type EstadoVolta = 'RASCUNHO' | 'CONFIRMADA' | 'EM_CURSO' | 'CONCLUIDA' | 'CANCELADA';
// Ciclo de vida de uma visita individual dentro de uma volta.
export type EstadoVisita = 'PENDENTE' | 'PLANEADA' | 'EM_CURSO' | 'CONCLUIDA' | 'CANCELADA';

// Volta: o trajeto de uma equipa/viatura num dia, visitando um conjunto de utentes.
// Os horários "Previsto" são calculados antecipadamente; os "Real" são preenchidos
// pela equipa no terreno (ver registarHorariosReaisVolta).
export interface Volta {
  id: number;
  data: string;
  designacao: string | null;
  estado: EstadoVolta;
  equipaId: number | null;
  equipaCodigo: string | null;
  viaturaId: number | null;
  viaturaMatricula: string | null;
  partidaPrevista: string | null;
  regressoPrevisto: string | null;
  partidaReal?: string | null;
  regressoReal?: string | null;
  podeRegistarHorarios?: boolean;
  podeRegistarOcorrencias?: boolean;
  podeConcluir?: boolean;
}

// Filtros para listar voltas (ver getVoltas); dataInicio/dataFim são obrigatórios.
export interface FiltrosVoltas {
  dataInicio: string; // 'yyyy-MM-dd'
  dataFim: string;
  equipaId?: number;
  viaturaId?: number;
  profissionalId?: number;
  estado?: EstadoVolta;
}

// Linha "plana" da agenda de visitas, juntando dados da visita, da volta e do utente
// numa única estrutura — mais leve que VisitaDetalhe/ParagemDetalhe, usada em listagens.
export interface VisitaAgenda {
  visitaId: number;
  voltaId: number;
  dataVolta: string;
  voltaEstado: EstadoVolta;
  utenteId: number;
  utenteNome: string;
  utenteNumero: string;
  visitaEstado: EstadoVisita;
  podeRegistarOcorrencias?: boolean;
  podeRegistarHorarios?: boolean;
  inicioPrevisto: string | null;
  fimPrevisto: string | null;
  inicioReal: string | null;
  fimReal: string | null;
  equipaCodigo: string | null;
  viaturaMatricula: string | null;
  localNome: string | null;
  localMorada: string | null;
  localLocalidade?: string | null;
}

// Filtros para listar a agenda de visitas (ver getVisitasAgenda).
export interface FiltrosVisitasAgenda {
  dataInicio: string;
  dataFim: string;
  utenteId?: number;
  equipaId?: number;
  viaturaId?: number;
  profissionalId?: number;
  estado?: EstadoVisita;
}

// Dados necessários para criar uma volta: data, equipa/viatura a atribuir e os
// utentes a visitar (o backend calcula a ordem das paragens e os horários estimados).
export interface VoltaCriar {
  data: string;
  equipaId: number;
  viaturaId: number;
  utenteIds: number[];
  horaPartida: string;
  // Omitido quando não há tempos de deslocação: o backend gera os horários.
  horariosVisitas?: HorarioVisitaVoltaCriar[];
}

// Novos dados de uma volta ainda por começar (ver reagendarVolta).
export interface VoltaReagendar {
  data: string;
  horaPartida: string;
  equipaId: number;
  viaturaId: number;
}

export interface HorarioVisitaVoltaCriar {
  utenteId: number;
  inicio: string;
  fim: string;
}

// Horas locais "HH:MM" do dia da volta.
export interface HorarioVisitaPrevisao {
  utenteId: number;
  paragemOrdem: number;
  inicio: string;
  fim: string;
}

// Os campos da rota vêm a null quando não há rota por estrada (ORS
// indisponível ou local sem coordenadas): os horários vêm então seguidos.
export interface PrevisaoHorariosVolta {
  distanciaKm: number | null;
  geometria: [number, number][] | null;
  temposViagemMin: number[] | null;
  horariosVisitas: HorarioVisitaPrevisao[];
  regressoPrevisto: string;
  // Limites (min) que o backend aplica à duração de cada visita editada.
  duracaoVisitaMin: number;
  duracaoVisitaMax: number;
}

// Visita a um utente dentro de uma paragem do detalhe de uma volta, com horários
// previstos/reais e dados de urgência (usados para destacar visualmente o utente).
export interface VisitaDetalhe {
  visitaId: number;
  utenteId: number;
  utenteNome: string;
  visitaEstado: string;
  podeRegistarOcorrencias?: boolean;
  podeRegistarHorarios?: boolean;
  inicioPrevisto: string | null;
  fimPrevisto: string | null;
  duracaoEstimadaMin?: number | null;
  inicioReal: string | null;
  fimReal: string | null;
  // Hora mínima aceite para o início real (fim da visita anterior ou saída
  // real + deslocação estimada, com margem); null = sem limite conhecido.
  inicioRealMinimo?: string | null;
  fimRealMaximo?: string | null;
  duracaoRealMin?: number | null;
  urgenciaDesignacao: string | null;
  urgenciaCor: string | null;
  // Ordem clínica do nível de urgência (1 = mais urgente).
  urgenciaOrdem?: number | null;
  // Fim da última visita concluída ao utente; null = sem visitas.
  ultimaVisita?: string | null;
}

// Paragem (local físico) do percurso de uma volta; pode ter mais do que uma visita
// (ex.: dois utentes no mesmo local). "distanciaDesdeAnteriorKm" é a distância desde a paragem anterior.
export interface ParagemDetalhe {
  ordem: number;
  localNome: string | null;
  localMorada: string;
  localLocalidade?: string | null;
  lat: number | null;
  lng: number | null;
  distanciaDesdeAnteriorKm?: number | null;
  visitas: VisitaDetalhe[];
}

// Resumo calculado de uma volta: durações previstas vs. reais, distância percorrida
// e alertas sobre o cumprimento do horário-limite de regresso à base (Beja).
export interface ResumoVolta {
  duracaoPrevistaVoltaMin: number | null;
  duracaoRealVoltaMin: number | null;
  duracaoPrevistaVisitasMin: number;
  duracaoRealVisitasMin: number | null;
  tempoDeslocacaoPrevistoMin: number | null;
  atrasoSaidaMin: number;
  distanciaParagensSomaKm: number | null;
  horaLimiteRegressoBeja: string;
  comprometeRegressoBeja: boolean;
  excessoRegressoBejaMin: number;
  avisoRegressoBeja: string | null;
  alertasCoerencia: string[];
}

// Detalhe completo de uma volta: inclui as paragens com as respetivas visitas e,
// quando disponível, o resumo calculado (resumo é opcional porque pode não vir da API).
export interface VoltaDetalhe extends Volta {
  motivoCancelamento: string | null;
  distanciaEstimadaKm: number | null;
  distanciaRealKm: number | null;
  paragens: ParagemDetalhe[];
  // Percurso por estrada gravado (Base -> paragens -> Base), em [lat, lng].
  percurso: [number, number][] | null;
  // Hora mínima aceite para o regresso real (fim da última visita +
  // deslocação até Beja, com margem); null = sem limite conhecido.
  regressoRealMinimo?: string | null;
  partidaRealMaxima?: string | null;
  resumo?: ResumoVolta;
}