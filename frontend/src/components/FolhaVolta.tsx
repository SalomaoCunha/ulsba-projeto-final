import { LABEL_ESTADO_VISITA } from '../config/estadoVisita';
import { LABEL_ESTADO_VOLTA } from '../config/estadoVolta';
import type { Ocorrencia } from '../types/ocorrencia';
import type { VoltaDetalhe } from '../types/volta';
import { capitalizar } from '../utils/capitalizar';
import { formatarHora } from '../utils/formatarHora';
import { formatarLocal } from '../utils/formatarLocal';

interface Props {
  volta: VoltaDetalhe;
  // Ocorrências gerais da volta e de todas as suas visitas.
  ocorrencias: Ocorrencia[];
}

const intervalo = (inicio?: string | null, fim?: string | null) =>
  inicio || fim ? `${formatarHora(inicio ?? null)} – ${formatarHora(fim ?? null)}` : '—';

const LinhaOcorrencia = ({ ocorrencia }: { ocorrencia: Ocorrencia }) => (
  <div>
    <strong>{ocorrencia.tipoDesignacao}:</strong> {ocorrencia.texto}
    {ocorrencia.minutosAtraso !== null && ` (${ocorrencia.minutosAtraso} min)`}
    <span className="text-muted"> {ocorrencia.autorNome}, {formatarHora(ocorrencia.criadaEm)}</span>
  </div>
);

// Folha da volta para imprimir ou guardar em PDF (RF51): tudo numa página, sem
// botões nem mapa. No ecrã está escondida; ao imprimir é a única coisa que sai.
export default function FolhaVolta({ volta, ocorrencias }: Props) {
  const distancia = volta.distanciaRealKm ?? volta.distanciaEstimadaKm;
  const dados = [
    ['Estado', LABEL_ESTADO_VOLTA[volta.estado]],
    ['Equipa', volta.equipaCodigo ? `Equipa ${volta.equipaCodigo}` : '—'],
    ['Viatura', volta.viaturaMatricula ?? '—'],
    ['Distância', distancia != null ? `${distancia} km` : 'Por calcular'],
    ['Horário previsto', intervalo(volta.partidaPrevista, volta.regressoPrevisto)],
    ['Horário real', intervalo(volta.partidaReal, volta.regressoReal)],
  ];
  const visitas = volta.paragens.flatMap((paragem, i) =>
    paragem.visitas.map((visita) => ({ ...visita, numero: i + 1, local: formatarLocal(paragem) })));
  const gerais = ocorrencias.filter((o) => o.visitaId === null);

  return (
    <article className="ulsba-folha d-none d-print-block small text-dark">
      <header className="border-bottom pb-2 mb-3">
        <h1 className="h4 fw-bold mb-0">{volta.designacao ?? `Volta #${volta.id}`}</h1>
        <div>
          {capitalizar(new Date(`${volta.data}T00:00:00`).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}
          {' · ULSBA, Cuidados Paliativos · Dados fictícios'}
        </div>
        {volta.motivoCancelamento && <div><strong>Cancelada:</strong> {volta.motivoCancelamento}</div>}
      </header>

      <dl className="row g-2 mb-3">
        {dados.map(([rotulo, valor]) => (
          <div key={rotulo} className="col-4">
            <dt className="fw-normal text-muted">{rotulo}</dt>
            <dd className="fw-semibold mb-0">{valor}</dd>
          </div>
        ))}
      </dl>

      <h2 className="h6 fw-bold">Visitas ({visitas.length})</h2>
      <table className="table table-sm table-bordered align-top">
        <thead>
          <tr><th>N.º</th><th>Utente e morada</th><th>Previsto</th><th>Real</th><th>Estado</th></tr>
        </thead>
        <tbody>
          {visitas.map((visita) => (
            <tr key={visita.visitaId}>
              <td>{visita.numero}</td>
              <td>
                <strong>{visita.utenteNome}</strong>
                {visita.urgenciaDesignacao && ` · ${visita.urgenciaDesignacao}`}
                <div>{visita.local}</div>
                {ocorrencias.filter((o) => o.visitaId === visita.visitaId).map((o) => <LinhaOcorrencia key={o.id} ocorrencia={o} />)}
              </td>
              <td className="text-nowrap">{intervalo(visita.inicioPrevisto, visita.fimPrevisto)}</td>
              <td className="text-nowrap">{intervalo(visita.inicioReal, visita.fimReal)}</td>
              <td>{LABEL_ESTADO_VISITA[visita.visitaEstado] ?? visita.visitaEstado}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section>
        <h2 className="h6 fw-bold">Ocorrências gerais da volta</h2>
        {gerais.length === 0 ? <p className="mb-0">Sem ocorrências registadas.</p> : gerais.map((o) => <LinhaOcorrencia key={o.id} ocorrencia={o} />)}
      </section>
    </article>
  );
}
