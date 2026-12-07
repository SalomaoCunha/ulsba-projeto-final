import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

// Profissionais e funções no formato devolvido pela API (snake_case).
const profissionaisIniciais = [
  { id: 10, nome: 'Enf. Ana Silva', funcao: 'Enfermeira', ativo: true, contacto_telefonico: null },
  { id: 11, nome: 'Dr. Bruno Costa', funcao: 'Médico', ativo: true, contacto_telefonico: '284000000' },
  { id: 12, nome: 'Enf. Carla Dias', funcao: 'Enfermeira', ativo: true, contacto_telefonico: null },
  { id: 13, nome: 'Psic. Duarte Reis', funcao: 'Psicólogo', ativo: false, contacto_telefonico: null },
];
const funcoesIniciais = [
  { id: 1, designacao: 'Enfermeira' },
  { id: 2, designacao: 'Médico' },
  { id: 3, designacao: 'Psicólogo' },
];

async function prepararEquipas(page: Page) {
  await prepararPagina(page);
  const profissionais = [...profissionaisIniciais];
  const funcoes = [...funcoesIniciais];
  const pedidos: { metodo: string; caminho: string; corpo: unknown }[] = [];

  // Registadas depois de prepararPagina, têm prioridade sobre o mock genérico.
  await page.route('**/api/v1/equipas/**', async (route) => {
    const pedido = route.request();
    const caminho = new URL(pedido.url()).pathname.replace('/api/v1', '');
    const corpo = pedido.postDataJSON?.() ?? null;
    pedidos.push({ metodo: pedido.method(), caminho, corpo });

    if (caminho === '/equipas/profissionais' && pedido.method() === 'GET') {
      await route.fulfill({ json: profissionais });
    } else if (caminho === '/equipas/funcoes' && pedido.method() === 'GET') {
      await route.fulfill({ json: funcoes });
    } else if (caminho === '/equipas/funcoes' && pedido.method() === 'POST') {
      const criada = { id: 4, designacao: corpo.designacao };
      funcoes.push(criada);
      await route.fulfill({ status: 201, json: criada });
    } else if (caminho === '/equipas/profissionais' && pedido.method() === 'POST') {
      const funcao = funcoes.find((f) => f.id === corpo.funcao_id)!.designacao;
      await route.fulfill({
        status: 201,
        json: { id: 20, nome: corpo.nome, funcao, ativo: true, contacto_telefonico: corpo.contacto_telefonico },
      });
    } else if (caminho === '/equipas/profissionais/11' && pedido.method() === 'PUT') {
      const funcao = funcoes.find((f) => f.id === corpo.funcao_id)!.designacao;
      await route.fulfill({
        json: { id: 11, nome: corpo.nome, funcao, ativo: true, contacto_telefonico: corpo.contacto_telefonico },
      });
    } else if (caminho === '/equipas/profissionais/13/reativar') {
      await route.fulfill({ json: { reativado: true } });
    } else {
      await route.fulfill({ status: 404, json: { detail: `Sem mock para ${caminho}` } });
    }
  });

  await page.goto('/equipas');
  await expect(page.getByRole('heading', { name: 'Equipas', level: 1 })).toBeVisible();
  return pedidos;
}

test('lista as equipas e reativa um profissional inativo', async ({ page }) => {
  const pedidos = await prepararEquipas(page);
  await expect(page.getByRole('heading', { name: 'Equipa A' })).toBeVisible();
  await expect(page.getByText('Dr. Bruno Costa — Médico')).toBeVisible();

  const inativos = page.getByRole('region', { name: 'Profissionais inativos' });
  await expect(inativos.getByText('Psic. Duarte Reis')).toBeVisible();
  await inativos.getByRole('button', { name: 'Reativar' }).click();
  await expect(page.getByRole('region', { name: 'Profissionais inativos' })).toHaveCount(0);
  expect(pedidos.some((p) => p.caminho === '/equipas/profissionais/13/reativar')).toBe(true);
});

test('no modal da equipa cria função e profissional, que fica membro, e edita outro profissional', async ({ page }) => {
  const pedidos = await prepararEquipas(page);
  await page.getByRole('button', { name: 'Editar equipa A' }).click();
  const modal = page.getByRole('dialog', { name: 'Editar equipa' });
  await expect(modal.getByLabel('Código *')).toHaveValue('A');

  // Novo profissional com uma função clínica criada na hora.
  await modal.getByRole('button', { name: 'Novo profissional' }).click();
  await modal.getByLabel('Nome *').fill('Fisio. Eva Lopes');
  await modal.getByRole('button', { name: 'Criar nova função clínica' }).click();
  await modal.getByLabel('Designação da nova função').fill('Fisioterapeuta');
  await modal.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await expect(modal.getByLabel('Função *')).toHaveValue('4');
  await modal.getByRole('button', { name: 'Criar profissional' }).click();
  await expect(modal.getByRole('checkbox', { name: 'Fisio. Eva Lopes — Fisioterapeuta' })).toBeChecked();

  // Edição inline de um profissional existente.
  await modal.getByRole('button', { name: 'Editar Dr. Bruno Costa' }).click();
  await modal.getByLabel('Nome do profissional').fill('Dr. Bruno Costa Neves');
  await modal.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(modal.getByRole('checkbox', { name: 'Dr. Bruno Costa Neves — Médico' })).toBeChecked();

  expect(pedidos.map((p) => `${p.metodo} ${p.caminho}`)).toEqual(expect.arrayContaining([
    'POST /equipas/funcoes',
    'POST /equipas/profissionais',
    'PUT /equipas/profissionais/11',
  ]));
});

test('o botão Novo Profissional abre o modal próprio', async ({ page }) => {
  await prepararEquipas(page);
  await page.getByRole('button', { name: 'Novo Profissional' }).click();
  const modal = page.getByRole('dialog', { name: 'Novo profissional' });
  await modal.getByLabel('Nome *').fill('Enf. Rui Mota');
  await modal.getByLabel('Função clínica *').selectOption('1');
  await modal.getByRole('button', { name: 'Criar profissional' }).click();
  await expect(page.getByRole('dialog', { name: 'Novo profissional' })).toHaveCount(0);
});
