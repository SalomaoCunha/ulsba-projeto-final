import { addDays, endOfDay, endOfMonth, format, isSameDay, isToday, startOfDay, startOfMonth } from 'date-fns';
import { pt } from 'date-fns/locale';
import { inicioDaSemana } from '../../utils/semana';
import { LABEL_ESTADO_VOLTA } from '../../config/estadoVolta';
import { LABEL_ESTADO_VISITA, type EventoAgenda, type VistaCalendario } from './tiposAgenda';

interface Props {
  eventos: EventoAgenda[];
  dataAtual: Date;
  vistaCalendario: VistaCalendario;
  onAbrirEvento: (evento: EventoAgenda) => void;
  // Agendar uma volta no dia indicado; omitido nas vistas onde não se agenda.
  onAgendar?: (dia: Date) => void;
}

// Título do período visível (dia, semana ou mês) para o cabeçalho da lista.
const descreverPeriodo = (dataAtual: Date, vistaCalendario: VistaCalendario) => {
  if (vistaCalendario === 'day') return `de ${format(dataAtual, 'd MMMM yyyy', { locale: pt })}`;
  if (vistaCalendario === 'week') {
    return `da semana de ${format(inicioDaSemana(dataAtual), 'd MMM', { locale: pt })}`;
  }
  return `de ${format(dataAtual, 'MMMM yyyy', { locale: pt })}`;
};

// Texto mostrado em cada linha (título, data, detalhe e cor do ponto).
const descreverEvento = (evento: EventoAgenda) => {
  const titulo = evento.tipo === 'volta'
    ? evento.title
    : evento.tipo === 'visita'
      ? evento.resource.utenteNome
      : `${evento.matricula} · ${evento.resource.tipo === 'MANUTENCAO' ? 'Manutenção' : 'Indisponível'}`;
  const data = evento.tipo === 'bloqueio_viatura' && !isSameDay(evento.start, evento.end)
    ? `${format(evento.start, 'd MMM', { locale: pt })} – ${format(evento.end, 'd MMM', { locale: pt })}`
    : format(evento.start, 'd MMM', { locale: pt });
  const detalhe = evento.tipo === 'volta'
    ? `${format(evento.start, 'HH:mm')}–${format(evento.end, 'HH:mm')} · ${evento.resource.equipaCodigo ? `Equipa ${evento.resource.equipaCodigo}` : 'Sem equipa'} · ${LABEL_ESTADO_VOLTA[evento.resource.estado]}`
    : evento.tipo === 'visita'
      ? `${format(evento.start, 'HH:mm')}–${format(evento.end, 'HH:mm')} · ${LABEL_ESTADO_VISITA[evento.resource.visitaEstado]}`
      : evento.resource.motivo || 'Bloqueio de viatura';
  const cor = evento.tipo === 'bloqueio_viatura'
    ? evento.resource.tipo === 'MANUTENCAO' ? '#fd7e14' : '#dc3545'
    : evento.cor;
  return { titulo, data, detalhe, cor };
};

const eventosNoDia = (eventos: EventoAgenda[], dia: Date) =>
  eventos.filter((evento) => evento.start <= endOfDay(dia) && evento.end >= startOfDay(dia));

const LinhaEvento = ({ evento, onAbrir }: { evento: EventoAgenda; onAbrir: (evento: EventoAgenda) => void }) => {
  const { titulo, data, detalhe, cor } = descreverEvento(evento);
  return (
    <button
      type="button"
      className="agenda-evento-mobile-item btn btn-light border w-100 d-flex align-items-center gap-3 text-start"
      aria-label={`Abrir ${evento.tipo === 'bloqueio_viatura' ? 'bloqueio' : evento.tipo}: ${titulo}, ${data}, ${detalhe}`}
      onClick={() => onAbrir(evento)}
    >
      <span className="agenda-evento-mobile-data text-center text-muted small flex-shrink-0">
        {data}
      </span>
      <span className="rounded-circle flex-shrink-0" aria-hidden="true" style={{ width: '10px', height: '10px', backgroundColor: cor }} />
      <span className="d-flex flex-column flex-grow-1" style={{ minWidth: 0 }}>
        <span className="fw-medium text-dark text-truncate">{titulo}</span>
        <span className="small text-muted text-truncate">{detalhe}</span>
      </span>
      <i className="bi bi-chevron-right text-muted small" aria-hidden="true" />
    </button>
  );
};

// Eventos do período visível, só em mobile (<md). No mês e no dia acompanha a
// grelha; na semana substitui-a (7 colunas não cabem num telemóvel), com os
// eventos separados por dia.
function ListaEventosMobile({ eventos, dataAtual, vistaCalendario, onAbrirEvento, onAgendar }: Props) {
  // Os eventos vêm da grelha do mês inteiro, com os dias dos meses vizinhos: a
  // lista mostra só os do dia ou do mês indicado no título.
  const eventosVisiveis = vistaCalendario === 'day'
    ? eventosNoDia(eventos, dataAtual)
    : eventos.filter((evento) => evento.start <= endOfMonth(dataAtual) && evento.end >= startOfMonth(dataAtual));
  const primeiroDia = inicioDaSemana(dataAtual);

  return (
    <section className={`agenda-lista-mobile agenda-lista-${vistaCalendario} d-md-none`} aria-labelledby="agenda-eventos-mobile-titulo">
      <h2 id="agenda-eventos-mobile-titulo" className="h6 fw-semibold mb-2">
        Eventos {descreverPeriodo(dataAtual, vistaCalendario)}
      </h2>

      {vistaCalendario === 'week' ? (
        Array.from({ length: 7 }, (_, indice) => addDays(primeiroDia, indice)).map((dia) => {
          const eventosDoDia = eventosNoDia(eventos, dia);
          const nomeDia = format(dia, "EEEE, d 'de' MMMM", { locale: pt });
          return (
            <div key={dia.toISOString()} className="agenda-dia-mobile border-top py-2">
              <div className="d-flex justify-content-between align-items-center gap-2">
                <h3 className={`h6 mb-0 ${isToday(dia) ? 'text-success fw-bold' : 'fw-medium'}`}>
                  {nomeDia}{isToday(dia) && ' · hoje'}
                </h3>
                {onAgendar ? (
                  <button type="button" className="btn btn-outline-success agenda-botao-dia" aria-label={`Agendar volta: ${nomeDia}`} onClick={() => onAgendar(dia)}>
                    <i className="bi bi-plus-lg" aria-hidden="true"></i>
                  </button>
                ) : eventosDoDia.length === 0 && <span className="small text-muted">Sem visitas</span>}
              </div>
              {eventosDoDia.length > 0 && (
                <div className="d-flex flex-column gap-2 mt-2">
                  {eventosDoDia.map((evento) => <LinhaEvento key={`${evento.tipo}-${evento.id}`} evento={evento} onAbrir={onAbrirEvento} />)}
                </div>
              )}
            </div>
          );
        })
      ) : (
        <>
          {eventosVisiveis.length === 0 ? (
            <p className="small text-muted border rounded p-3 mb-0">
              Não há eventos {vistaCalendario === 'day' ? 'neste dia' : 'neste mês'} com os filtros selecionados.
            </p>
          ) : (
            <div className="d-flex flex-column gap-2">
              {eventosVisiveis.map((evento) => <LinhaEvento key={`${evento.tipo}-${evento.id}`} evento={evento} onAbrir={onAbrirEvento} />)}
            </div>
          )}
          {onAgendar && vistaCalendario === 'day' && (
            <button type="button" className="btn btn-success w-100 mt-3" style={{ minHeight: '44px' }} onClick={() => onAgendar(dataAtual)}>
              <i className="bi bi-plus-lg me-1" aria-hidden="true"></i>
              Agendar volta neste dia
            </button>
          )}
        </>
      )}
    </section>
  );
}

export default ListaEventosMobile;
