import React, { useState, useEffect } from 'react';
import {
  createEquipa,
  createFuncaoProfissional,
  createProfissional,
  deleteEquipa,
  deleteProfissional,
  getEquipas,
  getFuncoesProfissional,
  getProfissionaisEquipa,
  reativarProfissional,
  updateEquipa,
  updateProfissional,
} from '../services/equipaService';
import type {
  DadosEquipa,
  Equipa,
  FuncaoProfissional,
  ProfissionalEquipa,
} from '../types/equipa';
import EcraCarregamento from '../components/EcraCarregamento';
import ModalConfirmacao from '../components/ModalConfirmacao';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';

interface FormularioEquipa {
  codigo: string;
  designacao: string;
  membros: number[]; // ids dos profissionais selecionados como membros da equipa
}

// Página de gestão de Equipas: lista as equipas existentes em cartões (com os
// seus membros), permite criar/editar equipas num modal
// e apagar (ou desativar, se tiver histórico) uma equipa.
const EquipasPage: React.FC = () => {
  const [equipas, setEquipas] = useState<Equipa[]>([]);
  const [profissionais, setProfissionais] = useState<ProfissionalEquipa[]>([]);
  const [funcoes, setFuncoes] = useState<FuncaoProfissional[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [modalAberto, setModalAberto] = useState(false);
  const [equipaEditandoId, setEquipaEditandoId] = useState<number | null>(null);
  const [dadosFormulario, setDadosFormulario] = useState<FormularioEquipa>({
    codigo: '',
    designacao: '',
    membros: [],
  });
  const [erroEquipa, setErroEquipa] = useState<string | null>(null);
  const [erroProfissionais, setErroProfissionais] = useState<string | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [aApagarId, setAApagarId] = useState<number | null>(null);
  const [avisoApagar, setAvisoApagar] = useState<string | null>(null);
  const [equipaParaApagar, setEquipaParaApagar] = useState<Equipa | null>(null);

  // Formulário inline de "Novo profissional", dentro do modal de equipa —
  // até agora os profissionais só existiam via seed da base de dados.
  const [modoCriarProfissional, setModoCriarProfissional] = useState(false);
  const [novoProfissionalStandalone, setNovoProfissionalStandalone] = useState(false);
  const [dadosNovoProfissional, setDadosNovoProfissional] = useState({
    nome: '',
    funcaoId: '',
    contactoTelefonico: '',
  });
  const [aGuardarProfissional, setAGuardarProfissional] = useState(false);
  const [erroNovoProfissional, setErroNovoProfissional] = useState<string | null>(null);

  // Edição inline de um profissional já existente (nome/função/contacto),
  // mostrada no lugar da sua linha na lista de membros.
  const [profissionalEditandoId, setProfissionalEditandoId] = useState<number | null>(null);
  const [dadosEditarProfissional, setDadosEditarProfissional] = useState({
    nome: '',
    funcaoId: '',
    contactoTelefonico: '',
  });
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

  // Carrega em paralelo as equipas, os profissionais disponíveis e as
  // funções clínicas. A frota é independente das equipas e não é carregada
  // neste ecrã. Usa allSettled para que a falha de uma chamada não impeça as
  // outras de carregar; a falha em profissionais fica também visível no form.
  useEffect(() => {
    comAtrasoMinimo(
      Promise.allSettled([
        getEquipas().then(setEquipas).catch((erro) => console.error('Falha ao carregar equipas:', erro)),
        getProfissionaisEquipa()
          .then(setProfissionais)
          .catch((erro) => {
            console.error('Falha ao carregar profissionais:', erro);
            setErroProfissionais('Não foi possível carregar a lista de profissionais.');
          }),
        getFuncoesProfissional()
          .then(setFuncoes)
          .catch((erro) => console.error('Falha ao carregar funções clínicas:', erro)),
      ]),
    ).finally(() => setCarregando(false));
  }, []);

  // Abre o modal em modo "criação": limpa o formulário e o id de edição.
  const abrirNovaEquipa = () => {
    setEquipaEditandoId(null);
    setDadosFormulario({ codigo: '', designacao: '', membros: [] });
    setErroEquipa(null);
    fecharFormularioNovoProfissional();
    fecharEdicaoProfissional();
    setModalAberto(true);
  };

  // Abre o modal em modo "edição": pré-preenche o formulário com os dados
  // atuais da equipa, incluindo os ids dos membros já associados.
  const abrirEdicaoEquipa = (equipa: Equipa) => {
    setEquipaEditandoId(equipa.id);
    setDadosFormulario({
      codigo: equipa.codigo,
      designacao: equipa.designacao ?? '',
      membros: equipa.membros.map((membro) => membro.id),
    });
    setErroEquipa(null);
    fecharFormularioNovoProfissional();
    fecharEdicaoProfissional();
    setModalAberto(true);
  };

  // Apaga a equipa; se o backend indicar que não foi mesmo apagada (porque
  // tem histórico associado), marca-a localmente como inativa e avisa o
  // utilizador, em vez de a remover da lista.
  const apagarEquipa = async (equipa: Equipa) => {
    setAApagarId(equipa.id);
    setAvisoApagar(null);
    try {
      const resultado = await deleteEquipa(equipa.id);
      if (resultado.apagada) {
        setEquipas((atuais) => atuais.filter((e) => e.id !== equipa.id));
      } else {
        // Tem histórico associado — o backend desativou-a em vez de apagar.
        setEquipas((atuais) =>
          atuais.map((e) => (e.id === equipa.id ? { ...e, ativa: false } : e)),
        );
        setAvisoApagar(
          `A Equipa ${equipa.codigo} tem histórico associado (membros, utentes ou voltas) e por isso foi desativada em vez de apagada.`,
        );
      }
    } catch (erro) {
      console.error('Falha ao apagar equipa:', erro);
      setAvisoApagar('Não foi possível apagar a equipa.');
    } finally {
      setAApagarId(null);
      setEquipaParaApagar(null);
    }
  };

  // Elimina (desativa) um profissional: deixa de poder ser selecionado como
  // membro em qualquer equipa, mas o seu histórico mantém-se. Atualiza a
  // lista local marcando-o inativo e, se estava selecionado no formulário em
  // curso, remove-o dos membros escolhidos.
  const eliminarProfissional = async (profissional: ProfissionalEquipa) => {
    setAEliminarProfissionalId(profissional.id);
    setErroEliminarProfissional(null);
    try {
      await deleteProfissional(profissional.id);
      setProfissionais((atuais) =>
        atuais.map((p) => (p.id === profissional.id ? { ...p, ativo: false } : p)),
      );
      setEquipas((atuais) =>
        atuais.map((eq) => {
          const membrosFiltrados = eq.membros.filter((m) => m.id !== profissional.id);
          return membrosFiltrados.length === eq.membros.length
            ? eq
            : { ...eq, membros: membrosFiltrados, totalMembros: membrosFiltrados.length };
        }),
      );
      setDadosFormulario((atual) => ({
        ...atual,
        membros: atual.membros.filter((id) => id !== profissional.id),
      }));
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

  // Fecha o modal, exceto enquanto um guardar estiver em curso (evita fechar
  // a meio de um pedido à API).
  const fecharModal = () => {
    if (aGuardar) return;
    setModalAberto(false);
    setErroEquipa(null);
    fecharFormularioNovoProfissional();
    fecharEdicaoProfissional();
  };

  // Adiciona ou remove um profissional da lista de membros selecionados no
  // formulário, conforme o checkbox correspondente é marcado/desmarcado.
  const alternarMembro = (profissionalId: number, selecionado: boolean) => {
    setDadosFormulario((atual) => ({
      ...atual,
      membros: selecionado
        ? [...atual.membros, profissionalId]
        : atual.membros.filter((id) => id !== profissionalId),
    }));
  };

  // Repõe o formulário de "novo profissional" ao estado inicial e esconde-o.
  const fecharFormularioNovoProfissional = () => {
    setModoCriarProfissional(false);
    setDadosNovoProfissional({ nome: '', funcaoId: '', contactoTelefonico: '' });
    setErroNovoProfissional(null);
    fecharNovaFuncao();
  };

  // Repõe a criação inline de função clínica ao estado inicial e esconde-a.
  const fecharNovaFuncao = () => {
    setModoNovaFuncao(null);
    setNovaFuncaoDesignacao('');
    setErroNovaFuncao(null);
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

  // Cria um profissional de raiz (não existia nenhuma via de o fazer na app —
  // só entravam pelo seed da base de dados) e, uma vez criado, já o
  // adiciona à lista local e marca-o automaticamente como membro desta
  // equipa, poupando um segundo passo imediato a seguir.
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
      setProfissionais((atuais) => [...atuais, criado].sort((a, b) => a.nome.localeCompare(b.nome, 'pt')));
      if (modalAberto) {
        setDadosFormulario((atual) => ({ ...atual, membros: [...atual.membros, criado.id] }));
      }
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

  // Repõe o estado de edição de profissional, sem alterar nada.
  const fecharEdicaoProfissional = () => {
    setProfissionalEditandoId(null);
    setDadosEditarProfissional({ nome: '', funcaoId: '', contactoTelefonico: '' });
    setErroEdicaoProfissional(null);
    fecharNovaFuncao();
  };

  // Grava as alterações ao profissional em edição e atualiza a lista local
  // (equipas já carregadas mantêm o nome/função antigos até serem
  // recarregadas, mas o seletor de membros deste modal reflete já o valor novo).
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
          .sort((a, b) => a.nome.localeCompare(b.nome, 'pt')),
      );
      setEquipas((atuais) =>
        atuais.map((eq) => ({
          ...eq,
          membros: eq.membros.map((m) =>
            m.id === atualizado.id
              ? { ...m, nome: atualizado.nome, funcao: atualizado.funcao, contactoTelefonico: atualizado.contactoTelefonico }
              : m,
          ),
        })),
      );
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

  // Valida e submete o formulário: normaliza o código (maiúsculas, sem
  // espaços) e decide entre criar ou atualizar consoante exista ou não um
  // id de equipa em edição. Atualiza a lista local sem precisar de recarregar
  // tudo do servidor, inserindo a equipa nova já ordenada por código.
  const guardarEquipa = async (evento: React.FormEvent) => {
    evento.preventDefault();
    const codigo = dadosFormulario.codigo.trim().toUpperCase();
    if (!codigo) {
      setErroEquipa('Indica o código da equipa.');
      return;
    }

    setErroEquipa(null);
    setAGuardar(true);
    try {
      const payload: DadosEquipa = {
        ...dadosFormulario,
        codigo,
        designacao: dadosFormulario.designacao.trim() || null,
      };
      const guardada = equipaEditandoId === null
        ? await createEquipa(payload)
        : await updateEquipa(equipaEditandoId, payload);

      setEquipas((atuais) => {
        const existe = atuais.some((equipa) => equipa.id === guardada.id);
        return existe
          ? atuais.map((equipa) => (equipa.id === guardada.id ? guardada : equipa))
          : [...atuais, guardada].sort((a, b) => a.codigo.localeCompare(b.codigo));
      });
      setModalAberto(false);
    } catch (erro) {
      console.error('Falha ao guardar equipa:', erro);
      setErroEquipa(
        erro instanceof Error ? erro.message : 'Não foi possível guardar a equipa.',
      );
    } finally {
      setAGuardar(false);
    }
  };

  if (carregando) {
    return (
      <EcraCarregamento mensagem="A ligar ao servidor. Na primeira vez pode demorar um pouco mais (o servidor estava a dormir)." />
    );
  }

  return (
    <div className="h-100 d-flex flex-column">

      {/* Cabeçalho da Página */}
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <div>
          <h1 className="h4 fw-bold text-dark mb-1">Equipas</h1>
          <p className="text-muted mb-0 small">Gestão de equipas e respetivos profissionais</p>
        </div>
        <div className="ms-auto d-flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-success d-flex align-items-center justify-content-center gap-2 px-3 py-2 flex-grow-1 flex-sm-grow-0"
            onClick={abrirNovaEquipa}
          >
            <i className="bi bi-plus-lg"></i>
            Nova Equipa
          </button>
          <button
            type="button"
            className="btn btn-outline-success d-flex align-items-center justify-content-center gap-2 px-3 py-2 flex-grow-1 flex-sm-grow-0"
            onClick={() => {
              setDadosNovoProfissional({ nome: '', funcaoId: '', contactoTelefonico: '' });
              setErroNovoProfissional(null);
              setModoCriarProfissional(true);
              setNovoProfissionalStandalone(true);
            }}
          >
            <i className="bi bi-person-plus"></i>
            Novo Profissional
          </button>
        </div>
      </div>

      {avisoApagar && (
        <div className="alert alert-warning alert-dismissible" role="alert">
          {avisoApagar}
          <button type="button" className="btn-close" onClick={() => setAvisoApagar(null)} aria-label="Fechar"></button>
        </div>
      )}
      {erroAcaoProfissional && <div className="alert alert-danger alert-dismissible" role="alert">{erroAcaoProfissional}<button type="button" className="btn-close" onClick={() => setErroAcaoProfissional(null)} aria-label="Fechar" /></div>}

      {/* Grelha de Cartões por Equipa */}
      {equipas.length === 0 && (
        <div className="alert alert-info">
          Ainda não existem equipas. Usa “Nova Equipa” para criar a primeira.
        </div>
      )}
      <div className="row g-3">
        {equipas.map((equipa) => (
          <div key={equipa.id} className="col-12 col-md-6">
            <div className="ulsba-card h-100">

              <div className="d-flex justify-content-between align-items-start">
                <div>
                  <div className="d-flex align-items-center gap-2 mb-1">
                    <h6 className="fw-bold mb-0">Equipa {equipa.codigo}</h6>
                    {!equipa.ativa && (
                      <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle">
                        Inativa
                      </span>
                    )}
                  </div>
                  {equipa.designacao && (
                    <p className="text-muted small mb-2">{equipa.designacao}</p>
                  )}
                </div>
                <div className="d-flex gap-1">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => abrirEdicaoEquipa(equipa)}
                    aria-label={`Editar equipa ${equipa.codigo}`}
                    title={`Editar equipa ${equipa.codigo}`}
                  >
                    <i className="bi bi-pencil"></i>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger"
                    onClick={() => setEquipaParaApagar(equipa)}
                    disabled={aApagarId === equipa.id}
                    aria-label={`Apagar equipa ${equipa.codigo}`}
                    title={`Apagar equipa ${equipa.codigo}`}
                  >
                    <i className="bi bi-trash"></i>
                  </button>
                </div>
              </div>

              <div>
                <p className="text-muted small fw-medium mb-1">Profissionais</p>
                {equipa.membros.length > 0 ? (
                  equipa.membros.map((membro) => (
                    <div key={membro.id}>{membro.nome} — {membro.funcao}</div>
                  ))
                ) : (
                  <div className="small text-muted">Sem profissionais associados</div>
                )}
              </div>

            </div>
          </div>
        ))}
      </div>

      {profissionais.some((profissional) => !profissional.ativo) && (
        <section className="mt-4" aria-labelledby="profissionais-inativos-titulo">
          <h2 id="profissionais-inativos-titulo" className="h6 fw-semibold mb-2">Profissionais inativos</h2>
          <div className="list-group">
            {profissionais.filter((profissional) => !profissional.ativo).map((profissional) => (
              <div key={profissional.id} className="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2">
                <span>{profissional.nome} <span className="text-muted">— {profissional.funcao}</span></span>
                <button type="button" className="btn btn-sm btn-outline-success" onClick={() => reativar(profissional)} disabled={aReativarProfissionalId === profissional.id}>
                  <i className="bi bi-arrow-counterclockwise me-1" />Reativar
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Modal de criação/edição de equipa, construído manualmente com classes
          Bootstrap (em vez do componente <Modal> do react-bootstrap) para
          poder fechar ao clicar fora (onMouseDown no overlay) enquanto o
          formulário interno continua a propagar os seus próprios cliques. */}
      {modalAberto && (
        <div
          className="modal d-block"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-equipa-titulo"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)', zIndex: 1050 }}
          onMouseDown={(evento) => {
            // Só fecha se o clique for diretamente no overlay (currentTarget),
            // não num clique que começou dentro do conteúdo do modal.
            if (evento.target === evento.currentTarget) fecharModal();
          }}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <form onSubmit={guardarEquipa}>
                <div className="modal-header">
                  <h2 id="modal-equipa-titulo" className="modal-title fs-5">
                    {equipaEditandoId === null ? 'Nova equipa' : 'Editar equipa'}
                  </h2>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={fecharModal}
                    disabled={aGuardar}
                    aria-label="Fechar"
                  />
                </div>
                <div className="modal-body">
                  {erroEquipa && <div className="alert alert-danger">{erroEquipa}</div>}
                  {erroProfissionais && (
                    <div className="alert alert-warning">{erroProfissionais}</div>
                  )}
                  <div className="row g-3">
                    <div className="col-12 col-md-4">
                      <label htmlFor="equipa-codigo" className="form-label">Código *</label>
                      <input
                        id="equipa-codigo"
                        className="form-control"
                        value={dadosFormulario.codigo}
                        onChange={(evento) => setDadosFormulario((atual) => ({
                          ...atual,
                          codigo: evento.target.value,
                        }))}
                        maxLength={5}
                        required
                      />
                    </div>
                    <div className="col-12 col-md-8">
                      <label htmlFor="equipa-designacao" className="form-label">
                        Designação (opcional)
                      </label>
                      <input
                        id="equipa-designacao"
                        className="form-control"
                        value={dadosFormulario.designacao}
                        onChange={(evento) => setDadosFormulario((atual) => ({
                          ...atual,
                          designacao: evento.target.value,
                        }))}
                        maxLength={80}
                        placeholder="Designação da equipa, sem presumir uma zona territorial"
                      />
                    </div>
                    <div className="col-12">
                      <div className="d-flex justify-content-between align-items-center mb-2">
                        <p className="form-label mb-0">Membros</p>
                        {!modoCriarProfissional && (
                          <button
                            type="button"
                            className="btn btn-link btn-sm px-0"
                            onClick={() => setModoCriarProfissional(true)}
                            disabled={aGuardar}
                          >
                            <i className="bi bi-plus-circle me-1"></i>
                            Novo profissional
                          </button>
                        )}
                      </div>
                      {modoCriarProfissional && (
                        <div className="border rounded p-3 mb-3 bg-light-subtle">
                          <div className="row g-2 align-items-end">
                            <div className="col-12 col-md-5">
                              <label htmlFor="novo-profissional-nome" className="form-label small text-muted mb-1">
                                Nome *
                              </label>
                              <input
                                id="novo-profissional-nome"
                                className="form-control form-control-sm"
                                value={dadosNovoProfissional.nome}
                                onChange={(evento) =>
                                  setDadosNovoProfissional((atual) => ({ ...atual, nome: evento.target.value }))
                                }
                                placeholder="Ex.: Enf. Rita Fonseca"
                              />
                            </div>
                            <div className="col-12 col-md-3">
                              <label htmlFor="novo-profissional-funcao" className="form-label small text-muted mb-1">
                                Função *
                              </label>
                              <div className="d-flex gap-1">
                                <select
                                  id="novo-profissional-funcao"
                                  className="form-select form-select-sm"
                                  value={dadosNovoProfissional.funcaoId}
                                  onChange={(evento) =>
                                    setDadosNovoProfissional((atual) => ({ ...atual, funcaoId: evento.target.value }))
                                  }
                                >
                                  <option value="">Selecionar...</option>
                                  {funcoes.map((funcao) => (
                                    <option key={funcao.id} value={funcao.id}>{funcao.designacao}</option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary flex-shrink-0"
                                  onClick={() => setModoNovaFuncao('criar')}
                                  aria-label="Criar nova função clínica"
                                  title="Criar nova função clínica"
                                >
                                  <i className="bi bi-plus-lg"></i>
                                </button>
                              </div>
                            </div>
                            <div className="col-12 col-md-4">
                              <label htmlFor="novo-profissional-contacto" className="form-label small text-muted mb-1">
                                Telefone
                              </label>
                              <input
                                id="novo-profissional-contacto"
                                className="form-control form-control-sm"
                                value={dadosNovoProfissional.contactoTelefonico}
                                onChange={(evento) =>
                                  setDadosNovoProfissional((atual) => ({
                                    ...atual,
                                    contactoTelefonico: evento.target.value,
                                  }))
                                }
                              />
                            </div>
                          </div>
                          {modoNovaFuncao === 'criar' && (
                            <div className="border rounded p-2 mt-2 bg-white">
                              <label className="form-label small text-muted mb-1">
                                Nova função clínica (ex.: Psicólogo, Fisioterapeuta)
                              </label>
                              <div className="d-flex gap-2">
                                <input
                                  className="form-control form-control-sm"
                                  value={novaFuncaoDesignacao}
                                  onChange={(evento) => setNovaFuncaoDesignacao(evento.target.value)}
                                  placeholder="Designação da função"
                                  aria-label="Designação da nova função"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success flex-shrink-0"
                                  onClick={criarFuncaoInline}
                                  disabled={aGuardarFuncao}
                                >
                                  {aGuardarFuncao ? 'A adicionar...' : 'Adicionar'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary flex-shrink-0"
                                  onClick={fecharNovaFuncao}
                                  disabled={aGuardarFuncao}
                                >
                                  Cancelar
                                </button>
                              </div>
                              {erroNovaFuncao && (
                                <div className="small text-danger mt-1 mb-0">{erroNovaFuncao}</div>
                              )}
                            </div>
                          )}
                          {erroNovoProfissional && (
                            <div className="alert alert-danger small mt-2 mb-0 py-1">{erroNovoProfissional}</div>
                          )}
                          <div className="d-flex justify-content-end gap-2 mt-2">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              onClick={fecharFormularioNovoProfissional}
                              disabled={aGuardarProfissional}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-success"
                              onClick={criarProfissionalInline}
                              disabled={aGuardarProfissional}
                            >
                              {aGuardarProfissional ? 'A criar...' : 'Criar profissional'}
                            </button>
                          </div>
                        </div>
                      )}
                      {profissionais.length > 0 ? (
                        <div className="border rounded p-3 d-flex flex-column gap-2">
                          {profissionais.map((profissional) => {
                            const selecionado = dadosFormulario.membros.includes(profissional.id);

                            if (profissionalEditandoId === profissional.id) {
                              return (
                                <div key={profissional.id} className="row g-2 align-items-end">
                                  <div className="col-12 col-md-5">
                                    <input
                                      className="form-control form-control-sm"
                                      value={dadosEditarProfissional.nome}
                                      onChange={(evento) =>
                                        setDadosEditarProfissional((atual) => ({
                                          ...atual,
                                          nome: evento.target.value,
                                        }))
                                      }
                                      aria-label="Nome do profissional"
                                    />
                                  </div>
                                  <div className="col-12 col-md-3">
                                    <div className="d-flex gap-1">
                                      <select
                                        className="form-select form-select-sm"
                                        value={dadosEditarProfissional.funcaoId}
                                        onChange={(evento) =>
                                          setDadosEditarProfissional((atual) => ({
                                            ...atual,
                                            funcaoId: evento.target.value,
                                          }))
                                        }
                                        aria-label="Função clínica do profissional"
                                      >
                                        <option value="">Selecionar...</option>
                                        {funcoes.map((funcao) => (
                                          <option key={funcao.id} value={funcao.id}>{funcao.designacao}</option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary flex-shrink-0"
                                        onClick={() => setModoNovaFuncao('editar')}
                                        aria-label="Criar nova função clínica"
                                        title="Criar nova função clínica"
                                      >
                                        <i className="bi bi-plus-lg"></i>
                                      </button>
                                    </div>
                                  </div>
                                  <div className="col-12 col-md-4 d-flex gap-2">
                                    <input
                                      className="form-control form-control-sm"
                                      value={dadosEditarProfissional.contactoTelefonico}
                                      onChange={(evento) =>
                                        setDadosEditarProfissional((atual) => ({
                                          ...atual,
                                          contactoTelefonico: evento.target.value,
                                        }))
                                      }
                                      placeholder="Telefone"
                                      aria-label="Telefone do profissional"
                                    />
                                  </div>
                                  {modoNovaFuncao === 'editar' && (
                                    <div className="col-12">
                                      <div className="border rounded p-2 bg-white">
                                        <label className="form-label small text-muted mb-1">
                                          Nova função clínica (ex.: Psicólogo, Fisioterapeuta)
                                        </label>
                                        <div className="d-flex gap-2">
                                          <input
                                            className="form-control form-control-sm"
                                            value={novaFuncaoDesignacao}
                                            onChange={(evento) => setNovaFuncaoDesignacao(evento.target.value)}
                                            placeholder="Designação da função"
                                            aria-label="Designação da nova função"
                                            autoFocus
                                          />
                                          <button
                                            type="button"
                                            className="btn btn-sm btn-success flex-shrink-0"
                                            onClick={criarFuncaoInline}
                                            disabled={aGuardarFuncao}
                                          >
                                            {aGuardarFuncao ? 'A adicionar...' : 'Adicionar'}
                                          </button>
                                          <button
                                            type="button"
                                            className="btn btn-sm btn-outline-secondary flex-shrink-0"
                                            onClick={fecharNovaFuncao}
                                            disabled={aGuardarFuncao}
                                          >
                                            Cancelar
                                          </button>
                                        </div>
                                        {erroNovaFuncao && (
                                          <div className="small text-danger mt-1 mb-0">{erroNovaFuncao}</div>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                  {erroEdicaoProfissional && (
                                    <div className="col-12">
                                      <div className="alert alert-danger small mb-0 py-1">{erroEdicaoProfissional}</div>
                                    </div>
                                  )}
                                  <div className="col-12 d-flex justify-content-end gap-2">
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-secondary"
                                      onClick={fecharEdicaoProfissional}
                                      disabled={aGuardarEdicaoProfissional}
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-success"
                                      onClick={guardarEdicaoProfissional}
                                      disabled={aGuardarEdicaoProfissional}
                                    >
                                      {aGuardarEdicaoProfissional ? 'A guardar...' : 'Guardar'}
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div
                                key={profissional.id}
                                className="d-flex align-items-center justify-content-between gap-2"
                              >
                                <label className="form-check d-flex align-items-center gap-2 mb-0 flex-grow-1">
                                  <input
                                    className="form-check-input mt-0"
                                    type="checkbox"
                                    checked={selecionado}
                                    // Um profissional inativo só fica desativado (não selecionável)
                                    // se ainda não for membro; se já estiver selecionado, mantém-se
                                    // editável para que seja possível remover a associação.
                                    disabled={!profissional.ativo && !selecionado}
                                    onChange={(evento) =>
                                      alternarMembro(profissional.id, evento.target.checked)
                                    }
                                  />
                                  <span className="form-check-label">
                                    {profissional.nome} — {profissional.funcao}
                                    {!profissional.ativo && ' (inativo)'}
                                  </span>
                                </label>
                                <div className="d-flex gap-1">
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-secondary"
                                    onClick={() => abrirEdicaoProfissional(profissional)}
                                    aria-label={`Editar ${profissional.nome}`}
                                    title={`Editar ${profissional.nome}`}
                                  >
                                    <i className="bi bi-pencil"></i>
                                  </button>
                                  {profissional.ativo && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-danger"
                                      onClick={() => setProfissionalParaEliminar(profissional)}
                                      disabled={aEliminarProfissionalId === profissional.id}
                                      aria-label={`Eliminar ${profissional.nome}`}
                                      title={`Eliminar ${profissional.nome}`}
                                    >
                                      <i className="bi bi-trash"></i>
                                    </button>
                                  )}
                                  {!profissional.ativo && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-success"
                                      onClick={() => reativar(profissional)}
                                      disabled={aReativarProfissionalId === profissional.id}
                                      aria-label={`Reativar ${profissional.nome}`}
                                      title={`Reativar ${profissional.nome}`}
                                    >
                                      <i className="bi bi-arrow-counterclockwise me-1"></i>Reativar
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="small text-muted mb-0">Não existem profissionais registados.</p>
                      )}
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    onClick={fecharModal}
                    disabled={aGuardar}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="btn btn-success"
                    disabled={aGuardar || Boolean(erroProfissionais)}
                  >
                    {aGuardar ? 'A guardar...' : 'Guardar equipa'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ModalConfirmacao
        aberto={equipaParaApagar !== null}
        titulo="Apagar equipa"
        mensagem={
          equipaParaApagar && (
            <>
              Apagar a Equipa <strong>{equipaParaApagar.codigo}</strong>? Se tiver histórico associado
              (membros, utentes ou voltas), fica desativada em vez de apagada.
            </>
          )
        }
        aProcessar={equipaParaApagar !== null && aApagarId === equipaParaApagar.id}
        onConfirmar={() => equipaParaApagar && apagarEquipa(equipaParaApagar)}
        onCancelar={() => setEquipaParaApagar(null)}
      />

      {novoProfissionalStandalone && (
        <div className="modal d-block" role="dialog" aria-modal="true" aria-labelledby="novo-profissional-titulo" style={{ backgroundColor: 'rgba(0,0,0,.5)', zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h2 id="novo-profissional-titulo" className="modal-title fs-5">Novo profissional</h2>
                <button type="button" className="btn-close" onClick={() => setNovoProfissionalStandalone(false)} aria-label="Fechar" />
              </div>
              <div className="modal-body">
                <label className="form-label" htmlFor="profissional-standalone-nome">Nome *</label>
                <input id="profissional-standalone-nome" className="form-control mb-3" value={dadosNovoProfissional.nome} onChange={(e) => setDadosNovoProfissional((atual) => ({ ...atual, nome: e.target.value }))} autoFocus />
                <label className="form-label" htmlFor="profissional-standalone-funcao">Função clínica *</label>
                <div className="input-group mb-3">
                  <select id="profissional-standalone-funcao" className="form-select" value={dadosNovoProfissional.funcaoId} onChange={(e) => setDadosNovoProfissional((atual) => ({ ...atual, funcaoId: e.target.value }))}>
                    <option value="">Selecionar...</option>
                    {funcoes.map((funcao) => <option key={funcao.id} value={funcao.id}>{funcao.designacao}</option>)}
                  </select>
                  <button type="button" className="btn btn-outline-secondary" onClick={() => setModoNovaFuncao('criar')} aria-label="Criar nova função clínica" title="Criar nova função clínica"><i className="bi bi-plus-lg" /></button>
                </div>
                {modoNovaFuncao === 'criar' && (
                  <div className="input-group mb-3">
                    <input className="form-control" value={novaFuncaoDesignacao} onChange={(e) => setNovaFuncaoDesignacao(e.target.value)} placeholder="Nova função clínica" aria-label="Designação da nova função" />
                    <button type="button" className="btn btn-success" onClick={criarFuncaoInline} disabled={aGuardarFuncao}>Adicionar</button>
                    <button type="button" className="btn btn-outline-secondary" onClick={fecharNovaFuncao} disabled={aGuardarFuncao}>Cancelar</button>
                  </div>
                )}
                {erroNovaFuncao && <div className="text-danger small mb-2">{erroNovaFuncao}</div>}
                <label className="form-label" htmlFor="profissional-standalone-contacto">Telefone</label>
                <input id="profissional-standalone-contacto" className="form-control" value={dadosNovoProfissional.contactoTelefonico} onChange={(e) => setDadosNovoProfissional((atual) => ({ ...atual, contactoTelefonico: e.target.value }))} />
                {erroNovoProfissional && <div className="alert alert-danger small mt-3 mb-0">{erroNovoProfissional}</div>}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-secondary" onClick={() => setNovoProfissionalStandalone(false)} disabled={aGuardarProfissional}>Cancelar</button>
                <button type="button" className="btn btn-success" onClick={criarProfissionalInline} disabled={aGuardarProfissional}>{aGuardarProfissional ? 'A criar...' : 'Criar profissional'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ModalConfirmacao
        aberto={profissionalParaEliminar !== null}
        titulo="Eliminar profissional"
        textoConfirmar="Eliminar"
        textoAProcessar="A eliminar..."
        mensagem={
          profissionalParaEliminar && (
            <>
              Eliminar <strong>{profissionalParaEliminar.nome}</strong>? Deixa de poder ser
              selecionado em qualquer equipa, mas o histórico de visitas e voltas já realizadas
              mantém-se.
              {erroEliminarProfissional && (
                <div className="alert alert-danger small mt-2 mb-0 py-1">{erroEliminarProfissional}</div>
              )}
            </>
          )
        }
        aProcessar={
          profissionalParaEliminar !== null && aEliminarProfissionalId === profissionalParaEliminar.id
        }
        onConfirmar={() => profissionalParaEliminar && eliminarProfissional(profissionalParaEliminar)}
        onCancelar={() => {
          setProfissionalParaEliminar(null);
          setErroEliminarProfissional(null);
        }}
      />
    </div>
  );
};

export default EquipasPage;
