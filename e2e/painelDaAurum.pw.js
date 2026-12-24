// =====================================================================
//  O PAINEL DA AURUM NO CELULAR (22/12/2026, auditoria de 21/12)
//
//  Nenhum teste abria o painel: ele só existe com a conta da Aurum e as duas
//  etapas. Aberto aqui com clientes inventados, apareceram o nome do cliente
//  sumindo no celular, a cortesia marcada "Vencido" e o cadastro novo que não
//  entrava na fila.
// =====================================================================
import { test, expect } from '@playwright/test';
import { abrirComConta, SEM_ENDERECO, dias } from './servidorFalso.js';
import { PAINEL, RESTAURANTES, PAGOU, CONTRATO } from './clientesDeMentira.js';
import { medirAcessibilidade } from './apoio.js';

test.skip(SEM_ENDERECO, 'precisa de VITE_SUPABASE_URL');
// ⚠️ O fuso é o de quem usa: o robô do GitHub roda em UTC, e lá o erro de um dia
// no vencimento não apareceria.
test.use({ viewport: { width: 360, height: 740 }, timezoneId: 'America/Recife' });

const abrirPainel = async (page, { restaurantes = RESTAURANTES, rpc = {} } = {}) => {
  const conta = await abrirComConta(page, {
    aurum: true, tabelas: { ...PAINEL.tabelas, restaurantes }, rpc: { ...PAINEL.rpc, ...rpc },
  });
  await expect(page.getByText(/coisas? para hoje/)).toBeVisible({ timeout: 20_000 });
  return conta;
};
const nome = (id) => RESTAURANTES.find(r => r.id === id).nome;
const cartao = (page, id) => page.locator(`#rest-${id}`);
const abrirCliente = async (page, id) => {
  await page.getByRole('button', { name: `Abrir ${nome(id)}` }).click();
  return cartao(page, id);
};
const chamadas = (pedidos, funcao) => pedidos.filter(p => p.nome === funcao).map(p => p.args);

test('a fila diz o que cada um espera, e a lista diz de quem é', async ({ page }) => {
  const { erros } = await abrirPainel(page);
  const fila = page.getByText('11 coisas para hoje').locator('xpath=../..');
  await expect(fila.getByRole('button')).toHaveText([
    /Sabor do Agreste Pernambucano\s*Avisou pagamento — impressora, parcela 1 de 1 por Pedro Lima .*R\$ 560,00/,
    /Bistrô da Praça\s*Avisou pagamento — mensal por João da Silva .*R\$ 119,90/,
    /Bistrô da Praça\s*Pagou o aparelho a mais — Ana Souza .*R\$ 20,00/,
    /Padaria Nova\s*Cadastro novo, falta liberar/,
    /Cantina Velha\s*Sugestão — Imprimir duas etiquetas por vez/,
    /Sabor do Agreste Pernambucano\s*Problema — Troquei e continua torta/,
    /Café Aurora\s*Pedido — Quero comprar a impressora parcelada/,
    /Bistrô da Praça\s*Problema — A impressora desconecta sozinha depois do almoço/,
    /Sabor do Agreste Pernambucano\s*Contrato em atraso há 4 dias — juros já lançados/,
    /Café Aurora\s*Teste acabando: 2 dias/,
    /Cantina Velha\s*Sem acesso desde/,
  ]);

  // o nome inteiro, dentro da tela, e nenhum selo por cima dele
  for (const r of RESTAURANTES) {
    const c = cartao(page, r.id);
    const doNome = await c.getByText(r.nome, { exact: true }).boundingBox();
    expect(doNome.width, r.nome).toBeGreaterThan(70);
    expect(doNome.x + doNome.width, r.nome).toBeLessThanOrEqual(345);
    const doSelo = await c.getByText(/^(Etiquetas|Cozinha Pro)$/).boundingBox();
    expect(doSelo.y, r.nome).toBeGreaterThanOrEqual(doNome.y + doNome.height);
    const abrir = await c.getByRole('button', { name: `Abrir ${r.nome}` }).boundingBox();
    expect(abrir.x + abrir.width, r.nome).toBeLessThanOrEqual(345);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);

  // cortesia não é vencida, e quem nunca foi liberado também não
  const cortesia = cartao(page, RESTAURANTES[5].id);
  await expect(cortesia.getByText('Cortesia', { exact: true })).toBeVisible();
  await expect(cortesia.getByText('Vencido')).toHaveCount(0);
  const nova = cartao(page, RESTAURANTES[6].id);
  await expect(nova.getByText('Falta liberar', { exact: true })).toBeVisible();
  await expect(nova.getByText('Vencido')).toHaveCount(0);

  // o placar filtra, e o selo do filtro diz qual é
  await page.getByRole('button', { name: /^1\s*Cortesia$/ }).click();
  await expect(page.locator('[id^="rest-"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Cortesia', exact: true }).click();
  await expect(page.locator('[id^="rest-"]')).toHaveCount(RESTAURANTES.length);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('a conversa que o cliente respondeu volta para "Precisam de resposta"', async ({ page }) => {
  await abrirPainel(page);
  await expect(page.getByRole('button', { name: 'Precisam de resposta (4)' })).toBeVisible();
  await expect(page.getByText('Troquei e continua torta', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Aguardando o cliente (1)' }).click();
  await expect(page.getByText('Fonte maior')).toBeVisible();
  await expect(page.getByText('Troquei e continua torta', { exact: true })).toHaveCount(0);
});

// ⚠️ O botão com o preço só somava os dias: o pagamento não ia para o
// histórico, e a parcela da impressora e os juros voltavam no mês seguinte.
test('o botão com preço registra o pagamento, uma vez só', async ({ page }) => {
  const { erros, pedidos } = await abrirPainel(page, {
    rpc: { registrar_pagamento: () => new Promise(r => { setTimeout(() => r(dias(368)), 900); }) },
  });
  const c = await abrirCliente(page, PAGOU);
  await c.getByRole('button', { name: 'Anual (+365d) · R$ 1.294,92' }).click();
  const formulario = c.getByRole('group', { name: 'Registrar pagamento de Bistrô da Praça' });
  await expect(formulario).toBeInViewport({ ratio: 1 }); // abriu à vista de quem tocou
  await expect(formulario.getByLabel('Valor recebido (R$)')).toHaveValue('1.294,92');
  await expect(formulario.getByLabel('Libera quantos dias')).toHaveValue('365');
  await formulario.getByRole('button', { name: 'Registrar' }).click();
  const pergunta = page.getByRole('dialog');
  await expect(pergunta).toContainText('Recebido: R$ 1.294,92');
  await pergunta.getByRole('button', { name: 'Registrar' }).click();
  await expect(formulario.getByRole('button', { name: 'Registrando…' })).toBeDisabled();
  await expect(page.getByText(/R\$ 1\.294,92 registrado, acesso até/)).toBeVisible();
  expect(chamadas(pedidos, 'registrar_pagamento')).toMatchObject([{ p_restaurante: PAGOU, p_valor: 1294.92, p_dias: 365, p_plano: 'anual' }]);
  expect(chamadas(pedidos, 'ativar_assinatura')).toEqual([]);
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ "480.50" chegava ao cliente como R$ 48.050,00, sem pergunta nenhuma.
test('cobrança à parte: lê o valor como a pessoa escreveu e pergunta antes', async ({ page }) => {
  const { pedidos } = await abrirPainel(page, { rpc: { lancar_cobranca_avulsa: (a) => ({ id: 'nova', restaurante_id: a.p_restaurante, descricao: a.p_descricao, valor: a.p_valor, lancado_em: dias(0) }) } });
  const c = await abrirCliente(page, CONTRATO);
  await c.getByRole('button', { name: '+ Cobrança à parte' }).click();
  await c.getByLabel('Descrição da cobrança à parte').fill('Visita técnica');
  await c.getByLabel('Valor da cobrança à parte').fill('1,200');
  await c.getByRole('button', { name: 'Lançar cobrança' }).click();
  await expect(page.getByText(/Não entendi "1,200"/)).toBeVisible();
  await c.getByLabel('Valor da cobrança à parte').fill('480.50');
  await c.getByRole('button', { name: 'Lançar cobrança' }).click();
  const pergunta = page.getByRole('dialog');
  await expect(pergunta).toContainText('Valor: R$ 480,50');
  expect(chamadas(pedidos, 'lancar_cobranca_avulsa')).toEqual([]);
  await pergunta.getByRole('button', { name: 'Lançar' }).click();
  await expect(c.getByText('Visita técnica')).toBeVisible();
  expect(chamadas(pedidos, 'lancar_cobranca_avulsa')).toEqual([{ p_restaurante: CONTRATO, p_descricao: 'Visita técnica', p_valor: 480.5 }]);
});

// ⚠️ O Pix de outra coisa chegava à fila como a mensalidade, com 30 dias
// prontos para liberar.
test('aviso de cobrança à parte leva à lista dela, sem valor de plano', async ({ page }) => {
  await abrirPainel(page, {
    restaurantes: RESTAURANTES.map(r => (r.id !== CONTRATO ? r
      : { ...r, aviso_pagamento_em: dias(-0.05), aviso_pagamento_plano: 'cobrança à parte', aviso_pagamento_nome: 'Pedro Lima' })),
  });
  const linha = page.getByRole('button', { name: /Avisou pagamento — cobrança à parte por Pedro Lima/ });
  await expect(linha).not.toContainText('R$');
  await linha.click();
  await expect(page.locator(`#avulsas-${CONTRATO}`)).toBeInViewport({ ratio: 1 });
  await expect(page.locator(`#avulsas-${CONTRATO}`)).toContainText('Bobina de etiqueta');
});

// (24/12/2026, M71) A parcela com Pix próprio não vem no pagamento do plano: tem
// a linha dela na fila, e o "recebi" dela.
test('Pix da impressora: a fila leva à parcela, e "recebi" registra só ela', async ({ page }) => {
  const paga = { ...PAINEL.rpc.impressoras_admin()[1], parcelas_pagas: 1, avisado_em: null, avisado_por: null };
  const { erros, pedidos } = await abrirPainel(page, { rpc: { receber_parcela_impressora: () => paga } });
  await page.getByRole('button', { name: /Avisou pagamento — impressora, parcela 1 de 1/ }).click();
  const lista = page.locator(`#impressoras-${CONTRATO}`);
  await expect(lista.getByText(/avisou o Pix/)).toBeInViewport();
  await lista.getByRole('button', { name: 'recebi a parcela' }).click();
  await expect(page.getByRole('dialog')).toContainText('Parcela 1 de 1: R$ 560,00');
  await page.getByRole('dialog').getByRole('button', { name: 'Recebi' }).click();
  await expect(page.getByText('Parcela 1 de 1 registrada.')).toBeVisible();
  await expect(page.getByText('10 coisas para hoje')).toBeVisible();
  expect(chamadas(pedidos, 'receber_parcela_impressora')).toEqual([{ p_id: paga.id, p_numero: paga.parcelas_pagas }]);
  expect(chamadas(pedidos, 'registrar_pagamento')).toEqual([]);
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ O fim do dia 25 no Brasil já é 26 no banco: o campo abria um dia à frente,
// e gravar sem mexer dava um dia a mais ao cliente.
test('modo suporte: só com autorização, e no celular dá para ler se está editando', async ({ page }) => {
  const cabe = (el) => el.scrollWidth <= el.clientWidth && el.getClientRects().length > 0;
  const { pedidos } = await abrirPainel(page);
  const semAutorizar = RESTAURANTES.find(r => r.id !== PAGOU && r.id !== CONTRATO).id;
  let c = await abrirCliente(page, semAutorizar);
  await expect(c.getByText('peça que ele autorize o suporte')).toBeVisible();
  await expect(c.getByRole('button', { name: /como este restaurante/ })).toHaveCount(0);
  c = await abrirCliente(page, PAGOU);
  await c.getByRole('button', { name: 'Entrar como este restaurante (pode EDITAR)' }).click();
  const editando = page.getByText('Suporte: EDITANDO');
  await expect(editando).toBeVisible();
  expect(await editando.evaluate(cabe)).toBe(true);
  await expect(page.getByText(nome(PAGOU)).first()).toBeVisible();
  // quem abre a porta é o banco, que grava a entrada no histórico do cliente
  expect(chamadas(pedidos, 'entrar_como_suporte')).toEqual([{ p_restaurante: PAGOU }]);
  await page.getByRole('button', { name: 'Sair do modo suporte' }).click();
  await expect(page.getByText(/coisas? para hoje/)).toBeVisible();
  await expect.poll(() => chamadas(pedidos, 'sair_do_suporte')).toEqual([{ p_restaurante: PAGOU }]);
  c = await abrirCliente(page, CONTRATO);
  await c.getByRole('button', { name: 'Ver como este restaurante (somente leitura)' }).click();
  const lendo = page.getByText('Suporte: só leitura');
  await expect(lendo).toBeVisible();
  expect(await lendo.evaluate(cabe)).toBe(true);
});

// ⚠️ O cliente cancela com o suporte lá dentro: o banco para de responder na
// hora, e a conta dele parecia ter perdido tudo.
test('a autorização acabou com o suporte dentro: sai e diz por quê', async ({ page }) => {
  await page.clock.install();
  let vale = true;
  await abrirPainel(page, { rpc: { casas_em_suporte: () => (vale ? [CONTRATO] : []) } });
  const c = await abrirCliente(page, CONTRATO);
  await c.getByRole('button', { name: 'Ver como este restaurante (somente leitura)' }).click();
  await expect(page.getByText('Suporte: só leitura')).toBeVisible();
  await page.clock.runFor(61_000);
  await expect(page.getByText('Suporte: só leitura')).toBeVisible(); // continua valendo
  vale = false;
  await page.clock.runFor(61_000);
  await expect(page.getByText('A autorização do cliente acabou. Você saiu da conta dele.')).toBeVisible();
  await expect(page.getByText(/coisas? para hoje/)).toBeVisible();
});

test('"O que fizemos aqui" fala português, com a data daqui', async ({ page }) => {
  await abrirPainel(page, { rpc: { log_admin: () => [{
    id: 1, restaurante_id: PAGOU, tabela: 'restaurantes', acao: 'UPDATE', feito_por: 'robo@teste.invalid', criado_em: '2026-11-25T19:41:02.079Z',
    mudancas: { assinatura_ate: { de: '2026-11-26T02:59:59.000Z', para: '2026-12-26T02:59:59.000Z' } },
  }] } });
  const c = await abrirCliente(page, PAGOU);
  await c.getByRole('button', { name: 'O que fizemos aqui' }).click();
  await expect(c.getByText('Mudou: conta')).toBeVisible();
  await expect(c.getByText('assinatura até: 25/11/2026 → 25/12/2026')).toBeVisible();
});

test('o vencimento e o fim da cortesia abrem no dia certo', async ({ page }) => {
  const { pedidos } = await abrirPainel(page, {
    rpc: { definir_assinatura: (a) => a.p_ate },
    restaurantes: RESTAURANTES.map((r, i) => (i === 0 ? { ...r, assinatura_ate: '2027-01-26T02:59:59+00:00' }
      : i === 5 ? { ...r, cortesia_ate: '2027-03-11T02:59:59+00:00' } : r)),
  });
  const c = await abrirCliente(page, PAGOU);
  await expect(c.getByText('25/01/2027')).toBeVisible();
  const campo = c.locator('input[type=date]').last();
  await expect(campo).toHaveValue('2027-01-25');
  await c.getByRole('button', { name: 'Gravar data' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Alterar' }).click();
  await expect(page.getByText('Bistrô da Praça: vence em 25/01/2027.')).toBeVisible();
  expect(chamadas(pedidos, 'definir_assinatura')).toEqual([{ p_restaurante: PAGOU, p_ate: '2027-01-26T02:59:59.000Z' }]);
  await expect(campo).toHaveValue('2027-01-25'); // vazio, o próximo toque tiraria a assinatura
  await page.getByRole('button', { name: `Abrir ${RESTAURANTES[5].nome}` }).click();
  const e = cartao(page, RESTAURANTES[5].id);
  await e.getByRole('button', { name: 'Mudar regime' }).click();
  await expect(e.locator(`#rg-ate-${RESTAURANTES[5].id}`)).toHaveValue('2027-03-10');
});

// O painel era a única tela que a medição de acessibilidade não abria
// (22/12/2026): o formulário de abrir conta tinha botões de 36 px.
test('o painel aberto inteiro: toque de 44 px, contraste e letra de 12 px', async ({ page }) => {
  const { erros } = await abrirPainel(page);
  const juntos = { pequenos: [], contraste: [], letrasPequenas: [] };
  const medir = async (onde) => {
    const m = await medirAcessibilidade(page);
    for (const k of Object.keys(juntos)) juntos[k].push(...m[k].map(x => `${onde}: ${x}`));
  };
  await medir('fechado');
  await page.getByRole('button', { name: /Erros dos aparelhos/ }).click();
  await page.getByRole('button', { name: '+ Abrir conta de cliente' }).click();
  await medir('erros e abrir conta');
  for (const id of [PAGOU, CONTRATO]) {
    const c = await abrirCliente(page, id);
    // tudo o que abre dentro do cartão, uma vez cada
    const nomes = await c.getByRole('button').evaluateAll(bs => bs.map(b => (b.getAttribute('aria-label') || b.textContent).trim()));
    for (const n of nomes.filter(x => /^(\+ |Ver pag|Uso|O que fizemos|Histórico|Pagamentos|Mudar regime|Editar|Lançar|Vender|Dar desconto|Desconto|Registrar)/.test(x))) {
      await c.getByRole('button', { name: n, exact: true }).first().click({ timeout: 1_500 }).catch(() => { /* um abriu e o outro sumiu */ });
    }
    await medir(nome(id));
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: /^Contas apagadas/ }).click();
  await page.getByRole('button', { name: /Restaurante que Fechou/ }).click();
  await expect(page.getByText(/ficou devendo R\$ 729,50/)).toBeVisible();
  await medir('contas apagadas');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  for (const k of Object.keys(juntos)) juntos[k] = [...new Set(juntos[k])];
  expect(juntos).toEqual({ pequenos: [], contraste: [], letrasPequenas: [] });
  expect(erros).toEqual([]);
});
