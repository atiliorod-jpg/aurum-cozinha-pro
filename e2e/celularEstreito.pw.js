import { test, expect } from '@playwright/test';
import { entrarNaDemo, abrir, entrarComo } from './apoio';

// ⚠️ O CELULAR DE 360 px (31/12/2026): os dois relatórios apareciam como
// "Relatório de e…" e "Relatório de d…", "DESPERDÍCIO" estourava o botão e o
// Reimprimir caía para a linha de baixo.
test.use({ viewport: { width: 360, height: 740 } });

const cabe = (alvo) => alvo.evaluate(e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1);

test('em 360 px o título aparece inteiro e os botões cabem', async ({ page }) => {
  const erros = await entrarNaDemo(page, 'Aurum Etiquetas');
  await abrir(page, '/');
  await entrarComo(page, 'Maria');
  for (const nome of ['Etiquetas', 'Desperdício']) {
    expect(await cabe(page.getByRole('navigation', { name: 'Etiquetas ou desperdício' }).getByRole('link', { name: nome })), nome).toBe(true);
  }
  const trocar = await page.getByRole('button', { name: 'Trocar', exact: true }).boundingBox();
  const reimprimir = await page.getByRole('link', { name: 'Reimprimir' }).boundingBox();
  expect(Math.abs(trocar.y - reimprimir.y)).toBeLessThan(3);
  expect(reimprimir.x + reimprimir.width).toBeLessThanOrEqual(360);

  await abrir(page, '/administracao'); // o robô digita 1234
  for (const [rota, titulo] of [
    ['/relatorio-etiquetas', 'Relatório de etiquetas'], ['/relatorio-desperdicio', 'Relatório de desperdício'],
    ['/folha-vigilancia', 'Folha para a vigilância'],
  ]) {
    await abrir(page, rota);
    const h1 = page.getByRole('heading', { level: 1, name: titulo });
    await expect(h1).toBeVisible();
    expect(await cabe(h1), titulo).toBe(true);
  }
  // e a demonstração não abre a folha vazia
  await expect(page.getByText('Demonstração: os dias anteriores são de exemplo.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Imprimir ou salvar em PDF' })).toBeVisible();
  expect(erros, erros.join('\n')).toEqual([]);
});
