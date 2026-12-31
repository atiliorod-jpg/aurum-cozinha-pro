// =====================================================================
//  ENTRAR, CRIAR CONTA E RECUPERAR A SENHA COM O SERVIDOR FORA (31/12/2026)
//
//  O servidor fechado às vezes responde uma página ("<html>…") ou nada. A tela
//  mostrava a página crua, "{}", ou pior: "Enviamos um link para o seu e-mail"
//  sem ter enviado. Nada aqui chega ao banco de verdade.
// =====================================================================
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 360, height: 740 } });
const EMAIL = 'casa@example.invalid', CNPJ = '11222333000181';
const FORA = 'o servidor do Aurum não respondeu';
const DEFEITOS = {
  'responde uma página': { status: 503, contentType: 'text/html', body: '<html>Service Unavailable</html>' },
  'responde vazio': { status: 503, body: '' },
};

const TELAS = {
  entrar: async (page) => {
    await page.getByLabel('E-mail ou usuário').fill(EMAIL);
    await page.getByLabel('Senha', { exact: true }).fill('teste-1234');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  },
  'esqueci a senha': async (page) => {
    await page.getByRole('button', { name: /esqueci/i }).click();
    await page.getByLabel('E-mail', { exact: true }).fill(EMAIL);
    await page.getByLabel('CNPJ do restaurante').fill(CNPJ);
    await page.getByRole('button', { name: /enviar/i }).first().click();
  },
  'criar conta': async (page) => {
    await page.getByRole('button', { name: /criar|testar|teste|cadastr/i }).first().click();
    await page.getByLabel('Nome do restaurante').fill('Casa Teste');
    await page.getByLabel('CNPJ').fill(CNPJ);
    await page.getByLabel('WhatsApp').fill('81999990000');
    await page.getByLabel('Cidade').fill('Recife');
    await page.getByRole('button', { name: /continuar|próximo|avançar/i }).click();
    await page.getByLabel('Seu nome').fill('Pessoa Teste');
    await page.getByLabel('Seu e-mail').fill(EMAIL);
    await page.locator('input[type=password]').first().fill('teste-1234');
    await page.getByRole('checkbox').first().check();
    await page.getByRole('button', { name: /criar|começar/i }).last().click();
  },
};

for (const [defeito, resposta] of Object.entries(DEFEITOS)) {
  test(`servidor ${defeito}: as três telas explicam, sem texto cru e sem fingir que deu certo`, async ({ page }) => {
    await page.route(/supabase\.co/, r => r.fulfill(resposta));
    for (const [nome, fazer] of Object.entries(TELAS)) {
      await page.goto('/');
      await fazer(page);
      await expect(page.getByText(FORA), nome).toBeVisible();
      await expect(page.locator('body'), nome).not.toContainText(/<html|\{\}|Enviamos um link|Service Unavailable/);
    }
  });
}
