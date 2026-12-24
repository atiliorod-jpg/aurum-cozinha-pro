// @vitest-environment jsdom
// O painel do super-admin, na parte que mexe com dinheiro: a tela inteira
// montada contra um banco de mentira (auditoria de 21/12/2026: cobranca-1, 4,
// 6, 8, 10 e 11). O que se confere é o que a pessoa lê e o que vai para o
// banco, não o texto do código.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

// ── O banco de mentira ───────────────────────────────────────────────
// `respostas[nome]` é o que a função do banco devolve: um dado, ou uma função
// (params) => ({ data, error }) quando o teste precisa decidir na hora.
const banco = vi.hoisted(() => ({ contas: [], respostas: {}, chamadas: [], auth: {} }));

vi.mock('../../lib/supabase', () => {
  const consulta = (linhas) => ({
    select() { return this; }, order() { return this; }, in() { return this; },
    eq(campo, valor) { return consulta(linhas.filter(l => l[campo] === valor)); },
    then: (ok, falha) => Promise.resolve({ data: linhas, error: null }).then(ok, falha),
  });
  const rpc = (nome, params) => {
    banco.chamadas.push([nome, params]);
    const r = banco.respostas[nome];
    const resposta = Promise.resolve(typeof r === 'function' ? r(params) : { data: r ?? [], error: null });
    resposta.range = () => resposta; // buscarTodas lê em páginas
    return resposta;
  };
  return { supabase: { rpc, from: (tabela) => consulta(tabela === 'restaurantes' ? banco.contas : []) } };
});
vi.mock('../../store/AuthContext', () => ({ useAuth: () => banco.auth }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
vi.mock('../../components/ErrosDosAparelhos', () => ({ default: () => null }));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => '' } }));

import Admin from '../Admin';
import Pagamento from '../Pagamento';
import { UIProvider } from '../../store/UIContext';

const emDias = (n) => new Date(Date.now() + n * 86400000).toISOString();
const conta = (extra = {}) => ({
  id: 'r1', nome: 'Cozinha Teste', created_at: emDias(-100), assinatura_ate: emDias(5),
  produto: 'etiquetas', regime: 'pagante', aparelhos_extras: 0, ...extra,
});
const impressora = (extra = {}) => ({
  id: 'i1', restaurante_id: 'r1', forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 0,
  inicio: '2026-12-01', saldo_cobrado_em: null, removida_em: null, ...extra,
});
const avulsa = (extra = {}) => ({
  id: 'a1', restaurante_id: 'r1', descricao: 'Rolos de etiqueta', valor: 150, lancado_em: emDias(-3), ...extra,
});
const juros = (valor) => ({ restaurante_id: 'r1', valor, multa: 2, juros: valor - 2, dias_atraso: 3 });
const aviso = (plano, extra = {}) => ({
  aviso_pagamento_em: emDias(-1), aviso_pagamento_plano: plano, aviso_pagamento_nome: 'Maria', ...extra,
});

let rolou = [];
beforeEach(() => {
  banco.chamadas = [];
  rolou = [];
  // o jsdom não tem scrollIntoView: aqui fica anotado até onde a tela rolou
  Element.prototype.scrollIntoView = function rolar() { rolou.push(this.id); };
});
afterEach(cleanup);

const chamadas = (nome) => banco.chamadas.filter(([n]) => n === nome).map(([, params]) => params);

async function abrirPainel({ contas = [conta()], impressoras = [], encargos = [], avulsas = [], respostas = {} } = {}) {
  banco.contas = contas;
  banco.auth = { sessao: { eSuperAdmin: true, email: 'aurum@teste.invalid' }, verComoRestaurante: vi.fn(), entrarDemo: vi.fn() };
  banco.respostas = {
    impressoras_admin: impressoras, encargos_pendentes_admin: encargos, cobrancas_avulsas_admin: avulsas,
    registrar_pagamento: () => ({ data: emDias(35), error: null }),
    ativar_assinatura: () => ({ data: emDias(12), error: null }),
    ...respostas,
  };
  render(<MemoryRouter><UIProvider><Admin /></UIProvider></MemoryRouter>);
  await waitFor(() => botao(`Abrir ${contas[0].nome}`));
}
// O painel inteiro tem centenas de elementos, e `getByRole` com nome calcula a
// acessibilidade de todos: aqui o botão se acha pelo rótulo, que é o que se lê.
const rotulo = (b) => b.getAttribute('aria-label') || b.textContent.trim();
const botoes = (nome) => [...document.querySelectorAll('button')].filter(b => (nome instanceof RegExp ? nome.test(rotulo(b)) : rotulo(b) === nome));
const botao = (nome) => {
  const achados = botoes(nome);
  if (achados.length !== 1) throw new Error(`botão ${nome}: ${achados.length} na tela`);
  return achados[0];
};
const clicar = (nome) => userEvent.click(botao(nome));
const abrirCartao = (nome = 'Cozinha Teste') => clicar(`Abrir ${nome}`);
const escrever = (campo, texto) => fireEvent.change(screen.getByLabelText(campo), { target: { value: texto } });
const pergunta = () => screen.findByRole('dialog');
const responder = async (resposta) => userEvent.click(within(await pergunta()).getByText(resposta, { selector: 'button' }));
// a do cartão aberto não é botão: aqui interessa a da fila
const linhaDaFila = () => screen.getAllByText(/Avisou pagamento/).map(e => e.closest('button')).find(Boolean);

// ─────────────────────────────────────────────────────────────────────
describe('"Ativar plano pago" registra o pagamento (cobranca-1)', () => {
  const devendo = { impressoras: [impressora()], encargos: [juros(2.3)] };

  it('o botão com preço abre o registro já preenchido, à vista de quem tocou, e não libera dia nenhum', async () => {
    await abrirPainel(devendo);
    await abrirCartao();
    // plano 99,90 + impressora 60 + juros 2,30: o Pix que o cliente fez
    await clicar('Mensal (+30d) · R$ 162,20');
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('162,20');
    expect(screen.getByLabelText('Libera quantos dias').value).toBe('30');
    const formulario = screen.getByLabelText('Registrar pagamento de Cozinha Teste');
    await waitFor(() => expect(document.activeElement).toBe(formulario));
    expect(rolou).toContain(formulario.id);
    expect(chamadas('ativar_assinatura')).toHaveLength(0);
  });

  it('por ali, o pagamento vai para o histórico, a parcela da impressora avança e os juros são baixados', async () => {
    await abrirPainel(devendo);
    await abrirCartao();
    await clicar(/^Mensal \(\+30d\)/);
    await responderSeAntigo();
    await clicar('Registrar');
    await responder('Registrar');
    await waitFor(() => expect(chamadas('pagar_parcela_impressora')).toHaveLength(1));
    expect(chamadas('registrar_pagamento')).toEqual([expect.objectContaining({ p_restaurante: 'r1', p_valor: 162.2, p_dias: 30, p_plano: 'mensal' })]);
    expect(chamadas('quitar_encargo')).toHaveLength(1);
    expect(chamadas('ativar_assinatura')).toHaveLength(0);
  });

  it('o anual abre com o valor e os dias do anual', async () => {
    await abrirPainel();
    await abrirCartao();
    await clicar(/^Anual \(\+365d\)/);
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('1.078,92');
    expect(screen.getByLabelText('Libera quantos dias').value).toBe('365');
    expect(botao('Anual').getAttribute('aria-pressed')).toBe('true');
  });

  it('dias de cortesia continuam somando dias, e a pergunta diz que nenhum pagamento é registrado', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal'))] });
    await abrirCartao();
    await clicar('+7d');
    const texto = (await pergunta()).textContent;
    expect(texto).toMatch(/Nenhum pagamento é registrado/);
    expect(texto).toMatch(/esse aviso sai da fila/);
    await responder('Liberar 7 dias');
    await waitFor(() => expect(chamadas('ativar_assinatura')).toEqual([{ p_restaurante: 'r1', p_dias: 7 }]));
    expect(chamadas('registrar_pagamento')).toHaveLength(0);
  });
});
// No código antigo o botão com preço já pergunta "Liberar 30 dias?": aceita,
// para o teste chegar ao fim e mostrar o que NÃO foi gravado.
async function responderSeAntigo() {
  const antigo = screen.queryByRole('dialog');
  if (antigo) await userEvent.click(within(antigo).getByText(/^Liberar/, { selector: 'button' }));
}

// ─────────────────────────────────────────────────────────────────────
describe('aviso de cobrança à parte (cobranca-4)', () => {
  const avisouAParte = conta(aviso('cobrança à parte'));

  it('entra na fila com o texto dele, sem valor de plano, e o toque leva à lista de cobranças à parte', async () => {
    await abrirPainel({ contas: [avisouAParte], avulsas: [avulsa()] });
    expect(linhaDaFila().textContent).toMatch(/Avisou pagamento — cobrança à parte por Maria/);
    expect(linhaDaFila().textContent).not.toMatch(/R\$|mensal/);
    await userEvent.click(linhaDaFila());
    const lista = (await screen.findByText('Rolos de etiqueta')).closest('[id]');
    await waitFor(() => expect(rolou).toEqual([lista.id]));
    expect(within(lista).getByText('recebi')).toBeTruthy();
    // e o formulário da mensalidade continua fechado
    expect(screen.queryByLabelText('Valor recebido (R$)')).toBeNull();
  });

  it('o toque chega lá mesmo com o filtro "em uso agora" ligado, que escondia o cliente', async () => {
    const outra = conta({ id: 'r2', nome: 'Outra Casa' });
    await abrirPainel({
      contas: [avisouAParte, outra], avulsas: [avulsa()],
      respostas: { presenca_dos_restaurantes: [{ restaurante_id: 'r2', agora: 1, quem: ['Ana'], ultimo: emDias(0) }] },
    });
    await waitFor(() => botao(/Em uso agora \(1\)/)); // a Outra Casa
    await clicar(/Em uso agora/);
    expect(botoes('Abrir Cozinha Teste')).toHaveLength(0);
    await userEvent.click(linhaDaFila());
    expect(await screen.findByText('Rolos de etiqueta')).toBeTruthy();
  });

  it('no cartão, o aviso não é chamado de plano; e o registro da mensalidade avisa que o Pix era de outra coisa', async () => {
    await abrirPainel({ contas: [avisouAParte], avulsas: [avulsa()] });
    await abrirCartao();
    expect(screen.queryByText(/Avisou pagamento — plano/)).toBeNull();
    await clicar('Registrar pagamento');
    expect(screen.getByText(/O aviso deste cliente é de/).textContent).toMatch(/cobrança à parte, não da mensalidade/);
  });

  it('"recebi" na última cobrança à parte tira o aviso da fila', async () => {
    await abrirPainel({ contas: [avisouAParte], avulsas: [avulsa()] });
    await abrirCartao();
    await clicar('recebi');
    await responder('Recebi');
    await waitFor(() => expect(chamadas('limpar_aviso_pagamento')).toEqual([{ p_restaurante: 'r1' }]));
    await waitFor(() => expect(screen.queryByText(/Avisou pagamento/)).toBeNull());
  });

  it('⚠️ mas não apaga o aviso do PLANO que chegou depois de o painel abrir', async () => {
    await abrirPainel({ contas: [avisouAParte], avulsas: [avulsa()] });
    await abrirCartao();
    banco.contas = [conta(aviso('anual', { aviso_pagamento_em: emDias(0) }))]; // o cliente avisou de novo
    await clicar('recebi');
    await responder('Recebi');
    await waitFor(() => expect(linhaDaFila().textContent).toMatch(/Avisou pagamento — anual/));
    expect(chamadas('limpar_aviso_pagamento')).toHaveLength(0);
  });

  it('com outra cobrança à parte aberta, o aviso continua: pode ser dela', async () => {
    await abrirPainel({ contas: [avisouAParte], avulsas: [avulsa(), avulsa({ id: 'a2', descricao: 'Visita técnica' })] });
    await abrirCartao();
    await userEvent.click(botoes('recebi')[0]);
    await responder('Recebi');
    await waitFor(() => expect(screen.queryByText('Rolos de etiqueta')).toBeNull());
    expect(chamadas('limpar_aviso_pagamento')).toHaveLength(0);
    expect(linhaDaFila()).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('valor digitado: um leitor só nos cinco campos (cobranca-6)', () => {
  const lancar = async (descricao, valor) => {
    await clicar('+ Cobrança à parte');
    escrever('Descrição da cobrança à parte', descricao);
    escrever('Valor da cobrança à parte', valor);
    await clicar('Lançar cobrança');
  };

  it('cobrança à parte: "480.50" são R$ 480,50, e a pergunta mostra o valor antes de ir para o cliente', async () => {
    await abrirPainel({ respostas: { lancar_cobranca_avulsa: (p) => ({ data: avulsa({ descricao: p.p_descricao, valor: p.p_valor }), error: null }) } });
    await abrirCartao();
    await lancar('Rolos de etiqueta', '480.50');
    expect((await pergunta()).textContent).toMatch(/Rolos de etiqueta[\s\S]*R\$ 480,50/);
    expect(chamadas('lancar_cobranca_avulsa')).toHaveLength(0); // ainda não foi
    await responder('Lançar');
    await waitFor(() => expect(chamadas('lancar_cobranca_avulsa')).toEqual([{ p_restaurante: 'r1', p_descricao: 'Rolos de etiqueta', p_valor: 480.5 }]));
  });

  it('dois toques não criam duas cobranças: o botão trava até o banco responder', async () => {
    let soltar;
    const demora = new Promise(ok => { soltar = ok; });
    await abrirPainel({ respostas: { lancar_cobranca_avulsa: () => demora } });
    await abrirCartao();
    await lancar('Rolos de etiqueta', '150');
    const antigo = screen.queryByRole('dialog');
    if (antigo) await responder('Lançar');
    const travado = botao(/^Lança/);
    await userEvent.click(travado);
    await userEvent.click(travado);
    expect(chamadas('lancar_cobranca_avulsa')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(travado.disabled).toBe(true);
    await act(async () => { soltar({ data: avulsa(), error: null }); });
    expect(screen.getAllByText('Rolos de etiqueta')).toHaveLength(1);
  });

  it('o banco recusou: a mensagem aparece, o formulário fica e o botão destrava', async () => {
    await abrirPainel({ respostas: { lancar_cobranca_avulsa: () => ({ data: null, error: { message: 'Valor inválido.' } }) } });
    await abrirCartao();
    await lancar('Rolos de etiqueta', '150.000,00');
    await responder('Lançar');
    expect(await screen.findByText('Não lançou: Valor inválido.')).toBeTruthy();
    expect(screen.getByLabelText('Valor da cobrança à parte').value).toBe('150.000,00');
    expect(botao('Lançar cobrança').disabled).toBe(false);
  });

  it('valor que dá para ler de dois jeitos é recusado, com a frase, e nada vai para o banco', async () => {
    await abrirPainel();
    await abrirCartao();
    await lancar('Rolos de etiqueta', '1,200');
    expect(await screen.findByText(/Não entendi "1,200"\. Escreva assim: 99,90 ou 1\.200,00\./)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chamadas('lancar_cobranca_avulsa')).toHaveLength(0);
  });

  it('registrar pagamento: vem no formato brasileiro, e "1.200" são mil e duzentos', async () => {
    await abrirPainel();
    await abrirCartao();
    await clicar('Registrar pagamento');
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('99,90');
    escrever('Valor recebido (R$)', '1.200');
    await clicar('Registrar');
    expect((await pergunta()).textContent).toMatch(/Recebido: R\$ 1\.200,00/);
    await responder('Registrar');
    await waitFor(() => expect(chamadas('registrar_pagamento')[0]).toMatchObject({ p_valor: 1200 }));
  });

  it('desconto: "30.00" são R$ 30,00, e a pergunta diz como fica o mês do cliente', async () => {
    await abrirPainel({ respostas: { definir_desconto: (p) => ({ data: { desconto_tipo: p.p_tipo, desconto_valor: p.p_valor, desconto_ate: null, desconto_motivo: null }, error: null }) } });
    await abrirCartao();
    await clicar('dar desconto');
    await clicar('Em reais (por mês)');
    escrever('Valor do desconto', '30.00');
    await clicar('Salvar desconto');
    const texto = (await pergunta()).textContent;
    expect(texto).toMatch(/Desconto de R\$ 30,00\/mês, sem data para acabar/);
    expect(texto).toMatch(/O mês fica em R\$ 69,90 \(preço cheio: R\$ 99,90\)/);
    expect(chamadas('definir_desconto')).toHaveLength(0);
    await responder('Salvar');
    await waitFor(() => expect(chamadas('definir_desconto')[0]).toMatchObject({ p_tipo: 'valor', p_valor: 30 }));
  });

  it('desconto em percentual: "15%" vale 15; acima de 90 nem pergunta', async () => {
    await abrirPainel({ respostas: { definir_desconto: (p) => ({ data: { desconto_tipo: p.p_tipo, desconto_valor: p.p_valor }, error: null }) } });
    await abrirCartao();
    await clicar('dar desconto');
    escrever('Valor do desconto', '95');
    await clicar('Salvar desconto');
    expect(await screen.findByText('O desconto em percentual vai até 90%.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    escrever('Valor do desconto', '15%');
    await clicar('Salvar desconto');
    await responder('Salvar');
    await waitFor(() => expect(chamadas('definir_desconto')[0]).toMatchObject({ p_tipo: 'percentual', p_valor: 15 }));
  });

  it('desconto em conta com contrato: a pergunta não promete um mês que não muda', async () => {
    await abrirPainel({ contas: [conta({ parcela_contrato: 149.9 })] });
    await abrirCartao();
    await clicar('dar desconto');
    escrever('Valor do desconto', '10');
    await clicar('Salvar desconto');
    expect((await pergunta()).textContent).toMatch(/paga a parcela do contrato \(R\$ 149,90\), e o desconto não muda esse valor/);
  });

  it('parcela do contrato e parcela da impressora leem o ponto do mesmo jeito', async () => {
    await abrirPainel({ respostas: { adicionar_impressora: () => ({ data: impressora(), error: null }) } });
    await abrirCartao();
    await clicar('Registrar contrato parcelado');
    escrever('Valor da parcela mensal (R$)', '149.90');
    await clicar('Salvar contrato');
    await responder('Salvar');
    await waitFor(() => expect(chamadas('definir_parcela_contrato')).toEqual([{ p_restaurante: 'r1', p_valor: 149.9 }]));

    await clicar('+ Vender impressora');
    escrever('Valor da parcela da impressora', '60.50');
    await clicar('Vender impressora');
    await responder('Vender');
    await waitFor(() => expect(chamadas('adicionar_impressora')[0]).toMatchObject({ p_valor_parcela: 60.5, p_parcelas: 12 }));
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('centavos em tudo o que se confere no extrato (cobranca-8)', () => {
  it('fila, botões, pergunta, aviso de sucesso e histórico', async () => {
    await abrirPainel({
      contas: [conta(aviso('mensal'))], encargos: [juros(2.33)],
      respostas: { pagamentos_do_restaurante: [{ id: 'p1', pago_em: '2026-11-10', plano: 'semestral', valor: 569.43, valor_extras: 0 }] },
    });
    expect(linhaDaFila().textContent).toMatch(/R\$ 102,23/); // 99,90 + juros de 2,33
    await abrirCartao();
    expect(botao('Anual (+365d) · R$ 1.081,25')).toBeTruthy();

    await clicar('Pagamentos');
    expect(await screen.findByText('R$ 569,43')).toBeTruthy();

    // o erro de digitação que passava: 99,5 no lugar de 99,9
    await clicar('Registrar pagamento');
    escrever('Valor recebido (R$)', '99,5');
    await clicar('Registrar');
    expect((await pergunta()).textContent).toMatch(/Recebido: R\$ 99,50/);
    await responder('Registrar');
    expect(await screen.findByText(/Cozinha Teste: R\$ 99,50 registrado/)).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('conta em cortesia que paga (cobranca-10)', () => {
  it('o aviso e o Pix do aparelho aparecem em "coisas para hoje"', async () => {
    await abrirPainel({
      contas: [conta({ regime: 'cortesia', cortesia_ate: emDias(3), assinatura_ate: null, ...aviso('mensal') })],
      respostas: { aparelhos_admin: [{ id: 'ap1', restaurante_id: 'r1', situacao: 'aguardando', pedido_em: emDias(-1), pagador: 'Ana' }] },
    });
    expect(screen.getByText('2 coisas para hoje')).toBeTruthy();
    expect(linhaDaFila().textContent).toMatch(/mensal por Maria.*R\$ 99,90/);
    expect(screen.getByText(/Pagou o aparelho a mais — Ana/).closest('button').textContent).toMatch(/R\$ 20,00/);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('contrato com a impressora no semestral ou no anual (cobranca-11)', () => {
  const comContrato = { contas: [conta({ parcela_contrato: 99.9, ...aviso('mensal') })], impressoras: [impressora({ forma: 'anual', parcelas: 1, valor_parcela: 560 })] };

  it('a fila e o registro trazem a parcela do contrato mais a da impressora, por 30 dias', async () => {
    await abrirPainel(comContrato);
    expect(linhaDaFila().textContent).toMatch(/parcela do contrato por Maria.*R\$ 659,90/);
    await abrirCartao();
    await clicar('Registrar pagamento');
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('659,90');
    expect(screen.getByLabelText('Libera quantos dias').value).toBe('30');
    // pagou só a parcela do mês: desmarcar a impressora tira os R$ 560
    await userEvent.click(screen.getByLabelText(/Este pagamento inclui a parcela da impressora/));
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('99,90');
    expect(screen.getByLabelText('Libera quantos dias').value).toBe('30');
  });

  it('não há mensal, semestral e anual a escolher: só a parcela do contrato', async () => {
    await abrirPainel(comContrato);
    await abrirCartao();
    expect(botao('Parcela do contrato (+30d) · R$ 659,90')).toBeTruthy();
    expect(botoes(/^(Mensal|Semestral|Anual) \(/)).toHaveLength(0);
  });

  // ⚠️ A prova que vale: o mesmo cliente, nas duas telas. O Pix que ele vê em
  // Planos e pagamento tem de ser o número que o painel manda procurar.
  const totalDoPix = async (cliente, { impressoras = [], encargos = [] }) => {
    banco.auth = {
      sessao: {
        restauranteId: cliente.id, restauranteNome: cliente.nome, produto: cliente.produto, assinaturaAte: cliente.assinatura_ate,
        parcelaContrato: cliente.parcela_contrato || null,
        desconto: cliente.desconto_tipo ? { tipo: cliente.desconto_tipo, valor: cliente.desconto_valor, ate: cliente.desconto_ate } : null,
      },
      aparelho: { extras: cliente.aparelhos_extras }, conferirAparelho: () => {}, avisarPagamento: vi.fn(),
    };
    banco.respostas = { minhas_impressoras_todas: impressoras, meu_encargo_pendente: encargos };
    const { unmount } = render(<MemoryRouter><UIProvider><Pagamento /></UIProvider></MemoryRouter>);
    // a impressora e os juros chegam depois: só então o valor está completo
    if (impressoras.length) await screen.findByText('Total do Pix');
    if (encargos.length) await screen.findByText(/Total de encargos/);
    const texto = screen.getByText(/^(Pague por Pix|Assinar o plano .+|Parcela do contrato) — R\$/).textContent;
    expect(document.body.textContent).not.toMatch(/plano Parcela/i); // "Plano Parcela do contrato"
    unmount();
    return texto;
  };
  const centavos = (texto) => Number(texto.match(/R\$ ([\d.,]+)/)[1].replace(/\D/g, ''));

  it.each([
    ['contrato + impressora no anual', { parcela_contrato: 99.9 }, { impressoras: [impressora({ forma: 'anual', parcelas: 1, valor_parcela: 560 })] }],
    ['contrato + impressora no semestral + juros', { parcela_contrato: 149.9 }, { impressoras: [impressora({ forma: 'semestral', parcelas: 2, valor_parcela: 290 })], encargos: [juros(3.15)] }],
    ['contrato com desconto combinado (não vale para a parcela)', { parcela_contrato: 149.9, desconto_tipo: 'percentual', desconto_valor: 20 }, { encargos: [juros(3.15)] }],
    ['sem contrato, impressora no semestral', {}, { impressoras: [impressora({ forma: 'semestral', parcelas: 2, valor_parcela: 290 })] }],
    ['sem contrato, com desconto, aparelho a mais e impressora', { aparelhos_extras: 2, desconto_tipo: 'percentual', desconto_valor: 15 }, { impressoras: [impressora()] }],
  ])('o painel pede o mesmo valor do Pix do cliente: %s', async (_nome, dados, contas) => {
    const pix = await totalDoPix(conta(dados), contas);
    // o cliente avisa com o plano que a tela dele mostrou (o da impressora, ou mensal)
    const plano = dados.parcela_contrato ? 'mensal' : contas.impressoras?.[0]?.forma || 'mensal';
    await abrirPainel({ contas: [conta({ ...dados, ...aviso(plano) })], ...contas });
    expect(centavos(linhaDaFila().textContent)).toBe(centavos(pix));
  });
});
