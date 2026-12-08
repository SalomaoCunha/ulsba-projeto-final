import React, { useEffect, useState } from 'react';
import type { AgrupamentoRelatorio, VisitasPorPeriodo } from '../../types/relatorio';

// Largura mínima de cada coluna; abaixo disto o gráfico passa a deslizar na horizontal.
const LARGURA_MINIMA_COLUNA = 8;
// Espaço reservado a cada rótulo do eixo X, para nunca se sobreporem.
const ESPACO_ROTULO: Record<AgrupamentoRelatorio, number> = { dia: 44, semana: 44, mes: 52 };

function dataDoPeriodo(periodo: string): Date {
  return new Date(`${periodo}T00:00:00`);
}

function rotuloCurto(periodo: string, agrupamento: AgrupamentoRelatorio): string {
  const data = dataDoPeriodo(periodo);
  if (agrupamento === 'mes') {
    return data.toLocaleDateString('pt-PT', { month: 'short', year: '2-digit' }).replace('.', '');
  }
  return data.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' });
}

function rotuloLongo(periodo: string, agrupamento: AgrupamentoRelatorio): string {
  const data = dataDoPeriodo(periodo);
  if (agrupamento === 'mes') {
    return data.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
  }
  if (agrupamento === 'semana') {
    const fim = new Date(data);
    fim.setDate(fim.getDate() + 6);
    const formato: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit' };
    return `semana de ${data.toLocaleDateString('pt-PT', formato)} a ${fim.toLocaleDateString('pt-PT', formato)}`;
  }
  return data.toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

const capitalizar = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

// Escala do eixo Y com valores "redondos" (1, 2, 5 × 10^n), sempre inteiros.
function escalaY(maximo: number): number[] {
  const bruto = Math.max(maximo, 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(bruto));
  const passo = Math.max(1, [1, 2, 5, 10].map((m) => m * magnitude).find((p) => p >= bruto) ?? bruto);
  const topo = Math.ceil(Math.max(maximo, 1) / passo) * passo;
  const marcas: number[] = [];
  for (let valor = 0; valor <= topo; valor += passo) marcas.push(valor);
  return marcas;
}

// Callback ref: volta a observar quando o elemento aparece (ex.: depois do estado vazio).
function useLarguraElemento<T extends HTMLElement>() {
  const [elemento, setElemento] = useState<T | null>(null);
  const [largura, setLargura] = useState(0);

  useEffect(() => {
    if (!elemento) return;
    const observador = new ResizeObserver(([entrada]) => setLargura(entrada.contentRect.width));
    observador.observe(elemento);
    return () => observador.disconnect();
  }, [elemento]);

  return [setElemento, largura] as const;
}

const textoVisitas = (total: number) => `${total} ${total === 1 ? 'visita' : 'visitas'}`;

interface Props {
  serie: VisitasPorPeriodo[];
  agrupamento: AgrupamentoRelatorio;
}

const GraficoVisitas: React.FC<Props> = ({ serie, agrupamento }) => {
  const [refScroll, largura] = useLarguraElemento<HTMLDivElement>();
  const [ativo, setAtivo] = useState<number | null>(null);

  const total = serie.reduce((soma, item) => soma + item.total, 0);
  if (serie.length === 0 || total === 0) {
    return (
      <div className="rel-vazio">
        <i className="bi bi-bar-chart" aria-hidden="true"></i>
        Sem visitas no período selecionado.
      </div>
    );
  }

  const n = serie.length;
  const marcas = escalaY(Math.max(...serie.map((item) => item.total)));
  const topo = marcas[marcas.length - 1];
  const pico = serie.reduce((melhor, item) => (item.total > melhor.total ? item : melhor), serie[0]);

  const larguraConteudo = Math.max(largura, n * LARGURA_MINIMA_COLUNA);
  const maxRotulos = Math.max(1, Math.floor(larguraConteudo / ESPACO_ROTULO[agrupamento]));
  const passoRotulos = Math.ceil(n / maxRotulos);
  const colunasEstreitas = larguraConteudo / n < 40;
  const colunas = { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` };
  // A série pode mudar (outro agrupamento) com um índice antigo ainda ativo.
  const selecionado = ativo !== null ? serie[ativo] ?? null : null;

  return (
    <>
      <div className="rel-leitura" aria-live="polite">
        {selecionado ? (
          <>
            <span>{capitalizar(rotuloLongo(selecionado.periodo, agrupamento))}</span>
            {' · '}
            <strong>{textoVisitas(selecionado.total)}</strong>
          </>
        ) : (
          <>
            Pico: <strong>{textoVisitas(pico.total)}</strong>
            {' em '}
            {rotuloLongo(pico.periodo, agrupamento)}
            <span className="d-none d-sm-inline"> · toque ou passe o rato numa coluna</span>
          </>
        )}
      </div>

      <div className="rel-colunas">
        <div className="rel-eixo-y" aria-hidden="true">
          {marcas.map((valor) => (
            <span key={valor} style={{ bottom: `${(valor / topo) * 100}%` }}>{valor}</span>
          ))}
        </div>

        <div className="rel-colunas-scroll" ref={refScroll}>
          <div style={{ minWidth: n * LARGURA_MINIMA_COLUNA }}>
            <div className="rel-area">
              {marcas.map((valor) => (
                <div
                  key={valor}
                  className={`rel-grelha${valor === 0 ? ' rel-grelha-base' : ''}`}
                  style={{ bottom: `${(valor / topo) * 100}%` }}
                  aria-hidden="true"
                />
              ))}
              <div
                className="rel-plot"
                style={colunas}
                role="group"
                aria-label={`Visitas por ${agrupamento === 'mes' ? 'mês' : agrupamento}`}
                onMouseLeave={() => setAtivo(null)}
              >
                {serie.map((item, indice) => (
                  <button
                    key={item.periodo}
                    type="button"
                    className={`rel-coluna${ativo === indice ? ' rel-coluna-ativa' : ''}`}
                    aria-label={`${rotuloLongo(item.periodo, agrupamento)}: ${textoVisitas(item.total)}`}
                    onMouseEnter={() => setAtivo(indice)}
                    onFocus={() => setAtivo(indice)}
                    onBlur={() => setAtivo(null)}
                    onClick={() => setAtivo(indice)}
                  >
                    <span
                      className="rel-coluna-barra"
                      style={{ height: item.total === 0 ? 0 : `max(2px, ${(item.total / topo) * 100}%)` }}
                    />
                  </button>
                ))}
              </div>
            </div>

            <div className="rel-eixo-x" style={colunas} aria-hidden="true">
              {serie.map((item, indice) => {
                // Em colunas estreitas, os rótulos das pontas encostam à margem para não serem cortados.
                let alinhamento: React.CSSProperties | undefined;
                if (colunasEstreitas && indice === 0) alinhamento = { justifyContent: 'flex-start' };
                else if (colunasEstreitas && indice === n - 1) alinhamento = { justifyContent: 'flex-end' };
                return (
                  <span key={item.periodo} style={alinhamento}>
                    {indice % passoRotulos === 0 ? rotuloCurto(item.periodo, agrupamento) : ''}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <details className="rel-tabela">
        <summary>Ver dados em tabela</summary>
        <div className="rel-tabela-corpo">
          <table className="table table-sm mb-0">
            <thead>
              <tr>
                <th scope="col">Período</th>
                <th scope="col" className="text-end">Visitas</th>
              </tr>
            </thead>
            <tbody>
              {serie.map((item) => (
                <tr key={item.periodo}>
                  <td>{capitalizar(rotuloLongo(item.periodo, agrupamento))}</td>
                  <td className="text-end">{item.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
};

export default GraficoVisitas;
