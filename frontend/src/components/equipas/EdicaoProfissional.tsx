import React from 'react';
import type { FuncaoProfissional } from '../../types/equipa';
import type { DadosFormularioProfissional } from './tipos';

interface Props {
  dados: DadosFormularioProfissional;
  onAlterar: (campo: keyof DadosFormularioProfissional, valor: string) => void;
  funcoes: FuncaoProfissional[];
  onPedirNovaFuncao: () => void;
  novaFuncao?: React.ReactNode;
  erro: string | null;
  aGuardar: boolean;
  onCancelar: () => void;
  onGuardar: () => void;
}

// Edição inline de um profissional (nome, função, telefone), mostrada no
// lugar da sua linha na lista de membros do modal de equipa.
const EdicaoProfissional: React.FC<Props> = ({
  dados, onAlterar, funcoes, onPedirNovaFuncao, novaFuncao, erro, aGuardar, onCancelar, onGuardar,
}) => (
  <div className="row g-2 align-items-end">
    <div className="col-12 col-md-5">
      <input
        className="form-control form-control-sm"
        value={dados.nome}
        onChange={(evento) => onAlterar('nome', evento.target.value)}
        aria-label="Nome do profissional"
      />
    </div>
    <div className="col-12 col-md-3">
      <div className="d-flex gap-1">
        <select
          className="form-select form-select-sm"
          value={dados.funcaoId}
          onChange={(evento) => onAlterar('funcaoId', evento.target.value)}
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
          onClick={onPedirNovaFuncao}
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
        value={dados.contactoTelefonico}
        onChange={(evento) => onAlterar('contactoTelefonico', evento.target.value)}
        placeholder="Telefone"
        aria-label="Telefone do profissional"
      />
    </div>
    {novaFuncao && <div className="col-12">{novaFuncao}</div>}
    {erro && (
      <div className="col-12">
        <div className="alert alert-danger small mb-0 py-1">{erro}</div>
      </div>
    )}
    <div className="col-12 d-flex justify-content-end gap-2">
      <button
        type="button"
        className="btn btn-sm btn-outline-secondary"
        onClick={onCancelar}
        disabled={aGuardar}
      >
        Cancelar
      </button>
      <button
        type="button"
        className="btn btn-sm btn-success"
        onClick={onGuardar}
        disabled={aGuardar}
      >
        {aGuardar ? 'A guardar...' : 'Guardar'}
      </button>
    </div>
  </div>
);

export default EdicaoProfissional;
