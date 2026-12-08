import { LABEL_ESTADO_VOLTA, COR_ESTADO_VOLTA } from '../../config/estadoVolta';
import type { EstadoVolta, EstadoVisita } from '../../types/volta';
import { LABEL_ESTADO_VISITA, COR_ESTADO_VISITA, type VistaAgenda } from './tiposAgenda';

const PontoCor = ({ cor }: { cor: string }) => (
  <span
    className="rounded-circle d-inline-block"
    style={{ width: '10px', height: '10px', backgroundColor: cor }}
  />
);

// Legenda de cores: estados de visita na vista Utente, ou estados de volta +
// indicação de viatura bloqueada nas outras vistas.
function LegendaAgenda({ vista }: { vista: VistaAgenda }) {
  return (
    <div className="d-flex flex-wrap gap-3 mt-3 small text-muted">
      {vista === 'utente' ? (
        (Object.keys(LABEL_ESTADO_VISITA) as EstadoVisita[]).map((chave) => (
          <span key={chave} className="d-flex align-items-center gap-1">
            <PontoCor cor={COR_ESTADO_VISITA[chave]} />
            {LABEL_ESTADO_VISITA[chave]}
          </span>
        ))
      ) : (
        <>
          {(Object.keys(LABEL_ESTADO_VOLTA) as EstadoVolta[]).map((chave) => (
            <span key={chave} className="d-flex align-items-center gap-1">
              <PontoCor cor={COR_ESTADO_VOLTA[chave]} />
              {LABEL_ESTADO_VOLTA[chave]}
            </span>
          ))}
          <span className="d-flex align-items-center gap-1">
            <span
              className="rounded d-inline-block"
              style={{
                width: '12px',
                height: '12px',
                backgroundColor: 'rgba(220, 53, 69, 0.22)',
                border: '1px dashed rgba(220, 53, 69, 0.7)',
              }}
            />
            Viatura indisponível / bloqueada
          </span>
        </>
      )}
    </div>
  );
}

export default LegendaAgenda;
