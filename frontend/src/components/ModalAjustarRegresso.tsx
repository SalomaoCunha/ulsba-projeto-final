import { useState } from 'react';
import { Modal, Button } from 'react-bootstrap';
import type { VoltaDetalhe, VisitaDetalhe } from '../types/volta';
import { retirarVisita } from '../services/voltaService';
import { formatarHora } from '../utils/formatarHora';
import { formatarLocal } from '@/utils/formatarLocal';

// Visita que ainda pode sair da volta (planeada e não iniciada), com o local da paragem.
interface VisitaRetiravel extends VisitaDetalhe {
  localNome: string | null;
  localMorada: string;
  localLocalidade?: string | null;
  diasSemVisita: number | null; // até ao dia da volta; null = utente ainda sem visitas
  duracaoMin: number;
}

const MS_POR_DIA = 24 * 60 * 60 * 1000;

function diasDesde(iso: string | null | undefined, agora: number): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((agora - t) / MS_POR_DIA));
}

function duracaoPrevista(v: VisitaDetalhe): number {
  if (v.duracaoEstimadaMin) return v.duracaoEstimadaMin;
  if (v.inicioPrevisto && v.fimPrevisto) {
    return Math.round((new Date(v.fimPrevisto).getTime() - new Date(v.inicioPrevisto).getTime()) / 60000);
  }
  return 0;
}

// Ordena da melhor candidata a sair para a pior: primeiro a urgência menos
// grave (ordem mais alta; sem nível conta como a menos urgente) e, em empate,
// quem foi visitado há menos tempo (sem visitas nunca é sugerido primeiro).
function compararCandidatas(a: VisitaRetiravel, b: VisitaRetiravel): number {
  const ordemA = a.urgenciaOrdem ?? Number.POSITIVE_INFINITY;
  const ordemB = b.urgenciaOrdem ?? Number.POSITIVE_INFINITY;
  if (ordemA !== ordemB) return ordemB - ordemA;
  const diasA = a.diasSemVisita ?? Number.POSITIVE_INFINITY;
  const diasB = b.diasSemVisita ?? Number.POSITIVE_INFINITY;
  return diasA - diasB;
}

interface Props {
  aberto: boolean;
  volta: VoltaDetalhe;
  onFechar: () => void;
  onAtualizada: (volta: VoltaDetalhe, utenteNome: string) => void;
}

// Lista as visitas que faltam numa volta cujo regresso a Beja está
// comprometido, com a urgência e os dias sem visita de cada utente, e permite
// retirar algumas. A visita retirada volta a pendente (fica por agendar) e as
// seguintes avançam o tempo libertado.
const ModalAjustarRegresso = ({ aberto, volta, onFechar, onAtualizada }: Props) => {
  const [aRetirarId, setARetirarId] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const resumo = volta.resumo;
  const excessoMin = resumo?.comprometeRegressoBeja ? resumo.excessoRegressoBejaMin : 0;
  // Dias sem visita contados até ao dia da volta (é nesse dia que a visita deixaria de acontecer).
  const agora = new Date(`${volta.data}T12:00:00`).getTime();

  const ativas = volta.paragens.flatMap((p) => p.visitas)
    .filter((v) => v.visitaEstado !== 'CANCELADA' && v.visitaEstado !== 'PENDENTE');

  const candidatas: VisitaRetiravel[] = volta.paragens
    .flatMap((p) => p.visitas.map((v) => ({ ...v, localNome: p.localNome, localMorada: p.localMorada, localLocalidade: p.localLocalidade })))
    .filter((v) => v.visitaEstado === 'PLANEADA' && !v.inicioReal)
    .map((v) => ({ ...v, diasSemVisita: diasDesde(v.ultimaVisita, agora), duracaoMin: duracaoPrevista(v) }))
    .sort(compararCandidatas);

  // Sugere as primeiras candidatas até a duração somada cobrir o excesso
  // (sem contar a deslocação poupada, por isso é uma sugestão conservadora).
  const sugeridas = new Set<number>();
  let acumulado = 0;
  for (const v of candidatas) {
    if (acumulado >= excessoMin) break;
    sugeridas.add(v.visitaId);
    acumulado += v.duracaoMin;
  }

  const handleRetirar = async (v: VisitaRetiravel) => {
    setErro(null);
    setARetirarId(v.visitaId);
    try {
      const atualizada = await retirarVisita(volta.id, v.visitaId);
      onAtualizada(atualizada, v.utenteNome);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível retirar a visita.');
    } finally {
      setARetirarId(null);
    }
  };

  const ultimaAtiva = ativas.length <= 1;

  return (
    <Modal show={aberto} onHide={onFechar} centered size="lg" scrollable>
      <Modal.Header closeButton>
        <Modal.Title className="h6 fw-bold">
          <i className="bi bi-sliders me-2"></i>Ajustar visitas para o regresso a Beja
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {excessoMin > 0 ? (
          <div className="alert alert-warning py-2 px-3 small">
            O regresso previsto ({formatarHora(volta.regressoPrevisto)}) ultrapassa a hora-limite
            ({resumo?.horaLimiteRegressoBeja}) em <strong>{excessoMin} min</strong>. Retira uma ou mais
            visitas: voltam a <strong>pendente</strong> para serem agendadas noutra volta.
          </div>
        ) : (
          <div className="alert alert-success py-2 px-3 small">
            <i className="bi bi-check-circle me-1"></i>
            O regresso a Beja já cumpre a hora-limite ({resumo?.horaLimiteRegressoBeja}).
          </div>
        )}

        {erro && <div className="alert alert-danger py-2 px-3 small">{erro}</div>}

        {candidatas.length === 0 ? (
          <p className="text-muted small mb-0">Não há visitas por iniciar que possam ser retiradas.</p>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle small mb-0">
              <thead>
                <tr>
                  <th>Utente</th>
                  <th>Prioridade</th>
                  <th>Dias sem visita</th>
                  <th>Horário</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {candidatas.map((v) => (
                  <tr key={v.visitaId}>
                    <td>
                      <div className="fw-medium">
                        {v.utenteNome}
                        {excessoMin > 0 && sugeridas.has(v.visitaId) && (
                          <span className="badge text-bg-light border ms-2">Sugerida</span>
                        )}
                      </div>
                      <div className="text-muted text-truncate" style={{ maxWidth: '16rem' }}>
                        {formatarLocal(v)}
                      </div>
                    </td>
                    <td>
                      {v.urgenciaDesignacao ? (
                        <span
                          className="badge rounded-pill"
                          style={{ backgroundColor: v.urgenciaCor ?? '#6c757d' }}
                        >
                          {v.urgenciaDesignacao}
                        </span>
                      ) : (
                        <span className="text-muted">Sem nível</span>
                      )}
                    </td>
                    <td>
                      {v.diasSemVisita === null
                        ? <span className="text-danger">Sem visitas</span>
                        : `${v.diasSemVisita} ${v.diasSemVisita === 1 ? 'dia' : 'dias'}`}
                    </td>
                    <td className="text-nowrap">
                      {formatarHora(v.inicioPrevisto)}–{formatarHora(v.fimPrevisto)}
                    </td>
                    <td className="text-end">
                      <Button
                        size="sm"
                        variant="outline-danger"
                        disabled={aRetirarId !== null || ultimaAtiva}
                        title={ultimaAtiva ? 'A volta tem de manter pelo menos uma visita.' : undefined}
                        onClick={() => handleRetirar(v)}
                      >
                        {aRetirarId === v.visitaId ? 'A retirar...' : 'Retirar'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" size="sm" onClick={onFechar}>Fechar</Button>
      </Modal.Footer>
    </Modal>
  );
};

export default ModalAjustarRegresso;
