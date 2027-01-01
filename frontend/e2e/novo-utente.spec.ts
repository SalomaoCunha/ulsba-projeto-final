import { expect, test } from '@playwright/test';
import { prepararPagina } from './fixtures';

test('local novo: o erro do código postal aparece junto do campo e o mapa não tapa nada', async ({ page }) => {
  await prepararPagina(page);
  await page.route('**/api/v1/locais', (rota) => rota.fulfill({ json: [{ id: 1, tipo: 'DOMICILIO', nome: null, morada: 'Rua 1', localidade: 'Beja', concelho: 'Beja' }] }));
  await page.route('**/api/v1/locais/concelhos', (rota) => rota.fulfill({ json: [{ id: 1, nome: 'Beja' }] }));
  await page.goto('/utentes/novo');
  await page.getByRole('button', { name: 'Criar novo local' }).click();
  const postal = page.getByLabel('Código postal');
  await postal.fill('7800');
  await page.getByLabel('Localidade *').focus();
  const erro = page.getByText('Código postal inválido, use o formato 7800-123.');
  await expect(erro).toBeVisible();
  await expect(postal).toHaveAttribute('aria-invalid', 'true');
  const [campo, mensagem] = [(await postal.boundingBox())!, (await erro.boundingBox())!];
  expect(mensagem.y - (campo.y + campo.height)).toBeLessThan(20);
  await page.getByLabel('Localidade *').fill('Serpa');
  await expect(erro).toBeVisible();

  // Ao guardar, o ecrã e o cursor vão para o campo com erro.
  await page.locator('[name=numeroUtente]').fill('123');
  await page.locator('[name=nome]').first().fill('Teste');
  await page.locator('[name=dataNascimento]').fill('1960-01-01');
  await page.getByLabel('Morada *').fill('Rua de Serpa');
  await page.getByRole('button', { name: /Guardar/ }).click();
  await expect(postal).toBeFocused();
  await expect(postal).toBeInViewport();

  await postal.fill('7800-123');
  await expect(erro).toHaveCount(0);
  await page.getByRole('button', { name: /Guardar/ }).click();
  await expect(page.getByText('Confirma ou ajusta a localização no mapa antes de continuar.')).toBeVisible();

  const mapa = (await page.locator('.leaflet-container').boundingBox())!;
  const texto = (await page.getByText('Confirma a localização no mapa antes de guardar.', { exact: false }).boundingBox())!;
  expect(texto.y).toBeGreaterThanOrEqual(mapa.y + mapa.height);
});
