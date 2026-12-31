import { test, expect } from '@playwright/test';
import { entrarNaDemo, abrir, entrarComo } from './apoio';

// Texto comprido sem espaço na busca empurrava a tela do celular para o lado
// (achado pelo robô de toques ao acaso, 31/12/2026).
const LONGO = 'a'.repeat(90);
const rolaDeLado = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('busca comprida não faz a tela rolar de lado', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const erros = await entrarNaDemo(page, 'Aurum Etiquetas');
  await abrir(page, '/itens');
  await page.locator('main input[type=text]').first().fill(LONGO);
  await expect(page.getByText('Nenhum item encontrado para')).toBeVisible();
  expect(await rolaDeLado(page)).toBeLessThanOrEqual(0);
  for (const [rota, campo, vazio] of [
    ['/', 'Buscar produto...', 'Nada encontrado para'],
    ['/desperdicio', 'O que vai ser descartado?', 'Não achei'],
  ]) {
    await abrir(page, rota);
    await entrarComo(page);
    await page.getByPlaceholder(campo).fill(LONGO);
    await expect(page.getByText(vazio).first()).toBeVisible();
    expect(await rolaDeLado(page)).toBeLessThanOrEqual(0);
  }
  expect(erros).toEqual([]);
});
