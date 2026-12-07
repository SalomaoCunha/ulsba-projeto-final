import React from 'react';
import type { Equipa } from '../../types/equipa';

interface Props {
  equipa: Equipa;
  aApagar: boolean;
  onEditar: () => void;
  onApagar: () => void;
}

// Cartão de uma equipa na grelha da página Equipas: código, estado,
// designação, membros e as ações de editar/apagar.
const CartaoEquipa: React.FC<Props> = ({ equipa, aApagar, onEditar, onApagar }) => (
  <div className="ulsba-card h-100">
    <div className="d-flex justify-content-between align-items-start">
      <div>
        <div className="d-flex align-items-center gap-2 mb-1">
          <h6 className="fw-bold mb-0">Equipa {equipa.codigo}</h6>
          {!equipa.ativa && (
            <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle">
              Inativa
            </span>
          )}
        </div>
        {equipa.designacao && (
          <p className="text-muted small mb-2">{equipa.designacao}</p>
        )}
      </div>
      <div className="d-flex gap-1">
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary"
          onClick={onEditar}
          aria-label={`Editar equipa ${equipa.codigo}`}
          title={`Editar equipa ${equipa.codigo}`}
        >
          <i className="bi bi-pencil"></i>
        </button>
        <button
          type="button"
          className="btn btn-sm btn-outline-danger"
          onClick={onApagar}
          disabled={aApagar}
          aria-label={`Apagar equipa ${equipa.codigo}`}
          title={`Apagar equipa ${equipa.codigo}`}
        >
          <i className="bi bi-trash"></i>
        </button>
      </div>
    </div>

    <div>
      <p className="text-muted small fw-medium mb-1">Profissionais</p>
      {equipa.membros.length > 0 ? (
        equipa.membros.map((membro) => (
          <div key={membro.id}>{membro.nome} — {membro.funcao}</div>
        ))
      ) : (
        <div className="small text-muted">Sem profissionais associados</div>
      )}
    </div>
  </div>
);

export default CartaoEquipa;
