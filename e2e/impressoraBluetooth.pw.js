import { test, expect } from '@playwright/test';
import { entrarNaDemo, entrarComo, continuarImprimindo, androidComImpressora } from './apoio';

// =====================================================================
//  IMPRIMIR POR BLUETOOTH, DO TOQUE AO PAPEL (31/12/2026)
//
//  É como a cozinha imprime, e nenhum teste de tela passava por aqui: os
//  outros param no botão "Conectar e imprimir". A impressora é de mentira
//  (androidComImpressora), mas o app conecta, fatia e manda de verdade.
//  O que mais se reclama nos apps de etiqueta é a tela que trava depois de
//  conectar; por isso os defeitos valem tanto quanto o caminho bom.
// =====================================================================
test.use({ viewport: { width: 360, height: 740 } });

const janela = (page) => page.getByRole('dialog', { name: /imprimir etiquetas/i });
const defeito = (page, d) => page.evaluate((x) => { window.__defeito = x; window.__escritas = 0; }, d);
const papel = (page) => page.evaluate(() => window.__papel);

async function abrirPicanha(page) {
  await page.addInitScript(androidComImpressora);
  const erros = await entrarNaDemo(page, 'Aurum Etiquetas');
  await entrarComo(page, 'Maria');
  await page.getByRole('button', { name: 'Imprimir etiqueta de Picanha (porção)' }).click();
  await expect(janela(page)).toBeVisible();
  return erros;
}

test('conecta, imprime 2 e na segunda vez não pergunta a impressora de novo', async ({ page }) => {
  const erros = await abrirPicanha(page);
  await janela(page).getByRole('button', { name: /^Mais etiquetas de/ }).click();
  await janela(page).getByRole('button', { name: 'Conectar e imprimir' }).click();
  await continuarImprimindo(page);
  const saiu = await papel(page);
  expect(saiu).toContain('SIZE 60 mm');
  expect(saiu).toContain('PRINT 1,2');

  await page.getByRole('button', { name: 'Imprimir etiqueta de Frango desfiado' }).click();
  await janela(page).getByRole('button', { name: 'Imprimir na impressora' }).click();
  await continuarImprimindo(page);
  expect(await page.evaluate(() => window.__seletor)).toBe(1);
  expect((await papel(page)).match(/PRINT 1,/g)).toHaveLength(2);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('caiu no meio: avisa em português, a janela fica e a segunda tentativa sai', async ({ page }) => {
  await abrirPicanha(page);
  await defeito(page, 'cai:5');
  await janela(page).getByRole('button', { name: 'Conectar e imprimir' }).click();
  await expect(janela(page).getByText(/Perdeu a conexão com a impressora/)).toBeVisible();
  await janela(page).getByRole('button', { name: 'Conectar e imprimir' }).click();
  await continuarImprimindo(page);
  expect(await papel(page)).toContain('PRINT 1,1');
});

test('não respondeu: dá para cancelar, e o aviso diz que foi cancelado', async ({ page }) => {
  await abrirPicanha(page);
  await defeito(page, 'naoResponde');
  await janela(page).getByRole('button', { name: 'Conectar e imprimir' }).click();
  await expect(janela(page).getByRole('button', { name: /^Enviando/ })).toBeVisible();
  await janela(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(janela(page).getByText(/Envio cancelado/)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(janela(page).getByText(/Envio cancelado/)).toBeVisible();
  await defeito(page, '');
  await janela(page).getByRole('button', { name: 'Conectar e imprimir' }).click();
  await continuarImprimindo(page);
  expect((await papel(page)).match(/PRINT 1,1/g)).toHaveLength(1);
});

test('impressora desligada e aparelho que não é impressora: a tela responde sozinha', async ({ page }) => {
  await abrirPicanha(page);
  await defeito(page, 'naoConecta');
  await janela(page).getByRole('button', { name: 'Conectar e imprimir' }).click();
  await expect(janela(page).getByText(/A impressora não respondeu/)).toBeVisible({ timeout: 8_000 });
  await defeito(page, 'semCanal');
  await janela(page).getByRole('button', { name: 'Conectar e imprimir' }).click();
  await expect(janela(page).getByText(/não achei por onde enviar/)).toBeVisible({ timeout: 8_000 });
});
