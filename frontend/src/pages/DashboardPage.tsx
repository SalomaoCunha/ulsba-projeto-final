import React, { useEffect, useMemo, useState } from 'react';
import FichaUtenteCard from '../components/FichaUtenteCard';
import MapaLeaflet from '../components/MapaLeaflet';
import PesquisaUtente from '../components/PesquisaUtente';
import PainelPrioridades from '../components/PainelPrioridades';
import BarraAcoesDashboard from '../components/BarraAcoesDashboard';
import { getUtenteById, getUtentes } from '../services/utenteService';
import EditarUtenteModal from '../components/EditarUtenteModal';
import EcraCarregamento from '../components/EcraCarregamento';
import ErroCarregamento from '../components/ErroCarregamento';
import { mensagemErro } from '../utils/mensagemErro';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';
import { calcularResumoUtentes } from '../utils/calcularResumoUtentes';
import { useSituacaoVisitas } from '../hooks/useSituacaoVisitas';
import type { Utente } from '../types/utente';
import { filtrarUtentes, filtrosMapaIniciais, type FiltrosUtentes } from '../utils/filtrosUtentes';


// Página principal (Dashboard): mostra a ficha do utente selecionado, o mapa
// de utentes e o painel de prioridades, numa grelha de 3 colunas (ficha /
// mapa / prioridades). O painel de prioridades e o mapa partilham o mesmo
// filtro de prioridade (ex.: clicar numa prioridade no painel realça esses
// utentes no mapa), e a pesquisa/edição atuam sobre o utente em destaque.
const DashboardPage: React.FC = () => {
  const [utentes, setUtentes] = useState<Utente[]>([]);
  const [utenteSelecionado, setUtenteSelecionado] = useState<Utente | null>(null);
  const [filtros, setFiltros] = useState<FiltrosUtentes>(filtrosMapaIniciais);
  const [aEscolherReferencia, setAEscolherReferencia] = useState(false);
  const [modalAberto, setModalAberto] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  // Muda para repetir o pedido (botão "Tentar novamente").
  const [tentativa, setTentativa] = useState(0);
  const situacaoVisitas = useSituacaoVisitas();

  // Carrega a lista de utentes uma única vez ao montar a página e seleciona
  // o primeiro ativo como utente em destaque por defeito (para a ficha não
  // aparecer vazia). comAtrasoMinimo garante um tempo mínimo de ecrã de
  // carregamento, evitando um "flash" quando a resposta é muito rápida.
  useEffect(() => {
    comAtrasoMinimo(getUtentes({ incluirInativos: true }))
      .then((lista) => {
        setUtentes(lista);
        setUtenteSelecionado(lista.find((utente) => utente.estado === 'Ativo') ?? lista[0] ?? null);
      })
      .catch((erro) => setErroCarga(mensagemErro(erro, 'Tente novamente dentro de momentos.')))
      .finally(() => setCarregando(false));
  }, [tentativa]);

  const tentarNovamente = () => {
    setCarregando(true);
    setErroCarga(null);
    setTentativa((atual) => atual + 1);
  };

  // Mostra a ficha de um utente escolhido pela pessoa. O pedido traz os dados
  // mais recentes e deixa registado quem abriu a ficha (RNF04).
  const abrirFicha = (utente: Utente) => {
    setUtenteSelecionado(utente);
    getUtenteById(String(utente.id))
      .then((ficha) => setUtenteSelecionado((atual) => (atual?.id === ficha.id ? ficha : atual)))
      .catch(() => undefined);
  };

  const executarPesquisa = (termo: string) => {
    const t = termo.trim().toLowerCase();
    if (!t) return;
    const utenteEncontrado =
      utentes.find(u => u.numeroUtente.toLowerCase() === t || u.nome.toLowerCase() === t) ??
      utentes.find(u => u.numeroUtente.toLowerCase().includes(t) || u.nome.toLowerCase().includes(t) || u.localidade.toLowerCase().includes(t));
    if (utenteEncontrado) {
      abrirFicha(utenteEncontrado);
    }
  };

  // Novo ponto de referência do filtro de proximidade; sem raio, aplica 10 km.
  const definirReferencia = (referencia: NonNullable<FiltrosUtentes['referencia']>) => {
    setFiltros((atuais) => ({ ...atuais, referencia, raioKm: atuais.raioKm ?? 10 }));
    setAEscolherReferencia(false);
  };

  // Conjunto visível: alimenta o mapa e os indicadores (RF16/RF17). Por omissão
  // só inclui os ativos (RF03).
  const utentesFiltrados = useMemo(
    () => filtrarUtentes(utentes, filtros, situacaoVisitas.porUtente),
    [utentes, filtros, situacaoVisitas.porUtente],
  );
  const resumoUtentes = calcularResumoUtentes(utentesFiltrados);

  // Abre o modal de edição da ficha do utente atualmente selecionado.
  const abrirEdicao = () => {
    setModalAberto(true);
  }

  // Guarda as alterações feitas no modal de edição: envia para a API,
  // atualiza o utente em destaque e substitui a sua entrada na lista local
  // (sem precisar de voltar a pedir todos os utentes ao servidor).
  const guardarEdicao = (utenteAtualizado: Utente) => {
    setUtenteSelecionado(utenteAtualizado);
    setUtentes((prev) => prev.map(u => u.id === utenteAtualizado.id ? utenteAtualizado : u));
    setModalAberto(false);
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
    <div className="h-100 d-flex flex-column overflow-hidden dashboard-shell">
      <div className="row g-3 flex-grow-1 dashboard-row">
        <div className="col-12 col-md-4 h-100 d-flex flex-column gap-2 dashboard-col dashboard-col-ficha">
          <PesquisaUtente utentes={utentes} onPesquisar={executarPesquisa} />
          {/* minHeight garante que a ficha tem espaço mesmo quando o conteúdo
              do utente é curto, já que o pai é flex e não tem altura fixa */}
          <div className="flex-grow-1" style={{ minHeight: '220px' }}>
            <FichaUtenteCard utente={utenteSelecionado} onEditar={abrirEdicao} />
          </div>
        </div>

        <div className="col-12 col-md-5 h-100 dashboard-col dashboard-col-mapa">
          <MapaLeaflet
            utentes={utentesFiltrados}
            onSelecionarUtente={abrirFicha}
            proximidade={filtros}
            aEscolherReferencia={aEscolherReferencia}
            onEscolherReferencia={definirReferencia}
          />
        </div>

        <div className="col-12 col-md-3 h-100 dashboard-col dashboard-col-prioridades">
          <PainelPrioridades
            utentes={utentes}
            filtros={filtros}
            onAlterarFiltros={setFiltros}
            situacaoVisitas={situacaoVisitas}
            onEscolherReferencia={() => setAEscolherReferencia((atual) => !atual)}
            aEscolherReferencia={aEscolherReferencia}
          />
        </div>
      </div>

      {/* flex-shrink-0: esta barra tem altura fixa e nunca deve encolher para
          dar espaço à grelha acima (flex-grow-1), mesmo que o ecrã seja baixo */}
      <div className="pt-2 flex-shrink-0">
        <BarraAcoesDashboard resumo={resumoUtentes} />
      </div>
      {/* Só existe enquanto está aberto: ao fechar, o formulário é descartado
          e "Cancelar" não deixa alterações por guardar para a vez seguinte. */}
      {modalAberto && (
        <EditarUtenteModal
          utente={utenteSelecionado}
          show
          onHide={() => setModalAberto(false)}
          onGuardar={guardarEdicao}
        />
      )}
    </div>
  );
};

export default DashboardPage;
