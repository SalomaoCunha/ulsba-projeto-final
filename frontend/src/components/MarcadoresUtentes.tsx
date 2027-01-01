import React, { useMemo } from 'react';
import { Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { getNivelPrioridade, type NivelPrioridade } from '@/config/niveis';
import type { Utente } from '../types/utente';

export type UtenteNoMapa = Utente & { lat: number; lng: number };

interface Props {
  utentes: UtenteNoMapa[];
  niveis: NivelPrioridade[];
  onSelecionarUtente?: (utente: Utente) => void;
  onIniciarEdicaoUtente?: (utente: Utente) => void;
  onUsarComoReferencia?: (utente: UtenteNoMapa) => void;
}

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
const corDaPrioridade = (prioridade: string, niveis: NivelPrioridade[]) =>
  niveis.find((nivel) => nivel.valor === prioridade)?.corDot ?? getNivelPrioridade(prioridade)?.corDot ?? '#6c757d';

// Com mais do que um utente no mesmo local, o pino leva o total no canto.
const criarIconePersonalizado = (cor: string, total: number) => {

  const svgIcon = `
    <div style="filter: drop-shadow(0px 3px 4px rgba(0,0,0,0.4));">
      <svg width="32" height="32" viewBox="0 0 16 16" fill="${cor}" xmlns="http://www.w3.org/2000/svg">
        <path stroke="white" stroke-width="0.5" d="M8 16s6-5.686 6-10A6 6 0 0 0 2 6c0 4.314 6 10 6 10zm0-7a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>
      </svg>
    </div>
    ${total > 1 ? `<span class="mapa-pino-total">${total}</span>` : ''}
  `;

  return obterIcone(`pino-${cor}-${total}`, () => L.divIcon({
    html: svgIcon,
    className: 'custom-pin-container',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  }));
};

// Um pino por local. Utentes com a mesma morada (ex.: um lar) ficariam uns por
// baixo dos outros, por isso partilham o pino: tem a cor do mais urgente e o
// popup lista-os a todos, cada um com a cor da sua prioridade (que o pino já
// mostrava se estivesse sozinho). Nenhuma outra informação clínica (RNF24).
const MarcadoresUtentes: React.FC<Props> = ({ utentes, niveis, onSelecionarUtente, onIniciarEdicaoUtente, onUsarComoReferencia }) => {
  const locais = useMemo(() => {
    const ordem = (utente: UtenteNoMapa) => niveis.find((nivel) => nivel.valor === utente.prioridade)?.ordem ?? Infinity;
    const porLocal = new Map<string, UtenteNoMapa[]>();
    for (const utente of utentes) {
      const chave = `${utente.lat.toFixed(5)},${utente.lng.toFixed(5)}`;
      porLocal.set(chave, [...(porLocal.get(chave) ?? []), utente]);
    }
    return [...porLocal].map(([chave, itens]) => ({
      chave,
      itens,
      maisUrgente: itens.reduce((a, b) => (ordem(b) < ordem(a) ? b : a)),
    }));
  }, [niveis, utentes]);

  const conteudo = (utente: UtenteNoMapa) => (
    <div key={utente.id} className="small mb-2">
      <span
        className="rounded-circle d-inline-block me-2"
        style={{ width: '10px', height: '10px', backgroundColor: corDaPrioridade(utente.prioridade, niveis) }}
        role="img"
        aria-label={`Prioridade: ${utente.prioridade}`}
        title={utente.prioridade}
      />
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
      {locais.map(({ chave, itens, maisUrgente }) => {
        const nomes = itens.map((utente) => utente.nome).join(', ');
        return (
          // Os pinos com total ficam por cima dos vizinhos, para o número se ver.
          // O Leaflet só aplica o title ao criar o marcador, daí entrar na key.
          <Marker key={`${chave}-${nomes}`} position={[itens[0].lat, itens[0].lng]} title={nomes} zIndexOffset={itens.length > 1 ? 1000 : 0} icon={criarIconePersonalizado(corDaPrioridade(maisUrgente.prioridade, niveis), itens.length)}>
            <Popup maxHeight={260}>{itens.map(conteudo)}</Popup>
          </Marker>
        );
      })}
    </>
  );
};

export default MarcadoresUtentes;
