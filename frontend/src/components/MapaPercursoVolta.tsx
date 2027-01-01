import React, { useEffect, useReducer } from 'react';
import { CircleMarker, MapContainer, TileLayer, Marker, Popup, Polyline, Tooltip, ZoomControl, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { BASE_BEJA } from '@/config/baseBeja';
import type { ParagemDetalhe } from '../types/volta';
import { getNivelPrioridade } from '@/config/niveis';
import { corDoTexto } from '@/utils/corDoTexto';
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
      map.fitBounds(pontos, { paddingTopLeft: [24, 44], paddingBottomRight: [24, 24] });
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
  altura?: string;
  // Texto por cima do mapa quando não há percurso; null para não mostrar nenhum.
  avisoSemPercurso?: string | null;
}

const TAMANHO = 28;

const ESTILO = `box-sizing:border-box;width:${TAMANHO}px;height:${TAMANHO}px;border:2px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,.45);`;

// `desvio` afasta marcadores que ficariam uns em cima dos outros (px).
const icone = (html: string, desvio: number) =>
  L.divIcon({ html, className: '', iconSize: [TAMANHO, TAMANHO], iconAnchor: [TAMANHO / 2 - desvio, TAMANHO + 5], popupAnchor: [desvio, -TAMANHO - 5] });

const iconeParagem = (numero: number, cor: string, desvio: number) =>
  icone(`<div style="${ESTILO}border-radius:50%;background:${cor};color:${corDoTexto(cor)};font:700 13px/1 system-ui,sans-serif">${numero}</div>`, desvio);

// Quadrado com cruz: a forma distingue o hospital das paragens (círculos).
const iconeBase = (desvio: number) =>
  icone(`<div style="${ESTILO}border-radius:7px;background:#1b4332"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M5 1h4v4h4v4H9v4H5V9H1V5h4z" fill="#fff"/></svg></div>`, desvio);

const iconeSeta = (graus: number) =>
  L.divIcon({
    html: `<svg width="12" height="12" viewBox="0 0 12 12" style="display:block;transform:rotate(${graus}deg)"><path d="M3.5 1.5 8.5 6l-5 4.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    className: '', iconSize: [12, 12], iconAnchor: [6, 6],
  });

// Marcadores a menos de um diâmetro uns dos outros ficam lado a lado; ao
// aproximar o mapa voltam ao sítio exato.
const calcularDesvios = (map: L.Map, pontos: [number, number][]): number[] => {
  const px = pontos.map((p) => map.latLngToLayerPoint(p));
  const grupos: number[][] = [];
  px.forEach((p, i) => {
    const grupo = grupos.find((g) => g.some((k) => px[k].distanceTo(p) < TAMANHO));
    if (grupo) grupo.push(i); else grupos.push([i]);
  });
  const desvios = pontos.map(() => 0);
  grupos.filter((g) => g.length > 1).forEach((g) => {
    const centro = g.reduce((soma, k) => soma + px[k].x, 0) / g.length;
    g.forEach((k, ordem) => { desvios[k] = centro + (ordem - (g.length - 1) / 2) * (TAMANHO + 1) - px[k].x; });
  });
  return desvios;
};

// Setas com o sentido da viagem, a espaços regulares (px) ao longo do percurso
// e longe dos marcadores. Só as da zona visível: com o mapa muito aproximado, um
// percurso inteiro teria milhares.
const calcularSetas = (map: L.Map, percurso: [number, number][], evitar: [number, number][]) => {
  const px = percurso.map((p) => map.latLngToLayerPoint(p));
  const livres = evitar.map((p) => map.latLngToLayerPoint(p));
  const visivel = map.getBounds().pad(0.2);
  const setas: { posicao: L.LatLng; graus: number }[] = [];
  let falta = 38;
  for (let i = 1; i < px.length; i += 1) {
    const [a, b] = [px[i - 1], px[i]];
    const total = a.distanceTo(b);
    let feito = 0;
    while (total - feito >= falta) {
      feito += falta;
      falta = 62;
      const p = L.point(a.x + ((b.x - a.x) * feito) / total, a.y + ((b.y - a.y) * feito) / total);
      if (livres.every((l) => l.distanceTo(p) > 30)) {
        const posicao = map.layerPointToLatLng(p);
        if (visivel.contains(posicao)) setas.push({ posicao, graus: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI });
      }
    }
    falta -= total - feito;
  }
  return setas;
};

type ParagemNoMapa = ParagemDetalhe & { lat: number; lng: number; numero: number };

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

// Conteúdo do mapa. As posições em pixels (setas e afastamento dos marcadores)
// dependem da zona visível, por isso é desenhado de novo quando ela muda.
const CamadaVolta: React.FC<{ paragens: ParagemNoMapa[]; percurso: [number, number][] | null }> = ({ paragens, percurso }) => {
  const map = useMap();
  const [, redesenhar] = useReducer((n: number) => n + 1, 0);
  useMapEvents({ zoomend: redesenhar, moveend: redesenhar });

  const pontos: [number, number][] = [PONTO_BASE, ...paragens.map((p): [number, number] => [p.lat, p.lng])];
  const desvios = calcularDesvios(map, pontos);

  return (
    <>
      {percurso && (
        <>
          <Polyline positions={percurso} pathOptions={{ color: '#fff', weight: 8, opacity: 0.95 }} interactive={false} />
          <Polyline positions={percurso} pathOptions={{ color: '#0b5ed7', weight: 5 }} interactive={false} />
          {calcularSetas(map, percurso, pontos).map((s, i) => (
            <Marker key={i} position={s.posicao} icon={iconeSeta(s.graus)} interactive={false} keyboard={false} />
          ))}
        </>
      )}
      {/* A key volta a desenhar os pontos por cima do percurso quando este chega. */}
      {pontos.map((p, i) => (
        <CircleMarker key={`ponto-${i}-${percurso?.length ?? 0}`} center={p} radius={4} pathOptions={{ color: '#fff', weight: 2, fillColor: '#212529', fillOpacity: 1 }} interactive={false} />
      ))}
      <Marker position={PONTO_BASE} icon={iconeBase(desvios[0])} title={`${BASE_BEJA.nome} (saída e regresso)`} zIndexOffset={500}>
        <Tooltip direction="top" offset={[desvios[0], -TAMANHO - 5]}>{BASE_BEJA.nome}: saída e regresso</Tooltip>
      </Marker>
      {paragens.map((paragem, i) => (
        <Marker key={paragem.ordem} position={[paragem.lat, paragem.lng]} icon={iconeParagem(paragem.numero, corDaParagem(paragem), desvios[i + 1])} zIndexOffset={600}>
          <Popup>
            <strong>{formatarLocal(paragem)}</strong>
            {paragem.visitas.map((v) => (
              <div key={v.visitaId}>{v.utenteNome}</div>
            ))}
          </Popup>
        </Marker>
      ))}
    </>
  );
};

// Mapa de uma volta já criada: um pino numerado por paragem e o percurso por
// estrada guardado na volta. Não chama o ORS: o percurso vem do backend, da
// mesma rota que deu a distância e os tempos. Sem percurso, mostra só os pinos
// e um aviso: ligá-los em linha reta parecia ser o caminho da volta.
const MapaPercursoVolta: React.FC<Props> = ({
  paragens,
  percurso,
  altura = '320px',
  avisoSemPercurso = 'Percurso por estrada ainda por calcular.',
}) => {
  // O número é a posição na volta (o mesmo da lista de visitas), contando
  // também as paragens sem coordenadas, que não se podem desenhar.
  // Uma paragem só com visitas canceladas deixa de fazer parte do percurso (a
  // menos que a volta toda tenha sido cancelada, que mostra o que estava planeado).
  const naRota = (p: ParagemDetalhe) => p.visitas.some((v) => v.visitaEstado !== 'CANCELADA' || v.inicioReal !== null);
  const algumaNaRota = paragens.some(naRota);
  const paragensComCoordenadas = paragens
    .map((p, i) => ({ ...p, numero: i + 1 }))
    .filter((p): p is ParagemNoMapa => p.lat !== null && p.lng !== null && (!algumaNaRota || naRota(p)));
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
    <div className="position-relative" style={{ height: altura }}>
      <MapContainer center={center} zoom={13} style={{ height: '100%', width: '100%' }} zoomControl={false}>
        <TileLayer className="mapa-suave" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <ZoomControl position="bottomright" />
        <AjustarTamanhoMapa />
        <CamadaVolta paragens={paragensComCoordenadas} percurso={temPercurso ? percurso : null} />
        {/* Depois da CamadaVolta, que tem de já estar à escuta quando o zoom muda. */}
        <EnquadrarVolta pontos={temPercurso ? percurso : [PONTO_BASE, ...pontos]} />
      </MapContainer>
      {!temPercurso && avisoSemPercurso && (
        <div className="position-absolute top-0 start-0 m-2 rounded bg-white px-2 py-1 small shadow-sm" role="status" style={{ zIndex: 1000 }}>
          {avisoSemPercurso}
        </div>
      )}
    </div>
  );
};

export default MapaPercursoVolta;
