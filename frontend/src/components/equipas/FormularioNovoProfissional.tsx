import React from 'react';
import type { FuncaoProfissional } from '../../types/equipa';
import type { DadosFormularioProfissional } from './tipos';

interface Props {
  dados: DadosFormularioProfissional;
  onAlterar: (campo: keyof DadosFormularioProfissional, valor: string) => void;
  funcoes: FuncaoProfissional[];
  onPedirNovaFuncao: () => void;
  // Caixa de criação de função, quando aberta (ver NovaFuncaoInline).
  novaFuncao?: React.ReactNode;
  erro: string | null;
  aGuardar: boolean;
  onCancelar: () => void;
  onCriar: () => void;
}

// Formulário "Novo profissional" dentro do modal de equipa: o profissional
// criado fica logo selecionado como membro da equipa em edição.
const FormularioNovoProfissional: React.FC<Props> = ({
  dados, onAlterar, funcoes, onPedirNovaFuncao, novaFuncao, erro, aGuardar, onCancelar, onCriar,
}) => (
  <div className="border rounded p-3 mb-3 bg-light-subtle">
    <div className="row g-2 align-items-end">
      <div className="col-12 col-md-5">
        <label htmlFor="novo-profissional-nome" className="form-label small text-muted mb-1">
          Nome *
        </label>
        <input
          id="novo-profissional-nome"
          className="form-control form-control-sm"
          value={dados.nome}
          onChange={(evento) => onAlterar('nome', evento.target.value)}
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
            value={dados.funcaoId}
            onChange={(evento) => onAlterar('funcaoId', evento.target.value)}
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
      <div className="col-12 col-md-4">
        <label htmlFor="novo-profissional-contacto" className="form-label small text-muted mb-1">
          Telefone
        </label>
        <input
          id="novo-profissional-contacto"
          className="form-control form-control-sm"
          value={dados.contactoTelefonico}
          onChange={(evento) => onAlterar('contactoTelefonico', evento.target.value)}
        />
      </div>
    </div>
    {novaFuncao}
    {erro && (
      <div className="alert alert-danger small mt-2 mb-0 py-1">{erro}</div>
    )}
    <div className="d-flex justify-content-end gap-2 mt-2">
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
        onClick={onCriar}
        disabled={aGuardar}
      >
        {aGuardar ? 'A criar...' : 'Criar profissional'}
      </button>
    </div>
  </div>
);

export default FormularioNovoProfissional;
