import React from 'react';
import { useNavigate } from 'react-router-dom';

// Barra de ações do topo do Dashboard: botões de navegação rápida (gerar
// rota ótima, ver lista de utentes). O resumo estatístico que estava aqui
// (3 números fixos no código, nunca ligados a dados reais) mudou-se para a
// página Relatórios, que é o sítio certo para métricas — ver RelatoriosPage.tsx.
const BarraAcoesDashboard: React.FC = () => {
  const navigate = useNavigate(); // Ferramenta do React para navegar entre páginas

  return (
    <div className="card shadow-sm border-0">
      <div className="card-body p-2 d-flex flex-wrap gap-3">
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
    </div>
  );
};

export default BarraAcoesDashboard;