import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

const visita = {
  visita_id: 1, utente_id: 1, utente_nome: 'Maria Santos', visita_estado: 'PLANEADA',
  inicio_previsto: '2026-11-13T09:44:00Z', fim_previsto: '2026-11-13T10:14:00Z', inicio_real: null, fim_real: null,
  urgencia_designacao: 'Urgente 0 dias', urgencia_cor: '#E0392B',
};
const volta = {
  id: 7, data: '2026-11-13', designacao: null, estado: 'RASCUNHO', motivo_cancelamento: null as string | null,
  equipa_id: 1, equipa_codigo: 'A', viatura_id: 1, viatura_matricula: 'AA-12-BB',
  partida_prevista: '2026-11-13T09:30:00Z', regresso_previsto: '2026-11-13T10:28:00Z', partida_real: null, regresso_real: null,
  distancia_estimada_km: 20, distancia_real_km: null, percurso: null,
  paragens: [{ ordem: 1, local_nome: null, local_morada: 'Rua da Saúde 1', local_localidade: 'Beja', lat: 38.015, lng: -7.863, visitas: [visita] }],
};
const ocorrencia = (id: number, visitaId: number | null, texto: string, anteriores: unknown[] = []) => ({
  id, volta_id: visitaId ? null : 7, visita_id: visitaId, tipo_codigo: 'NOTA', tipo_designacao: 'Nota', visibilidade: 'OPERACIONAL',
  texto, minutos_atraso: null, criada_em: '2026-11-13T11:00:00Z', autor_nome: 'Enf. Ana Silva', versoes_anteriores: anteriores,
});

async function abrir(page: Page, dados: object = volta) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepararPagina(page);
  await page.route('**/api/v1/ocorrencias?*', (rota) => rota.fulfill({ json: [] }));
  await page.route('**/api/v1/voltas/7', (rota) => rota.fulfill({ json: dados }));
  await page.goto('/agenda/voltas/7');
}

test('uma volta em rascunho mostra logo o botão de confirmar', async ({ page }) => {
  await abrir(page);
  await page.route('**/api/v1/voltas/7/confirmar', (rota) => rota.fulfill({ json: { ...volta, estado: 'CONFIRMADA' } }));
  await expect(page.getByText('Sexta-feira, 13 de novembro').filter({ visible: true })).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar volta' }).click();
  await expect(page.getByText('Volta confirmada com sucesso.')).toBeVisible();
  await expect(page.getByText('Volta em rascunho.')).toHaveCount(0);
});

test('reagendar envia os novos dados e mostra o motivo se o servidor recusar', async ({ page }) => {
  await abrir(page);
  const pedidos: unknown[] = [];
  await page.route('**/api/v1/voltas/7/reagendar', (rota) => {
    pedidos.push(rota.request().postDataJSON());
    return pedidos.length === 1
      ? rota.fulfill({ status: 409, json: { detail: 'A viatura já está na Volta #3.' } })
      : rota.fulfill({ json: { ...volta, data: '2026-11-16' } });
  });
  await page.getByRole('button', { name: 'Reagendar volta' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByLabel('Hora de partida')).toHaveValue('09:30');
  await modal.getByLabel('Data').fill('2026-11-16');
  await modal.getByRole('button', { name: 'Reagendar' }).click();
  await expect(modal.getByText('A viatura já está na Volta #3.')).toBeVisible();
  await modal.getByRole('button', { name: 'Reagendar' }).click();
  await expect(page.getByText('Volta reagendada.')).toBeVisible();
  expect(pedidos[1]).toEqual({ data: '2026-11-16', hora_partida: '09:30', equipa_id: 1, viatura_id: 1 });
});

test('cancelar a volta exige um motivo', async ({ page }) => {
  await abrir(page);
  await page.route('**/api/v1/voltas/7/cancelar', (rota) => rota.fulfill({
    json: { ...volta, estado: 'CANCELADA', motivo_cancelamento: 'Viatura avariada' },
  }));
  await page.getByRole('button', { name: 'Cancelar volta' }).click();
  const confirmar = page.getByRole('dialog').getByRole('button', { name: 'Cancelar volta' });
  await expect(confirmar).toBeDisabled();
  await page.getByLabel('Motivo do cancelamento da volta').fill('Viatura avariada');
  await confirmar.click();
  await expect(page.getByText('Viatura avariada').filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reagendar volta' })).toHaveCount(0);
});

test('a folha impressa tem as visitas e as ocorrências, sem a barra do topo', async ({ page }) => {
  await abrir(page);
  await page.route('**/api/v1/ocorrencias?*incluir_visitas=true', (rota) => rota.fulfill({
    json: [ocorrencia(1, null, 'Furo no pneu'), ocorrencia(2, 1, 'Utente com dor')],
  }));
  await page.evaluate(() => { window.print = () => undefined; });
  await page.getByRole('button', { name: 'Imprimir relatório' }).click();
  await page.emulateMedia({ media: 'print' });
  const folha = page.locator('.ulsba-folha');
  for (const texto of ['Volta #7', 'Maria Santos', 'Rua da Saúde 1, Beja', '09:44 – 10:14', 'Utente com dor', 'Furo no pneu', '20 km']) {
    await expect(folha.getByText(texto).first()).toBeVisible();
  }
  await expect(page.locator('.ulsba-topbar')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Cancelar visita' })).toBeHidden();
});

test('uma ocorrência corrigida guarda o texto anterior', async ({ page }) => {
  await abrir(page, { ...volta, estado: 'CONFIRMADA', pode_registar_ocorrencias: true });
  let corrigida = false;
  const anterior = { id: 1, texto: 'Furo no peneu', minutos_atraso: null, criada_em: '2026-11-13T11:00:00Z', autor_nome: 'Enf. Ana Silva' };
  await page.route('**/api/v1/ocorrencias?volta_id=7', (rota) => rota.fulfill({
    json: [corrigida ? ocorrencia(2, null, 'Furo no pneu', [anterior]) : ocorrencia(1, null, 'Furo no peneu')],
  }));
  await page.route('**/api/v1/ocorrencias/1/corrigir', (rota) => {
    corrigida = true;
    return rota.fulfill({ status: 201, json: { id: 2 } });
  });
  await page.reload();
  await page.getByRole('button', { name: 'Corrigir' }).click();
  await page.getByLabel('Texto corrigido').fill('Furo no pneu');
  await page.getByRole('button', { name: 'Guardar correção' }).click();
  await page.getByText('Ver texto anterior').click();
  await expect(page.getByText('Furo no peneu')).toBeVisible();
});

test('nova volta: a hora escrita no teclado só é aplicada ao sair do campo e a volta criada abre logo', async ({ page }) => {
  await abrir(page);
  await page.route('**/api/v1/voltas/prever-horarios', (rota) => rota.fulfill({
    json: {
      distancia_km: 20, geometria: [[38.0138, -7.8697], [38.015, -7.863], [38.0138, -7.8697]], tempos_viagem_min: [14, 14, 14],
      horarios_visitas: [
        { utente_id: 1, paragem_ordem: 1, inicio: '09:44:00', fim: '10:14:00' },
        { utente_id: 2, paragem_ordem: 2, inicio: '10:28:00', fim: '10:58:00' },
      ],
      regresso_previsto: '11:12:00', duracao_visita_min: 10, duracao_visita_max: 180,
    },
  }));
  await page.route('**/api/v1/voltas', (rota) => (rota.request().method() === 'POST' ? rota.fulfill({ status: 201, json: { id: 7 } }) : rota.fallback()));
  await page.goto('/agenda');
  await expect(page.locator('.rbc-header').first()).toHaveText('seg');
  const dia = await page.locator('.rbc-day-bg').nth(18).boundingBox();
  await page.mouse.click(dia!.x + dia!.width / 2, dia!.y + dia!.height - 10);
  await page.locator('#equipa-rota').selectOption({ index: 1 });
  await page.locator('#viatura-rota').selectOption({ index: 1 });
  await page.locator('#utente-rota-1').check();
  await page.locator('#utente-rota-2').check();
  await page.clock.fastForward(600);
  const inicio = page.getByLabel('Início da visita de Maria Santos');
  await inicio.click();
  await page.keyboard.type('1115');
  await page.getByLabel('Hora de saída da Base').focus();
  await expect(inicio).toHaveValue('11:15');
  await expect(page.getByLabel('Início da visita de João Pereira')).toHaveValue('11:59');
  await page.getByRole('button', { name: 'Criar volta' }).click();
  await expect(page).toHaveURL(/\/agenda\/voltas\/7$/);
});

test('marcar como feita avisa do que falta registar e só depois fecha', async ({ page }) => {
  const concluida = { ...visita, visita_estado: 'CONCLUIDA', inicio_real: '2026-11-13T09:44:00Z', fim_real: '2026-11-13T10:14:00Z', pode_registar_horarios: true };
  await abrir(page, { ...volta, estado: 'EM_CURSO', pode_concluir: true, paragens: [{ ...volta.paragens[0], visitas: [concluida] }] });
  const pedidos: string[] = [];
  await page.route('**/api/v1/voltas/7/concluir', (rota) => {
    pedidos.push(rota.request().method());
    return rota.fulfill({ json: { ...volta, estado: 'CONCLUIDA' } });
  });
  await expect(page.getByRole('button', { name: 'Corrigir horários da visita' })).toBeVisible();
  await page.getByRole('button', { name: 'Marcar volta como feita' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByText('Falta registar a saída real e o regresso real.')).toBeVisible();
  await modal.getByRole('button', { name: 'Voltar' }).click();
  expect(pedidos).toHaveLength(0);
  await page.getByRole('button', { name: 'Marcar volta como feita' }).click();
  await modal.getByRole('button', { name: 'Fechar mesmo assim' }).click();
  await expect(page.getByText('Volta marcada como concluída.')).toBeVisible();
  expect(pedidos).toEqual(['PUT']);
});

test('marcar como feita não deixa fechar com visitas por fazer', async ({ page }) => {
  await abrir(page, { ...volta, estado: 'CONFIRMADA', pode_concluir: true });
  await page.getByRole('button', { name: 'Marcar volta como feita' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByRole('listitem')).toHaveText('Maria Santos');
  await expect(modal.getByRole('button', { name: 'Fechar mesmo assim' })).toBeDisabled();
});

test('nova volta: desfazer uma hora repõe as seguintes, e as setas trocam a ordem das paragens', async ({ page }) => {
  await abrir(page);
  const pedidos: number[][] = [];
  await page.route('**/api/v1/voltas/prever-horarios', (rota) => {
    const ids: number[] = rota.request().postDataJSON().utente_ids;
    pedidos.push(ids);
    return rota.fulfill({ json: {
      distancia_km: 20, geometria: [[38.0138, -7.8697], [38.015, -7.863], [38.0138, -7.8697]], tempos_viagem_min: [14, 14, 14],
      horarios_visitas: ids.map((id, i) => ({ utente_id: id, paragem_ordem: i + 1, inicio: ['09:44:00', '10:28:00'][i], fim: ['10:14:00', '10:58:00'][i] })),
      regresso_previsto: '11:12:00', duracao_visita_min: 10, duracao_visita_max: 180,
    } });
  });
  let criada: { utente_ids: number[] } | undefined;
  await page.route('**/api/v1/voltas', (rota) => {
    if (rota.request().method() !== 'POST') return rota.fallback();
    criada = rota.request().postDataJSON();
    return rota.fulfill({ status: 201, json: { id: 7 } });
  });
  await page.goto('/agenda');
  await expect(page.locator('.rbc-header').first()).toHaveText('seg');
  const dia = await page.locator('.rbc-day-bg').nth(18).boundingBox();
  await page.mouse.click(dia!.x + dia!.width / 2, dia!.y + dia!.height - 10);
  await page.locator('#equipa-rota').selectOption({ index: 1 });
  await page.locator('#viatura-rota').selectOption({ index: 1 });
  await page.locator('#utente-rota-1').check();
  await page.locator('#utente-rota-2').check();
  await page.clock.fastForward(600);

  const maria = page.getByLabel('Início da visita de Maria Santos');
  const joao = page.getByLabel('Início da visita de João Pereira');
  await maria.fill('10:00');
  await maria.press('Enter');
  await expect(joao).toHaveValue('10:44');
  await maria.fill('09:44');
  await maria.press('Enter');
  await expect(joao).toHaveValue('10:28');

  const ordem = page.getByRole('list', { name: 'Ordem das paragens' }).getByRole('listitem');
  await expect(ordem.first()).toContainText('1. Maria Santos');
  await expect(page.getByRole('button', { name: 'Subir Maria Santos' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Descer João Pereira' })).toBeDisabled();
  await page.getByRole('button', { name: 'Subir João Pereira' }).click();
  await expect(ordem.first()).toContainText('1. João Pereira');
  await page.clock.fastForward(600);
  await expect(joao).toHaveValue('09:44');
  await expect(maria).toHaveValue('10:28');
  expect(pedidos.at(-1)).toEqual([2, 1]);
  await page.getByRole('button', { name: 'Criar volta' }).click();
  await expect.poll(() => criada?.utente_ids).toEqual([2, 1]);
});

test('horas reais: avisa de um início antes da saída prevista e limita o fim pela viagem até à seguinte', async ({ page }) => {
  const primeira = { ...visita, visita_estado: 'CONCLUIDA', inicio_real: '2026-11-13T09:46:00Z', fim_real: '2026-11-13T10:16:00Z', fim_real_maximo: '2026-11-13T10:22:00Z', pode_registar_horarios: true };
  const segunda = { ...visita, visita_id: 2, utente_id: 2, utente_nome: 'João Pereira', visita_estado: 'EM_CURSO', inicio_real: '2026-11-13T10:33:00Z' };
  await abrir(page, {
    ...volta, estado: 'EM_CURSO', pode_registar_horarios: true, partida_real_maxima: '2026-11-13T09:35:00Z',
    paragens: [{ ...volta.paragens[0], visitas: [primeira] }, { ...volta.paragens[0], ordem: 2, visitas: [segunda] }],
  });
  const previsao = { visitas_alteradas: [], regresso_previsto: null, compromete_regresso_beja: false, aviso_regresso_beja: null, conflitos: [], token_previsao: 'x' };
  await page.route('**/api/v1/voltas/7/visitas/1/horarios-reais', (rota) => rota.fulfill({ json: previsao }));
  const gravar = page.getByRole('button', { name: 'Corrigir horários da visita' });
  await expect(page.getByText('Até às 09:35')).toBeVisible();
  await page.getByLabel('Fim real').fill('10:30');
  await expect(page.getByText('Só até às 10:22.')).toBeVisible();
  await expect(gravar).toBeDisabled();
  await page.getByLabel('Fim real').fill('10:20');
  await page.getByLabel('Início real').fill('09:10');
  const aviso = page.getByText('A saída da Base estava prevista para as 09:30.', { exact: false });
  await expect(aviso).toHaveCount(1);
  await gravar.click();
  await expect(page.getByRole('dialog').getByText('A saída da Base estava prevista', { exact: false })).toBeVisible();
});
