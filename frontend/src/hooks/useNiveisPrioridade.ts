import { useEffect, useState } from 'react';
import { NIVEIS_PRIORIDADE, type NivelPrioridade } from '@/config/niveis';
import { getNiveisUrgencia } from '../services/nivelService';
import { corDoTexto } from '../utils/corDoTexto';

// Níveis de prioridade configurados na BD (RF11). Os da configuração local só
// servem até a resposta chegar, ou se o pedido falhar.
export function useNiveisPrioridade(): NivelPrioridade[] {
  const [niveis, setNiveis] = useState<NivelPrioridade[]>(NIVEIS_PRIORIDADE);

  useEffect(() => {
    let ativo = true;
    getNiveisUrgencia()
      .then((itens) => {
        if (!ativo) return;
        setNiveis(itens.map((item) => ({
          valor: item.designacao as NivelPrioridade['valor'],
          ordem: item.ordem,
          label: item.designacao,
          icone: item.designacao.toLowerCase().startsWith('urgente') ? 'bi-exclamation-triangle-fill' : 'bi-clock-fill',
          // A cor viva da BD, a mesma dos pinos do mapa; o texto fica branco ou
          // escuro conforme o que se lê melhor por cima (RNF08).
          corBg: item.cor_hex,
          corTexto: corDoTexto(item.cor_hex),
          corDot: item.cor_hex,
        })));
      })
      .catch(() => undefined);
    return () => { ativo = false; };
  }, []);

  return niveis;
}
