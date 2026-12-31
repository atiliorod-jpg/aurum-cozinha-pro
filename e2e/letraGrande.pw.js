import { test, expect } from '@playwright/test';
import { entrarNaDemo, abrir, entrarComo, androidComBluetooth } from './apoio';

// =====================================================================
//  A LETRA DO ANDROID AUMENTADA (31/12/2026)
//  Em 130%, o Chrome aumenta a página inteira: o celular de 360 px passa a ter
//  277. O nome do item saía UMA LETRA POR LINHA na janela de imprimir, o campo
//  do peso sumia e a aba Impressora ficava fora da tela. É também a largura do
//  dobrável fechado.
// =====================================================================
test.use({ viewport: { width: 277, height: 570 } });

/** Nenhuma palavra partida em duas linhas, e nada saindo pela direita. */
async function conferir(page, onde) {
  const defeitos = await page.evaluate(() => {
    const largura = document.documentElement.clientWidth;
    const achados = document.documentElement.scrollWidth > largura + 1 ? ['a página rola para o lado'] : [];
    for (const e of document.querySelectorAll('button, a, p, h1, h2, h3, span, strong, input')) {
      const caixa = e.getBoundingClientRect();
      if (!caixa.width || !caixa.height || e.closest('.sr-only')) continue;
      if (caixa.right > largura + 2 && !e.closest('[class*=overflow-x]')) achados.push(`sai da tela: ${e.innerText || e.ariaLabel}`);
      const texto = e.children.length ? null : e.firstChild;
      // e-mail e endereço de site não têm onde quebrar
      if (texto?.nodeType !== 3 || texto.data.includes('@')) continue;
      for (const m of texto.data.matchAll(/[\p{L}]{3,}/gu)) {
        const trecho = document.createRange();
        trecho.setStart(texto, m.index); trecho.setEnd(texto, m.index + m[0].length);
        if (new Set([...trecho.getClientRects()].map(r => Math.round(r.top))).size > 1) achados.push(`palavra partida: ${m[0]}`);
      }
    }
    return [...new Set(achados)];
  });
  expect(defeitos, onde).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(androidComBluetooth);
  await entrarNaDemo(page, 'Aurum Etiquetas');
});

test('imprimir e desperdício: nomes, itens e as duas janelas', async ({ page }) => {
  await conferir(page, 'os nomes');
  await entrarComo(page, 'Maria');
  await conferir(page, 'a lista de itens');
  await page.getByRole('button', { name: /Frango desfiado/ }).first().click();
  const janela = page.getByRole('dialog');
  await expect(janela.getByText('Frango desfiado', { exact: true }).first()).toBeVisible();
  await conferir(page, 'a janela de imprimir');
  await page.keyboard.press('Escape');

  await abrir(page, '/desperdicio');
  await page.getByRole('button', { name: /Frango desfiado/ }).first().click();
  await conferir(page, 'a janela do desperdício');
  // "0,000" inteiro à vista
  expect((await page.getByLabel('Quantidade descartada').boundingBox()).width).toBeGreaterThan(120);
});

test('Meus itens e Administração: as três abas, os títulos e a Ajuda', async ({ page }) => {
  await abrir(page, '/itens');
  await conferir(page, 'Meus itens');
  await page.getByRole('button', { name: /Novo item/ }).click();
  await conferir(page, 'a ficha do item');
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('button', { name: 'Impressora', exact: true }).click();
  await conferir(page, 'a aba Impressora');
  for (const rota of ['/administracao', '/administracao/casa', '/administracao/equipe', '/administracao/conta', '/relatorio-desperdicio', '/folha-vigilancia', '/pagamento']) {
    await abrir(page, rota);
    await conferir(page, rota);
  }
  // ⚠️ com a Administração aberta, o botão da Ajuda dá o lugar ao título, mas a
  // janela dela continua abrindo pelas outras telas
  await abrir(page, '/administracao/casa');
  await expect(page.getByRole('button', { name: 'Enviar problema ou sugestão' })).toBeHidden();
  await page.getByRole('button', { name: /Pedir alteração/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Falar com a equipe Aurum' })).toBeVisible();
});
