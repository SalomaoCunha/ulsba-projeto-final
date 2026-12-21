import React, { useEffect, useState } from 'react';
import { NIVEIS_PRIORIDADE, type NivelPrioridade } from '@/config/niveis';
import { getNiveisUrgencia } from '../services/nivelService';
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
  const [niveis, setNiveis] = useState<NivelPrioridade[]>(NIVEIS_PRIORIDADE);
  useEffect(() => {
    getNiveisUrgencia().then((items) => setNiveis(items.map((item) => {
      const conhecido = NIVEIS_PRIORIDADE.find((nivel) => nivel.valor === item.designacao);
      const urgente = item.designacao.toLowerCase().startsWith('urgente');
      return { valor: item.designacao as NivelPrioridade['valor'], ordem: item.ordem, label: item.designacao, icone: urgente ? 'bi-exclamation-triangle-fill' : 'bi-clock-fill', corBg: item.cor_hex, corTexto: conhecido?.corTexto ?? '#fff', corDot: item.cor_hex };
    }))).catch(() => undefined);
  }, []);
  type CampoPainel = 'concelhos' | 'estado' | 'tipoLocal' | 'equipa';
  const atualizar = (campo: CampoPainel, valor: string) => {
    if (campo === 'concelhos') {
      onAlterarFiltros({ ...filtros, concelhos: valor ? [valor] : [] });
      return;
    }
    onAlterarFiltros({ ...filtros, [campo]: valor || null });
  };
  const campos: Array<[CampoPainel, string, string[]]> = [
    ['concelhos', 'Concelho', [...new Set(utentes.map((u) => u.concelho).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'))],
    ['estado', 'Estado do utente', ['Ativo', 'Referenciado', 'Inativo', 'Sem equipa atribuída']],
    ['tipoLocal', 'Tipo de local', [...new Set(utentes.map((u) => u.tipoLocal).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'))],
    ['equipa', 'Equipa responsável', [...new Set(utentes.map((u) => u.equipaResponsavel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'))],
  ];
  const ativos = [filtros.prioridades.length > 0 || filtros.prioridade, filtros.estado, filtros.equipa, filtros.tipoLocal, filtros.estadoVisitas, filtros.raioKm, ...filtros.concelhos].filter(Boolean).length;

  return (
    <div className="ulsba-card h-100 d-flex flex-column" style={{ minHeight: 0 }}>
      <h6 className="fw-bold text-dark text-center mb-2 flex-shrink-0">Filtros do mapa {ativos > 0 ? `(${ativos})` : ''}</h6>
      <div className="d-flex flex-column gap-2" style={{ overflowY: 'auto', minHeight: 0 }}>
        <span className="small fw-semibold">Prioridade / Urgência</span>
        {niveis.map((nivel) => {
          const selecionado = filtros.prioridades.length ? filtros.prioridades.includes(nivel.valor) : filtroAtivo === nivel.valor;
          return <button key={nivel.valor} type="button" aria-pressed={selecionado} onClick={() => onAlterarFiltro(nivel.valor)} className="btn border-0 d-flex align-items-center gap-2 text-start py-2 px-3" style={{ backgroundColor: nivel.corDot, color: nivel.corTexto, borderRadius: '999px', opacity: !filtros.prioridades.length || selecionado ? 1 : 0.45, fontWeight: 600, fontSize: '0.85rem' }}><i className={`bi ${nivel.icone}`} aria-hidden="true"></i>{nivel.label}</button>;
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
        <div>
          <label className="form-label small text-muted mb-1">Estado das visitas</label>
          <select className="form-select form-select-sm" value={filtros.estadoVisitas ?? ''} onChange={(e) => onAlterarFiltros({ ...filtros, estadoVisitas: (e.target.value || null) as FiltrosUtentes['estadoVisitas'] })}>
            <option value="">Todas</option>
            <option value="ATRASADAS">Visitas atrasadas</option>
            <option value="HOJE">Agendadas para hoje</option>
            <option value="PROXIMOS">Próximos 7 dias</option>
            <option value="FUTUROS">Depois dos próximos 7 dias</option>
            <option value="SEM_VISITA">Sem visita agendada</option>
          </select>
        </div>
        <div>
          <label className="form-label small text-muted mb-1">Proximidade da base de Beja</label>
          <select className="form-select form-select-sm" value={filtros.raioKm ?? ''} onChange={(e) => onAlterarFiltros({ ...filtros, raioKm: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Todas as distâncias</option>
            {[5, 10, 20, 50].map((km) => <option key={km} value={km}>Até {km} km</option>)}
          </select>
          {filtros.raioKm !== null && <small className="text-muted">Referência: Base de Beja (38.015, -7.863)</small>}
        </div>
      </div>
      <div className="mt-2 pt-2 border-top flex-shrink-0">
        <button type="button" className="btn btn-sm btn-outline-secondary w-100" onClick={() => { onAlterarFiltros(filtrosVazios); onAlterarFiltro(null); }}>Limpar todos os filtros</button>
      </div>
    </div>
  );
};

export default PainelPrioridades;
