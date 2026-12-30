import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

const nomes = (page: Page) => page.locator('tbody tr td:nth-child(2)').allInnerTexts();

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepararPagina(page);
  await page.goto('/utentes');
  await expect(page.getByRole('heading', { name: 'Lista de Utentes' })).toBeVisible();
});

test('clicar no título de uma coluna ordena a lista e voltar a clicar inverte', async ({ page }) => {
  expect(await nomes(page)).toEqual(['Ana Costa', 'João Pereira', 'Maria Santos']);
  await page.getByRole('button', { name: 'Prioridade' }).click();
  expect(await nomes(page)).toEqual(['Maria Santos', 'João Pereira', 'Ana Costa']);
  await expect(page.getByRole('columnheader', { name: 'Prioridade' })).toHaveAttribute('aria-sort', 'ascending');
  await page.getByRole('button', { name: 'Prioridade' }).click();
  expect(await nomes(page)).toEqual(['Ana Costa', 'João Pereira', 'Maria Santos']);
});

test('cancelar a edição descarta as alterações', async ({ page }) => {
  const linha = page.locator('tbody tr', { hasText: 'Maria Santos' });
  await linha.getByTitle('Editar').click();
  await page.getByLabel('Nome', { exact: true }).fill('Nome por engano');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await linha.getByTitle('Editar').click();
  await expect(page.getByLabel('Nome', { exact: true })).toHaveValue('Maria Santos');
});

test('desativar um utente com visitas marcadas avisa que são canceladas', async ({ page }) => {
  await page.route('**/api/v1/utentes/1/visitas-marcadas', (rota) => rota.fulfill({
    json: [{ visita_id: 5, volta_id: 8, data: '2026-11-10', inicio_previsto: null, unica_da_volta: true }],
  }));
  let pedido: unknown;
  await page.route('**/api/v1/utentes/1/inativar', (rota) => {
    pedido = rota.request().postDataJSON();
    return rota.fulfill({ status: 409, json: { detail: 'Só para o teste.' } });
  });
  await page.locator('tbody tr', { hasText: 'Maria Santos' }).getByTitle('Editar').click();
  await page.getByRole('button', { name: 'Desativar' }).click();
  await expect(page.getByText('10/11/2026, Volta #8')).toBeVisible();
  await page.getByLabel('Motivo para desativar o utente').fill('Alta');
  await page.getByRole('button', { name: 'Cancelar visitas e desativar' }).click();
  await expect(page.getByText('Só para o teste.')).toBeVisible();
  expect(pedido).toEqual({ motivo: 'Alta', cancelar_visitas: true });
});
