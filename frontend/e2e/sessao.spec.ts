import { expect, test, type Page } from '@playwright/test';
import { AGORA_TESTE, prepararPagina } from './fixtures';

const token = (minutos: number) => {
  const conteudo = Buffer.from(JSON.stringify({ sub: '1', exp: AGORA_TESTE.getTime() / 1000 + minutos * 60 }));
  return `x.${conteudo.toString('base64url')}.x`;
};

async function entrarComToken(page: Page, minutos: number) {
  await prepararPagina(page);
  await page.addInitScript((valor) => window.localStorage.setItem('token', valor), token(minutos));
  await page.route('**/api/v1/auth/renovar', (rota) => rota.fulfill({ json: { access_token: token(120), token_type: 'bearer' } }));
}

test('avisa antes de a sessão terminar por falta de uso e deixa continuar', async ({ page }) => {
  await entrarComToken(page, 20);
  await page.goto('/equipas');
  await expect(page.getByRole('heading', { name: 'Equipas' })).toBeVisible();
  await page.clock.fastForward('10:00');
  await expect(page.getByText('A sua sessão está a terminar')).toBeHidden();
  await page.clock.fastForward('06:00');
  await expect(page.getByText('A sua sessão está a terminar')).toBeVisible();
  await page.getByRole('button', { name: 'Continuar sessão' }).click();
  await expect(page.getByText('A sua sessão está a terminar')).toBeHidden();
  expect(await page.evaluate(() => window.localStorage.getItem('token'))).toBe(token(120));
});

test('renova a sessão sozinha durante o uso', async ({ page }) => {
  await entrarComToken(page, 30);
  await page.goto('/equipas');
  await expect(page.getByRole('heading', { name: 'Equipas' })).toBeVisible();
  await page.getByRole('heading', { name: 'Equipas' }).click();
  await page.clock.fastForward('00:30');
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem('token'))).toBe(token(120));
});

test('com a sessão terminada, o login explica porquê', async ({ page }) => {
  await prepararPagina(page);
  await page.route('**/api/v1/equipas', (rota) => rota.fulfill({ status: 401, json: { detail: 'Token inválido ou expirado' } }));
  await page.goto('/equipas');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('A sua sessão terminou.')).toBeVisible();
});

test('servidor a falhar mostra o erro e deixa tentar novamente', async ({ page }) => {
  await prepararPagina(page);
  let falhar = true;
  await page.route('**/api/v1/utentes*', (rota) => (falhar ? rota.fulfill({ status: 502, body: '' }) : rota.fallback()));
  await page.goto('/utentes');
  await expect(page.getByText('Não foi possível carregar os utentes.')).toBeVisible();
  await expect(page.getByText('Sem utentes para mostrar')).toHaveCount(0);
  falhar = false;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByText('Maria Santos').filter({ visible: true })).toBeVisible();
});

test('um endereço errado mostra a página não encontrada', async ({ page }) => {
  await prepararPagina(page);
  await page.goto('/isto-nao-existe');
  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
  await page.getByRole('link', { name: 'Voltar ao início' }).click();
  await expect(page).toHaveURL(/\/$/);
});
