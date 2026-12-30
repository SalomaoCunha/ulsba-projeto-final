import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

const visita = (id: number, nome: string) => ({
  visita_id: id, utente_id: id, utente_nome: nome, visita_estado: 'PLANEADA',
  inicio_previsto: '2026-12-08T09:44:00Z', fim_previsto: '2026-12-08T10:14:00Z',
  inicio_real: null, fim_real: null, urgencia_designacao: null, urgencia_cor: null,
});

const volta = {
  id: 1, data: '2026-12-08', designacao: null, estado: 'CONFIRMADA', equipa_id: 1, equipa_codigo: 'A',
  viatura_id: 1, viatura_matricula: 'AA-12-BB', partida_prevista: '2026-12-08T09:30:00Z',
  regresso_previsto: '2026-12-08T11:30:00Z', partida_real: null, regresso_real: null,
  distancia_estimada_km: null as number | null, distancia_real_km: null,
  percurso: null as [number, number][] | null,
  paragens: [
    { ordem: 1, local_nome: null, local_morada: 'Rua Fictícia, 1', local_localidade: 'Serpa', lat: 37.944, lng: -7.598, visitas: [visita(1, 'Utente Um')] },
    { ordem: 2, local_nome: null, local_morada: 'Rua Fictícia, 2', local_localidade: 'Moura', lat: 38.14, lng: -7.45, visitas: [visita(2, 'Utente Dois')] },
  ],
};

async function abrirVolta(page: Page, dados: typeof volta) {
  await prepararPagina(page);
  await page.route('**/api/v1/voltas/1', (rota) => rota.fulfill({ json: dados }));
  await page.goto('/agenda/voltas/1');
}

const linhas = (page: Page) => page.locator('.leaflet-overlay-pane path[fill="none"]');

const hospital = (page: Page) => page.getByTitle('Hospital de Beja (saída e regresso)');

test('sem rota por estrada, o mapa não liga as paragens em linha reta', async ({ page }) => {
  await abrirVolta(page, volta);
  await expect(page.getByText('Percurso por estrada ainda por calcular.')).toBeVisible();
  await expect(hospital(page)).toBeVisible();
  await expect(linhas(page)).toHaveCount(0);
});

test('com rota, o mapa mostra o percurso e a Base, e as moradas têm localidade', async ({ page }) => {
  await abrirVolta(page, {
    ...volta,
    distancia_estimada_km: 122.4,
    percurso: [[38.016, -7.872], [37.98, -7.75], [37.944, -7.598], [38.05, -7.5], [38.14, -7.45], [38.09, -7.65], [38.016, -7.872]],
  });
  await expect(hospital(page)).toBeVisible();
  await expect(page.getByText('Hospital (saída e regresso)')).toBeVisible();
  // O percurso são duas linhas: a azul e, por baixo, o contorno branco.
  await expect(linhas(page)).toHaveCount(2);
  await expect(page.getByText('Distância por estrada')).toBeVisible();
  await expect(page.getByText('Rua Fictícia, 1, Serpa').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Rua Fictícia, 2, Moura').filter({ visible: true }).first()).toBeVisible();
});
