import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

// Num telemóvel, um toque normal (não longo) tem de abrir o dia para agendar.
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

const PREVISAO = {
  distancia_km: 12.4, geometria: null, tempos_viagem_min: [15, 15],
  horarios_visitas: [{ utente_id: 1, paragem_ordem: 1, inicio: '09:45:00', fim: '10:15:00' }],
  regresso_previsto: '10:30:00', duracao_visita_min: 30, duracao_visita_max: 60,
};

test.beforeEach(async ({ page }) => {
  await prepararPagina(page);
  await page.goto('/agenda');
  await expect(page.locator('.rbc-month-view')).toBeVisible();
});

const fechar = async (page: Page) => {
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
  await expect(page.getByRole('dialog')).toBeHidden();
};

test('mês: tocar num dia vazio abre o formulário desse dia', async ({ page }) => {
  // Toca por baixo do número 18, no fundo da célula.
  const numero = page.locator('.rbc-date-cell').filter({ hasText: /^18$/ });
  const semana = page.locator('.rbc-month-row').filter({ has: numero });
  // A semana inteira: se só o número estiver no ecrã, o toque cai fora dele.
  await semana.evaluate((linha) => linha.scrollIntoView({ block: 'center' }));
  const linha = (await semana.boundingBox())!;
  const caixa = (await numero.boundingBox())!;
  await page.touchscreen.tap(caixa.x + caixa.width / 2, linha.y + linha.height - 10);
  await expect(page.getByRole('dialog')).toContainText('Equipa da volta · 18/11/2026');
});

test('semana: lista por dia, com eventos e botão para agendar em cada um', async ({ page }) => {
  await page.locator('.rbc-date-cell').filter({ hasText: /^10$/ }).getByRole('button').tap(); // abre o dia 10
  await page.getByRole('button', { name: 'Semana', exact: true }).tap();
  await expect(page.locator('.rbc-time-view')).toBeHidden();
  await expect(page.locator('.agenda-dia-mobile')).toHaveCount(7);
  await expect(page.locator('.agenda-dia-mobile').filter({ hasText: '10 de novembro' })).toContainText('Volta Beja Centro');
  await page.getByRole('button', { name: /Agendar volta: .*11 de novembro/ }).tap();
  await expect(page.getByRole('dialog')).toContainText('Equipa da volta · 11/11/2026');
});

test('dia: tocar numa hora vazia ou no botão abre o formulário', async ({ page }) => {
  await page.getByRole('button', { name: 'Dia', exact: true }).tap();
  await expect(page.getByText('Não há eventos neste dia')).toBeVisible();
  await page.locator('.rbc-day-slot').tap({ position: { x: 100, y: 60 } });
  await expect(page.getByRole('dialog')).toContainText('Equipa da volta · 01/11/2026');
  await fechar(page);
  await page.getByRole('button', { name: 'Dia seguinte' }).tap();
  await page.getByRole('button', { name: 'Agendar volta neste dia' }).tap();
  await expect(page.getByRole('dialog')).toContainText('Equipa da volta · 02/11/2026');
});

test('deslizar o calendário faz scroll e não abre nenhum dia', async ({ page, context }) => {
  const mes = page.locator('.rbc-month-view');
  const antes = (await mes.boundingBox())!.y;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 700 }] });
  for (let y = 680; y >= 400; y -= 20) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await mes.boundingBox())!.y).toBeLessThan(antes - 100);
  await expect(page.getByRole('dialog')).toBeHidden();
});

for (const largura of [320, 390]) {
  test(`formulário de nova volta cabe no modal a ${largura}px`, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.route('**/api/v1/voltas/prever-horarios', (route) => route.fulfill({ json: PREVISAO }));
    await page.getByRole('button', { name: 'Dia', exact: true }).tap();
    await page.getByRole('button', { name: 'Agendar volta neste dia' }).tap();
    const modal = page.getByRole('dialog');
    await modal.getByLabel('1. Equipa da volta').selectOption({ label: 'Equipa A' });
    await modal.getByLabel('Selecionar viatura disponível').selectOption({ index: 1 });
    await modal.getByRole('checkbox', { name: /Maria Santos/ }).check();
    await expect(modal.getByLabel('Início da visita de Maria Santos')).toBeVisible();

    // Nada pode sair pela direita do corpo do modal (o mapa recorta-se a si próprio).
    const foraDoModal = await modal.locator('.modal-body').evaluate((corpo) => {
      const limite = corpo.getBoundingClientRect().right;
      return [...corpo.querySelectorAll('*')]
        .filter((el) => !el.closest('.leaflet-container') && el.getBoundingClientRect().right > limite + 0.5)
        .map((el) => el.outerHTML.slice(0, 120));
    });
    expect(foraDoModal).toEqual([]);
    // As horas têm de caber inteiras no campo.
    const campo = modal.getByLabel('Início da visita de Maria Santos');
    expect((await campo.boundingBox())!.width).toBeGreaterThan(90);
  });
}
