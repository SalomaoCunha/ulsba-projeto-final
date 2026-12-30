import React, { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, Marker, Popup, Polyline, Tooltip, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import { BASE_BEJA } from '@/config/baseBeja';
import type { ParagemDetalhe } from '../types/volta';
import { getNivelPrioridade } from '@/config/niveis';
import { formatarLocal } from '@/utils/formatarLocal';

// Força o Leaflet a recalcular o tamanho do mapa sempre que o seu contentor
// muda de dimensão (ex.: painel lateral a abrir/fechar). Sem isto o mapa
// pode ficar com tiles cortados, porque o Leaflet mede o contentor só uma
// vez, antes do layout da página estabilizar.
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

// Enquadra a volta inteira (percurso com a ida e o regresso a Beja, ou as
// paragens se não houver percurso). Só reajusta quando a volta muda, não a
// cada render nem a cada redimensionamento: o utilizador pode fazer zoom à
// vontade sem que o mapa volte a saltar.
const EnquadrarVolta: React.FC<{ pontos: [number, number][] }> = ({ pontos }) => {
  const map = useMap();
  const chave = pontos.length === 0
    ? ''
    : `${pontos.length}:${pontos[0].join(',')}:${pontos[pontos.length - 1].join(',')}`;

  useEffect(() => {
    if (pontos.length >= 2) {
      map.fitBounds(pontos, { padding: [24, 24] });
    } else if (pontos.length === 1) {
      map.setView(pontos[0], 13);
    }
    // `chave` resume `pontos`: um array novo com os mesmos pontos (ex.: após
    // recarregar a volta) não volta a enquadrar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, chave]);

  return null;
};

const PONTO_BASE: [number, number] = [BASE_BEJA.lat, BASE_BEJA.lng];

interface Props {
  // Paragens da volta, já ordenadas pelo backend (campo `ordem`); cada
  // paragem pode agrupar várias visitas no mesmo local.
  paragens: ParagemDetalhe[];
  // Percurso por estrada gravado no planeamento (Base -> paragens -> Base),
  // em [lat, lng]; null quando não foi possível calcular a rota.
  percurso: [number, number][] | null;
}

// Cria um pino numerado (número da ordem da paragem na rota) na cor da
// urgência mais prioritária das visitas dessa paragem.
const criarIconeNumerado = (numero: number, cor: string) => {
  const svgIcon = `
    <div style="filter: drop-shadow(0px 3px 4px rgba(0,0,0,0.4)); position: relative;">
      <svg width="32" height="32" viewBox="0 0 16 16" fill="${cor}" xmlns="http://www.w3.org/2000/svg">
        <path stroke="white" stroke-width="0.5" d="M8 16s6-5.686 6-10A6 6 0 0 0 2 6c0 4.314 6 10 6 10zm0-7a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>
      </svg>
      <span style="position: absolute; top: 2px; left: 0; width: 32px; text-align: center; color: white; font-size: 11px; font-weight: bold;">${numero}</span>
    </div>
  `;

  return L.divIcon({
    html: svgIcon,
    className: 'custom-pin-container',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  });
};

// Quando uma paragem junta várias visitas (mesmo local), usa a cor da
// urgência mais prioritária entre elas para o pino — nunca a menos urgente.
const corDaParagem = (paragem: ParagemDetalhe) => {
  const comCor = paragem.visitas.filter((v) => v.urgenciaCor !== null);
  if (comCor.length === 0) return '#0d6efd';

  const maisUrgente = comCor.reduce((atual, candidata) => {
    const ordemAtual = getNivelPrioridade(atual.urgenciaDesignacao ?? '')?.ordem ?? Infinity;
    const ordemCandidata = getNivelPrioridade(candidata.urgenciaDesignacao ?? '')?.ordem ?? Infinity;
    return ordemCandidata < ordemAtual ? candidata : atual;
  });

  return maisUrgente.urgenciaCor ?? '#0d6efd';
};

// Mapa de uma volta já criada: um pino numerado por paragem e o percurso por
// estrada guardado na volta. Não chama o ORS: o percurso vem do backend, da
// mesma rota que deu a distância e os tempos. Sem percurso, mostra só os pinos
// e um aviso: ligá-los em linha reta parecia ser o caminho da volta.
const MapaPercursoVolta: React.FC<Props> = ({ paragens, percurso }) => {
  // O type guard garante ao TypeScript que, a partir daqui, lat/lng não são
  // null — necessário porque nem todas as paragens têm coordenadas válidas.
  const paragensComCoordenadas = paragens.filter(
    (p): p is ParagemDetalhe & { lat: number; lng: number } => p.lat !== null && p.lng !== null,
  );
  const pontos: [number, number][] = paragensComCoordenadas.map((p) => [p.lat, p.lng]);
  const temPercurso = percurso !== null && percurso !== undefined && percurso.length > 1;

  if (paragensComCoordenadas.length === 0) {
    return (
      <div className="card shadow-sm border-0 p-3 text-muted small">
        Sem coordenadas para mostrar o percurso.
      </div>
    );
  }

  const center: [number, number] = [paragensComCoordenadas[0].lat, paragensComCoordenadas[0].lng];

  return (
    <div className="position-relative" style={{ height: '320px' }}>
      <MapContainer center={center} zoom={13} style={{ height: '100%', width: '100%' }} zoomControl={false}>
        <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <ZoomControl position="bottomright" />
        <AjustarTamanhoMapa />
        <EnquadrarVolta pontos={temPercurso ? percurso : [PONTO_BASE, ...pontos]} />

        {paragensComCoordenadas.map((paragem) => (
          <Marker
            key={paragem.ordem}
            position={[paragem.lat, paragem.lng]}
            icon={criarIconeNumerado(paragem.ordem, corDaParagem(paragem))}
          >
            <Popup>
              <strong>{formatarLocal(paragem)}</strong>
              {paragem.visitas.map((v) => (
                <div key={v.visitaId}>{v.utenteNome}</div>
              ))}
            </Popup>
          </Marker>
        ))}

        {temPercurso && <Polyline positions={percurso} color="#0d6efd" />}

        {/* A volta parte da Base e regressa a ela: aparece sempre no mapa. */}
        <CircleMarker
          center={PONTO_BASE}
          radius={8}
          pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#1b4332', fillOpacity: 1 }}
        >
          <Tooltip permanent direction="top" offset={[0, -8]} className="text-center">
            <strong>{BASE_BEJA.nome}</strong>
            <br />
            saída e regresso
          </Tooltip>
        </CircleMarker>
      </MapContainer>
      {!temPercurso && (
        <div className="position-absolute top-0 start-0 m-2 rounded bg-white px-2 py-1 small shadow-sm" role="status" style={{ zIndex: 1000 }}>
          Percurso por estrada ainda por calcular.
        </div>
      )}
    </div>
  );
};

export default MapaPercursoVolta;
