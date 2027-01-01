import React, { useState, useEffect } from 'react';
import {
  createEquipa,
  deleteEquipa,
  getEquipas,
  getFuncoesProfissional,
  getProfissionaisEquipa,
  updateEquipa,
} from '../services/equipaService';
import type { DadosEquipa, Equipa } from '../types/equipa';
import EcraCarregamento from '../components/EcraCarregamento';
import ErroCarregamento from '../components/ErroCarregamento';
import { mensagemErro } from '../utils/mensagemErro';
import ModalConfirmacao from '../components/ModalConfirmacao';
import CartaoEquipa from '../components/equipas/CartaoEquipa';
import EdicaoProfissional from '../components/equipas/EdicaoProfissional';
import FormularioNovoProfissional from '../components/equipas/FormularioNovoProfissional';
import LinhaMembro from '../components/equipas/LinhaMembro';
import ModalNovoProfissional from '../components/equipas/ModalNovoProfissional';
import NovaFuncaoInline from '../components/equipas/NovaFuncaoInline';
import ProfissionaisInativos from '../components/equipas/ProfissionaisInativos';
import { useGestaoProfissionais } from '../hooks/useGestaoProfissionais';
import { comAtrasoMinimo } from '../utils/comAtrasoMinimo';

interface FormularioEquipa {
  codigo: string;
  designacao: string;
  membros: number[]; // ids dos profissionais selecionados como membros da equipa
}

const FORMULARIO_EQUIPA_VAZIO: FormularioEquipa = { codigo: '', designacao: '', membros: [] };

// Página de gestão de Equipas: lista as equipas existentes em cartões (com os
// seus membros), permite criar/editar equipas num modal
// e apagar (ou desativar, se tiver histórico) uma equipa.
// A gestão de profissionais e funções clínicas está em useGestaoProfissionais.
const EquipasPage: React.FC = () => {
  const [equipas, setEquipas] = useState<Equipa[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  // Muda para repetir o pedido (botão "Tentar novamente").
  const [tentativa, setTentativa] = useState(0);
  const [modalAberto, setModalAberto] = useState(false);
  const [equipaEditandoId, setEquipaEditandoId] = useState<number | null>(null);
  const [dadosFormulario, setDadosFormulario] = useState<FormularioEquipa>(FORMULARIO_EQUIPA_VAZIO);
  const [erroEquipa, setErroEquipa] = useState<string | null>(null);
  const [erroProfissionais, setErroProfissionais] = useState<string | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [aApagarId, setAApagarId] = useState<number | null>(null);
  const [avisoApagar, setAvisoApagar] = useState<string | null>(null);
  const [equipaParaApagar, setEquipaParaApagar] = useState<Equipa | null>(null);

  const gestao = useGestaoProfissionais({
    // Um profissional criado dentro do modal de equipa fica logo como membro.
    aoCriar: (criado) => {
      if (modalAberto) {
        setDadosFormulario((atual) => ({ ...atual, membros: [...atual.membros, criado.id] }));
      }
    },
    // As equipas já carregadas passam a mostrar o nome/função novos.
    aoAtualizar: (atualizado) =>
      setEquipas((atuais) =>
        atuais.map((eq) => ({
          ...eq,
          membros: eq.membros.map((m) =>
            m.id === atualizado.id
              ? { ...m, nome: atualizado.nome, funcao: atualizado.funcao, contactoTelefonico: atualizado.contactoTelefonico }
              : m,
          ),
        })),
      ),
    // Um profissional eliminado sai de todas as equipas e da seleção em curso.
    aoEliminar: (profissional) => {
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
    },
  });
  const { setProfissionais, setFuncoes } = gestao;

  // Carrega em paralelo as equipas, os profissionais disponíveis e as
  // funções clínicas. A frota é independente das equipas e não é carregada
  // neste ecrã. Usa allSettled para que a falha de uma chamada não impeça as
  // outras de carregar; a falha em profissionais fica também visível no form.
  useEffect(() => {
    comAtrasoMinimo(
      Promise.allSettled([
        getEquipas()
          .then(setEquipas)
          .catch((erro) => setErroCarga(mensagemErro(erro, 'Tente novamente dentro de momentos.'))),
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
  }, [setProfissionais, setFuncoes, tentativa]);

  const tentarNovamente = () => {
    setCarregando(true);
    setErroCarga(null);
    setTentativa((atual) => atual + 1);
  };

  // Abre o modal em modo "criação": limpa o formulário e o id de edição.
  const abrirNovaEquipa = () => {
    setEquipaEditandoId(null);
    setDadosFormulario(FORMULARIO_EQUIPA_VAZIO);
    setErroEquipa(null);
    gestao.fecharFormularioNovoProfissional();
    gestao.fecharEdicaoProfissional();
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
    gestao.fecharFormularioNovoProfissional();
    gestao.fecharEdicaoProfissional();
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

  // Fecha o modal, exceto enquanto um guardar estiver em curso (evita fechar
  // a meio de um pedido à API).
  const fecharModal = () => {
    if (aGuardar) return;
    setModalAberto(false);
    setErroEquipa(null);
    gestao.fecharFormularioNovoProfissional();
    gestao.fecharEdicaoProfissional();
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

  const { profissionais, funcoes, profissionalParaEliminar } = gestao;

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
            onClick={gestao.abrirNovoProfissionalStandalone}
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
      {gestao.erroAcaoProfissional && <div className="alert alert-danger alert-dismissible" role="alert">{gestao.erroAcaoProfissional}<button type="button" className="btn-close" onClick={() => gestao.setErroAcaoProfissional(null)} aria-label="Fechar" /></div>}

      {/* Grelha de Cartões por Equipa */}
      {erroCarga && (
        <ErroCarregamento titulo="Não foi possível carregar as equipas." detalhe={erroCarga} onTentarNovamente={tentarNovamente} />
      )}
      {!erroCarga && equipas.length === 0 && (
        <div className="alert alert-info">
          Ainda não existem equipas. Usa “Nova Equipa” para criar a primeira.
        </div>
      )}
      <div className="row g-3">
        {equipas.map((equipa) => (
          <div key={equipa.id} className="col-12 col-md-6">
            <CartaoEquipa
              equipa={equipa}
              aApagar={aApagarId === equipa.id}
              onEditar={() => abrirEdicaoEquipa(equipa)}
              onApagar={() => setEquipaParaApagar(equipa)}
            />
          </div>
        ))}
      </div>

      <ProfissionaisInativos
        profissionais={profissionais}
        aReativarId={gestao.aReativarProfissionalId}
        onReativar={gestao.reativar}
      />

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
                        {!gestao.modoCriarProfissional && (
                          <button
                            type="button"
                            className="btn btn-outline-success btn-sm"
                            onClick={() => gestao.setModoCriarProfissional(true)}
                            disabled={aGuardar}
                          >
                            <i className="bi bi-plus-circle me-1"></i>
                            Novo profissional
                          </button>
                        )}
                      </div>
                      {gestao.modoCriarProfissional && (
                        <FormularioNovoProfissional
                          dados={gestao.dadosNovoProfissional}
                          onAlterar={gestao.alterarNovoProfissional}
                          funcoes={funcoes}
                          onPedirNovaFuncao={() => gestao.setModoNovaFuncao('criar')}
                          novaFuncao={gestao.modoNovaFuncao === 'criar' && (
                            <NovaFuncaoInline {...gestao.propsNovaFuncao} className="border rounded p-2 mt-2 bg-white" />
                          )}
                          erro={gestao.erroNovoProfissional}
                          aGuardar={gestao.aGuardarProfissional}
                          onCancelar={gestao.fecharFormularioNovoProfissional}
                          onCriar={gestao.criarProfissionalInline}
                        />
                      )}
                      {profissionais.length > 0 ? (
                        <div className="border rounded p-3 d-flex flex-column gap-2">
                          {profissionais.map((profissional) =>
                            gestao.profissionalEditandoId === profissional.id ? (
                              <EdicaoProfissional
                                key={profissional.id}
                                dados={gestao.dadosEditarProfissional}
                                onAlterar={gestao.alterarEdicaoProfissional}
                                funcoes={funcoes}
                                onPedirNovaFuncao={() => gestao.setModoNovaFuncao('editar')}
                                novaFuncao={gestao.modoNovaFuncao === 'editar' && <NovaFuncaoInline {...gestao.propsNovaFuncao} />}
                                erro={gestao.erroEdicaoProfissional}
                                aGuardar={gestao.aGuardarEdicaoProfissional}
                                onCancelar={gestao.fecharEdicaoProfissional}
                                onGuardar={gestao.guardarEdicaoProfissional}
                              />
                            ) : (
                              <LinhaMembro
                                key={profissional.id}
                                profissional={profissional}
                                selecionado={dadosFormulario.membros.includes(profissional.id)}
                                onAlternar={(selecionado) => alternarMembro(profissional.id, selecionado)}
                                onEditar={() => gestao.abrirEdicaoProfissional(profissional)}
                                onEliminar={() => gestao.setProfissionalParaEliminar(profissional)}
                                onReativar={() => gestao.reativar(profissional)}
                                aEliminar={gestao.aEliminarProfissionalId === profissional.id}
                                aReativar={gestao.aReativarProfissionalId === profissional.id}
                              />
                            ),
                          )}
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

      {gestao.novoProfissionalStandalone && (
        <ModalNovoProfissional
          dados={gestao.dadosNovoProfissional}
          onAlterar={gestao.alterarNovoProfissional}
          funcoes={funcoes}
          novaFuncaoAberta={gestao.modoNovaFuncao === 'criar'}
          novaFuncaoDesignacao={gestao.novaFuncaoDesignacao}
          onAlterarNovaFuncao={gestao.setNovaFuncaoDesignacao}
          onPedirNovaFuncao={() => gestao.setModoNovaFuncao('criar')}
          onAdicionarFuncao={gestao.criarFuncaoInline}
          onCancelarNovaFuncao={gestao.fecharNovaFuncao}
          aGuardarFuncao={gestao.aGuardarFuncao}
          erroNovaFuncao={gestao.erroNovaFuncao}
          erro={gestao.erroNovoProfissional}
          aGuardar={gestao.aGuardarProfissional}
          onFechar={() => gestao.setNovoProfissionalStandalone(false)}
          onCriar={gestao.criarProfissionalInline}
        />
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
              {gestao.erroEliminarProfissional && (
                <div className="alert alert-danger small mt-2 mb-0 py-1">{gestao.erroEliminarProfissional}</div>
              )}
            </>
          )
        }
        aProcessar={
          profissionalParaEliminar !== null && gestao.aEliminarProfissionalId === profissionalParaEliminar.id
        }
        onConfirmar={() => profissionalParaEliminar && gestao.eliminarProfissional(profissionalParaEliminar)}
        onCancelar={gestao.cancelarEliminacao}
      />
    </div>
  );
};

export default EquipasPage;
