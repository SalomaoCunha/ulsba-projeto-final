import React from 'react';
import type { Utente } from '../types/utente';
import { getNivelComplexidade } from '@/config/niveis';
import { formatarData } from '../utils/formatarData';

interface Props {
  // Utente a mostrar; null mostra apenas o estado vazio ("Selecione um utente...").
  utente: Utente | null;
  // Chamado ao clicar no botão de editar (lápis) no cabeçalho do cartão.
  onEditar: () => void;
}

// Junta os campos de endereço num único texto de morada para apresentação.
// Junta só as partes que existem (sem vírgulas/parênteses soltos quando
// falta, p.ex., o código postal).
const formatarMorada = (utente: Utente) => {
  const linha = [utente.ruaNumero, [utente.codigoPostal, utente.localidade].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');
  return utente.concelho ? `${linha} (${utente.concelho})` : linha;
};

// Cuidador com parentesco e contacto, quando existirem.
const formatarCuidador = (utente: Utente) => {
  if (!utente.cuidadorPrincipal) return '';
  const extra = [utente.cuidadorParentesco, utente.cuidadorContacto].filter(Boolean).join(' · ');
  return extra ? `${utente.cuidadorPrincipal} (${extra})` : utente.cuidadorPrincipal;
};

// Cartão com a ficha detalhada de um utente (dados pessoais, morada, situação
// clínica, notas, etc.). É reutilizado tanto no Dashboard como dentro do
// VerUtenteModal — por isso não sabe nada sobre modais, só mostra dados e
// delega a edição via `onEditar`.
const FichaUtenteCard: React.FC<Props> = ({ utente, onEditar }) => {
  // Se não houver utente selecionado, mostra um ecrã vazio
  if (!utente) {
    return (
      <div className="card shadow-sm border-0 h-100 bg-light d-flex align-items-center justify-content-center">
        <p className="text-muted">Selecione um utente para ver os detalhes.</p>
      </div>
    );
  }

  const nivelComplexidade = getNivelComplexidade(utente.complexidade);

  return (
    <div className="card shadow-sm border-0 h-100 d-flex flex-column" style={{ minHeight: 0, maxHeight: '100%' }}>
      {/* Cabeçalho */}
      <div className="card-header bg-white border-bottom-0 pt-3 pb-2 d-flex flex-wrap justify-content-between align-items-center gap-2 flex-shrink-0">
        <h6 className="fw-bold mb-0 text-dark text-nowrap">Ficha do Utente</h6>
        <div className="d-flex align-items-center gap-2 flex-wrap">
          {nivelComplexidade && (
            <span
              className="ulsba-pill"
              style={{ backgroundColor: nivelComplexidade.corBg, color: nivelComplexidade.corTexto }}
            >
              {nivelComplexidade.label}
            </span>
          )}
          <span className="badge bg-success-subtle text-success border border-success-subtle px-3 py-2 rounded-pill">
            {utente.estado}
          </span>
          <button className="btn btn-sm btn-outline-secondary" onClick={onEditar} title="Editar">
            <i className="bi bi-pencil"></i>
          </button>
        </div>
      </div>

      <div className="card-body p-3" style={{ overflowY: 'auto', minHeight: 0, maxHeight: '100%' }}>
        {/* Identificação Base */}
        <div className="d-flex align-items-center gap-3 mb-2 pb-1 border-bottom border-light">
          <div className="bg-info bg-opacity-10 text-info rounded-circle d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: '44px', height: '44px' }}>
            <i className="bi bi-person-fill" style={{ fontSize: '1.4rem' }}></i>
          </div>
          <div>
            <h6 className="fw-bold mb-0 text-dark">{utente.nome}</h6>
            <p className="text-muted mb-0" style={{ fontSize: '0.75rem' }}>N.º Utente: {utente.numeroUtente}</p>
          </div>
        </div>

        {/* Grelha de Dados (2 Colunas) */}
        <div className="row g-2">
          {/* Coluna Esquerda */}
          <div className="col-12 col-md-6 d-flex flex-column gap-1">
            <DetailItem icon="bi-calendar3" label="Data de Nascimento:" value={formatarData(utente.dataNascimento)} />
            <DetailItem icon="bi-telephone" label="Telefone:" value={utente.telefone} />
            <DetailItem icon="bi-person-heart" label="Cuidador Principal:" value={formatarCuidador(utente)} />
            <DetailItem icon="bi-signpost" label="Tipo de Local:" value={utente.tipoLocal} />
            {utente.nomeInstituicao && (
              <DetailItem icon="bi-building" label="Instituição:" value={utente.nomeInstituicao} />
            )}
            <DetailItem icon="bi-geo-alt" label="Morada:" value={formatarMorada(utente)} />
          </div>

          {/* Coluna Direita */}
          <div className="col-12 col-md-6 d-flex flex-column gap-1">
            <DetailItem icon="bi-clock" label="Última Visita:" value={formatarData(utente.ultimaVisita)} />
            <DetailItem icon="bi-people" label="Equipa Responsável:" value={utente.equipaResponsavel} />

            {/* Situação Clínica (Lista) */}
            <div className="d-flex gap-2">
              <i className="bi bi-clipboard2-pulse text-success mt-1"></i>
              <div>
                <p className="text-muted mb-1" style={{ fontSize: '0.75rem' }}>Situação Clínica:</p>
                {utente.situacaoClinica.length > 0 ? (
                  <ul className="mb-0 ps-3 fw-medium text-dark" style={{ fontSize: '0.8rem' }}>
                    {utente.situacaoClinica.map((sit, idx) => <li key={idx}>{sit}</li>)}
                  </ul>
                ) : (
                  <p className="fst-italic text-muted mb-0" style={{ fontSize: '0.8rem' }}>
                    Sem situação clínica registada.
                  </p>
                )}
              </div>
            </div>

            <DetailItem icon="bi-journal-text" label="Notas:" value={utente.notas || 'Sem notas registadas.'} />
          </div>
        </div>
      </div>
    </div>
  );
};

// Sub-componente auxiliar para manter o código limpo (ESTA É A PARTE QUE FALTAVA)
// Renderiza um par ícone + rótulo + valor, usado para cada linha de dados da
// ficha (telefone, morada, última visita, etc.) sem repetir o markup.
// RF02: um campo sem valor mostra «sem informação» (em vez de ficar em branco).
const DetailItem = ({ icon, label, value }: { icon: string, label: string, value: string }) => (
  <div className="d-flex gap-2">
    <i className={`bi ${icon} text-success`}></i>
    <div>
      <p className="text-muted mb-0" style={{ fontSize: '0.75rem' }}>{label}</p>
      {value ? (
        <p className="fw-medium text-dark mb-0" style={{ fontSize: '0.8rem' }}>{value}</p>
      ) : (
        <p className="fst-italic text-muted mb-0" style={{ fontSize: '0.8rem' }}>Sem informação</p>
      )}
    </div>
  </div>
);

export default FichaUtenteCard;