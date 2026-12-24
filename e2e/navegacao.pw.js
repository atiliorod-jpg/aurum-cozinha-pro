import { test, expect } from '@playwright/test';
import { entrarNaDemo, entrarComo, abrir } from './apoio';

// =====================================================================
//  NAVEGAÇÃO (Lote 3 da auditoria, 14/10/2026): "Imprimir" na barra de baixo
//  do Pro, o nome da cozinha escrito no cabeçalho e a conta num menu (tocar no
//  próprio nome não sai mais da conta).
// =====================================================================

test.use({ viewport: { width: 375, height: 812 } });

test('Pro: Imprimir na barra, cozinha escrita no cabeçalho e conta num menu', async ({ page }) => {
  const erros = await entrarNaDemo(page, 'Aurum Cozinha Pro');
  const barra = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(barra.getByRole('link')).toHaveText([/^Início/, 'Imprimir', 'Registrar', 'Validades']);
  await expect(page.locator('header')).toContainText('Cozinha de Produção');

  await barra.getByRole('link', { name: 'Imprimir' }).click();
  await expect(page.getByRole('heading', { name: 'Imprimir etiqueta' })).toBeVisible();

  // o nome abre a conta; sair é dentro do menu
  await page.getByRole('button', { name: /^Conta de/ }).click();
  const conta = page.getByRole('dialog', { name: 'Sua conta' });
  // sem cargo desde 23/11/2026 (jeito do Magurō): o login é da casa
  await expect(conta).toContainText('Login da casa');
  await expect(conta.getByRole('button', { name: 'Sair da conta' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('Finalização: a barra tem Fechar turno, e o cabeçalho diz que é a Finalização', async ({ page }) => {
  const erros = await entrarNaDemo(page, 'Aurum Cozinha Pro', /^Cozinha de Finalização/);
  const barra = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(barra.getByRole('link')).toHaveText([/^Início/, 'Imprimir', 'Registrar', 'Fechar turno', 'Validades']);
  await expect(page.locator('header')).toContainText('Cozinha de Finalização');
  await abrir(page, '/administracao');
  await expect(page.locator('header')).toContainText('Administração');
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ O VOLTAR DO ANDROID (23/12/2026): com uma janela aberta ele fecha a janela,
// não troca a tela de trás. O `goBack` do navegador é o mesmo gesto.
test('Voltar com a janela aberta: fecha a janela, e o que foi digitado não se perde', async ({ page }) => {
  const erros = await entrarNaDemo(page, 'Aurum Cozinha Pro');
  await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: 'Imprimir' }).click();
  await expect(page.getByRole('heading', { name: 'Imprimir etiqueta' })).toBeVisible();
  await entrarComo(page, 'Maria');
  await page.getByRole('button', { name: 'Imprimir etiqueta de Molho de Tomate da Casa' }).click();
  await expect(page.getByRole('dialog', { name: 'Imprimir etiquetas' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Imprimir etiqueta' })).toBeVisible();

  await abrir(page, '/itens');
  await page.getByRole('button', { name: 'Novo item', exact: true }).click();
  const ficha = page.getByRole('dialog', { name: 'Novo item' });
  await ficha.getByLabel('Nome').fill('Molho da casa');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Sair sem salvar?' })).toBeVisible();
  // o Voltar na pergunta é o "Continuar"
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Sair sem salvar?' })).toHaveCount(0);
  await expect(ficha.getByLabel('Nome')).toHaveValue('Molho da casa');
  await page.goBack();
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/itens');
  expect(erros, erros.join('\n')).toEqual([]);
});
