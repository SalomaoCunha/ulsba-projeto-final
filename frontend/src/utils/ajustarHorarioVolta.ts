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
): HorarioEditavel[] | null {
  if (indice < 0 || indice >= horarios.length) return null;
  const novoMinuto = minutos(novoValor);
  const inicioAtual = minutos(horarios[indice].inicio);
  const fimAtual = minutos(horarios[indice].fim);
  const partida = minutos(horaPartida);
  if (novoMinuto === null || inicioAtual === null || fimAtual === null || partida === null) return null;

  const ajustados = horarios.map((horario) => ({ ...horario }));
  let delta: number;

  if (campo === 'inicio') {
    const anterior = ajustados[indice - 1];
    const deslocacao = anterior
      ? anterior.paragemOrdem === ajustados[indice].paragemOrdem
        ? 0
        : temposViagemMin[ajustados[indice].paragemOrdem - 1]
      : temposViagemMin[0];
    const fimAnterior = anterior ? minutos(anterior.fim) : partida;
    if (deslocacao === undefined || fimAnterior === null || novoMinuto < fimAnterior + deslocacao) return null;

    delta = novoMinuto - inicioAtual;
    const novoFim = formatarHora(fimAtual + delta);
    if (novoFim === null) return null;
    ajustados[indice] = { ...ajustados[indice], inicio: novoValor, fim: novoFim };
  } else {
    if (novoMinuto <= inicioAtual) return null;
    delta = novoMinuto - fimAtual;
    ajustados[indice] = { ...ajustados[indice], fim: novoValor };
  }

  for (let seguinte = indice + 1; seguinte < ajustados.length; seguinte++) {
    const inicio = minutos(ajustados[seguinte].inicio);
    const fim = minutos(ajustados[seguinte].fim);
    if (inicio === null || fim === null) return null;
    const novoInicio = formatarHora(inicio + delta);
    const novoFim = formatarHora(fim + delta);
    if (novoInicio === null || novoFim === null) return null;
    ajustados[seguinte] = { ...ajustados[seguinte], inicio: novoInicio, fim: novoFim };
  }

  return ajustados;
}
