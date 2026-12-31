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
