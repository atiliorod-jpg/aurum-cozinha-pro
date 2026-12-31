// @vitest-environment jsdom
// REGRAS DE COBRANÇA NAS TELAS (24/12/2026, Pacote 3): o painel da Aurum e
// Planos e pagamento, com UM banco de mentira por trás (bancoDoPainel.js). As
// contas estão em utils/__tests__/regrasDeCobranca2412.test.js.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.setConfig({ testTimeout: 30_000 });
const banco = vi.hoisted(() => {
  import.meta.env.VITE_PIX_CHAVE = 'chave-de-teste';
  return { contas: [], auth: {}, eu: 'r1' };
});
vi.mock('../../lib/supabase', async () => ({ supabase: (await import('./bancoDoPainel')).bancoDeMentira(banco) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => banco.auth }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
vi.mock('../../components/ErrosDosAparelhos', () => ({ default: () => null }));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => '' } }));

import Admin from '../Admin';
import Pagamento from '../Pagamento';
import AvisoCobranca from '../../components/AvisoCobranca';
import AparelhoAMais from '../../components/AparelhoAMais';
import { UIProvider } from '../../store/UIContext';

const hoje = (a, m, d, h = 10) => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(a, m - 1, d, h) });
const fimDe = (a, m, d) => new Date(a, m - 1, d, 23, 59, 59).toISOString();
const conta = (extra = {}) => ({
  id: 'r1', nome: 'Cozinha Teste', created_at: '2026-01-10T12:00:00Z', assinatura_ate: fimDe(2027, 1, 10),
  produto: 'etiquetas', regime: 'pagante', aparelhos_extras: 0, ...extra,
});
const impressora = (extra = {}) => ({
  id: 'i1', restaurante_id: 'r1', forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 0,
  inicio: '2026-12-01', saldo_cobrado_em: null, removida_em: null, pix_proprio: false, ...extra,
});
const avulsa = (extra = {}) => ({ id: 'a1', restaurante_id: 'r1', descricao: 'Visita', valor: 80, lancado_em: '2026-12-20T12:00:00Z', ...extra });

beforeEach(() => {
  Object.assign(banco, { contas: [], impressoras: [], encargos: [], avulsas: [], aparelhos: [], pagamentos: [], feedback: [], apagadas: [], chamadas: [], falha: {}, demora: {}, perde: {}, metade: false, eu: 'r1' });
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  vi.spyOn(window, 'open').mockImplementation(() => null);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const chamadas = (nome) => banco.chamadas.filter(([x]) => x === nome).map(([, p]) => p);
const rotulo = (b) => b.getAttribute('aria-label') || b.textContent.trim();
const botoes = (nome) => [...document.querySelectorAll('button')].filter(b => (nome instanceof RegExp ? nome.test(rotulo(b)) : rotulo(b) === nome));
const botao = (nome) => { const a = botoes(nome); if (a.length !== 1) throw new Error(`botão ${nome}: ${a.length} na tela`); return a[0]; };
const clicar = (nome) => userEvent.click(botao(nome));
const pergunta = () => screen.findByRole('dialog');
const responder = async (resposta) => userEvent.click(within(await pergunta()).getByText(resposta, { selector: 'button' }));
const respirar = () => act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
const linhasDaFila = () => {
  const titulo = [...document.querySelectorAll('p')].find(p => /coisas? para hoje$/.test(p.textContent.trim()));
  return titulo ? [...titulo.parentElement.parentElement.querySelectorAll('button')].map(b => b.textContent) : [];
};
async function abrirPainel(dados = {}, cartao = true) {
  Object.assign(banco, dados);
  banco.auth = { sessao: { eSuperAdmin: true }, verComoRestaurante: vi.fn(), entrarDemo: vi.fn() };
  render(<MemoryRouter><UIProvider><Admin /></UIProvider></MemoryRouter>);
  await waitFor(() => expect(document.body.textContent).not.toMatch(/Carregando restaurantes/));
  await respirar();
  if (cartao) await clicar('Abrir Cozinha Teste');
}
const sessaoDoCliente = () => {
  const c = banco.contas.find(x => x.id === banco.eu);
  return {
    restauranteId: c.id, restauranteNome: c.nome, nome: 'Maria', produto: c.produto, assinaturaAte: c.assinatura_ate, regime: c.regime,
    parcelaContrato: Number(c.parcela_contrato) || null,
    desconto: c.desconto_tipo ? { tipo: c.desconto_tipo, valor: c.desconto_valor, ate: c.desconto_ate || null } : null,
  };
};
async function abrirPagamento(dados = {}) {
  Object.assign(banco, dados);
  banco.auth = {
    sessao: sessaoDoCliente(), aparelho: { extras: banco.contas[0].aparelhos_extras }, conferirAparelho: () => {},
    avisarPagamento: async () => null,
  };
  render(<MemoryRouter><UIProvider><Pagamento /></UIProvider></MemoryRouter>);
  await respirar();
}
const valorDoPix = () => screen.getByText(/^Pague por Pix — R\$/).textContent.match(/R\$ [\d.,]+/)[0];
const secaoAParte = () => document.getElementById('cobrancas');

describe('o painel diz a data que o banco vai gravar', () => {
  const contrato = (extra) => conta({ parcela_contrato: 99.9, contrato_dia: 10, ...extra });
  const registrar = async () => { await clicar('Registrar pagamento'); await clicar('Registrar'); return (await pergunta()).textContent; };

  it('parcela do dia 10 paga no dia 19: a próxima vence no dia 10, e os juros que não foram lançados aparecem antes', async () => {
    hoje(2027, 1, 19);
    await abrirPainel({ contas: [contrato()] });
    expect(document.body.textContent).toMatch(/Contrato ativo — R\$ 99,90\/mês, todo dia 10/);
    const texto = await registrar();
    expect(texto).toMatch(/A próxima parcela vence em 10\/02\/2027/);
    expect(texto).toMatch(/9 dias de atraso, e os juros de R\$ \d+,\d{2} não foram lançados/);
    expect(texto).not.toMatch(/em aberto/);
    await responder('Registrar');
    await screen.findByText(/registrado, acesso até 10\/02\/2027/);
  });

  it('três meses sem pagar, e pagou uma: a pergunta diz quais parcelas continuam em aberto', async () => {
    hoje(2027, 4, 25);
    await abrirPainel({ contas: [contrato()] });
    const texto = await registrar();
    expect(texto).toMatch(/Este pagamento cobre 1 parcela\. Continuam em aberto as de 10\/02\/2027, 10\/03\/2027 e 10\/04\/2027/);
    expect(texto).toMatch(/próxima parcela vence em 10\/05\/2027/);
  });

  it('pagou no teste: "acesso até" já soma os dias que faltavam', async () => {
    hoje(2027, 1, 7);
    await abrirPainel({ contas: [conta({ assinatura_ate: null, teste_ate: fimDe(2027, 1, 10) })] });
    expect(await registrar()).toMatch(/Acesso até 09\/02\/2027 \(mais 30 dias\)/);
  });

  it('o Pix de sábado, registrado na segunda, é gravado no sábado; data no futuro é recusada', async () => {
    hoje(2027, 1, 11);
    await abrirPainel({ contas: [conta()] });
    await clicar('Registrar pagamento');
    fireEvent.change(screen.getByLabelText('Data do Pix'), { target: { value: '2027-01-12' } });
    await clicar('Registrar');
    await screen.findByText(/A data do Pix está no futuro/);
    expect(chamadas('registrar_pagamento')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Data do Pix'), { target: { value: '2027-01-09' } });
    await clicar('Registrar');
    await responder('Registrar');
    await screen.findByText(/registrado, acesso até/);
    expect(chamadas('registrar_pagamento')[0]).toMatchObject({ p_pago_em: '2027-01-09', p_dias: 30, p_valor: 99.9 });
  });

  it('desconto que acaba no meio do anual: o formulário diz em quantos meses ele vale', async () => {
    hoje(2026, 12, 21);
    await abrirPainel({ contas: [conta({ assinatura_ate: fimDe(2026, 12, 22), desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: '2026-12-31' })] });
    await clicar('Registrar pagamento');
    expect(document.body.textContent).not.toMatch(/vale em/);
    await clicar('Anual');
    expect(document.body.textContent).toMatch(/acaba em 31\/12\/2026: vale em 1 dos 12 meses/);
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('1.051,92');
  });
});

describe('aparelho a mais no meio de um plano já pago', () => {
  const aparelho = () => ({ id: 'ap1', restaurante_id: 'r1', nome: 'Android', situacao: 'aguardando', pedido_em: '2026-12-24T09:00:00Z', pagador: 'Ana' });
  const anual = { id: 'p0', restaurante_id: 'r1', plano: 'anual', dias: 365, valor: 1078.92, valor_extras: 0, pago_em: '2026-12-24' };

  it('no anual: depois de confirmar o 1º mês, oferece os outros como cobrança à parte, e o cliente vê', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta({ assinatura_ate: fimDe(2027, 12, 24) })], aparelhos: [aparelho()], pagamentos: [anual] });
    await clicar('Confirmar Pix');
    await responder('Confirmar');
    const texto = await screen.findByText(/11 meses × R\$ 20,00, com os 10% do plano dele: R\$ 198,00/);
    expect(texto).toBeTruthy();
    await responder('Lançar');
    await screen.findByText(/Cobrança à parte lançada/);
    expect(chamadas('lancar_cobranca_avulsa')).toEqual([{ p_restaurante: 'r1', p_descricao: 'Aparelho a mais: 11 meses, até 24/12/2027', p_valor: 198 }]);
    cleanup();
    await abrirPagamento();
    expect(secaoAParte().textContent).toMatch(/Aparelho a mais: 11 meses.*R\$ 198,00/);
  });

  it('"Agora não" não lança nada, e no mensal nem pergunta', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta({ assinatura_ate: fimDe(2027, 12, 24) })], aparelhos: [aparelho()] });
    await clicar('Confirmar Pix');
    await responder('Confirmar');
    await screen.findByText(/11 meses × R\$ 20,00: R\$ 220,00/);
    await responder('Agora não');
    await respirar();
    expect(chamadas('lancar_cobranca_avulsa')).toHaveLength(0);
    cleanup();
    await abrirPainel({ contas: [conta()], aparelhos: [aparelho()], chamadas: [] });
    await clicar('Confirmar Pix');
    await responder('Confirmar');
    await screen.findByText(/^Confirmado:/);
    await respirar();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chamadas('pagamentos_do_restaurante')).toHaveLength(0);
  });

  it('o cliente fica sabendo ANTES do Pix que os outros meses vêm à parte', async () => {
    hoje(2026, 12, 24);
    const texto = (assinatura) => {
      banco.contas = [conta({ assinatura_ate: assinatura })];
      banco.auth = { sessao: sessaoDoCliente(), aparelho: { limite: 3, situacao: 'aguardando' } };
      render(<MemoryRouter><UIProvider><AparelhoAMais aoSair={() => {}} /></UIProvider></MemoryRouter>);
      const t = document.body.textContent;
      cleanup();
      return t;
    };
    expect(texto(fimDe(2027, 12, 24))).toMatch(/Os outros, até 24\/12\/2027, a Aurum cobra à parte/);
    expect(texto(fimDe(2027, 1, 20))).toMatch(/Depois, vem junto da mensalidade/);
  });
});

describe('um aviso para cada cobrança', () => {
  it('visita, impressora e mensalidade pagas no mesmo dia: três linhas na fila, e cada "recebi" baixa a sua', async () => {
    hoje(2026, 12, 24);
    Object.assign(banco, { contas: [conta({ aviso_pagamento_em: new Date(2026, 11, 24, 9).toISOString(), aviso_pagamento_plano: 'mensal', aviso_pagamento_nome: 'Maria' })],
      avulsas: [avulsa()], impressoras: [impressora({ pix_proprio: true, forma: 'anual', parcelas: 1, valor_parcela: 560 })] });
    await abrirPagamento();
    expect(valorDoPix(), 'a impressora de Pix próprio não entra no plano').toBe('R$ 99,90');
    for (let i = 0; i < 2; i++) {
      await userEvent.click(botoes('Pagar esta cobrança')[0]);
      await userEvent.click(within(secaoAParte()).getByText('Já paguei', { selector: 'button' }));
      await waitFor(() => expect(secaoAParte().textContent.match(/Pagamento avisado em 24\/12\/2026/g)).toHaveLength(i + 1));
    }
    expect(botoes('Pagar esta cobrança')).toHaveLength(0);
    cleanup();

    await abrirPainel({}, false);
    const fila = linhasDaFila().join(' | ');
    expect(fila).toMatch(/Visita por Maria[^|]*R\$ 80,00/);
    expect(fila).toMatch(/impressora, parcela 1 de 1 por Maria[^|]*R\$ 560,00/);
    expect(fila).toMatch(/mensal por Maria[^|]*R\$ 99,90/);
    // tocar na linha leva à lista em que está o "recebi" dela
    await userEvent.click(botoes(/impressora, parcela 1 de 1/)[0]);
    await waitFor(() => expect(Element.prototype.scrollIntoView.mock.contexts.at(-1)?.id).toBe('impressoras-r1'));
    await clicar('recebi a parcela');
    expect((await pergunta()).textContent).toMatch(/Parcela 1 de 1: R\$ 560,00[^]*a impressora fica quitada/);
    await responder('Recebi');
    await screen.findByText(/Parcela 1 de 1 registrada/);
    await clicar('recebi');
    await responder('Recebi');
    await screen.findByText(/marcada como paga: está em Pagamentos/);
    expect(banco.pagamentos.map(p => [p.plano, p.valor, p.dias])).toEqual([['impressora', 560, 0], ['avulsa', 80, 0]]);
    expect(linhasDaFila()).toHaveLength(1); // a mensalidade continua esperando
  });

  it('o Pix avisado não caiu: sai da fila e volta a aparecer em aberto para o cliente', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta()], avulsas: [avulsa({ avisado_em: '2026-12-24T09:00:00Z', avisado_por: 'João' })] });
    expect(linhasDaFila()).toHaveLength(1);
    await clicar('não caiu');
    expect((await pergunta()).textContent).toMatch(/Cozinha Teste \(João\) avisou que pagou: Visita, R\$ 80,00/);
    await responder('Não caiu');
    await screen.findByText('Aviso dispensado.');
    expect(linhasDaFila()).toHaveLength(0);
    cleanup();
    await abrirPagamento();
    expect(botoes('Pagar esta cobrança')).toHaveLength(1);
  });

  it('o aviso falhou: a pessoa fica sabendo, e a cobrança continua em aberto', async () => {
    hoje(2026, 12, 24);
    await abrirPagamento({ contas: [conta()], avulsas: [avulsa()], falha: { avisar_cobranca_avulsa: 'TypeError: Failed to fetch' } });
    await clicar('Pagar esta cobrança');
    await userEvent.click(within(secaoAParte()).getByText('Já paguei', { selector: 'button' }));
    await screen.findByText(/O aviso não foi registrado/);
    expect(window.open).toHaveBeenCalledTimes(1); // o WhatsApp abriu antes
    expect(secaoAParte().textContent).not.toMatch(/Pagamento avisado/);
  });
});

describe('impressora: junto do plano ou com Pix próprio', () => {
  it('só avança a que veio no Pix: a combinada para março e a de Pix próprio ficam', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta()], impressoras: [impressora(), impressora({ id: 'i2', inicio: '2027-03-01' }), impressora({ id: 'i3', pix_proprio: true })] });
    await clicar('Registrar pagamento');
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('159,90');
    await clicar('Registrar');
    await responder('Registrar');
    await screen.findByText(/registrado, acesso até/);
    await respirar();
    expect(chamadas('pagar_parcela_impressora')).toEqual([{ p_restaurante: 'r1', p_ids: ['i1'] }]);
    expect(banco.impressoras.map(i => i.parcelas_pagas)).toEqual([1, 0, 0]);
    expect(document.body.textContent).toMatch(/1 de 12/);
  });

  it('vendida a quem já pagou o ano: Pix próprio marcado, sem travar a forma, e o cliente vê na hora', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta({ assinatura_ate: fimDe(2027, 12, 1) })], impressoras: [impressora({ id: 'velha', parcelas_pagas: 3 })] });
    await clicar('+ Vender impressora');
    expect(screen.getByLabelText(/^Pix próprio/).checked).toBe(true);
    await clicar(/^anual: 1 × 560,00/);
    // junto do plano, a forma volta a ser a da que ele já paga
    await userEvent.click(screen.getByLabelText(/^Pix próprio/));
    expect(botao(/^anual: 1 × 560,00/).disabled).toBe(true);
    expect(botao(/^mensal: 12 × 60,00/).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByLabelText(/^Pix próprio/));
    await clicar(/^anual: 1 × 560,00/);
    await clicar('Vender impressora');
    await responder('Vender');
    await screen.findByText(/a 1ª parcela aparece para o cliente agora, com o Pix dela/);
    expect(chamadas('adicionar_impressora')[0]).toMatchObject({ p_forma: 'anual', p_pix_proprio: true, p_inicio: '2026-12-24' });
    cleanup();
    await abrirPagamento();
    expect(secaoAParte().textContent).toMatch(/Impressora: parcela 1 de 1, vence em 24\/12\/2026.*R\$ 560,00/);
    expect(valorDoPix(), 'o plano só leva a que já vinha junto dele').toBe('R$ 159,90');
  });

  it('conta que paga por mês: a parcela continua junto do plano', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta()] });
    await clicar('+ Vender impressora');
    expect(screen.getByLabelText(/^Pix próprio/).checked).toBe(false);
    await clicar('Vender impressora');
    await responder('Vender');
    await screen.findByText(/a parcela entra no próximo Pix do cliente/);
    expect(chamadas('adicionar_impressora')[0].p_pix_proprio).toBe(false);
  });

  it('dar Pix próprio a uma já vendida: sai do plano, e volta', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta({ assinatura_ate: fimDe(2027, 12, 1) })], impressoras: [impressora()] });
    await clicar('dar Pix próprio');
    expect((await pergunta()).textContent).toMatch(/vencimento em 01\/12\/2026/);
    await responder('Dar Pix próprio');
    await screen.findByText(/a parcela 1 vence em/);
    await clicar('pôr junto do plano');
    expect((await pergunta()).textContent).toMatch(/fica no mensal até ela ser quitada.*O próximo é em 01\/12\/2027/);
    await responder('Pôr no plano');
    await screen.findByText(/voltou para o Pix do plano/);
    expect(chamadas('definir_pix_proprio').map(p => p.p_sim)).toEqual([true, false]);
  });

  it('contrato: a 2ª parcela do semestral não aparece no Pix do mês seguinte', async () => {
    hoje(2027, 1, 24);
    await abrirPagamento({ contas: [conta({ parcela_contrato: 99.9, assinatura_ate: fimDe(2027, 1, 28) })], impressoras: [impressora({ forma: 'semestral', parcelas: 2, valor_parcela: 290, parcelas_pagas: 1, inicio: '2026-12-24' })] });
    expect(valorDoPix()).toBe('R$ 99,90');
  });
});

describe('apagar a conta não some com o dinheiro', () => {
  it('avisa o que falta receber antes de pedir o nome', async () => {
    hoje(2026, 12, 24);
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null);
    await abrirPainel({ contas: [conta()], avulsas: [avulsa()], impressoras: [impressora({ parcelas_pagas: 4 })] });
    await clicar(/^Apagar “Cozinha Teste”/);
    expect(prompt.mock.calls[0][0]).toMatch(/falta receber R\$ 560,00 \(Visita: R\$ 80,00; saldo da impressora: R\$ 480,00\)/);
    expect(prompt.mock.calls[0][0]).toMatch(/Fica só o financeiro/);
    expect(chamadas('apagar_restaurante')).toHaveLength(0);
  });

  it('"Contas apagadas": o que pagou e o que ficou devendo, e só busca quando abre', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta()], apagadas: [
      { id: 'x1', nome: 'Casa Antiga', cnpj: '12345678000190', apagado_em: '2026-12-20T12:00:00Z', financeiro: {
        pagamentos: [{ pago_em: '2026-10-05', valor: 99.9, valor_extras: 0, plano: 'mensal' }, { pago_em: '2026-11-05', valor: 0, valor_extras: 20, plano: 'aparelho' }],
        cobrancas: [{ descricao: 'Visita', valor: 80 }], impressoras: [impressora({ parcelas_pagas: 10 })], encargos: [] } },
      { id: 'x2', nome: 'Antes da regra', apagado_em: '2026-09-01T12:00:00Z', financeiro: null },
    ] }, false);
    expect(chamadas('exclusoes_admin')).toHaveLength(0);
    await clicar(/^Contas apagadas/);
    const casa = await screen.findByText('Casa Antiga');
    expect(casa.closest('div').textContent).toMatch(/Pagou R\$ 119,90 em 2 pagamentos · ficou devendo R\$ 200,00/);
    expect(document.body.textContent).toMatch(/Apagada antes de o financeiro ser guardado/);
    await userEvent.click(casa);
    expect(casa.closest('div').textContent).toMatch(/05\/11\/2026 · aparelho a mais.*Em aberto · saldo da impressora.*R\$ 120,00/);
  });
});

describe('o aviso no canto da tela', () => {
  const montar = async (extra = {}, rota = '/') => {
    banco.auth = { sessao: { restauranteId: 'r1', ...extra.sessao }, ...extra.auth };
    render(<MemoryRouter initialEntries={[rota]}><AvisoCobranca /></MemoryRouter>);
    await respirar();
    return document.body.textContent;
  };

  it('cobrança em aberto: aparece, sem o valor, e leva à lista', async () => {
    hoje(2026, 12, 24);
    Object.assign(banco, { contas: [conta()], avulsas: [avulsa()], impressoras: [impressora({ pix_proprio: true })] });
    const texto = await montar();
    expect(texto).toMatch(/2 cobranças à parte/);
    expect(texto).not.toMatch(/80|60|R\$/);
    expect(screen.getByText('Ver e pagar').getAttribute('href')).toBe('/pagamento#cobrancas');
    await userEvent.click(screen.getByLabelText('Dispensar aviso'));
    expect(document.body.textContent).toBe('');
    cleanup();
    expect(await montar(), 'dispensado por hoje').toBe('');
    cleanup();
    vi.setSystemTime(new Date(2026, 11, 25, 8));
    expect(await montar(), 'amanhã volta').toMatch(/2 cobranças/);
  });

  it('avisada não conta, nem a parcela que vai junto do plano ou que ainda não chegou', async () => {
    hoje(2026, 12, 24);
    Object.assign(banco, { avulsas: [avulsa({ avisado_em: '2026-12-24T09:00:00Z' })], impressoras: [impressora(), impressora({ id: 'i2', pix_proprio: true, inicio: '2027-03-01' })] });
    expect(await montar()).toBe('');
  });

  it('não aparece em Planos e pagamento, na demonstração, no painel nem no suporte, e a falha do banco não mostra nada', async () => {
    hoje(2026, 12, 24);
    banco.avulsas = [avulsa()];
    expect(await montar({}, '/pagamento')).toBe('');
    for (const extra of [{ sessao: { demo: true } }, { sessao: { eSuperAdmin: true } }, { auth: { impersonando: true } }]) { cleanup(); expect(await montar(extra)).toBe(''); }
    expect(chamadas('minhas_cobrancas_avulsas')).toHaveLength(0);
    cleanup();
    banco.falha = { minhas_cobrancas_avulsas: 'TypeError: Failed to fetch' };
    expect(await montar()).toBe('');
  });
});

// 31/12/2026: a leitura que falhava virava zero, e o Pix saía sem a parcela da
// impressora (ou sem o encargo). O cliente pagava a menos sem saber.
describe('o Pix só aparece com o valor inteiro conferido', () => {
  const FALHOU = /Não consegui conferir o valor agora, por isso o Pix não aparece/;
  const semPix = () => expect(screen.queryByText(/^Pague por Pix/)).toBeNull();

  it('⚠️ não leu a impressora, ou o encargo: não há Pix; "Tentar de novo" traz o valor certo', async () => {
    hoje(2026, 12, 24);
    for (const nome of ['minhas_impressoras_todas', 'meu_encargo_pendente']) {
      await abrirPagamento({ contas: [conta()], impressoras: [impressora()], falha: { [nome]: 'TypeError: Failed to fetch' } });
      expect(screen.getByText(FALHOU), nome).toBeTruthy(); semPix();
      banco.falha = {};
      await clicar('Tentar de novo'); await respirar();
      expect(valorDoPix(), nome).toBe('R$ 159,90');
      cleanup();
    }
  });
  it('enquanto lê, diz que está conferindo, em vez de mostrar o valor sem a parcela', async () => {
    hoje(2026, 12, 24);
    let soltar; const espera = new Promise(ok => { soltar = ok; });
    await abrirPagamento({ contas: [conta()], impressoras: [impressora()], demora: { minhas_impressoras_todas: espera } });
    expect(screen.getByText('Conferindo o valor…')).toBeTruthy(); semPix();
    soltar(); await respirar();
    expect(valorDoPix()).toBe('R$ 159,90');
  });
  it('a internet cai na volta do banco: o Pix conferido continua na tela', async () => {
    hoje(2026, 12, 24);
    await abrirPagamento({ contas: [conta()], impressoras: [impressora()] });
    banco.falha = { minhas_impressoras_todas: 'TypeError: Failed to fetch', meu_encargo_pendente: 'TypeError: Failed to fetch' };
    document.dispatchEvent(new Event('visibilitychange')); await respirar();
    expect(valorDoPix()).toBe('R$ 159,90');
  });
});
