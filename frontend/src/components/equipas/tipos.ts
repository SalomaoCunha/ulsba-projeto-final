// Campos do formulário de um profissional (novo ou em edição). funcaoId é
// string porque vem diretamente do <select>; converte-se ao guardar.
export interface DadosFormularioProfissional {
  nome: string;
  funcaoId: string;
  contactoTelefonico: string;
}

export const FORMULARIO_PROFISSIONAL_VAZIO: DadosFormularioProfissional = {
  nome: '',
  funcaoId: '',
  contactoTelefonico: '',
};
