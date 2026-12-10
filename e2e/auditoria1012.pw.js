import { test, expect } from '@playwright/test';
import { entrarNaDemo, abrir, digitarNumeros, androidComBluetooth } from './apoio';

// =====================================================================
//  AUDITORIA DE 10/12/2026 — o que foi achado na tela, conferido no robô.
// =====================================================================

// ── o teclado da senha inteiro ACIMA da barra de baixo, sem rolar ───────
// 360×690 = Android barato com os 3 botões do sistema e o app instalado.
// Aqui ainda com a faixa da demonstração (52 px), que a conta de verdade
// não tem: na conta de verdade sobra mais.
for (const [largura, altura] of [[360, 690], [360, 760], [412, 915]]) {
  test.describe(`celular ${largura}×${altura}`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: largura, height: altura } });

    test('o teclado da senha cabe inteiro acima da barra de baixo', async ({ page }) => {
      // com a faixa "Nenhuma impressora conectada", como no celular de verdade
      await page.addInitScript(androidComBluetooth);
      const erros = await entrarNaDemo(page, 'Aurum Etiquetas');
      await page.getByRole('button', { name: 'João', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Senha de João' })).toBeVisible();
      // mede com a tela no topo, como a pessoa a vê ao chegar (a rolagem que
      // sobrava da entrada tem teste próprio, mais abaixo)
      await page.evaluate(() => window.scrollTo(0, 0));
      const barra = await page.getByRole('navigation', { name: 'Navegação principal' }).boundingBox();
      for (const tecla of ['Limpar', '0', 'Apagar']) {
        const caixa = await page.getByRole('button', { name: tecla, exact: true }).boundingBox();
        expect(caixa.y + caixa.height, `"${tecla}" debaixo da barra`).toBeLessThanOrEqual(barra.y);
        expect(caixa.height, `"${tecla}" menor que 44 px`).toBeGreaterThanOrEqual(44);
      }
      // e a senha continua passando
      await digitarNumeros(page, '12');
      await expect(page.getByRole('heading', { name: 'Senha de João' })).toHaveCount(0);
      expect(erros, erros.join('\n')).toEqual([]);
    });
  });
}

test.describe('celular 360×640', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 640 } });

  test('entrada: os links de texto têm 44 px de toque', async ({ page }) => {
    await page.goto('/');
    const altura = async (alvo) => (await alvo.boundingBox()).height;
    for (const nome of ['Esqueci minha senha', 'Cadastrar meu restaurante →']) {
      expect(await altura(page.getByRole('button', { name: nome })), nome).toBeGreaterThanOrEqual(44);
    }
    expect(await altura(page.getByRole('link', { name: 'Termos de uso e privacidade' }))).toBeGreaterThanOrEqual(44);
    await page.getByRole('button', { name: 'Ver demonstração' }).click();
    expect(await altura(page.getByRole('button', { name: 'Cancelar' }))).toBeGreaterThanOrEqual(44);
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: 'Esqueci minha senha' }).click();
    expect(await altura(page.getByRole('button', { name: '← Voltar' }))).toBeGreaterThanOrEqual(44);
  });

  test('entrar pela demonstração abre o app no topo', async ({ page }) => {
    const erros = [];
    page.on('pageerror', (e) => erros.push(`erro de JavaScript: ${e.message}`));
    await page.addInitScript(() => { window.open = () => null; window.print = () => {}; });
    await page.goto('/');
    await page.getByRole('button', { name: 'Ver demonstração' }).click();
    await page.getByPlaceholder('Seu nome').fill('Robô de teste');
    await page.getByPlaceholder('WhatsApp com DDD').fill('81999999999');
    const cartao = page.getByRole('button', { name: /Aurum Etiquetas/ });
    await cartao.scrollIntoViewIfNeeded();
    // para chegar no cartão, a tela de entrada rolou
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await cartao.click();
    await expect(page.locator('main')).toBeVisible();
    // antes: o app abria rolado do mesmo tanto, com o começo escondido
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    expect(erros, erros.join('\n')).toEqual([]);
  });
});

test.describe('celular 360×760', () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test('relatório de etiquetas: o nome do item aparece inteiro', async ({ page }) => {
    const erros = await entrarNaDemo(page, 'Aurum Etiquetas');
    await abrir(page, '/relatorio-etiquetas');
    // antes: 80 px para o nome, e "Picanha (porção)" virava "Picanha (…"
    const nome = page.locator('main span[title="Picanha (porção)"]').first();
    await expect(nome).toBeVisible();
    expect(await nome.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(erros, erros.join('\n')).toEqual([]);
  });
});
