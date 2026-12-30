// Luminância relativa (WCAG 2.x) de uma cor "#rrggbb", ou null se não for hex.
function luminancia(cor: string): number | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(cor)?.[1];
  if (!hex) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const canal = parseInt(hex.slice(i, i + 2), 16) / 255;
    return canal <= 0.04045 ? canal / 12.92 : ((canal + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const ESCURO = '#212529';
const BRANCO = '#ffffff';

// Texto branco ou escuro sobre `fundo`. As cores dos níveis de prioridade vêm da
// BD, por isso o texto não pode ser fixo no CSS: branco sobre amarelo não se lê.
export function corDoTexto(fundo: string): string {
  const l = luminancia(fundo);
  return l !== null && 1.05 / (l + 0.05) < 4 ? ESCURO : BRANCO;
}

// Tom claro de uma cor, para etiquetas com texto escuro por cima.
export const tomClaro = (cor: string) => `color-mix(in srgb, ${cor} 30%, white)`;
