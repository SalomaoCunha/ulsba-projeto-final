import React, { useEffect, useState } from 'react';
import { getUtentes } from '../services/utenteService';
import type { Utente } from '../types/utente';
import EcraCarregamento from '../components/EcraCarregamento';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';

// Níveis de prioridade "Urgente X dias" (vs. "Não urgente X") — mesma
// distinção usada no painel de prioridades do Dashboard (config/niveis.ts),
// repetida aqui em vez de importada porque só precisamos do prefixo, não da
// cor/ícone de cada nível.
function ehUrgente(prioridade: string): boolean {
  return prioridade.startsWith('Urgente');
}

// Página de métricas e relatórios: resumo do estado atual dos utentes.
// Calculado a partir dos dados já existentes (GET /utentes), sem endpoint de
// agregação próprio — só estes 3 indicadores precisam disto; o resto do
// módulo (gráficos de visitas por período, atividade de profissionais,
// alerta de utentes sem visita há X dias) ainda está por implementar.
const RelatoriosPage: React.FC = () => {
  const [utentes, setUtentes] = useState<Utente[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    comAtrasoMinimo(getUtentes())
      .then(setUtentes)
      .catch((e) => {
        console.error('Falha ao carregar utentes para os relatórios:', e);
        setErro('Não foi possível carregar os dados dos utentes.');
      })
      .finally(() => setCarregando(false));
  }, []);

  if (carregando) {
    return (
      <EcraCarregamento mensagem="A ligar ao servidor. Na primeira vez pode demorar um pouco mais (o servidor estava a dormir)." />
    );
  }

  const utentesAtivos = utentes.filter((u) => u.estado === 'Ativo');
  const totalUrgentes = utentesAtivos.filter((u) => ehUrgente(u.prioridade)).length;
  const totalNaoUrgentes = utentesAtivos.length - totalUrgentes;

  const cartoes = [
    {
      icone: 'bi-people-fill',
      cor: 'info',
      label: 'Utentes ativos',
      valor: utentesAtivos.length,
    },
    {
      icone: 'bi-exclamation-triangle-fill',
      cor: 'danger',
      label: 'Urgentes (0-2 dias)',
      valor: totalUrgentes,
    },
    {
      icone: 'bi-clock-fill',
      cor: 'success',
      label: 'Não urgentes',
      valor: totalNaoUrgentes,
    },
  ];

  return (
    <div className="h-100 d-flex flex-column">
      <div className="mb-4">
        <h1 className="h4 fw-bold text-dark mb-1">Relatórios</h1>
        <p className="text-muted mb-0 small">Resumo do estado atual dos utentes</p>
      </div>

      {erro && <div className="alert alert-danger">{erro}</div>}

      <div className="row g-3">
        {cartoes.map((cartao) => (
          <div key={cartao.label} className="col-12 col-md-4">
            <div className="card shadow-sm border-0 h-100">
              <div className="card-body d-flex align-items-center gap-3">
                <div
                  className={`bg-${cartao.cor} bg-opacity-10 text-${cartao.cor} rounded-circle d-flex align-items-center justify-content-center flex-shrink-0`}
                  style={{ width: '56px', height: '56px' }}
                >
                  <i className={`bi ${cartao.icone} fs-4`}></i>
                </div>
                <div>
                  <div className="text-muted small">{cartao.label}</div>
                  <div className="fw-bold fs-3 text-dark lh-1">{cartao.valor}</div>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card shadow-sm border-0 flex-grow-1 mt-3 d-flex align-items-center justify-content-center bg-white">
        <div className="text-center text-muted p-5">
          <div
            className="bg-success bg-opacity-10 text-success rounded-circle d-inline-flex align-items-center justify-content-center mb-4"
            style={{ width: '100px', height: '100px' }}
          >
            <i className="bi bi-bar-chart" style={{ fontSize: '3rem' }}></i>
          </div>
          <h5 className="fw-bold text-dark mb-2">Mais indicadores em construção</h5>
          <p className="mb-0 mx-auto" style={{ maxWidth: '420px' }}>
            Gráfico de visitas por dia/semana/mês, atividade de profissionais e alerta de
            utentes sem visita há mais de X dias ainda não estão implementados.
          </p>
        </div>
      </div>
    </div>
  );
};

export default RelatoriosPage;
