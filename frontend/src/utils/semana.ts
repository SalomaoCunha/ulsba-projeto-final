import { endOfWeek, startOfWeek } from 'date-fns';

// Em Portugal a semana começa à segunda-feira. O locale `pt` do date-fns
// começa-a ao domingo, por isso o dia vai sempre explícito.
export const inicioDaSemana = (dia: Date | number | string) => startOfWeek(dia, { weekStartsOn: 1 });
export const fimDaSemana = (dia: Date | number | string) => endOfWeek(dia, { weekStartsOn: 1 });
