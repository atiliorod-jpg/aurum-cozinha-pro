import { test, expect } from '@playwright/test';
import { entrarNaDemo } from './apoio.js';

// Celular deitado na bancada (31/12/2026): com 360 px de altura, as barras fixas
// cobriam dois terços da tela, e a senha mostrava só o 1, o 2 e o 3.
test.use({ viewport: { width: 780, height: 360 } });

test('celular deitado: a senha cabe em duas fileiras e a lista ganha a tela', async ({ page }) => {
  const erros = await entrarNaDemo(page, 'Aurum Etiquetas');
  await page.getByRole('button', { name: /João/ }).first().click();
  const caixa = (nome) => page.getByRole('button', { name: nome, exact: true }).boundingBox();
  const [um, seis, sete, zero] = [await caixa('1'), await caixa('6'), await caixa('7'), await caixa('0')];
  expect(seis.y).toBe(um.y);
  expect(zero.y).toBe(sete.y);
  expect(um.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.type('12');
  await expect(page.getByRole('button', { name: 'Imprimir etiqueta de Frango desfiado' }).first()).toBeVisible();

  const barra = await page.getByRole('navigation', { name: 'Navegação principal' }).boundingBox();
  expect(barra.height).toBeLessThanOrEqual(56);
  await page.mouse.move(390, 150);
  await page.mouse.wheel(0, 300);
  await expect(page.getByRole('heading', { name: 'Imprimir etiqueta', level: 1 })).not.toBeInViewport();
  expect(erros, erros.join('\n')).toEqual([]);
});
