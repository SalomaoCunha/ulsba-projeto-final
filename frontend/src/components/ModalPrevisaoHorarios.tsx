import { Modal, Button, Table } from 'react-bootstrap';
import type { PrevisaoRecalculoHorarios } from '../services/voltaService';

interface Props {
  aberto: boolean;
  titulo?: string;
  proposta: PrevisaoRecalculoHorarios | null;
  // Chamada de atenção que não impede de gravar.
  aviso?: string | null;
  aProcessar?: boolean;
  onConfirmar: () => void;
  onCancelar: () => void;
}

export default function ModalPrevisaoHorarios({ aberto, titulo = 'Confirmar recálculo de horários', proposta, aviso = null, aProcessar = false, onConfirmar, onCancelar }: Props) {
  const dataHora = (valor: string | null) => valor ? new Date(valor).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  return <Modal show={aberto} onHide={aProcessar ? undefined : onCancelar} centered size="lg">
    <Modal.Header closeButton><Modal.Title className="h5 fw-bold">{titulo}</Modal.Title></Modal.Header>
    <Modal.Body>
      <p className="text-muted small">Reveja as previsões antes de gravar. Se cancelar, os horários atuais ficam intactos.</p>
      {aviso && <div className="alert alert-warning py-2 small" role="status">{aviso}</div>}
      {proposta?.visitas_alteradas.length ? <Table responsive size="sm" bordered className="align-middle">
        <thead className="table-light"><tr><th>Utente / visita</th><th>Horário atual</th><th>Novo horário</th></tr></thead>
        <tbody>{proposta.visitas_alteradas.map((item) => {
          return <tr key={item.visita_id}>
            <td>{item.utente_nome ?? `Visita #${item.visita_id}`}</td>
            <td>{dataHora(item.inicio_atual)} – {dataHora(item.fim_atual)}</td>
            <td className="fw-semibold">{dataHora(item.inicio_previsto)} – {dataHora(item.fim_previsto)}</td>
          </tr>;
        })}</tbody>
      </Table> : <div className="alert alert-info py-2 small">Não há horários de visitas seguintes a alterar.</div>}
      <div className="border rounded p-3 small">
        <strong>Regresso previsto:</strong> {proposta?.regresso_previsto ? dataHora(proposta.regresso_previsto) : 'Por calcular'}
      </div>
      {!!proposta?.conflitos.length && <div className="alert alert-danger mt-3 mb-0 small" role="alert"><strong>Conflitos detetados:</strong><ul className="mb-0 mt-1">{proposta.conflitos.map((conflito) => <li key={conflito}>{conflito}</li>)}</ul><p className="mb-0 mt-2">Resolva os conflitos antes de gravar estes horários.</p></div>}
      {proposta?.aviso_regresso_beja && <div className="alert alert-warning mt-3 mb-0 small" role="alert"><i className="bi bi-exclamation-triangle-fill me-2" aria-hidden="true"></i>{proposta.aviso_regresso_beja}</div>}
    </Modal.Body>
    <Modal.Footer>
      <Button variant="light" className="border" onClick={onCancelar} disabled={aProcessar}>Cancelar</Button>
      <Button variant="success" onClick={onConfirmar} disabled={aProcessar || Boolean(proposta?.conflitos.length)}>{aProcessar ? 'A gravar...' : 'Confirmar e gravar'}</Button>
    </Modal.Footer>
  </Modal>;
}
