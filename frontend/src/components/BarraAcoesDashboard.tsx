import React from 'react';
import { useNavigate } from 'react-router-dom';
import type { ResumoUtentes } from '../utils/calcularResumoUtentes';

// Barra de ações do topo do Dashboard: botões de navegação rápida (gerar
// rota ótima, ver lista de utentes) e resumo do conjunto carregado do servidor.
const BarraAcoesDashboard: React.FC<{ resumo: ResumoUtentes }> = ({ resumo }) => {
  const navigate = useNavigate(); // Ferramenta do React para navegar entre páginas

  return (
    <div className="card shadow-sm border-0">
      <div className="card-body py-2 px-3 d-flex flex-wrap justify-content-between align-items-center gap-3">
        <div className="d-flex flex-wrap gap-2">
          <button
            className="btn btn-success fw-medium d-flex align-items-center gap-2 px-4 shadow-sm"
            onClick={() => navigate('/rotas')}
          >
            <i className="bi bi-signpost-split-fill"></i> Gerar Rota Ótima
          </button>

          <button
            className="btn btn-light border text-dark fw-medium d-flex align-items-center gap-2 px-4 shadow-sm"
            onClick={() => navigate('/utentes')}
          >
            <i className="bi bi-list-ul"></i> Ver Lista de Utentes
          </button>
        </div>

        <div
          className="d-flex flex-wrap justify-content-around flex-grow-1 gap-3 small text-muted"
          role="group"
          aria-label="Resumo dos utentes"
        >
          <div className="d-flex align-items-center gap-2">
            <i className="bi bi-people-fill text-info"></i>
            <span>Utentes no mapa: <strong className="text-dark">{resumo.totalNoMapa}</strong></span>
          </div>
          <div className="d-flex align-items-center gap-2">
            <i className="bi bi-exclamation-triangle-fill text-danger"></i>
            <span>Urgentes (0-2 dias): <strong className="text-dark">{resumo.totalUrgentes}</strong></span>
          </div>
          <div className="d-flex align-items-center gap-2">
            <i className="bi bi-clock-fill text-success"></i>
            <span>Não urgentes: <strong className="text-dark">{resumo.totalNaoUrgentes}</strong></span>
          </div>
          {resumo.totalSemPrioridade > 0 && (
            <div className="d-flex align-items-center gap-2">
              <i className="bi bi-question-circle text-secondary"></i>
              <span>Sem prioridade: <strong className="text-dark">{resumo.totalSemPrioridade}</strong></span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default BarraAcoesDashboard;