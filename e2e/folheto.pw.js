import { test, expect } from '@playwright/test';

// ⚠️ O CÓDIGO DO FOLHETO (31/12/2026): quem aponta a câmera cai na
// demonstração, não num "Entrar" que pede a conta que a pessoa não tem.
test('o link do folheto abre direto a demonstração, sem e-mail e senha na frente', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => { window.open = () => null; });
  await page.goto('/?produto=etiquetas');
  await expect(page.getByRole('heading', { name: 'Veja funcionando' })).toBeVisible();
  await expect(page.getByLabel('Senha', { exact: true })).toHaveCount(0);
  const abrir = page.getByRole('button', { name: 'Abrir a demonstração do Aurum Etiquetas' });
  await expect(abrir).toBeInViewport();

  // sem nome, o aviso aparece uma vez só
  await abrir.click();
  await expect(page.getByText('Digite seu nome.')).toHaveCount(1);

  // quem já é cliente tem a entrada a um toque
  await page.getByRole('button', { name: 'Já tenho conta: entrar' }).click();
  await expect(page.getByLabel('Senha', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver demonstração' }).click();

  await page.getByPlaceholder('Seu nome').fill('Robô de teste');
  await page.getByPlaceholder('WhatsApp com DDD').fill('81999999999');
  await page.getByPlaceholder('WhatsApp com DDD').press('Enter');
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
});

// a tela ficava vazia enquanto o app baixava (uns 3 s no 4G fraco)
test('enquanto o app baixa, a abertura com a marca já está na tela', async ({ page }) => {
  let soltar;
  const segurando = new Promise(r => { soltar = r; });
  await page.route(/assets\/index-.*\.js/, async (rota) => { await segurando; await rota.continue(); });
  await page.goto('/?produto=etiquetas', { waitUntil: 'commit' });
  await expect(page.getByText('Carregando…')).toBeVisible();
  soltar();
  await expect(page.getByRole('heading', { name: 'Veja funcionando' })).toBeVisible();
  await expect(page.getByText('Carregando…')).toHaveCount(0);
  await expect(page.locator('.abertura')).toHaveCount(0);
});

test('o link mandado no WhatsApp leva título, texto e imagem', async ({ page, request }) => {
  const html = await (await request.get('/')).text();
  for (const p of ['og:title', 'og:description', 'og:image']) expect(html).toMatch(new RegExp(`property="${p}" content="[^"]{10,}"`));
  const imagem = html.match(/og:image" content="https:\/\/[^/]+(\/[^"]+)"/)[1];
  const r = await request.get(imagem);
  expect([r.status(), r.headers()['content-type']]).toEqual([200, 'image/jpeg']);
  expect((await r.body()).length).toBeLessThan(300_000); // acima disso o WhatsApp pode não mostrar
  await page.close();
});
