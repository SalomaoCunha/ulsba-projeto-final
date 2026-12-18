export interface HorarioEditavel {
  utenteId: number;
  paragemOrdem: number;
  inicio: string;
  fim: string;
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
    ajustados[indice] = { ...ajustados[indice], inicio: novoValor, fim: novoFim };
  } else {
    if (novoMinuto <= inicioAtual) return null;
    const duracao = novoMinuto - inicioAtual;
    if (limitesDuracao && (duracao < limitesDuracao.min || duracao > limitesDuracao.max)) return null;
    ajustados[indice] = { ...ajustados[indice], fim: novoValor };
  }

  // Só se empurram as visitas seguintes que deixariam de caber (início antes
  // do fim da anterior + deslocação); as que já têm folga ficam onde estão,
  // porque podem ter sido marcadas de propósito para aquela hora.
  for (let seguinte = indice + 1; seguinte < ajustados.length; seguinte++) {
    const inicio = minutos(ajustados[seguinte].inicio);
    const fim = minutos(ajustados[seguinte].fim);
    const fimAnterior = minutos(ajustados[seguinte - 1].fim);
    const deslocacao = deslocacaoAte(seguinte);
    if (inicio === null || fim === null || fimAnterior === null || deslocacao === undefined) return null;

    const inicioMinimo = fimAnterior + deslocacao;
    if (inicio >= inicioMinimo) break;

    const atraso = inicioMinimo - inicio;
    const novoInicio = formatarHora(inicio + atraso);
    const novoFim = formatarHora(fim + atraso);
    if (novoInicio === null || novoFim === null) return null;
    ajustados[seguinte] = { ...ajustados[seguinte], inicio: novoInicio, fim: novoFim };
  }

  return ajustados;
}
