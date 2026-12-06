import React, { useState, useEffect, useRef } from 'react';
import { Modal, Button, Form } from 'react-bootstrap';
import type { Utente } from '../types/utente';
import { NIVEIS_PRIORIDADE, NIVEIS_COMPLEXIDADE } from '@/config/niveis';
import type { PrioridadeValor, ComplexidadeValor } from '@/config/niveis';
import { alterarPrioridade, alterarComplexidade, alterarEquipaResponsavel, updateUtente, getUtenteById, ativarUtente, inativarUtente, mudarLocalUtente, definirCuidadorPrincipal } from '../services/utenteService';
import CorrigirLocalForm from './CorrigirLocalForm';
import SeletorLocal, { type SeletorLocalHandle } from './SeletorLocal';
import { getNiveisUrgencia, getNiveisComplexidade } from '../services/nivelService';
import { getEquipas } from '../services/equipaService';
import { getUtilizadorAtual } from '../services/authService';
import type { NivelUrgenciaDTO, NivelComplexidadeDTO } from '../types/nivel';
import type { Equipa } from '../types/equipa';

interface Props {
  // Utente a editar (fonte da verdade para inicializar o rascunho local).
  utente: Utente | null;
  // Controla a visibilidade do modal.
  show: boolean;
  // Chamado ao fechar o modal sem guardar (botão de fecho, Cancelar).
  onHide: () => void;
  // Chamado com o utente já atualizado depois de gravar com sucesso (dados
  // base + eventuais alterações de prioridade/complexidade/equipa/estado).
  onGuardar: (utenteAtualizado: Utente) => void;
  // Chamado logo que a morada é mudada (já gravada na BD), para a página
  // atualizar a lista sem esperar pelo "Guardar" — o modal continua aberto.
  onMoradaAlterada?: (utenteAtualizado: Utente) => void;
}

// Modal de edição da ficha de um utente. Permite alterar dados base (nome,
// contacto, situação clínica, notas), e também prioridade, complexidade e equipa
// responsável — estas três últimas têm regras próprias (endpoints e
// histórico auditável dedicados) por serem alterações clinicamente
// relevantes, não apenas dados de contacto. Inclui ainda a transição de
// estado (ativar/inativar o utente), com motivo obrigatório.
const EditarUtenteModal: React.FC<Props> = ({ utente, show, onHide, onGuardar, onMoradaAlterada }) => {
  // Inicializa já com a prop `utente` — o componente é remontado (via `key`
  // no DashboardPage/UtentesPage) sempre que o utente a editar muda, por
  // isso não precisamos de useEffect para "sincronizar" isto.
  const [rascunho, setRascunho] = useState<Utente | null>(utente);
  // Motivo da alteração de prioridade (obrigatório pela regra RF10 — ver `validar`).
  const [motivo, setMotivo] = useState('');
  const [erros, setErros] = useState<string[]>([]);
  const [aGuardar, setAGuardar] = useState(false);

  // Dados de referência carregados do backend para popular os selects
  // (equipas, níveis de urgência/complexidade) e para saber se o
  // utilizador autenticado é Coordenador.
  const [equipas, setEquipas] = useState<Equipa[]>([]);
  const [niveisUrgencia, setNiveisUrgencia] = useState<NivelUrgenciaDTO[]>([]);
  const [niveisComplexidade, setNiveisComplexidade] = useState<NivelComplexidadeDTO[]>([]);
  // Só o perfil COORDENADOR pode reatribuir a equipa responsável; outros
  // perfis veem o campo em modo só-leitura (ver `podeEditarEquipa` abaixo).
  const [podeEditarEquipa, setPodeEditarEquipa] = useState(false);

  // Estado do fluxo de ativar/inativar o utente — é um mini-formulário
  // separado (motivo + confirmação) que aparece dentro do próprio modal.
  const [modoTransicaoEstado, setModoTransicaoEstado] = useState<'ativar' | 'inativar' | null>(null);
  const [motivoTransicao, setMotivoTransicao] = useState('');
  const [aTransitar, setATransitar] = useState(false);
  const [erroTransicao, setErroTransicao] = useState<string | null>(null);

  // Fluxo "Mudar morada": mostra o SeletorLocal (escolher/criar local) dentro
  // do modal e grava logo com PUT /utentes/{id}/local, à parte do "Guardar".
  const seletorLocalRef = useRef<SeletorLocalHandle>(null);
  const [aMudarMorada, setAMudarMorada] = useState(false);
  const [aGuardarMorada, setAGuardarMorada] = useState(false);
  const [erroMorada, setErroMorada] = useState<string | null>(null);
  const [moradaAtualizada, setMoradaAtualizada] = useState(false);
  // RF06: corrigir a morada do próprio local (afeta todos os utentes dele).
  const [aCorrigirLocal, setACorrigirLocal] = useState(false);
  // M7: aviso se as listas de referência (equipas/níveis) não carregarem.
  const [erroReferencias, setErroReferencias] = useState<string | null>(null);

  // Carrega os dados de referência (equipas, níveis, perfil do utilizador)
  // uma única vez quando o modal monta — não depende de `utente`, por isso
  // o array de dependências fica vazio.
  useEffect(() => {
    const falhou = (erro: unknown) => {
      console.error('Falha ao carregar dados de referência:', erro);
      setErroReferencias('Não foi possível carregar equipas/níveis: alterar prioridade, complexidade ou equipa pode não funcionar. Fecha e volta a abrir.');
    };
    getEquipas().then(setEquipas).catch(falhou);
    getNiveisUrgencia().then(setNiveisUrgencia).catch(falhou);
    getNiveisComplexidade().then(setNiveisComplexidade).catch(falhou);
    getUtilizadorAtual()
      .then((u) => setPodeEditarEquipa(u.perfil === 'COORDENADOR'))
      .catch((erro) => console.error('Falha ao carregar utilizador autenticado:', erro));
  }, []);

  if (!rascunho || !utente) return null;

  // Flags usadas tanto para decidir que pedidos extra fazer ao guardar
  // (alterarPrioridade/alterarComplexidade/alterarEquipaResponsavel) como
  // para mostrar/esconder campos condicionais no formulário (ex.: motivo).
  const prioridadeMudou = rascunho.prioridade !== utente.prioridade;
  const complexidadeMudou = rascunho.complexidade !== utente.complexidade;
  const equipaMudou = rascunho.equipaResponsavel !== utente.equipaResponsavel;
  const cuidadorMudou =
    rascunho.cuidadorPrincipal !== utente.cuidadorPrincipal ||
    rascunho.cuidadorParentesco !== utente.cuidadorParentesco ||
    rascunho.cuidadorContacto !== utente.cuidadorContacto;

  // Validação de campos obrigatórios antes de guardar; devolve a lista de
  // mensagens de erro a mostrar (lista vazia = formulário válido).
  const validar = (): string[] => {
    const lista: string[] = [];
    // Só o nome é obrigatório — o telefone é opcional (como no "Novo utente"
    // e no backend). Antes também se exigiam telefone e morada, o que
    // impedia editar QUALQUER campo de utentes sem telefone/código postal.
    if (!rascunho.nome.trim()) lista.push('O nome é obrigatório.');
    if (!rascunho.cuidadorPrincipal.trim() && (rascunho.cuidadorParentesco.trim() || rascunho.cuidadorContacto.trim())) {
      lista.push('Indica o nome do cuidador principal (ou apaga também o parentesco e o contacto).');
    }
    if (prioridadeMudou && !motivo.trim()) {
      lista.push('O motivo é obrigatório quando a prioridade muda (RF10).');
    }
    return lista;
  };

  // Confirma a ativação/inativação do utente (fluxo separado do "Guardar"
  // principal, com o seu próprio motivo obrigatório e endpoint dedicado).
  const confirmarTransicaoEstado = async () => {
    if (!motivoTransicao.trim()) {
      setErroTransicao('O motivo é obrigatório.');
      return;
    }
    setATransitar(true);
    setErroTransicao(null);
    try {
      const atualizado = modoTransicaoEstado === 'ativar'
        ? await ativarUtente(utente.id, motivoTransicao)
        : await inativarUtente(utente.id, motivoTransicao);
      setRascunho(atualizado);
      setModoTransicaoEstado(null);
      setMotivoTransicao('');
      onGuardar(atualizado);
    } catch (erro) {
      setErroTransicao(erro instanceof Error ? erro.message : 'Não foi possível alterar o estado.');
    } finally {
      setATransitar(false);
    }
  };

  // Grava a nova morada: obtém o local (escolhido, ou criado agora pelo
  // seletor) e associa-o ao utente. Só os campos de morada passam para o
  // rascunho — o resto do que o utilizador está a editar não se perde.
  const guardarMorada = async () => {
    setErroMorada(null);
    setAGuardarMorada(true);
    try {
      const localId = await seletorLocalRef.current?.resolverLocalId();
      if (localId == null) return; // a mensagem já aparece no seletor
      const atualizado = await mudarLocalUtente(utente.id, localId);
      setRascunho((atual) => atual && {
        ...atual,
        tipoLocal: atualizado.tipoLocal,
        tipoLocalCodigo: atualizado.tipoLocalCodigo,
        localId: atualizado.localId,
        nomeInstituicao: atualizado.nomeInstituicao,
        ruaNumero: atualizado.ruaNumero,
        codigoPostal: atualizado.codigoPostal,
        localidade: atualizado.localidade,
        concelho: atualizado.concelho,
        lat: atualizado.lat,
        lng: atualizado.lng,
      });
      setAMudarMorada(false);
      setMoradaAtualizada(true);
      onMoradaAlterada?.(atualizado);
    } catch (erro) {
      // Ex.: 409 do backend quando o utente tem visitas planeadas na morada antiga.
      setErroMorada(erro instanceof Error ? erro.message : 'Não foi possível mudar a morada.');
    } finally {
      setAGuardarMorada(false);
    }
  };

  // Handler principal do botão "Guardar": valida, grava os dados base e,
  // só para os campos que realmente mudaram, chama os endpoints próprios
  // de prioridade/complexidade/equipa (cada um gera o seu próprio histórico
  // auditável no backend).
  const handleGuardar = async () => {
    const errosEncontrados = validar();
    if (errosEncontrados.length > 0) {
      setErros(errosEncontrados);
      return;
    }

    setAGuardar(true);
    try {
      // Dados base (nome, contacto, notas...) vão sempre pelo PUT normal.
      let utenteFinal = await updateUtente(rascunho);

      // Prioridade, complexidade e equipa têm endpoints próprios, porque
      // cada um gera o seu próprio histórico auditável — só se chamam
      // quando o valor realmente mudou.
      if (prioridadeMudou) {
        const nivel = niveisUrgencia.find((n) => n.designacao === rascunho.prioridade);
        if (!nivel) throw new Error('Nível de prioridade não encontrado — fecha e volta a abrir a ficha.');
        await alterarPrioridade(utente.id, nivel.id, motivo);
      }

      if (complexidadeMudou) {
        const nivel = niveisComplexidade.find((n) => n.designacao === rascunho.complexidade);
        if (!nivel) throw new Error('Nível de complexidade não encontrado — fecha e volta a abrir a ficha.');
        await alterarComplexidade(utente.id, nivel.id);
      }

      if (equipaMudou && podeEditarEquipa) {
        const equipa = equipas.find((e) => `Equipa ${e.codigo}` === rascunho.equipaResponsavel);
        if (!equipa) throw new Error('Equipa não encontrada — fecha e volta a abrir a ficha.');
        await alterarEquipaResponsavel(utente.id, equipa.id);
      }

      if (cuidadorMudou) {
        utenteFinal = await definirCuidadorPrincipal(utente.id, {
          nome: rascunho.cuidadorPrincipal,
          parentesco: rascunho.cuidadorParentesco,
          contacto: rascunho.cuidadorContacto,
        });
      }

      // Depois de todas as alterações gravadas, relê o utente para o ecrã
      // mostrar o estado real e atualizado da BD (prioridade/complexidade/
      // equipa só se refletem aqui depois dos POSTs acima).
      if (prioridadeMudou || complexidadeMudou || equipaMudou) {
        utenteFinal = await getUtenteById(String(utente.id));
      }

      onGuardar(utenteFinal);
    } catch (erro) {
      console.error('Falha ao guardar utente:', erro);
      // Mostra a mensagem do backend (ex.: "Nível de urgência inválido.")
      // em vez de uma genérica, para o utilizador saber o que corrigir.
      setErros([erro instanceof Error ? erro.message : 'Não foi possível guardar as alterações. Tenta novamente.']);
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <Modal show={show} onHide={onHide} size={aMudarMorada || aCorrigirLocal ? 'lg' : undefined}>
      <Modal.Header closeButton>
        <Modal.Title>Editar Utente</Modal.Title>
      </Modal.Header>

      <Modal.Body>
        {erroReferencias && <div className="alert alert-warning small">{erroReferencias}</div>}
        {erros.length > 0 && (
          <div className="alert alert-danger">
            {erros.map((erro, idx) => <div key={idx}>{erro}</div>)}
          </div>
        )}

        <div className="d-flex justify-content-between align-items-center border rounded p-2 mb-3 bg-light">
          <div>
            <span className="text-muted small me-2">Estado atual:</span>
            <span className="fw-medium">{rascunho.estado}</span>
          </div>
          {rascunho.estado !== 'Ativo' && (
            <Button
              size="sm"
              variant="outline-success"
              onClick={() => { setModoTransicaoEstado('ativar'); setErroTransicao(null); }}
            >
              Ativar
            </Button>
          )}
          {rascunho.estado === 'Ativo' && (
            <Button
              size="sm"
              variant="outline-danger"
              onClick={() => { setModoTransicaoEstado('inativar'); setErroTransicao(null); }}
            >
              Desativar
            </Button>
          )}
        </div>

        {modoTransicaoEstado && (
          <div className="border rounded p-2 mb-3">
            <Form.Label className="small fw-medium">
              Motivo para {modoTransicaoEstado === 'ativar' ? 'ativar' : 'desativar'} o utente
            </Form.Label>
            <Form.Control
              as="textarea"
              rows={2}
              value={motivoTransicao}
              onChange={(e) => setMotivoTransicao(e.target.value)}
              placeholder="Obrigatório"
            />
            {modoTransicaoEstado === 'inativar' && (
              <div className="small text-muted mt-1">
                As visitas pendentes e planeadas deste utente serão canceladas (e uma volta confirmada que fique sem
                visitas também). Não é possível inativar com uma visita em curso.
              </div>
            )}
            {erroTransicao && <div className="text-danger small mt-1">{erroTransicao}</div>}
            <div className="d-flex justify-content-end gap-2 mt-2">
              <Button
                size="sm"
                variant="light"
                onClick={() => { setModoTransicaoEstado(null); setMotivoTransicao(''); setErroTransicao(null); }}
                disabled={aTransitar}
              >
                Cancelar
              </Button>
              <Button size="sm" variant="primary" onClick={confirmarTransicaoEstado} disabled={aTransitar}>
                {aTransitar ? 'A guardar...' : 'Confirmar'}
              </Button>
            </div>
          </div>
        )}

        <Form>
          <Form.Group className="mb-3">
            <Form.Label>Nome</Form.Label>
            <Form.Control
              value={rascunho.nome}
              onChange={(e) => setRascunho({ ...rascunho, nome: e.target.value })}
            />
          </Form.Group>

          <Form.Group className="mb-3">
            <Form.Label>Telefone</Form.Label>
            <Form.Control
              value={rascunho.telefone}
              onChange={(e) => setRascunho({ ...rascunho, telefone: e.target.value })}
            />
          </Form.Group>

          <Form.Group className="mb-3">
            <Form.Label>Cuidador principal</Form.Label>
            <div className="row g-2">
              <div className="col-12 col-md-5">
                <Form.Control placeholder="Nome" aria-label="Nome do cuidador" value={rascunho.cuidadorPrincipal}
                  onChange={(e) => setRascunho({ ...rascunho, cuidadorPrincipal: e.target.value })} />
              </div>
              <div className="col-6 col-md-3">
                <Form.Control placeholder="Parentesco" aria-label="Parentesco do cuidador" value={rascunho.cuidadorParentesco}
                  onChange={(e) => setRascunho({ ...rascunho, cuidadorParentesco: e.target.value })} />
              </div>
              <div className="col-6 col-md-4">
                <Form.Control placeholder="Contacto" aria-label="Contacto do cuidador" value={rascunho.cuidadorContacto}
                  onChange={(e) => setRascunho({ ...rascunho, cuidadorContacto: e.target.value })} />
              </div>
            </div>
            <Form.Text className="text-muted">Apaga o nome para remover o cuidador.</Form.Text>
          </Form.Group>

          <hr />

          {/* A morada pertence ao `local` (que pode ser partilhado por vários
              utentes, ex.: um lar), por isso não se edita aqui campo a campo:
              "Mudar morada" associa o utente a outro local (existente ou novo).
              O cuidador ainda não tem endpoint para ser alterado. */}
          <div className="border rounded p-2 mb-3 bg-light">
            <div className="d-flex justify-content-between align-items-center mb-1">
              <span className="small text-muted">Morada{rascunho.tipoLocal ? ` · ${rascunho.tipoLocal}` : ''}</span>
              {!aMudarMorada && !aCorrigirLocal && (
                <div className="d-flex gap-1">
                {rascunho.localId !== null && (
                  <Button size="sm" variant="outline-secondary" disabled={aGuardar}
                    onClick={() => { setACorrigirLocal(true); setMoradaAtualizada(false); }}>
                    <i className="bi bi-pencil me-1"></i>Corrigir morada
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline-primary"
                  onClick={() => { setAMudarMorada(true); setErroMorada(null); setMoradaAtualizada(false); }}
                  disabled={aGuardar}
                >
                  <i className="bi bi-geo-alt me-1"></i>Mudar morada
                </Button>
                </div>
              )}
            </div>
            <div className="small">
              <div>
                <span className="text-muted">Morada: </span>
                {[rascunho.ruaNumero, [rascunho.codigoPostal, rascunho.localidade].filter(Boolean).join(' ')]
                  .filter(Boolean)
                  .join(', ') || '—'}
              </div>
              <div>
                <span className="text-muted">Concelho: </span>
                {rascunho.concelho || '—'}
              </div>
            </div>
            {moradaAtualizada && (
              <div className="text-success small mt-1">
                <i className="bi bi-check-circle me-1"></i>Morada atualizada.
              </div>
            )}
          </div>

          {aCorrigirLocal && rascunho.localId !== null && (
            <div className="border rounded p-3 mb-3">
              <h6 className="fw-bold mb-2">Corrigir morada do local</h6>
              <CorrigirLocalForm
                localId={rascunho.localId}
                onCancelar={() => setACorrigirLocal(false)}
                onGuardado={async () => {
                  const atualizado = await getUtenteById(String(utente.id));
                  setRascunho((atual) => atual && {
                    ...atual,
                    tipoLocal: atualizado.tipoLocal, tipoLocalCodigo: atualizado.tipoLocalCodigo,
                    nomeInstituicao: atualizado.nomeInstituicao, ruaNumero: atualizado.ruaNumero,
                    codigoPostal: atualizado.codigoPostal, localidade: atualizado.localidade,
                    concelho: atualizado.concelho, lat: atualizado.lat, lng: atualizado.lng,
                  });
                  setACorrigirLocal(false);
                  setMoradaAtualizada(true);
                  onMoradaAlterada?.(atualizado);
                }}
              />
            </div>
          )}

          {aMudarMorada && (
            <div className="border rounded p-3 mb-3">
              <h6 className="fw-bold mb-2">Nova morada</h6>
              <p className="small text-muted">
                Escolhe o local para onde o utente mudou, ou cria um novo. A morada
                antiga não é apagada (pode ser de outros utentes, ex.: um lar).
              </p>
              <SeletorLocal ref={seletorLocalRef} desativado={aGuardarMorada} />
              {erroMorada && <div className="alert alert-danger small mt-2 mb-0" role="alert">{erroMorada}</div>}
              <div className="d-flex justify-content-end gap-2 mt-3">
                <Button
                  size="sm"
                  variant="light"
                  onClick={() => { setAMudarMorada(false); setErroMorada(null); }}
                  disabled={aGuardarMorada}
                >
                  Cancelar
                </Button>
                <Button size="sm" variant="primary" onClick={guardarMorada} disabled={aGuardarMorada}>
                  {aGuardarMorada ? 'A guardar...' : 'Guardar nova morada'}
                </Button>
              </div>
            </div>
          )}

          <Form.Group className="mb-3">
            <Form.Label>Situação Clínica</Form.Label>
            <Form.Control
              as="textarea"
              rows={3}
              value={rascunho.situacaoClinica.join('\n')}
              onChange={(e) => setRascunho({ ...rascunho, situacaoClinica: e.target.value.split('\n') })}
            />
          </Form.Group>

          <Form.Group className="mb-3">
            <Form.Label>Notas</Form.Label>
            <Form.Control
              value={rascunho.notas}
              onChange={(e) => setRascunho({ ...rascunho, notas: e.target.value })}
            />
          </Form.Group>

          <hr />

          <Form.Group className="mb-3">
            <Form.Label>Equipa Responsável</Form.Label>
            {podeEditarEquipa ? (
              <Form.Select
                value={rascunho.equipaResponsavel}
                onChange={(e) => setRascunho({ ...rascunho, equipaResponsavel: e.target.value })}
              >
                <option value="" disabled>Sem equipa atribuída</option>
                {equipas.map((eq) => (
                  <option key={eq.id} value={`Equipa ${eq.codigo}`}>{`Equipa ${eq.codigo}`}</option>
                ))}
              </Form.Select>
            ) : (
              <Form.Control value={rascunho.equipaResponsavel} disabled />
            )}
            {!podeEditarEquipa && (
              <Form.Text className="text-muted">Só o Coordenador pode atribuir a equipa.</Form.Text>
            )}
          </Form.Group>

          <Form.Group className="mb-3">
            <Form.Label>Complexidade</Form.Label>
            <Form.Select
              value={rascunho.complexidade}
              onChange={(e) => setRascunho({ ...rascunho, complexidade: e.target.value as ComplexidadeValor })}
            >
              <option value="" disabled>Sem avaliação de complexidade</option>
              {NIVEIS_COMPLEXIDADE.map((n) => (
                <option key={n.valor} value={n.valor}>{n.label}</option>
              ))}
            </Form.Select>
          </Form.Group>

          <Form.Group className="mb-3">
            <Form.Label>Prioridade</Form.Label>
            <Form.Select
              value={rascunho.prioridade}
              onChange={(e) => setRascunho({ ...rascunho, prioridade: e.target.value as PrioridadeValor })}
            >
              <option value="" disabled>Sem triagem</option>
              {NIVEIS_PRIORIDADE.map((n) => (
                <option key={n.valor} value={n.valor}>{n.label}</option>
              ))}
            </Form.Select>
          </Form.Group>

          {prioridadeMudou && (
            <Form.Group className="mb-3">
              <Form.Label>Motivo da Alteração de Prioridade</Form.Label>
              <Form.Control
                as="textarea"
                rows={2}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Obrigatório: porque é que a prioridade mudou?"
              />
            </Form.Group>
          )}
        </Form>
      </Modal.Body>

      <Modal.Footer>
        <Button variant="light" onClick={onHide} disabled={aGuardar}>Cancelar</Button>
        <Button variant="success" onClick={handleGuardar} disabled={aGuardar || aGuardarMorada}>
          {aGuardar ? 'A guardar...' : 'Guardar'}
        </Button>
      </Modal.Footer>
    </Modal>
  );
};

export default EditarUtenteModal;
