export interface PontoEcra {
  x: number;
  y: number;
}

// Agrupa itens cujos marcadores ficariam a menos de `raioPx` no ecrã (RNF09).
// Cada item junta-se ao primeiro grupo próximo; a ordem de entrada é mantida.
export function agruparMarcadores<T>(itens: T[], projetar: (item: T) => PontoEcra, raioPx: number): T[][] {
  const grupos: Array<{ centro: PontoEcra; itens: T[] }> = [];
  for (const item of itens) {
    const ponto = projetar(item);
    const grupo = grupos.find(({ centro }) => Math.hypot(centro.x - ponto.x, centro.y - ponto.y) <= raioPx);
    if (grupo) grupo.itens.push(item);
    else grupos.push({ centro: ponto, itens: [item] });
  }
  return grupos.map((grupo) => grupo.itens);
}
