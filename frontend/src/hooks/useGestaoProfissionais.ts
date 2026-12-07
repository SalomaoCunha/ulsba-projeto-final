import { useState } from 'react';
import {
  createFuncaoProfissional,
  createProfissional,
  deleteProfissional,
  reativarProfissional,
  updateProfissional,
} from '../services/equipaService';
import type { FuncaoProfissional, ProfissionalEquipa } from '../types/equipa';
import {
  FORMULARIO_PROFISSIONAL_VAZIO,
  type DadosFormularioProfissional,
} from '../components/equipas/tipos';

interface Opcoes {
  // Avisam a página para refletir a alteração nas equipas e no formulário
  // de equipa em curso (membros selecionados).
  aoCriar: (criado: ProfissionalEquipa) => void;
  aoAtualizar: (atualizado: ProfissionalEquipa) => void;
  aoEliminar: (profissional: ProfissionalEquipa) => void;
}

const ordenarPorNome = (a: ProfissionalEquipa, b: ProfissionalEquipa) => a.nome.localeCompare(b.nome, 'pt');

// Estado e ações sobre profissionais e funções clínicas da página Equipas:
// criar (inline no modal de equipa ou no modal próprio), editar, eliminar
// (desativação lógica), reativar e criar funções clínicas novas.
export function useGestaoProfissionais({ aoCriar, aoAtualizar, aoEliminar }: Opcoes) {
  const [profissionais, setProfissionais] = useState<ProfissionalEquipa[]>([]);
  const [funcoes, setFuncoes] = useState<FuncaoProfissional[]>([]);

  // Formulário inline de "Novo profissional", dentro do modal de equipa, ou
  // no modal próprio aberto pelo cabeçalho da página.
  const [modoCriarProfissional, setModoCriarProfissional] = useState(false);
  const [novoProfissionalStandalone, setNovoProfissionalStandalone] = useState(false);
  const [dadosNovoProfissional, setDadosNovoProfissional] = useState<DadosFormularioProfissional>(FORMULARIO_PROFISSIONAL_VAZIO);
  const [aGuardarProfissional, setAGuardarProfissional] = useState(false);
  const [erroNovoProfissional, setErroNovoProfissional] = useState<string | null>(null);

  // Edição inline de um profissional já existente (nome/função/contacto),
  // mostrada no lugar da sua linha na lista de membros.
  const [profissionalEditandoId, setProfissionalEditandoId] = useState<number | null>(null);
  const [dadosEditarProfissional, setDadosEditarProfissional] = useState<DadosFormularioProfissional>(FORMULARIO_PROFISSIONAL_VAZIO);
  const [aGuardarEdicaoProfissional, setAGuardarEdicaoProfissional] = useState(false);
  const [erroEdicaoProfissional, setErroEdicaoProfissional] = useState<string | null>(null);

  // Criação inline de uma nova função clínica, a partir do seletor de função
  // do formulário "Novo profissional" ou do de edição — a equipa não se
  // limita a médicos/enfermeiros (psicólogos, fisioterapeutas, etc.).
  const [modoNovaFuncao, setModoNovaFuncao] = useState<'criar' | 'editar' | null>(null);
  const [novaFuncaoDesignacao, setNovaFuncaoDesignacao] = useState('');
  const [aGuardarFuncao, setAGuardarFuncao] = useState(false);
  const [erroNovaFuncao, setErroNovaFuncao] = useState<string | null>(null);

  // Eliminação (desativação lógica) de um profissional — fica fora de
  // qualquer equipa e inativo no sistema, mas o histórico de visitas/voltas
  // já realizadas por ele mantém-se intacto.
  const [profissionalParaEliminar, setProfissionalParaEliminar] = useState<ProfissionalEquipa | null>(null);
  const [aEliminarProfissionalId, setAEliminarProfissionalId] = useState<number | null>(null);
  const [erroEliminarProfissional, setErroEliminarProfissional] = useState<string | null>(null);
  const [erroAcaoProfissional, setErroAcaoProfissional] = useState<string | null>(null);
  const [aReativarProfissionalId, setAReativarProfissionalId] = useState<number | null>(null);

  // Repõe a criação inline de função clínica ao estado inicial e esconde-a.
  const fecharNovaFuncao = () => {
    setModoNovaFuncao(null);
    setNovaFuncaoDesignacao('');
    setErroNovaFuncao(null);
  };

  // Repõe o formulário de "novo profissional" ao estado inicial e esconde-o.
  const fecharFormularioNovoProfissional = () => {
    setModoCriarProfissional(false);
    setDadosNovoProfissional(FORMULARIO_PROFISSIONAL_VAZIO);
    setErroNovoProfissional(null);
    fecharNovaFuncao();
  };

  // Repõe o estado de edição de profissional, sem alterar nada.
  const fecharEdicaoProfissional = () => {
    setProfissionalEditandoId(null);
    setDadosEditarProfissional(FORMULARIO_PROFISSIONAL_VAZIO);
    setErroEdicaoProfissional(null);
    fecharNovaFuncao();
  };

  const abrirNovoProfissionalStandalone = () => {
    setDadosNovoProfissional(FORMULARIO_PROFISSIONAL_VAZIO);
    setErroNovoProfissional(null);
    setModoCriarProfissional(true);
    setNovoProfissionalStandalone(true);
  };

  const alterarNovoProfissional = (campo: keyof DadosFormularioProfissional, valor: string) =>
    setDadosNovoProfissional((atual) => ({ ...atual, [campo]: valor }));

  const alterarEdicaoProfissional = (campo: keyof DadosFormularioProfissional, valor: string) =>
    setDadosEditarProfissional((atual) => ({ ...atual, [campo]: valor }));

  // Elimina (desativa) um profissional: deixa de poder ser selecionado como
  // membro em qualquer equipa, mas o seu histórico mantém-se.
  const eliminarProfissional = async (profissional: ProfissionalEquipa) => {
    setAEliminarProfissionalId(profissional.id);
    setErroEliminarProfissional(null);
    try {
      await deleteProfissional(profissional.id);
      setProfissionais((atuais) =>
        atuais.map((p) => (p.id === profissional.id ? { ...p, ativo: false } : p)),
      );
      aoEliminar(profissional);
      if (profissionalEditandoId === profissional.id) {
        fecharEdicaoProfissional();
      }
      setProfissionalParaEliminar(null);
    } catch (erro) {
      console.error('Falha ao eliminar profissional:', erro);
      setErroEliminarProfissional(
        erro instanceof Error ? erro.message : 'Não foi possível eliminar o profissional.',
      );
    } finally {
      setAEliminarProfissionalId(null);
    }
  };

  const cancelarEliminacao = () => {
    setProfissionalParaEliminar(null);
    setErroEliminarProfissional(null);
  };

  const reativar = async (profissional: ProfissionalEquipa) => {
    setAReativarProfissionalId(profissional.id);
    setErroEliminarProfissional(null);
    try {
      await reativarProfissional(profissional.id);
      setProfissionais((atuais) => atuais.map((p) => p.id === profissional.id ? { ...p, ativo: true } : p));
    } catch (erro) {
      setErroAcaoProfissional(erro instanceof Error ? erro.message : 'Não foi possível reativar o profissional.');
    } finally {
      setAReativarProfissionalId(null);
    }
  };

  // Cria uma função clínica a partir do seletor de função de qualquer um dos
  // dois formulários (novo profissional ou edição) e já a seleciona nesse
  // formulário, poupando o passo de voltar a abrir o seletor.
  const criarFuncaoInline = async () => {
    const designacao = novaFuncaoDesignacao.trim();
    if (!designacao) {
      setErroNovaFuncao('Indica o nome da função.');
      return;
    }

    setErroNovaFuncao(null);
    setAGuardarFuncao(true);
    try {
      const criada = await createFuncaoProfissional(designacao);
      setFuncoes((atuais) =>
        [...atuais, criada].sort((a, b) => a.designacao.localeCompare(b.designacao, 'pt')),
      );
      if (modoNovaFuncao === 'criar') {
        setDadosNovoProfissional((atual) => ({ ...atual, funcaoId: String(criada.id) }));
      } else if (modoNovaFuncao === 'editar') {
        setDadosEditarProfissional((atual) => ({ ...atual, funcaoId: String(criada.id) }));
      }
      fecharNovaFuncao();
    } catch (erro) {
      console.error('Falha ao criar função clínica:', erro);
      setErroNovaFuncao(erro instanceof Error ? erro.message : 'Não foi possível criar a função.');
    } finally {
      setAGuardarFuncao(false);
    }
  };

  // Cria um profissional de raiz e avisa a página (que o marca como membro
  // da equipa em edição, se o modal de equipa estiver aberto).
  const criarProfissionalInline = async () => {
    const nome = dadosNovoProfissional.nome.trim();
    if (!nome) {
      setErroNovoProfissional('Indica o nome do profissional.');
      return;
    }
    if (!dadosNovoProfissional.funcaoId) {
      setErroNovoProfissional('Seleciona a função clínica do profissional.');
      return;
    }

    setErroNovoProfissional(null);
    setAGuardarProfissional(true);
    try {
      const criado = await createProfissional({
        nome,
        funcaoId: Number(dadosNovoProfissional.funcaoId),
        contactoTelefonico: dadosNovoProfissional.contactoTelefonico.trim() || null,
      });
      setProfissionais((atuais) => [...atuais, criado].sort(ordenarPorNome));
      aoCriar(criado);
      fecharFormularioNovoProfissional();
      setNovoProfissionalStandalone(false);
    } catch (erro) {
      console.error('Falha ao criar profissional:', erro);
      setErroNovoProfissional(
        erro instanceof Error ? erro.message : 'Não foi possível criar o profissional.',
      );
    } finally {
      setAGuardarProfissional(false);
    }
  };

  // Abre a edição inline de um profissional já existente, substituindo a sua
  // linha na lista de membros por um formulário pré-preenchido.
  const abrirEdicaoProfissional = (profissional: ProfissionalEquipa) => {
    fecharFormularioNovoProfissional();
    setProfissionalEditandoId(profissional.id);
    const funcao = funcoes.find((f) => f.designacao === profissional.funcao);
    setDadosEditarProfissional({
      nome: profissional.nome,
      funcaoId: funcao ? String(funcao.id) : '',
      contactoTelefonico: profissional.contactoTelefonico ?? '',
    });
    setErroEdicaoProfissional(null);
  };

  // Grava as alterações ao profissional em edição e atualiza a lista local.
  const guardarEdicaoProfissional = async () => {
    if (profissionalEditandoId === null) return;
    const nome = dadosEditarProfissional.nome.trim();
    if (!nome) {
      setErroEdicaoProfissional('Indica o nome do profissional.');
      return;
    }
    if (!dadosEditarProfissional.funcaoId) {
      setErroEdicaoProfissional('Seleciona a função clínica do profissional.');
      return;
    }

    setErroEdicaoProfissional(null);
    setAGuardarEdicaoProfissional(true);
    try {
      const atualizado = await updateProfissional(profissionalEditandoId, {
        nome,
        funcaoId: Number(dadosEditarProfissional.funcaoId),
        contactoTelefonico: dadosEditarProfissional.contactoTelefonico.trim() || null,
      });
      setProfissionais((atuais) =>
        atuais
          .map((profissional) => (profissional.id === atualizado.id ? atualizado : profissional))
          .sort(ordenarPorNome),
      );
      aoAtualizar(atualizado);
      fecharEdicaoProfissional();
    } catch (erro) {
      console.error('Falha ao editar profissional:', erro);
      setErroEdicaoProfissional(
        erro instanceof Error ? erro.message : 'Não foi possível guardar as alterações.',
      );
    } finally {
      setAGuardarEdicaoProfissional(false);
    }
  };

  // Props comuns da caixa de criação de função clínica (NovaFuncaoInline).
  const propsNovaFuncao = {
    designacao: novaFuncaoDesignacao,
    onAlterar: setNovaFuncaoDesignacao,
    onAdicionar: criarFuncaoInline,
    onCancelar: fecharNovaFuncao,
    aGuardar: aGuardarFuncao,
    erro: erroNovaFuncao,
  };

  return {
    profissionais, setProfissionais, funcoes, setFuncoes,
    modoCriarProfissional, setModoCriarProfissional,
    novoProfissionalStandalone, setNovoProfissionalStandalone, abrirNovoProfissionalStandalone,
    dadosNovoProfissional, alterarNovoProfissional, aGuardarProfissional, erroNovoProfissional,
    criarProfissionalInline, fecharFormularioNovoProfissional,
    profissionalEditandoId, dadosEditarProfissional, alterarEdicaoProfissional,
    aGuardarEdicaoProfissional, erroEdicaoProfissional,
    abrirEdicaoProfissional, fecharEdicaoProfissional, guardarEdicaoProfissional,
    modoNovaFuncao, setModoNovaFuncao, novaFuncaoDesignacao, setNovaFuncaoDesignacao,
    aGuardarFuncao, erroNovaFuncao, criarFuncaoInline, fecharNovaFuncao, propsNovaFuncao,
    profissionalParaEliminar, setProfissionalParaEliminar, aEliminarProfissionalId,
    erroEliminarProfissional, eliminarProfissional, cancelarEliminacao,
    erroAcaoProfissional, setErroAcaoProfissional, aReativarProfissionalId, reativar,
  };
}
