import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  getViaturas,
  createViatura,
  updateViatura,
  deleteViatura,
  getBloqueiosViaturas,
  removerBloqueioViatura,
  viaturaBloqueadaNoDia,
} from '../services/viaturaService';
import type { BloqueioViatura, EstadoViatura, Viatura } from '../types/viatura';
import EcraCarregamento from '../components/EcraCarregamento';
import ErroCarregamento from '../components/ErroCarregamento';
import { mensagemErro } from '../utils/mensagemErro';
import ModalConfirmacao from '../components/ModalConfirmacao';
import ListaViaturas from '../components/viaturas/ListaViaturas';
import ModalBloqueios from '../components/viaturas/ModalBloqueios';
import ModalViatura from '../components/viaturas/ModalViatura';
import { formatarDataPt } from '../components/viaturas/formatoViatura';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';

const FILTROS_ESTADO = [
  ['TODAS', 'Todas'],
  ['OPERACIONAL', 'Ativas'],
  ['EM_MANUTENCAO', 'Em revisão'],
  ['INATIVA', 'Inativas'],
] as const;

// Valores por omissão de uma viatura nova (id 0 é só um marcador — nunca é
// enviado ao backend).
const VIATURA_NOVA: Viatura = {
  id: 0,
  matricula: '',
  designacao: '',
  tipo_motorizacao: 'GASOLEO',
  capacidade_deposito: '50 L',
  autonomia: 600,
  unidade_autonomia: 'KM',
  lugares: 5,
  data_ultima_revisao: null,
  periodicidade_revisao_meses: 12,
  estado: 'OPERACIONAL',
};

// Gestão de frota: lista de viaturas com os respetivos dados (combustível,
// autonomia e revisões) e dois modais — um para criar/editar
// uma viatura, outro para gerir os bloqueios/impedimentos por dia de cada viatura.
const ViaturasPage: React.FC = () => {
  const [viaturas, setViaturas] = useState<Viatura[]>([]);
  const [bloqueios, setBloqueios] = useState<BloqueioViatura[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  // Muda para repetir o pedido (botão "Tentar novamente").
  const [tentativa, setTentativa] = useState(0);
  const [filtroEstado, setFiltroEstado] = useState<'TODAS' | EstadoViatura>('TODAS');

  // Modal de edição/criação de viatura
  const [viaturaEmEdicao, setViaturaEmEdicao] = useState<Viatura | null>(null);
  const [modoCriacao, setModoCriacao] = useState(false);
  const [aGuardar, setAGuardar] = useState(false);
  const [aApagarId, setAApagarId] = useState<number | null>(null);
  const [avisoApagar, setAvisoApagar] = useState<string | null>(null);
  const [erroApi, setErroApi] = useState<string | null>(null);
  const [viaturaParaApagar, setViaturaParaApagar] = useState<Viatura | null>(null);

  // Modal de bloqueios por dia (impedimentos); o formulário vive no modal.
  const [viaturaBloqueiosModal, setViaturaBloqueiosModal] = useState<Viatura | null>(null);
  const [bloqueioParaRemover, setBloqueioParaRemover] = useState<BloqueioViatura | null>(null);
  const [aRemoverBloqueio, setARemoverBloqueio] = useState(false);
  const hojeIso = format(new Date(), 'yyyy-MM-dd');

  const navigate = useNavigate();

  // Carrega viaturas e bloqueios; a frota não tem equipa associada.
  useEffect(() => {
    comAtrasoMinimo(Promise.allSettled([getViaturas(), getBloqueiosViaturas()]))
      .then(([resultadoViaturas, resultadoBloqueios]) => {
        if (resultadoViaturas.status === 'fulfilled') setViaturas(resultadoViaturas.value);
        else setErroCarga(mensagemErro(resultadoViaturas.reason, 'Tente novamente dentro de momentos.'));
        if (resultadoBloqueios.status === 'fulfilled') setBloqueios(resultadoBloqueios.value);
        else setErroApi('Não foi possível carregar os bloqueios das viaturas.');
      })
      .finally(() => setCarregando(false));
  }, [tentativa]);

  const tentarNovamente = () => {
    setCarregando(true);
    setErroCarga(null);
    setTentativa((atual) => atual + 1);
  };

  // Conta bloqueios ainda em vigor ou futuros (ignora os que já terminaram),
  // usado para mostrar o indicador "N bloqueios" junto ao estado da viatura.
  const contarBloqueiosFuturos = (viaturaId: number) =>
    bloqueios.filter((b) => b.viatura_id === viaturaId && b.data_fim >= hojeIso).length;

  const abrirModalNova = () => {
    setModoCriacao(true);
    setViaturaEmEdicao({ ...VIATURA_NOVA });
  };

  // Abre o modal de edição com uma cópia da viatura (para não mutar o estado
  // da lista diretamente enquanto o utilizador edita os campos).
  const abrirModalEdicao = (viatura: Viatura) => {
    setModoCriacao(false);
    setViaturaEmEdicao({ ...viatura });
  };

  const fecharModalEdicao = () => {
    setViaturaEmEdicao(null);
    setModoCriacao(false);
  };

  // Apaga a viatura. Se o backend detetar que a viatura tem voltas associadas,
  // não a apaga de facto — marca-a como Inativa em alternativa — por isso o
  // resultado tem de ser inspecionado para decidir que atualização fazer à
  // lista local e que aviso mostrar ao utilizador.
  const apagarViatura = async (viatura: Viatura) => {
    setAApagarId(viatura.id);
    setAvisoApagar(null);
    try {
      const resultado = await deleteViatura(viatura.id);
      if (resultado.apagada) {
        setViaturas((atuais) => atuais.filter((v) => v.id !== viatura.id));
      } else {
        // Tem voltas associadas — o backend desativou-a em vez de apagar.
        setViaturas((atuais) =>
          atuais.map((v) => (v.id === viatura.id ? { ...v, estado: 'INATIVA' } : v)),
        );
        setAvisoApagar(
          `A viatura ${viatura.matricula} tem voltas associadas e por isso foi marcada como Inativa em vez de apagada.`,
        );
      }
    } catch (erro) {
      console.error('Falha ao apagar viatura:', erro);
      setAvisoApagar('Não foi possível apagar a viatura.');
    } finally {
      setAApagarId(null);
      setViaturaParaApagar(null);
    }
  };

  // Submete o formulário do modal de criação/edição de viatura. Em modo
  // criação descarta o id (0, só um marcador local) antes de enviar o
  // payload, porque o id real é atribuído pelo backend.
  const handleGuardarViatura = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viaturaEmEdicao) return;
    setAGuardar(true);
    setErroApi(null);

    try {
      if (modoCriacao) {
        const { id: _id, ...payload } = viaturaEmEdicao;
        const criada = await createViatura(payload);
        setViaturas((prev) => [...prev, criada]);
      } else {
        const atualizada = await updateViatura(viaturaEmEdicao);
        setViaturas((prev) => prev.map((v) => (v.id === atualizada.id ? atualizada : v)));
      }
      fecharModalEdicao();
    } catch (erro) {
      setErroApi(erro instanceof Error ? erro.message : 'Não foi possível guardar a viatura na API.');
    } finally {
      setAGuardar(false);
    }
  };

  const handleRemoverBloqueio = async (bloqueio: BloqueioViatura) => {
    setARemoverBloqueio(true);
    try {
      await removerBloqueioViatura(bloqueio.id);
      setBloqueios((prev) => prev.filter((b) => b.id !== bloqueio.id));
    } finally {
      setARemoverBloqueio(false);
      setBloqueioParaRemover(null);
    }
  };

  const verNoCalendario = (viatura: Viatura) => navigate(`/agenda?viaturaId=${viatura.id}`);

  // Lista filtrada pelo estado selecionado nos botões de filtro acima da tabela.
  const viaturasFiltradas =
    filtroEstado === 'TODAS' ? viaturas : viaturas.filter((v) => v.estado === filtroEstado);

  // Estado de bloqueio resolvido uma única vez por viatura, para a tabela
  // (desktop) e os cartões (mobile) partilharem os mesmos cálculos.
  const viaturasComEstado = viaturasFiltradas.map((viatura) => ({
    viatura,
    bloqueadaHoje: !!viaturaBloqueadaNoDia(bloqueios, viatura.id, hojeIso),
    totalBloqueios: contarBloqueiosFuturos(viatura.id),
  }));

  // Bloqueios da viatura atualmente aberta no modal de impedimentos,
  // ordenados por data de início.
  const bloqueiosDaViaturaModal = viaturaBloqueiosModal
    ? bloqueios
        .filter((b) => b.viatura_id === viaturaBloqueiosModal.id)
        .sort((a, b) => a.data_inicio.localeCompare(b.data_inicio))
    : [];

  if (carregando) {
    return (
      <EcraCarregamento mensagem="A ligar ao servidor. Na primeira vez pode demorar um pouco mais (o servidor estava a dormir)." />
    );
  }

  return (
    <div className="h-100 d-flex flex-column">
      {/* Cabeçalho da Página */}
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold text-dark mb-1">Viaturas</h1>
          <p className="text-muted mb-0 small">
            Gestão de frota, combustível, autonomia, revisões e bloqueios por dia
          </p>
        </div>
        <button
          type="button"
          className="btn btn-success d-flex align-items-center gap-2 shadow-sm"
          onClick={abrirModalNova}
        >
          <i className="bi bi-plus-lg"></i>
          Nova Viatura
        </button>
      </div>

      {avisoApagar && (
        <div className="alert alert-warning alert-dismissible" role="alert">
          {avisoApagar}
          <button type="button" className="btn-close" onClick={() => setAvisoApagar(null)} aria-label="Fechar"></button>
        </div>
      )}
      {erroApi && <div className="alert alert-danger alert-dismissible" role="alert">{erroApi}<button type="button" className="btn-close" onClick={() => setErroApi(null)} aria-label="Fechar" /></div>}

      {erroCarga && (
        <ErroCarregamento titulo="Não foi possível carregar as viaturas." detalhe={erroCarga} onTentarNovamente={tentarNovamente} />
      )}

      {/* Filtros por Estado */}
      <div className="d-flex flex-wrap gap-2 mb-3">
        {FILTROS_ESTADO.map(([valor, rotulo]) => (
          <button
            key={valor}
            type="button"
            className={`btn btn-sm ${
              filtroEstado === valor ? 'btn-success' : 'btn-outline-secondary bg-white'
            }`}
            onClick={() => setFiltroEstado(valor)}
          >
            {rotulo}
          </button>
        ))}
      </div>

      {!erroCarga && <ListaViaturas
        itens={viaturasComEstado}
        aApagarId={aApagarId}
        onBloqueios={setViaturaBloqueiosModal}
        onCalendario={verNoCalendario}
        onEditar={abrirModalEdicao}
        onApagar={setViaturaParaApagar}
      />}

      {viaturaEmEdicao && (
        <ModalViatura
          viatura={viaturaEmEdicao}
          modoCriacao={modoCriacao}
          onAlterar={setViaturaEmEdicao}
          onGuardar={handleGuardarViatura}
          onFechar={fecharModalEdicao}
          aGuardar={aGuardar}
          erro={erroApi}
        />
      )}

      {viaturaBloqueiosModal && (
        <ModalBloqueios
          key={viaturaBloqueiosModal.id}
          viatura={viaturaBloqueiosModal}
          bloqueios={bloqueiosDaViaturaModal}
          onCriado={(criado) =>
            setBloqueios((prev) => [...prev, criado].sort((a, b) => a.data_inicio.localeCompare(b.data_inicio)))
          }
          onPedirRemocao={setBloqueioParaRemover}
          onVerCalendario={() => {
            setViaturaBloqueiosModal(null);
            verNoCalendario(viaturaBloqueiosModal);
          }}
          onFechar={() => setViaturaBloqueiosModal(null)}
        />
      )}

      <ModalConfirmacao
        aberto={viaturaParaApagar !== null}
        titulo="Apagar viatura"
        mensagem={
          viaturaParaApagar && (
            <>
              Apagar a viatura <strong>{viaturaParaApagar.matricula}</strong>? Se tiver voltas associadas,
              fica marcada como Inativa em vez de apagada.
            </>
          )
        }
        aProcessar={viaturaParaApagar !== null && aApagarId === viaturaParaApagar.id}
        onConfirmar={() => viaturaParaApagar && apagarViatura(viaturaParaApagar)}
        onCancelar={() => setViaturaParaApagar(null)}
      />

      <ModalConfirmacao
        aberto={bloqueioParaRemover !== null}
        titulo="Remover bloqueio"
        mensagem={
          bloqueioParaRemover && (
            <>
              Remover o bloqueio de{' '}
              <strong>
                {bloqueioParaRemover.data_inicio === bloqueioParaRemover.data_fim
                  ? formatarDataPt(bloqueioParaRemover.data_inicio)
                  : `${formatarDataPt(bloqueioParaRemover.data_inicio)} a ${formatarDataPt(bloqueioParaRemover.data_fim)}`}
              </strong>
              ? A viatura volta a ficar disponível nesse período.
            </>
          )
        }
        textoConfirmar="Remover"
        aProcessar={aRemoverBloqueio}
        onConfirmar={() => bloqueioParaRemover && handleRemoverBloqueio(bloqueioParaRemover)}
        onCancelar={() => setBloqueioParaRemover(null)}
      />
    </div>
  );
};

export default ViaturasPage;
