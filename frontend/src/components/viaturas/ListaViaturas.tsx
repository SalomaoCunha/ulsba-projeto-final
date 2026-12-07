import React from 'react';
import type { EstadoViatura, Viatura } from '../../types/viatura';
import { LABEL_ESTADO, calcularProximaRevisao, textoCombustivel, unidadeAutonomia } from './formatoViatura';

export interface ViaturaComEstado {
  viatura: Viatura;
  bloqueadaHoje: boolean;
  totalBloqueios: number;
}

interface Props {
  itens: ViaturaComEstado[];
  aApagarId: number | null;
  onBloqueios: (viatura: Viatura) => void;
  onCalendario: (viatura: Viatura) => void;
  onEditar: (viatura: Viatura) => void;
  onApagar: (viatura: Viatura) => void;
}

const ESTILO_ESTADO: Record<EstadoViatura, string> = {
  OPERACIONAL: 'bg-success-subtle text-success border-success-subtle',
  INATIVA: 'bg-secondary-subtle text-secondary border-secondary-subtle',
  EM_MANUTENCAO: 'bg-warning-subtle text-warning-emphasis border-warning-subtle',
};

// Badge colorido conforme o estado da viatura (ativa/em revisão/inativa).
const BadgeEstado: React.FC<{ estado: EstadoViatura }> = ({ estado }) => (
  <span className={`badge border px-2 py-1 rounded-pill ${ESTILO_ESTADO[estado]}`}>
    {LABEL_ESTADO[estado]}
  </span>
);

const BadgeBloqueadaHoje: React.FC = () => (
  <span className="badge bg-danger-subtle text-danger border border-danger-subtle rounded-pill px-2">
    Bloqueada hoje
  </span>
);

const textoBloqueios = (total: number) => `${total} ${total === 1 ? 'bloqueio' : 'bloqueios'}`;

// Lista da frota dentro do cartão branco principal — cartões em mobile e
// tabela a partir de md. As duas vistas partilham os mesmos cálculos (itens).
const ListaViaturas: React.FC<Props> = ({ itens, aApagarId, onBloqueios, onCalendario, onEditar, onApagar }) => (
  <div className="card shadow-sm border-0 flex-grow-1 bg-white d-flex flex-column overflow-hidden ulsba-table-card-shell">

    {/* Cartões — só em mobile (<md): leitura e toque sem scroll horizontal */}
    <div className="d-md-none">
      {itens.length === 0 ? (
        <div className="p-3 text-muted small">Sem viaturas para mostrar.</div>
      ) : (
        itens.map(({ viatura, bloqueadaHoje, totalBloqueios }) => (
          <div key={viatura.id} className="p-3 border-bottom">
            <div className="d-flex justify-content-between align-items-start gap-2">
              <div style={{ minWidth: 0 }}>
                <div className="fw-semibold text-dark text-truncate">{viatura.matricula}</div>
                <div className="small text-muted text-truncate">{viatura.designacao ?? 'Sem modelo'}</div>
              </div>
              <div className="d-flex flex-wrap justify-content-end gap-1 flex-shrink-0">
                <BadgeEstado estado={viatura.estado} />
                {bloqueadaHoje && <BadgeBloqueadaHoje />}
              </div>
            </div>

            <div className="d-flex flex-wrap gap-3 mt-2 small text-muted">
              <span>
                <i className="bi bi-fuel-pump me-1"></i>
                {textoCombustivel(viatura)}
              </span>
              <span>
                <i className="bi bi-speedometer2 me-1"></i>
                {viatura.autonomia ?? '—'}{' '}{unidadeAutonomia(viatura)}
              </span>
              <span>
                <i className="bi bi-people me-1"></i>
                {viatura.lugares} lugares
              </span>
            </div>

            <div className="d-flex flex-wrap gap-3 mt-1 small text-muted">
              <span>
                <i className="bi bi-calendar-check me-1"></i>
                Próxima revisão: {calcularProximaRevisao(viatura)}
              </span>
            </div>

            {totalBloqueios > 0 && (
              <div className="mt-1">
                <span className="badge bg-danger-subtle text-danger border border-danger-subtle rounded-pill">
                  {textoBloqueios(totalBloqueios)}
                </span>
              </div>
            )}

            <div className="viaturas-mobile-actions d-flex flex-wrap gap-2 mt-2">
              <button
                type="button"
                className="btn btn-sm btn-light border text-danger flex-fill py-2"
                title="Gerir bloqueios / impedimentos por dia"
                aria-label={`Gerir bloqueios de ${viatura.matricula}`}
                onClick={() => onBloqueios(viatura)}
              >
                <i className="bi bi-calendar-x me-1"></i>
                <span className="d-none d-sm-inline">Bloqueios</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-light border text-secondary flex-fill py-2"
                title="Agendar no calendário"
                aria-label={`Agendar ${viatura.matricula} no calendário`}
                onClick={() => onCalendario(viatura)}
              >
                <i className="bi bi-calendar3 me-1"></i>
                <span className="d-none d-sm-inline">Calendário</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-light border text-secondary flex-fill py-2"
                title="Editar viatura"
                aria-label={`Editar ${viatura.matricula}`}
                onClick={() => onEditar(viatura)}
              >
                <i className="bi bi-pencil me-1"></i>
                <span className="d-none d-sm-inline">Editar</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-light border text-danger flex-fill py-2"
                title="Apagar viatura"
                aria-label={`Apagar ${viatura.matricula}`}
                disabled={aApagarId === viatura.id}
                onClick={() => onApagar(viatura)}
              >
                <i className="bi bi-trash me-1"></i>
                <span className="d-none d-sm-inline">Apagar</span>
              </button>
            </div>
          </div>
        ))
      )}
    </div>

    {/* Tabela — a partir de md */}
    <div className="table-responsive flex-grow-1 d-none d-md-block">
      <table className="table table-hover align-middle mb-0">
        <thead className="table-light text-muted small">
          <tr>
            <th className="fw-medium border-bottom-0 ps-4 py-3">Matrícula</th>
            <th className="fw-medium border-bottom-0 py-3">Modelo</th>
            <th className="fw-medium border-bottom-0 py-3">Combustível (Depósito)</th>
            <th className="fw-medium border-bottom-0 py-3">Autonomia</th>
            <th className="fw-medium border-bottom-0 py-3">Lugares</th>
            <th className="fw-medium border-bottom-0 py-3">Próxima Revisão</th>
            <th className="fw-medium border-bottom-0 py-3">Estado / Impedimentos</th>
            <th className="fw-medium border-bottom-0 pe-4 py-3 text-end">Ações</th>
          </tr>
        </thead>
        <tbody className="border-top-0">
          {itens.map(({ viatura, bloqueadaHoje, totalBloqueios }) => (
            <tr key={viatura.id}>
              <td className="ps-4 py-3 fw-medium text-dark">{viatura.matricula}</td>
              <td className="py-3 text-muted">{viatura.designacao ?? '—'}</td>
              <td className="py-3 text-muted">{textoCombustivel(viatura)}</td>
              <td className="py-3 text-muted">
                {viatura.autonomia ?? '—'}{' '}{unidadeAutonomia(viatura)}
              </td>
              <td className="py-3 text-muted">{viatura.lugares}</td>
              <td className="py-3 text-muted">{calcularProximaRevisao(viatura)}</td>
              <td className="py-3">
                <div className="d-flex flex-wrap align-items-center gap-1">
                  <BadgeEstado estado={viatura.estado} />
                  {bloqueadaHoje && <BadgeBloqueadaHoje />}
                  {totalBloqueios > 0 && (
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 ms-1 text-decoration-none text-danger small"
                      onClick={() => onBloqueios(viatura)}
                    >
                      {textoBloqueios(totalBloqueios)}
                    </button>
                  )}
                </div>
              </td>
              <td className="pe-4 py-3 text-end text-nowrap">
                <button
                  type="button"
                  className="btn btn-sm btn-light text-danger shadow-sm border me-1"
                  title="Gerir bloqueios / impedimentos por dia"
                  onClick={() => onBloqueios(viatura)}
                >
                  <i className="bi bi-calendar-x"></i>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-light text-secondary shadow-sm border me-1"
                  title="Agendar no calendário"
                  onClick={() => onCalendario(viatura)}
                >
                  <i className="bi bi-calendar3"></i>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-light text-secondary shadow-sm border me-1"
                  title="Editar viatura"
                  onClick={() => onEditar(viatura)}
                >
                  <i className="bi bi-pencil"></i>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-light text-danger shadow-sm border"
                  title="Apagar viatura"
                  disabled={aApagarId === viatura.id}
                  onClick={() => onApagar(viatura)}
                >
                  <i className="bi bi-trash"></i>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

export default ListaViaturas;
