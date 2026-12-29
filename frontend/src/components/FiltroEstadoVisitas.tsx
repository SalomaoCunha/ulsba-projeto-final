import type { SituacaoVisitas } from '../hooks/useSituacaoVisitas';
import type { FiltrosUtentes } from '../utils/filtrosUtentes';

interface Props {
  id: string;
  filtros: FiltrosUtentes;
  onChange: (filtros: FiltrosUtentes) => void;
  situacao: SituacaoVisitas;
}

export default function FiltroEstadoVisitas({ id, filtros, onChange, situacao }: Props) {
  return (
    <div>
      <label htmlFor={id} className="form-label text-muted small fw-medium mb-1">Estado das visitas</label>
      <select
        id={id}
        className="form-select form-select-sm"
        value={filtros.estadoVisitas ?? ''}
        disabled={situacao.estado !== 'disponivel'}
        onChange={(e) => onChange({ ...filtros, estadoVisitas: (e.target.value || null) as FiltrosUtentes['estadoVisitas'] })}
      >
        <option value="">Todas</option>
        <option value="ATRASADAS">Visitas atrasadas</option>
        <option value="HOJE">Agendadas para hoje</option>
        <option value="PROXIMOS">Próximos 7 dias</option>
        <option value="FUTUROS">Depois dos próximos 7 dias</option>
        {!situacao.parcial && <option value="SEM_VISITA">Sem visita agendada</option>}
      </select>
      {situacao.estado === 'indisponivel' && <small className="text-danger">Não foi possível carregar as visitas.</small>}
      {situacao.parcial && <small className="text-muted">Só inclui as visitas das suas equipas.</small>}
    </div>
  );
}
