import { apiFetch } from './apiClient';

// Dados do profissional autenticado, devolvidos pelo endpoint /auth/me.
// "vista_geral" indica se o utilizador pode ver dados de todas as equipas (não só a sua).
export interface UtilizadorAtual {
  id: number;
  nome: string;
  perfil: string;
  vista_geral: boolean;
}

// Obtém o utilizador autenticado atual, com base no token guardado em localStorage.
export async function getUtilizadorAtual(): Promise<UtilizadorAtual> {
  return apiFetch<UtilizadorAtual>('/auth/me');
}

// Termina a sessão: remove o token local e vai para o login. Com replace, a
// página onde se estava não fica no histórico do browser.
export function logout() {
  localStorage.removeItem('token');
  window.location.replace('/login');
}

// Hora a que o token guardado expira (ms), ou null se não for um JWT legível.
export function expiracaoDaSessao(): number | null {
  try {
    const conteudo = localStorage.getItem('token')?.split('.')[1] ?? '';
    const { exp } = JSON.parse(atob(conteudo.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

// Troca o token atual por um novo, com a duração completa.
export async function renovarSessao(): Promise<void> {
  const anterior = localStorage.getItem('token');
  const { access_token } = await apiFetch<{ access_token: string }>('/auth/renovar', { method: 'POST' });
  // Se entretanto se carregou em "Sair", não se volta a abrir a sessão.
  if (localStorage.getItem('token') === anterior) localStorage.setItem('token', access_token);
}
