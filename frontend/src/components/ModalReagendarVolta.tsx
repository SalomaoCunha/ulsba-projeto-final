import { useEffect, useState, type FormEvent } from 'react';
import { Button, Form, Modal } from 'react-bootstrap';
import { getEquipas } from '../services/equipaService';
import { getViaturas } from '../services/viaturaService';
import { reagendarVolta } from '../services/voltaService';
import type { Equipa } from '../types/equipa';
import type { Viatura } from '../types/viatura';
import type { VoltaDetalhe } from '../types/volta';
import { mensagemErro } from '../utils/mensagemErro';

interface Props {
  volta: VoltaDetalhe;
  onFechar: () => void;
  onReagendada: (volta: VoltaDetalhe) => void;
}

// Hora local "HH:MM" para o campo de hora.
const horaDe = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '';

// Muda a data, a hora de partida, a equipa ou a viatura de uma volta que ainda
// não começou (RF19). Montado só enquanto está aberto. Os conflitos (viatura,
// equipa ou utente ocupados, hora-limite) são verificados pelo servidor.
export default function ModalReagendarVolta({ volta, onFechar, onReagendada }: Props) {
  const [data, setData] = useState(volta.data);
  const [hora, setHora] = useState(horaDe(volta.partidaPrevista));
  const [equipaId, setEquipaId] = useState(String(volta.equipaId ?? ''));
  const [viaturaId, setViaturaId] = useState(String(volta.viaturaId ?? ''));
  const [equipas, setEquipas] = useState<Equipa[]>([]);
  const [viaturas, setViaturas] = useState<Viatura[]>([]);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let ativo = true;
    Promise.all([getEquipas(), getViaturas()])
      .then(([listaEquipas, listaViaturas]) => {
        if (!ativo) return;
        setEquipas(listaEquipas);
        setViaturas(listaViaturas);
      })
      .catch((e) => { if (ativo) setErro(mensagemErro(e, 'Não foi possível carregar as equipas e as viaturas.')); });
    return () => { ativo = false; };
  }, []);

  // A equipa e a viatura atuais aparecem sempre, mesmo que entretanto inativas.
  const equipasEscolha = equipas.filter((equipa) => equipa.ativa || equipa.id === volta.equipaId);
  const viaturasEscolha = viaturas.filter((viatura) => viatura.estado === 'OPERACIONAL' || viatura.id === volta.viaturaId);

  const guardar = async (evento: FormEvent) => {
    evento.preventDefault();
    setErro('');
    setAGuardar(true);
    try {
      onReagendada(await reagendarVolta(volta.id, {
        data, horaPartida: hora, equipaId: Number(equipaId), viaturaId: Number(viaturaId),
      }));
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível reagendar a volta.'));
      setAGuardar(false);
    }
  };

  return (
    <Modal show onHide={onFechar} centered>
      <Form onSubmit={guardar}>
        <Modal.Header closeButton>
          <Modal.Title as="h2" className="h6 fw-bold mb-0">Reagendar volta</Modal.Title>
        </Modal.Header>
        <Modal.Body className="small">
          <p className="text-muted">
            As visitas passam todas para a nova hora, pela mesma ordem e com os mesmos intervalos.
          </p>
          <div className="row g-3">
            <Form.Group className="col-6" controlId="reagendar-data">
              <Form.Label>Data</Form.Label>
              <Form.Control type="date" size="sm" value={data} required onChange={(e) => setData(e.target.value)} />
            </Form.Group>
            <Form.Group className="col-6" controlId="reagendar-hora">
              <Form.Label>Hora de partida</Form.Label>
              <Form.Control type="time" size="sm" value={hora} required onChange={(e) => setHora(e.target.value)} />
            </Form.Group>
            <Form.Group className="col-12 col-sm-6" controlId="reagendar-equipa">
              <Form.Label>Equipa</Form.Label>
              <Form.Select size="sm" value={equipas.length ? equipaId : ''} required onChange={(e) => setEquipaId(e.target.value)}>
                {!equipas.length && <option value="">A carregar...</option>}
                {equipasEscolha.map((equipa) => <option key={equipa.id} value={equipa.id}>Equipa {equipa.codigo}</option>)}
              </Form.Select>
            </Form.Group>
            <Form.Group className="col-12 col-sm-6" controlId="reagendar-viatura">
              <Form.Label>Viatura</Form.Label>
              <Form.Select size="sm" value={viaturas.length ? viaturaId : ''} required onChange={(e) => setViaturaId(e.target.value)}>
                {!viaturas.length && <option value="">A carregar...</option>}
                {viaturasEscolha.map((viatura) => (
                  <option key={viatura.id} value={viatura.id}>
                    {viatura.matricula}{viatura.designacao ? ` (${viatura.designacao})` : ''}
                  </option>
                ))}
              </Form.Select>
            </Form.Group>
          </div>
          {erro && <div className="alert alert-danger py-2 mt-3 mb-0" role="alert">{erro}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" className="border" onClick={onFechar} disabled={aGuardar}>Voltar atrás</Button>
          <Button type="submit" variant="success" disabled={aGuardar || !equipas.length || !viaturas.length}>
            {aGuardar ? 'A guardar...' : 'Reagendar'}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}
