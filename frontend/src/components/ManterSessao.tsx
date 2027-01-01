import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { expiracaoDaSessao, getUtilizadorAtual, logout, renovarSessao } from '../services/authService';
import { mensagemErro } from '../utils/mensagemErro';

const MINUTO = 60_000;
// A sessão dura 60 min. Enquanto a pessoa usa a aplicação renova-se em segundo
// plano; se parar, é avisada nos últimos minutos antes de ter de voltar a entrar.
const RENOVAR_COM_MENOS_DE = 50 * MINUTO;
const AVISAR_COM_MENOS_DE = 5 * MINUTO;
const VERIFICAR_A_CADA = 20_000;

// Montado uma vez no layout das páginas protegidas.
export default function ManterSessao() {
  const houveAtividade = useRef(false);
  const aRenovar = useRef(false);
  const [minutosEmFalta, setMinutosEmFalta] = useState<number | null>(null);
  const [erro, setErro] = useState('');

  const renovar = useCallback(async () => {
    if (aRenovar.current) return;
    aRenovar.current = true;
    try {
      await renovarSessao();
      houveAtividade.current = false;
      setErro('');
      setMinutosEmFalta(null);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível renovar a sessão.'));
    } finally {
      aRenovar.current = false;
    }
  }, []);

  useEffect(() => {
    const registarAtividade = () => { houveAtividade.current = true; };
    const eventos = ['pointerdown', 'keydown', 'wheel'] as const;
    eventos.forEach((evento) => window.addEventListener(evento, registarAtividade, { passive: true }));

    const verificar = () => {
      // Lido sempre do localStorage: outro separador pode já ter renovado.
      const expira = expiracaoDaSessao();
      if (expira === null) return;
      const falta = expira - Date.now();
      if (falta <= 0) {
        // Quem decide é o servidor: um 401 leva ao login com a explicação.
        getUtilizadorAtual().catch(() => undefined);
      } else if (houveAtividade.current && falta < RENOVAR_COM_MENOS_DE) {
        void renovar();
      } else {
        setMinutosEmFalta(falta < AVISAR_COM_MENOS_DE ? Math.ceil(falta / MINUTO) : null);
      }
    };
    verificar();
    const intervalo = window.setInterval(verificar, VERIFICAR_A_CADA);
    // Ao voltar a um separador esquecido, os temporizadores podem estar atrasados.
    document.addEventListener('visibilitychange', verificar);
    // Ao retroceder, o browser pode repor uma cópia da página tal como estava,
    // com dados, mesmo depois de a sessão ter terminado.
    const aoReporPagina = (evento: PageTransitionEvent) => {
      if (evento.persisted && !localStorage.getItem('token')) window.location.replace('/login');
    };
    window.addEventListener('pageshow', aoReporPagina);
    return () => {
      eventos.forEach((evento) => window.removeEventListener(evento, registarAtividade));
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', verificar);
      window.removeEventListener('pageshow', aoReporPagina);
    };
  }, [renovar]);

  return (
    <Modal show={minutosEmFalta !== null} onHide={() => void renovar()} centered backdrop="static">
      <Modal.Header>
        <Modal.Title as="h2" className="h6 fw-bold mb-0">A sua sessão está a terminar</Modal.Title>
      </Modal.Header>
      <Modal.Body className="small">
        Por falta de atividade, a sessão termina dentro de {minutosEmFalta} minuto{minutosEmFalta === 1 ? '' : 's'}.
        O que não estiver guardado perde-se.
        {erro && <div className="alert alert-danger py-2 mt-2 mb-0" role="alert">{erro}</div>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="light" className="border" onClick={logout}>Sair</Button>
        <Button variant="success" onClick={() => void renovar()} autoFocus>Continuar sessão</Button>
      </Modal.Footer>
    </Modal>
  );
}
