import { BASE_BEJA } from '@/config/baseBeja';
import type { FiltrosUtentes } from '../utils/filtrosUtentes';

interface Props {
  id: string;
  filtros: FiltrosUtentes;
  onChange: (filtros: FiltrosUtentes) => void;
  // Só nas páginas com mapa: liga/desliga a escolha do ponto com um clique.
  onEscolherNoMapa?: () => void;
  aEscolherNoMapa?: boolean;
}

export default function FiltroProximidade({ id, filtros, onChange, onEscolherNoMapa, aEscolherNoMapa = false }: Props) {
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
      {(onEscolherNoMapa || filtros.referencia) && (
        <div className="d-flex flex-wrap gap-2 mt-2">
          {onEscolherNoMapa && (
            <button type="button" className="btn btn-outline-secondary btn-sm" aria-pressed={aEscolherNoMapa} onClick={onEscolherNoMapa}>
              <i className={`bi ${aEscolherNoMapa ? 'bi-x-lg' : 'bi-geo-alt'} me-1`} aria-hidden="true"></i>
              {aEscolherNoMapa ? 'Cancelar escolha' : 'Escolher no mapa'}
            </button>
          )}
          {filtros.referencia && (
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => onChange({ ...filtros, referencia: null })}>
              <i className="bi bi-hospital me-1" aria-hidden="true"></i>
              Usar a Base
            </button>
          )}
        </div>
      )}
    </div>
  );
}
