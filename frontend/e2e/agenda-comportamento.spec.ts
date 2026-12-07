import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

// Comportamento da Agenda (perspetivas, filtros, modal do dia e parâmetros
// da URL), complementar aos testes de layout de agenda.spec.ts.

test.beforeEach(async ({ page }) => {
  await prepararPagina(page);
  await page.setViewportSize({ width: 1280, height: 900 });
});

// Clica na zona vazia de um dia da grelha mensal (fundo da linha, abaixo dos
// eventos) para abrir o modal desse dia via onSelectSlot.
async function clicarNoDia(page: Page, dia: string) {
  const celula = page.locator('.rbc-date-cell').filter({ hasText: new RegExp(`^${dia}$`) }).first();
  const linha = page.locator('.rbc-month-row').filter({ has: celula });
  const caixaCelula = await celula.boundingBox();
  const caixaLinha = await linha.boundingBox();
  if (!caixaCelula || !caixaLinha) throw new Error(`Dia ${dia} sem caixa visível`);
  await page.mouse.click(caixaCelula.x + caixaCelula.width / 2, caixaLinha.y + caixaLinha.height - 6);
}

test('modal do dia: lista a volta existente e permite agendar outra', async ({ page }) => {
  await page.goto('/agenda');
  await expect(page.locator('.rbc-month-view')).toBeVisible();

  await clicarNoDia(page, '10');
  const modal = page.getByRole('dialog');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('09:00 → 13:00');
  await expect(modal).toContainText('Equipa A · AA-12-BB');

  await modal.getByRole('button', { name: 'Agendar outra volta neste dia' }).click();
  await expect(modal.getByRole('button', { name: 'Agendar outra volta neste dia' })).toBeHidden();
});

test('clicar num bloqueio abre o dia com o aviso de viatura bloqueada', async ({ page }) => {
  await page.goto('/agenda');
  await page.locator('.rbc-event').filter({ hasText: 'Manutenção' }).first().click();

  const modal = page.getByRole('dialog');
  await expect(modal).toContainText('Viaturas bloqueadas neste dia');
  await expect(modal).toContainText('AA-12-BB — Manutenção (Revisão programada)');
});

test('trocar de perspetiva muda filtros e legenda', async ({ page }) => {
  await page.goto('/agenda');
  await expect(page.getByLabel('Selecionar equipa')).toBeVisible();

  await page.getByRole('button', { name: 'Profissional' }).click();
  await expect(page.getByLabel('Selecionar profissional')).toBeVisible();
  await expect(page.getByLabel('Selecionar equipa')).toHaveCount(0);
  await expect(page.getByLabel('Selecionar viatura')).toBeVisible();

  await page.getByRole('button', { name: 'Utente' }).click();
  await expect(page.getByLabel('Selecionar utente')).toBeVisible();
  await expect(page.getByLabel('Selecionar viatura')).toHaveCount(0);
  await expect(page.getByText('Vista Utente · Todos os utentes')).toBeVisible();
  await expect(page.locator('.rbc-event')).toContainText('Maria Santos');
});

test('filtro de equipa é enviado à API e aparece no subtítulo', async ({ page }) => {
  await page.goto('/agenda');
  await expect(page.locator('.rbc-month-view')).toBeVisible();

  const pedido = page.waitForRequest((req) => {
    const url = new URL(req.url());
    return url.pathname === '/api/v1/voltas' && url.searchParams.get('equipa_id') === '2';
  });
  await page.getByLabel('Selecionar equipa').selectOption('2');
  await pedido;
  await expect(page.getByText('Vista Unidade · Equipa B · Todas as viaturas')).toBeVisible();
});

test('parâmetros da URL escolhem a perspetiva e os filtros iniciais', async ({ page }) => {
  await page.goto('/agenda?utenteId=1');
  await expect(page.getByText('Vista Utente · Maria Santos')).toBeVisible();
  await expect(page.getByLabel('Selecionar utente')).toHaveValue('1');

  await page.goto('/agenda?profissionalId=11&viaturaId=1');
  await expect(page.getByText('Vista Profissional · Dr. Bruno Costa (Médico · Eq. A)')).toBeVisible();
  await expect(page.getByLabel('Selecionar viatura')).toHaveValue('1');
});
