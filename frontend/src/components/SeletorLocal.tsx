import React, { useState, useEffect, useRef, useCallback, useImperativeHandle } from 'react';
import { createLocal, getConcelhos, getLocais } from '../services/localService';
import { geocodeMorada } from '../services/geocodingService';
import MapaLeaflet from './MapaLeaflet';
import { coordenadasEmPortugalContinental } from '../utils/coordenadasPortugal';
import type { Concelho, Local, NovoLocalPayload, TipoLocalCodigo } from '../types/local';

// Tempo de espera após a última tecla antes de pedir uma sugestão de
// coordenadas ao Nominatim — evita um pedido por cada caractere escrito.
const ATRASO_GEOCODING_MS = 700;

// Sem 'BASE': a base é o ponto de partida das voltas, nunca a morada de um
// utente (o backend também o recusa ao mudar o utente de local).
const TIPOS_LOCAL: { codigo: TipoLocalCodigo; label: string }[] = [
  { codigo: 'DOMICILIO', label: 'Domicílio' },
  { codigo: 'LAR', label: 'Lar' },
  { codigo: 'UNIDADE_CUIDADOS_CONTINUADOS', label: 'Unidade de cuidados continuados' },
  { codigo: 'UNIDADE_CUIDADOS_PALIATIVOS', label: 'Unidade de cuidados paliativos' },
];

// Ponto de partida do mapa ao criar um novo local: Beja (sede da ULSBA),
// usado só como centro inicial — tem de ser confirmado/ajustado pelo utilizador.
const PONTO_INICIAL = { lat: 38.016, lng: -7.872 };

// Dados do formulário para criar um novo local (quando ainda não existe
// nenhum local registado, ou se escolhe criar um novo em vez de um existente).
interface DadosLocalFormulario {
  tipo: TipoLocalCodigo;
  nome: string;
  morada: string;
  codigoPostal: string;
  localidade: string;
  concelhoId: string;
  contactoTelefonico: string;
}

// O que o componente pai pode pedir ao seletor (via ref) no momento de guardar.
export interface SeletorLocalHandle {
  // Valida a escolha e devolve o id do local a usar: o escolhido na lista ou
  // um local novo, criado agora na API. Devolve null se faltar algo (a
  // mensagem já aparece dentro do seletor). Lança erro se a API falhar.
  resolverLocalId: () => Promise<number | null>;
}

interface Props {
  ref?: React.Ref<SeletorLocalHandle>;
  // Desativa os botões internos enquanto o pai está a guardar.
  desativado?: boolean;
}

// Escolher um local existente OU criar um novo (morada + coordenadas
// confirmadas no mapa). Usado no "Novo utente" e no "Mudar morada" da ficha.
const SeletorLocal: React.FC<Props> = ({ ref, desativado = false }) => {
  const [locais, setLocais] = useState<Local[]>([]);
  const [concelhos, setConcelhos] = useState<Concelho[]>([]);
  const [carregandoReferencias, setCarregandoReferencias] = useState(true);
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null);
  const [erroLocal, setErroLocal] = useState<string | null>(null);
  const [localId, setLocalId] = useState('');
  // Alterna entre "escolher local existente" (false) e "criar novo local"
  // (true) — passa a true logo ao carregar se não existir nenhum local.
  const [modoCriarLocal, setModoCriarLocal] = useState(false);
  const [pontoLocal, setPontoLocal] = useState(PONTO_INICIAL);
  // O pino do mapa começa por não estar confirmado: é preciso o utilizador
  // clicar/arrastar no mapa para validar a localização antes de poder guardar.
  const [pontoLocalConfirmado, setPontoLocalConfirmado] = useState(false);
  // Estado da sugestão automática de coordenadas (Nominatim/OpenStreetMap) a
  // partir da morada escrita — independente da confirmação do utilizador.
  const [aSugerirCoordenadas, setASugerirCoordenadas] = useState(false);
  const [semSugestaoGeocoding, setSemSugestaoGeocoding] = useState(false);
  // true quando a sugestão atual não é da morada exata, mas sim do centro da
  // localidade/concelho (fallback usado quando o Nominatim não conhece a rua) —
  // precisa de mais atenção do utilizador ao confirmar/corrigir o pino.
  const [sugestaoAproximada, setSugestaoAproximada] = useState(false);
  // Identifica o pedido de geocodificação mais recente, para ignorar respostas
  // de pedidos anteriores que cheguem fora de ordem (morada mudou entretanto).
  const pedidoGeocodingIdRef = useRef(0);
  const [dadosLocal, setDadosLocal] = useState<DadosLocalFormulario>({
    tipo: 'DOMICILIO',
    nome: '',
    morada: '',
    codigoPostal: '',
    localidade: '',
    concelhoId: '',
    contactoTelefonico: '',
  });

  // Carrega as listas de referência (locais existentes e concelhos). Se não
  // houver nenhum local para escolher, entra-se logo em modo "criar local".
  useEffect(() => {
    Promise.all([getLocais(), getConcelhos()])
      .then(([locaisCarregados, concelhosCarregados]) => {
        const escolhiveis = locaisCarregados.filter(
          (local) => local.tipo !== 'BASE');
        setLocais(escolhiveis);
        setConcelhos(concelhosCarregados);
        if (escolhiveis.length === 0) setModoCriarLocal(true);
        // Beja é a sede da ULSBA e o concelho mais comum nos locais — pré-seleciona-o
        // por omissão (o utilizador pode sempre escolher outro).
        const beja = concelhosCarregados.find((concelho) => concelho.nome === 'Beja');
        if (beja) {
          setDadosLocal((atual) => (atual.concelhoId ? atual : { ...atual, concelhoId: String(beja.id) }));
        }
      })
      .catch((erro) => {
        console.error('Falha ao carregar locais e concelhos:', erro);
        setErroCarregamento('Não foi possível carregar os locais. Atualiza a página e tenta novamente.');
      })
      .finally(() => setCarregandoReferencias(false));
  }, []);

  // Lista de concelhos para o select, com Beja (sede da ULSBA) sempre em
  // primeiro lugar e os restantes por ordem alfabética.
  const concelhosOrdenados = [...concelhos].sort((a, b) => {
    if (a.nome === 'Beja') return -1;
    if (b.nome === 'Beja') return 1;
    return a.nome.localeCompare(b.nome, 'pt');
  });

  // Sempre que a morada/código postal/localidade/concelho mudam, a confirmação
  // do pino no mapa é invalidada — o ponto anterior já não corresponde à
  // morada atual e tem de ser reconfirmado antes de se poder guardar.
  const handleLocalChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setDadosLocal((atual) => ({
      ...atual,
      [name]: name === 'tipo' ? (value as TipoLocalCodigo) : value,
    }));
    setErroLocal(null);
    if (['morada', 'codigoPostal', 'localidade', 'concelhoId'].includes(name)) {
      setPontoLocalConfirmado(false);
      setSugestaoAproximada(false);
    }
  };

  // Troca de "escolher local existente" para "criar novo local", repondo o
  // formulário de local e o pino do mapa ao estado inicial.
  const iniciarCriacaoLocal = () => {
    setModoCriarLocal(true);
    setPontoLocal(PONTO_INICIAL);
    setPontoLocalConfirmado(false);
    setSemSugestaoGeocoding(false);
    setSugestaoAproximada(false);
    setErroLocal(null);
  };

  // Monta as consultas a enviar ao Nominatim a partir dos campos atuais do
  // novo local: a morada completa e, como fallback, só "localidade, concelho"
  // — muitas ruas rurais do Baixo Alentejo não estão mapeadas no OpenStreetMap,
  // mas a localidade/concelho normalmente está, dando pelo menos um ponto de
  // partida próximo em vez de ficar preso no centro inicial (Beja).
  // useCallback: a função só muda quando um destes campos muda — o efeito de
  // geocoding automático (abaixo) depende dela e dispara exatamente nesses casos.
  const construirConsultasGeocoding = useCallback((): { completa: string; aproximada: string | null } | null => {
    const morada = dadosLocal.morada.trim();
    const localidade = dadosLocal.localidade.trim();
    if (!morada || !localidade) return null;
    const concelhoNome = concelhos.find((c) => c.id === Number(dadosLocal.concelhoId))?.nome ?? '';
    const completa = [morada, dadosLocal.codigoPostal.trim(), localidade, concelhoNome, 'Portugal']
      .filter(Boolean)
      .join(', ');
    const aproximada = [localidade, concelhoNome, 'Portugal'].filter(Boolean).join(', ');
    return { completa, aproximada: aproximada !== completa ? aproximada : null };
  }, [dadosLocal.morada, dadosLocal.codigoPostal, dadosLocal.localidade, dadosLocal.concelhoId, concelhos]);

  // Pede ao Nominatim uma sugestão de coordenadas para a morada completa e,
  // se não encontrar nada, tenta o fallback aproximado (localidade/concelho) —
  // partilhado entre a sugestão automática (debounced) e o botão "Procurar".
  // O pino sugerido fica sempre por confirmar; o utilizador tem de o validar
  // ou arrastar para o corrigir antes de poder guardar (RF04).
  const executarGeocoding = (consultas: { completa: string; aproximada: string | null }) => {
    const idPedido = ++pedidoGeocodingIdRef.current;
    setASugerirCoordenadas(true);
    geocodeMorada(consultas.completa)
      .then(async (sugestaoExata) => {
        if (sugestaoExata) return { ponto: sugestaoExata, aproximado: false };
        if (idPedido !== pedidoGeocodingIdRef.current || !consultas.aproximada) return null;
        const sugestaoAproximadaPonto = await geocodeMorada(consultas.aproximada);
        return sugestaoAproximadaPonto ? { ponto: sugestaoAproximadaPonto, aproximado: true } : null;
      })
      .then((resultado) => {
        if (idPedido !== pedidoGeocodingIdRef.current) return; // morada já mudou, ignora
        if (resultado) {
          setPontoLocal(resultado.ponto);
          setPontoLocalConfirmado(false);
          setSemSugestaoGeocoding(false);
          setSugestaoAproximada(resultado.aproximado);
        } else {
          setSemSugestaoGeocoding(true);
          setSugestaoAproximada(false);
        }
      })
      .finally(() => {
        if (idPedido === pedidoGeocodingIdRef.current) setASugerirCoordenadas(false);
      });
  };

  // Botão explícito "Procurar morada": pede a sugestão imediatamente, sem
  // esperar pelo debounce — mais intuitivo do que confiar só na escrita.
  const procurarMoradaManualmente = () => {
    const consultas = construirConsultasGeocoding();
    if (!consultas) {
      setErroLocal('Preenche pelo menos a morada e a localidade antes de procurar.');
      return;
    }
    setErroLocal(null);
    executarGeocoding(consultas);
  };

  // Sempre que a morada (ou campos relacionados) do novo local muda, sugere
  // automaticamente coordenadas ao fim de um curto intervalo sem escrever
  // (RF09), complementar ao botão "Procurar morada" acima.
  useEffect(() => {
    if (!modoCriarLocal) {
      // Saiu do modo "criar local" (ou nunca entrou) — invalida qualquer
      // pedido de geocoding já em curso para a sua resposta não reaparecer
      // mais tarde a mexer num pino que já não está visível/editável.
      pedidoGeocodingIdRef.current += 1;
      return;
    }

    // Ainda não há morada/localidade suficientes para pesquisar. O JSX usa
    // `construirConsultasGeocoding() === null` para distinguir "faltam dados"
    // de "sem sugestão encontrada".
    const consultas = construirConsultasGeocoding();
    if (!consultas) return;

    const temporizador = setTimeout(() => executarGeocoding(consultas), ATRASO_GEOCODING_MS);
    return () => clearTimeout(temporizador);
  }, [modoCriarLocal, construirConsultasGeocoding]);

  // Validação do formulário de novo local — cobre os campos obrigatórios e
  // garante que a localização no mapa foi confirmada e cai dentro de Portugal
  // continental (evita coordenadas trocadas ou fora da área da ULSBA).
  const validarLocal = (): string | null => {
    if (!dadosLocal.morada.trim()) return 'Indica a morada do local.';
    // Opcional, mas se vier preenchido tem de ter o formato 0000-000
    // (ck_local_codigo_postal na BD).
    const codigoPostal = dadosLocal.codigoPostal.trim();
    if (codigoPostal && !/^\d{4}-\d{3}$/.test(codigoPostal)) {
      return 'O código postal tem de ter o formato 0000-000 (ex.: 7800-000).';
    }
    if (!dadosLocal.localidade.trim()) return 'Indica a localidade do local.';
    if (!dadosLocal.concelhoId) return 'Seleciona o concelho do local.';
    if (dadosLocal.tipo !== 'DOMICILIO' && !dadosLocal.nome.trim()) {
      return 'Indica o nome do local.';
    }
    if (!pontoLocalConfirmado) {
      return 'Confirma ou ajusta a localização no mapa antes de continuar.';
    }
    if (!coordenadasEmPortugalContinental(pontoLocal.lat, pontoLocal.lng)) {
      return 'A localização tem de estar dentro de Portugal continental.';
    }
    return null;
  };

  useImperativeHandle(ref, () => ({
    resolverLocalId: async () => {
      if (!modoCriarLocal) {
        if (!localId) {
          setErroLocal('Escolhe o local onde o utente se encontra.');
          return null;
        }
        return Number(localId);
      }

      const erroValidacao = validarLocal();
      if (erroValidacao) {
        setErroLocal(erroValidacao);
        return null;
      }
      setErroLocal(null);

      const payloadLocal: NovoLocalPayload = {
        tipo: dadosLocal.tipo,
        nome: dadosLocal.nome.trim() || null,
        morada: dadosLocal.morada.trim(),
        codigoPostal: dadosLocal.codigoPostal.trim() || null,
        localidade: dadosLocal.localidade.trim(),
        concelhoId: Number(dadosLocal.concelhoId),
        contactoTelefonico: dadosLocal.contactoTelefonico.trim() || null,
        lat: pontoLocal.lat,
        lng: pontoLocal.lng,
      };
      const criado = await createLocal(payloadLocal);
      // Passa para "escolher local existente" já com o novo local selecionado:
      // se o passo seguinte do pai falhar e o utilizador tentar outra vez, não
      // se cria um segundo local igual.
      const localSelecionado: Local = {
        id: criado.id,
        tipo: payloadLocal.tipo,
        nome: payloadLocal.nome ?? null,
        morada: payloadLocal.morada,
        localidade: payloadLocal.localidade,
        concelho: concelhos.find((concelho) => concelho.id === payloadLocal.concelhoId)?.nome ?? '',
      };
      setLocais((atuais) => [...atuais, localSelecionado]);
      setLocalId(String(criado.id));
      setModoCriarLocal(false);
      return criado.id;
    },
  }));

  // Usado para colorir o pino no mapa (válido/inválido) mesmo antes de confirmar.
  const pontoLocalValido = coordenadasEmPortugalContinental(pontoLocal.lat, pontoLocal.lng);

  if (erroCarregamento) {
    return <div className="alert alert-danger mb-0">{erroCarregamento}</div>;
  }

  if (!modoCriarLocal) {
    return (
      <>
        <label htmlFor="utente-local" className="form-label text-muted small fw-medium">Local *</label>
        <select
          id="utente-local"
          className="form-select bg-light"
          value={localId}
          onChange={(e) => { setLocalId(e.target.value); setErroLocal(null); }}
          required
          disabled={carregandoReferencias || locais.length === 0}
        >
          <option value="">
            {carregandoReferencias ? 'A carregar locais...' : 'Escolhe o local onde o utente se encontra...'}
          </option>
          {locais.map((local) => (
            <option key={local.id} value={local.id}>
              {local.nome ? `${local.nome} — ` : ''}{local.morada}, {local.localidade}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-link btn-sm px-0"
          onClick={iniciarCriacaoLocal}
          disabled={desativado || carregandoReferencias}
        >
          <i className="bi bi-plus-circle me-1"></i>
          Criar novo local
        </button>
        {erroLocal && <div className="alert alert-danger small mt-2 mb-0" role="alert">{erroLocal}</div>}
      </>
    );
  }

  return (
    <section className="border rounded p-3" aria-labelledby="titulo-novo-local">
      <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
        <h6 id="titulo-novo-local" className="fw-bold mb-0">Criar novo local</h6>
        {locais.length > 0 && (
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            onClick={() => {
              setModoCriarLocal(false);
              setErroLocal(null);
            }}
            disabled={desativado}
          >
            Escolher local existente
          </button>
        )}
      </div>

      <div className="row g-3">
        <div className="col-12 col-md-4">
          <label htmlFor="novo-local-tipo" className="form-label text-muted small fw-medium">
            Tipo de local *
          </label>
          <select
            id="novo-local-tipo"
            className="form-select bg-light"
            name="tipo"
            value={dadosLocal.tipo}
            onChange={handleLocalChange}
            required
          >
            {TIPOS_LOCAL.map((tipo) => (
              <option key={tipo.codigo} value={tipo.codigo}>{tipo.label}</option>
            ))}
          </select>
        </div>
        <div className="col-12 col-md-8">
          <label htmlFor="novo-local-nome" className="form-label text-muted small fw-medium">
            Nome {dadosLocal.tipo !== 'DOMICILIO' ? '*' : '(opcional)'}
          </label>
          <input
            id="novo-local-nome"
            className="form-control bg-light"
            name="nome"
            value={dadosLocal.nome}
            onChange={handleLocalChange}
            required={dadosLocal.tipo !== 'DOMICILIO'}
            placeholder="Ex.: nome da instituição"
          />
        </div>
        <div className="col-12">
          <label htmlFor="novo-local-morada" className="form-label text-muted small fw-medium">
            Morada *
          </label>
          <input
            id="novo-local-morada"
            className="form-control bg-light"
            name="morada"
            value={dadosLocal.morada}
            onChange={handleLocalChange}
            required
            autoComplete="street-address"
          />
        </div>
        <div className="col-12 col-md-4">
          <label htmlFor="novo-local-codigo-postal" className="form-label text-muted small fw-medium">
            Código postal
          </label>
          <input
            id="novo-local-codigo-postal"
            className="form-control bg-light"
            name="codigoPostal"
            value={dadosLocal.codigoPostal}
            onChange={handleLocalChange}
            autoComplete="postal-code"
          />
        </div>
        <div className="col-12 col-md-4">
          <label htmlFor="novo-local-localidade" className="form-label text-muted small fw-medium">
            Localidade *
          </label>
          <input
            id="novo-local-localidade"
            className="form-control bg-light"
            name="localidade"
            value={dadosLocal.localidade}
            onChange={handleLocalChange}
            required
            autoComplete="address-level2"
          />
        </div>
        <div className="col-12 col-md-4">
          <label htmlFor="novo-local-concelho" className="form-label text-muted small fw-medium">
            Concelho *
          </label>
          <select
            id="novo-local-concelho"
            className="form-select bg-light"
            name="concelhoId"
            value={dadosLocal.concelhoId}
            onChange={handleLocalChange}
            required
          >
            <option value="">Selecionar concelho</option>
            {concelhosOrdenados.map((concelho) => (
              <option key={concelho.id} value={concelho.id}>{concelho.nome}</option>
            ))}
          </select>
        </div>
        <div className="col-12 col-md-6">
          <label htmlFor="novo-local-contacto" className="form-label text-muted small fw-medium">
            Telefone do local
          </label>
          <input
            id="novo-local-contacto"
            className="form-control bg-light"
            name="contactoTelefonico"
            value={dadosLocal.contactoTelefonico}
            onChange={handleLocalChange}
          />
        </div>
        <div className="col-12 d-flex justify-content-end">
          <button
            type="button"
            className="btn btn-outline-primary"
            onClick={procurarMoradaManualmente}
            disabled={desativado || aSugerirCoordenadas}
          >
            <i className="bi bi-search me-1"></i>
            {aSugerirCoordenadas ? 'A procurar...' : 'Procurar morada no mapa'}
          </button>
        </div>
      </div>
      <div className="alert alert-info small mt-3 mb-2">
        A morada escrita é enviada ao serviço gratuito de geocodificação Nominatim
        (OpenStreetMap) para sugerir automaticamente a localização no mapa. O mapa usa tiles
        públicos do OpenStreetMap, que podem revelar a área visualizada ao fornecedor. A
        sugestão nunca é usada sem confirmação — clique no mapa ou arraste o pino para
        confirmar ou corrigir manualmente as coordenadas antes de guardar.
      </div>
      {/* Altura explícita: o MapaLeaflet tem um .card com h-100, que não
          resolve percentagem nenhuma dentro de uma <section> sem altura
          própria — sem isto o mapa fica com 0px de altura. 420px = minHeight
          do MapaLeaflet; menos do que isso e o mapa tapa o texto por baixo. */}
      <div style={{ height: '420px' }}>
        <MapaLeaflet
          utentes={[]}
          modoEdicao
          mostrarLegenda={false}
          pontoEdicao={pontoLocal}
          pontoEdicaoValido={pontoLocalValido}
          pontoEdicaoConfirmado={pontoLocalConfirmado}
          onSelecionarPonto={(lat, lng) => {
            // Invalida qualquer sugestão de geocoding pendente — a correção
            // manual do utilizador nunca pode ser substituída por uma
            // resposta do Nominatim que chegue mais tarde.
            pedidoGeocodingIdRef.current += 1;
            setASugerirCoordenadas(false);
            setSugestaoAproximada(false);
            setPontoLocal({ lat, lng });
            setPontoLocalConfirmado(true);
            setErroLocal(null);
          }}
        />
      </div>
      <div className="small mt-2" aria-live="polite">
        {pontoLocalConfirmado && pontoLocalValido ? (
          <span className="text-success">
            Coordenadas confirmadas: {pontoLocal.lat.toFixed(5)}, {pontoLocal.lng.toFixed(5)}.
          </span>
        ) : pontoLocalConfirmado ? (
          <span className="text-danger">
            Ponto fora de Portugal continental. Escolhe uma localização dentro do território.
          </span>
        ) : aSugerirCoordenadas ? (
          <span className="text-muted">
            <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />
            A procurar sugestão de localização para esta morada...
          </span>
        ) : sugestaoAproximada ? (
          <span className="text-warning">
            <i className="bi bi-exclamation-triangle-fill me-1"></i>
            Não encontrámos a morada exata — este pino está apenas no centro da
            localidade/concelho. Arrasta-o para o local correto antes de confirmar.
          </span>
        ) : semSugestaoGeocoding && construirConsultasGeocoding() ? (
          <span className="text-muted">
            Não foi possível sugerir automaticamente a localização desta morada. Clica no
            mapa ou arrasta o pino para a definir manualmente.
          </span>
        ) : (
          <span className="text-muted">
            Pino centrado em Beja. Confirma a localização no mapa antes de guardar.
          </span>
        )}
      </div>
      {erroLocal && <div className="alert alert-danger small mt-2 mb-0" role="alert">{erroLocal}</div>}
    </section>
  );
};

export default SeletorLocal;
