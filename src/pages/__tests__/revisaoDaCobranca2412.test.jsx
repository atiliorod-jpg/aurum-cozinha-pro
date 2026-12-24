// @vitest-environment jsdom
// O QUE A REVISÃO DAS REGRAS DE COBRANÇA ACHOU (24/12/2026), testado nas telas:
// painel da Aurum e Planos e pagamento, com o banco de mentira de bancoDoPainel.js.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, act } from '@testing-library/react';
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

const avisada = (extra = {}) => impressora({ pix_proprio: true, avisado_em: '2026-12-24T12:00:00Z', avisado_por: 'Ana', inicio: '2026-12-24', ...extra });
const doContrato = (extra = {}) => conta({ parcela_contrato: 99.9, contrato_dia: 10, ...extra });
const valor = () => screen.getByLabelText('Valor recebido (R$)').value;
const semPergunta = async () => { await respirar(); expect(screen.queryByRole('dialog')).toBeNull(); };
const perguntaDoRegistro = async () => { await clicar('Registrar'); return (await pergunta()).textContent; };

describe('uma parcela da impressora, uma baixa', () => {
  beforeEach(() => hoje(2026, 12, 24));
  it('recebida em outro aparelho: não registra a seguinte, e a tela acerta', async () => {
    await abrirPainel({ contas: [conta()], impressoras: [avisada()] });
    Object.assign(banco.impressoras[0], { parcelas_pagas: 1, avisado_em: null, avisado_por: null });
    await clicar('recebi a parcela');
    await responder('Recebi');
    await screen.findByText(/já foi registrada/);
    expect(banco.pagamentos).toHaveLength(0);
    expect(document.getElementById('impressoras-r1').textContent).toMatch(/pagas 1 de 12/);
  });
  it('a resposta se perdeu: relê, e o segundo toque já é da parcela 2', async () => {
    await abrirPainel({ contas: [conta()], impressoras: [avisada()], perde: { receber_parcela_impressora: 'TypeError: Failed to fetch' } });
    await clicar('recebi a parcela');
    await responder('Recebi');
    await screen.findByText(/o banco não respondeu/);
    expect(banco.pagamentos).toHaveLength(1);
    await clicar('recebi a parcela');
    expect((await pergunta()).textContent).toMatch(/Parcela 2 de 12/);
  });
  it('o cliente com a tela velha: "Já paguei" não marca a parcela seguinte', async () => {
    await abrirPagamento({ contas: [conta()], impressoras: [avisada({ avisado_em: null })] });
    await userEvent.click(within(secaoAParte()).getByText('Pagar esta cobrança'));
    Object.assign(banco.impressoras[0], { parcelas_pagas: 1 });
    await userEvent.click(within(secaoAParte()).getByText('Já paguei'));
    await screen.findByText(/não está mais em aberto/);
    await respirar();
    expect(banco.impressoras[0].avisado_em).toBeNull();
    expect(secaoAParte()).toBeNull(); // a 2ª só vence em janeiro
  });
  it('voltou do banco: a tela relê, e a falha na releitura não some com a parcela', async () => {
    await abrirPagamento({ contas: [conta()], impressoras: [impressora()] });
    expect(valorDoPix()).toBe('R$ 159,90');
    banco.falha.minhas_impressoras_todas = 'TypeError: Failed to fetch';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await respirar();
    expect(valorDoPix()).toBe('R$ 159,90');
    banco.falha = {}; banco.impressoras[0].saldo_cobrado_em = '2026-12-24T12:00:00Z';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await respirar();
    expect(valorDoPix()).toBe('R$ 99,90');
  });
});

describe('Pix avisado se resolve antes de mexer na cobrança', () => {
  beforeEach(() => hoje(2026, 12, 24));
  it.each(['cobrar o saldo', 'remover', 'pôr junto do plano'])('%s: não segue com a parcela avisada', async (acao) => {
    await abrirPainel({ contas: [conta()], impressoras: [avisada()] });
    await clicar(acao);
    await screen.findByText(/Ana avisou o Pix da parcela 1/);
    await semPergunta();
    expect(linhasDaFila().join()).toMatch(/impressora, parcela 1 de 12/);
  });
  it('corrigir parcelas também, e a cobrança à parte avisada não se dispensa', async () => {
    await abrirPainel({ contas: [conta()], impressoras: [avisada()], avulsas: [avulsa({ avisado_em: '2026-12-24T12:00:00Z', avisado_por: 'João' })] });
    await clicar('corrigir parcelas');
    await userEvent.click(within(document.getElementById('impressoras-r1')).getByText('Salvar'));
    await screen.findByText(/Ana avisou o Pix da parcela 1/);
    await clicar('dispensar');
    await screen.findByText(/João avisou o Pix desta cobrança/);
    await semPergunta();
    expect(chamadas('corrigir_parcelas_impressora')).toHaveLength(0);
  });
  it('com o plano avisado, tirar a parcela dele mudaria o valor esperado', async () => {
    await abrirPainel({ contas: [conta({ aviso_pagamento_em: '2026-12-24T12:00:00Z', aviso_pagamento_plano: 'mensal' })], impressoras: [impressora({ criada_em: '2026-12-01T12:00:00Z' })] });
    await clicar('dar Pix próprio');
    await screen.findByText(/Ele avisou o pagamento do plano, de R\$ 159,90/);
    await semPergunta();
  });
});

describe('o formulário de pagamento e a impressora', () => {
  it.each([['dar Pix próprio', 'Dar Pix próprio'], ['cobrar o saldo', 'Cobrar o saldo'], ['remover', 'Remover']])('aberto, e a parcela sai do plano (%s): o valor e a pergunta acompanham', async (acao, confirmar) => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta()], impressoras: [impressora()] });
    await clicar('Registrar pagamento');
    expect(valor()).toBe('159,90');
    await clicar(acao);
    await responder(confirmar);
    await waitFor(() => expect(valor()).toBe('99,90'));
    expect(await perguntaDoRegistro()).not.toMatch(/Inclui a parcela/);
  });
  it.each([
    ['vendida depois do aviso', { inicio: '2027-02-27', criada_em: new Date(2027, 1, 27, 18).toISOString() }],
    ['que só começa depois do aviso', { inicio: '2027-03-01', criada_em: '2026-12-20T12:00:00Z' }],
  ])('a segunda impressora %s não entra no Pix já avisado', async (_, extra) => {
    hoje(2027, 3, 2);
    await abrirPainel({ contas: [conta({ assinatura_ate: fimDe(2027, 3, 1), aviso_pagamento_em: new Date(2027, 1, 27, 9).toISOString(), aviso_pagamento_plano: 'mensal' })],
      impressoras: [impressora({ parcelas_pagas: 2, criada_em: '2026-12-01T12:00:00Z' }), impressora({ id: 'i2', ...extra })] });
    expect(linhasDaFila().join()).toMatch(/159,90/);
    await clicar('Registrar pagamento');
    expect(valor()).toBe('159,90');
    expect(screen.getByLabelText('Data do Pix').value).toBe('2027-02-27'); // o dia do aviso
    expect(await perguntaDoRegistro()).toMatch(/Data do Pix: 27\/02\/2027[\s\S]*Inclui a parcela da impressora/);
    await responder('Registrar');
    await screen.findByText(/registrado, acesso até/);
    await waitFor(() => expect(banco.impressoras.map(i => i.parcelas_pagas)).toEqual([3, 0]));
  });
  it('contrato: a parcela adiantada se marca à mão, e a caixa diz o mesmo que o valor soma', async () => {
    hoje(2027, 6, 5);
    const semestral = { forma: 'semestral', parcelas: 2, valor_parcela: 290, parcelas_pagas: 1 };
    await abrirPainel({ contas: [doContrato({ contrato_dia: 5, assinatura_ate: fimDe(2027, 6, 5) })], impressoras: [impressora({ ...semestral, inicio: '2026-12-24' })] });
    await clicar('Registrar pagamento');
    const caixa = screen.getByLabelText(/Este pagamento inclui a parcela da impressora/);
    expect([caixa.checked, valor()]).toEqual([false, '99,90']);
    await userEvent.click(caixa);
    expect([caixa.checked, valor()]).toEqual([true, '389,90']);
    cleanup();
    vi.setSystemTime(new Date(2027, 5, 20, 10));
    await abrirPainel({ impressoras: [impressora({ ...semestral, inicio: '2026-12-24' }), impressora({ ...semestral, id: 'i2', inicio: '2027-03-24' })] });
    await clicar('Registrar pagamento');
    expect(screen.getByLabelText(/Este pagamento inclui a parcela da impressora/).closest('label').textContent).toMatch(/R\$ 290,00 \(2 de 2\)/);
    expect(valor()).toBe('389,90');
  });
});

describe('as perguntas do painel dizem a verdade', () => {
  it('Pix que caiu no dia, registrado depois: não é atraso', async () => {
    hoje(2027, 1, 13);
    await abrirPainel({ contas: [doContrato({ aviso_pagamento_em: new Date(2027, 0, 10, 9).toISOString(), aviso_pagamento_plano: 'mensal' })] });
    await clicar('Registrar pagamento');
    expect(await perguntaDoRegistro()).not.toMatch(/atraso/);
  });
  it('a data nova já passou: diz que a parcela seguinte continua em aberto, e quando o acesso acaba', async () => {
    hoje(2027, 2, 14);
    await abrirPainel({ contas: [doContrato()] });
    await clicar('Registrar pagamento');
    expect(await perguntaDoRegistro()).toMatch(/A parcela de 10\/02\/2027 já venceu e continua em aberto: sem ela, o acesso acaba em 20\/02\/2027/);
    await responder('Registrar');
    await screen.findByText(/registrado\. A parcela de 10\/02\/2027 continua em aberto/);
  });
  it('contrato registrado no teste: vence no dia em que o teste acaba', async () => {
    hoje(2027, 1, 7);
    await abrirPainel({ contas: [conta({ assinatura_ate: null, teste_ate: fimDe(2027, 1, 20) })] });
    await clicar('Registrar contrato parcelado');
    await clicar('Salvar contrato');
    expect((await pergunta()).textContent).toMatch(/todo dia 20, quando o teste acaba/);
  });
  it('"deixa de ficar preso" só quando nenhuma outra impressora prende', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta()], impressoras: [impressora(), impressora({ id: 'i2' })] });
    await userEvent.click(botoes('dar Pix próprio')[0]);
    expect((await pergunta()).textContent).not.toMatch(/deixa de ficar preso/);
  });
  it('cortesia com contrato: a impressora já vem com Pix próprio', async () => {
    hoje(2026, 12, 24);
    await abrirPainel({ contas: [conta({ assinatura_ate: null, regime: 'cortesia', parcela_contrato: 99.9 })] });
    await clicar('+ Vender impressora');
    expect(screen.getByLabelText(/^Pix próprio/).checked).toBe(true);
  });
  it('apagar: sem as cobranças carregadas não segue; com contrato vencido, mostra a dívida', async () => {
    hoje(2027, 4, 25);
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null);
    await abrirPainel({ contas: [doContrato()], falha: { cobrancas_avulsas_admin: 'TypeError: Failed to fetch' } });
    await clicar(/^Apagar “Cozinha Teste”/);
    await screen.findByText(/Não carreguei as cobranças à parte/);
    expect(prompt).not.toHaveBeenCalled();
    cleanup();
    await abrirPainel({ falha: {} });
    await clicar(/^Apagar “Cozinha Teste”/);
    expect(prompt.mock.calls[0][0]).toMatch(/falta receber R\$ 399,60 \(4 parcelas do contrato, desde 10\/01\/2027/);
  });
});

describe('aparelho confirmado com a rede ruim', () => {
  const pronto = () => ({ contas: [conta({ assinatura_ate: fimDe(2027, 12, 24) })], aparelhos: [{ id: 'ap1', restaurante_id: 'r1', nome: 'Android', situacao: 'aguardando', pedido_em: '2026-12-24T09:00:00Z', pagador: 'Ana' }] });
  beforeEach(() => hoje(2026, 12, 24));
  it('a resposta se perdeu, mas entrou: a oferta dos meses que faltam aparece', async () => {
    await abrirPainel({ ...pronto(), perde: { confirmar_aparelho_extra: 'TypeError: Failed to fetch' } });
    await clicar('Confirmar Pix');
    await responder('Confirmar');
    await screen.findByText(/11 meses ×/);
    expect(banco.contas[0].aparelhos_extras).toBe(1);
  });
  it('a oferta não gravou: a conta feita fica no formulário', async () => {
    await abrirPainel({ ...pronto(), falha: { lancar_cobranca_avulsa: 'TypeError: Failed to fetch' } });
    await clicar('Confirmar Pix');
    await responder('Confirmar');
    await screen.findByText(/11 meses ×/);
    await responder('Lançar');
    await screen.findByText(/Veja se a cobrança apareceu na lista/);
    expect(screen.getByLabelText('Valor da cobrança à parte').value).toBe('220,00');
  });
});

describe('Planos e pagamento diz a condição certa da impressora', () => {
  beforeEach(() => hoje(2026, 12, 24));
  it.each([
    ['contrato', doContrato(), /junto da parcela do contrato/],
    ['cortesia', conta({ regime: 'cortesia', assinatura_ate: null }), /tem Pix próprio, e o plano não muda\./],
    ['ano pago', conta({ assinatura_ate: fimDe(2027, 12, 1) }), /Pix próprio, e o plano não muda: ele está pago até 01\/12\/2027/],
    ['mensal', conta(), /no mesmo Pix do plano\. Enquanto/],
  ])('%s', async (nome, c, frase) => {
    await abrirPagamento({ contas: [c] });
    const secao = document.getElementById('impressora').textContent;
    expect(secao).toMatch(frase);
    if (nome !== 'mensal') expect(secao).not.toMatch(/mesmo Pix do plano/);
  });
  it('"Ver e pagar" (#cobrancas) rola até a cobrança quando ela chega', async () => {
    Object.assign(banco, { contas: [conta()], avulsas: [avulsa()] });
    banco.auth = { sessao: sessaoDoCliente(), aparelho: { extras: 0 }, conferirAparelho: () => {}, avisarPagamento: async () => null };
    render(<MemoryRouter initialEntries={['/pagamento#cobrancas']}><UIProvider><Pagamento /></UIProvider></MemoryRouter>);
    await respirar();
    expect(Element.prototype.scrollIntoView.mock.contexts.map(x => x.id)).toEqual(['cobrancas']);
  });
});
