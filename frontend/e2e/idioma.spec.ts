import { expect, test } from '@playwright/test';
import { prepararPagina } from './fixtures';

// Com lang="en" o browser oferecia-se para traduzir a aplicação e trocava
// "utente" por "usuário" (feedback das docentes, 2026-12-29).
test('a página declara português de Portugal e recusa tradução automática', async ({ page }) => {
  await prepararPagina(page);
  await page.goto('/');

  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', 'pt-PT');
  await expect(html).toHaveAttribute('translate', 'no');
  await expect(page.locator('meta[name="google"]')).toHaveAttribute('content', 'notranslate');
});
