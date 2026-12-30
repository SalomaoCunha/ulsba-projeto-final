import { useEffect, useState, type FormEvent } from 'react';
import type { Ocorrencia } from '../types/ocorrencia';
import { mensagemErro } from '../utils/mensagemErro';
import { corrigirOcorrencia, criarOcorrencia, getOcorrencias, getTiposOcorrencia, type AlvoOcorrencia, type TipoOcorrencia } from '../services/ocorrenciaService';

interface Props {
  // Visita (ocorrências da visita) ou volta (ocorrências gerais da volta).
  alvo: AlvoOcorrencia;
  podeRegistar: boolean;
  titulo?: string;
  icone?: string;
}

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-PT', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon',
});

// Uma ocorrência registada. Corrigir não apaga: o texto anterior continua a
// poder ser consultado, com quem o escreveu e quando (RF45).
function NotaOcorrencia({ ocorrencia: o, podeCorrigir, onCorrigida }: { ocorrencia: Ocorrencia; podeCorrigir: boolean; onCorrigida: () => void }) {
  const [aCorrigir, setACorrigir] = useState(false);
  const [texto, setTexto] = useState(o.texto);
  const [minutos, setMinutos] = useState(String(o.minutosAtraso ?? ''));
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState('');
  const corrigida = o.versoesAnteriores.length > 0;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setErro(''); setAGuardar(true);
    try {
      await corrigirOcorrencia(o.id, texto.trim(), o.minutosAtraso === null ? null : Number(minutos));
      onCorrigida();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível corrigir a ocorrência.'));
      setAGuardar(false);
    }
  }

  return (
    <div className="ulsba-nota mb-2">
      <div className="d-flex gap-2 flex-wrap align-items-center small fw-semibold mb-1">
        {o.tipoDesignacao}<span className="text-muted fw-normal">· {o.visibilidade === 'CLINICA' ? 'Clínica' : 'Operacional'}</span>
        {podeCorrigir && !aCorrigir && (
          <button type="button" className="btn btn-link btn-sm p-0 ms-auto text-secondary" onClick={() => setACorrigir(true)}>Corrigir</button>
        )}
      </div>
      {aCorrigir ? (
        <form onSubmit={guardar}>
          <label className="visually-hidden" htmlFor={`corrigir-${o.id}`}>Texto corrigido</label>
          <textarea id={`corrigir-${o.id}`} className="form-control form-control-sm mb-2" rows={3} value={texto} onChange={(e) => setTexto(e.target.value)} required disabled={aGuardar} autoFocus />
          {o.minutosAtraso !== null && <><label className="form-label small" htmlFor={`corrigir-minutos-${o.id}`}>Minutos de atraso</label><input id={`corrigir-minutos-${o.id}`} type="number" min="1" max="32767" step="1" className="form-control form-control-sm mb-2" value={minutos} onChange={(e) => setMinutos(e.target.value)} required disabled={aGuardar} /></>}
          {erro && <div role="alert" className="alert alert-danger small py-2 mb-2">{erro}</div>}
          <p className="text-muted mb-2" style={{ fontSize: '0.72rem' }}>O texto anterior fica guardado.</p>
          <div className="d-flex gap-2 justify-content-end">
            <button type="button" className="btn btn-light btn-sm" disabled={aGuardar} onClick={() => { setACorrigir(false); setErro(''); setTexto(o.texto); setMinutos(String(o.minutosAtraso ?? '')); }}>Cancelar</button>
            <button type="submit" className="btn btn-success btn-sm" disabled={aGuardar || !texto.trim()}>{aGuardar ? 'A guardar...' : 'Guardar correção'}</button>
          </div>
        </form>
      ) : (
        <>
          <p className="small mb-1" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{o.texto}</p>
          {o.minutosAtraso !== null && <p className="small mb-1">Atraso: {o.minutosAtraso} min</p>}
        </>
      )}
      <p className="text-muted mb-0" style={{ fontSize: '0.72rem' }}>{corrigida && 'Corrigida por '}{o.autorNome} · {dataHora(o.criadaEm)}</p>
      {corrigida && (
        <details className="mt-1" style={{ fontSize: '0.72rem' }}>
          <summary className="text-muted">Ver {o.versoesAnteriores.length === 1 ? 'texto anterior' : `${o.versoesAnteriores.length} textos anteriores`}</summary>
          {o.versoesAnteriores.map((versao) => (
            <div key={versao.id} className="border-top mt-1 pt-1">
              <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{versao.texto}{versao.minutosAtraso !== null && ` (${versao.minutosAtraso} min)`}</div>
              <div className="text-muted">{versao.autorNome} · {dataHora(versao.criadaEm)}</div>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

// Usado na página Visitas e no detalhe da volta (visita selecionada e
// ocorrências gerais). O servidor é a fonte de verdade da autorização.
// A ausência da flag significa apenas consulta.
export default function OcorrenciasVisita({ alvo, podeRegistar, titulo = 'Ocorrências da visita', icone = 'bi-chat-left-text' }: Props) {
  const visitaId = 'visitaId' in alvo ? alvo.visitaId : undefined;
  const voltaId = 'voltaId' in alvo ? alvo.voltaId : undefined;
  // Prefixo único para os ids dos campos do formulário (pode haver dois na mesma página).
  const prefixoId = visitaId !== undefined ? `visita-${visitaId}` : `volta-${voltaId}`;
  const [lista, setLista] = useState<Ocorrencia[]>([]);
  const [tipos, setTipos] = useState<TipoOcorrencia[]>([]);
  const [tipoId, setTipoId] = useState('');
  const [texto, setTexto] = useState('');
  const [minutos, setMinutos] = useState('');
  const [aberto, setAberto] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [revisao, setRevisao] = useState(0);

  useEffect(() => {
    let ativo = true;
    getOcorrencias(visitaId !== undefined ? { visitaId } : { voltaId }).then((dados) => {
      if (ativo) { setLista(dados); setCarregando(false); }
    }).catch((e: unknown) => {
      if (ativo) { setErro(e instanceof Error ? e.message : 'Não foi possível consultar as ocorrências.'); setCarregando(false); }
    });
    return () => { ativo = false; };
  }, [visitaId, voltaId, revisao]);

  useEffect(() => {
    if (!podeRegistar || !aberto) return;
    let ativo = true;
    getTiposOcorrencia().then((dados) => {
      if (ativo) setTipos(dados);
    }).catch((e: unknown) => {
      if (ativo) setErro(e instanceof Error ? e.message : 'Não foi possível carregar os tipos.');
    });
    return () => { ativo = false; };
  }, [podeRegistar, aberto]);

  const tipo = tipos.find((t) => t.id === Number(tipoId));
  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!podeRegistar || !tipo || aGuardar) return;
    setErro(''); setSucesso('');
    const atraso = tipo.codigo === 'ATRASO' ? Number(minutos) : null;
    if (!texto.trim()) { setErro('Escreva o conteúdo da ocorrência.'); return; }
    if (atraso !== null && (!Number.isInteger(atraso) || atraso < 1 || atraso > 32767)) {
      setErro('Indique um atraso positivo em minutos.'); return;
    }
    setAGuardar(true);
    try {
      await criarOcorrencia(alvo, tipo, texto.trim(), atraso);
      setTexto(''); setTipoId(''); setMinutos(''); setAberto(false);
      setSucesso('Ocorrência registada com sucesso.');
      setRevisao((r) => r + 1);
    } catch (e: unknown) {
      setErro(e instanceof Error ? e.message : 'Não foi possível registar a ocorrência.');
    } finally { setAGuardar(false); }
  }

  return (
    <section className="mt-3">
      <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap mb-2">
        <h6 className="fw-bold small text-uppercase text-muted mb-0"><i className={`bi ${icone} me-1`} /> {titulo}</h6>
        {podeRegistar && !aberto && <button type="button" className="btn btn-outline-success btn-sm d-print-none" onClick={() => { setAberto(true); setErro(''); setSucesso(''); }}><i className="bi bi-plus-lg me-1" /> Adicionar ocorrência</button>}
      </div>
      {erro && <div role="alert" className="alert alert-danger small py-2">{erro}</div>}
      {sucesso && <div role="status" className="alert alert-success small py-2">{sucesso}</div>}
      {podeRegistar && aberto && (
        <form className="bg-light rounded p-3 mb-3 d-print-none" onSubmit={guardar}>
          <label className="form-label small fw-semibold" htmlFor={`tipo-ocorrencia-${prefixoId}`}>Tipo de ocorrência</label>
          <select id={`tipo-ocorrencia-${prefixoId}`} className="form-select form-select-sm mb-2" value={tipoId} required disabled={aGuardar} onChange={(e) => { setTipoId(e.target.value); setMinutos(''); }}>
            <option value="">{tipos.length ? 'Selecione um tipo' : 'Sem tipos carregados'}</option>
            {tipos.map((t) => <option key={t.id} value={t.id}>{t.designacao}</option>)}
          </select>
          {tipo && <p className="small text-muted mb-2">Visibilidade: {tipo.visibilidade_padrao === 'CLINICA' ? 'Clínica' : 'Operacional'}</p>}
          {tipo?.codigo === 'ATRASO' && <><label className="form-label small" htmlFor={`atraso-${prefixoId}`}>Minutos de atraso</label><input id={`atraso-${prefixoId}`} type="number" min="1" max="32767" step="1" className="form-control form-control-sm mb-2" value={minutos} onChange={(e) => setMinutos(e.target.value)} required disabled={aGuardar} /></>}
          <label className="form-label small fw-semibold" htmlFor={`texto-ocorrencia-${prefixoId}`}>Descrição</label>
          <textarea id={`texto-ocorrencia-${prefixoId}`} className="form-control form-control-sm mb-2" rows={3} value={texto} onChange={(e) => setTexto(e.target.value)} required disabled={aGuardar} />
          <div className="d-flex gap-2 justify-content-end">
            <button type="button" className="btn btn-light btn-sm" disabled={aGuardar} onClick={() => setAberto(false)}>Cancelar</button>
            <button type="submit" className="btn btn-success btn-sm" disabled={aGuardar || !tipo}>{aGuardar ? 'A guardar...' : 'Guardar ocorrência'}</button>
          </div>
        </form>
      )}
      {!podeRegistar && <p className="small text-muted d-print-none mb-2">Apenas os profissionais da execução podem acrescentar ocorrências, nos estados permitidos.</p>}
      {carregando ? <p className="text-muted small">A carregar ocorrências...</p> : lista.length === 0 && !erro ? <p className="text-muted small">Sem ocorrências registadas.</p> : lista.map((o) => (
        <NotaOcorrencia
          key={o.id}
          ocorrencia={o}
          podeCorrigir={podeRegistar}
          onCorrigida={() => { setErro(''); setSucesso('Ocorrência corrigida. O texto anterior ficou guardado.'); setRevisao((r) => r + 1); }}
        />
      ))}
    </section>
  );
}
