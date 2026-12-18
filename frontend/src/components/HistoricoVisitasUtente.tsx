import React, { useEffect, useState } from 'react';
import { Form } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { LABEL_ESTADO_VISITA } from '../config/estadoVisita';
import { getEquipas } from '../services/equipaService';
import { getViaturas } from '../services/viaturaService';
import { getVisitasAgenda } from '../services/voltaService';
import type { Equipa } from '../types/equipa';
import type { Viatura } from '../types/viatura';
import type { EstadoVisita, VisitaAgenda } from '../types/volta';
import { formatarHora } from '../utils/formatarHora';

interface Props {
  utenteId: number;
  ativo: boolean;
  aoAbrirVolta: () => void;
}

const ESTADOS_VISITA: EstadoVisita[] = ['PENDENTE', 'PLANEADA', 'EM_CURSO', 'CONCLUIDA', 'CANCELADA'];

function dataLocalIso(data: Date): string {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

const HistoricoVisitasUtente: React.FC<Props> = ({ utenteId, ativo, aoAbrirVolta }) => {
  const [equipas, setEquipas] = useState<Equipa[]>([]);
  const [viaturas, setViaturas] = useState<Viatura[]>([]);
  const [erroReferencias, setErroReferencias] = useState('');
  const [equipaId, setEquipaId] = useState('');
  const [viaturaId, setViaturaId] = useState('');
  const [estado, setEstado] = useState('');
  const [visitas, setVisitas] = useState<VisitaAgenda[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (!ativo) return;
    let montado = true;

    Promise.all([getEquipas(), getViaturas()])
      .then(([listaEquipas, listaViaturas]) => {
        if (!montado) return;
        setEquipas(listaEquipas);
        setViaturas(listaViaturas);
        setErroReferencias('');
      })
      .catch((erroCarga: unknown) => {
        if (montado) {
          setErroReferencias(
            erroCarga instanceof Error ? erroCarga.message : 'Não foi possível carregar os filtros.',
          );
        }
      });

    return () => {
      montado = false;
    };
  }, [ativo]);

  useEffect(() => {
    if (!ativo) return;
    let montado = true;

    getVisitasAgenda({
      dataInicio: '0001-01-01',
      dataFim: dataLocalIso(new Date()),
      utenteId,
      equipaId: equipaId ? Number(equipaId) : undefined,
      viaturaId: viaturaId ? Number(viaturaId) : undefined,
      estado: estado ? estado as EstadoVisita : undefined,
    })
      .then((lista) => {
        if (!montado) return;
        setErro('');
        setVisitas(
          lista.sort((a, b) => (
            b.dataVolta.localeCompare(a.dataVolta)
            || (b.inicioPrevisto ?? '').localeCompare(a.inicioPrevisto ?? '')
          )),
        );
      })
      .catch((erroCarga: unknown) => {
        if (montado) {
          setVisitas([]);
          setErro(
            erroCarga instanceof Error ? erroCarga.message : 'Não foi possível carregar o histórico.',
          );
        }
      })
      .finally(() => {
        if (montado) setCarregando(false);
      });

    return () => {
      montado = false;
    };
  }, [ativo, equipaId, estado, utenteId, viaturaId]);

  return (
    <section aria-labelledby="historico-visitas-titulo" className="mt-4">
      <h2 id="historico-visitas-titulo" className="h5">Histórico de Visitas</h2>
      <div className="row g-2 mb-3">
        <div className="col-md-4">
          <Form.Label htmlFor="historico-equipa">Equipa</Form.Label>
          <Form.Select
            id="historico-equipa"
            value={equipaId}
            onChange={(event) => {
              setCarregando(true);
              setErro('');
              setEquipaId(event.target.value);
            }}
          >
            <option value="">Todas as equipas</option>
            {equipas.map((equipa) => (
              <option key={equipa.id} value={equipa.id}>
                {equipa.codigo}{equipa.designacao ? ` — ${equipa.designacao}` : ''}
              </option>
            ))}
          </Form.Select>
        </div>
        <div className="col-md-4">
          <Form.Label htmlFor="historico-viatura">Viatura</Form.Label>
          <Form.Select
            id="historico-viatura"
            value={viaturaId}
            onChange={(event) => {
              setCarregando(true);
              setErro('');
              setViaturaId(event.target.value);
            }}
          >
            <option value="">Todas as viaturas</option>
            {viaturas.map((viatura) => (
              <option key={viatura.id} value={viatura.id}>
                {viatura.matricula}{viatura.designacao ? ` — ${viatura.designacao}` : ''}
              </option>
            ))}
          </Form.Select>
        </div>
        <div className="col-md-4">
          <Form.Label htmlFor="historico-estado">Estado da visita</Form.Label>
          <Form.Select
            id="historico-estado"
            value={estado}
            onChange={(event) => {
              setCarregando(true);
              setErro('');
              setEstado(event.target.value);
            }}
          >
            <option value="">Todos os estados</option>
            {ESTADOS_VISITA.map((valor) => (
              <option key={valor} value={valor}>{LABEL_ESTADO_VISITA[valor]}</option>
            ))}
          </Form.Select>
        </div>
      </div>

      {erroReferencias && <div className="alert alert-warning py-2" role="alert">{erroReferencias}</div>}
      {erro && <div className="alert alert-danger py-2" role="alert">{erro}</div>}
      {carregando ? (
        <p role="status">A carregar histórico de visitas…</p>
      ) : erro ? null : visitas.length === 0 ? (
        <p className="text-muted mb-0">Não existem visitas para os filtros selecionados.</p>
      ) : (
        <div className="table-responsive">
          <table className="table table-sm table-hover align-middle">
            <thead>
              <tr>
                <th scope="col">Data</th>
                <th scope="col">Horário previsto</th>
                <th scope="col">Horário real</th>
                <th scope="col">Equipa</th>
                <th scope="col">Viatura</th>
                <th scope="col">Estado</th>
                <th scope="col"><span className="visually-hidden">Volta</span></th>
              </tr>
            </thead>
            <tbody>
              {visitas.map((visita) => (
                <tr key={visita.visitaId}>
                  <td>{new Date(`${visita.dataVolta}T00:00:00`).toLocaleDateString('pt-PT')}</td>
                  <td>{formatarHora(visita.inicioPrevisto)} – {formatarHora(visita.fimPrevisto)}</td>
                  <td>{formatarHora(visita.inicioReal)} – {formatarHora(visita.fimReal)}</td>
                  <td>{visita.equipaCodigo ?? '—'}</td>
                  <td>{visita.viaturaMatricula ?? '—'}</td>
                  <td>{LABEL_ESTADO_VISITA[visita.visitaEstado] ?? visita.visitaEstado}</td>
                  <td className="text-end text-nowrap">
                    <Link
                      to={`/agenda/voltas/${visita.voltaId}`}
                      onClick={aoAbrirVolta}
                      className="btn btn-outline-success btn-sm"
                    >
                      <i className="bi bi-box-arrow-up-right me-1"></i>
                      Abrir volta
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export default HistoricoVisitasUtente;
