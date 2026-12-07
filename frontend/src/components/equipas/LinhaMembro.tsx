import React from 'react';
import type { ProfissionalEquipa } from '../../types/equipa';

interface Props {
  profissional: ProfissionalEquipa;
  selecionado: boolean;
  onAlternar: (selecionado: boolean) => void;
  onEditar: () => void;
  onEliminar: () => void;
  onReativar: () => void;
  aEliminar: boolean;
  aReativar: boolean;
}

// Linha de um profissional no seletor de membros do modal de equipa:
// checkbox de membro e ações de editar, eliminar ou reativar.
const LinhaMembro: React.FC<Props> = ({
  profissional, selecionado, onAlternar, onEditar, onEliminar, onReativar, aEliminar, aReativar,
}) => (
  <div className="d-flex align-items-center justify-content-between gap-2">
    <label className="form-check d-flex align-items-center gap-2 mb-0 flex-grow-1">
      <input
        className="form-check-input mt-0"
        type="checkbox"
        checked={selecionado}
        // Um profissional inativo só fica desativado (não selecionável)
        // se ainda não for membro; se já estiver selecionado, mantém-se
        // editável para que seja possível remover a associação.
        disabled={!profissional.ativo && !selecionado}
        onChange={(evento) => onAlternar(evento.target.checked)}
      />
      <span className="form-check-label">
        {profissional.nome} — {profissional.funcao}
        {!profissional.ativo && ' (inativo)'}
      </span>
    </label>
    <div className="d-flex gap-1">
      <button
        type="button"
        className="btn btn-sm btn-outline-secondary"
        onClick={onEditar}
        aria-label={`Editar ${profissional.nome}`}
        title={`Editar ${profissional.nome}`}
      >
        <i className="bi bi-pencil"></i>
      </button>
      {profissional.ativo && (
        <button
          type="button"
          className="btn btn-sm btn-outline-danger"
          onClick={onEliminar}
          disabled={aEliminar}
          aria-label={`Eliminar ${profissional.nome}`}
          title={`Eliminar ${profissional.nome}`}
        >
          <i className="bi bi-trash"></i>
        </button>
      )}
      {!profissional.ativo && (
        <button
          type="button"
          className="btn btn-sm btn-outline-success"
          onClick={onReativar}
          disabled={aReativar}
          aria-label={`Reativar ${profissional.nome}`}
          title={`Reativar ${profissional.nome}`}
        >
          <i className="bi bi-arrow-counterclockwise me-1"></i>Reativar
        </button>
      )}
    </div>
  </div>
);

export default LinhaMembro;
