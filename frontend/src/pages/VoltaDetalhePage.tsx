import { useState, useEffect } from 'react';
import { flushSync } from 'react-dom';
import { useParams, useNavigate } from 'react-router-dom';
import type { Ocorrencia } from '../types/ocorrencia';
import type { VoltaDetalhe, VisitaDetalhe } from '../types/volta';
import { getOcorrencias } from '../services/ocorrenciaService';
import {
  getVoltaDetalhe,
  registarHorariosReaisVisita,
  registarHorariosReaisVolta,
  preverHorariosReaisVolta,
  preverHorariosReaisVisita,
  type PrevisaoRecalculoHorarios,
  confirmarVolta,
  concluirVolta,
  cancelarVisita,
  cancelarVolta,
} from '../services/voltaService';
import { LABEL_ESTADO_VOLTA, COR_ESTADO_VOLTA } from '../config/estadoVolta';
import { LABEL_ESTADO_VISITA, COR_ESTADO_VISITA } from '../config/estadoVisita';
import EcraCarregamento from '../components/EcraCarregamento';
import MapaPercursoVolta from '../components/MapaPercursoVolta';
import ModalConfirmacao from '../components/ModalConfirmacao';
import ModalPrevisaoHorarios from '../components/ModalPrevisaoHorarios';
import ModalAjustarRegresso from '../components/ModalAjustarRegresso';
import ModalReagendarVolta from '../components/ModalReagendarVolta';
import FolhaVolta from '../components/FolhaVolta';
import ErroCarregamento from '../components/ErroCarregamento';
import OcorrenciasVisita from '../components/OcorrenciasVisita';
import { formatarHora } from '../utils/formatarHora';
import { erroLimite, maisCedo, maisTarde, type LimiteHora } from '../utils/limitesHorariosReais';
import { formatarLocal } from '@/utils/formatarLocal';
import { capitalizar } from '../utils/capitalizar';
import { corDoTexto } from '../utils/corDoTexto';
import { mensagemErro as mensagemErroDe } from '../utils/mensagemErro';

// Uma visita da volta "achatada" (deixa de estar agrupada por paragem) e
// enriquecida com a informação da paragem a que pertence — usada para
// construir a lista plana de visitas mostrada na coluna 1.
interface VisitaComLocal extends VisitaDetalhe {
  // Posição da paragem na volta, a mesma do marcador no mapa.
  paragemNumero: number;
  localNome: string | null;
  localMorada: string;
  localLocalidade?: string | null;
}

type DadosRecalculoPendente =
  | { tipo: 'volta'; voltaId: number; partidaReal: string | null; regressoReal: string | null; tokenPrevisao: string }
  | { tipo: 'visita'; voltaId: number; visitaId: number; inicioReal: string | null; fimReal: string | null; utenteNome: string; tokenPrevisao: string };

// Extrai só a parte HH:MM de uma data/hora ISO, para preencher um input
// type="time". Devolve '' se a data for nula/inválida (ex.: horário real
// ainda não registado).
function extrairHoraInput(iso?: string | null): string {
  if (!iso) return '';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '';
  const h = String(data.getHours()).padStart(2, '0');
  const m = String(data.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

// Combina a data da volta (yyyy-MM-dd) com uma hora HH:MM vinda de um input,
// devolvendo a data/hora completa em ISO (hora local do browser, convertida
// para UTC pelo toISOString). Devolve null se a hora estiver vazia ou for
// inválida, para distinguir "campo não preenchido" de uma hora real.
function montarIsoLocal(dataVolta: string, horaHHMM: string): string | null {
  if (!horaHHMM.trim()) return null;
  const dt = new Date(`${dataVolta}T${horaHHMM}:00`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

// Formata uma duração em minutos como "Xh Ym" (omite as horas quando são 0,
// omite os minutos quando são 0 e há horas). Devolve "—" quando não há dado.
function formatarDuracao(minutos?: number | null): string {
  if (minutos === null || minutos === undefined) return '—';
  const horas = Math.floor(minutos / 60);
  const mins = Math.round(minutos % 60);
  if (horas <= 0) return `${mins} min`;
  return mins > 0 ? `${horas}h ${mins}m` : `${horas}h`;
}

// Página de detalhe de uma volta: mostra o percurso planeado (paragens e
// visitas), o estado da volta no ciclo de vida RASCUNHO → CONFIRMADA →
// CONCLUIDA (ou CANCELADA), permite confirmar/concluir a volta, registar os
// horários reais (da volta e de cada visita — com propagação automática de
// atrasos para as visitas seguintes), cancelar visitas individuais (com
// motivo obrigatório — RF29) e consultar as ocorrências registadas.
const VoltaDetalhePage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [volta, setVolta] = useState<VoltaDetalhe | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erroCarregarVolta, setErroCarregarVolta] = useState<string | null>(null);
  // Muda para repetir o pedido (botão "Tentar novamente").
  const [tentativa, setTentativa] = useState(0);
  const [visitaSelecionadaId, setVisitaSelecionadaId] = useState<number | null>(null);

  // Inputs de horários reais da volta
  const [partidaRealHora, setPartidaRealHora] = useState('');
  const [regressoRealHora, setRegressoRealHora] = useState('');
  const [aGuardarVolta, setAGuardarVolta] = useState(false);

  // Inputs de horários reais da visita selecionada
  const [visitaInicioRealHora, setVisitaInicioRealHora] = useState('');
  const [visitaFimRealHora, setVisitaFimRealHora] = useState('');
  const [aGuardarVisita, setAGuardarVisita] = useState(false);

  const [mensagemErro, setMensagemErro] = useState<string | null>(null);
  const [mensagemSucesso, setMensagemSucesso] = useState<string | null>(null);
  const [aAtualizarEstado, setAAtualizarEstado] = useState(false);
  const [recalculoPendente, setRecalculoPendente] = useState<{ proposta: PrevisaoRecalculoHorarios; dados: DadosRecalculoPendente } | null>(null);
  const [aConfirmarRecalculo, setAConfirmarRecalculo] = useState(false);

  // Cancelar visita (exige motivo — RF29)
  const [visitaParaCancelar, setVisitaParaCancelar] = useState<VisitaComLocal | null>(null);
  const [motivoCancelamento, setMotivoCancelamento] = useState('');
  const [aCancelarVisita, setACancelarVisita] = useState(false);

  // Cancelar a volta inteira (exige motivo) e reagendá-la.
  const [cancelarVoltaAberto, setCancelarVoltaAberto] = useState(false);
  const [motivoVolta, setMotivoVolta] = useState('');
  const [aCancelarVolta, setACancelarVolta] = useState(false);
  const [reagendarAberto, setReagendarAberto] = useState(false);
  const [concluirAberto, setConcluirAberto] = useState(false);

  // Ocorrências da volta e das visitas, para a folha impressa.
  const [ocorrenciasFolha, setOcorrenciasFolha] = useState<Ocorrencia[]>([]);
  const [aPrepararFolha, setAPrepararFolha] = useState(false);

  // Modal para retirar visitas quando o regresso a Beja fica comprometido.
  const [ajustarRegressoAberto, setAjustarRegressoAberto] = useState(false);

  // Carrega o detalhe completo da volta pelo id da rota. Ao chegar, inicializa
  // os inputs de horário real da volta a partir dos valores já guardados e
  // seleciona por omissão a primeira visita da primeira paragem.
  useEffect(() => {
    let cancelado = false;
    getVoltaDetalhe(Number(id))
      .then((dados) => {
        if (cancelado) return;
        setErroCarregarVolta(null);
        setVolta(dados);
        setPartidaRealHora(extrairHoraInput(dados.partidaReal));
        setRegressoRealHora(extrairHoraInput(dados.regressoReal));
        const primeira = dados.paragens[0]?.visitas[0];
        setVisitaSelecionadaId(primeira ? primeira.visitaId : null);
      })
      .catch((erro) => {
        if (cancelado) return;
        console.error('Falha ao carregar volta', erro);
        setErroCarregarVolta(
          erro instanceof Error ? erro.message : 'Não foi possível carregar a volta.',
        );
      })
      .finally(() => {
        if (!cancelado) setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [id, tentativa]);

  // "Achata" a estrutura paragens → visitas numa lista única de visitas, cada
  // uma já com a informação da sua paragem anexada — mais simples de percorrer
  // na coluna 1 (lista) e para encontrar a visita selecionada.
  const visitas: VisitaComLocal[] = volta
    ? volta.paragens.flatMap((paragem, indice) =>
        paragem.visitas.map((visita) => ({
          ...visita,
          paragemNumero: indice + 1,
          localNome: paragem.localNome,
          localMorada: paragem.localMorada,
          localLocalidade: paragem.localLocalidade,
        })),
      )
    : [];

  // Com o regresso real já registado, visitas que não foram feitas nem
  // canceladas ficaram por fazer: avisa-se (sem bloquear), porque a equipa
  // pode ter regressado de propósito e essas visitas têm de ser tratadas.
  const visitasPorFazer = volta?.regressoReal
    ? visitas.filter((v) => v.visitaEstado !== 'CONCLUIDA' && v.visitaEstado !== 'CANCELADA')
    : [];

  // Objeto completo da visita atualmente selecionada na coluna 1 (ou null se
  // a lista ainda estiver vazia).
  const visitaSelecionada = visitas.find((v) => v.visitaId === visitaSelecionadaId) ?? null;

  // Ajusta os campos de hora real quando a visita selecionada muda — durante o
  // render (não num useEffect), como o React recomenda para "adjusting state
  // when a prop changes", para não disparar um ciclo extra de render.
  // A chave inclui o id da visita e os próprios horários reais (não só o id)
  // porque "volta" é substituída por um novo objeto sempre que se regista um
  // horário — sem incluir inicioReal/fimReal na chave, guardar o horário da
  // visita selecionada não faria os inputs refletir o valor recém-guardado.
  const chaveHoras = visitaSelecionada
    ? `${visitaSelecionada.visitaId}:${visitaSelecionada.inicioReal ?? ''}:${visitaSelecionada.fimReal ?? ''}`
    : '';
  const [chaveHorasAplicada, setChaveHorasAplicada] = useState('');
  if (chaveHoras !== chaveHorasAplicada) {
    setChaveHorasAplicada(chaveHoras);
    setVisitaInicioRealHora(visitaSelecionada ? extrairHoraInput(visitaSelecionada.inicioReal) : '');
    setVisitaFimRealHora(visitaSelecionada ? extrairHoraInput(visitaSelecionada.fimReal) : '');
  }

  // Limites dos campos de hora real, para não deixar escolher horas que o
  // backend iria recusar. Os mínimos de deslocação vêm do backend; aqui
  // juntam-se as regras de coerência entre a volta e as visitas.
  const visitasAtivas = visitas.filter((v) => v.visitaEstado !== 'CANCELADA');
  const partidaGuardada = extrairHoraInput(volta?.partidaReal);
  const regressoGuardado = extrairHoraInput(volta?.regressoReal);
  // A saída tem de dar tempo para chegar à primeira visita já começada; o regresso não pode
  // ser antes do fim de uma visita nem da deslocação desde a última até Beja.
  const limitePartida: LimiteHora = {
    min: '',
    max: maisCedo(extrairHoraInput(volta?.partidaRealMaxima), ...visitasAtivas.map((v) => extrairHoraInput(v.inicioReal))),
  };
  const limiteRegresso: LimiteHora = {
    min: maisTarde(
      partidaRealHora,
      extrairHoraInput(volta?.regressoRealMinimo),
      ...visitasAtivas.map((v) => extrairHoraInput(v.fimReal)),
    ),
    max: '',
  };
  // A visita tem de ficar entre a saída e o regresso reais guardados; o início
  // respeita ainda a deslocação desde a visita anterior (ou desde a Base).
  const limiteInicioVisita: LimiteHora = {
    min: maisTarde(partidaGuardada, extrairHoraInput(visitaSelecionada?.inicioRealMinimo)),
    max: regressoGuardado,
  };
  // Ao corrigir uma visita já concluída, a seguinte pode já ter começado: o fim
  // tem de deixar tempo para a viagem até lá.
  const visitasDepois = visitasAtivas.slice(visitasAtivas.findIndex((v) => v.visitaId === visitaSelecionadaId) + 1);
  const limiteFimVisita: LimiteHora = {
    min: maisTarde(limiteInicioVisita.min, visitaInicioRealHora),
    max: maisCedo(regressoGuardado, extrairHoraInput(visitaSelecionada?.fimRealMaximo), ...visitasDepois.map((v) => extrairHoraInput(v.inicioReal))),
  };
  // Uma hora já gravada que não muda não se volta a julgar (o servidor faz o mesmo).
  const erroPartida = partidaRealHora === partidaGuardada ? null : erroLimite(partidaRealHora, limitePartida);
  const erroRegresso = erroLimite(regressoRealHora, limiteRegresso);
  const erroInicioVisita = erroLimite(visitaInicioRealHora, limiteInicioVisita);
  const erroFimVisita = visitaFimRealHora === extrairHoraInput(visitaSelecionada?.fimReal) && visitaFimRealHora > visitaInicioRealHora
    ? null
    : erroLimite(visitaFimRealHora, limiteFimVisita);
  // Sem a saída real registada, começar antes da saída prevista pode ser
  // engano ou a equipa ter saído mais cedo: avisa, mas deixa gravar.
  const partidaPrevistaHora = extrairHoraInput(volta?.partidaPrevista);
  const avisoInicioCedo = !partidaGuardada && visitaInicioRealHora && partidaPrevistaHora && visitaInicioRealHora < partidaPrevistaHora
    ? `A saída da Base estava prevista para as ${partidaPrevistaHora}. Confirme a hora de início ou registe a saída real.`
    : null;

  // Regista a hora real de saída e/ou de regresso da volta. Pelo menos uma
  // das duas tem de estar preenchida. O backend recalcula automaticamente os
  // horários previstos das visitas seguintes e do regresso quando a saída
  // real é mais tarde do que a prevista (ver mensagem de sucesso abaixo).
  const handleGuardarHorariosVolta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!volta?.podeRegistarHorarios) return;
    setMensagemErro(null);
    setMensagemSucesso(null);

    const partidaIso = montarIsoLocal(volta.data, partidaRealHora);
    const regressoIso = montarIsoLocal(volta.data, regressoRealHora);

    if (!partidaIso && !regressoIso) {
      setMensagemErro('Indique a hora de saída real ou de regresso real.');
      return;
    }

    setAGuardarVolta(true);
    try {
      const proposta = await preverHorariosReaisVolta(volta.id, { partidaReal: partidaIso, regressoReal: regressoIso });
      setRecalculoPendente({ proposta, dados: { tipo: 'volta', voltaId: volta.id, partidaReal: partidaIso, regressoReal: regressoIso, tokenPrevisao: proposta.token_previsao } });
    } catch (erro) {
      setMensagemErro(erro instanceof Error ? erro.message : 'Não foi possível guardar os horários da volta.');
    } finally {
      setAGuardarVolta(false);
    }
  };

  // Regista a hora real de início e/ou fim da visita selecionada. Tal como
  // nos horários da volta, um atraso real propaga-se às visitas seguintes e
  // ao regresso previsto — por isso a volta inteira é substituída pela
  // resposta do backend, não só a visita alterada.
  const handleGuardarHorariosVisita = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!volta || !visitaSelecionada?.podeRegistarHorarios) return;
    setMensagemErro(null);
    setMensagemSucesso(null);

    const inicioIso = montarIsoLocal(volta.data, visitaInicioRealHora);
    const fimIso = montarIsoLocal(volta.data, visitaFimRealHora);

    if (!inicioIso && !fimIso) {
      setMensagemErro('Indique o início real ou o fim real da visita.');
      return;
    }

    setAGuardarVisita(true);
    try {
      const proposta = await preverHorariosReaisVisita(volta.id, visitaSelecionada.visitaId, { inicioReal: inicioIso, fimReal: fimIso });
      setRecalculoPendente({ proposta, dados: { tipo: 'visita', voltaId: volta.id, visitaId: visitaSelecionada.visitaId, inicioReal: inicioIso, fimReal: fimIso, utenteNome: visitaSelecionada.utenteNome, tokenPrevisao: proposta.token_previsao } });
    } catch (erro) {
      setMensagemErro(erro instanceof Error ? erro.message : 'Não foi possível guardar os horários da visita.');
    } finally {
      setAGuardarVisita(false);
    }
  };

  const confirmarRecalculoHorarios = async () => {
    if (!recalculoPendente) return;
    setAConfirmarRecalculo(true);
    setMensagemErro(null);
    setMensagemSucesso(null);
    try {
      const { dados } = recalculoPendente;
      const atualizada = dados.tipo === 'volta'
        ? await registarHorariosReaisVolta(dados.voltaId, { partidaReal: dados.partidaReal, regressoReal: dados.regressoReal, tokenPrevisao: dados.tokenPrevisao })
        : await registarHorariosReaisVisita(dados.voltaId, dados.visitaId, { inicioReal: dados.inicioReal, fimReal: dados.fimReal, tokenPrevisao: dados.tokenPrevisao });
      setVolta(atualizada);
      if (dados.tipo === 'volta') {
        setPartidaRealHora(extrairHoraInput(atualizada.partidaReal));
        setRegressoRealHora(extrairHoraInput(atualizada.regressoReal));
        setMensagemSucesso(atualizada.resumo && atualizada.resumo.atrasoSaidaMin > 0
          ? `Saída real registada (+${formatarDuracao(atualizada.resumo.atrasoSaidaMin)}). Horários seguintes e regresso recalculados.`
          : 'Horários reais da volta guardados com sucesso.');
      } else {
        setMensagemSucesso(`Horários reais de ${dados.utenteNome} guardados e recálculo confirmado.`);
      }
    } catch (erro) {
      setMensagemErro(erro instanceof Error ? erro.message : 'Não foi possível guardar os horários.');
    } finally {
      setAConfirmarRecalculo(false);
      setRecalculoPendente(null);
    }
  };

  // Avança a volta de RASCUNHO para CONFIRMADA. Só aparece o botão
  // correspondente (ver JSX mais abaixo) enquanto a volta está em RASCUNHO.
  const handleConfirmarVolta = async () => {
    if (!volta) return;
    setMensagemErro(null);
    setMensagemSucesso(null);
    setAAtualizarEstado(true);
    try {
      const atualizada = await confirmarVolta(volta.id);
      setVolta(atualizada);
      setMensagemSucesso('Volta confirmada com sucesso.');
    } catch (erro) {
      setMensagemErro(erro instanceof Error ? erro.message : 'Não foi possível confirmar a volta.');
    } finally {
      setAAtualizarEstado(false);
    }
  };

  // Marca a volta como CONCLUIDA (fim do ciclo de vida, a par de CANCELADA).
  // O backend só permite concluir depois de registar as visitas realizadas
  // ou cancelar as não realizadas. Não inventa horários reais.
  const handleConcluirVolta = async () => {
    if (!volta) return;
    setMensagemErro(null);
    setMensagemSucesso(null);
    setAAtualizarEstado(true);
    try {
      const atualizada = await concluirVolta(volta.id);
      setVolta(atualizada);
      setMensagemSucesso('Volta marcada como concluída.');
    } catch (erro) {
      setMensagemErro(erro instanceof Error ? erro.message : 'Não foi possível concluir a volta.');
    } finally {
      setAAtualizarEstado(false);
      setConcluirAberto(false);
    }
  };

  const handleCancelarVolta = async () => {
    if (!volta || !motivoVolta.trim()) return;
    setMensagemErro(null);
    setMensagemSucesso(null);
    setACancelarVolta(true);
    try {
      setVolta(await cancelarVolta(volta.id, motivoVolta.trim()));
      setMensagemSucesso('Volta cancelada.');
      setMotivoVolta('');
    } catch (erro) {
      setMensagemErro(mensagemErroDe(erro, 'Não foi possível cancelar a volta.'));
    } finally {
      setACancelarVolta(false);
      setCancelarVoltaAberto(false);
    }
  };

  // Pede as ocorrências na altura (podem ter sido registadas entretanto) e só
  // depois abre a janela de impressão, já com a folha completa no ecrã.
  const handleImprimir = async () => {
    if (!volta) return;
    setMensagemErro(null);
    setAPrepararFolha(true);
    try {
      const ocorrencias = await getOcorrencias({ voltaId: volta.id, incluirVisitas: true });
      flushSync(() => {
        setOcorrenciasFolha(ocorrencias);
        setAPrepararFolha(false);
      });
      window.print();
    } catch (erro) {
      setAPrepararFolha(false);
      setMensagemErro(mensagemErroDe(erro, 'Não foi possível preparar a impressão.'));
    }
  };

  // Cancela a visita selecionada no modal de confirmação. O motivo é
  // obrigatório (RF29) — o próprio botão de confirmar no modal fica
  // desativado enquanto o campo de motivo estiver vazio (ver
  // confirmarDesabilitado no JSX do ModalConfirmacao), mas a verificação
  // repete-se aqui como salvaguarda.
  const handleCancelarVisita = async () => {
    if (!volta || !visitaParaCancelar || !motivoCancelamento.trim()) return;
    setMensagemErro(null);
    setMensagemSucesso(null);
    setACancelarVisita(true);
    try {
      const atualizada = await cancelarVisita(volta.id, visitaParaCancelar.visitaId, motivoCancelamento.trim());
      setVolta(atualizada);
      setMensagemSucesso(`Visita de ${visitaParaCancelar.utenteNome} cancelada.`);
      setVisitaParaCancelar(null);
      setMotivoCancelamento('');
    } catch (erro) {
      setMensagemErro(erro instanceof Error ? erro.message : 'Não foi possível cancelar a visita.');
    } finally {
      setACancelarVisita(false);
    }
  };

  if (carregando) {
    return <EcraCarregamento mensagem="A carregar volta..." />;
  }

  if (erroCarregarVolta) {
    return (
      <ErroCarregamento
        titulo="Não foi possível carregar a volta."
        detalhe={erroCarregarVolta}
        onTentarNovamente={() => {
          setCarregando(true);
          setErroCarregarVolta(null);
          setTentativa((atual) => atual + 1);
        }}
      />
    );
  }

  if (!volta) {
    return <div>Volta não encontrada.</div>;
  }

  const resumo = volta.resumo;
  const temVisitasIniciadas = visitasAtivas.some((v) => v.visitaEstado === 'EM_CURSO' || v.visitaEstado === 'CONCLUIDA');
  // O que falta registar antes de fechar. Visitas por fazer impedem o fecho; a
  // saída e o regresso só avisam, mas depois já não se podem registar.
  const visitasPorFechar = visitasAtivas.filter((v) => v.visitaEstado !== 'CONCLUIDA');
  const horasEmFalta = [!volta.partidaReal && 'a saída real', !volta.regressoReal && 'o regresso real'].filter(Boolean).join(' e ');
  const podeReagendar = ['RASCUNHO', 'CONFIRMADA'].includes(volta.estado) && !volta.partidaReal && !temVisitasIniciadas;
  const podeCancelar = ['RASCUNHO', 'CONFIRMADA', 'EM_CURSO'].includes(volta.estado) && !temVisitasIniciadas;
  // Mostra a distância mais fiável disponível, por ordem de preferência:
  // real (registada) > estimada (planeamento) > soma das distâncias entre
  // paragens (cálculo de recurso), ou null se nenhuma estiver disponível.
  const distanciaMostrada = volta.distanciaRealKm ?? volta.distanciaEstimadaKm ?? resumo?.distanciaParagensSomaKm ?? null;

  // Legenda de cores de prioridade/urgência mostrada junto ao mapa — usa um
  // Map para eliminar duplicados (várias visitas podem partilhar a mesma
  // urgência) mantendo só um par designação/cor por urgência distinta.
  const legendaPrioridades = Array.from(
    new Map(
      visitas
        .filter((v) => v.urgenciaCor && v.urgenciaDesignacao)
        .map((v) => [v.urgenciaDesignacao, v.urgenciaCor as string]),
    ).entries(),
  );

  return (
    <>
    <FolhaVolta volta={volta} ocorrencias={ocorrenciasFolha} />
    <div className="h-100 d-flex flex-column align-items-center overflow-auto py-2 py-md-3 d-print-none">
      <div className="card shadow border-0 w-100 ulsba-volta-caixa">
        {/* Cabeçalho */}
        <div className="card-header bg-white border-bottom p-3">
          <div className="d-flex justify-content-between align-items-start gap-3">
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <h1 className="h5 fw-bold text-dark mb-0">
                {volta.designacao ?? `Volta #${volta.id}`}
              </h1>
              <span
                className="badge px-3 py-2 rounded-pill"
                style={{ backgroundColor: COR_ESTADO_VOLTA[volta.estado] }}
              >
                {LABEL_ESTADO_VOLTA[volta.estado]}
              </span>
            </div>

            <div className="d-flex align-items-center gap-2 flex-shrink-0">
              {volta.podeConcluir && (
                <button
                  className="btn btn-sm btn-success"
                  aria-label="Marcar volta como feita"
                  onClick={() => setConcluirAberto(true)}
                  disabled={aAtualizarEstado}
                  title="Conclui a volta apenas depois de registar os horários reais das visitas ou cancelar as não realizadas"
                >
                  <i className="bi bi-flag-fill"></i>
                  <span className="d-none d-sm-inline"> {aAtualizarEstado ? 'A concluir...' : 'Marcar como feita'}</span>
                </button>
              )}
              {podeReagendar && (
                <button className="btn btn-sm btn-outline-secondary" aria-label="Reagendar volta" title="Reagendar volta" onClick={() => setReagendarAberto(true)}>
                  <i className="bi bi-calendar2-week" aria-hidden="true"></i>
                  <span className="d-none d-lg-inline"> Reagendar</span>
                </button>
              )}
              {podeCancelar && (
                <button className="btn btn-sm btn-outline-danger" aria-label="Cancelar volta" title="Cancelar volta" onClick={() => setCancelarVoltaAberto(true)}>
                  <i className="bi bi-calendar2-x" aria-hidden="true"></i>
                  <span className="d-none d-lg-inline"> Cancelar volta</span>
                </button>
              )}
              <button className="btn btn-sm btn-outline-secondary" aria-label="Imprimir relatório" title="Imprimir relatório" onClick={handleImprimir} disabled={aPrepararFolha}>
                <i className="bi bi-printer" aria-hidden="true"></i>
                <span className="d-none d-lg-inline"> {aPrepararFolha ? 'A preparar...' : 'Imprimir'}</span>
              </button>
              <button
                className="btn btn-sm btn-light rounded-circle d-flex align-items-center justify-content-center"
                style={{ width: '32px', height: '32px' }}
                title="Voltar ao calendário"
                aria-label="Voltar ao calendário"
                onClick={() => navigate('/agenda')}
              >
                <i className="bi bi-x-lg"></i>
              </button>
            </div>
          </div>

          <p className="text-muted small mb-3">
            {capitalizar(new Date(volta.data).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' }))}
          </p>

          {/* Uma volta nova nasce em rascunho: o passo seguinte tem de se ver logo. */}
          {volta.estado === 'RASCUNHO' && (
            <div className="alert alert-primary d-flex flex-wrap align-items-center justify-content-between gap-2 py-2 px-3 mb-3">
              <span className="small">
                <strong>Volta em rascunho.</strong> Reveja as visitas e confirme para ficar agendada.
              </span>
              <button type="button" className="btn btn-primary" onClick={handleConfirmarVolta} disabled={aAtualizarEstado}>
                <i className="bi bi-check2-square me-1" aria-hidden="true"></i>
                {aAtualizarEstado ? 'A confirmar...' : 'Confirmar volta'}
              </button>
            </div>
          )}

          {volta.estado === 'CANCELADA' && volta.motivoCancelamento && (
            <div className="alert alert-secondary py-2 px-3 small mb-3">
              <strong>Volta cancelada:</strong> {volta.motivoCancelamento}
            </div>
          )}

          {/* Aviso de regresso a Beja (aviso, não bloqueio) */}
          {resumo?.comprometeRegressoBeja && resumo.avisoRegressoBeja && (
            <div className="alert alert-warning d-flex align-items-center gap-2 py-2 px-3 small mb-3" role="alert">
              <i className="bi bi-exclamation-triangle-fill fs-6 flex-shrink-0"></i>
              <div className="flex-grow-1">
                <strong>Regresso a Beja comprometido:</strong> {resumo.avisoRegressoBeja}
              </div>
              {['RASCUNHO', 'CONFIRMADA', 'EM_CURSO'].includes(volta.estado) && (
                <button
                  type="button"
                  className="btn btn-warning btn-sm flex-shrink-0"
                  onClick={() => setAjustarRegressoAberto(true)}
                >
                  <i className="bi bi-sliders me-1"></i>
                  Ajustar visitas
                </button>
              )}
            </div>
          )}

          {/* Regresso real registado com visitas por fazer (aviso, não bloqueio) */}
          {visitasPorFazer.length > 0 && (
            <div className="alert alert-warning d-flex align-items-center gap-2 py-2 px-3 small mb-3" role="alert">
              <i className="bi bi-exclamation-triangle-fill fs-6 flex-shrink-0"></i>
              <div className="flex-grow-1">
                <strong>Regresso registado com visitas por fazer:</strong>{' '}
                {visitasPorFazer.map((v) => v.utenteNome).join(', ')}.{' '}
                Registe os horários reais destas visitas ou retire-as da volta (ficam pendentes para outro dia).
              </div>
              {['CONFIRMADA', 'EM_CURSO'].includes(volta.estado) && (
                <button
                  type="button"
                  className="btn btn-warning btn-sm flex-shrink-0"
                  onClick={() => setAjustarRegressoAberto(true)}
                >
                  <i className="bi bi-sliders me-1"></i>
                  Ajustar visitas
                </button>
              )}
            </div>
          )}

          {/* Alertas de coerência de horários ou distâncias */}
          {resumo && resumo.alertasCoerencia.length > 0 && (
            <div className="alert alert-danger py-2 px-3 small mb-3" role="alert">
              <div className="fw-semibold mb-1">
                <i className="bi bi-shield-exclamation me-1"></i>
                Incoerências detetadas nos horários ou totais da volta:
              </div>
              <ul className="mb-0 ps-3">
                {resumo.alertasCoerencia.map((alerta, idx) => (
                  <li key={idx}>{alerta}</li>
                ))}
              </ul>
            </div>
          )}

          {mensagemErro && (
            <div className="alert alert-danger py-2 px-3 small mb-3 d-flex justify-content-between align-items-center" role="alert">
              <span>{mensagemErro}</span>
              <button type="button" className="btn-close btn-sm" aria-label="Fechar" onClick={() => setMensagemErro(null)} />
            </div>
          )}

          {mensagemSucesso && (
            <div className="alert alert-success py-2 px-3 small mb-3 d-flex justify-content-between align-items-center" role="status">
              <span>{mensagemSucesso}</span>
              <button type="button" className="btn-close btn-sm" aria-label="Fechar" onClick={() => setMensagemSucesso(null)} />
            </div>
          )}

          {/* Indicadores e Totais Coerentes */}
          <div className="row g-3">
            <div className="col-6 col-md-3">
              <DetalheItem icon="bi-people" label="Equipa" valor={volta.equipaCodigo ? `Equipa ${volta.equipaCodigo}` : 'Sem equipa'} />
            </div>
            <div className="col-6 col-md-3">
              <DetalheItem icon="bi-truck" label="Viatura" valor={volta.viaturaMatricula ?? 'Sem viatura'} />
            </div>
            <div className="col-6 col-md-3">
              <DetalheItem
                icon="bi-clock"
                label="Horário previsto"
                valor={`${formatarHora(volta.partidaPrevista)} → ${formatarHora(volta.regressoPrevisto)}`}
              />
            </div>
            <div className="col-6 col-md-3">
              <DetalheItem
                icon="bi-signpost-2"
                label={volta.distanciaRealKm != null ? 'Distância real' : 'Distância por estrada'}
                valor={distanciaMostrada !== null ? `${distanciaMostrada} km` : 'Por calcular'}
              />
            </div>
            <div className="col-6 col-md-3">
              <DetalheItem
                icon="bi-hourglass-split"
                label="Duração prevista da volta"
                valor={formatarDuracao(resumo?.duracaoPrevistaVoltaMin)}
              />
            </div>
            <div className="col-6 col-md-3">
              <DetalheItem
                icon="bi-clipboard2-pulse"
                label="Tempo em visitas (prev. / real)"
                valor={`${formatarDuracao(resumo?.duracaoPrevistaVisitasMin)} / ${formatarDuracao(resumo?.duracaoRealVisitasMin)}`}
              />
            </div>
            <div className="col-6 col-md-3">
              <DetalheItem
                icon="bi-geo-alt"
                label="Deslocação estimada"
                // Tempo por estrada (OpenRouteService) guardado ao criar a
                // volta; "Por calcular" se o ORS estava indisponível na
                // criação (preencher com scripts/recalcular_deslocacoes.py).
                valor={
                  resumo?.tempoDeslocacaoPrevistoMin != null
                    ? formatarDuracao(resumo.tempoDeslocacaoPrevistoMin)
                    : 'Por calcular'
                }
              />
            </div>
            <div className="col-6 col-md-3">
              <DetalheItem
                icon="bi-flag"
                label="Limite regresso a Beja"
                valor={resumo?.horaLimiteRegressoBeja ?? '16:00'}
              />
            </div>
          </div>

          {/* Registo de Saída Real e Regresso Real da Volta — só faz sentido
              enquanto a volta ainda não está fechada; depois de concluída ou
              cancelada, os horários reais ficam decididos e mostram-se só como
              leitura mais acima. */}
          {volta.podeRegistarHorarios && (
            <form onSubmit={handleGuardarHorariosVolta} className="bg-light rounded-3 p-2 px-3 mt-3">
              <div className="row g-2 align-items-start">
                <div className="col-12 col-md-4">
                  <div className="small fw-semibold text-dark">
                    <i className="bi bi-stopwatch me-1 text-success"></i>
                    Registo real da volta
                  </div>
                  <div className="text-muted" style={{ fontSize: '0.72rem' }}>
                    Saída posterior à prevista ajusta automaticamente visitas e regresso.
                  </div>
                </div>
                <div className="col-6 col-md-3">
                  <label htmlFor="saida-real" className="form-label mb-1 text-muted" style={{ fontSize: '0.72rem' }}>Saída real</label>
                  <input
                    id="saida-real"
                    type="time"
                    className="form-control form-control-sm"
                    value={partidaRealHora}
                    min={limitePartida.min || undefined}
                    max={limitePartida.max || undefined}
                    onChange={(e) => setPartidaRealHora(e.target.value)}
                  />
                  <AjudaLimite erro={erroPartida} limite={limitePartida} />
                </div>
                <div className="col-6 col-md-3">
                  <label htmlFor="regresso-real" className="form-label mb-1 text-muted" style={{ fontSize: '0.72rem' }}>Regresso real</label>
                  <input
                    id="regresso-real"
                    type="time"
                    className="form-control form-control-sm"
                    value={regressoRealHora}
                    min={limiteRegresso.min || undefined}
                    max={limiteRegresso.max || undefined}
                    onChange={(e) => setRegressoRealHora(e.target.value)}
                  />
                  <AjudaLimite erro={erroRegresso} limite={limiteRegresso} />
                </div>
                <div className="col-12 col-md-2">
                  {/* Espaço da etiqueta dos campos, para o botão ficar à altura deles;
                      o texto de ajuda por baixo dos campos não mexe no alinhamento. */}
                  <div className="form-label mb-1 d-none d-md-block invisible" style={{ fontSize: '0.72rem' }} aria-hidden="true">&nbsp;</div>
                  <button
                    type="submit"
                    className="btn btn-success btn-sm w-100"
                    // Também desativado enquanto a gravação da visita está em
                    // curso: as duas chamadas substituem a volta inteira no
                    // estado a partir da sua própria resposta — submeter as
                    // duas ao mesmo tempo deixava o resultado dependente de
                    // qual resposta chegasse por último, podendo perder a
                    // outra alteração.
                    disabled={aGuardarVolta || aGuardarVisita || !!erroPartida || !!erroRegresso}
                  >
                    {aGuardarVolta ? 'A guardar...' : 'Atualizar'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Corpo: 3 colunas no desktop, empilhado em mobile */}
        <div className="card-body p-3">
          <div className="row g-3">
            {/* Coluna 1 — lista de visitas da volta, por ordem de paragem;
                clicar numa visita seleciona-a para a coluna 2 (detalhe). */}
            <div className="col-12 col-lg-4">
              <h6 className="fw-bold small text-uppercase text-muted mb-2">
                Visitas ({visitas.length})
              </h6>
              <div className="d-flex flex-column gap-2">
                {visitas.map((visita) => (
                  <button
                    key={visita.visitaId}
                    onClick={() => setVisitaSelecionadaId(visita.visitaId)}
                    className={`btn text-start p-2 rounded-3 border ${visita.visitaId === visitaSelecionadaId ? 'border-success bg-success bg-opacity-10' : 'border-light bg-white'}`}
                  >
                    <div className="d-flex align-items-start gap-2">
                      <span
                        className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0 fw-bold"
                        style={{ width: '28px', height: '28px', fontSize: '0.75rem', backgroundColor: visita.urgenciaCor ?? '#6c757d', color: corDoTexto(visita.urgenciaCor ?? '#6c757d') }}
                      >
                        {visita.paragemNumero}
                      </span>
                      <div className="flex-grow-1" style={{ minWidth: 0 }}>
                        <div className="fw-medium text-dark text-truncate">{visita.utenteNome}</div>
                        <div className="text-muted text-truncate" style={{ fontSize: '0.75rem' }}>
                          {formatarLocal(visita)}
                        </div>
                        <div className="d-flex align-items-center gap-2 mt-1 flex-wrap">
                          <span className="text-muted" style={{ fontSize: '0.75rem' }}>
                            {formatarHora(visita.inicioPrevisto)} → {formatarHora(visita.fimPrevisto)}
                          </span>
                          <span
                            className="badge rounded-pill"
                            style={{ backgroundColor: COR_ESTADO_VISITA[visita.visitaEstado], fontSize: '0.65rem' }}
                          >
                            {LABEL_ESTADO_VISITA[visita.visitaEstado] ?? visita.visitaEstado}
                          </span>
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Coluna 2 — detalhe da visita selecionada */}
            <div className="col-12 col-lg-4">
              {!visitaSelecionada ? (
                <div className="h-100 d-flex align-items-center justify-content-center text-muted small p-4">
                  Sem visitas para mostrar.
                </div>
              ) : (
                <div>
                  <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
                    <h6 className="fw-bold text-dark mb-0">{visitaSelecionada.utenteNome}</h6>
                    {visitaSelecionada.urgenciaDesignacao && (
                      <span
                        className="ulsba-pill"
                        style={{ backgroundColor: visitaSelecionada.urgenciaCor ?? '#6c757d', color: corDoTexto(visitaSelecionada.urgenciaCor ?? '#6c757d') }}
                      >
                        {visitaSelecionada.urgenciaDesignacao}
                      </span>
                    )}
                  </div>
                  <p className="text-muted small mb-3">{formatarLocal(visitaSelecionada)}</p>

                  <h6 className="fw-bold small text-uppercase text-muted mb-2">
                    <i className="bi bi-clock me-1"></i> Horários da visita
                  </h6>
                  <table className="table table-sm mb-3">
                    <thead>
                      <tr className="text-muted" style={{ fontSize: '0.75rem' }}>
                        <th></th>
                        <th>Previsto</th>
                        <th>Real</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="text-muted" style={{ fontSize: '0.8rem' }}>Início</td>
                        <td>{formatarHora(visitaSelecionada.inicioPrevisto)}</td>
                        <td>{formatarHora(visitaSelecionada.inicioReal)}</td>
                      </tr>
                      <tr>
                        <td className="text-muted" style={{ fontSize: '0.8rem' }}>Fim</td>
                        <td>{formatarHora(visitaSelecionada.fimPrevisto)}</td>
                        <td>{formatarHora(visitaSelecionada.fimReal)}</td>
                      </tr>
                    </tbody>
                  </table>

                  {/* A autorização é calculada e validada pelo backend. */}
                  {visitaSelecionada.podeRegistarHorarios && (
                      <form onSubmit={handleGuardarHorariosVisita} className="bg-light rounded-3 p-2 mb-3">
                        <div className="row g-2 align-items-start">
                          <div className="col-6">
                            <label htmlFor="inicio-real" className="form-label mb-1 text-muted" style={{ fontSize: '0.72rem' }}>Início real</label>
                            <input
                              id="inicio-real"
                              type="time"
                              className="form-control form-control-sm"
                              value={visitaInicioRealHora}
                              min={limiteInicioVisita.min || undefined}
                              max={limiteInicioVisita.max || undefined}
                              onChange={(e) => setVisitaInicioRealHora(e.target.value)}
                            />
                            <AjudaLimite erro={erroInicioVisita} limite={limiteInicioVisita} />
                            {avisoInicioCedo && !erroInicioVisita && (
                              <div className="alert alert-warning small py-1 px-2 mt-1 mb-0" role="status">{avisoInicioCedo}</div>
                            )}
                          </div>
                          <div className="col-6">
                            <label htmlFor="fim-real" className="form-label mb-1 text-muted" style={{ fontSize: '0.72rem' }}>Fim real</label>
                            <input
                              id="fim-real"
                              type="time"
                              className="form-control form-control-sm"
                              value={visitaFimRealHora}
                              min={limiteFimVisita.min || undefined}
                              max={limiteFimVisita.max || undefined}
                              onChange={(e) => setVisitaFimRealHora(e.target.value)}
                            />
                            <AjudaLimite erro={erroFimVisita} limite={limiteFimVisita} />
                          </div>
                          <div className="col-12">
                            <button
                              type="submit"
                              className="btn btn-outline-success btn-sm w-100"
                              disabled={aGuardarVisita || aGuardarVolta || !!erroInicioVisita || !!erroFimVisita}
                            >
                              <i className="bi bi-check2-circle me-1"></i>
                              {aGuardarVisita ? 'A atualizar...' : visitaSelecionada.visitaEstado === 'CONCLUIDA' ? 'Corrigir horários da visita' : 'Guardar horários reais da visita'}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}

                  {/* Mesma condição de guarda do formulário de horários reais
                      acima: só se pode cancelar enquanto a volta e a própria
                      visita ainda estiverem "abertas". Abre o modal de
                      confirmação que exige o motivo (RF29). */}
                  {volta.estado !== 'CONCLUIDA' &&
                    volta.estado !== 'CANCELADA' &&
                    visitaSelecionada.visitaEstado !== 'CONCLUIDA' &&
                    visitaSelecionada.visitaEstado !== 'CANCELADA' && (
                      <button
                        type="button"
                        className="btn btn-outline-danger btn-sm w-100 mb-3"
                        onClick={() => setVisitaParaCancelar(visitaSelecionada)}
                      >
                        <i className="bi bi-x-circle me-1"></i>
                        Cancelar visita
                      </button>
                    )}

                  <OcorrenciasVisita key={visitaSelecionada.visitaId} alvo={{ visitaId: visitaSelecionada.visitaId }} podeRegistar={visitaSelecionada.podeRegistarOcorrencias === true} />
                </div>
              )}
            </div>

            {/* Coluna 3 — mapa + legenda */}
            <div className="col-12 col-lg-4">
              <h6 className="fw-bold small text-uppercase text-muted mb-2">
                <i className="bi bi-map me-1"></i> Mapa do percurso
              </h6>

              <div className="d-flex flex-wrap gap-2 mb-2">
                <span className="d-flex align-items-center gap-1 text-muted" style={{ fontSize: '0.7rem' }}>
                  <span className="d-inline-flex align-items-center justify-content-center" style={{ width: '14px', height: '14px', borderRadius: '4px', backgroundColor: '#1b4332' }}>
                    <svg width="8" height="8" viewBox="0 0 14 14" aria-hidden="true"><path d="M5 1h4v4h4v4H9v4H5V9H1V5h4z" fill="#fff" /></svg>
                  </span>
                  Hospital (saída e regresso)
                </span>
                {legendaPrioridades.map(([designacao, cor]) => (
                  <span key={designacao} className="d-flex align-items-center gap-1 text-muted" style={{ fontSize: '0.7rem' }}>
                    <span className="rounded-circle d-inline-block" style={{ width: '8px', height: '8px', backgroundColor: cor }} />
                    {designacao}
                  </span>
                ))}
              </div>

              <div className="rounded-3 overflow-hidden border">
                {/* key força remonte ao mudar de volta: o MapContainer do
                    Leaflet só usa center/zoom na montagem inicial — sem
                    isto, navegar de uma volta para outra sem recarregar a
                    página deixava o mapa parado no sítio da volta anterior. */}
                <MapaPercursoVolta key={volta.id} paragens={volta.paragens} percurso={volta.percurso} />
              </div>
            </div>
          </div>

          {/* Ocorrências gerais da volta (não associadas a uma visita em
              concreto, ex.: avaria da viatura) — largura toda, por baixo das
              3 colunas. Lista e formulário vêm do mesmo componente das visitas. */}
          <hr className="my-3" />
          <OcorrenciasVisita
            key={`volta-${volta.id}`}
            alvo={{ voltaId: volta.id }}
            podeRegistar={volta.podeRegistarOcorrencias === true}
            titulo="Ocorrências gerais da volta"
            icone="bi-exclamation-circle"
          />
        </div>

        {/* Rodapé */}
        <div className="card-footer bg-white p-3">
          <button className="btn btn-outline-secondary btn-sm" onClick={() => navigate('/agenda')}>
            <i className="bi bi-arrow-left"></i> Voltar ao calendário
          </button>
        </div>
      </div>

      {/* Modal de confirmação de cancelamento de visita — o botão de
          confirmar fica desativado enquanto não houver motivo escrito
          (confirmarDesabilitado), por ser obrigatório (RF29). */}
      <ModalPrevisaoHorarios
        aberto={recalculoPendente !== null}
        titulo={recalculoPendente?.dados.tipo === 'visita' ? `Confirmar recálculo — ${recalculoPendente.dados.utenteNome}` : 'Confirmar recálculo da volta'}
        proposta={recalculoPendente?.proposta ?? null}
        aviso={recalculoPendente?.dados.tipo === 'visita' ? avisoInicioCedo : null}
        aProcessar={aConfirmarRecalculo}
        onConfirmar={confirmarRecalculoHorarios}
        onCancelar={() => setRecalculoPendente(null)}
      />
      <ModalConfirmacao
        aberto={visitaParaCancelar !== null}
        titulo="Cancelar visita"
        mensagem={
          visitaParaCancelar && (
            <>
              Cancelar a visita de <strong>{visitaParaCancelar.utenteNome}</strong>? Indica o motivo
              (obrigatório).
              {!visitaParaCancelar.inicioReal && visitasAtivas.length > 1 && (
                <span className="d-block text-muted small mt-2">
                  As visitas seguintes que ainda não começaram e o regresso são recalculados sem esta paragem.
                </span>
              )}
            </>
          )
        }
        textoConfirmar="Cancelar visita"
        textoAProcessar="A cancelar..."
        textoCancelar="Voltar atrás"
        aProcessar={aCancelarVisita}
        confirmarDesabilitado={!motivoCancelamento.trim()}
        onConfirmar={handleCancelarVisita}
        onCancelar={() => {
          setVisitaParaCancelar(null);
          setMotivoCancelamento('');
        }}
      >
        <textarea
          className="form-control form-control-sm mt-2"
          rows={2}
          aria-label="Motivo do cancelamento da visita"
          placeholder="Ex: Utente indisponível, internamento, pedido de adiamento..."
          value={motivoCancelamento}
          onChange={(e) => setMotivoCancelamento(e.target.value)}
        />
      </ModalConfirmacao>

      <ModalConfirmacao
        aberto={cancelarVoltaAberto}
        titulo="Cancelar volta"
        mensagem={
          <>
            Cancelar <strong>{volta.designacao ?? `a Volta #${volta.id}`}</strong>? As visitas por fazer
            {visitasAtivas.length > 0 && ` (${visitasAtivas.length})`} também são canceladas, e a equipa, a viatura e os
            utentes ficam livres. Indique o motivo (obrigatório).
          </>
        }
        textoConfirmar="Cancelar volta"
        textoAProcessar="A cancelar..."
        textoCancelar="Voltar atrás"
        aProcessar={aCancelarVolta}
        confirmarDesabilitado={!motivoVolta.trim()}
        onConfirmar={handleCancelarVolta}
        onCancelar={() => {
          setCancelarVoltaAberto(false);
          setMotivoVolta('');
        }}
      >
        <textarea
          className="form-control form-control-sm mt-2"
          rows={2}
          maxLength={280}
          aria-label="Motivo do cancelamento da volta"
          placeholder="Ex: Viatura avariada, equipa indisponível..."
          value={motivoVolta}
          onChange={(e) => setMotivoVolta(e.target.value)}
        />
      </ModalConfirmacao>

      <ModalConfirmacao
        aberto={concluirAberto}
        titulo="Marcar a volta como feita?"
        mensagem={visitasPorFechar.length > 0 ? (
          <>
            <p className="mb-2">Ainda não pode fechar a volta. Registe o início e o fim destas visitas ou cancele as que não se realizaram:</p>
            <ul className="mb-0">{visitasPorFechar.map((v) => <li key={v.visitaId}>{v.utenteNome}</li>)}</ul>
          </>
        ) : (
          <>
            {horasEmFalta && <div className="alert alert-warning py-2 px-3 mb-2">Falta registar {horasEmFalta}.</div>}
            <p className="mb-0">Depois de fechada, as horas da volta e das visitas já não se podem registar nem corrigir.</p>
          </>
        )}
        textoConfirmar={horasEmFalta ? 'Fechar mesmo assim' : 'Marcar como feita'}
        textoAProcessar="A concluir..."
        textoCancelar="Voltar"
        aProcessar={aAtualizarEstado}
        confirmarDesabilitado={visitasPorFechar.length > 0}
        onConfirmar={handleConcluirVolta}
        onCancelar={() => setConcluirAberto(false)}
      />

      {reagendarAberto && (
        <ModalReagendarVolta
          volta={volta}
          onFechar={() => setReagendarAberto(false)}
          onReagendada={(atualizada) => {
            setVolta(atualizada);
            setReagendarAberto(false);
            setMensagemErro(null);
            setMensagemSucesso('Volta reagendada.');
          }}
        />
      )}

      <ModalAjustarRegresso
        aberto={ajustarRegressoAberto}
        volta={volta}
        onFechar={() => setAjustarRegressoAberto(false)}
        onAtualizada={(atualizada, utenteNome) => {
          setVolta(atualizada);
          setMensagemErro(null);
          setMensagemSucesso(`Visita de ${utenteNome} retirada da volta; fica pendente para agendar.`);
          if (visitaSelecionadaId !== null && !atualizada.paragens.some((p) => p.visitas.some((v) => v.visitaId === visitaSelecionadaId))) {
            setVisitaSelecionadaId(null);
          }
        }}
      />
    </div>
    </>
  );
};

// Componente auxiliar de apresentação: um ícone num círculo + rótulo/valor,
// usado nos indicadores do cabeçalho (equipa, viatura, horários, distância, etc.).
// Texto por baixo de um campo de hora: o erro (a vermelho) quando a hora sai
// do limite; senão, o intervalo aceite, para se saber antes de escolher.
const AjudaLimite = ({ erro, limite }: { erro: string | null; limite: LimiteHora }) => {
  const texto =
    erro ??
    (limite.min && limite.max
      ? `Entre ${limite.min} e ${limite.max}`
      : limite.min
        ? `A partir das ${limite.min}`
        : limite.max
          ? `Até às ${limite.max}`
          : null);
  if (!texto) return null;
  return (
    <div className={erro ? 'text-danger' : 'text-muted'} style={{ fontSize: '0.7rem' }}>
      {texto}
    </div>
  );
};

const DetalheItem = ({ icon, label, valor }: { icon: string; label: string; valor: string }) => (
  <div className="d-flex align-items-center gap-2">
    <div
      className="bg-success bg-opacity-10 text-success rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
      style={{ width: '32px', height: '32px' }}
    >
      <i className={`bi ${icon}`}></i>
    </div>
    <div style={{ minWidth: 0 }}>
      <p className="text-muted mb-0" style={{ fontSize: '0.7rem' }}>{label}</p>
      <p className="fw-medium text-dark mb-0 text-truncate" style={{ fontSize: '0.85rem' }}>{valor}</p>
    </div>
  </div>
);

export default VoltaDetalhePage;
