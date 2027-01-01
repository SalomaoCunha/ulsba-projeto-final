export interface HorarioEditavel {
  utenteId: number;
  paragemOrdem: number;
  inicio: string;
  fim: string;
  // Hora de início que esta visita teria se não tivesse sido empurrada pelas
  // anteriores (a sugerida ou a escrita). Ausente quando é igual a `inicio`.
  inicioPretendido?: string;
}

function minutos(hora: string): number | null {
  const correspondencia = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hora);
  if (!correspondencia) return null;
  return Number(correspondencia[1]) * 60 + Number(correspondencia[2]);
}

function formatarHora(valor: number): string | null {
  if (!Number.isInteger(valor) || valor < 0 || valor > 1439) return null;
  return `${String(Math.floor(valor / 60)).padStart(2, '0')}:${String(valor % 60).padStart(2, '0')}`;
}

export function calcularRegressoPrevisto(
  horarios: HorarioEditavel[],
  temposViagemMin: number[],
): string | null {
  const ultimaVisita = horarios[horarios.length - 1];
  if (!ultimaVisita) return null;
  const fim = minutos(ultimaVisita.fim);
  const deslocacao = temposViagemMin[ultimaVisita.paragemOrdem];
  if (fim === null || deslocacao === undefined) return null;

  const total = fim + deslocacao;
  const hora = `${String(Math.floor((total % 1440) / 60)).padStart(2, '0')}:${String((total % 60)).padStart(2, '0')}`;
  const dias = Math.floor(total / 1440);
  return dias > 0 ? `${hora} (+${dias} dia${dias === 1 ? '' : 's'})` : hora;
}

export function ajustarHorarioVolta(
  horarios: HorarioEditavel[],
  indice: number,
  campo: 'inicio' | 'fim',
  novoValor: string,
  horaPartida: string,
  temposViagemMin: number[],
  // Limites de duração de uma visita (vêm do backend, que os volta a validar).
  limitesDuracao?: { min: number; max: number },
): HorarioEditavel[] | null {
  if (indice < 0 || indice >= horarios.length) return null;
  const novoMinuto = minutos(novoValor);
  const inicioAtual = minutos(horarios[indice].inicio);
  const fimAtual = minutos(horarios[indice].fim);
  const partida = minutos(horaPartida);
  if (novoMinuto === null || inicioAtual === null || fimAtual === null || partida === null) return null;

  const ajustados = horarios.map((horario) => ({ ...horario }));

  // Deslocação até à visita `i`: 0 na mesma paragem, senão o troço que
  // chega à sua paragem (temposViagemMin[0] é Base -> 1ª paragem).
  const deslocacaoAte = (i: number): number | undefined => {
    const anterior = ajustados[i - 1];
    if (anterior && anterior.paragemOrdem === ajustados[i].paragemOrdem) return 0;
    return temposViagemMin[ajustados[i].paragemOrdem - 1];
  };

  if (campo === 'inicio') {
    const anterior = ajustados[indice - 1];
    const deslocacao = deslocacaoAte(indice);
    const fimAnterior = anterior ? minutos(anterior.fim) : partida;
    if (deslocacao === undefined || fimAnterior === null || novoMinuto < fimAnterior + deslocacao) return null;

    // Mudar o início mantém a duração da visita.
    const novoFim = formatarHora(fimAtual + (novoMinuto - inicioAtual));
    if (novoFim === null) return null;
    ajustados[indice] = { ...ajustados[indice], inicio: novoValor, fim: novoFim, inicioPretendido: undefined };
  } else {
    if (novoMinuto <= inicioAtual) return null;
    const duracao = novoMinuto - inicioAtual;
    if (limitesDuracao && (duracao < limitesDuracao.min || duracao > limitesDuracao.max)) return null;
    // Escrever o fim também fixa o início que está à vista.
    ajustados[indice] = { ...ajustados[indice], fim: novoValor, inicioPretendido: undefined };
  }

  // Cada visita seguinte fica na hora pretendida, ou mais tarde se a anterior
  // e a viagem não derem tempo. Assim, as empurradas voltam atrás quando a
  // alteração se desfaz, e as marcadas de propósito com folga não se mexem.
  for (let seguinte = indice + 1; seguinte < ajustados.length; seguinte++) {
    const atual = ajustados[seguinte];
    const pretendido = atual.inicioPretendido ?? atual.inicio;
    const inicio = minutos(atual.inicio);
    const fim = minutos(atual.fim);
    const inicioPretendido = minutos(pretendido);
    const fimAnterior = minutos(ajustados[seguinte - 1].fim);
    const deslocacao = deslocacaoAte(seguinte);
    if (inicio === null || fim === null || inicioPretendido === null || fimAnterior === null || deslocacao === undefined) return null;

    const novoMinutoInicio = Math.max(inicioPretendido, fimAnterior + deslocacao);
    const novoInicio = formatarHora(novoMinutoInicio);
    const novoFim = formatarHora(novoMinutoInicio + (fim - inicio));
    if (novoInicio === null || novoFim === null) return null;
    ajustados[seguinte] = {
      ...atual,
      inicio: novoInicio,
      fim: novoFim,
      inicioPretendido: novoInicio === pretendido ? undefined : pretendido,
    };
  }

  return ajustados;
}
