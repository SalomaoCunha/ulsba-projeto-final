interface LocalVisita {
  localNome: string | null;
  localMorada: string | null;
  localLocalidade?: string | null;
}

// Texto do local de uma visita: nome (ex.: um lar) ou morada, sempre com a
// localidade, porque a rua sozinha não diz para onde a equipa vai. Não a
// repete se já fizer parte do texto (ex.: "Lar de Serpa").
export function formatarLocal({ localNome, localMorada, localLocalidade }: LocalVisita): string {
  const local = localNome || localMorada;
  if (!local) return localLocalidade || 'Sem morada';
  if (!localLocalidade || local.toLowerCase().includes(localLocalidade.toLowerCase())) return local;
  return `${local}, ${localLocalidade}`;
}
