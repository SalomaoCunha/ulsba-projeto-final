import { LABEL_ESTADO_VOLTA } from '../../config/estadoVolta';
import type { EstadoVolta, EstadoVisita } from '../../types/volta';
import type { Equipa } from '../../types/equipa';
import type { Viatura } from '../../types/viatura';
import type { Utente } from '../../types/utente';
import { LABEL_ESTADO_VISITA, type ProfissionalOpcao, type VistaAgenda } from './tiposAgenda';

export interface FiltrosAgendaValores {
  equipaId?: number;
  profissionalId?: number;
  viaturaId?: number;
  estadoVolta?: EstadoVolta;
  utenteId?: number;
  estadoVisita?: EstadoVisita;
}

interface Props {
  vista: VistaAgenda;
  onMudarVista: (vista: VistaAgenda) => void;
  filtros: FiltrosAgendaValores;
  onAlterarFiltros: (alteracao: Partial<FiltrosAgendaValores>) => void;
  equipas: Equipa[];
  profissionais: ProfissionalOpcao[];
  viaturas: Viatura[];
  utentes: Utente[];
}

const VISTAS: { valor: VistaAgenda; rotulo: string }[] = [
  { valor: 'unidade', rotulo: 'Unidade' },
  { valor: 'profissional', rotulo: 'Profissional' },
  { valor: 'utente', rotulo: 'Utente' },
];

// Valor de um <select> numérico: '' (opção "Todos") passa a undefined.
const numeroOuNada = (valor: string) => (valor === '' ? undefined : Number(valor));

// Separadores de perspetiva (Unidade / Profissional / Utente — RF19) e os
// filtros explícitos de cada uma (sem filtro de Equipas na vista Utente —
// RF19/RF49).
function FiltrosAgenda({
  vista,
  onMudarVista,
  filtros,
  onAlterarFiltros,
  equipas,
  profissionais,
  viaturas,
  utentes,
}: Props) {
  return (
    <>
      <ul className="nav nav-pills flex-wrap gap-2 mb-3" aria-label="Perspetiva da agenda">
        {VISTAS.map(({ valor, rotulo }) => (
          <li key={valor} className="nav-item">
            <button
              type="button"
              className={`nav-link ${vista === valor ? 'active' : ''}`}
              aria-pressed={vista === valor}
              style={{ minHeight: '44px' }}
              onClick={() => onMudarVista(valor)}
            >
              {rotulo}
            </button>
          </li>
        ))}
      </ul>

      <div className="d-flex flex-wrap gap-2 mb-3 agenda-filtros">
        {vista === 'unidade' && (
          <select
            aria-label="Selecionar equipa"
            className="form-select form-select-sm agenda-filtro-select fw-medium"
            value={filtros.equipaId ?? ''}
            onChange={(e) => onAlterarFiltros({ equipaId: numeroOuNada(e.target.value) })}
          >
            <option value="">Todas as equipas</option>
            {equipas.map((equipa) => (
              <option key={equipa.id} value={equipa.id}>
                {`Equipa ${equipa.codigo}`}
              </option>
            ))}
          </select>
        )}

        {vista === 'profissional' && (
          <select
            aria-label="Selecionar profissional"
            className="form-select form-select-sm agenda-filtro-select"
            value={filtros.profissionalId ?? ''}
            onChange={(e) => onAlterarFiltros({ profissionalId: numeroOuNada(e.target.value) })}
          >
            <option value="">Todos os profissionais</option>
            {profissionais.map((prof) => (
              <option key={prof.id} value={prof.id}>
                {prof.nome} ({prof.funcao} · Eq. {prof.equipasCodigos.join(', ')})
              </option>
            ))}
          </select>
        )}

        {(vista === 'unidade' || vista === 'profissional') && (
          <>
            <select
              aria-label="Selecionar viatura"
              className="form-select form-select-sm agenda-filtro-select"
              value={filtros.viaturaId ?? ''}
              onChange={(e) => onAlterarFiltros({ viaturaId: numeroOuNada(e.target.value) })}
            >
              <option value="">Todas as viaturas</option>
              {viaturas.map((viatura) => (
                <option key={viatura.id} value={viatura.id}>
                  {viatura.matricula} {viatura.designacao ? `— ${viatura.designacao}` : ''}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar voltas por estado"
              className="form-select form-select-sm agenda-filtro-select"
              value={filtros.estadoVolta ?? ''}
              onChange={(e) =>
                onAlterarFiltros({ estadoVolta: e.target.value === '' ? undefined : (e.target.value as EstadoVolta) })
              }
            >
              <option value="">Todos os estados</option>
              {Object.entries(LABEL_ESTADO_VOLTA).map(([chave, rotulo]) => (
                <option key={chave} value={chave}>{rotulo}</option>
              ))}
            </select>
          </>
        )}

        {vista === 'utente' && (
          <>
            <select
              aria-label="Selecionar utente"
              className="form-select form-select-sm agenda-filtro-select"
              value={filtros.utenteId ?? ''}
              onChange={(e) => onAlterarFiltros({ utenteId: numeroOuNada(e.target.value) })}
            >
              <option value="">Todos os utentes</option>
              {utentes.map((utente) => (
                <option key={utente.id} value={Number(utente.id)}>
                  {utente.numeroUtente} — {utente.nome}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar visitas por estado"
              className="form-select form-select-sm agenda-filtro-select"
              value={filtros.estadoVisita ?? ''}
              onChange={(e) =>
                onAlterarFiltros({ estadoVisita: e.target.value === '' ? undefined : (e.target.value as EstadoVisita) })
              }
            >
              <option value="">Todos os estados</option>
              {Object.entries(LABEL_ESTADO_VISITA).map(([chave, rotulo]) => (
                <option key={chave} value={chave}>{rotulo}</option>
              ))}
            </select>
          </>
        )}
      </div>
    </>
  );
}

export default FiltrosAgenda;
