import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { prepararPagina } from './fixtures';

test('CSV: só exporta quando os dados correspondem aos filtros visíveis', async ({ page }) => {
  await prepararPagina(page);
  let libertar = () => {};
  const espera = new Promise<void>((resolve) => { libertar = resolve; });
  await page.route('**/api/v1/relatorios/resumo?*', async (route) => {
    const concelho = new URL(route.request().url()).searchParams.get('concelho');
    if (concelho) await espera;
    await route.fulfill({ json: {
      agrupamento: 'dia', resumo: { total_utentes: concelho ? 7 : 40, visitas_hoje: 0, urgentes_pendentes: 0 },
      visitas_por_periodo: [], utentes_por_prioridade: [],
    } });
  });
  await page.goto('/relatorios');
  const exportar = page.getByRole('button', { name: 'Exportar CSV' });
  await expect(exportar).toBeEnabled();

  await page.getByLabel('Concelho').selectOption('Moura');
  await expect(exportar).toBeDisabled();
  libertar();
  await expect(exportar).toBeEnabled();

  const [ficheiro] = await Promise.all([page.waitForEvent('download'), exportar.click()]);
  const texto = await readFile(await ficheiro.path(), 'utf8');
  expect(texto.charCodeAt(0)).toBe(0xfeff);
  expect(texto).toContain('"Filtro";"Concelho";"Moura"');
  expect(texto).toContain('"Utentes";"Resumo";"7"');
});
