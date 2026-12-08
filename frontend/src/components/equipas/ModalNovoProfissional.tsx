import React from 'react';
import type { FuncaoProfissional } from '../../types/equipa';
import type { DadosFormularioProfissional } from './tipos';

interface Props {
  dados: DadosFormularioProfissional;
  onAlterar: (campo: keyof DadosFormularioProfissional, valor: string) => void;
  funcoes: FuncaoProfissional[];
  // Criação de nova função clínica (mesmo estado do formulário inline).
  novaFuncaoAberta: boolean;
  novaFuncaoDesignacao: string;
  onAlterarNovaFuncao: (valor: string) => void;
  onPedirNovaFuncao: () => void;
  onAdicionarFuncao: () => void;
  onCancelarNovaFuncao: () => void;
  aGuardarFuncao: boolean;
  erroNovaFuncao: string | null;
  erro: string | null;
  aGuardar: boolean;
  onFechar: () => void;
  onCriar: () => void;
}

// Modal "Novo profissional" aberto pelo botão do cabeçalho da página
// (fora do modal de equipa): cria o profissional sem o associar a nenhuma equipa.
const ModalNovoProfissional: React.FC<Props> = ({
  dados, onAlterar, funcoes,
  novaFuncaoAberta, novaFuncaoDesignacao, onAlterarNovaFuncao, onPedirNovaFuncao,
  onAdicionarFuncao, onCancelarNovaFuncao, aGuardarFuncao, erroNovaFuncao,
  erro, aGuardar, onFechar, onCriar,
}) => (
  <div className="modal d-block" role="dialog" aria-modal="true" aria-labelledby="novo-profissional-titulo" style={{ backgroundColor: 'rgba(0,0,0,.5)', zIndex: 1060 }}>
    <div className="modal-dialog modal-dialog-centered">
      <div className="modal-content">
        <div className="modal-header">
          <h2 id="novo-profissional-titulo" className="modal-title fs-5">Novo profissional</h2>
          <button type="button" className="btn-close" onClick={onFechar} aria-label="Fechar" />
        </div>
        <div className="modal-body">
          <label className="form-label" htmlFor="profissional-standalone-nome">Nome *</label>
          <input id="profissional-standalone-nome" className="form-control mb-3" value={dados.nome} onChange={(e) => onAlterar('nome', e.target.value)} autoFocus />
          <label className="form-label" htmlFor="profissional-standalone-funcao">Função clínica *</label>
          <div className="input-group mb-3">
            <select id="profissional-standalone-funcao" className="form-select" value={dados.funcaoId} onChange={(e) => onAlterar('funcaoId', e.target.value)}>
              <option value="">Selecionar...</option>
              {funcoes.map((funcao) => <option key={funcao.id} value={funcao.id}>{funcao.designacao}</option>)}
            </select>
            <button type="button" className="btn btn-outline-secondary" onClick={onPedirNovaFuncao} aria-label="Criar nova função clínica" title="Criar nova função clínica"><i className="bi bi-plus-lg" /></button>
          </div>
          {novaFuncaoAberta && (
            <div className="input-group mb-3">
              <input className="form-control" value={novaFuncaoDesignacao} onChange={(e) => onAlterarNovaFuncao(e.target.value)} placeholder="Nova função clínica" aria-label="Designação da nova função" />
              <button type="button" className="btn btn-success" onClick={onAdicionarFuncao} disabled={aGuardarFuncao}>Adicionar</button>
              <button type="button" className="btn btn-outline-secondary" onClick={onCancelarNovaFuncao} disabled={aGuardarFuncao}>Cancelar</button>
            </div>
          )}
          {erroNovaFuncao && <div className="text-danger small mb-2">{erroNovaFuncao}</div>}
          <label className="form-label" htmlFor="profissional-standalone-contacto">Telefone</label>
          <input id="profissional-standalone-contacto" className="form-control" value={dados.contactoTelefonico} onChange={(e) => onAlterar('contactoTelefonico', e.target.value)} />
          {erro && <div className="alert alert-danger small mt-3 mb-0">{erro}</div>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-outline-secondary" onClick={onFechar} disabled={aGuardar}>Cancelar</button>
          <button type="button" className="btn btn-success" onClick={onCriar} disabled={aGuardar}>{aGuardar ? 'A criar...' : 'Criar profissional'}</button>
        </div>
      </div>
    </div>
  </div>
);

export default ModalNovoProfissional;
