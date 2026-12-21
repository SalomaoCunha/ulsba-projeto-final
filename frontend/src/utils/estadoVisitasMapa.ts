import type { VisitaAgenda } from '../types/volta';

export type EstadoVisitasMapa = 'ATRASADAS' | 'HOJE' | 'PROXIMOS' | 'FUTUROS' | 'SEM_VISITA';

export function classificarVisitasMapa(visitas: VisitaAgenda[], hoje = new Date()): Record<string, EstadoVisitasMapa> {
  const dataHoje = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  const limite = new Date(hoje);
  limite.setDate(limite.getDate() + 7);
  const dataLimite = `${limite.getFullYear()}-${String(limite.getMonth() + 1).padStart(2, '0')}-${String(limite.getDate()).padStart(2, '0')}`;
  const agora = hoje.getTime();
  const porUtente = new Map<string, VisitaAgenda[]>();
  visitas.forEach((visita) => {
    const id = String(visita.utenteId);
    porUtente.set(id, [...(porUtente.get(id) ?? []), visita]);
  });
  const resultado: Record<string, EstadoVisitasMapa> = {};
  porUtente.forEach((items, id) => {
    const abertas = items.filter((v) => v.visitaEstado !== 'CONCLUIDA' && v.visitaEstado !== 'CANCELADA' && v.voltaEstado !== 'CANCELADA');
    if (abertas.some((v) => v.dataVolta < dataHoje || (v.dataVolta === dataHoje && v.fimPrevisto !== null && new Date(v.fimPrevisto).getTime() < agora))) resultado[id] = 'ATRASADAS';
    else if (abertas.some((v) => v.dataVolta === dataHoje)) resultado[id] = 'HOJE';
    else if (abertas.some((v) => v.dataVolta > dataHoje && v.dataVolta <= dataLimite)) resultado[id] = 'PROXIMOS';
    else if (abertas.some((v) => v.dataVolta > dataLimite)) resultado[id] = 'FUTUROS';
    else resultado[id] = 'SEM_VISITA';
  });
  return resultado;
}
