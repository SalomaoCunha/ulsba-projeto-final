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

test('depois de sair, retroceder não mostra a página guardada pelo browser', async ({ page }) => {
  await prepararPagina(page);
  await page.goto('/equipas');
  await expect(page.getByRole('heading', { name: 'Equipas' })).toBeVisible();
  const repor = () => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await repor();
  await expect(page.getByRole('heading', { name: 'Equipas' })).toBeVisible(); // com sessão, fica onde estava
  await page.evaluate(() => window.localStorage.removeItem('token'));
  await repor();
  await expect(page).toHaveURL(/\/login$/);
});

test('uma renovação a meio não volta a abrir a sessão de quem saiu', async ({ page }) => {
  await entrarComToken(page, 30);
  await page.route('**/api/v1/auth/renovar', async (rota) => {
    await page.evaluate(() => window.localStorage.removeItem('token'));
    await rota.fulfill({ json: { access_token: token(120), token_type: 'bearer' } });
  });
  await page.goto('/equipas');
  await page.getByRole('heading', { name: 'Equipas' }).click();
  const resposta = page.waitForResponse('**/auth/renovar');
  await page.clock.fastForward('00:30');
  await resposta;
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.localStorage.getItem('token'))).toBeNull();
});

test('parado, o aviso aparece ao voltar a um separador esquecido e no máximo 65 minutos depois', async ({ page }) => {
  await prepararPagina(page);
  // Como no servidor: cada renovação dá 60 minutos a partir desse momento.
  let agora = 0;
  await page.addInitScript((valor) => window.localStorage.setItem('token', valor), token(60));
  await page.route('**/api/v1/auth/renovar', (rota) => rota.fulfill({ json: { access_token: token(agora + 60), token_type: 'bearer' } }));
  const aviso = page.getByText('A sua sessão está a terminar');
  const avancar = async (minutos: number) => { agora += minutos; await page.clock.fastForward(minutos * 60_000); };
  await page.goto('/equipas');
  await page.getByRole('heading', { name: 'Equipas' }).click(); // último clique
  await avancar(11); // renova-se ainda por causa desse clique
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem('token'))).toBe(token(71));
  await avancar(49);
  await expect(aviso).toBeHidden(); // 60 min depois do clique
  await avancar(7);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(aviso).toBeVisible();
});
