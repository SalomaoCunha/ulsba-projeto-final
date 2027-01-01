import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

const base = {
  data_nascimento: '1940-05-10', ultima_visita: null, contacto_telefonico: null, equipa_responsavel_codigo: 'A',
  urgencia_designacao: 'Urgente 0 dias', local_tipo: 'DOMICILIO', complexidade_designacao: 'Complexo', morada: 'Rua 1',
  codigo_postal: '7800-001', localidade: 'Beja', concelho: 'Beja', cuidador_principal_nome: null, situacao_clinica: null,
  notas: null, estado: 'ATIVO', lat: 38.016, lng: -7.872,
};
// 1 e 2 vivem no mesmo lar; 3 em Moura; 4 está inativo; 5 ainda não tem triagem.
const utentes = [
  { ...base, utente_id: 1, numero_utente: 'U1', nome: 'Maria Santos', local_tipo: 'LAR' },
  { ...base, utente_id: 2, numero_utente: 'U2', nome: 'João Pereira', local_tipo: 'LAR', urgencia_designacao: 'Urgente 1 dia' },
  { ...base, utente_id: 3, numero_utente: 'U3', nome: 'Ana Costa', concelho: 'Moura', localidade: 'Moura', lat: 38.14, lng: -7.45, urgencia_designacao: 'Não urgente 1' },
  { ...base, utente_id: 4, numero_utente: 'U4', nome: 'Rui Inativo', estado: 'INATIVO', lat: 38.03, lng: -7.8 },
  { ...base, utente_id: 5, numero_utente: 'U5', nome: 'Rita Nova', estado: 'REFERENCIADO', urgencia_designacao: null, lat: 38.0, lng: -7.9 },
];

async function preparar(page: Page, visitasFalham = false) {
  await prepararPagina(page);
  await page.route('**/api/v1/utentes?*', (route) => route.fulfill({ json: utentes }));
  if (visitasFalham) await page.route('**/api/v1/voltas/visitas?*', (route) => route.fulfill({ status: 500, json: { detail: 'erro' } }));
}

test('dashboard: ativos por omissão, interseção, contadores e limpar', async ({ page }) => {
  await preparar(page);
  await page.goto('/');
  const resumo = page.getByRole('group', { name: 'Resumo dos utentes' });
  await expect(resumo).toContainText('Utentes no mapa: 3');
  await expect(page.getByText('Filtros do mapa (1)')).toBeVisible();

  await page.getByRole('button', { name: 'Urgente 0 dias' }).click();
  await page.getByRole('button', { name: 'Urgente 1 dia' }).click();
  await expect(resumo).toContainText('Utentes no mapa: 2');
  await page.getByLabel('Concelho').selectOption('Moura');
  await expect(resumo).toContainText('Utentes no mapa: 0');

  await page.getByRole('button', { name: 'Limpar todos os filtros' }).click();
  await expect(resumo).toContainText('Utentes no mapa: 5');
  await expect(resumo).toContainText('Não urgentes: 1');
  await expect(resumo).toContainText('Sem prioridade: 1');
});

test('dashboard: filtrar enquadra o mapa e o popup abre a ficha', async ({ page }) => {
  await preparar(page);
  await page.goto('/');
  await page.getByLabel('Concelho').selectOption('Moura');
  await page.locator('.leaflet-marker-icon[title="Ana Costa"]').click();
  await expect(page.locator('.leaflet-popup')).not.toContainText('Urgente');
  await expect(page.getByRole('heading', { name: 'Legenda' })).toBeHidden(); // não pode tapar o popup
  await page.getByRole('button', { name: 'Abrir ficha do utente' }).click();
  await expect(page.locator('.dashboard-col-ficha')).toContainText('Ana Costa');
  await page.locator('.leaflet-popup-close-button').click();
  await expect(page.getByRole('heading', { name: 'Legenda' })).toBeVisible();
});

test('dashboard: utentes do mesmo lar partilham um pino com a lista', async ({ page }) => {
  await preparar(page);
  await page.goto('/');
  await page.getByLabel('Tipo de local').selectOption('Lar');
  await expect(page.locator('.leaflet-marker-icon')).toHaveCount(1);
  const pino = page.locator('.leaflet-marker-icon[title="Maria Santos, João Pereira"]');
  await expect(pino.locator('.mapa-pino-total')).toHaveText('2');
  await pino.click();
  await expect(page.locator('.leaflet-popup')).toContainText('Maria Santos');
  await expect(page.locator('.leaflet-popup')).toContainText('João Pereira');
  await expect(page.getByRole('img', { name: 'Prioridade: Urgente 0 dias' })).toHaveCSS('background-color', 'rgb(224, 57, 43)');
  await expect(page.getByRole('img', { name: 'Prioridade: Urgente 1 dia' })).toHaveCSS('background-color', 'rgb(239, 138, 28)');
});

test('mapa: estado das visitas, várias prioridades e ponto de referência', async ({ page }) => {
  await preparar(page);
  await page.goto('/mapa');
  await page.getByRole('button', { name: 'Filtros (1)' }).click();
  const contador = page.getByText('Utentes no mapa', { exact: true }).locator('..');
  await expect(contador).toContainText('3');

  // A visita da Maria (utente 1) é a 10/11 e o relógio está em 01/11.
  await page.getByLabel('Estado das visitas').selectOption('FUTUROS');
  await expect(contador).toContainText('1');
  await page.getByLabel('Estado das visitas').selectOption('');

  await page.getByRole('button', { name: 'Filtrar por prioridade' }).click();
  await page.getByLabel('Urgente 0 dias').check();
  await page.getByLabel('Não urgente 1').check();
  await expect(contador).toContainText('2');
  await page.getByLabel('Urgente 0 dias').uncheck();
  await page.getByLabel('Não urgente 1').uncheck();
  await page.keyboard.press('Escape');

  await page.getByLabel('Proximidade').selectOption('20');
  await expect(contador).toContainText('2');
  await page.getByRole('button', { name: 'Escolher no mapa' }).click();
  await page.locator('.leaflet-container').click({ position: { x: 400, y: 250 } });
  await expect(page.getByText('Ponto no mapa (', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Usar a Base' }).click();
  await expect(page.getByText('Hospital de Beja')).toBeVisible();
});

test('se as visitas não carregarem, o filtro fica desativado com aviso', async ({ page }) => {
  await preparar(page, true);
  await page.goto('/');
  await expect(page.getByLabel('Estado das visitas')).toBeDisabled();
  await expect(page.getByText('Não foi possível carregar as visitas.')).toBeVisible();
});

test('lista de utentes: inativos só a pedido e filtro de visitas funcional', async ({ page }) => {
  await preparar(page);
  await page.goto('/utentes');
  const linhas = page.locator('tbody tr');
  await expect(linhas).toHaveCount(4);
  await page.getByRole('button', { name: 'Filtros' }).click();
  await page.getByLabel('Estado das visitas').selectOption('FUTUROS');
  await expect(linhas).toHaveCount(1);
  await expect(linhas).toContainText('Maria Santos');
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await page.locator('select').filter({ hasText: 'Todos (exceto inativos)' }).selectOption('Inativo');
  await expect(linhas).toHaveCount(1);
  await expect(linhas).toContainText('Rui Inativo');
});
