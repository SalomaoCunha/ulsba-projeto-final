import { useCallback, useEffect, useRef, useState } from 'react';
import { getVoltas, getVisitasAgenda } from '../services/voltaService';
import { getEquipas } from '../services/equipaService';
import { getViaturas, getBloqueiosViaturas } from '../services/viaturaService';
import { getUtentes } from '../services/utenteService';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';
import { mensagemErro } from '../utils/mensagemErro';
import type { Volta, VisitaAgenda } from '../types/volta';
import type { Equipa } from '../types/equipa';
import type { BloqueioViatura, Viatura } from '../types/viatura';
import type { Utente } from '../types/utente';
import type { VistaAgenda } from '../components/agenda/tiposAgenda';
import type { FiltrosAgendaValores } from '../components/agenda/FiltrosAgenda';

interface Intervalo {
  dataInicio: string;
  dataFim: string;
}

interface Opcoes {
  vista: VistaAgenda;
  filtros: FiltrosAgendaValores;
  // Período visível no calendário (dia, semana ou mês).
  intervalo: Intervalo;
  // Grelha do mês que contém o período visível (com os dias dos meses vizinhos).
  intervaloMes: Intervalo;
}

// Todos os pedidos à API da página de Agenda: dados de referência para os
// filtros (uma vez), dados da vista atual (voltas ou visitas, conforme a
// vista e os filtros) e as voltas/bloqueios do mês inteiro (para o
// PainelConstrucaoRota detetar conflitos).
export function useDadosAgenda({ vista, filtros, intervalo, intervaloMes }: Opcoes) {
  const [voltas, setVoltas] = useState<Volta[]>([]);
  const [visitas, setVisitas] = useState<VisitaAgenda[]>([]);
  const [voltasDoMes, setVoltasDoMes] = useState<Volta[]>([]);
  const [bloqueiosViaturas, setBloqueiosViaturas] = useState<BloqueioViatura[]>([]);
  const [equipas, setEquipas] = useState<Equipa[]>([]);
  const [viaturas, setViaturas] = useState<Viatura[]>([]);
  const [utentes, setUtentes] = useState<Utente[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erroReferencias, setErroReferencias] = useState<string | null>(null);
  const [erroDados, setErroDados] = useState<string | null>(null);

  // Dados de referência (equipas, viaturas, utentes) usados para preencher os
  // filtros — não dependem do mês nem da vista, carregam-se uma só vez.
  useEffect(() => {
    comAtrasoMinimo(Promise.allSettled([
      getEquipas().then(setEquipas),
      getViaturas().then(setViaturas),
      getUtentes().then(setUtentes),
    ]))
      .then((resultados) => {
        const falhas = resultados.filter((r) => r.status === 'rejected');
        if (falhas.length > 0) {
          console.error('Falha ao carregar dados de referência da Agenda:', falhas);
          setErroReferencias(
            'Não foi possível carregar todos os dados de referência (equipas, viaturas ou utentes) — alguns filtros podem aparecer incompletos.',
          );
        }
      })
      .finally(() => setCarregando(false));
  }, []);

  const { equipaId, profissionalId, viaturaId, estadoVolta, utenteId, estadoVisita } = filtros;

  // Recarrega os dados principais do calendário de acordo com a vista ativa:
  // na vista Utente pede visitas (filtradas por utente/estado de visita); nas
  // outras duas pede voltas, aplicando o filtro de equipa só na vista Unidade
  // e o de profissional só na vista Profissional.
  // Guarda de obsolescência: cada chamada recebe um id próprio e só a
  // resposta da mais recente atualiza o estado. Sem isto, trocar rapidamente
  // de mês/vista/filtro podia deixar o calendário com dados de um pedido
  // anterior que respondesse depois do mais recente.
  const pedidoDadosVistaIdRef = useRef(0);

  const recarregarDadosVista = useCallback(() => {
    const idDoPedido = ++pedidoDadosVistaIdRef.current;
    // Sem este aviso, um calendário vazio parecia dizer "não há voltas".
    const aoFalhar = (erro: unknown) => {
      if (idDoPedido === pedidoDadosVistaIdRef.current) {
        setErroDados(mensagemErro(erro, 'Tente novamente dentro de momentos.'));
      }
    };

    if (vista === 'utente') {
      return getVisitasAgenda({
        ...intervalo,
        utenteId,
        estado: estadoVisita,
      })
        .then((dados) => {
          if (idDoPedido !== pedidoDadosVistaIdRef.current) return;
          setVisitas(dados);
          setErroDados(null);
        })
        .catch(aoFalhar);
    }

    return getVoltas({
      ...intervalo,
      equipaId: vista === 'unidade' ? equipaId : undefined,
      profissionalId: vista === 'profissional' ? profissionalId : undefined,
      viaturaId,
      estado: estadoVolta,
    })
      .then((dados) => {
        if (idDoPedido !== pedidoDadosVistaIdRef.current) return;
        setVoltas(dados);
        setErroDados(null);
      })
      .catch(aoFalhar);
  }, [vista, intervalo, equipaId, profissionalId, viaturaId, estadoVolta, utenteId, estadoVisita]);

  // TODAS as voltas e bloqueios de viaturas do mês, independentemente da
  // vista e dos filtros: o PainelConstrucaoRota precisa deles para detetar
  // conflitos de agenda mesmo com a vista filtrada. Mesma guarda de
  // obsolescência que recarregarDadosVista.
  const pedidoMesIdRef = useRef(0);

  const recarregarVoltasEBloqueiosDoMes = useCallback(() => {
    const idDoPedido = ++pedidoMesIdRef.current;

    return Promise.all([
      getVoltas(intervaloMes)
        .then((dados) => {
          if (idDoPedido === pedidoMesIdRef.current) setVoltasDoMes(dados);
        })
        .catch((erro) => console.error('Falha ao carregar voltas do mês:', erro)),
      getBloqueiosViaturas(intervaloMes)
        .then((dados) => {
          if (idDoPedido === pedidoMesIdRef.current) setBloqueiosViaturas(dados);
        })
        .catch((erro) => console.error('Falha ao carregar bloqueios de viaturas:', erro)),
    ]);
  }, [intervaloMes]);

  useEffect(() => {
    recarregarDadosVista();
  }, [recarregarDadosVista]);

  useEffect(() => {
    recarregarVoltasEBloqueiosDoMes();
  }, [recarregarVoltasEBloqueiosDoMes]);

  return {
    voltas,
    visitas,
    voltasDoMes,
    bloqueiosViaturas,
    equipas,
    viaturas,
    utentes,
    carregando,
    erroReferencias,
    erroDados,
    limparErroReferencias: () => setErroReferencias(null),
    recarregarDadosVista,
    recarregarVoltasEBloqueiosDoMes,
  };
}
