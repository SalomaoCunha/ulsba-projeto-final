import { BASE_BEJA } from '@/config/baseBeja';
import type { FiltrosUtentes } from '../utils/filtrosUtentes';

interface Props {
  id: string;
  filtros: FiltrosUtentes;
  onChange: (filtros: FiltrosUtentes) => void;
}

export default function FiltroProximidade({ id, filtros, onChange }: Props) {
  const referencia = filtros.referencia ?? BASE_BEJA;
  return (
    <div>
      <label htmlFor={id} className="form-label text-muted small fw-medium mb-1">Proximidade</label>
      <select
        id={id}
        className="form-select form-select-sm"
        value={filtros.raioKm ?? ''}
        onChange={(e) => onChange({ ...filtros, raioKm: e.target.value ? Number(e.target.value) : null })}
      >
        <option value="">Todas as distâncias</option>
        {[5, 10, 20, 50].map((km) => <option key={km} value={km}>Até {km} km</option>)}
      </select>
      <small className="text-muted d-block">Referência: <strong>{referencia.nome}</strong> (linha reta)</small>
    </div>
  );
}
