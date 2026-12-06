import React, { useEffect, useState } from 'react';
import { Button } from 'react-bootstrap';
import MapaLeaflet from './MapaLeaflet';
import { getConcelhos, getLocal, updateLocal } from '../services/localService';
import { coordenadasEmPortugalContinental } from '../utils/coordenadasPortugal';
import { LABEL_TIPO_LOCAL, TIPOS_LOCAL_UTENTE } from '../config/tiposLocal';
import type { Concelho, LocalDetalhe, TipoLocalCodigo } from '../types/local';

// Centro de recurso (Beja) quando o local ainda não tem coordenadas.
const PONTO_INICIAL = { lat: 38.016, lng: -7.872 };

interface Props {
  localId: number;
  onCancelar: () => void;
  // Chamado com o local já corrigido na API.
  onGuardado: (local: LocalDetalhe) => void;
}

// Corrige a morada/dados de um local existente (RF06). Diferente de "Mudar
// morada" (o utente foi para outro sítio): aqui o local está mal escrito e a
// correção aplica-se a TODOS os utentes que o partilham (ex.: um lar).
const CorrigirLocalForm: React.FC<Props> = ({ localId, onCancelar, onGuardado }) => {
  const [local, setLocal] = useState<LocalDetalhe | null>(null);
  const [concelhos, setConcelhos] = useState<Concelho[]>([]);
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [dados, setDados] = useState({
    tipo: 'DOMICILIO' as TipoLocalCodigo,
    nome: '',
    morada: '',
    codigoPostal: '',
    localidade: '',
    concelhoId: '',
    contactoTelefonico: '',
  });
  const [ponto, setPonto] = useState(PONTO_INICIAL);
  // Só se envia lat/lng se o utilizador mexeu no pino.
  const [pontoAlterado, setPontoAlterado] = useState(false);

  useEffect(() => {
    Promise.all([getLocal(localId), getConcelhos()])
      .then(([detalhe, listaConcelhos]) => {
        setLocal(detalhe);
        setConcelhos(listaConcelhos);
        setDados({
          tipo: detalhe.tipo,
          nome: detalhe.nome ?? '',
          morada: detalhe.morada,
          codigoPostal: detalhe.codigoPostal ?? '',
          localidade: detalhe.localidade,
          concelhoId: String(detalhe.concelhoId),
          contactoTelefonico: detalhe.contactoTelefonico ?? '',
        });
        if (detalhe.lat !== null && detalhe.lng !== null) setPonto({ lat: detalhe.lat, lng: detalhe.lng });
      })
      .catch((e) => setErroCarregamento(e instanceof Error ? e.message : 'Não foi possível carregar o local.'));
  }, [localId]);

  const alterar = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setDados((atual) => ({ ...atual, [name]: value }));
    setErro(null);
  };

  const validar = (): string | null => {
    if (!dados.morada.trim()) return 'Indica a morada.';
    const cp = dados.codigoPostal.trim();
    if (cp && !/^\d{4}-\d{3}$/.test(cp)) return 'O código postal tem de ter o formato 0000-000 (ex.: 7800-000).';
    if (!dados.localidade.trim()) return 'Indica a localidade.';
    if (!dados.concelhoId) return 'Seleciona o concelho.';
    if (dados.tipo !== 'DOMICILIO' && !dados.nome.trim()) return 'Indica o nome do local (obrigatório para lares e unidades).';
    if (pontoAlterado && !coordenadasEmPortugalContinental(ponto.lat, ponto.lng)) {
      return 'A localização tem de estar dentro de Portugal continental.';
    }
    return null;
  };

  const guardar = async () => {
    const erroValidacao = validar();
    if (erroValidacao) {
      setErro(erroValidacao);
      return;
    }
    setAGuardar(true);
    try {
      const corrigido = await updateLocal(localId, {
        tipo: dados.tipo,
        nome: dados.nome.trim() || null,
        morada: dados.morada.trim(),
        codigoPostal: dados.codigoPostal.trim() || null,
        localidade: dados.localidade.trim(),
        concelhoId: Number(dados.concelhoId),
        contactoTelefonico: dados.contactoTelefonico.trim() || null,
        ...(pontoAlterado ? { lat: ponto.lat, lng: ponto.lng } : {}),
      });
      onGuardado(corrigido);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível corrigir o local.');
    } finally {
      setAGuardar(false);
    }
  };

  if (erroCarregamento) return <div className="alert alert-danger small mb-0">{erroCarregamento}</div>;
  if (!local) return <div className="small text-muted">A carregar o local...</div>;

  return (
    <div>
      {local.totalUtentes > 1 && (
        <div className="alert alert-warning small py-2">
          <i className="bi bi-people-fill me-1"></i>
          Este local é partilhado por <strong>{local.totalUtentes} utentes</strong>: a correção aplica-se a todos.
          Se só este utente mudou de casa, usa antes «Mudar morada».
        </div>
      )}
      <div className="row g-2">
        <div className="col-12 col-md-5">
          <label htmlFor="corrigir-local-tipo" className="form-label small text-muted mb-1">Tipo de local *</label>
          <select id="corrigir-local-tipo" name="tipo" className="form-select form-select-sm" value={dados.tipo} onChange={alterar}>
            {TIPOS_LOCAL_UTENTE.map((codigo) => (
              <option key={codigo} value={codigo}>{LABEL_TIPO_LOCAL[codigo]}</option>
            ))}
          </select>
        </div>
        <div className="col-12 col-md-7">
          <label htmlFor="corrigir-local-nome" className="form-label small text-muted mb-1">
            Nome {dados.tipo !== 'DOMICILIO' ? '*' : '(opcional)'}
          </label>
          <input id="corrigir-local-nome" name="nome" className="form-control form-control-sm" value={dados.nome} onChange={alterar} />
        </div>
        <div className="col-12">
          <label htmlFor="corrigir-local-morada" className="form-label small text-muted mb-1">Morada *</label>
          <input id="corrigir-local-morada" name="morada" className="form-control form-control-sm" value={dados.morada} onChange={alterar} />
        </div>
        <div className="col-6 col-md-3">
          <label htmlFor="corrigir-local-cp" className="form-label small text-muted mb-1">Código postal</label>
          <input id="corrigir-local-cp" name="codigoPostal" className="form-control form-control-sm" value={dados.codigoPostal} onChange={alterar} />
        </div>
        <div className="col-6 col-md-4">
          <label htmlFor="corrigir-local-localidade" className="form-label small text-muted mb-1">Localidade *</label>
          <input id="corrigir-local-localidade" name="localidade" className="form-control form-control-sm" value={dados.localidade} onChange={alterar} />
        </div>
        <div className="col-12 col-md-5">
          <label htmlFor="corrigir-local-concelho" className="form-label small text-muted mb-1">Concelho *</label>
          <select id="corrigir-local-concelho" name="concelhoId" className="form-select form-select-sm" value={dados.concelhoId} onChange={alterar}>
            <option value="">Selecionar concelho</option>
            {concelhos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        <div className="col-12 col-md-6">
          <label htmlFor="corrigir-local-contacto" className="form-label small text-muted mb-1">Telefone do local</label>
          <input id="corrigir-local-contacto" name="contactoTelefonico" className="form-control form-control-sm" value={dados.contactoTelefonico} onChange={alterar} />
        </div>
      </div>

      <div className="small text-muted mt-2 mb-1">
        Se a localização também estiver errada, clica no mapa para mover o pino (opcional).
      </div>
      {/* 420px = minHeight do MapaLeaflet (menos do que isso tapa o texto por baixo). */}
      <div style={{ height: '420px' }}>
        <MapaLeaflet
          utentes={[]}
          modoEdicao
          mostrarLegenda={false}
          pontoEdicao={ponto}
          pontoEdicaoValido={coordenadasEmPortugalContinental(ponto.lat, ponto.lng)}
          pontoEdicaoConfirmado={pontoAlterado || (local.lat !== null && local.lng !== null)}
          onSelecionarPonto={(lat, lng) => {
            setPonto({ lat, lng });
            setPontoAlterado(true);
            setErro(null);
          }}
        />
      </div>
      <div className="small mt-1">
        {pontoAlterado ? (
          <span className="text-success">Novo pino: {ponto.lat.toFixed(5)}, {ponto.lng.toFixed(5)}.</span>
        ) : local.lat === null ? (
          <span className="text-warning">Este local ainda não tem coordenadas — marca-o no mapa.</span>
        ) : (
          <span className="text-muted">Pino atual mantido.</span>
        )}
      </div>

      {erro && <div className="alert alert-danger small mt-2 mb-0" role="alert">{erro}</div>}
      <div className="d-flex justify-content-end gap-2 mt-3">
        <Button size="sm" variant="light" onClick={onCancelar} disabled={aGuardar}>Cancelar</Button>
        <Button size="sm" variant="primary" onClick={guardar} disabled={aGuardar}>
          {aGuardar ? 'A guardar...' : 'Guardar correção'}
        </Button>
      </div>
    </div>
  );
};

export default CorrigirLocalForm;
