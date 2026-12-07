import React, { useState } from 'react';
import { format } from 'date-fns';
import { criarBloqueioViatura } from '../../services/viaturaService';
import type { BloqueioViatura, TipoBloqueioViatura, Viatura } from '../../types/viatura';
import { LABEL_TIPO_BLOQUEIO, formatarDataPt } from './formatoViatura';

interface Props {
  viatura: Viatura;
  // Bloqueios desta viatura, já ordenados por data de início.
  bloqueios: BloqueioViatura[];
  onCriado: (bloqueio: BloqueioViatura) => void;
  onPedirRemocao: (bloqueio: BloqueioViatura) => void;
  onVerCalendario: () => void;
  onFechar: () => void;
}

// Modal de impedimentos / bloqueios por dia de uma viatura: formulário para
// registar um bloqueio novo e lista dos já registados. O formulário começa
// sempre limpo (data de hoje, sem motivo), porque o modal é montado de novo
// cada vez que é aberto.
const ModalBloqueios: React.FC<Props> = ({ viatura, bloqueios, onCriado, onPedirRemocao, onVerCalendario, onFechar }) => {
  const hojeIso = format(new Date(), 'yyyy-MM-dd');
  const [inicio, setInicio] = useState(hojeIso);
  const [fim, setFim] = useState(hojeIso);
  const [tipo, setTipo] = useState<TipoBloqueioViatura>('MANUTENCAO');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [aGuardar, setAGuardar] = useState(false);

  // Valida que a data de início foi indicada e que a data de fim (se vazia,
  // assume-se igual à de início — bloqueio de um único dia) não é anterior.
  const adicionar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);

    if (!inicio) {
      setErro('Selecione a data de início do bloqueio.');
      return;
    }

    const fimEfetivo = fim || inicio;
    if (fimEfetivo < inicio) {
      setErro('A data de fim não pode ser anterior à data de início.');
      return;
    }

    setAGuardar(true);
    try {
      const criado = await criarBloqueioViatura(viatura.id, {
        data_inicio: inicio,
        data_fim: fimEfetivo,
        tipo,
        motivo: motivo.trim() || null,
      });
      onCriado(criado);
      setMotivo('');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível registar o bloqueio.');
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <div
      className="modal d-block"
      tabIndex={-1}
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
    >
      <div className="modal-dialog modal-dialog-centered modal-lg">
        <div className="modal-content border-0 shadow">
          <div className="modal-header">
            <div>
              <h5 className="modal-title fw-bold mb-0">
                Impedimentos — {viatura.matricula}
              </h5>
              <div className="small text-muted">
                {viatura.designacao ?? 'Sem modelo'} · Os dias bloqueados ficam marcados no calendário e excluídos do agendamento
              </div>
            </div>
            <button type="button" className="btn-close" onClick={onFechar}></button>
          </div>

          <div className="modal-body">
            {/* Formulário para registar novo bloqueio */}
            <form onSubmit={adicionar} className="bg-light rounded p-3 mb-4">
              <h6 className="fw-bold small text-dark mb-3">Registar novo bloqueio por dia</h6>

              {erro && (
                <div className="alert alert-danger py-2 small mb-3">{erro}</div>
              )}

              <div className="row g-2">
                <div className="col-6 col-md-3">
                  <label className="form-label small text-muted mb-1">Data início *</label>
                  <input
                    type="date"
                    className="form-control form-control-sm"
                    value={inicio}
                    onChange={(e) => {
                      setInicio(e.target.value);
                      if (!fim || fim < e.target.value) {
                        setFim(e.target.value);
                      }
                    }}
                    required
                  />
                </div>

                <div className="col-6 col-md-3">
                  <label className="form-label small text-muted mb-1">Data fim</label>
                  <input
                    type="date"
                    className="form-control form-control-sm"
                    min={inicio}
                    value={fim}
                    onChange={(e) => setFim(e.target.value)}
                  />
                </div>

                <div className="col-12 col-md-6">
                  <label className="form-label small text-muted mb-1">Tipo de impedimento</label>
                  <select
                    className="form-select form-select-sm"
                    value={tipo}
                    onChange={(e) => setTipo(e.target.value as TipoBloqueioViatura)}
                  >
                    <option value="MANUTENCAO">Manutenção / Revisão</option>
                    <option value="INDISPONIBILIDADE">Indisponibilidade pontual</option>
                  </select>
                </div>

                <div className="col-12 col-md-9">
                  <label className="form-label small text-muted mb-1">Motivo (opcional)</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="Ex: Revisão anual na oficina, inspeção periódica..."
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                  />
                </div>

                <div className="col-12 col-md-3 d-flex align-items-end">
                  <button
                    type="submit"
                    className="btn btn-danger btn-sm w-100"
                    disabled={aGuardar}
                  >
                    <i className="bi bi-plus-circle me-1"></i>
                    {aGuardar ? 'A registar...' : 'Bloquear'}
                  </button>
                </div>
              </div>
            </form>

            {/* Lista de bloqueios registados */}
            <h6 className="fw-bold small text-dark mb-2">Bloqueios registados</h6>
            {bloqueios.length === 0 ? (
              <p className="text-muted small mb-0">
                Esta viatura não tem dias bloqueados registados.
              </p>
            ) : (
              <div className="list-group list-group-flush border rounded">
                {bloqueios.map((bloq) => (
                  <div
                    key={bloq.id}
                    className="list-group-item d-flex justify-content-between align-items-center gap-2 py-2"
                  >
                    <div>
                      <div className="fw-medium small text-dark">
                        {bloq.data_inicio === bloq.data_fim
                          ? formatarDataPt(bloq.data_inicio)
                          : `${formatarDataPt(bloq.data_inicio)} → ${formatarDataPt(bloq.data_fim)}`}
                        <span
                          className={`badge ms-2 ${
                            bloq.tipo === 'MANUTENCAO'
                              ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
                              : 'bg-danger-subtle text-danger border border-danger-subtle'
                          }`}
                        >
                          {LABEL_TIPO_BLOQUEIO[bloq.tipo]}
                        </span>
                      </div>
                      {bloq.motivo && (
                        <div className="text-muted small">{bloq.motivo}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-danger"
                      title="Remover bloqueio"
                      onClick={() => onPedirRemocao(bloq)}
                    >
                      <i className="bi bi-trash"></i>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="modal-footer justify-content-between">
            <button
              type="button"
              className="btn btn-outline-success btn-sm"
              onClick={onVerCalendario}
            >
              <i className="bi bi-calendar3 me-1"></i>
              Ver no Calendário
            </button>
            <button type="button" className="btn btn-light border btn-sm" onClick={onFechar}>
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ModalBloqueios;
