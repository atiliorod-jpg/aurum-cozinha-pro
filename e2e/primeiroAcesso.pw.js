// =====================================================================
//  O ACEITE DOS TERMOS E O PRIMEIRO ACESSO NO CELULAR (M69, 24/12/2026)
//
//  A conta aberta pela Aurum chega com uma senha que a Aurum conhece. O
//  servidor é falso (servidorFalso.js) e a tela é a de um celular pequeno.
// =====================================================================
import { test, expect } from '@playwright/test';
import { abrirComConta, SEM_ENDERECO, SENHA_ADM, SENHA_LOGIN } from './servidorFalso.js';
import { medirAcessibilidade } from './apoio.js';
import { TERMOS_VERSAO } from './versaoDosTermos.js';

test.skip(SEM_ENDERECO, 'precisa de VITE_SUPABASE_URL');
test.use({ viewport: { width: 360, height: 640 } });

const digitar = async (page, numeros, fim) => {
  for (const d of numeros) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: fim, exact: true }).click();
};
const doLado = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
// o banco: uma conta com o que já aceitou e se a senha ainda é a da Aurum
const banco = ({ versao = null, senha_inicial = false, montagem = false } = {}) => {
  const c = { versao, aceito_em: null, senha_inicial, montagem };
  return { c, rpc: { meu_aceite: () => c, aceitar_termos: ({ p_versao }) => Object.assign(c, { versao: p_versao }) } };
};

test('conta aberta pela Aurum: Termos, senha da Administração e senha nova, de uma vez', async ({ page }) => {
  const { c, rpc } = banco({ senha_inicial: true, montagem: true });
  const { erros, pedidos } = await abrirComConta(page, { temSenhaAdm: false, rpc });
  await expect(page.getByRole('heading', { name: 'Primeiro acesso' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('passo 1 de 3')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ler os Termos de Uso' })).toHaveAttribute('target', '_blank');
  expect(await medirAcessibilidade(page)).toMatchObject({ pequenos: [], contraste: [], letrasPequenas: [] });
  expect(await doLado(page)).toBeLessThanOrEqual(0);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Aceitar e continuar' }).click();

  await expect(page.getByText('passo 2 de 3')).toBeVisible();
  await page.getByLabel('Senha do login').fill(SENHA_LOGIN);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await digitar(page, '1357', 'Continuar');
  await digitar(page, '1357', 'Salvar');

  await expect(page.getByText('passo 3 de 3')).toBeVisible();
  await expect(page.getByLabel('Senha atual', { exact: true })).toHaveValue(SENHA_LOGIN); // não pede duas vezes
  expect(await medirAcessibilidade(page)).toMatchObject({ pequenos: [], contraste: [], letrasPequenas: [] });
  await page.getByLabel('Nova senha', { exact: true }).fill('so-eu-sei-9');
  await page.getByLabel('Repita a nova senha').fill('so-eu-sei-9');
  c.senha_inicial = false; // o servidor vê que a senha mudou
  await page.getByRole('button', { name: 'Salvar senha' }).click();

  await expect(page.getByRole('heading', { name: 'Primeiro acesso' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible();
  expect(pedidos.filter(p => p.nome === 'aceitar_termos').map(p => p.args)).toEqual([{ p_versao: TERMOS_VERSAO }]);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('casa em uso, sem aceite: a cozinha segue livre, e a Administração pede', async ({ page }) => {
  const { rpc } = banco({ versao: '1.1' });
  const { erros } = await abrirComConta(page, { rpc });
  const barra = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(barra).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Termos de Uso/)).toHaveCount(0);
  await page.goto('/administracao');
  await digitar(page, SENHA_ADM, 'Entrar');
  await expect(page.getByText(/mudaram desde a versão 1\.1/)).toBeVisible();
  // o botão de aceitar aparece inteiro, acima da barra de baixo, sem rolar
  const aceitar = page.getByRole('button', { name: 'Aceitar e continuar' });
  const b = await aceitar.boundingBox();
  expect(b.y + b.height).toBeLessThanOrEqual((await barra.boundingBox()).y);
  await page.getByRole('checkbox').check();
  await aceitar.click();
  await expect(aceitar).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Conta/ }).first()).toBeVisible();
  expect(erros, erros.join('\n')).toEqual([]);
});
