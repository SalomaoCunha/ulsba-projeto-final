import { format, isSameDay, startOfWeek } from 'date-fns';
import { pt } from 'date-fns/locale';
import { LABEL_ESTADO_VOLTA } from '../../config/estadoVolta';
import { LABEL_ESTADO_VISITA, type EventoAgenda, type VistaCalendario } from './tiposAgenda';

interface Props {
  eventos: EventoAgenda[];
  dataAtual: Date;
  vistaCalendario: VistaCalendario;
  onAbrirEvento: (evento: EventoAgenda) => void;
}

// Título do período visível (dia, semana ou mês) para o cabeçalho da lista.
const descreverPeriodo = (dataAtual: Date, vistaCalendario: VistaCalendario) => {
  if (vistaCalendario === 'day') return `de ${format(dataAtual, 'd MMMM yyyy', { locale: pt })}`;
  if (vistaCalendario === 'week') {
    return `da semana de ${format(startOfWeek(dataAtual, { locale: pt }), 'd MMM', { locale: pt })}`;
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

// Lista cronológica dos eventos do período visível, só em mobile (<md), onde
// o calendário fica demasiado apertado para ler os eventos dentro das células.
function ListaEventosMobile({ eventos, dataAtual, vistaCalendario, onAbrirEvento }: Props) {
  return (
    <section className="agenda-lista-mobile d-md-none mb-3" aria-labelledby="agenda-eventos-mobile-titulo">
      <div className="mb-2">
        <h2 id="agenda-eventos-mobile-titulo" className="h6 fw-semibold mb-1 text-capitalize">
          Eventos {descreverPeriodo(dataAtual, vistaCalendario)}
        </h2>
        <p className="small text-muted mb-0">
          Toca num evento para abrir os detalhes. Usa o calendário abaixo para consultar ou planear outro dia.
        </p>
      </div>

      {eventos.length === 0 ? (
        <p className="small text-muted border rounded p-3 mb-0">
          Não há eventos neste mês com os filtros selecionados.
        </p>
      ) : (
        <div className="d-flex flex-column gap-2">
          {eventos.map((evento) => {
            const { titulo, data, detalhe, cor } = descreverEvento(evento);
            return (
              <button
                key={`${evento.tipo}-${evento.id}`}
                type="button"
                className="agenda-evento-mobile-item btn btn-light border d-flex align-items-center gap-3 text-start"
                aria-label={`Abrir ${evento.tipo === 'bloqueio_viatura' ? 'bloqueio' : evento.tipo}: ${titulo}, ${data}, ${detalhe}`}
                onClick={() => onAbrirEvento(evento)}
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
          })}
        </div>
      )}
    </section>
  );
}

export default ListaEventosMobile;
