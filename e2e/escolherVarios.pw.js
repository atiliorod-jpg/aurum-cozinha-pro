import { test, expect } from '@playwright/test';
import { entrarNaDemo, abrir, androidComBluetooth } from './apoio';

// "Escolher vários" dos itens prontos (31/12/2026), no celular estreito.
test('celular 360: marca vários prontos, confere os prazos e eles entram na lista', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(androidComBluetooth);
  const erros = await entrarNaDemo(page, 'Aurum Etiquetas');
  await abrir(page, '/itens');
  await page.getByRole('button', { name: 'Adicionar prontos' }).click();
  await page.getByRole('button', { name: 'Escolher vários' }).click();
  await page.getByRole('button', { name: 'Marcar Alcatra inteira' }).click();
  await page.getByLabel('Buscar item').fill('ganache');
  await page.getByRole('button', { name: 'Marcar Ganache' }).click();

  // o botão fica à vista, acima da barra de baixo
  const conferir = page.getByRole('button', { name: 'Conferir 2 itens' });
  await expect(conferir).toBeInViewport();
  const barra = await page.getByRole('navigation', { name: 'Navegação principal' }).boundingBox();
  const pe = await conferir.boundingBox();
  expect(pe.y + pe.height).toBeLessThanOrEqual(barra.y);

  await conferir.click();
  const janela = page.getByRole('dialog', { name: 'Conferir e adicionar' });
  await janela.getByLabel(/^Ganache, Refrigerado: dias$/).fill('4');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await janela.getByRole('button', { name: 'Adicionar 2 itens' }).click();

  await expect(janela).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Alcatra inteira/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Ganache/ })).toContainText('4');
  expect(erros, erros.join('\n')).toEqual([]);
});
