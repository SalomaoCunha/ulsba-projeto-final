// Mensagem de um erro apanhado num catch, com um texto de recurso.
export const mensagemErro = (erro: unknown, recurso: string) => (erro instanceof Error ? erro.message : recurso);
