import React from 'react';
import type { ProfissionalEquipa } from '../../types/equipa';

interface Props {
  profissionais: ProfissionalEquipa[];
  aReativarId: number | null;
  onReativar: (profissional: ProfissionalEquipa) => void;
}

// Lista dos profissionais desativados, com a ação de os reativar.
// Não mostra nada se não houver nenhum inativo.
const ProfissionaisInativos: React.FC<Props> = ({ profissionais, aReativarId, onReativar }) => {
  const inativos = profissionais.filter((profissional) => !profissional.ativo);
  if (inativos.length === 0) return null;

  return (
    <section className="mt-4" aria-labelledby="profissionais-inativos-titulo">
      <h2 id="profissionais-inativos-titulo" className="h6 fw-semibold mb-2">Profissionais inativos</h2>
      <div className="list-group">
        {inativos.map((profissional) => (
          <div key={profissional.id} className="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2">
            <span>{profissional.nome} <span className="text-muted">— {profissional.funcao}</span></span>
            <button type="button" className="btn btn-sm btn-outline-success" onClick={() => onReativar(profissional)} disabled={aReativarId === profissional.id}>
              <i className="bi bi-arrow-counterclockwise me-1" />Reativar
            </button>
          </div>
        ))}
      </div>
    </section>
  );
};

export default ProfissionaisInativos;
