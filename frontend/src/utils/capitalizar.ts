// "quinta-feira, 24 de dezembro" -> "Quinta-feira, 24 de dezembro". A classe
// text-capitalize do Bootstrap punha maiúscula em todas as palavras.
export const capitalizar = (texto: string) => texto.charAt(0).toLocaleUpperCase('pt-PT') + texto.slice(1);
