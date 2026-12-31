import { test, expect } from '@playwright/test';
import { entrarNaDemo } from './apoio.js';

// Celular no tema escuro com "escurecer sites" ligado (31/12/2026): o navegador
// invertia as cores sozinho, e a prévia da etiqueta ficava preta.
test.use({ colorScheme: 'dark', launchOptions: { args: ['--enable-features=WebContentsForceDark', '--force-dark-mode'] } });

test('modo escuro forçado: o app continua claro', async ({ page }) => {
  await entrarNaDemo(page, 'Aurum Etiquetas');

  // a cor que a TELA mostra, e não a do CSS: o fundo bege, no canto vazio
  const foto = (await page.screenshot({ clip: { x: 4, y: 400, width: 2, height: 2 } })).toString('base64');
  const cor = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, foto);
  expect(Math.min(...cor), `cor na tela: ${cor}`).toBeGreaterThan(200);
});
