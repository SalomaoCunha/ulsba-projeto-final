import React, { useEffect, useState } from 'react';
import FichaUtenteCard from '../components/FichaUtenteCard';
import MapaLeaflet from '../components/MapaLeaflet';
import PesquisaUtente from '../components/PesquisaUtente';
import PainelPrioridades from '../components/PainelPrioridades';
import BarraAcoesDashboard from '../components/BarraAcoesDashboard';
import { getUtentes } from '../services/utenteService';
import EditarUtenteModal from '../components/EditarUtenteModal';
import EcraCarregamento from '../components/EcraCarregamento';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';
import { calcularResumoUtentes } from '../utils/calcularResumoUtentes';
import { getVisitasAgenda } from '../services/voltaService';
import { classificarVisitasMapa } from '../utils/estadoVisitasMapa';
import type { Utente } from '../types/utente';
import { filtrarUtentes, filtrosVazios, type FiltrosUtentes } from '../utils/filtrosUtentes';


// Página principal (Dashboard): mostra a ficha do utente selecionado, o mapa
// de utentes e o painel de prioridades, numa grelha de 3 colunas (ficha /
// mapa / prioridades). O painel de prioridades e o mapa partilham o mesmo
// filtro de prioridade (ex.: clicar numa prioridade no painel realça esses
// utentes no mapa), e a pesquisa/edição atuam sobre o utente em destaque.
const DashboardPage: React.FC = () => {
  const [utentes, setUtentes] = useState<Utente[]>([]);
  const [utenteSelecionado, setUtenteSelecionado] = useState<Utente | null>(null);
  const [filtros, setFiltros] = useState<FiltrosUtentes>(filtrosVazios);
  const [modalAberto, setModalAberto] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [estadoVisitas, setEstadoVisitas] = useState<Record<string, string>>({});

  // Carrega a lista de utentes uma única vez ao montar a página e seleciona
  // o primeiro como utente em destaque por defeito (para a ficha não
  // aparecer vazia). comAtrasoMinimo garante um tempo mínimo de ecrã de
  // carregamento, evitando um "flash" quando a resposta é muito rápida.
  useEffect(() => {
    const hoje = new Date();
    const passado = new Date(hoje); passado.setDate(passado.getDate() - 365);
    const futuro = new Date(hoje); futuro.setDate(futuro.getDate() + 365);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    Promise.all([getUtentes({ incluirInativos: true }), getVisitasAgenda({ dataInicio: iso(passado), dataFim: iso(futuro) }).catch(() => [])])
      .then(([lista, visitas]) => {
        setUtentes(lista);
        setUtenteSelecionado(lista[0] ?? null);
        setEstadoVisitas(classificarVisitasMapa(visitas, hoje));
      })
      .catch(() => {
        setUtentes([]);
        setUtenteSelecionado(null);
      })
      .finally(() => setCarregando(false));
  }, []);

  const executarPesquisa = (termo: string) => {
    const t = termo.trim().toLowerCase();
    if (!t) return;
    const utenteEncontrado =
      utentes.find(u => u.numeroUtente.toLowerCase() === t || u.nome.toLowerCase() === t) ??
      utentes.find(u => u.numeroUtente.toLowerCase().includes(t) || u.nome.toLowerCase().includes(t) || u.localidade.toLowerCase().includes(t));
    if (utenteEncontrado) {
      setUtenteSelecionado(utenteEncontrado);
    }
  };

  // Callback do PainelPrioridades: atualiza o filtro partilhado com o mapa
  // quando o utilizador seleciona (ou limpa) uma prioridade.
  const aplicarFiltroMapa = (prioridade: string | null) => {
    setFiltros((atuais) => {
      if (prioridade === null) return { ...atuais, prioridade: null, prioridades: [] };
      const selecionadas = atuais.prioridades.length ? atuais.prioridades : atuais.prioridade ? [atuais.prioridade] : [];
      return { ...atuais, prioridade: null, prioridades: selecionadas.includes(prioridade) ? selecionadas.filter((item) => item !== prioridade) : [...selecionadas, prioridade] };
    });
  };

  // Utentes inativos não entram no planeamento nem no mapa (RF03)
  const utentesFiltrados = filtrarUtentes(utentes, filtros, estadoVisitas);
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
          {/* Passamos a lista (sem inativos) e o filtro para o mapa */}
          <MapaLeaflet utentes={utentesFiltrados} onSelecionarUtente={setUtenteSelecionado} />
        </div>

        <div className="col-12 col-md-3 h-100 dashboard-col dashboard-col-prioridades">
          <PainelPrioridades filtroAtivo={filtros.prioridade} onAlterarFiltro={aplicarFiltroMapa} utentes={utentes} filtros={filtros} onAlterarFiltros={setFiltros} />
        </div>
      </div>

      {/* flex-shrink-0: esta barra tem altura fixa e nunca deve encolher para
          dar espaço à grelha acima (flex-grow-1), mesmo que o ecrã seja baixo */}
      <div className="pt-2 flex-shrink-0">
        <BarraAcoesDashboard resumo={resumoUtentes} />
      </div>
      <EditarUtenteModal
        // Mudar a key quando o utente selecionado muda força o React a
        // desmontar/remontar o modal, repondo o seu estado interno do
        // formulário em vez de manter dados de edição do utente anterior.
        key={utenteSelecionado?.id}
        utente={utenteSelecionado}
        show={modalAberto}
        onHide={() => setModalAberto(false)}
        onGuardar={guardarEdicao}
      />
    </div>
  );
};

export default DashboardPage;
