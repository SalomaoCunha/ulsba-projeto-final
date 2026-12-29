import { useEffect, useState } from 'react';
import { getUtilizadorAtual } from '../services/authService';
import { getVisitasAgenda } from '../services/voltaService';
import { classificarVisitasMapa, type EstadoVisitasMapa } from '../utils/estadoVisitasMapa';

export interface SituacaoVisitas {
  estado: 'a-carregar' | 'disponivel' | 'indisponivel';
  porUtente: Record<string, EstadoVisitasMapa>;
  // Sem vista geral a API só devolve as visitas das equipas do utilizador: não
  // se pode concluir que os outros utentes estão "sem visita agendada".
  parcial: boolean;
}

const DIAS_JANELA = 365;

function dataIso(base: Date, dias: number): string {
  const data = new Date(base);
  data.setDate(data.getDate() + dias);
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}

// Situação das visitas de cada utente, para o filtro "Estado das visitas". Se o
// pedido falhar fica "indisponivel", em vez de dar todos como sem visita.
export function useSituacaoVisitas(): SituacaoVisitas {
  const [situacao, setSituacao] = useState<SituacaoVisitas>({ estado: 'a-carregar', porUtente: {}, parcial: false });

  useEffect(() => {
    let ativo = true;
    const hoje = new Date();
    Promise.all([
      getVisitasAgenda({ dataInicio: dataIso(hoje, -DIAS_JANELA), dataFim: dataIso(hoje, DIAS_JANELA) }),
      getUtilizadorAtual(),
    ])
      .then(([visitas, utilizador]) => {
        if (!ativo) return;
        setSituacao({ estado: 'disponivel', porUtente: classificarVisitasMapa(visitas, hoje), parcial: !utilizador.vista_geral });
      })
      .catch(() => {
        if (ativo) setSituacao({ estado: 'indisponivel', porUtente: {}, parcial: false });
      });
    return () => { ativo = false; };
  }, []);

  return situacao;
}
