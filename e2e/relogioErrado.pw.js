import { test, expect } from '@playwright/test';
import { abrirComConta, SEM_ENDERECO } from './servidorFalso.js';

// Tablet que descarregou e voltou com a data velha (31/12/2026): a etiqueta usa
// a hora do aparelho, e nada avisava. O aviso aparece onde se imprime.
test.skip(SEM_ENDERECO, 'sem VITE_SUPABASE_URL: não dá para montar a sessão guardada');

const DIA = 24 * 60 * 60 * 1000;
const produtos = [{ id: 'p1', nome: 'Frango desfiado', categoria: 'AVES', unidade: 'kg', ativo: true, tipoData: 'fabricacao', prazos: { resfriado: 3 } }];
const documentos = [{ restaurante_id: '00000000-0000-4000-8000-00000000cafe', chave: 'produtos', dados: produtos, versao: 1, atualizado_em: new Date().toISOString() }];

for (const [largura, altura] of [[360, 740], [1366, 768]]) {
  test(`aparelho 2 dias atrasado: avisa na tela e na janela (${largura} px)`, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: altura });
    await page.clock.install({ time: new Date(Date.now() - 2 * DIA) });
    const { erros } = await abrirComConta(page, { tabelas: { documentos } });
    const aviso = page.getByText('A data deste aparelho está errada, e a etiqueta sai com ela.');
    await expect(aviso).toBeVisible();
    await page.getByRole('button', { name: 'Imprimir etiqueta de Frango desfiado' }).first().click();
    await expect(page.getByRole('dialog').getByText('A data deste aparelho está errada, e a etiqueta sai com ela.')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: /^(Imprimir|Conectar)/ }).first()).toBeInViewport();
    if (process.env.FOTO_DO_RELOGIO) await page.screenshot({ path: `${process.env.FOTO_DO_RELOGIO}-${largura}.png` });
    expect(erros, erros.join('\n')).toEqual([]);
  });
}

test('relógio certo: nenhum aviso', async ({ page }) => {
  await abrirComConta(page, { tabelas: { documentos } });
  await expect(page.getByRole('button', { name: 'Imprimir etiqueta de Frango desfiado' }).first()).toBeVisible();
  await expect(page.getByText(/deste aparelho está errada/)).toHaveCount(0);
});
