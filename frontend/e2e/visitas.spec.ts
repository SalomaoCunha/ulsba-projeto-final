import { expect, test, type Page } from '@playwright/test';
import { prepararPagina } from './fixtures';

const visita = {
  visita_id: 101, volta_id: 10, data_volta: '2026-11-10', volta_estado: 'CONFIRMADA',
  utente_id: 1, utente_nome: 'Utente de teste', utente_numero: '10001', visita_estado: 'PLANEADA',
  inicio_previsto: '2026-11-10T09:30:00Z', fim_previsto: '2026-11-10T10:00:00Z',
  inicio_real: null as string | null, fim_real: null as string | null, equipa_codigo: 'A',
  viatura_matricula: 'AA-12-BB', local_nome: 'Domicílio', local_morada: 'Morada fictícia',
};

async function prepararVisitas(page: Page, autorizado: boolean, recusarConfirmacao = false) {
  await prepararPagina(page);
  let registo = { ...visita, pode_registar_ocorrencias: autorizado, pode_registar_horarios: autorizado };
  const ocorrencias: unknown[] = [];
  const cors = { 'access-control-allow-origin':'*', 'access-control-allow-methods':'GET, POST, PUT, OPTIONS', 'access-control-allow-headers':'authorization, content-type' };
  await page.route('**/api/v1/voltas/visitas?*', (route) => route.fulfill({ headers: cors, json: [registo] }));
  await page.route('**/api/v1/ocorrencias/tipos', (route) => route.fulfill({ headers: cors, json: [{id:4,codigo:'NOTA_CLINICA',designacao:'Nota clínica',visibilidade_padrao:'CLINICA'}] }));
  await page.route('**/api/v1/ocorrencias?*', (route) => route.fulfill({ headers: cors, json: ocorrencias }));
  await page.route('**/api/v1/ocorrencias', async (route) => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status:204, headers: cors }); return; }
    const dados = route.request().postDataJSON();
    expect(dados.visita_id).toBe(101);
    expect(dados.autor_id).toBeUndefined();
    ocorrencias.push({ id:1, visita_id:101, volta_id:null, tipo_codigo:'NOTA_CLINICA',tipo_designacao:'Nota clínica',visibilidade:'CLINICA',texto:dados.texto,minutos_atraso:null,criada_em:'2026-11-10T10:00:00Z',autor_nome:'Enf. Teste' });
    await route.fulfill({ status:201, headers: cors, json:{id:1} });
  });
  await page.route('**/api/v1/voltas/10/visitas/101/horarios-reais', async (route) => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status:204, headers: cors }); return; }
    const dados = route.request().postDataJSON();
    if (!dados.confirmar) {
      await route.fulfill({ headers: cors, json: {
        visitas_alteradas: [{ visita_id: 102, utente_nome: 'Utente seguinte', inicio_atual: '2026-11-10T10:30:00Z', fim_atual: '2026-11-10T11:00:00Z', inicio_previsto: '2026-11-10T10:45:00Z', fim_previsto: '2026-11-10T11:15:00Z' }],
        regresso_previsto: '2026-11-10T12:00:00Z', compromete_regresso_beja: false, aviso_regresso_beja: null, conflitos: [], token_previsao: 'token-teste',
      } });
      return;
    }
    expect(dados.token_previsao).toBe('token-teste');
    if (recusarConfirmacao) {
      await route.fulfill({ status: 409, headers: cors, json: { detail: 'A agenda mudou desde a pré-visualização.' } });
      return;
    }
    registo = { ...registo, inicio_real: dados.inicio_real, fim_real: dados.fim_real, visita_estado:'CONCLUIDA', pode_registar_horarios:false };
    await route.fulfill({ headers: cors, json: {id:10,data:'2026-11-10',estado:'CONFIRMADA',paragens:[]} });
  });
  await page.goto('/visitas');
  await page.getByRole('button',{name:'Abrir visita de Utente de teste'}).click();
}

test('unauthorized reader cannot add occurrences or actual times', async ({page}) => {
  await prepararVisitas(page,false);
  await expect(page.getByText('Horários em modo de consulta.',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:'Adicionar ocorrência'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Guardar horários reais'})).toHaveCount(0);
});

test('authorized professional records actual times and an occurrence after completion', async ({page}) => {
  await prepararVisitas(page,true);
  await page.getByLabel('Entrada real',{exact:true}).fill('2026-11-10T09:30');
  await page.getByLabel('Saída real',{exact:true}).fill('2026-11-10T10:00');
  await page.getByRole('button',{name:'Guardar horários reais'}).click();
  // Cancelar a proposta não grava nada; só a confirmação explícita grava (RF47).
  const modal = page.getByRole('dialog').filter({ hasText: 'Confirmar recálculo' });
  await expect(modal.getByText('Utente seguinte')).toBeVisible();
  await modal.getByRole('button',{name:'Cancelar'}).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByText('Horários reais guardados com sucesso.')).toHaveCount(0);
  await page.getByRole('button',{name:'Guardar horários reais'}).click();
  await modal.getByRole('button',{name:'Confirmar e gravar'}).click();
  await expect(page.getByText('Horários reais guardados com sucesso.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Guardar horários reais'})).toHaveCount(0);
  await page.getByRole('button',{name:'Adicionar ocorrência'}).click();
  await page.getByLabel('Tipo de ocorrência').selectOption('4');
  await page.getByLabel('Descrição',{exact:true}).fill('Nota fictícia da visita');
  await page.getByRole('button',{name:'Guardar ocorrência'}).click();
  await expect(page.getByText('Ocorrência registada com sucesso.')).toBeVisible();
  await expect(page.getByText('Nota fictícia da visita',{exact:true})).toBeVisible();
  await expect(page.getByText('Enf. Teste',{exact:false})).toBeVisible();
});

test('a refused confirmation closes the proposal and shows why', async ({page}) => {
  await prepararVisitas(page,true,true);
  await page.getByLabel('Entrada real',{exact:true}).fill('2026-11-10T09:45');
  await page.getByRole('button',{name:'Guardar horários reais'}).click();
  await page.getByRole('button',{name:'Confirmar e gravar'}).click();
  await expect(page.getByRole('dialog').filter({ hasText: 'Confirmar recálculo' })).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('A agenda mudou');
});
