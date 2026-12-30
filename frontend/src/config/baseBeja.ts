// Base operacional, o Hospital José Joaquim Fernandes (Beja): partida e regresso de todas as voltas e ponto de
// referência por omissão do filtro de proximidade. Tem de coincidir com o local
// do tipo BASE na BD (migração 0014), de onde o backend calcula as rotas.
export const BASE_BEJA: { lat: number; lng: number; nome: string } = {
  lat: 38.0137984,
  lng: -7.8696578,
  nome: 'Hospital de Beja',
};
