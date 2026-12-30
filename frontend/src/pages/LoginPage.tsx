import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch, lerAvisoLogin, limparAvisoLogin } from '../services/apiClient';

// O servidor adormece quando não é usado; a partir daqui explica-se a demora.
const DEMORA_MS = 4000;

// Página de autenticação. Os campos vêm pré-preenchidos com uma conta de teste
// (coordenador) só para facilitar o desenvolvimento/demonstração — não há aqui
// nenhuma validação de credenciais no frontend, isso é feito pelo backend.
export default function LoginPage() {
  const [email, setEmail] = useState('coordenador.teste@ulsba.invalid');
  const [password, setPassword] = useState('Teste@1234');
  const [erro, setErro] = useState('');
  const [loading, setLoading] = useState(false);
  const [demorado, setDemorado] = useState(false);
  // Porque é que a pessoa veio parar ao login (ex.: a sessão terminou).
  const [aviso] = useState(lerAvisoLogin);
  const navigate = useNavigate();

  useEffect(limparAvisoLogin, []);

  // Submete as credenciais ao endpoint de login; se a API devolver um token,
  // guarda-o no localStorage (é lido pelo apiClient em pedidos seguintes) e
  // navega para a página principal. Em caso de erro mostra a mensagem da API.
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');
    setLoading(true);
    const temporizador = window.setTimeout(() => setDemorado(true), DEMORA_MS);

    try {
      const data = await apiFetch<{ access_token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      if (data.access_token) {
        localStorage.setItem('token', data.access_token);
        navigate('/');
      }
    } catch (err) {
      const mensagem = err instanceof Error ? err.message : 'Erro ao efetuar login. Verifique as credenciais.';
      setErro(mensagem);
    } finally {
      window.clearTimeout(temporizador);
      setDemorado(false);
      setLoading(false);
    }
  };

  return (
    <div className="container-fluid vh-100 d-flex align-items-center justify-content-center bg-light">
      <div className="card shadow-sm border-0 p-4" style={{ width: '100%', maxWidth: '400px' }}>
        <div className="text-center mb-4">
          <h1 className="h4 fw-bold text-success">Cuidados Domiciliários</h1>
          <p className="text-muted small">ULSBA - Autenticação na Plataforma</p>
        </div>

        {aviso && !erro && <div className="alert alert-info py-2 small" role="status">{aviso}</div>}
        {erro && <div className="alert alert-danger py-2 small" role="alert">{erro}</div>}

        <form onSubmit={handleLogin}>
          <div className="mb-3">
            <label htmlFor="login-email" className="form-label small fw-medium text-muted">E-mail</label>
            <input
              id="login-email"
              autoComplete="username"
              type="email"
              className="form-control"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="mb-4">
            <label htmlFor="login-password" className="form-label small fw-medium text-muted">Palavra-passe</label>
            <input
              id="login-password"
              autoComplete="current-password"
              type="password"
              className="form-control"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button type="submit" className="btn btn-success w-100 py-2 shadow-sm" disabled={loading}>
            {loading ? 'A entrar...' : 'Entrar'}
          </button>
          {demorado && (
            <p className="text-muted small text-center mt-3 mb-0" role="status">
              O servidor estava parado e está a arrancar. Pode demorar cerca de um minuto.
            </p>
          )}
        </form>
      </div>
    </div>
  );
}