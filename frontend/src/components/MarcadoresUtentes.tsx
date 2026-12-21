import React, { useMemo, useState } from 'react';
import { Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { getNivelPrioridade, type NivelPrioridade } from '@/config/niveis';
import type { Utente } from '../types/utente';
import { agruparMarcadores } from '../utils/agruparMarcadores';

export type UtenteNoMapa = Utente & { lat: number; lng: number };

interface Props {
  utentes: UtenteNoMapa[];
  niveis: NivelPrioridade[];
  // Margem superior esquerda a deixar livre ao aproximar um grupo (legenda).
  obterMargem: () => [number, number];
  onSelecionarUtente?: (utente: Utente) => void;
  onIniciarEdicaoUtente?: (utente: Utente) => void;
  onUsarComoReferencia?: (utente: UtenteNoMapa) => void;
}

// Abaixo deste zoom agrupam-se os marcadores próximos; a partir dele só ficam
// juntos os que têm o mesmo local (ex.: utentes do mesmo lar).
const ZOOM_SEM_GRUPOS = 16;
const RAIO_GRUPO_PX = 40;
const RAIO_MESMO_LOCAL_PX = 2;

// Ícones reutilizados entre renders, para o Leaflet não refazer o elemento de
// todos os marcadores sempre que a página atualiza.
const icones = new Map<string, L.DivIcon>();

function obterIcone(chave: string, criar: () => L.DivIcon): L.DivIcon {
  const existente = icones.get(chave);
  if (existente) return existente;
  const novo = criar();
  icones.set(chave, novo);
  return novo;
}

// Pino padrão de utente: cor conforme a prioridade (cinzento se a prioridade
// não tiver um nível conhecido).
const criarIconePersonalizado = (prioridade: string, niveis: NivelPrioridade[]) => {
  const cor = niveis.find((nivel) => nivel.valor === prioridade)?.corDot ?? getNivelPrioridade(prioridade)?.corDot ?? '#6c757d';

  const svgIcon = `
    <div style="filter: drop-shadow(0px 3px 4px rgba(0,0,0,0.4));">
      <svg width="32" height="32" viewBox="0 0 16 16" fill="${cor}" xmlns="http://www.w3.org/2000/svg">
        <path stroke="white" stroke-width="0.5" d="M8 16s6-5.686 6-10A6 6 0 0 0 2 6c0 4.314 6 10 6 10zm0-7a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>
      </svg>
    </div>
  `;

  return obterIcone(`pino-${cor}`, () => L.divIcon({
    html: svgIcon,
    className: 'custom-pin-container',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  }));
};

const criarIconeGrupo = (total: number) => obterIcone(`grupo-${total}`, () => L.divIcon({
  html: `<span>${total}</span>`,
  className: 'ulsba-grupo-marcadores',
  iconSize: [38, 38],
  iconAnchor: [19, 19],
  popupAnchor: [0, -19],
}));

// Marcadores dos utentes, agrupados quando ficam sobrepostos no ecrã
// (RF15/RNF09). Clicar num grupo aproxima o mapa; se os utentes partilham o
// mesmo local, mostra a lista em vez disso. Os popups só têm o nome e ações,
// sem informação clínica (RNF24).
const MarcadoresUtentes: React.FC<Props> = ({ utentes, niveis, obterMargem, onSelecionarUtente, onIniciarEdicaoUtente, onUsarComoReferencia }) => {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });

  const grupos = useMemo(
    () => agruparMarcadores(
      utentes,
      (utente) => map.project([utente.lat, utente.lng], zoom),
      zoom >= ZOOM_SEM_GRUPOS ? RAIO_MESMO_LOCAL_PX : RAIO_GRUPO_PX,
    ),
    [map, utentes, zoom],
  );

  const conteudo = (utente: UtenteNoMapa) => (
    <div key={utente.id} className="small mb-2">
      <strong>{utente.nome}</strong>
      {onSelecionarUtente && (
        <button type="button" className="btn btn-sm btn-primary w-100 mt-2" onClick={() => onSelecionarUtente(utente)}>Abrir ficha do utente</button>
      )}
      {onUsarComoReferencia && (
        <button type="button" className="btn btn-sm btn-outline-secondary w-100 mt-1" onClick={() => onUsarComoReferencia(utente)}>Medir proximidade daqui</button>
      )}
      {onIniciarEdicaoUtente && (
        <button type="button" className="btn btn-sm btn-outline-secondary w-100 mt-1" onClick={() => onIniciarEdicaoUtente(utente)}>Corrigir coordenadas</button>
      )}
    </div>
  );

  return (
    <>
      {grupos.map((grupo) => {
        const [primeiro] = grupo;
        if (grupo.length === 1) {
          return (
            <Marker key={primeiro.id} position={[primeiro.lat, primeiro.lng]} title={primeiro.nome} icon={criarIconePersonalizado(primeiro.prioridade, niveis)}>
              <Popup>{conteudo(primeiro)}</Popup>
            </Marker>
          );
        }

        const limites = L.latLngBounds(grupo.map((utente) => [utente.lat, utente.lng]));
        const mesmoLocal = zoom >= ZOOM_SEM_GRUPOS
          || grupo.every((utente) => Math.abs(utente.lat - primeiro.lat) < 1e-5 && Math.abs(utente.lng - primeiro.lng) < 1e-5);
        return (
          <Marker
            // O prefixo muda a key quando o grupo passa a ter popup, para o Leaflet refazer os eventos.
            key={`${mesmoLocal ? 'local' : 'zona'}-${grupo.map((utente) => utente.id).join('-')}`}
            position={limites.getCenter()}
            title={`${grupo.length} utentes ${mesmoLocal ? 'neste local' : 'nesta zona'}`}
            icon={criarIconeGrupo(grupo.length)}
            eventHandlers={mesmoLocal ? {} : { click: () => map.fitBounds(limites, { paddingTopLeft: obterMargem(), paddingBottomRight: [40, 40], maxZoom: 18 }) }}
          >
            {mesmoLocal && <Popup maxHeight={260}>{grupo.map(conteudo)}</Popup>}
          </Marker>
        );
      })}
    </>
  );
};

export default MarcadoresUtentes;
