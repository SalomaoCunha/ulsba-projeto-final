import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getUtenteById, getUtentes } from '../services/utenteService'
import type { Utente } from '../types/utente'
import { getNivelPrioridade, getNivelComplexidade } from '@/config/niveis';
import VerUtenteModal from '../components/VerUtenteModal';
import EditarUtenteModal from '../components/EditarUtenteModal';
import FiltrosUtentesPainel from '../components/FiltrosUtentesPainel';
import EcraCarregamento from '../components/EcraCarregamento';
import ErroCarregamento from '../components/ErroCarregamento';
import { mensagemErro } from '../utils/mensagemErro';
import { useSituacaoVisitas } from '../hooks/useSituacaoVisitas';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';
import { filtrarUtentes, filtrosVazios, type FiltrosUtentes } from '../utils/filtrosUtentes';
import { formatarData } from '../utils/formatarData';
import { ordenarUtentes, type CampoOrdenacao, type Ordenacao } from '../utils/ordenarUtentes';

// Colunas da tabela (RF08: clicar no título ordena).
const COLUNAS: { campo: CampoOrdenacao | null; label: string }[] = [
  { campo: 'numeroUtente', label: 'N.º Utente' },
  { campo: 'nome', label: 'Nome' },
  { campo: 'equipaResponsavel', label: 'Equipa Responsável' },
  { campo: null, label: 'Contacto' }, // sem ordenação
  { campo: 'ultimaVisita', label: 'Última Visita' },
  { campo: 'prioridade', label: 'Prioridade' },
  { campo: 'complexidade', label: 'Complexidade' },
  { campo: 'estado', label: 'Estado' },
];

// Lista de utentes com pesquisa por nome/número, filtros avançados, paginação
// e modais para ver/editar um utente sem saír desta página.
const UtentesPage: React.FC = () => {
  const [termoPesquisa, setTermoPesquisa] = useState('');
  const [utentes, setUtentes] = useState<Utente[]>([]);

  const [filtros, setFiltros] = useState<FiltrosUtentes>(filtrosVazios);

  const situacaoVisitas = useSituacaoVisitas();
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);

  const [utenteEmFoco, setUtenteEmFoco] = useState<Utente | null>(null);
  const [modalVerAberto, setModalVerAberto] = useState(false);
  const [modalEditarAberto, setModalEditarAberto] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  // Muda para repetir o pedido (botão "Tentar novamente").
  const [tentativa, setTentativa] = useState(0);
  const [ordenacao, setOrdenacao] = useState<Ordenacao>({ campo: 'nome', descendente: false });
  const [paginaAtual, setPaginaAtual] = useState(1);
  const ITENS_POR_PAGINA = 10;

  const navigate = useNavigate();
  const location = useLocation();

  // comAtrasoMinimo garante um tempo mínimo no ecrã de carregamento, para não
  // "piscar" quando a resposta do servidor é demasiado rápida.
  useEffect(() => {
    comAtrasoMinimo(getUtentes({ incluirInativos: true }))
      .then(setUtentes)
      .catch((erro) => setErroCarga(mensagemErro(erro, 'Tente novamente dentro de momentos.')))
      .finally(() => setCarregando(false));
  }, [tentativa]);

  const tentarNovamente = () => {
    setCarregando(true);
    setErroCarga(null);
    setTentativa((atual) => atual + 1);
  };

  // Primeiro clique ordena de forma ascendente; o segundo, no mesmo título, inverte.
  const ordenarPor = (campo: CampoOrdenacao) => {
    setOrdenacao((atual) => ({ campo, descendente: atual.campo === campo && !atual.descendente }));
    setPaginaAtual(1);
  };

  useEffect(() => {
    const utenteId = (location.state as { utenteId?: string | number } | null)?.utenteId;
    if (!utenteId) return;
    getUtenteById(String(utenteId)).then((utente) => {
      setUtenteEmFoco(utente);
      setModalVerAberto(true);
    }).catch(() => undefined);
  }, [location.state]);

  // Função auxiliar para renderizar a cor certa da prioridade
  const getBadgePrioridade = (prioridade: string) => {
    const nivel = getNivelPrioridade(prioridade);
    if (!nivel) {
      if (!prioridade.trim()) {
        return <span className="badge bg-secondary bg-opacity-10 text-secondary px-2 py-1">—</span>;
      }
      return (
        <span className='badge fw-normal px-2 py-1' style={{ backgroundColor: '#6c757d', color: '#fff' }}>
          {prioridade}
        </span>
      );
    }

    return (
      <span className='badge fw-normal px-2 py-1' style={{ backgroundColor: nivel.corBg, color: nivel.corTexto }}>
        {nivel.label}
      </span>
    );
  };

  // Função auxiliar para renderizar o estado com o estilo do mockup
  const getBadgeEstado = (estado: string) => {
    if (estado === 'Ativo') {
      return <span className="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-2 py-1 rounded-pill">Ativo</span>;
    }
    if (estado === 'Referenciado') {
      return <span className="badge bg-warning bg-opacity-10 text-warning-emphasis border border-warning border-opacity-25 px-2 py-1 rounded-pill">Referenciado</span>;
    }
    return <span className="badge bg-secondary bg-opacity-10 text-secondary border border-secondary border-opacity-25 px-2 py-1 rounded-pill">Inativo</span>;
  };

  // Função auxiliar para renderizar a cor certa da complexidade
  const getBadgeComplexidade = (complexidade: string) => {
    const nivel = getNivelComplexidade(complexidade);
    if (!nivel) {
      return <span className="badge bg-secondary bg-opacity-10 text-secondary px-2 py-1">—</span>;
    }
    return (
      <span className="badge fw-normal px-2 py-1" style={{ backgroundColor: nivel.corBg, color: nivel.corTexto }}>
        {nivel.label}
      </span>
    );
  };

  // Aplica primeiro os filtros avançados (painel de filtros) e depois a
  // pesquisa livre por nome, número de utente ou localidade, só no texto já filtrado.
  const termo = termoPesquisa.trim().toLowerCase();
  const utentesFiltrados = ordenarUtentes(filtrarUtentes(utentes, filtros, situacaoVisitas.porUtente).filter((u) =>
    // Os inativos só aparecem quando se pedem explicitamente (RF03).
    (u.estado !== 'Inativo' || filtros.estado === 'Inativo') &&
    (!termo || u.nome.toLowerCase().includes(termo) || u.numeroUtente.toLowerCase().includes(termo) || u.localidade.toLowerCase().includes(termo)),
  ), ordenacao);

  // Paginação client-side sobre a lista já filtrada. paginaValida garante que,
  // se um filtro reduzir o número de páginas, a página atual nunca fica
  // "fora dos limites" (ex.: estava na página 5 e só restam 2).
  const totalPaginas = Math.max(1, Math.ceil(utentesFiltrados.length / ITENS_POR_PAGINA));
  const paginaValida = Math.min(paginaAtual, totalPaginas);
  const utentesDaPagina = utentesFiltrados.slice(
    (paginaValida - 1) * ITENS_POR_PAGINA,
    paginaValida * ITENS_POR_PAGINA,
  );

  // Regista a abertura da ficha (RNF04) sem mexer no formulário já aberto.
  const registarAbertura = (utente: Utente) => {
    getUtenteById(String(utente.id)).catch(() => undefined);
  };

  // Mostra logo os dados da lista e pede a ficha ao servidor: traz os dados
  // mais recentes e deixa registado quem a abriu (RNF04).
  const abrirFicha = (utente: Utente) => {
    setUtenteEmFoco(utente);
    getUtenteById(String(utente.id))
      .then((ficha) => setUtenteEmFoco((atual) => (atual?.id === ficha.id ? ficha : atual)))
      .catch(() => undefined);
  };

  // Abre o modal de visualização (só leitura) para o utente selecionado.
  const abrirVisualizacao = (utente: Utente) => {
    abrirFicha(utente);
    setModalVerAberto(true);
  };

  // Abre diretamente o modal de edição para o utente selecionado.
  const abrirEdicao = (utente: Utente) => {
    setUtenteEmFoco(utente);
    registarAbertura(utente);
    setModalEditarAberto(true);
  };

  // Permite passar do modal "Ver" para o modal "Editar" sem fechar e reabrir
  // a ficha do mesmo utente (botão "Editar" dentro do modal de visualização).
  const passarDeVerParaEditar = () => {
    setModalVerAberto(false);
    setModalEditarAberto(true);
  };

  // Guarda as alterações feitas no modal de edição: persiste no backend e
  // substitui o utente na lista local pela versão atualizada devolvida pela
  // API (evita um novo GET à lista completa só para refletir esta alteração).
  const guardarEdicao = (utenteAtualizado: Utente) => {
    setUtentes((prev) => prev.map(u => u.id === utenteAtualizado.id ? utenteAtualizado : u));
    setUtenteEmFoco(utenteAtualizado);
    setModalEditarAberto(false);
  };

  if (carregando) {
    return (
      <EcraCarregamento mensagem="A ligar ao servidor. Na primeira vez pode demorar um pouco mais (o servidor estava a dormir)." />
    );
  }

  if (erroCarga) {
    return <ErroCarregamento titulo="Não foi possível carregar os utentes." detalhe={erroCarga} onTentarNovamente={tentarNovamente} />;
  }

  return (
    <div className="h-100 d-flex flex-column">

      {/* Cabeçalho da Página */}
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <div>
          <h1 className="h4 fw-bold text-dark mb-1">Lista de Utentes</h1>
          <p className="text-muted mb-0 small">Gestão e consulta do diretório de utentes</p>
        </div>
        <button
          className="btn btn-success d-flex align-items-center gap-2 shadow-sm"
          onClick={() => navigate('/utentes/novo')}
        >
          <i className="bi bi-person-plus"></i>
          Novo Utente
        </button>
      </div>

      {/* Cartão Branco Principal */}
      <div className="card shadow-sm border-0 flex-grow-1 bg-white d-flex flex-column overflow-hidden ulsba-table-card-shell">

        {/* Barra de Ferramentas (Filtros) */}
        <div className="card-header utentes-toolbar border-bottom p-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div className="input-group flex-grow-1" style={{ minWidth: '220px', maxWidth: '420px' }}>
            <span className="input-group-text utentes-search-icon border-end-0">
              <i className="bi bi-search"></i>
            </span>
            <input
              type="text"
              className="form-control utentes-search-input border-start-0"
              placeholder="Pesquisar por nome, número ou localidade..."
              aria-label="Pesquisar utentes"
              value={termoPesquisa}
              onChange={(e) => {
                setTermoPesquisa(e.target.value);
                setPaginaAtual(1);
              }}
            />
          </div>

          <div className="d-flex gap-2 mw-100">
            {/* No telemóvel não há títulos de colunas para clicar. */}
            <select
              className="form-select d-md-none"
              style={{ minWidth: 0 }}
              aria-label="Ordenar utentes"
              value={`${ordenacao.campo}${ordenacao.descendente ? '-desc' : ''}`}
              onChange={(e) => {
                const [campo, sentido] = e.target.value.split('-');
                setOrdenacao({ campo: campo as CampoOrdenacao, descendente: sentido === 'desc' });
                setPaginaAtual(1);
              }}
            >
              <option value="nome">Nome (A a Z)</option>
              <option value="nome-desc">Nome (Z a A)</option>
              <option value="prioridade">Mais urgentes primeiro</option>
              <option value="ultimaVisita">Há mais tempo sem visita</option>
              <option value="ultimaVisita-desc">Visitados há menos tempo</option>
              <option value="complexidade">Mais complexos primeiro</option>
              <option value="equipaResponsavel">Equipa</option>
              <option value="numeroUtente">N.º de utente</option>
              <option value="estado">Estado</option>
            </select>
            <button className={`btn utentes-filter-button d-flex align-items-center gap-2 ${filtrosAbertos ? 'is-open' : ''}`} onClick={() => setFiltrosAbertos(!filtrosAbertos)}>
              <i className="bi bi-funnel-fill"></i> Filtros
            </button>
          </div>
        </div>

        {filtrosAbertos && (
          <FiltrosUtentesPainel
            utentes={utentes}
            filtros={filtros}
            situacaoVisitas={situacaoVisitas}
            rotuloTodosEstados="Todos (exceto inativos)"
            onChange={(novosFiltros) => {
              setFiltros(novosFiltros);
              setPaginaAtual(1);
            }}
          />
        )}

        {/* Lista em cartões — só em mobile (<md), cabe sempre sem scroll horizontal */}
        <div className="d-md-none">
          {utentesDaPagina.map((utente) => (
            <div key={utente.id} className="d-flex align-items-center gap-2 p-3 border-bottom">
              <div
                className="bg-primary bg-opacity-10 text-primary rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: '38px', height: '38px' }}
              >
                <i className="bi bi-person-fill"></i>
              </div>

              <div className="flex-grow-1" style={{ minWidth: 0 }}>
                <div className="fw-medium text-dark text-truncate">{utente.nome}</div>
                <div className="d-flex flex-wrap gap-1 mt-1">
                  {getBadgePrioridade(utente.prioridade)}
                  {getBadgeComplexidade(utente.complexidade)}
                  {getBadgeEstado(utente.estado)}
                </div>
              </div>

              <div className="d-flex gap-1 flex-shrink-0">
                <button
                  className="btn btn-sm btn-light text-primary shadow-sm border"
                  onClick={() => abrirVisualizacao(utente)}
                  title="Ver"
                >
                  <i className="bi bi-eye"></i>
                </button>
                <button
                  className="btn btn-sm btn-light text-secondary shadow-sm border"
                  onClick={() => abrirEdicao(utente)}
                  title="Editar"
                >
                  <i className="bi bi-pencil"></i>
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Tabela de Dados — a partir de md */}
        <div className="table-responsive flex-grow-1 d-none d-md-block">
          <table className="table table-hover align-middle mb-0 utentes-table">
            <thead className="table-light text-muted small">
              <tr>
                {COLUNAS.map(({ campo, label }) => {
                  if (campo === null) return <th key={label} className="fw-medium border-bottom-0 py-3">{label}</th>;
                  const ativa = ordenacao.campo === campo;
                  return (
                    <th
                      key={campo}
                      aria-sort={ativa ? (ordenacao.descendente ? 'descending' : 'ascending') : undefined}
                      className={`fw-medium border-bottom-0 py-3 ${campo === 'numeroUtente' ? 'ps-3' : ''}`}
                    >
                      <button type="button" className="utentes-ordenar" title={`Ordenar por ${label}`} onClick={() => ordenarPor(campo)}>
                        {label}
                        <i
                          className={`bi ${ativa ? (ordenacao.descendente ? 'bi-arrow-down' : 'bi-arrow-up') : 'bi-arrow-down-up'}`}
                          aria-hidden="true"
                        />
                      </button>
                    </th>
                  );
                })}
                <th className="fw-medium border-bottom-0 pe-3 py-3 text-end">Ações</th>
              </tr>
            </thead>
            <tbody className="border-top-0">
              {utentesDaPagina.map((utente) => (
                <tr key={utente.id}>
                  <td className="ps-3 py-3 text-muted">{utente.numeroUtente}</td>
                  <td className="py-3 fw-medium text-dark text-nowrap">
                    <div className="d-flex align-items-center gap-2">
                      <div className="bg-primary bg-opacity-10 text-primary rounded-circle d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: '32px', height: '32px' }}>
                        <i className="bi bi-person-fill"></i>
                      </div>
                      {utente.nome}
                    </div>
                  </td>
                  <td className="py-3 text-muted">{utente.equipaResponsavel || '—'}</td>
                  <td className="py-3 text-muted text-nowrap">{utente.telefone || '—'}</td>
                  <td className="py-3 text-muted">{formatarData(utente.ultimaVisita)}</td>
                  <td className="py-3">{getBadgePrioridade(utente.prioridade)}</td>
                  <td className="py-3">{getBadgeComplexidade(utente.complexidade)}</td>
                  <td className="py-3">{getBadgeEstado(utente.estado)}</td>
                  <td className="pe-3 py-3 text-end text-nowrap">
                    <button
                      className="btn btn-sm btn-light text-primary me-1 shadow-sm border"
                      onClick={() => abrirVisualizacao(utente)}
                      title="Ver"
                    >
                      <i className="bi bi-eye"></i>
                    </button>
                    <button
                      className="btn btn-sm btn-light text-secondary shadow-sm border"
                      onClick={() => abrirEdicao(utente)}
                      title="Editar"
                    >
                      <i className="bi bi-pencil"></i>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Rodapé da Tabela com Paginação */}
        <div className="card-footer bg-white border-top p-3 d-flex flex-wrap justify-content-between align-items-center gap-2 text-muted small">
          <span>
            {utentesFiltrados.length === 0
              ? 'Sem utentes para mostrar'
              : `A mostrar ${(paginaValida - 1) * ITENS_POR_PAGINA + 1} a ${Math.min(paginaValida * ITENS_POR_PAGINA, utentesFiltrados.length)} de ${utentesFiltrados.length} utentes`}
          </span>
          <nav>
            <ul className="pagination pagination-sm mb-0">
              <li className={`page-item ${paginaValida === 1 ? 'disabled' : ''}`}>
                <button className="page-link" onClick={() => setPaginaAtual(paginaValida - 1)}>Anterior</button>
              </li>
              {Array.from({ length: totalPaginas }, (_, i) => i + 1).map((pagina) => (
                <li key={pagina} className={`page-item ${pagina === paginaValida ? 'active' : ''}`}>
                  <button
                    className={`page-link ${pagina === paginaValida ? 'bg-success border-success' : 'text-success'}`}
                    onClick={() => setPaginaAtual(pagina)}
                  >
                    {pagina}
                  </button>
                </li>
              ))}
              <li className={`page-item ${paginaValida === totalPaginas ? 'disabled' : ''}`}>
                <button className="page-link text-success" onClick={() => setPaginaAtual(paginaValida + 1)}>Próximo</button>
              </li>
            </ul>
          </nav>
        </div>

      </div>

      <VerUtenteModal
        utente={utenteEmFoco}
        show={modalVerAberto}
        onHide={() => setModalVerAberto(false)}
        onEditar={passarDeVerParaEditar}
      />

      {/* Só existe enquanto está aberto: ao fechar, o formulário é descartado
          e "Cancelar" não deixa alterações por guardar para a vez seguinte. */}
      {modalEditarAberto && (
        <EditarUtenteModal
          utente={utenteEmFoco}
          show
          onHide={() => setModalEditarAberto(false)}
          onGuardar={guardarEdicao}
        />
      )}
    </div>
  );
};

export default UtentesPage;
