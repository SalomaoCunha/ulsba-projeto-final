import React, { useEffect, useState } from 'react';
import EcraCarregamento from '../components/EcraCarregamento';
import GraficoPrioridades from '../components/relatorios/GraficoPrioridades';
import GraficoVisitas from '../components/relatorios/GraficoVisitas';
import { getRelatorioDashboard } from '../services/relatorioService';
import type { AgrupamentoRelatorio, RelatorioDashboard } from '../types/relatorio';
import { getUtentes } from '../services/utenteService';
import './RelatoriosPage.css';

const AGRUPAMENTOS: Array<{ valor: AgrupamentoRelatorio; rotulo: string; nome: string }> = [
  { valor: 'dia', rotulo: 'Dia', nome: 'dia' },
  { valor: 'semana', rotulo: 'Semana', nome: 'semana' },
  { valor: 'mes', rotulo: 'Mês', nome: 'mês' },
];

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

interface IndicadorProps {
  rotulo: string;
  valor: number;
  icone: string;
  corIcone: string;
  nota?: string;
}

const Indicador: React.FC<IndicadorProps> = ({ rotulo, valor, icone, corIcone, nota }) => (
  <div className="rel-cartao rel-indicador">
    <div className="rel-indicador-topo">
      <span>{rotulo}</span>
      <span className={`rel-indicador-icone d-none d-sm-inline-flex ${corIcone}`} aria-hidden="true">
        <i className={`bi ${icone}`}></i>
      </span>
    </div>
    <div className="rel-indicador-valor">{valor}</div>
    {nota && <div className="rel-indicador-nota d-none d-md-block">{nota}</div>}
  </div>
);

const RelatoriosPage: React.FC = () => {
  const [intervalo] = useState(intervaloInicial);
  const [dataInicio, setDataInicio] = useState(intervalo.dataInicio);
  const [dataFim, setDataFim] = useState(intervalo.dataFim);
  const [agrupamento, setAgrupamento] = useState<AgrupamentoRelatorio>('dia');
  const [relatorio, setRelatorio] = useState<RelatorioDashboard | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [equipa, setEquipa] = useState('');
  const [concelho, setConcelho] = useState('');
  const [opcoesEquipa, setOpcoesEquipa] = useState<string[]>([]);
  const [opcoesConcelho, setOpcoesConcelho] = useState<string[]>([]);

  useEffect(() => {
    getUtentes().then((utentes) => {
      setOpcoesEquipa([...new Set(utentes.map((u) => u.equipaResponsavel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt')));
      setOpcoesConcelho([...new Set(utentes.map((u) => u.concelho).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt')));
    }).catch(() => undefined);
  }, []);

  const intervaloValido = Boolean(dataInicio && dataFim && dataInicio <= dataFim);

  useEffect(() => {
    if (!intervaloValido) return;
    let ativo = true;

    getRelatorioDashboard({ dataInicio, dataFim, agrupamento, equipa: equipa || undefined, concelho: concelho || undefined })
      .then((dados) => {
        if (!ativo) return;
        setRelatorio(dados);
        setErro(null);
      })
      .catch((erroCarga: unknown) => {
        if (!ativo) return;
        console.error('Falha ao carregar os relatórios:', erroCarga);
        setRelatorio(null);
        setErro(erroCarga instanceof Error ? erroCarga.message : 'Não foi possível carregar os relatórios.');
      })
      .finally(() => {
        if (ativo) setCarregando(false);
      });

    return () => {
      ativo = false;
    };
  }, [agrupamento, concelho, dataFim, dataInicio, equipa, intervaloValido]);

  // Ao mudar um filtro, os dados anteriores ficam visíveis (esbatidos) até chegarem os novos.
  const alterarDataInicio = (valor: string) => {
    setDataInicio(valor);
    setErro(null);
    setCarregando(Boolean(valor && dataFim && valor <= dataFim));
  };

  const alterarDataFim = (valor: string) => {
    setDataFim(valor);
    setErro(null);
    setCarregando(Boolean(dataInicio && valor && dataInicio <= valor));
  };

  const alterarAgrupamento = (valor: AgrupamentoRelatorio) => {
    if (valor === agrupamento) return;
    setAgrupamento(valor);
    setErro(null);
    setCarregando(intervaloValido);
  };

  if (carregando && !relatorio) {
    return <EcraCarregamento mensagem="A carregar métricas e relatórios." />;
  }

  const nomeAgrupamento = AGRUPAMENTOS.find((item) => item.valor === agrupamento)?.nome ?? agrupamento;
  const totalVisitas = (relatorio?.visitasPorPeriodo ?? []).reduce((soma, item) => soma + item.total, 0);
  const totalPrioridades = (relatorio?.utentesPorPrioridade ?? []).reduce((soma, item) => soma + item.total, 0);

  const exportarCsv = () => {
    if (!relatorio) return;
    const escapar = (valor: string | number) => `"${String(valor).replaceAll('"', '""')}"`;
    const linhas = [
      ['Indicador', 'Período / categoria', 'Total'],
      ['Filtro', 'Período', `${dataInicio} a ${dataFim}`],
      ['Filtro', 'Equipa', equipa || 'Todas'],
      ['Filtro', 'Concelho', concelho || 'Todos'],
      ['Utentes', 'Resumo', relatorio.resumo.totalUtentes],
      ['Visitas hoje', 'Resumo', relatorio.resumo.visitasHoje],
      ['Urgentes pendentes', 'Resumo', relatorio.resumo.urgentesPendentes],
      ...relatorio.visitasPorPeriodo.map((item) => ['Visitas', item.periodo, item.total]),
      ...relatorio.utentesPorPrioridade.map((item) => ['Utentes por prioridade', item.designacao, item.total]),
    ];
    const csv = `\uFEFF${linhas.map((linha) => linha.map(escapar).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `relatorio-${dataInicio}-${dataFim}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="h-100 overflow-auto rel-pagina">
      <header className="mb-3">
        <h1 className="h4 fw-bold text-dark mb-1">Relatórios</h1>
        <p className="text-muted mb-0 small">Métricas de utentes e visitas</p>
      </header>

      <section className="rel-cartao mb-3" aria-label="Filtros do relatório">
        <div className="row g-2 align-items-end">
          <div className="col-6 col-md-auto">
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
          <div className="col-6 col-md-auto">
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
          <div className="col-12 col-md-auto">
            <span className="form-label small mb-1 d-block" id="relatorio-agrupamento">Agrupar visitas por</span>
            <div className="btn-group btn-group-sm rel-agrupamento" role="group" aria-labelledby="relatorio-agrupamento">
              {AGRUPAMENTOS.map((item) => (
                <button
                  key={item.valor}
                  type="button"
                  className={`btn ${agrupamento === item.valor ? 'btn-primary' : 'btn-outline-secondary'}`}
                  aria-pressed={agrupamento === item.valor}
                  onClick={() => alterarAgrupamento(item.valor)}
                >
                  {item.rotulo}
                </button>
              ))}
            </div>
          </div>
          <div className="col-6 col-md-auto">
            <label htmlFor="relatorio-equipa" className="form-label small mb-1">Equipa</label>
            <select id="relatorio-equipa" className="form-select form-select-sm" value={equipa} onChange={(e) => { setEquipa(e.target.value); setCarregando(true); }}>
              <option value="">Todas</option>{opcoesEquipa.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-auto">
            <label htmlFor="relatorio-concelho" className="form-label small mb-1">Concelho</label>
            <select id="relatorio-concelho" className="form-select form-select-sm" value={concelho} onChange={(e) => { setConcelho(e.target.value); setCarregando(true); }}>
              <option value="">Todos</option>{opcoesConcelho.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
          <div className="col-12 col-md-auto ms-md-auto">
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={exportarCsv} disabled={!relatorio}>
              <i className="bi bi-download me-1" aria-hidden="true"></i>Exportar CSV
            </button>
          </div>
          {carregando && relatorio && (
            <div className="col-12 col-md-auto ms-md-auto small text-muted" role="status">
              <span className="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>
              A atualizar…
            </div>
          )}
        </div>
      </section>

      {!intervaloValido && (
        <div className="alert alert-warning py-2" role="alert">
          A data inicial tem de ser anterior ou igual à data final.
        </div>
      )}
      {erro && <div className="alert alert-danger py-2" role="alert">{erro}</div>}

      {relatorio && intervaloValido && (
        <div className={carregando ? 'rel-conteudo-a-atualizar' : undefined} aria-busy={carregando}>
          <section className="row g-2 g-md-3 mb-3" aria-label="Resumo">
            <div className="col-4">
              <Indicador
                rotulo="Utentes"
                valor={relatorio.resumo.totalUtentes}
                icone="bi-people-fill"
                corIcone="bg-info bg-opacity-10 text-info"
                nota="Utentes não inativos"
              />
            </div>
            <div className="col-4">
              <Indicador
                rotulo="Visitas hoje"
                valor={relatorio.resumo.visitasHoje}
                icone="bi-calendar-check"
                corIcone="bg-primary bg-opacity-10 text-primary"
                nota="Visitas não canceladas"
              />
            </div>
            <div className="col-4">
              <Indicador
                rotulo="Urgentes pendentes"
                valor={relatorio.resumo.urgentesPendentes}
                icone="bi-exclamation-triangle-fill"
                corIcone="bg-danger bg-opacity-10 text-danger"
                nota="Ativos com visita pendente ou planeada"
              />
            </div>
          </section>

          <section className="row g-3 pb-3">
            <div className="col-12 col-xl-7">
              <article className="rel-cartao h-100">
                <div className="rel-grafico-cabecalho">
                  <div>
                    <h2>Visitas por {nomeAgrupamento}</h2>
                    <p>Visitas não canceladas, pela data da volta</p>
                  </div>
                  <div className="rel-total">
                    <strong>{totalVisitas}</strong>
                    <span>no período</span>
                  </div>
                </div>
                <GraficoVisitas serie={relatorio.visitasPorPeriodo} agrupamento={relatorio.agrupamento} />
              </article>
            </div>

            <div className="col-12 col-xl-5">
              <article className="rel-cartao h-100">
                <div className="rel-grafico-cabecalho">
                  <div>
                    <h2>Utentes por prioridade</h2>
                    <p>Utentes não inativos, segundo a prioridade atual</p>
                  </div>
                  <div className="rel-total">
                    <strong>{totalPrioridades}</strong>
                    <span>utentes</span>
                  </div>
                </div>
                <GraficoPrioridades prioridades={relatorio.utentesPorPrioridade} />
              </article>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default RelatoriosPage;
