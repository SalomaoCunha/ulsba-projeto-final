import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Offcanvas } from 'react-bootstrap';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import type { EstadoVisita, VisitaAgenda } from '../types/volta';
import { LABEL_ESTADO_VISITA, COR_ESTADO_VISITA } from '../config/estadoVisita';
import { getVisitasAgenda, registarHorariosReaisVisita, preverHorariosReaisVisita } from '../services/voltaService';
import { formatarData } from '../utils/formatarData';
import { formatarHora } from '../utils/formatarHora';
import ModalPrevisaoHorarios from '../components/ModalPrevisaoHorarios';
import OcorrenciasVisita from '../components/OcorrenciasVisita';
import ErroCarregamento from '../components/ErroCarregamento';

// Inputs datetime-local permitem distinguir o dia de início do dia de fim.
function paraInput(iso: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  return Number.isNaN(dt.getTime()) ? '' : format(dt, "yyyy-MM-dd'T'HH:mm");
}

function HorariosVisita({ visita, onGuardado }: { visita: VisitaAgenda; onGuardado: () => void }) {
  const [inicio, setInicio] = useState(paraInput(visita.inicioReal));
  const [fim, setFim] = useState(paraInput(visita.fimReal));
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState('');
  const [confirmacao, setConfirmacao] = useState<{ proposta: Awaited<ReturnType<typeof preverHorariosReaisVisita>>; dados: { inicioReal: string | null; fimReal: string | null; tokenPrevisao: string } } | null>(null);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!visita.podeRegistarHorarios || aGuardar) return;
    if (!inicio && !fim) { setErro('Indique pelo menos um horário real.'); return; }
    if (fim && !inicio) { setErro('Indique a entrada real antes da saída.'); return; }
    if (inicio && fim && new Date(fim) <= new Date(inicio)) { setErro('A saída real tem de ser posterior à entrada real.'); return; }
    setErro(''); setAGuardar(true);
    try {
      const dados = { inicioReal: inicio ? new Date(inicio).toISOString() : null, fimReal: fim ? new Date(fim).toISOString() : null };
      const proposta = await preverHorariosReaisVisita(visita.voltaId, visita.visitaId, dados);
      setConfirmacao({ proposta, dados: { ...dados, tokenPrevisao: proposta.token_previsao } });
    } catch (e: unknown) { setErro(e instanceof Error ? e.message : 'Não foi possível guardar os horários.'); }
    finally { setAGuardar(false); }
  }
  async function confirmar() {
    if (!confirmacao) return;
    setAGuardar(true);
    try { await registarHorariosReaisVisita(visita.voltaId, visita.visitaId, confirmacao.dados); setConfirmacao(null); onGuardado(); }
    // Fecha o modal: a mensagem aparece no formulário e a proposta já não é válida.
    catch (e: unknown) { setConfirmacao(null); setErro(e instanceof Error ? e.message : 'Não foi possível guardar os horários.'); }
    finally { setAGuardar(false); }
  }
  return <section className="mb-3">
    <h6 className="fw-bold small text-uppercase text-muted"><i className="bi bi-clock me-1" /> Horários da visita</h6>
    <div className="table-responsive"><table className="table table-sm small mb-2"><thead><tr><th>Momento</th><th>Previsto</th><th>Real</th></tr></thead><tbody>
      <tr><td>Entrada / início</td><td>{formatarHora(visita.inicioPrevisto)}</td><td>{formatarHora(visita.inicioReal)}</td></tr>
      <tr><td>Saída / fim</td><td>{formatarHora(visita.fimPrevisto)}</td><td>{formatarHora(visita.fimReal)}</td></tr>
    </tbody></table></div>
    {erro && <div role="alert" className="alert alert-danger small py-2">{erro}</div>}
    {visita.podeRegistarHorarios ? <form className="bg-light rounded p-3" onSubmit={guardar}>
      <label htmlFor="entrada-real" className="form-label small fw-semibold">Entrada real</label>
      <input id="entrada-real" type="datetime-local" className="form-control form-control-sm mb-2" value={inicio} onChange={(e) => setInicio(e.target.value)} disabled={aGuardar} />
      <label htmlFor="saida-real" className="form-label small fw-semibold">Saída real</label>
      <input id="saida-real" type="datetime-local" className="form-control form-control-sm mb-2" value={fim} onChange={(e) => setFim(e.target.value)} disabled={aGuardar} />
      <p className="text-muted small mb-2">Registe a entrada quando iniciar a visita e a saída quando terminar. O fim real conclui a visita; se não houver participantes individualizados, considera a tripulação escalada.</p>
      <button className="btn btn-success btn-sm" type="submit" disabled={aGuardar}>{aGuardar ? 'A guardar...' : visita.visitaEstado === 'CONCLUIDA' ? 'Corrigir horários reais' : 'Guardar horários reais'}</button>
    </form> : <p className="text-muted small mb-0">Horários em modo de consulta. O registo é reservado aos profissionais da execução enquanto a volta estiver aberta.</p>}
    <ModalPrevisaoHorarios aberto={confirmacao !== null} titulo={`Confirmar recálculo — ${visita.utenteNome}`} proposta={confirmacao?.proposta ?? null} aProcessar={aGuardar} onConfirmar={confirmar} onCancelar={() => setConfirmacao(null)} />
  </section>;
}

export default function VisitasPage() {
  const [dataInicio, setDataInicio] = useState(() => format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [dataFim, setDataFim] = useState(() => format(endOfMonth(new Date()), 'yyyy-MM-dd'));
  const [estado, setEstado] = useState<EstadoVisita | ''>('');
  const [pesquisa, setPesquisa] = useState('');
  const [lista, setLista] = useState<VisitaAgenda[]>([]);
  const [selecionadaId, setSelecionadaId] = useState<number | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [revisao, setRevisao] = useState(0);

  useEffect(() => {
    let ativo = true;
    if (!dataInicio || !dataFim || dataInicio > dataFim) return;
    getVisitasAgenda({ dataInicio, dataFim, estado: estado || undefined }).then((dados) => {
      if (ativo) { setLista(dados); setErro(''); setCarregando(false); }
    }).catch((e: unknown) => {
      if (ativo) { setLista([]); setErro(e instanceof Error ? e.message : 'Não foi possível carregar as visitas.'); setCarregando(false); }
    });
    return () => { ativo = false; };
  }, [dataInicio, dataFim, estado, revisao]);

  const invalidas = !dataInicio || !dataFim || dataInicio > dataFim;
  const termo = pesquisa.trim().toLocaleLowerCase('pt-PT');
  const filtradas = invalidas || carregando ? [] : lista.filter((v) => `${v.utenteNome} ${v.utenteNumero} ${v.equipaCodigo ?? ''}`.toLocaleLowerCase('pt-PT').includes(termo));
  const selecionada = filtradas.find((v) => v.visitaId === selecionadaId);
  function abrirVisita(id: number) { setSelecionadaId(id); setSucesso(''); }
  function alterarFiltro(acao: () => void) { setCarregando(true); setSelecionadaId(null); setSucesso(''); setErro(''); acao(); }

  return <div className="h-100 d-flex flex-column">
    <header className="mb-3"><h1 className="h4 fw-bold text-dark mb-1">Visitas</h1><p className="text-muted small mb-0">Consulte as visitas e registe a execução e ocorrências da equipa.</p></header>
    <div className="card border-0 shadow-sm p-3 mb-3"><div className="row g-2 align-items-end">
      <div className="col-6 col-lg-3"><label htmlFor="visitas-de" className="form-label small">De</label><input id="visitas-de" type="date" className="form-control form-control-sm" value={dataInicio} onChange={(e) => alterarFiltro(() => setDataInicio(e.target.value))} /></div>
      <div className="col-6 col-lg-3"><label htmlFor="visitas-ate" className="form-label small">Até</label><input id="visitas-ate" type="date" className="form-control form-control-sm" value={dataFim} onChange={(e) => alterarFiltro(() => setDataFim(e.target.value))} /></div>
      <div className="col-6 col-lg-2"><label htmlFor="visitas-estado" className="form-label small">Estado</label><select id="visitas-estado" className="form-select form-select-sm" value={estado} onChange={(e) => alterarFiltro(() => setEstado(e.target.value as EstadoVisita | ''))}><option value="">Todos</option>{['PLANEADA', 'EM_CURSO', 'CONCLUIDA', 'CANCELADA'].map((s) => <option key={s} value={s}>{LABEL_ESTADO_VISITA[s]}</option>)}</select></div>
      <div className="col-6 col-lg-4"><label htmlFor="visitas-pesquisa" className="form-label small">Pesquisar</label><input id="visitas-pesquisa" className="form-control form-control-sm" placeholder="Utente, número ou equipa" value={pesquisa} onChange={(e) => setPesquisa(e.target.value)} /></div>
    </div></div>
    {invalidas && <div className="alert alert-warning small">Indique um intervalo de datas válido.</div>}
    {erro && <ErroCarregamento titulo="Não foi possível carregar as visitas." detalhe={erro} onTentarNovamente={() => { setCarregando(true); setErro(''); setRevisao((r) => r + 1); }} />}
    <div className="row g-3">
      <div className={selecionada ? 'col-12 col-xl-7' : 'col-12'}><div className="card shadow-sm border-0 p-3">
        <h2 className="h6 fw-bold mb-3">Lista de visitas {!carregando && !invalidas && `(${filtradas.length})`}</h2>
        {carregando && !invalidas ? <p className="text-muted small">A carregar visitas...</p> : erro ? null : filtradas.length === 0 ? <p className="text-muted small mb-0">Sem visitas agendadas neste período.</p> : <>
          {/* Ecrãs médios e grandes: tabela */}
          <div className="table-responsive d-none d-md-block"><table className="table align-middle table-hover small mb-0"><thead><tr><th>Utente</th><th>Data / hora prevista</th><th>Equipa</th><th>Estado</th><th><span className="visually-hidden">Ações</span></th></tr></thead><tbody>
            {filtradas.map((v) => <tr key={v.visitaId} className={v.visitaId === selecionadaId ? 'table-active' : ''}><td><div className="fw-semibold">{v.utenteNome}</div><span className="text-muted">{v.utenteNumero}</span></td><td>{formatarData(v.dataVolta)}<br />{formatarHora(v.inicioPrevisto)} – {formatarHora(v.fimPrevisto)}</td><td>{v.equipaCodigo ?? '—'}</td><td><span className="badge text-white" style={{ backgroundColor: COR_ESTADO_VISITA[v.visitaEstado] }}>{LABEL_ESTADO_VISITA[v.visitaEstado]}</span></td><td><button className="btn btn-outline-success btn-sm" onClick={() => abrirVisita(v.visitaId)} aria-label={`Abrir visita de ${v.utenteNome}`}>Detalhe</button></td></tr>)}
          </tbody></table></div>
          {/* Telemóvel: lista de cartões tocáveis */}
          <div className="list-group list-group-flush d-md-none" style={{ marginInline: "-1rem" }}>
            {filtradas.map((v) => <button key={v.visitaId} type="button" className={`list-group-item list-group-item-action px-3 py-2 ${v.visitaId === selecionadaId ? 'list-group-item-secondary' : ''}`} onClick={() => abrirVisita(v.visitaId)} aria-label={`Abrir visita de ${v.utenteNome}`}>
                <div className="d-flex justify-content-between align-items-start gap-2">
                  <div style={{ minWidth: 0 }}><div className="fw-semibold text-truncate">{v.utenteNome}</div><div className="small text-muted">{v.utenteNumero}</div></div>
                  <span className="badge text-white flex-shrink-0" style={{ backgroundColor: COR_ESTADO_VISITA[v.visitaEstado] }}>{LABEL_ESTADO_VISITA[v.visitaEstado]}</span>
                </div>
                <div className="small text-muted mt-1 d-flex flex-wrap column-gap-3">
                  <span><i className="bi bi-calendar3 me-1" aria-hidden="true" />{formatarData(v.dataVolta)}</span>
                  <span><i className="bi bi-clock me-1" aria-hidden="true" />{formatarHora(v.inicioPrevisto)} – {formatarHora(v.fimPrevisto)}</span>
                  <span><i className="bi bi-people me-1" aria-hidden="true" />{v.equipaCodigo ?? '—'}</span>
                </div>
              </button>)}
          </div>
        </>}
      </div></div>
      {/* Em ecrãs xl o detalhe fica ao lado da lista; abaixo disso abre num painel lateral. */}
      {selecionada && <div className="col-12 col-xl-5"><Offcanvas show responsive="xl" placement="end" onHide={() => setSelecionadaId(null)} aria-label={`Visita de ${selecionada.utenteNome}`}>
        <Offcanvas.Body className="p-0 p-xl-0 d-block"><article className="card border-0 shadow-sm p-3 w-100 visitas-detalhe">
          <div className="d-flex justify-content-between align-items-start gap-2 mb-3"><div><h2 className="h6 fw-bold mb-1">{selecionada.utenteNome}</h2><p className="small text-muted mb-1">Equipa {selecionada.equipaCodigo ?? '—'} · {LABEL_ESTADO_VISITA[selecionada.visitaEstado]}</p><Link className="small" to={`/agenda/voltas/${selecionada.voltaId}`}>Consultar volta</Link></div><button type="button" className="btn-close" aria-label="Fechar detalhe" onClick={() => setSelecionadaId(null)} /></div>
          {sucesso && <div role="status" className="alert alert-success small py-2">{sucesso}</div>}
          <HorariosVisita key={`${selecionada.visitaId}:${selecionada.inicioReal}:${selecionada.fimReal}`} visita={selecionada} onGuardado={() => { setSucesso('Horários reais guardados com sucesso.'); setRevisao((r) => r + 1); }} />
          <OcorrenciasVisita key={selecionada.visitaId} alvo={{ visitaId: selecionada.visitaId }} podeRegistar={selecionada.podeRegistarOcorrencias === true} />
        </article></Offcanvas.Body>
      </Offcanvas></div>}
    </div>
  </div>;
}
