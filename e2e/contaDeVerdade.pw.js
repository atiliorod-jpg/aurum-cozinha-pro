// =====================================================================
//  A CONTA DE VERDADE NO CELULAR (22/12/2026, auditoria de 21/12)
//
//  O que a demonstração não mostra: conta vencida, primeiro uso, senha da
//  Administração criada no servidor, link do e-mail. O servidor é falso (ver
//  servidorFalso.js) e a tela é a de um celular pequeno.
// =====================================================================
import { test, expect } from '@playwright/test';
import {
  abrirComConta, SEM_ENDERECO, CHAVE_SESSAO, SENHA_ADM, SENHA_LOGIN, TOKEN_DO_APARELHO, TOKEN_DA_PROVA, dias,
} from './servidorFalso.js';
import { androidComBluetooth } from './apoio.js';

test.skip(SEM_ENDERECO, 'precisa de VITE_SUPABASE_URL');
test.use({ viewport: { width: 360, height: 640 } });

const digitar = async (page, numeros) => {
  for (const d of numeros) await page.getByRole('button', { name: d, exact: true }).click();
};
// a tela inteira cabe: nada para rolar, para baixo nem para o lado
const sobra = (page) => page.evaluate(() => ({
  baixo: document.documentElement.scrollHeight - window.innerHeight,
  lado: document.documentElement.scrollWidth - window.innerWidth,
}));
const tokenGuardado = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null')?.access_token, CHAVE_SESSAO);

// ⚠️ A conta vencida não conseguia PAGAR: a tela escondia o botão do login da
// casa ("Só a conta dona pode assinar") e nem o WhatsApp aparecia.
test('conta vencida: do aviso até o Pix, com a senha da Administração', async ({ page }) => {
  const { erros } = await abrirComConta(page, { restaurante: { assinatura_ate: dias(-9) } });
  await expect(page.getByRole('heading', { name: 'Sua assinatura venceu' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('link', { name: 'Falar com a Aurum no WhatsApp' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Sair da conta' })).toBeInViewport({ ratio: 1 });
  expect((await sobra(page)).baixo).toBeLessThanOrEqual(0);
  expect((await sobra(page)).lado).toBeLessThanOrEqual(0);

  await page.getByRole('link', { name: 'Ver plano e assinar' }).click();
  await expect(page.getByRole('heading', { name: 'Senha da Administração' })).toBeVisible();
  // o teclado inteiro e o "Esqueci a senha" acima da barra de navegação, sem rolar
  const barra = (await page.getByRole('navigation', { name: 'Navegação principal' }).boundingBox()).y;
  const esqueci = await page.getByRole('button', { name: 'Esqueci a senha' }).boundingBox();
  expect(esqueci.y + esqueci.height).toBeLessThanOrEqual(barra);
  await digitar(page, SENHA_ADM);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText(/Pague por Pix/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: /Copiar código Pix/ })).toBeVisible();
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ Confirmar a senha do login abria OUTRA sessão no lugar da deste aparelho:
// ele virava um aparelho novo e podia cair na fila do 4º.
test('criar a senha da Administração não troca a sessão deste aparelho', async ({ page }) => {
  const { erros, pedidos } = await abrirComConta(page, { temSenhaAdm: false, restaurante: { assinatura_ate: dias(-9) } });
  await page.getByRole('link', { name: 'Ver plano e assinar' }).click({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Criar a senha da Administração' })).toBeVisible();
  await page.getByLabel('Senha do login').fill('errada');
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Senha do login errada.')).toBeVisible();
  await page.getByLabel('Senha do login').fill(SENHA_LOGIN);
  await page.getByRole('button', { name: 'Confirmar' }).click();

  await expect(page.getByRole('heading', { name: 'Crie a senha da Administração' })).toBeVisible();
  await digitar(page, SENHA_ADM);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('heading', { name: 'Repita a senha' })).toBeVisible();
  await digitar(page, SENHA_ADM);
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText(/Pague por Pix/)).toBeVisible({ timeout: 15_000 });

  // a prova é do login conferido; abrir a Administração é deste aparelho
  expect(pedidos.find(p => p.nome === 'definir_senha_administracao')).toMatchObject({ args: { p_nova: SENHA_ADM }, token: TOKEN_DA_PROVA });
  expect(pedidos.find(p => p.nome === 'abrir_administracao')?.token).toBe(TOKEN_DO_APARELHO);
  expect(pedidos.filter(p => p.nome === 'registrar_aparelho').every(p => p.token === TOKEN_DO_APARELHO)).toBe(true);
  expect(await tokenGuardado(page)).toBe(TOKEN_DO_APARELHO);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('escrever type=recovery no endereço não abre a senha nova numa conta aberta', async ({ page }) => {
  const { erros } = await abrirComConta(page, { endereco: '/#type=recovery' });
  await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Criar nova senha' })).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('');
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ O cartão nunca aparecia desde 24/11: o login da casa trabalha como
// "cozinha" enquanto a Administração está fechada.
test('conta nova: o cartão do primeiro uso aparece e cabe na tela', async ({ page }) => {
  await page.addInitScript(androidComBluetooth);
  const { erros } = await abrirComConta(page, { restaurante: { created_at: dias(-1), assinatura_ate: null, teste_ate: dias(13) } });
  await expect(page.getByRole('heading', { name: 'Antes de imprimir o primeiro rolo' })).toBeVisible({ timeout: 20_000 });
  expect((await sobra(page)).lado).toBeLessThanOrEqual(0);
  expect(erros, erros.join('\n')).toEqual([]);
});
