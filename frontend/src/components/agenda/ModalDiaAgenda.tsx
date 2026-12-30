import type { ReactNode } from 'react';
import { Modal } from 'react-bootstrap';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';
import { COR_ESTADO_VOLTA } from '../../config/estadoVolta';
import { formatarHora } from '../../utils/formatarHora';
import type { Volta, VisitaAgenda } from '../../types/volta';
import type { BloqueioViatura } from '../../types/viatura';
import { LABEL_ESTADO_VISITA, COR_ESTADO_VISITA, type VistaAgenda } from './tiposAgenda';
import { formatarLocal } from '@/utils/formatarLocal';

interface Props {
  dia: Date | null;
  vista: VistaAgenda;
  // Sufixo do título, ex.: " · Equipa A" quando há equipa filtrada.
  sufixoTitulo: string;
  bloqueios: BloqueioViatura[];
  mapaMatriculas: Map<number, string>;
  voltas: Volta[];
  visitas: VisitaAgenda[];
  mostrarFormularioNovaVolta: boolean;
  // Formulário de nova volta (PainelConstrucaoRota), montado pela página
  // porque depende de todo o contexto de dados da agenda.
  painelNovaVolta: ReactNode;
  onAgendarOutra: () => void;
  onAbrirVolta: (voltaId: number) => void;
  onFechar: () => void;
}

const PontoCor = ({ cor }: { cor: string }) => (
  <span
    className="rounded-circle d-inline-block flex-shrink-0"
    style={{ width: '10px', height: '10px', backgroundColor: cor }}
  />
);

const CLASSE_LINHA = 'd-flex justify-content-between align-items-center w-100 border-0 bg-transparent text-start py-2 border-bottom';

// Modal de detalhe do dia selecionado: avisos de viaturas bloqueadas, lista
// de voltas (ou visitas, na vista Utente) desse dia e, quando não há voltas
// ou o utilizador pede para agendar outra, o formulário de nova volta.
function ModalDiaAgenda({
  dia,
  vista,
  sufixoTitulo,
  bloqueios,
  mapaMatriculas,
  voltas,
  visitas,
  mostrarFormularioNovaVolta,
  painelNovaVolta,
  onAgendarOutra,
  onAbrirVolta,
  onFechar,
}: Props) {
  return (
    <Modal show={dia !== null} onHide={onFechar} centered size="lg">
      <Modal.Header closeButton>
        <Modal.Title className="text-capitalize fs-6">
          {dia && format(dia, "d 'de' MMMM", { locale: pt })}
          {sufixoTitulo}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {/* Aviso de viaturas bloqueadas neste dia (não aplicável à vista Utente) */}
        {vista !== 'utente' && bloqueios.length > 0 && (
          <div className="mb-3">
            <div className="small fw-semibold text-danger mb-1">
              <i className="bi bi-slash-circle me-1"></i>
              Viaturas bloqueadas neste dia
            </div>
            {bloqueios.map((bloq) => (
              <div
                key={bloq.id}
                className="small rounded px-2 py-1 mb-1"
                style={{
                  backgroundColor:
                    bloq.tipo === 'MANUTENCAO'
                      ? 'rgba(253, 126, 20, 0.15)'
                      : 'rgba(220, 53, 69, 0.14)',
                  color: bloq.tipo === 'MANUTENCAO' ? '#7a3b00' : '#842029',
                }}
              >
                <strong>{mapaMatriculas.get(bloq.viatura_id) ?? `Viatura #${bloq.viatura_id}`}</strong> —{' '}
                {bloq.tipo === 'MANUTENCAO' ? 'Manutenção' : 'Indisponibilidade pontual'}
                {bloq.motivo ? ` (${bloq.motivo})` : ''}
              </div>
            ))}
          </div>
        )}

        {/* Na vista Utente mostra sempre a lista de visitas do dia. Nas
            outras, mostra as voltas existentes — a menos que não haja
            nenhuma, ou que o utilizador tenha pedido para agendar mais uma,
            caso em que aparece o formulário de construção de rota. */}
        {vista === 'utente' ? (
          visitas.length === 0 ? (
            <p className="text-muted small mb-0">
              Não existem visitas agendadas para este dia com os filtros selecionados.
            </p>
          ) : (
            visitas.map((visita) => (
              <button
                key={visita.visitaId}
                type="button"
                className={CLASSE_LINHA}
                onClick={() => onAbrirVolta(visita.voltaId)}
              >
                <div>
                  <div className="fw-medium">
                    {formatarHora(visita.inicioPrevisto)} → {formatarHora(visita.fimPrevisto)} · {visita.utenteNome}
                  </div>
                  <div className="small text-muted">
                    {formatarLocal(visita)} · {LABEL_ESTADO_VISITA[visita.visitaEstado]}
                  </div>
                </div>
                <PontoCor cor={COR_ESTADO_VISITA[visita.visitaEstado]} />
              </button>
            ))
          )
        ) : voltas.length === 0 || mostrarFormularioNovaVolta ? (
          painelNovaVolta
        ) : (
          <>
            {voltas.map((volta) => (
              <button
                key={volta.id}
                type="button"
                className={CLASSE_LINHA}
                onClick={() => onAbrirVolta(volta.id)}
              >
                <div>
                  <div className="fw-medium">{formatarHora(volta.partidaPrevista)} → {formatarHora(volta.regressoPrevisto)}</div>
                  <div className="small text-muted">{volta.equipaCodigo ? `Equipa ${volta.equipaCodigo}` : 'Sem equipa'} · {volta.viaturaMatricula ?? 'Sem viatura'}</div>
                </div>
                <PontoCor cor={COR_ESTADO_VOLTA[volta.estado]} />
              </button>
            ))}
            <button
              type="button"
              className="btn btn-outline-success btn-sm w-100 mt-3"
              onClick={onAgendarOutra}
            >
              <i className="bi bi-plus-lg me-1"></i>
              Agendar outra volta neste dia
            </button>
          </>
        )}
      </Modal.Body>
    </Modal>
  );
}

export default ModalDiaAgenda;
