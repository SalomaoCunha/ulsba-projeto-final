import React from 'react';
import { useNiveisPrioridade } from '../hooks/useNiveisPrioridade';
import type { SituacaoVisitas } from '../hooks/useSituacaoVisitas';
import type { Utente } from '../types/utente';
import { contarFiltrosAtivos, filtrosVazios, type FiltrosUtentes } from '../utils/filtrosUtentes';
import FiltroEstadoVisitas from './FiltroEstadoVisitas';
import FiltroProximidade from './FiltroProximidade';

interface Props {
  utentes: Utente[];
  filtros: FiltrosUtentes;
  onAlterarFiltros: (filtros: FiltrosUtentes) => void;
  situacaoVisitas: SituacaoVisitas;
  onEscolherReferencia: () => void;
  aEscolherReferencia: boolean;
}

type CampoPainel = 'concelhos' | 'estado' | 'tipoLocal' | 'equipa';

const valoresUnicos = (valores: string[]) =>
  [...new Set(valores.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'));

// Painel lateral do Dashboard com os filtros do mapa (RF16). Os critérios
// combinam-se em interseção; nas prioridades podem escolher-se várias.
const PainelPrioridades: React.FC<Props> = ({
  utentes, filtros, onAlterarFiltros, situacaoVisitas, onEscolherReferencia, aEscolherReferencia,
}) => {
  const niveis = useNiveisPrioridade();

  const alternarPrioridade = (prioridade: string) => {
    const atuais = filtros.prioridades;
    onAlterarFiltros({
      ...filtros,
      prioridades: atuais.includes(prioridade) ? atuais.filter((item) => item !== prioridade) : [...atuais, prioridade],
    });
  };

  const atualizar = (campo: CampoPainel, valor: string) => {
    if (campo === 'concelhos') onAlterarFiltros({ ...filtros, concelhos: valor ? [valor] : [] });
    else onAlterarFiltros({ ...filtros, [campo]: valor || null });
  };

  const campos: Array<{ campo: CampoPainel; label: string; todos: string; valor: string; opcoes: string[] }> = [
    { campo: 'concelhos', label: 'Concelho', todos: 'Todos', valor: filtros.concelhos[0] ?? '', opcoes: valoresUnicos(utentes.map((u) => u.concelho)) },
    { campo: 'estado', label: 'Estado do utente', todos: 'Todos', valor: filtros.estado ?? '', opcoes: ['Ativo', 'Referenciado', 'Inativo', 'Sem equipa atribuída'] },
    { campo: 'tipoLocal', label: 'Tipo de local', todos: 'Todos', valor: filtros.tipoLocal ?? '', opcoes: valoresUnicos(utentes.map((u) => u.tipoLocal)) },
    { campo: 'equipa', label: 'Equipa responsável', todos: 'Todas', valor: filtros.equipa ?? '', opcoes: valoresUnicos(utentes.map((u) => u.equipaResponsavel)) },
  ];
  const ativos = contarFiltrosAtivos(filtros);

  return (
    <div className="ulsba-card h-100 d-flex flex-column" style={{ minHeight: 0 }}>
      <h6 className="fw-bold text-dark text-center mb-2 flex-shrink-0">Filtros do mapa {ativos > 0 ? `(${ativos})` : ''}</h6>
      <div className="d-flex flex-column gap-2" style={{ overflowY: 'auto', minHeight: 0 }}>
        <span className="small fw-semibold">Prioridade / Urgência</span>
        {niveis.map((nivel) => {
          const selecionado = filtros.prioridades.includes(nivel.valor);
          return (
            <button
              key={nivel.valor}
              type="button"
              aria-pressed={selecionado}
              onClick={() => alternarPrioridade(nivel.valor)}
              className="btn d-flex align-items-center gap-2 text-start py-2 px-3"
              style={{
                // Fundo claro da cor do nível: o texto escuro sobre a cor viva não se lia (RNF08).
                backgroundColor: `color-mix(in srgb, ${nivel.corDot} 18%, white)`,
                border: `1px solid ${nivel.corDot}`,
                color: nivel.corTexto,
                borderRadius: '999px',
                opacity: !filtros.prioridades.length || selecionado ? 1 : 0.45,
                fontWeight: 600,
                fontSize: '0.85rem',
              }}
            >
              <i className={`bi ${selecionado ? 'bi-check-circle-fill' : nivel.icone}`} aria-hidden="true"></i>
              {nivel.label}
            </button>
          );
        })}
        {campos.map(({ campo, label, todos, valor, opcoes }) => (
          <div key={campo}>
            <label htmlFor={`filtro-mapa-${campo}`} className="form-label text-muted small fw-medium mb-1">{label}</label>
            <select
              id={`filtro-mapa-${campo}`}
              className="form-select form-select-sm"
              value={valor}
              onChange={(e) => atualizar(campo, e.target.value)}
            >
              <option value="">{todos}</option>
              {opcoes.map((opcao) => <option key={opcao} value={opcao}>{opcao}</option>)}
            </select>
          </div>
        ))}
        <FiltroEstadoVisitas id="filtro-mapa-visitas" filtros={filtros} onChange={onAlterarFiltros} situacao={situacaoVisitas} />
        <FiltroProximidade
          id="filtro-mapa-proximidade"
          filtros={filtros}
          onChange={onAlterarFiltros}
          onEscolherNoMapa={onEscolherReferencia}
          aEscolherNoMapa={aEscolherReferencia}
        />
      </div>
      <div className="mt-2 pt-2 border-top flex-shrink-0">
        <button type="button" className="btn btn-sm btn-outline-secondary w-100" onClick={() => onAlterarFiltros(filtrosVazios)}>
          Limpar todos os filtros
        </button>
      </div>
    </div>
  );
};

export default PainelPrioridades;
