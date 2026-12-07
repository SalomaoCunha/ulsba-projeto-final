import React from 'react';
import type { EstadoViatura, TipoMotorizacao, UnidadeAutonomia, Viatura } from '../../types/viatura';
import { LABEL_MOTORIZACAO, formatarDataParaInput } from './formatoViatura';

interface Props {
  viatura: Viatura;
  modoCriacao: boolean;
  onAlterar: (viatura: Viatura) => void;
  onGuardar: (evento: React.FormEvent) => void;
  onFechar: () => void;
  aGuardar: boolean;
  erro: string | null;
}

// Modal de criação / edição de uma viatura da frota.
const ModalViatura: React.FC<Props> = ({ viatura, modoCriacao, onAlterar, onGuardar, onFechar, aGuardar, erro }) => {
  const alterar = (campos: Partial<Viatura>) => onAlterar({ ...viatura, ...campos });

  return (
    <div
      className="modal d-block"
      tabIndex={-1}
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
    >
      <div className="modal-dialog modal-dialog-centered modal-lg">
        <div className="modal-content border-0 shadow">
          <form onSubmit={onGuardar}>
            <div className="modal-header">
              <h5 className="modal-title fw-bold">
                {modoCriacao ? 'Nova Viatura' : `Editar Viatura — ${viatura.matricula}`}
              </h5>
              <button type="button" className="btn-close" onClick={onFechar}></button>
            </div>

            <div className="modal-body">
              {erro && <div className="alert alert-danger small" role="alert">{erro}</div>}
              <div className="row g-3">
                <div className="col-12 col-md-6">
                  <label className="form-label small fw-medium text-muted">Matrícula *</label>
                  <input
                    type="text"
                    className="form-control"
                    value={viatura.matricula}
                    onChange={(e) => alterar({ matricula: e.target.value })}
                    placeholder="Ex: AA-12-BB"
                    required
                  />
                </div>

                <div className="col-12 col-md-6">
                  <label className="form-label small fw-medium text-muted">Modelo / Designação *</label>
                  <input
                    type="text"
                    className="form-control"
                    value={viatura.designacao ?? ''}
                    onChange={(e) => alterar({ designacao: e.target.value })}
                    placeholder="Ex: Renault Kangoo"
                    required
                  />
                </div>

                <div className="col-6 col-md-3">
                  <label className="form-label small fw-medium text-muted">Combustível</label>
                  <select
                    className="form-select"
                    value={viatura.tipo_motorizacao}
                    onChange={(e) => alterar({ tipo_motorizacao: e.target.value as TipoMotorizacao })}
                  >
                    {(Object.entries(LABEL_MOTORIZACAO) as [TipoMotorizacao, string][]).map(
                      ([chave, label]) => (
                        <option key={chave} value={chave}>
                          {label}
                        </option>
                      ),
                    )}
                  </select>
                </div>

                <div className="col-6 col-md-3">
                  <label className="form-label small fw-medium text-muted">Depósito / Bateria</label>
                  <input
                    type="text"
                    className="form-control"
                    value={viatura.capacidade_deposito ?? ''}
                    onChange={(e) => alterar({ capacidade_deposito: e.target.value || null })}
                    placeholder="Ex: 54 L ou 50 kWh"
                  />
                </div>

                <div className="col-6 col-md-3">
                  <label className="form-label small fw-medium text-muted">Autonomia</label>
                  <input
                    type="number"
                    min={0}
                    className="form-control"
                    value={viatura.autonomia ?? ''}
                    onChange={(e) => alterar({ autonomia: e.target.value === '' ? null : Number(e.target.value) })}
                  />
                </div>

                <div className="col-6 col-md-3">
                  <label className="form-label small fw-medium text-muted">Unidade</label>
                  <select
                    className="form-select"
                    value={viatura.unidade_autonomia ?? 'KM'}
                    onChange={(e) => alterar({ unidade_autonomia: e.target.value as UnidadeAutonomia })}
                  >
                    <option value="KM">km</option>
                    <option value="PERCENTAGEM">%</option>
                  </select>
                </div>

                <div className="col-6 col-md-4">
                  <label className="form-label small fw-medium text-muted">Lugares</label>
                  <input
                    type="number"
                    min={1}
                    max={9}
                    className="form-control"
                    value={viatura.lugares}
                    onChange={(e) => alterar({ lugares: Number(e.target.value) })}
                    required
                  />
                </div>

                <div className="col-12 col-md-4">
                  <label className="form-label small fw-medium text-muted">Estado</label>
                  <select
                    className="form-select"
                    value={viatura.estado}
                    onChange={(e) => alterar({ estado: e.target.value as EstadoViatura })}
                  >
                    <option value="OPERACIONAL">Ativa</option>
                    <option value="EM_MANUTENCAO">Em revisão</option>
                    <option value="INATIVA">Inativa</option>
                  </select>
                </div>

                <div className="col-12 col-md-6">
                  <label className="form-label small fw-medium text-muted">Última Revisão</label>
                  <input
                    type="date"
                    className="form-control"
                    value={formatarDataParaInput(viatura.data_ultima_revisao)}
                    onChange={(e) => alterar({ data_ultima_revisao: e.target.value || null })}
                  />
                </div>

                <div className="col-12 col-md-6">
                  <label className="form-label small fw-medium text-muted">
                    Periodicidade da Revisão (meses)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    className="form-control"
                    value={viatura.periodicidade_revisao_meses ?? ''}
                    onChange={(e) =>
                      alterar({ periodicidade_revisao_meses: e.target.value === '' ? null : Number(e.target.value) })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-light border" onClick={onFechar}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-success px-4" disabled={aGuardar}>
                <i className="bi bi-save me-2"></i>
                {aGuardar ? 'A guardar...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default ModalViatura;
