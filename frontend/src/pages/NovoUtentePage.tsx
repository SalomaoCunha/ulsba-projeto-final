import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { createUtente } from '../services/utenteService';
import SeletorLocal, { type SeletorLocalHandle } from '../components/SeletorLocal';

const LABEL_GENERO: Record<string, string> = {
  FEMININO: 'Feminino',
  MASCULINO: 'Masculino',
  OUTRO: 'Outro',
  NAO_INDICADO: 'Prefere não indicar',
};

// Formulário de registo de um novo utente. Para além dos dados pessoais,
// permite escolher um local já existente ou criar um novo local (morada +
// coordenadas no mapa) sem sair desta página — ver SeletorLocal.
const NovoUtentePage: React.FC = () => {
  const navigate = useNavigate();
  const seletorLocalRef = useRef<SeletorLocalHandle>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    numeroUtente: '',
    nome: '',
    genero: 'NAO_INDICADO',
    dataNascimento: '',
    contacto: '',
    situacaoClinica: '',
    notas: '',
  });

  // Atualiza um campo genérico dos dados do utente (inputs/selects/textarea
  // partilham este handler porque o atributo name do elemento coincide com a chave do estado).
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setErro(null);
  };

  // Submissão: primeiro obtém o local (escolhido, ou criado agora pelo
  // SeletorLocal) e só depois cria o utente já associado a esse local — os
  // dois passos são sequenciais porque o utente precisa do ID do local.
  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setAGuardar(true);
    try {
      // null = falta algo no local; a mensagem já aparece no próprio seletor.
      const localId = await seletorLocalRef.current?.resolverLocalId();
      if (localId == null) return;

      await createUtente({
        numeroUtente: formData.numeroUtente,
        nome: formData.nome,
        genero: formData.genero,
        dataNascimento: formData.dataNascimento,
        localId,
        contactoTelefonico: formData.contacto,
        situacaoClinica: formData.situacaoClinica,
        notas: formData.notas,
      });
      navigate('/utentes');
    } catch (erro) {
      console.error('Falha ao criar utente:', erro);
      setErro(
        erro instanceof Error
          ? erro.message
          : 'Não foi possível criar o utente. Confirma os dados e tenta novamente.',
      );
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <div className="h-100 d-flex flex-column">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <div>
          <h1 className="h4 fw-bold text-dark mb-1">Registar Novo Utente</h1>
          <p className="text-muted mb-0 small">Preencha os dados para adicionar um paciente ao sistema</p>
        </div>
        <button
          className="btn btn-outline-secondary d-flex align-items-center gap-2 shadow-sm"
          onClick={() => navigate('/utentes')}
          type="button"
        >
          <i className="bi bi-arrow-left"></i> Voltar à Lista
        </button>
      </div>

      <div className="card shadow-sm border-0 flex-grow-1 bg-white p-4 overflow-auto">
        <form onSubmit={handleGuardar}>
          <h5 className="fw-bold text-dark mb-4"><i className="bi bi-person-lines-fill me-2"></i>Dados do Paciente</h5>

          {erro && <div className="alert alert-danger">{erro}</div>}

          <div className="row g-4 mb-4" style={{ maxWidth: '800px' }}>
            <div className="col-12 col-md-4">
              <label className="form-label text-muted small fw-medium">N.º de Utente *</label>
              <input
                type="text"
                className="form-control bg-light"
                name="numeroUtente"
                value={formData.numeroUtente}
                onChange={handleChange}
                placeholder="Ex: 12575"
                required
              />
            </div>
            <div className="col-12 col-md-8">
              <label className="form-label text-muted small fw-medium">Nome Completo *</label>
              <input
                type="text"
                className="form-control bg-light"
                name="nome"
                value={formData.nome}
                onChange={handleChange}
                placeholder="Ex: Manuel Joaquim..."
                required
              />
            </div>

            <div className="col-12 col-md-4">
              <label className="form-label text-muted small fw-medium">Género *</label>
              <select
                className="form-select bg-light"
                name="genero"
                value={formData.genero}
                onChange={handleChange}
                required
              >
                {Object.entries(LABEL_GENERO).map(([valor, label]) => (
                  <option key={valor} value={valor}>{label}</option>
                ))}
              </select>
            </div>
            <div className="col-12 col-md-4">
              <label className="form-label text-muted small fw-medium">Data de Nascimento *</label>
              <input
                type="date"
                className="form-control bg-light"
                name="dataNascimento"
                value={formData.dataNascimento}
                onChange={handleChange}
                required
              />
            </div>
            <div className="col-12 col-md-4">
              <label className="form-label text-muted small fw-medium">Contacto Telefónico</label>
              <input
                type="text"
                className="form-control bg-light"
                name="contacto"
                value={formData.contacto}
                onChange={handleChange}
                placeholder="Ex: 912 345 678"
              />
            </div>

            <div className="col-12">
              <SeletorLocal ref={seletorLocalRef} desativado={aGuardar} />
            </div>

            <div className="col-12">
              <label className="form-label text-muted small fw-medium">Situação Clínica</label>
              <textarea
                className="form-control bg-light"
                name="situacaoClinica"
                rows={3}
                value={formData.situacaoClinica}
                onChange={handleChange}
                placeholder="Resumo da situação clínica do utente"
              />
            </div>

            <div className="col-12">
              <label className="form-label text-muted small fw-medium">Notas</label>
              <textarea
                className="form-control bg-light"
                name="notas"
                rows={2}
                value={formData.notas}
                onChange={handleChange}
                placeholder="Notas adicionais"
              />
            </div>
          </div>

          <hr className="text-muted opacity-25 mb-4" />

          <div className="d-flex justify-content-end gap-2">
            <button
              type="button"
              className="btn btn-light border text-dark"
              onClick={() => navigate('/utentes')}
              disabled={aGuardar}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-success px-4 shadow-sm" disabled={aGuardar}>
              <i className="bi bi-save me-2"></i> {aGuardar ? 'A guardar...' : 'Guardar Utente'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default NovoUtentePage;
