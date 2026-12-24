// =====================================================================
//  COBRANÇA À PARTE NO CELULAR DO CLIENTE (24/12/2026, Pacote 3)
//
//  O que se paga fora do plano só aparecia para quem abrisse Planos e
//  pagamento. Agora há um cartão no canto, e a parcela da impressora de quem já
//  pagou o ano tem Pix próprio. O servidor é falso (servidorFalso.js).
// =====================================================================
import { test, expect } from '@playwright/test';
import { abrirComConta, SEM_ENDERECO, SENHA_ADM, dias } from './servidorFalso.js';
import { medirAcessibilidade } from './apoio.js';

test.skip(SEM_ENDERECO, 'precisa de VITE_SUPABASE_URL');
test.use({ viewport: { width: 360, height: 640 }, timezoneId: 'America/Recife' });

const VISITA = { id: 'visita', descricao: 'Visita técnica para ajustar a impressora da cozinha', valor: 80, lancado_em: dias(-1), avisado_em: null };
const IMPRESSORA = {
  id: 'impressora', unidade_id: null, forma: 'anual', parcelas: 1, valor_parcela: 560, parcelas_pagas: 0, inicio: dias(-1).slice(0, 10),
  saldo_cobrado_em: null, pix_proprio: true, avisado_em: null,
};
const abrir = (page, extra = {}) => abrirComConta(page, {
  restaurante: { assinatura_ate: dias(200) },
  rpc: { minhas_cobrancas_avulsas: () => [VISITA], minhas_impressoras_todas: () => [IMPRESSORA], ...extra },
});
const cartao = (page) => page.getByText('2 cobranças à parte');
const abrirAdministracao = async (page) => {
  await expect(page.getByRole('heading', { name: 'Senha da Administração' })).toBeVisible();
  for (const d of SENHA_ADM) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
};
const semDefeito = { pequenos: [], contraste: [], letrasPequenas: [] };

test('do cartão no canto até o "Já paguei" de cada uma', async ({ page }) => {
  const { erros, pedidos } = await abrir(page, { avisar_cobranca_avulsa: () => dias(0), avisar_parcela_impressora: () => dias(0) });
  await expect(cartao(page)).toBeVisible({ timeout: 20_000 });
  // ⚠️ a cozinha inteira vê esta tela: o valor não aparece
  expect(await cartao(page).locator('xpath=..').textContent()).not.toMatch(/R\$|80|560/);
  expect(await medirAcessibilidade(page)).toMatchObject(semDefeito);

  await page.getByRole('link', { name: 'Ver e pagar' }).click();
  await abrirAdministracao(page);
  const secao = page.locator('#cobrancas');
  await expect(secao).toBeInViewport({ timeout: 15_000 });
  await expect(cartao(page)).toHaveCount(0); // já está na tela de pagar
  await expect(secao).toContainText('Impressora: parcela 1 de 1');
  // o plano já pago continua com o preço dele, sem a parcela dentro
  await expect(page.getByText('Pague por Pix — R$ 99,90')).toBeVisible();
  for (const [funcao, id] of [['avisar_cobranca_avulsa', VISITA.id], ['avisar_parcela_impressora', IMPRESSORA.id]]) {
    await secao.getByRole('button', { name: 'Pagar esta cobrança' }).first().click();
    await expect(secao.getByRole('button', { name: 'Copiar código Pix' })).toBeVisible();
    expect(await medirAcessibilidade(page)).toMatchObject(semDefeito);
    await secao.getByRole('button', { name: 'Já paguei' }).click();
    await expect.poll(() => pedidos.filter(p => p.nome === funcao).map(p => p.args.p_id)).toEqual([id]);
  }
  await expect(secao.getByText(/Pagamento avisado em/)).toHaveCount(2);
  await expect(secao.getByRole('link', { name: 'Mandar o comprovante' })).toHaveCount(2);
  expect(await medirAcessibilidade(page)).toMatchObject(semDefeito);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('o X dispensa por hoje, e recarregar não traz de volta', async ({ page }) => {
  await abrir(page);
  await expect(cartao(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Dispensar aviso' }).click();
  await expect(cartao(page)).toHaveCount(0);
  const lida = page.waitForResponse(/minhas_impressoras_todas/);
  await page.reload();
  await lida;
  await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 20_000 });
  await expect(cartao(page)).toHaveCount(0);
});

// o canto é um só: perto de vencer, a cobrança à parte espera a vez dela
test('com a assinatura vencendo, aparece um cartão só', async ({ page }) => {
  await abrirComConta(page, { restaurante: { assinatura_ate: dias(1) }, rpc: { minhas_cobrancas_avulsas: () => [VISITA], minhas_impressoras_todas: () => [IMPRESSORA] } });
  await expect(page.getByText(/Sua assinatura vence amanhã/)).toBeVisible({ timeout: 20_000 });
  await expect(cartao(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Dispensar aviso' }).click();
  await expect(cartao(page)).toBeVisible();
});
