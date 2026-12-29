import { useState, useCallback, useMemo, useRef, type MouseEvent } from 'react';
import { Calendar, dateFnsLocalizer, type SlotInfo } from 'react-big-calendar';
import {
  addDays,
  format,
  parse,
  startOfWeek,
  getDay,
  startOfMonth,
  endOfMonth,
  endOfDay,
  endOfWeek,
  isSameDay,
} from 'date-fns';
import { pt } from 'date-fns/locale';
import 'react-big-calendar/lib/css/react-big-calendar.css';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { viaturaBloqueadaNoDia } from '../services/viaturaService';
import { COR_ESTADO_VOLTA } from '../config/estadoVolta';
import EcraCarregamento from '../components/EcraCarregamento';
import PainelConstrucaoRota from '../components/PainelConstrucaoRota';
import EventoCalendario from '../components/agenda/EventoCalendario';
import BarraCalendario from '../components/agenda/BarraCalendario';
import FiltrosAgenda, { type FiltrosAgendaValores } from '../components/agenda/FiltrosAgenda';
import ListaEventosMobile from '../components/agenda/ListaEventosMobile';
import LegendaAgenda from '../components/agenda/LegendaAgenda';
import ModalDiaAgenda from '../components/agenda/ModalDiaAgenda';
import {
  COR_ESTADO_VISITA,
  type EventoAgenda,
  type ProfissionalOpcao,
  type VistaAgenda,
  type VistaCalendario,
} from '../components/agenda/tiposAgenda';
import { useDadosAgenda } from '../hooks/useDadosAgenda';

// Localizador do react-big-calendar baseado em date-fns, configurado com o
// locale pt-PT (necessário para nomes de meses/dias e para o cálculo correto
// do início da semana).
const localizer = dateFnsLocalizer({ format, parse, startOfWeek, getDay, locales: { 'pt-PT': pt } });

// Traduções dos textos fixos da UI do react-big-calendar (a biblioteca não
// traduz automaticamente, só o locale das datas vem do date-fns acima).
const MENSAGENS_PT = {
  date: 'Data',
  time: 'Hora',
  event: 'Evento',
  allDay: 'Dia inteiro',
  week: 'Semana',
  work_week: 'Semana útil',
  day: 'Dia',
  month: 'Mês',
  previous: 'Anterior',
  next: 'Seguinte',
  yesterday: 'Ontem',
  tomorrow: 'Amanhã',
  today: 'Hoje',
  agenda: 'Agenda',
  noEventsInRange: 'Não há registos neste período.',
  showMore: (total: number) => `+${total} mais`,
};

// Títulos do período pela ordem portuguesa (a da biblioteca é "Quinta-feira Dez 24").
const FORMATOS_PT = {
  dayHeaderFormat: (dia: Date) => format(dia, 'EEEE, d MMM', { locale: pt }),
  dayRangeHeaderFormat: ({ start, end }: { start: Date; end: Date }) =>
    `${format(start, 'd MMM', { locale: pt })} – ${format(end, 'd MMM', { locale: pt })}`,
};

// Id positivo vindo da URL, ou undefined se faltar ou for inválido.
const idDaUrl = (valor: string | null) => {
  const numero = Number(valor);
  return valor && Number.isInteger(numero) && numero > 0 ? numero : undefined;
};

// Define a cor/estilo de cada evento no calendário (eventPropGetter): os
// bloqueios de viatura usam um estilo tracejado distinto (laranja para
// manutenção, vermelho para indisponibilidade pontual) para se distinguirem
// claramente das voltas/visitas, que usam a cor do seu próprio estado.
const estilizarEvento = (evento: EventoAgenda) => {
  if (evento.tipo === 'bloqueio_viatura') {
    const manutencao = evento.resource.tipo === 'MANUTENCAO';
    return {
      style: {
        backgroundColor: manutencao ? 'rgba(253, 126, 20, 0.22)' : 'rgba(220, 53, 69, 0.20)',
        color: manutencao ? '#7a3b00' : '#842029',
        border: `1px dashed ${manutencao ? 'rgba(253, 126, 20, 0.7)' : 'rgba(220, 53, 69, 0.65)'}`,
        opacity: 0.85,
      },
    };
  }

  return {
    style: { backgroundColor: evento.cor, border: 'none' },
  };
};

// Página de Agenda: calendário de voltas/visitas com três perspetivas
// (Unidade/Profissional/Utente — RF19), filtros por equipa/viatura/profissional/
// utente/estado, sobreposição de bloqueios de viaturas e um modal de detalhe
// do dia selecionado que também permite agendar uma nova volta (via
// PainelConstrucaoRota).
const AgendaPage = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  // Permite abrir a agenda já filtrada/posicionada numa vista específica a
  // partir de um link externo (ex.: "ver agenda deste profissional" a partir
  // da página de Equipas, ou "ver agenda desta viatura"). A vista inicial é
  // inferida dos parâmetros: utenteId → Utente; profissionalId → Profissional;
  // caso contrário, Unidade.
  const [filtros, setFiltros] = useState<FiltrosAgendaValores>(() => ({
    viaturaId: idDaUrl(searchParams.get('viaturaId')),
    profissionalId: idDaUrl(searchParams.get('profissionalId')),
    utenteId: idDaUrl(searchParams.get('utenteId')),
  }));
  const [vista, setVista] = useState<VistaAgenda>(() =>
    searchParams.get('utenteId') ? 'utente' : searchParams.get('profissionalId') ? 'profissional' : 'unidade',
  );
  const { equipaId, viaturaId, profissionalId, utenteId } = filtros;

  const [dataAtual, setDataAtual] = useState(new Date());
  const [vistaCalendario, setVistaCalendario] = useState<VistaCalendario>('month');
  const [diaSelecionado, setDiaSelecionado] = useState<Date | null>(null);
  const [mostrarFormularioNovaVolta, setMostrarFormularioNovaVolta] = useState(false);

  // Intervalo [início, fim] do período visível no calendário (dia, semana ou
  // mês), usado como filtro de datas nos pedidos da vista.
  const intervalo = useMemo(() => {
    const inicio = vistaCalendario === 'day' ? dataAtual
      : vistaCalendario === 'week' ? startOfWeek(dataAtual, { locale: pt })
        : startOfMonth(dataAtual);
    const fim = vistaCalendario === 'day' ? dataAtual
      : vistaCalendario === 'week' ? endOfWeek(dataAtual, { locale: pt })
        : endOfMonth(dataAtual);
    return { dataInicio: format(inicio, 'yyyy-MM-dd'), dataFim: format(fim, 'yyyy-MM-dd') };
  }, [dataAtual, vistaCalendario]);
  const intervaloMes = useMemo(() => ({
    dataInicio: format(startOfMonth(dataAtual), 'yyyy-MM-dd'),
    dataFim: format(endOfMonth(dataAtual), 'yyyy-MM-dd'),
  }), [dataAtual]);

  const {
    voltas,
    visitas,
    voltasDoMes,
    bloqueiosViaturas,
    equipas,
    viaturas,
    utentes,
    carregando,
    erroReferencias,
    limparErroReferencias,
    recarregarDadosVista,
    recarregarVoltasEBloqueiosDoMes,
  } = useDadosAgenda({ vista, filtros, intervalo, intervaloMes });

  const equipaAtiva = useMemo(
    () => equipas.find((eq) => eq.id === equipaId) ?? null,
    [equipas, equipaId],
  );

  const viaturaAtiva = useMemo(
    () => viaturas.find((v) => v.id === viaturaId) ?? null,
    [viaturas, viaturaId],
  );

  // Mapa id -> matrícula, usado para mostrar a matrícula nos bloqueios de
  // viatura (que só trazem o id) sem ter de procurar na lista a cada render.
  const mapaMatriculas = useMemo(
    () => new Map(viaturas.map((v) => [v.id, v.matricula])),
    [viaturas],
  );

  // Lista de profissionais para o filtro da vista Profissional, construída a
  // partir dos membros de todas as equipas (não existe um endpoint próprio
  // de "profissionais"). Um mesmo profissional pode aparecer como membro em
  // várias equipas, por isso agrega-se por id e acumulam-se todos os códigos
  // de equipa a que pertence, em vez de duplicar a entrada.
  const profissionais = useMemo<ProfissionalOpcao[]>(() => {
    const mapa = new Map<number, ProfissionalOpcao>();
    for (const equipa of equipas) {
      for (const membro of equipa.membros) {
        const existente = mapa.get(membro.id);
        if (existente) {
          if (!existente.equipasCodigos.includes(equipa.codigo)) {
            existente.equipasCodigos.push(equipa.codigo);
          }
        } else {
          mapa.set(membro.id, {
            id: membro.id,
            nome: membro.nome,
            funcao: membro.funcao,
            equipasCodigos: [equipa.codigo],
          });
        }
      }
    }
    return Array.from(mapa.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt'));
  }, [equipas]);

  const profissionalAtivo = useMemo(
    () => profissionais.find((profissional) => profissional.id === profissionalId) ?? null,
    [profissionais, profissionalId],
  );

  const utenteAtivo = useMemo(
    () => utentes.find((utente) => Number(utente.id) === utenteId) ?? null,
    [utentes, utenteId],
  );

  // Troca de vista: limpa a seleção de dia e esconde o formulário de nova
  // volta, para não deixar o modal aberto numa vista que já não corresponde.
  const mudarVista = (novaVista: VistaAgenda) => {
    setVista(novaVista);
    setDiaSelecionado(null);
    setMostrarFormularioNovaVolta(false);
  };

  const alterarFiltros = (alteracao: Partial<FiltrosAgendaValores>) =>
    setFiltros((atuais) => ({ ...atuais, ...alteracao }));

  // Bloqueios de viatura a sobrepor ao calendário: não fazem sentido na vista
  // Utente (que não tem noção de viatura), e quando há uma viatura filtrada
  // mostram-se só os bloqueios dessa viatura.
  const bloqueiosVisiveisNoCalendario = useMemo(() => {
    if (vista === 'utente') return [];
    if (viaturaId !== undefined) {
      return bloqueiosViaturas.filter((b) => b.viatura_id === viaturaId);
    }
    return bloqueiosViaturas;
  }, [vista, viaturaId, bloqueiosViaturas]);

  // Converte os dados carregados (voltas, visitas, bloqueios) no formato de
  // evento genérico que o react-big-calendar espera (com start/end como Date).
  // Na vista Utente usa-se apenas as visitas; nas outras, combinam-se as
  // voltas com os bloqueios de viatura visíveis.
  const eventos = useMemo<EventoAgenda[]>(() => {
    if (vista === 'utente') {
      return visitas.map((visita) => ({
        tipo: 'visita',
        id: visita.visitaId,
        voltaId: visita.voltaId,
        title: visita.utenteNome,
        start: new Date(visita.inicioPrevisto ?? visita.dataVolta),
        end: new Date(visita.fimPrevisto ?? visita.inicioPrevisto ?? visita.dataVolta),
        cor: COR_ESTADO_VISITA[visita.visitaEstado] ?? '#0d6efd',
        resource: visita,
      }));
    }

    const eventosVoltas: EventoAgenda[] = voltas.map((volta) => ({
      tipo: 'volta',
      id: volta.id,
      voltaId: volta.id,
      title: volta.designacao ?? `Volta ${volta.id}`,
      start: new Date(volta.partidaPrevista ?? volta.data),
      end: new Date(volta.regressoPrevisto ?? volta.data),
      cor: COR_ESTADO_VOLTA[volta.estado],
      resource: volta,
    }));

    const eventosBloqueios: EventoAgenda[] = bloqueiosVisiveisNoCalendario.map((bloqueio) => {
      const matricula = mapaMatriculas.get(bloqueio.viatura_id) ?? `Viatura #${bloqueio.viatura_id}`;
      return {
        tipo: 'bloqueio_viatura',
        id: bloqueio.id,
        title: `${matricula} bloqueada`,
        start: parse(bloqueio.data_inicio, 'yyyy-MM-dd', new Date()),
        // endOfDay porque a data_fim do bloqueio é um dia inteiro (sem hora);
        // sem isto o evento terminaria à meia-noite desse dia e pareceria não
        // cobrir o último dia do bloqueio no calendário.
        end: endOfDay(parse(bloqueio.data_fim, 'yyyy-MM-dd', new Date())),
        matricula,
        resource: bloqueio,
      };
    });

    return [...eventosVoltas, ...eventosBloqueios];
  }, [vista, voltas, visitas, bloqueiosVisiveisNoCalendario, mapaMatriculas]);

  const eventosOrdenados = useMemo(
    () => [...eventos].sort((a, b) => a.start.getTime() - b.start.getTime()),
    [eventos],
  );

  // Define o estilo de fundo de cada célula de dia do calendário
  // (dayPropGetter): quando há uma viatura filtrada e essa viatura está
  // bloqueada nesse dia, pinta a célula inteira com um tom claro
  // correspondente ao tipo de bloqueio.
  const aoEstilizarDia = useCallback(
    (dataDia: Date) => {
      if (vista === 'utente' || viaturaId === undefined) return {};
      const diaIso = format(dataDia, 'yyyy-MM-dd');
      const bloqueio = viaturaBloqueadaNoDia(bloqueiosViaturas, viaturaId, diaIso);
      if (!bloqueio) return {};

      const manutencao = bloqueio.tipo === 'MANUTENCAO';
      return {
        style: {
          backgroundColor: manutencao ? 'rgba(253, 126, 20, 0.12)' : 'rgba(220, 53, 69, 0.11)',
        },
      };
    },
    [vista, viaturaId, bloqueiosViaturas],
  );

  // Listas que alimentam o modal de detalhe do dia selecionado: voltas e
  // visitas desse dia (uma delas é usada dependendo da vista) e os bloqueios
  // de viatura que o cobrem.
  const voltasDoDia = useMemo(() => {
    if (!diaSelecionado) return [];
    return voltas.filter((volta) => isSameDay(new Date(volta.partidaPrevista ?? volta.data), diaSelecionado));
  }, [diaSelecionado, voltas]);

  const visitasDoDia = useMemo(() => {
    if (!diaSelecionado) return [];
    return visitas.filter((visita) =>
      isSameDay(new Date(visita.inicioPrevisto ?? visita.dataVolta), diaSelecionado),
    );
  }, [diaSelecionado, visitas]);

  const bloqueiosDoDia = useMemo(() => {
    if (!diaSelecionado) return [];
    const diaIso = format(diaSelecionado, 'yyyy-MM-dd');
    // Bloqueio "cobre" o dia selecionado quando o dia cai entre o início e o
    // fim do bloqueio (inclusive), não apenas quando coincide com um dos
    // extremos — por isso a comparação é por intervalo e não por igualdade.
    return bloqueiosVisiveisNoCalendario.filter(
      (b) => b.data_inicio <= diaIso && b.data_fim >= diaIso,
    );
  }, [diaSelecionado, bloqueiosVisiveisNoCalendario]);

  // Abre o modal de detalhe de um dia (clique numa célula do calendário ou
  // num evento de bloqueio) e garante que não aparece logo o formulário de
  // nova volta de uma seleção de dia anterior.
  const abrirDia = (data: Date) => {
    setDiaSelecionado(data);
    setMostrarFormularioNovaVolta(false);
  };

  // Em ecrãs táteis o react-big-calendar só seleciona um dia com toque longo
  // (para não bloquear o scroll). Aqui um toque normal num espaço vazio também
  // abre o dia, encontrado pela posição da coluna/célula tocada.
  const foiToque = useRef(false);
  const abrirDiaTocado = (evento: MouseEvent<HTMLDivElement>) => {
    if (!foiToque.current || (evento.target as Element).closest('button, .rbc-event')) return;
    const coluna = document.elementsFromPoint(evento.clientX, evento.clientY)
      .find((elemento) => elemento.matches('.rbc-day-bg, .rbc-day-slot'));
    const grelha = coluna?.closest('.rbc-month-view, .rbc-allday-cell, .rbc-time-content');
    if (!coluna || !grelha) return;
    const indice = Array.from(grelha.querySelectorAll('.rbc-day-bg, .rbc-day-slot')).indexOf(coluna);
    const primeiroDia = vistaCalendario === 'day' ? dataAtual
      : startOfWeek(vistaCalendario === 'week' ? dataAtual : startOfMonth(dataAtual), { locale: pt });
    abrirDia(addDays(primeiroDia, indice));
  };

  const abrirVolta = (voltaId: number) => navigate(`/agenda/voltas/${voltaId}`);

  // Clicar num bloqueio de viatura abre o modal de detalhe do dia (não há
  // página própria de "bloqueio"); clicar numa volta ou visita navega para o
  // detalhe dessa volta.
  const abrirEvento = (evento: EventoAgenda) => {
    if (evento.tipo === 'bloqueio_viatura') {
      abrirDia(evento.start);
      return;
    }
    abrirVolta(evento.voltaId);
  };

  if (carregando) {
    return <EcraCarregamento mensagem="A ligar ao servidor. Na primeira vez pode demorar um pouco mais (o servidor estava a dormir)." />;
  }

  // Texto de subtítulo mostrado no topo da página, resumindo a vista e os
  // filtros ativos em cada uma das três perspetivas.
  const descricaoContextoAtual =
    vista === 'unidade'
      ? `Vista Unidade · ${equipaAtiva ? `Equipa ${equipaAtiva.codigo}` : 'Todas as equipas'} · ${viaturaAtiva ? `Viatura ${viaturaAtiva.matricula}` : 'Todas as viaturas'}`
      : vista === 'profissional'
        ? `Vista Profissional · ${profissionalAtivo ? `${profissionalAtivo.nome} (${profissionalAtivo.funcao} · Eq. ${profissionalAtivo.equipasCodigos.join(', ')})` : 'Todos os profissionais'}`
        : `Vista Utente · ${utenteAtivo ? utenteAtivo.nome : 'Todos os utentes'} · Visitas domiciliárias`;

  return (
    <div className="h-100 d-flex flex-column">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold text-dark mb-1">Calendário de Voltas</h1>
          <p className="text-muted mb-0 small">{descricaoContextoAtual}</p>
        </div>
        {vista === 'unidade' && (
          <div className="d-flex align-items-center gap-2">
            <span className="badge bg-success-subtle text-success border border-success-subtle px-3 py-2">
              <i className="bi bi-people-fill me-1"></i>
              {equipaAtiva ? `Equipa ${equipaAtiva.codigo}` : 'Todas as equipas'}
            </span>
          </div>
        )}
      </div>

      {erroReferencias && (
        <div className="alert alert-warning alert-dismissible" role="alert">
          {erroReferencias}
          <button
            type="button"
            className="btn-close"
            onClick={limparErroReferencias}
            aria-label="Fechar"
          ></button>
        </div>
      )}

      <FiltrosAgenda
        vista={vista}
        onMudarVista={mudarVista}
        filtros={filtros}
        onAlterarFiltros={alterarFiltros}
        equipas={equipas}
        profissionais={profissionais}
        viaturas={viaturas}
        utentes={utentes}
      />

      <div className="agenda-cartao card shadow-sm border-0 flex-grow-1 bg-white p-3">
        <ListaEventosMobile
          eventos={eventosOrdenados}
          dataAtual={dataAtual}
          vistaCalendario={vistaCalendario}
          onAbrirEvento={abrirEvento}
          onAgendar={vista === 'utente' ? undefined : (dia) => {
            setDiaSelecionado(dia);
            setMostrarFormularioNovaVolta(true);
          }}
        />

        <div
          className={`agenda-calendar-scroll agenda-vista-${vistaCalendario}`}
          onPointerDown={(evento) => { foiToque.current = evento.pointerType !== 'mouse'; }}
          onClick={abrirDiaTocado}
        >
          <Calendar<EventoAgenda>
            localizer={localizer}
            culture="pt-PT"
            events={eventos}
            startAccessor="start"
            endAccessor="end"
            components={{ event: EventoCalendario, toolbar: BarraCalendario }}
            eventPropGetter={estilizarEvento}
            dayPropGetter={aoEstilizarDia}
            date={dataAtual}
            onNavigate={setDataAtual}
            onSelectEvent={abrirEvento}
            selectable
            onSelectSlot={(slot: SlotInfo) => abrirDia(slot.start)}
            views={['month', 'week', 'day']}
            view={vistaCalendario}
            onView={(view) => setVistaCalendario(view as VistaCalendario)}
            defaultView="month"
            showAllEvents
            messages={MENSAGENS_PT}
            formats={FORMATOS_PT}
            style={{ height: 'auto', minHeight: '600px' }}
          />
        </div>

        <LegendaAgenda vista={vista} />
      </div>

      <ModalDiaAgenda
        dia={diaSelecionado}
        vista={vista}
        sufixoTitulo={equipaAtiva ? ` · Equipa ${equipaAtiva.codigo}` : ''}
        bloqueios={bloqueiosDoDia}
        mapaMatriculas={mapaMatriculas}
        voltas={voltasDoDia}
        visitas={visitasDoDia}
        mostrarFormularioNovaVolta={mostrarFormularioNovaVolta}
        onAgendarOutra={() => setMostrarFormularioNovaVolta(true)}
        onAbrirVolta={abrirVolta}
        onFechar={() => setDiaSelecionado(null)}
        painelNovaVolta={
          diaSelecionado && (
            <PainelConstrucaoRota
              // A key inclui dia/equipa/viatura para forçar o React a
              // remontar o painel (e assim repor o seu estado interno do
              // formulário) sempre que estes mudarem, em vez de reutilizar
              // uma instância com dados de um contexto diferente.
              key={`${format(diaSelecionado, 'yyyy-MM-dd')}-${equipaId ?? 'todas'}-${viaturaId ?? 'todas'}`}
              data={diaSelecionado}
              equipas={equipas}
              equipaIdInicial={equipaId}
              viaturas={viaturas}
              bloqueiosViaturas={bloqueiosViaturas}
              viaturaIdInicial={viaturaId}
              utentes={utentes}
              voltasDoMes={voltasDoMes}
              // Após criar a volta com sucesso, fecha o modal e recarrega
              // tanto os dados da vista atual como as voltas/bloqueios do
              // mês, para que o calendário e qualquer novo agendamento já
              // reflitam a volta recém-criada.
              onCriada={() => {
                setDiaSelecionado(null);
                setMostrarFormularioNovaVolta(false);
                recarregarDadosVista();
                recarregarVoltasEBloqueiosDoMes();
              }}
            />
          )
        }
      />
    </div>
  );
};

export default AgendaPage;
