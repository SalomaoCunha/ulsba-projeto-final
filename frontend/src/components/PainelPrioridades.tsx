import React from 'react';
import { NIVEIS_PRIORIDADE } from '@/config/niveis';
import type { Utente } from '../types/utente';
import { filtrosVazios, type FiltrosUtentes } from '../utils/filtrosUtentes';

interface Props {
  filtroAtivo: string | null;
  onAlterarFiltro: (prioridade: string | null) => void;
  utentes: Utente[];
  filtros: FiltrosUtentes;
  onAlterarFiltros: (filtros: FiltrosUtentes) => void;
}

const PainelPrioridades: React.FC<Props> = ({ filtroAtivo, onAlterarFiltro, utentes, filtros, onAlterarFiltros }) => {
  const atualizar = (campo: keyof FiltrosUtentes, valor: string) => {
    onAlterarFiltros({ ...filtros, [campo]: campo === 'concelhos' ? (valor ? [valor] : []) : valor || null });
  };
  const campos: Array<[keyof FiltrosUtentes, string, string[]]> = [
    ['concelhos', 'Concelho', [...new Set(utentes.map((u) => u.concelho).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'))],
    ['estado', 'Estado do utente', ['Ativo', 'Referenciado', 'Inativo']],
    ['tipoLocal', 'Tipo de local', [...new Set(utentes.map((u) => u.tipoLocal).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'))],
    ['equipa', 'Equipa responsável', [...new Set(utentes.map((u) => u.equipaResponsavel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'))],
  ];
  const ativos = [filtros.prioridade, filtros.estado, filtros.equipa, filtros.tipoLocal, ...filtros.concelhos].filter(Boolean).length;

  return (
    <div className="ulsba-card h-100 d-flex flex-column" style={{ minHeight: 0 }}>
      <h6 className="fw-bold text-dark text-center mb-2 flex-shrink-0">Filtros do mapa {ativos > 0 ? `(${ativos})` : ''}</h6>
      <div className="d-flex flex-column gap-2" style={{ overflowY: 'auto', minHeight: 0 }}>
        <span className="small fw-semibold">Prioridade / Urgência</span>
        {NIVEIS_PRIORIDADE.map((nivel) => {
          const ativo = filtroAtivo === null || filtroAtivo === nivel.valor;
          return <button key={nivel.valor} type="button" aria-pressed={filtroAtivo === nivel.valor} onClick={() => onAlterarFiltro(filtroAtivo === nivel.valor ? null : nivel.valor)} className="btn border-0 d-flex align-items-center gap-2 text-start py-2 px-3" style={{ backgroundColor: nivel.corDot, color: nivel.corTexto, borderRadius: '999px', opacity: ativo ? 1 : 0.45, fontWeight: 600, fontSize: '0.85rem' }}><i className={`bi ${nivel.icone}`} aria-hidden="true"></i>{nivel.label}</button>;
        })}
        {campos.map(([campo, label, opcoes]) => (
          <div key={campo}>
            <label className="form-label small text-muted mb-1">{label}</label>
            <select className="form-select form-select-sm" value={String(filtros[campo] ?? '')} onChange={(e) => atualizar(campo, e.target.value)}>
              <option value="">Todos</option>
              {opcoes.map((opcao) => <option key={opcao} value={opcao}>{opcao}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="mt-2 pt-2 border-top flex-shrink-0">
        <button type="button" className="btn btn-sm btn-outline-secondary w-100" onClick={() => { onAlterarFiltros(filtrosVazios); onAlterarFiltro(null); }}>Limpar todos os filtros</button>
      </div>
    </div>
  );
};

export default PainelPrioridades;
