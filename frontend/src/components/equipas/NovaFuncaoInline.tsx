import React from 'react';

interface Props {
  designacao: string;
  onAlterar: (valor: string) => void;
  onAdicionar: () => void;
  onCancelar: () => void;
  aGuardar: boolean;
  erro: string | null;
  className?: string;
}

// Caixa para criar uma nova função clínica a partir do seletor de função
// (no formulário de novo profissional ou na edição de um profissional).
const NovaFuncaoInline: React.FC<Props> = ({
  designacao, onAlterar, onAdicionar, onCancelar, aGuardar, erro, className = 'border rounded p-2 bg-white',
}) => (
  <div className={className}>
    <label className="form-label small text-muted mb-1">
      Nova função clínica (ex.: Psicólogo, Fisioterapeuta)
    </label>
    <div className="d-flex gap-2">
      <input
        className="form-control form-control-sm"
        value={designacao}
        onChange={(evento) => onAlterar(evento.target.value)}
        placeholder="Designação da função"
        aria-label="Designação da nova função"
        autoFocus
      />
      <button
        type="button"
        className="btn btn-sm btn-success flex-shrink-0"
        onClick={onAdicionar}
        disabled={aGuardar}
      >
        {aGuardar ? 'A adicionar...' : 'Adicionar'}
      </button>
      <button
        type="button"
        className="btn btn-sm btn-outline-secondary flex-shrink-0"
        onClick={onCancelar}
        disabled={aGuardar}
      >
        Cancelar
      </button>
    </div>
    {erro && (
      <div className="small text-danger mt-1 mb-0">{erro}</div>
    )}
  </div>
);

export default NovaFuncaoInline;
