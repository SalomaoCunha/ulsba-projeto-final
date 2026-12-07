import React, { useEffect, useState } from 'react';
import EcraCarregamento from '../components/EcraCarregamento';
import { getRelatorioDashboard } from '../services/relatorioService';
import type {
  AgrupamentoRelatorio,
  RelatorioDashboard,
  UtentesPorPrioridade,
} from '../types/relatorio';

function dataIsoLocal(data: Date): string {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function intervaloInicial(): { dataInicio: string; dataFim: string } {
  const hoje = new Date();
  const inicio = new Date(hoje);
  inicio.setDate(inicio.getDate() - 29);
  return { dataInicio: dataIsoLocal(inicio), dataFim: dataIsoLocal(hoje) };
}

function corSegura(cor: string): string {
  return /^#[0-9a-f]{6}$/i.test(cor) ? cor : '#6c757d';
}

function gradientePrioridades(prioridades: UtentesPorPrioridade[]): string {
  const total = prioridades.reduce((soma, item) => soma + item.total, 0);
  if (total === 0) return 'conic-gradient(#e9ecef 0 100%)';

  let inicio = 0;
  const segmentos = prioridades
    .filter((item) => item.total > 0)
    .map((item) => {
      const fim = inicio + (item.total / total) * 100;
      const segmento = `${corSegura(item.corHex)} ${inicio}% ${fim}%`;
      inicio = fim;
      return segmento;
    });

  return `conic-gradient(${segmentos.join(', ')})`;
}

function rotuloPeriodo(periodo: string, agrupamento: AgrupamentoRelatorio): string {
  const data = new Date(`${periodo}T00:00:00`);
  if (agrupamento === 'mes') {
    return data.toLocaleDateString('pt-PT', { month: 'short', year: '2-digit' });
  }
  const diaMes = data.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' });
  return agrupamento === 'semana' ? `Sem. ${diaMes}` : diaMes;
}

const RelatoriosPage: React.FC = () => {
  const [intervalo] = useState(intervaloInicial);
  const [dataInicio, setDataInicio] = useState(intervalo.dataInicio);
  const [dataFim, setDataFim] = useState(intervalo.dataFim);
  const [agrupamento, setAgrupamento] = useState<AgrupamentoRelatorio>('dia');
  const [relatorio, setRelatorio] = useState<RelatorioDashboard | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const intervaloValido = Boolean(dataInicio && dataFim && dataInicio <= dataFim);

  useEffect(() => {
    if (!intervaloValido) return;
    let ativo = true;

    getRelatorioDashboard({ dataInicio, dataFim, agrupamento })
      .then((dados) => {
        if (!ativo) return;
        setRelatorio(dados);
        setErro(null);
      })
      .catch((erroCarga: unknown) => {
        if (!ativo) return;
        console.error('Falha ao carregar os relatórios:', erroCarga);
        setErro(erroCarga instanceof Error ? erroCarga.message : 'Não foi possível carregar os relatórios.');
      })
      .finally(() => {
        if (ativo) setCarregando(false);
      });

    return () => {
      ativo = false;
    };
  }, [agrupamento, dataFim, dataInicio, intervaloValido]);

  const alterarDataInicio = (valor: string) => {
    setDataInicio(valor);
    setRelatorio(null);
    setErro(null);
    setCarregando(Boolean(valor && dataFim && valor <= dataFim));
  };

  const alterarDataFim = (valor: string) => {
    setDataFim(valor);
    setRelatorio(null);
    setErro(null);
    setCarregando(Boolean(dataInicio && valor && dataInicio <= valor));
  };

  const alterarAgrupamento = (valor: AgrupamentoRelatorio) => {
    setAgrupamento(valor);
    setRelatorio(null);
    setErro(null);
    setCarregando(true);
  };

  if (carregando && !relatorio) {
    return <EcraCarregamento mensagem="A carregar métricas e relatórios." />;
  }

  const serie = relatorio?.visitasPorPeriodo ?? [];
  const maximoVisitas = Math.max(1, ...serie.map((item) => item.total));
  const totalPrioridades = (relatorio?.utentesPorPrioridade ?? [])
    .reduce((soma, item) => soma + item.total, 0);

  return (
    <div className="h-100 overflow-auto">
      <header className="mb-3">
        <h1 className="h4 fw-bold text-dark mb-1">Relatórios</h1>
        <p className="text-muted mb-0 small">Métricas de utentes e visitas</p>
      </header>

      <section className="card shadow-sm border-0 mb-3" aria-label="Filtros do relatório">
        <div className="card-body d-flex flex-wrap align-items-end gap-3">
          <div>
            <label htmlFor="relatorio-data-inicio" className="form-label small mb-1">Data inicial</label>
            <input
              id="relatorio-data-inicio"
              className="form-control form-control-sm"
              type="date"
              value={dataInicio}
              max={dataFim || undefined}
              onChange={(event) => alterarDataInicio(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="relatorio-data-fim" className="form-label small mb-1">Data final</label>
            <input
              id="relatorio-data-fim"
              className="form-control form-control-sm"
              type="date"
              value={dataFim}
              min={dataInicio || undefined}
              onChange={(event) => alterarDataFim(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="relatorio-agrupamento" className="form-label small mb-1">Agrupar visitas por</label>
            <select
              id="relatorio-agrupamento"
              className="form-select form-select-sm"
              value={agrupamento}
              onChange={(event) => alterarAgrupamento(event.target.value as AgrupamentoRelatorio)}
            >
              <option value="dia">Dia</option>
              <option value="semana">Semana</option>
              <option value="mes">Mês</option>
            </select>
          </div>
          {carregando && relatorio && <span className="small text-muted" role="status">A atualizar…</span>}
        </div>
      </section>

      {!intervaloValido && (
        <div className="alert alert-warning py-2" role="alert">
          A data inicial tem de ser anterior ou igual à data final.
        </div>
      )}
      {erro && <div className="alert alert-danger py-2" role="alert">{erro}</div>}

      {relatorio && (
        <>
          <section className="row g-3 mb-3" aria-label="Resumo">
            <div className="col-12 col-md-4">
              <div className="card shadow-sm border-0 h-100">
                <div className="card-body d-flex align-items-center gap-3">
                  <div className="bg-info bg-opacity-10 text-info rounded-circle d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: 52, height: 52 }}>
                    <i className="bi bi-people-fill fs-4"></i>
                  </div>
                  <div>
                    <div className="text-muted small">Total de utentes</div>
                    <div className="fw-bold fs-3 lh-1">{relatorio.resumo.totalUtentes}</div>
                  </div>
                </div>
              </div>
            </div>
            <div className="col-12 col-md-4">
              <div className="card shadow-sm border-0 h-100">
                <div className="card-body d-flex align-items-center gap-3">
                  <div className="bg-primary bg-opacity-10 text-primary rounded-circle d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: 52, height: 52 }}>
                    <i className="bi bi-calendar-check fs-4"></i>
                  </div>
                  <div>
                    <div className="text-muted small">Visitas hoje</div>
                    <div className="fw-bold fs-3 lh-1">{relatorio.resumo.visitasHoje}</div>
                  </div>
                </div>
              </div>
            </div>
            <div className="col-12 col-md-4">
              <div className="card shadow-sm border-0 h-100">
                <div className="card-body d-flex align-items-center gap-3">
                  <div className="bg-danger bg-opacity-10 text-danger rounded-circle d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: 52, height: 52 }}>
                    <i className="bi bi-exclamation-triangle-fill fs-4"></i>
                  </div>
                  <div>
                    <div className="text-muted small">Urgentes pendentes</div>
                    <div className="fw-bold fs-3 lh-1">{relatorio.resumo.urgentesPendentes}</div>
                    <div className="text-muted small">Utentes ativos com visita pendente ou planeada</div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="row g-3 pb-3">
            <div className="col-12 col-xl-7">
              <article className="card shadow-sm border-0 h-100">
                <div className="card-body">
                  <h2 className="h6 fw-bold mb-1">Visitas por {agrupamento}</h2>
                  <p className="text-muted small mb-3">Visitas não canceladas pela data da volta selecionada</p>
                  {serie.length === 0 ? (
                    <p className="text-muted mb-0">Sem visitas no período selecionado.</p>
                  ) : (
                    <div
                      className="d-flex align-items-end gap-2 overflow-auto pb-2"
                      style={{ minHeight: 230 }}
                      role="img"
                      aria-label={`Gráfico de visitas por ${agrupamento}`}
                    >
                      {serie.map((item) => {
                        const altura = item.total === 0 ? 0 : Math.max(3, (item.total / maximoVisitas) * 100);
                        return (
                          <div
                            key={item.periodo}
                            className="d-flex flex-column align-items-center flex-shrink-0"
                            style={{ width: agrupamento === 'dia' ? 42 : 58, height: 220 }}
                            title={`${rotuloPeriodo(item.periodo, agrupamento)}: ${item.total} visitas`}
                          >
                            <span className="small text-muted">{item.total}</span>
                            <div className="d-flex align-items-end justify-content-center flex-grow-1 w-100">
                              <div
                                className="bg-primary rounded-top"
                                style={{ width: '65%', height: `${altura}%` }}
                              />
                            </div>
                            <span className="small text-muted text-nowrap">
                              {rotuloPeriodo(item.periodo, agrupamento)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </article>
            </div>

            <div className="col-12 col-xl-5">
              <article className="card shadow-sm border-0 h-100">
                <div className="card-body">
                  <h2 className="h6 fw-bold mb-1">Utentes por prioridade</h2>
                  <p className="text-muted small mb-3">Utentes não inativos, segundo a prioridade atual</p>
                  {totalPrioridades === 0 ? (
                    <p className="text-muted mb-0">Não existem utentes para apresentar.</p>
                  ) : (
                    <div className="d-flex flex-wrap align-items-center justify-content-center gap-4">
                      <div
                        className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                        style={{
                          width: 180,
                          height: 180,
                          background: gradientePrioridades(relatorio.utentesPorPrioridade),
                        }}
                        role="img"
                        aria-label={`Distribuição por prioridade de ${totalPrioridades} utentes`}
                      >
                        <div className="rounded-circle bg-white d-flex flex-column align-items-center justify-content-center" style={{ width: 105, height: 105 }}>
                          <strong className="fs-4">{totalPrioridades}</strong>
                          <span className="small text-muted">utentes</span>
                        </div>
                      </div>
                      <ul className="list-unstyled mb-0 small">
                        {relatorio.utentesPorPrioridade.map((item) => (
                          <li key={item.nivelUrgenciaId ?? 'sem-prioridade'} className="d-flex align-items-center gap-2 mb-2">
                            <span
                              className="rounded-circle flex-shrink-0"
                              style={{ width: 12, height: 12, backgroundColor: corSegura(item.corHex) }}
                              aria-hidden="true"
                            />
                            <span>{item.designacao}</span>
                            <strong className="ms-auto ps-2">{item.total}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </article>
            </div>
          </section>
        </>
      )}
    </div>
  );
};

export default RelatoriosPage;
