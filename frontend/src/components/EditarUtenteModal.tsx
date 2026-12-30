import React, { useState, useEffect } from 'react';
import { Modal, Button, Form } from 'react-bootstrap';
import type { TipoLocal, Utente, VisitaMarcada } from '../types/utente';
import { NIVEIS_PRIORIDADE, NIVEIS_COMPLEXIDADE } from '@/config/niveis';
import type { PrioridadeValor, ComplexidadeValor } from '@/config/niveis';
import { alterarPrioridade, alterarComplexidade, alterarEquipaResponsavel, updateUtente, getUtenteById, ativarUtente, getVisitasMarcadas, inativarUtente } from '../services/utenteService';
import { getNiveisUrgencia, getNiveisComplexidade } from '../services/nivelService';
import { getEquipas } from '../services/equipaService';
import { getUtilizadorAtual } from '../services/authService';
import type { NivelUrgenciaDTO, NivelComplexidadeDTO } from '../types/nivel';
import type { Equipa } from '../types/equipa';
import { formatarData } from '../utils/formatarData';
import { mensagemErro } from '../utils/mensagemErro';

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
}

const TIPOS_LOCAL: TipoLocal[] = ['Domicílio', 'Lar', 'Unidade de Saúde'];

// Modal de edição da ficha de um utente. Permite alterar dados base (nome,
// contacto, morada, notas), e também prioridade, complexidade e equipa
// responsável — estas três últimas têm regras próprias (endpoints e
// histórico auditável dedicados) por serem alterações clinicamente
// relevantes, não apenas dados de contacto. Inclui ainda a transição de
// estado (ativar/inativar o utente), com motivo obrigatório.
const EditarUtenteModal: React.FC<Props> = ({ utente, show, onHide, onGuardar }) => {
  // Inicializa já com a prop `utente`: o DashboardPage e a UtentesPage só
  // montam o componente enquanto o modal está aberto, por isso cada abertura
  // começa com os dados guardados.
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
  // Visitas ainda por fazer: null enquanto não se sabe. Quem desativa o utente
  // tem de saber que são canceladas.
  const [visitasMarcadas, setVisitasMarcadas] = useState<VisitaMarcada[] | null>(null);

  // Carrega os dados de referência (equipas, níveis, perfil do utilizador)
  // uma única vez quando o modal monta — não depende de `utente`, por isso
  // o array de dependências fica vazio.
  useEffect(() => {
    getEquipas().then(setEquipas).catch((erro) => console.error('Falha ao carregar equipas:', erro));
    getNiveisUrgencia().then(setNiveisUrgencia).catch((erro) => console.error('Falha ao carregar níveis de urgência:', erro));
    getNiveisComplexidade().then(setNiveisComplexidade).catch((erro) => console.error('Falha ao carregar níveis de complexidade:', erro));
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

  // Validação de campos obrigatórios antes de guardar; devolve a lista de
  // mensagens de erro a mostrar (lista vazia = formulário válido).
  const validar = (): string[] => {
    const lista: string[] = [];
    if (!rascunho.nome.trim()) lista.push('O nome é obrigatório.');
    if (prioridadeMudou && !motivo.trim()) {
      lista.push('O motivo é obrigatório quando a prioridade muda (RF10).');
    }
    return lista;
  };

  const pedirInativacao = () => {
    setModoTransicaoEstado('inativar');
    setErroTransicao(null);
    setVisitasMarcadas(null);
    getVisitasMarcadas(utente.id)
      .then(setVisitasMarcadas)
      .catch((erro) => setErroTransicao(mensagemErro(erro, 'Não foi possível verificar as visitas marcadas.')));
  };
  const temVisitasMarcadas = modoTransicaoEstado === 'inativar' && !!visitasMarcadas?.length;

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
        : await inativarUtente(utente.id, motivoTransicao, temVisitasMarcadas);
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
        if (!nivel) {
          throw new Error('Os níveis de prioridade ainda estão a carregar. Tenta novamente.');
        }
        await alterarPrioridade(utente.id, nivel.id, motivo);
      }

      if (complexidadeMudou) {
        const nivel = niveisComplexidade.find((n) => n.designacao === rascunho.complexidade);
        if (!nivel) {
          throw new Error('Os níveis de complexidade ainda estão a carregar. Tenta novamente.');
        }
        await alterarComplexidade(utente.id, nivel.id);
      }

      if (equipaMudou && podeEditarEquipa) {
        const equipa = equipas.find((e) => `Equipa ${e.codigo}` === rascunho.equipaResponsavel);
        if (!equipa) {
          throw new Error('As equipas ainda estão a carregar. Tenta novamente.');
        }
        await alterarEquipaResponsavel(utente.id, equipa.id);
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
      setErros([mensagemErro(erro, 'Não foi possível guardar as alterações. Tente novamente.')]);
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <Modal show={show} onHide={onHide}>
      <Modal.Header closeButton>
        <Modal.Title>Editar Utente</Modal.Title>
      </Modal.Header>

      <Modal.Body>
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
              onClick={pedirInativacao}
            >
              Desativar
            </Button>
          )}
        </div>

        {modoTransicaoEstado && (
          <div className="border rounded p-2 mb-3">
            {temVisitasMarcadas && (
              <div className="alert alert-warning small py-2" role="alert">
                <strong>Este utente tem visitas marcadas.</strong> Ao desativar, são canceladas:
                <ul className="mb-0 ps-3">
                  {visitasMarcadas?.map((visita) => (
                    <li key={visita.visita_id}>
                      {formatarData(visita.data)}, Volta #{visita.volta_id}
                      {visita.unica_da_volta && ' (só tem esta visita: a volta também é cancelada)'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Form.Label className="small fw-medium" htmlFor="motivo-transicao">
              Motivo para {modoTransicaoEstado === 'ativar' ? 'ativar' : 'desativar'} o utente
            </Form.Label>
            <Form.Control
              id="motivo-transicao"
              as="textarea"
              rows={2}
              value={motivoTransicao}
              onChange={(e) => setMotivoTransicao(e.target.value)}
              placeholder="Obrigatório"
            />
            {erroTransicao && <div className="text-danger small mt-1">{erroTransicao}</div>}
            <div className="d-flex justify-content-end gap-2 mt-2">
              <Button
                size="sm"
                variant="light"
                onClick={() => { setModoTransicaoEstado(null); setMotivoTransicao(''); setErroTransicao(null); }}
                disabled={aTransitar}
              >
                Voltar atrás
              </Button>
              <Button
                size="sm"
                variant={temVisitasMarcadas ? 'danger' : 'primary'}
                onClick={confirmarTransicaoEstado}
                disabled={aTransitar || (modoTransicaoEstado === 'inativar' && visitasMarcadas === null)}
              >
                {aTransitar ? 'A guardar...' : temVisitasMarcadas ? 'Cancelar visitas e desativar' : 'Confirmar'}
              </Button>
            </div>
          </div>
        )}

        <Form>
          <Form.Group className="mb-3" controlId="editar-nome">
            <Form.Label>Nome</Form.Label>
            <Form.Control
              value={rascunho.nome}
              onChange={(e) => setRascunho({ ...rascunho, nome: e.target.value })}
            />
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-telefone">
            <Form.Label>Telefone</Form.Label>
            <Form.Control
              value={rascunho.telefone}
              onChange={(e) => setRascunho({ ...rascunho, telefone: e.target.value })}
            />
          </Form.Group>

          <hr />

          <Form.Group className="mb-3" controlId="editar-tipo-local">
            <Form.Label>Tipo de Local</Form.Label>
            <Form.Select value={rascunho.tipoLocal} disabled>
              {TIPOS_LOCAL.map((tipo) => (
                <option key={tipo} value={tipo}>{tipo}</option>
              ))}
            </Form.Select>
          </Form.Group>

          {rascunho.tipoLocal !== 'Domicílio' && (
            <Form.Group className="mb-3" controlId="editar-instituicao">
              <Form.Label>Nome da Instituição</Form.Label>
              <Form.Control value={rascunho.nomeInstituicao ?? ''} disabled />
            </Form.Group>
          )}

          <Form.Group className="mb-3" controlId="editar-rua">
            <Form.Label>Rua e Número</Form.Label>
            <Form.Control value={rascunho.ruaNumero} disabled />
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-codigo-postal">
            <Form.Label>Código Postal</Form.Label>
            <Form.Control value={rascunho.codigoPostal} disabled />
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-localidade">
            <Form.Label>Localidade</Form.Label>
            <Form.Control value={rascunho.localidade} disabled />
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-concelho">
            <Form.Label>Concelho</Form.Label>
            <Form.Control value={rascunho.concelho} disabled />
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-cuidador">
            <Form.Label>Cuidador Principal</Form.Label>
            <Form.Control value={rascunho.cuidadorPrincipal} disabled />
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-situacao">
            <Form.Label>Situação Clínica</Form.Label>
            <Form.Control
              as="textarea"
              rows={3}
              value={rascunho.situacaoClinica.join('\n')}
              onChange={(e) => setRascunho({ ...rascunho, situacaoClinica: e.target.value.split('\n') })}
            />
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-notas">
            <Form.Label>Notas</Form.Label>
            <Form.Control
              value={rascunho.notas}
              onChange={(e) => setRascunho({ ...rascunho, notas: e.target.value })}
            />
          </Form.Group>

          <hr />

          <Form.Group className="mb-3" controlId="editar-equipa">
            <Form.Label>Equipa Responsável</Form.Label>
            {podeEditarEquipa ? (
              <Form.Select
                value={rascunho.equipaResponsavel}
                onChange={(e) => setRascunho({ ...rascunho, equipaResponsavel: e.target.value })}
              >
                <option value="">— Selecionar —</option>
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

          <Form.Group className="mb-3" controlId="editar-complexidade">
            <Form.Label>Complexidade</Form.Label>
            <Form.Select
              value={rascunho.complexidade}
              onChange={(e) => setRascunho({ ...rascunho, complexidade: e.target.value as ComplexidadeValor })}
            >
              <option value="">— Selecionar —</option>
              {NIVEIS_COMPLEXIDADE.map((n) => (
                <option key={n.valor} value={n.valor}>{n.label}</option>
              ))}
            </Form.Select>
          </Form.Group>

          <Form.Group className="mb-3" controlId="editar-prioridade">
            <Form.Label>Prioridade</Form.Label>
            <Form.Select
              value={rascunho.prioridade}
              onChange={(e) => setRascunho({ ...rascunho, prioridade: e.target.value as PrioridadeValor })}
            >
              <option value="">— Selecionar —</option>
              {NIVEIS_PRIORIDADE.map((n) => (
                <option key={n.valor} value={n.valor}>{n.label}</option>
              ))}
            </Form.Select>
          </Form.Group>

          {prioridadeMudou && (
            <Form.Group className="mb-3" controlId="editar-motivo-prioridade">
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
        <Button variant="success" onClick={handleGuardar} disabled={aGuardar}>
          {aGuardar ? 'A guardar...' : 'Guardar'}
        </Button>
      </Modal.Footer>
    </Modal>
  );
};

export default EditarUtenteModal;
