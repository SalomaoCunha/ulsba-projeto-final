import type { ToolbarProps } from 'react-big-calendar';
import { capitalizar } from '../../utils/capitalizar';
import type { EventoAgenda } from './tiposAgenda';

// Barra de navegação customizada do calendário (substitui a toolbar padrão do
// react-big-calendar): seletor de vista Mês/Semana/Dia e botões de período
// anterior/seguinte com o rótulo do período atual.
function BarraCalendario({ label, onNavigate, view, onView }: ToolbarProps<EventoAgenda>) {
  return (
    <div className="agenda-barra d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
      <div className="btn-group" role="group" aria-label="Alternar vista da agenda">
        {(['month', 'week', 'day'] as const).map((vista) => (
          <button key={vista} type="button" className={`btn btn-sm ${view === vista ? 'btn-success' : 'btn-outline-secondary'}`} aria-pressed={view === vista} onClick={() => onView(vista)}>
            {{ month: 'Mês', week: 'Semana', day: 'Dia' }[vista]}
          </button>
        ))}
      </div>
      <div className="d-flex align-items-center justify-content-center gap-3 ms-auto agenda-barra-periodo">
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary"
          aria-label={view === 'day' ? 'Dia anterior' : view === 'week' ? 'Semana anterior' : 'Mês anterior'}
          style={{ minWidth: '44px', minHeight: '44px' }}
          onClick={() => onNavigate('PREV')}
        >
          <i className="bi bi-chevron-left"></i>
        </button>
        <span className="fw-medium">{capitalizar(label)}</span>
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary"
          aria-label={view === 'day' ? 'Dia seguinte' : view === 'week' ? 'Semana seguinte' : 'Mês seguinte'}
          style={{ minWidth: '44px', minHeight: '44px' }}
          onClick={() => onNavigate('NEXT')}
        >
          <i className="bi bi-chevron-right"></i>
        </button>
      </div>
    </div>
  );
}

export default BarraCalendario;
