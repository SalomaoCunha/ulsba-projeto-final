import type { EventProps } from 'react-big-calendar';
import { formatarHora } from '../../utils/formatarHora';
import type { EventoAgenda } from './tiposAgenda';

// Componente de renderização customizada de cada evento dentro das células do
// calendário (passado a <Calendar components={{ event: ... }}>). O conteúdo
// mostrado varia com o tipo de evento: bloqueio de viatura, visita a utente
// ou volta completa.
function EventoCalendario({ event }: EventProps<EventoAgenda>) {
  if (event.tipo === 'bloqueio_viatura') {
    const tipoLabel = event.resource.tipo === 'MANUTENCAO' ? 'Manutenção' : 'Indisponível';
    return (
      <div className="agenda-evento">
        <div className="fw-semibold text-truncate">
          <i className="bi bi-slash-circle me-1"></i>
          {event.matricula}
        </div>
        <div className="small text-truncate">
          {tipoLabel}
          {event.resource.motivo ? ` · ${event.resource.motivo}` : ''}
        </div>
      </div>
    );
  }

  if (event.tipo === 'visita') {
    const inicio = event.resource.inicioPrevisto ?? event.resource.inicioReal;
    const fim = event.resource.fimPrevisto ?? event.resource.fimReal;
    return (
      <div className="agenda-evento">
        <div>{formatarHora(inicio)} → {formatarHora(fim)}</div>
        <div className="small text-truncate">{event.resource.utenteNome}</div>
      </div>
    );
  }

  return (
    <div className="agenda-evento">
      <div>{formatarHora(event.resource.partidaPrevista)} → {formatarHora(event.resource.regressoPrevisto)}</div>
      <div className="small text-muted">{event.resource.equipaCodigo ?? 'Sem equipa'}</div>
    </div>
  );
}

export default EventoCalendario;
