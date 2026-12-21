import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Circle,
  CircleMarker,
  Popup,
  ZoomControl,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import type { Utente } from '../types/utente';
import { BASE_BEJA } from '@/config/baseBeja';
import { useNiveisPrioridade } from '../hooks/useNiveisPrioridade';
import type { FiltrosUtentes } from '../utils/filtrosUtentes';
import MarcadoresUtentes, { type UtenteNoMapa } from './MarcadoresUtentes';

// O mapa vive numa grelha flexível (altura calculada em runtime); sem isto,
// o Leaflet mede o contentor antes do layout estabilizar e fica com o
// tamanho errado (tiles cortados/"a sair da caixa").
const AjustarTamanhoMapa: React.FC = () => {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    map.invalidateSize();

    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(container);

    return () => observer.disconnect();
  }, [map]);

  return null;
};

// Componente "sem UI" que só existe para ligar o evento de clique do mapa
// (useMapEvents só funciona dentro do contexto do MapContainer, por isso não
// pode ser um simples addEventListener no componente principal). Quando
// `ativo` (modo de edição de coordenadas), cada clique arredonda as
// coordenadas a 6 casas decimais e reporta-as ao componente pai.
const CapturarCliqueMapa: React.FC<{
  ativo: boolean;
  onClique?: (lat: number, lng: number) => void;
}> = ({ ativo, onClique }) => {
  useMapEvents({
    click(e) {
      if (ativo && onClique) {
        onClique(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
      }
    },
  });

  return null;
};

// Centra/anima o mapa sobre um ponto (usado durante a edição de coordenadas,
// para o utilizador ver sempre o pino que está a posicionar). Ignora (0,0) —
// que normalmente indica "sem coordenadas ainda" — e qualquer ponto fora dos
// limites válidos de latitude/longitude, para não dar panTo para posições
// absurdas.
const CentrarEmPonto: React.FC<{ ponto?: { lat: number; lng: number } | null }> = ({ ponto }) => {
  const map = useMap();

  useEffect(() => {
    if (ponto && (ponto.lat !== 0 || ponto.lng !== 0)) {
      if (ponto.lat >= -90 && ponto.lat <= 90 && ponto.lng >= -180 && ponto.lng <= 180) {
        map.panTo([ponto.lat, ponto.lng], { animate: true });
      }
    }
  }, [ponto, map]);

  return null;
};

// Avisa quando abre ou fecha um popup, para a legenda não o tapar.
const ObservarPopup: React.FC<{ onMudar: (aberto: boolean) => void }> = ({ onMudar }) => {
  useMapEvents({
    popupopen: () => onMudar(true),
    popupclose: () => onMudar(false),
  });

  return null;
};

// Quando os filtros mudam o conjunto de utentes, enquadra-os no mapa: filtrar
// por um concelho longe de Beja deixaria o ecrã vazio. A vista inicial mantém-se.
const EnquadrarUtentes: React.FC<{ utentes: UtenteNoMapa[]; ativo: boolean; obterMargem: () => [number, number] }> = ({ utentes, ativo, obterMargem }) => {
  const map = useMap();
  const ultimaChave = useRef<string | null>(null);

  useEffect(() => {
    const chave = utentes.map((utente) => utente.id).join(',');
    const mudou = ultimaChave.current !== null && ultimaChave.current !== chave;
    ultimaChave.current = chave;
    if (mudou && ativo && utentes.length > 0) {
      map.fitBounds(L.latLngBounds(utentes.map((utente) => [utente.lat, utente.lng])), { paddingTopLeft: obterMargem(), paddingBottomRight: [40, 40], maxZoom: 13 });
    }
  }, [ativo, map, obterMargem, utentes]);

  return null;
};

interface Props {
  // Utentes a desenhar no mapa (só os que tiverem lat/lng são mostrados).
  utentes: Utente[];
  // Raio e referência do filtro de proximidade, para os desenhar no mapa.
  proximidade?: Pick<FiltrosUtentes, 'raioKm' | 'referencia'>;
  // Modo em que o próximo clique no mapa define o ponto de referência.
  aEscolherReferencia?: boolean;
  onEscolherReferencia?: (referencia: NonNullable<FiltrosUtentes['referencia']>) => void;
  // Ativa o modo de marcação de coordenadas: mostra o pino arrastável/aviso
  // flutuante e liga a captura de cliques no mapa.
  modoEdicao?: boolean;
  // Coordenadas do pino em edição (novo local ou correção de um existente).
  pontoEdicao?: { lat: number; lng: number } | null;
  // Indica se `pontoEdicao` está dentro de uma área/validação aceitável
  // (ex.: dentro do concelho esperado); controla a cor do pino (azul/vermelho).
  pontoEdicaoValido?: boolean;
  // Distingue um ponto só pré-preenchido (p.ex. o centro de Beja por omissão
  // ao criar um novo local) de um ponto que o utilizador já clicou/arrastou
  // de propósito. Sem isto, o pino por omissão fica com o mesmo azul "válido"
  // de um pino confirmado, e o utilizador avança sem perceber que ainda tem
  // de marcar a localização real. Omitido (ou true) preserva o comportamento
  // de correção de coordenadas já existentes, onde o ponto de partida já é
  // uma coordenada real do utente.
  pontoEdicaoConfirmado?: boolean;
  mostrarLegenda?: boolean;
  onSelecionarPonto?: (lat: number, lng: number) => void;
  onIniciarEdicaoUtente?: (utente: Utente) => void;
  onSelecionarUtente?: (utente: Utente) => void;
  onToggleFiltros?: () => void;
}

// Estado visual do pino de edição: 'pendente' (posição ainda não confirmada
// pelo utilizador, p.ex. centro de Beja por omissão), 'valido' (coordenadas
// aceitáveis) ou 'invalido' (fora da área esperada).
type EstadoPinoEdicao = 'pendente' | 'valido' | 'invalido';

// Pino maior e com contorno tracejado (quando pendente) usado durante a
// marcação/correção de coordenadas, para se distinguir claramente dos
// pinos normais de utentes.
const criarIconeEdicao = (estado: EstadoPinoEdicao) => {
  const cor = estado === 'valido' ? '#0d6efd' : estado === 'invalido' ? '#dc3545' : '#adb5bd';
  const tracejado = estado === 'pendente' ? 'stroke-dasharray="1.5,1.2"' : '';

  const svgIcon = `
    <div style="filter: drop-shadow(0px 4px 6px rgba(0,0,0,0.5)); opacity: ${estado === 'pendente' ? 0.6 : 1};">
      <svg width="38" height="38" viewBox="0 0 16 16" fill="${cor}" xmlns="http://www.w3.org/2000/svg">
        <path stroke="white" stroke-width="0.8" ${tracejado} d="M8 16s6-5.686 6-10A6 6 0 0 0 2 6c0 4.314 6 10 6 10zm0-7a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>
      </svg>
    </div>
  `;

  return L.divIcon({
    html: svgIcon,
    className: 'custom-pin-container',
    iconSize: [38, 38],
    iconAnchor: [19, 38],
    popupAnchor: [0, -38],
  });
};

// Mapa principal da aplicação (Dashboard/edição de morada): mostra um pino
// por utente, coloridos pela prioridade, com legenda e popups. Em
// `modoEdicao`, mostra ainda um pino arrastável para marcar/corrigir
// coordenadas de um local.
const MapaLeaflet: React.FC<Props> = ({
  utentes,
  proximidade,
  aEscolherReferencia = false,
  onEscolherReferencia,
  modoEdicao = false,
  pontoEdicao = null,
  pontoEdicaoValido = true,
  pontoEdicaoConfirmado = true,
  mostrarLegenda = true,
  onSelecionarPonto,
  onIniciarEdicaoUtente,
  onSelecionarUtente,
  onToggleFiltros,
}) => {
  const niveis = useNiveisPrioridade();
  const legendaRef = useRef<HTMLDivElement>(null);
  const [popupAberto, setPopupAberto] = useState(false);

  // Espaço a deixar livre em cima/à esquerda ao enquadrar, para nenhum marcador
  // ficar debaixo da legenda: ao lado dela se o mapa for largo, abaixo se não.
  const obterMargem = useCallback((): [number, number] => {
    const legenda = legendaRef.current;
    if (!legenda || legenda.offsetWidth === 0) return [40, 40];
    const larguraMapa = legenda.parentElement?.clientWidth ?? 0;
    return larguraMapa >= 600
      ? [legenda.offsetLeft + legenda.offsetWidth + 30, 40]
      : [40, legenda.offsetTop + legenda.offsetHeight + 40];
  }, []);
  // Centro inicial do mapa: coordenadas aproximadas de Beja (área de
  // cobertura da ULSBA). O MapContainer só usa este valor na primeira
  // renderização — mudanças a este `center` não voltam a mover o mapa
  // (é controlado depois pelo ZoomControl/pan do utilizador ou pelo
  // componente CentrarEmPonto).
  const center: [number, number] = [BASE_BEJA.lat, BASE_BEJA.lng];

  // Só os registos com coordenadas podem ser desenhados.
  const pinosVisiveis = useMemo(
    () => utentes.filter((ut): ut is UtenteNoMapa => ut.lat !== null && ut.lng !== null),
    [utentes],
  );
  const referencia = proximidade?.referencia ?? BASE_BEJA;

  // Só desenha o pino de edição se as coordenadas forem números válidos e
  // estiverem dentro dos limites geográficos possíveis (evita desenhar um
  // pino "nulo" em NaN ou fora do mundo).
  const pontoEdicaoDesenhavel =
    pontoEdicao &&
    !Number.isNaN(pontoEdicao.lat) &&
    !Number.isNaN(pontoEdicao.lng) &&
    pontoEdicao.lat >= -90 &&
    pontoEdicao.lat <= 90 &&
    pontoEdicao.lng >= -180 &&
    pontoEdicao.lng <= 180;

  // Pino não confirmado tem sempre prioridade visual "pendente", independente
  // de ser válido ou não — só depois de confirmado é que mostra a cor real
  // de válido/inválido.
  const estadoPinoEdicao: EstadoPinoEdicao = !pontoEdicaoConfirmado
    ? 'pendente'
    : pontoEdicaoValido
      ? 'valido'
      : 'invalido';

  return (
    <div
      className="card shadow-sm border-0 h-100 overflow-hidden position-relative"
      style={{ maxHeight: '100%', minHeight: '420px' }}
    >
      {mostrarLegenda && (
        <div
          ref={legendaRef}
          className={`position-absolute bg-white p-3 rounded shadow-sm border d-none d-sm-block ${popupAberto ? 'invisible' : ''}`}
          style={{ top: '16px', left: '16px', zIndex: 1000, width: '185px', opacity: 0.95 }}
        >
          <h6 className="fw-bold text-dark mb-2 small">Legenda</h6>
          <div className="d-flex flex-column gap-2 small mb-2">
            {niveis.map((nivel) => (
              <div key={nivel.valor} className="d-flex align-items-center gap-2">
                <span
                  className="rounded-circle flex-shrink-0"
                  style={{ width: '12px', height: '12px', backgroundColor: nivel.corDot }}
                ></span>
                <i className={`bi ${nivel.icone} text-muted`} aria-hidden="true"></i>
                <span className="text-muted">{nivel.label}</span>
              </div>
            ))}
          </div>
          {onToggleFiltros && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary w-100 d-flex align-items-center justify-content-center gap-2 mt-2"
              onClick={onToggleFiltros}
            >
              <i className="bi bi-funnel"></i> Filtrar Utentes
            </button>
          )}
        </div>
      )}

      {/* Aviso flutuante quando está em modo de marcação */}
      {modoEdicao && (
        <div
          className="position-absolute start-50 translate-middle-x bg-primary text-white px-3 py-2 rounded-pill shadow small fw-medium text-center"
          style={{ top: '16px', zIndex: 1000 }}
        >
          <i className="bi bi-crosshair me-2"></i>
          Clique no mapa ou arraste o pino para definir as coordenadas
        </div>
      )}

      {aEscolherReferencia && (
        <div
          className="position-absolute start-50 translate-middle-x bg-primary text-white px-3 py-2 rounded-pill shadow small fw-medium text-center"
          style={{ top: '16px', zIndex: 1000 }}
          role="status"
        >
          <i className="bi bi-geo me-2" aria-hidden="true"></i>
          Clique no mapa para escolher o ponto de referência
        </div>
      )}

      <MapContainer
        center={center}
        zoom={12}
        style={{
          height: '100%',
          width: '100%',
          cursor: modoEdicao || aEscolherReferencia ? 'crosshair' : 'grab',
        }}
        zoomControl={false}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <ZoomControl position="bottomright" />
        <AjustarTamanhoMapa />
        <CapturarCliqueMapa ativo={modoEdicao} onClique={onSelecionarPonto} />
        <CapturarCliqueMapa
          ativo={aEscolherReferencia}
          onClique={(lat, lng) => onEscolherReferencia?.({ lat, lng, nome: `Ponto no mapa (${lat.toFixed(3)}, ${lng.toFixed(3)})` })}
        />
        <EnquadrarUtentes utentes={pinosVisiveis} ativo={!modoEdicao} obterMargem={obterMargem} />
        <ObservarPopup onMudar={setPopupAberto} />
        <CentrarEmPonto ponto={pontoEdicaoDesenhavel ? pontoEdicao : null} />

        {proximidade && proximidade.raioKm !== null && (
          <>
            <Circle center={[referencia.lat, referencia.lng]} radius={proximidade.raioKm * 1000} interactive={false} pathOptions={{ color: '#0d6efd', weight: 1, fillOpacity: 0.05 }} />
            <CircleMarker center={[referencia.lat, referencia.lng]} radius={6} interactive={false} pathOptions={{ color: '#fff', weight: 2, fillColor: '#0d6efd', fillOpacity: 1 }} />
          </>
        )}
        <MarcadoresUtentes
          utentes={pinosVisiveis}
          niveis={niveis}
          obterMargem={obterMargem}
          onSelecionarUtente={onSelecionarUtente}
          onIniciarEdicaoUtente={onIniciarEdicaoUtente}
          onUsarComoReferencia={onEscolherReferencia && ((ut) => onEscolherReferencia({ lat: ut.lat, lng: ut.lng, nome: ut.nome }))}
        />
        {/* Marcador temporário de pré-visualização (arrastável) durante a edição */}
        {modoEdicao && pontoEdicaoDesenhavel && (
          <Marker
            position={[pontoEdicao.lat, pontoEdicao.lng]}
            icon={criarIconeEdicao(estadoPinoEdicao)}
            draggable
            eventHandlers={{
              // Ao soltar o pino arrastado, reporta a nova posição ao
              // componente pai do mesmo modo que um clique no mapa
              // (CapturarCliqueMapa) — mantém as duas formas de marcar o
              // ponto (clicar ou arrastar) sincronizadas com o mesmo callback.
              dragend: (e) => {
                const marker = e.target as L.Marker;
                const pos = marker.getLatLng();
                onSelecionarPonto?.(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
              },
            }}
          >
            <Popup>
              <div className="small">
                <strong>
                  {estadoPinoEdicao === 'pendente' ? 'Posição por confirmar' : 'Nova posição selecionada'}
                </strong>
                <br />
                Lat: {pontoEdicao.lat.toFixed(6)}
                <br />
                Lng: {pontoEdicao.lng.toFixed(6)}
              </div>
            </Popup>
          </Marker>
        )}
      </MapContainer>
    </div>
  );
};

export default MapaLeaflet;
