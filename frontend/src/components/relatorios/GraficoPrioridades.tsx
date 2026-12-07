import React from 'react';
import type { UtentesPorPrioridade } from '../../types/relatorio';

function corSegura(cor: string): string {
  return /^#[0-9a-f]{6}$/i.test(cor) ? cor : '#6c757d';
}

interface Props {
  prioridades: UtentesPorPrioridade[];
}

const GraficoPrioridades: React.FC<Props> = ({ prioridades }) => {
  const total = prioridades.reduce((soma, item) => soma + item.total, 0);

  if (total === 0) {
    return (
      <div className="rel-vazio">
        <i className="bi bi-people" aria-hidden="true"></i>
        Não existem utentes para apresentar.
      </div>
    );
  }

  const maximo = Math.max(...prioridades.map((item) => item.total));
  const percentagem = (valor: number) => Math.round((valor / total) * 100);

  return (
    <>
      <div
        className="rel-segmentos"
        role="img"
        aria-label={prioridades
          .filter((item) => item.total > 0)
          .map((item) => `${item.designacao}: ${percentagem(item.total)}%`)
          .join(', ')}
      >
        {prioridades
          .filter((item) => item.total > 0)
          .map((item) => (
            <span
              key={item.nivelUrgenciaId ?? 'sem-prioridade'}
              style={{ flexGrow: item.total, backgroundColor: corSegura(item.corHex) }}
              title={`${item.designacao}: ${item.total} (${percentagem(item.total)}%)`}
            />
          ))}
      </div>

      <ul className="rel-prioridades">
        {prioridades.map((item) => (
          <li key={item.nivelUrgenciaId ?? 'sem-prioridade'}>
            <div className="rel-prioridade-linha">
              <span
                className="rel-prioridade-ponto"
                style={{ backgroundColor: corSegura(item.corHex) }}
                aria-hidden="true"
              />
              <span className="rel-prioridade-nome">{item.designacao}</span>
              <span className="rel-prioridade-valor">{item.total}</span>
              <span className="rel-prioridade-percentagem">{percentagem(item.total)}%</span>
            </div>
            <div className="rel-prioridade-trilho" aria-hidden="true">
              {item.total > 0 && (
                <span
                  style={{
                    width: `${(item.total / maximo) * 100}%`,
                    backgroundColor: corSegura(item.corHex),
                  }}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
};

export default GraficoPrioridades;
