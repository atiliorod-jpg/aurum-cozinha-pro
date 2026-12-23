// @vitest-environment jsdom
// =====================================================================
//  AS TELAS DO COZINHA PRO (22/12/2026, auditoria de 21/12: pro-1 a pro-13)
//
//  O que a pessoa digita, o que a tela mostra e o que ela grava. As contas
//  puras estão em utils/__tests__/pro2212.test.js.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const palco = vi.hoisted(() => ({ app: {}, ui: {}, auth: {} }));
vi.mock('../../store/AppContext', () => ({ useApp: () => palco.app }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => palco.auth }));
vi.mock('../../store/UIContext', () => ({ useUI: () => palco.ui }));
vi.mock('../../store/OperadorContext', () => ({
  useQuemRegistra: (manual) => ({ nome: manual || 'Maria', falta: false }),
  useOperador: () => ({}),
  AVISO_FALTA_QUEM: 'Diga quem está registrando.',
}));
vi.mock('../../components/QuemRegistra', () => ({ default: () => null }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <div>{children}</div> }));

import Compras from '../Compras';
import AparasPerdas from '../AparasPerdas';
import Entradas from '../Entradas';
import Saidas from '../Saidas';
import Producao from '../Producao';
import Inventario from '../Inventario';
import FecharTurno from '../FecharTurno';
import Relatorio from '../Relatorio';
import Financeiro from '../Financeiro';
import Estoque from '../Estoque';
import Historico from '../Historico';
import Itens from '../etiquetas/Itens';
import PlanilhaDeItens from '../../components/PlanilhaDeItens';
import { visaoDoEstoque } from '../../utils/visaoEstoque';
import { calcLotes } from '../../utils/lotes';
import { hoje } from '../../utils/formatters';
import { addDias } from '../../utils/datas';

// máquina ocupada não é defeito: aqui se mede o comportamento, não a pressa
vi.setConfig({ testTimeout: 30_000 });

const produto = (id, nome, unidade, extra = {}) =>
  ({ id, nome, unidade, categoria: 'ITENS', ativo: true, estoqueInicial: 0, min: 0, max: 0, ...extra });
const LISTAS = { compras: [], entradas: [], saidas: [], aparas: [], desperdicio: [], ajustes: [], recebimentos: [] };

/** Põe a casa em cena: o saldo e os lotes saem das contas de verdade. */
function casa(modulo, { produtos, registros = {}, ...resto }) {
  const regs = { ...LISTAS, ...registros };
  const padroes = { produtos, categorias: ['ITENS'], locais: [{ id: 'salao', nome: 'Salão' }], destinos: [] };
  const visao = visaoDoEstoque({ id: modulo, docs: {}, padroes, registrosFatiados: { [modulo]: regs } });
  const gravar = Object.fromEntries(['addCompra', 'addEntrada', 'addSaida', 'addApara', 'addDesperdicio', 'addAjuste',
    'setPrecos', 'setPref', 'setProdutos', 'setCategorias', 'setListaManual', 'logAudit'].map(f => [f, vi.fn()]));
  palco.app = {
    ...padroes, ...regs, ...gravar, modulo, rid: 'casa-a', estoque: visao.estoque,
    lotes: calcLotes([...regs.entradas, ...regs.recebimentos], regs.saidas, regs.desperdicio, produtos, regs.ajustes),
    entradasDoEstoque: visao.entradasDoSaldo, estoques: [{ id: modulo, nome: 'Cozinha', tipo: modulo }], visoesPorEstoque: { [modulo]: visao },
    destinosDeSaida: padroes.locais, fichas: [], producoes: [], listaManual: [], etiquetasImpressas: [],
    prefs: {}, precos: {}, permissoes: {}, saidasParaConsumo: regs.saidas, ...resto,
  };
  // como no app: vem a lista nova, ou uma função da lista de agora
  gravar.setProdutos.mockImplementation(v => (typeof v === 'function' ? v(palco.app.produtos) : v));
  return palco.app;
}
/** O saldo e os lotes depois de gravar o que a tela mandou. */
const depoisDe = (modulo, compra) => {
  const compras = [{ ...compra, id: 'nova', ts: Date.now() }];
  const visao = visaoDoEstoque({ id: modulo, docs: {}, padroes: { produtos: palco.app.produtos }, registrosFatiados: { [modulo]: { ...LISTAS, compras } } });
  return { saldo: visao.estoque, lotes: calcLotes(visao.entradasDoSaldo || [], [], [], palco.app.produtos, []) };
};

let u;
const abrir = (tela) => render(<MemoryRouter>{tela}</MemoryRouter>);
const campo = (rotulo) => screen.getByLabelText(rotulo);
const escrever = async (rotulo, texto) => { await u.clear(campo(rotulo)); await u.type(campo(rotulo), String(texto)); };
const tocar = (nome) => u.click(screen.getByRole('button', { name: nome }));
// o preço vai como função da lista de agora, igual ao app
const gravou = (funcao) => {
  const v = palco.app[funcao].mock.calls[0]?.[0];
  return typeof v === 'function' ? v(palco.app.precos) : v;
};
const opcoes = (rotulo) => within(campo(rotulo)).getAllByRole('option').map(o => o.textContent);

beforeEach(() => {
  localStorage.clear();
  u = userEvent.setup();
  palco.auth = { sessao: { usuarioId: 'u1', nome: 'Maria', cargo: 'diretoria', restauranteNome: 'Casa A', produto: 'completo' } };
  palco.ui = { toast: vi.fn(), confirm: vi.fn(async () => true), abrirEtiquetas: vi.fn() };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const ITEM = 'Ex: Filé Mignon, Frango Filé, Picanha...';

// ─────────────────────────────────────────────────────────────────────
describe('pro-1: a compra do Estoque Seco sai na unidade do item', () => {
  const milho = produto('milho', 'Milho em lata', 'unid');
  const sal = produto('sal', 'Sal', 'kg');

  it('2 caixas de 24 latas: 48 no saldo e no lote, R$ 2 a lata, e o digitado fica guardado', async () => {
    casa('seco', { produtos: [milho, sal] });
    abrir(<Compras />);
    await escrever(ITEM, 'Milho em lata');
    expect(screen.getByText('Este item é contado em unidades.')).toBeTruthy();
    expect(opcoes('Unidade')).toEqual(['unid', 'caixa']);
    await escrever('Quantidade', 2);
    await u.selectOptions(campo('Unidade'), 'caixa');
    // sem saber quantas vêm dentro, não registra
    expect(screen.getByRole('button', { name: 'Registrar Compra' }).disabled).toBe(true);
    await escrever('Quantas unidades vêm na caixa?', 24);
    await escrever('Valor pago (opcional)', 96);
    fireEvent.change(campo('Validade impressa na embalagem (opcional)'), { target: { value: '2027-10-01' } });
    expect(screen.getByText(/2 caixas de 24 \(48 unid\)/)).toBeTruthy();
    await tocar('Registrar Compra');

    const compra = gravou('addCompra');
    expect(compra).toMatchObject({
      produtoId: 'milho', quantidade: 48, unidade: 'unid', embalagem: { quantidade: 2, porCaixa: 24 }, obs: '2 caixas de 24',
    });
    expect(compra).not.toHaveProperty('valorTotal'); // o valor é só de quem vê custo
    expect(gravou('setPrecos').milho).toMatchObject({ custo: 2, unidade: 'unid' });
    const { saldo, lotes } = depoisDe('seco', compra);
    expect(saldo.milho).toBe(48);
    expect(lotes.milho.map(l => [l.validade, l.restante])).toEqual([['2027-10-01', 48]]);
  });

  it('o item em kg pergunta quantos kg vêm na caixa; em unidade, grava direto e sem embalagem', async () => {
    casa('seco', { produtos: [milho, sal] });
    abrir(<Compras />);
    await escrever(ITEM, 'Sal');
    expect(screen.getByText('Este item é contado em kg.')).toBeTruthy();
    await escrever('Quantidade', 3);
    await u.selectOptions(campo('Unidade'), 'caixa');
    await escrever('Quanto vem na caixa (kg)?', 5);
    await tocar('Registrar Compra');
    expect(gravou('addCompra')).toMatchObject({ produtoId: 'sal', quantidade: 15, unidade: 'kg', obs: '3 caixas de 5 kg' });

    cleanup();
    casa('seco', { produtos: [milho, sal] });
    abrir(<Compras />);
    await escrever(ITEM, 'Milho em lata');
    await escrever('Quantidade', 12);
    await tocar('Registrar Compra');
    expect(gravou('addCompra')).toMatchObject({ quantidade: 12, unidade: 'unid' });
    expect(gravou('addCompra')).not.toHaveProperty('embalagem');
  });

  it('compra com atraso: guarda o preço que outro aparelho mudou, e não passa por cima de uma mais nova', async () => {
    const outro = produto('oleo', 'Óleo de soja', 'unid');
    casa('seco', { produtos: [milho, outro], precos: { oleo: { custo: 7, em: '2026-01-01' } } });
    // enquanto a pergunta "Registro antigo" está aberta, o óleo muda noutro aparelho
    palco.ui.confirm = vi.fn(async () => { palco.app.precos = { oleo: { custo: 9, em: hoje() } }; return true; });
    palco.app.setPrecos.mockImplementation((v) => { palco.app.precos = typeof v === 'function' ? v(palco.app.precos) : v; });
    const comprar = async (item) => {
      await escrever(ITEM, item);
      await escrever('Quantidade', 2);
      await escrever('Valor pago (opcional)', 10);
      fireEvent.change(campo('Data'), { target: { value: addDias(hoje(), -9) } });
      await tocar('Registrar Compra');
      await waitFor(() => expect(palco.app.addCompra).toHaveBeenCalled());
    };
    const tela = abrir(<Compras />);
    await comprar('Milho em lata');
    expect(palco.ui.confirm).toHaveBeenCalled();
    expect(palco.app.precos).toMatchObject({ milho: { custo: 5 }, oleo: { custo: 9 } });
    tela.unmount();
    palco.app.addCompra.mockClear();
    abrir(<Compras />);
    await comprar('Óleo de soja');
    expect(palco.app.precos.oleo).toEqual({ custo: 9, em: hoje() });
  });

  it('trocar de item limpa quantas vêm na caixa: as 24 do milho não valem para o óleo', async () => {
    casa('seco', { produtos: [milho, produto('oleo', 'Óleo de soja', 'unid')] });
    abrir(<Compras />);
    await escrever(ITEM, 'Milho em lata');
    await escrever('Quantidade', 2);
    await u.selectOptions(campo('Unidade'), 'caixa');
    await escrever('Quantas unidades vêm na caixa?', 24);
    expect(screen.getByRole('button', { name: 'Registrar Compra' }).disabled).toBe(false);
    await escrever(ITEM, 'Óleo de soja');
    expect(campo('Quantas unidades vêm na caixa?').value).toBe('');
    expect(screen.getByRole('button', { name: 'Registrar Compra' }).disabled).toBe(true);
  });

  it('o Histórico mostra as caixas embaixo da quantidade', async () => {
    casa('seco', { produtos: [milho, sal] });
    abrir(<Compras />);
    await escrever(ITEM, 'Milho em lata');
    await escrever('Quantidade', 2);
    await u.selectOptions(campo('Unidade'), 'caixa');
    await escrever('Quantas unidades vêm na caixa?', 24);
    await tocar('Registrar Compra');
    const compra = { ...gravou('addCompra'), id: 'nova', ts: Date.now() };
    cleanup();
    casa('seco', { produtos: [milho, sal], registros: { compras: [compra] } });
    abrir(<Historico />);
    expect(screen.getByText('48 unid de Milho em lata')).toBeTruthy();
    expect(screen.getByText('2 caixas de 24')).toBeTruthy();
  });

  it('item contado em gramas: o custo de menos de um centavo aparece, na compra e no Financeiro', async () => {
    const acafrao = produto('acafrao', 'Açafrão', 'g');
    casa('seco', { produtos: [acafrao] });
    abrir(<Compras />);
    await escrever(ITEM, 'Açafrão');
    await escrever('Quantidade', 500);
    await escrever('Valor pago (opcional)', 2);
    expect(screen.getByText(/^Fica R\$\s0,004 por g\./)).toBeTruthy();
    await tocar('Registrar Compra');
    const precos = gravou('setPrecos');
    expect(precos.acafrao).toMatchObject({ custo: 0.004, unidade: 'g' });
    const compra = { ...gravou('addCompra'), id: 'nova', ts: Date.now() };
    cleanup();
    casa('seco', { produtos: [acafrao], precos, registros: { compras: [compra] } });
    abrir(<Financeiro />);
    expect(screen.getByText(/^500 g × R\$\s0,004$/)).toBeTruthy();
    expect(screen.queryByText(/sem custo/)).toBeNull();
  });

  it('a última compra foi em kg, o item é em unidades: a tela não herda o kg', async () => {
    const antiga = { id: 'c0', ts: 1, data: '2026-01-01', item: 'Milho em lata', produtoId: 'milho', fornecedor: 'Atacado', quantidade: 5, unidade: 'kg' };
    casa('seco', { produtos: [milho, sal], registros: { compras: [antiga] } });
    abrir(<Compras />);
    await escrever(ITEM, 'Milho em lata');
    expect(campo('Unidade').value).toBe('unid');
    await escrever('Quantidade', 10);
    await tocar('Registrar Compra');
    expect(gravou('addCompra')).toMatchObject({ quantidade: 10, unidade: 'unid', fornecedor: 'Atacado' });
  });

  it('a compra antiga em caixa fica fora do saldo, e a tela diz qual é e o que fazer', () => {
    const antiga = { id: 'c0', ts: 1, data: '2026-12-18', item: 'Milho em lata', produtoId: 'milho', quantidade: 2, unidade: 'cx' };
    const app = casa('seco', { produtos: [milho, sal], registros: { compras: [antiga] } });
    expect(app.estoque.milho).toBe(0);
    abrir(<Compras />);
    const aviso = screen.getByRole('note').textContent;
    expect(aviso).toMatch(/1 compra ficou fora do estoque/);
    expect(aviso).toMatch(/18\/12\/2026 · 2 caixas de Milho em lata, contado em unidades/);
    expect(aviso).toMatch(/Contagem física/);

    cleanup();
    casa('seco', { produtos: [milho, sal], registros: { compras: [antiga], ajustes: [{ id: 'a', ts: 2, data: '2026-12-18', produtoId: 'milho', quantidade: 48 }] } });
    abrir(<Compras />);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('item que não é do catálogo, e a Cozinha de Produção: como sempre, kg, unid ou caixa, do jeito digitado', async () => {
    casa('producao', { produtos: [produto('file', 'Filé', 'unid')] });
    abrir(<Compras />);
    await escrever(ITEM, 'Filé');
    expect(opcoes('Unidade')).toEqual(['kg', 'unid', 'caixa']);
    await escrever('Quantidade', 2);
    await u.selectOptions(campo('Unidade'), 'caixa');
    await tocar('Registrar Compra');
    const compra = gravou('addCompra');
    expect(compra).toMatchObject({ produtoId: 'file', quantidade: 2, unidade: 'cx' });
    expect(compra).not.toHaveProperty('embalagem');
    expect(compra).not.toHaveProperty('obs');

    cleanup();
    casa('seco', { produtos: [milho] });
    abrir(<Compras />);
    await escrever(ITEM, 'Papel toalha');
    expect(opcoes('Unidade')).toEqual(['kg', 'unid', 'caixa']);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-3 e pro-12: a perda na unidade do item, com um turno que existe na lista', () => {
  const registrarPerda = async ({ item, quantidade, unidade }) => {
    abrir(<AparasPerdas />);
    if (screen.queryByRole('button', { name: /^Perda/ })) await tocar(/^Perda/);
    await u.selectOptions(campo('Qual item foi perdido'), item);
    if (unidade) await u.selectOptions(campo('Unidade'), unidade);
    await escrever('Quantidade', quantidade);
    await tocar('Registrar Perda');
    return gravou('addDesperdicio');
  };
  const acafrao = produto('acafrao', 'Açafrão', 'g', { estoqueInicial: 200 });

  it('50 g de um item contado em gramas gravam 50 g', async () => {
    casa('producao', { produtos: [acafrao] });
    expect(await registrarPerda({ item: 'Açafrão', quantidade: 50 })).toMatchObject({ produtoId: 'acafrao', quantidade: 50, unidade: 'g', origem: 'estoque' });
  });

  it('500 g de um item em kg continuam virando 0,5 kg; item em peça só aceita peça', async () => {
    casa('producao', { produtos: [produto('sal', 'Sal', 'kg', { estoqueInicial: 3 })] });
    expect(await registrarPerda({ item: 'Sal', quantidade: 500, unidade: 'g' })).toMatchObject({ quantidade: 0.5, unidade: 'kg' });
    cleanup();
    casa('seco', { produtos: [produto('ovo', 'Ovo', 'unid', { estoqueInicial: 30 })] });
    expect(await registrarPerda({ item: 'Ovo', quantidade: 4 })).toMatchObject({ quantidade: 4, unidade: 'unid' });
    expect(opcoes('Unidade').length).toBeGreaterThan(0);
  });

  it('quem fechou o Jantar vê "Noite" na perda, e é "Noite" que fica gravado', async () => {
    casa('producao', { produtos: [acafrao], prefs: { turno: 'Jantar' } });
    abrir(<AparasPerdas />);
    expect(campo('Turno').value).toBe('Noite');
    cleanup();
    expect(await registrarPerda({ item: 'Açafrão', quantidade: 1 })).toMatchObject({ turno: 'Noite' });
    expect(palco.app.setPref).toHaveBeenCalledWith('turno', 'Noite');
  });

  it('na apara, "Almoço" vira "Manhã"; no fechamento, "Manhã" vira "Almoço" e "Noite" vira "Jantar"', async () => {
    casa('producao', { produtos: [acafrao], prefs: { turno: 'Almoço' } });
    abrir(<AparasPerdas />);
    await escrever('Descrição da apara', 'Ponta de filé');
    await escrever('Quantidade', 1);
    await tocar('Registrar Apara');
    expect(gravou('addApara')).toMatchObject({ turno: 'Manhã' });

    for (const [guardado, esperado] of [['Manhã', 'Almoço'], ['Noite', 'Jantar'], ['Jantar', 'Jantar']]) {
      cleanup();
      casa('finalizacao', {
        produtos: [produto('molho', 'Molho', 'L')], prefs: { turno: guardado },
        registros: { recebimentos: [{ id: 'r', ts: Date.now() - 1000, data: hoje(), itens: [{ produtoId: 'molho', quantidade: 6 }] }] },
      });
      abrir(<FecharTurno />);
      await escrever('Sobra de Molho', 2);
      await tocar('Fechar turno');
      expect(gravou('addAjuste'), guardado).toMatchObject({ turno: esperado, itens: [{ produtoId: 'molho', quantidade: 2, consumo: 4 }] });
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-2: contar e fechar um dia que já passou', () => {
  const ontem = () => addDias(hoje(), -1);
  const fimDeOntem = () => new Date(`${ontem()}T18:00:00`).getTime();

  it('a contagem de ontem compara com o saldo de ontem, sem a entrega de hoje', async () => {
    const queijo = produto('queijo', 'Queijo', 'kg');
    casa('producao', {
      produtos: [queijo],
      registros: { entradas: [
        { id: 'e1', ts: fimDeOntem(), data: ontem(), itens: [{ produtoId: 'queijo', quantidade: 10 }] },
        { id: 'e2', ts: Date.now() - 1000, data: hoje(), itens: [{ produtoId: 'queijo', quantidade: 20 }] },
      ] },
    });
    abrir(<Inventario />);
    expect(screen.getByText('Sistema: 30 kg')).toBeTruthy();
    fireEvent.change(campo('Data'), { target: { value: ontem() } });
    expect(screen.getByText(/^Sistema em .*: 10 kg$/)).toBeTruthy();
    await escrever('Quantidade contada de Queijo', 9);
    expect(screen.getByText('-1 kg de diferença')).toBeTruthy();
    await tocar('Salvar Contagem (1)');
    const contagem = gravou('addAjuste');
    expect(contagem).toMatchObject({ data: ontem(), produtoId: 'queijo', quantidade: 9 });
    // e o saldo de agora fica com a contagem de ontem mais a entrega de hoje
    const agora = visaoDoEstoque({ id: 'producao', docs: {}, padroes: { produtos: [queijo] },
      registrosFatiados: { producao: { ...LISTAS, entradas: palco.app.entradas, ajustes: [{ ...contagem, id: 'nova', ts: Date.now() }] } } });
    expect(agora.estoque.queijo).toBe(29);
  });

  it('fechar o turno de ontem não conta o que a bancada recebeu hoje', async () => {
    casa('finalizacao', {
      produtos: [produto('molho', 'Molho', 'L')],
      registros: { recebimentos: [
        { id: 'r1', ts: fimDeOntem(), data: ontem(), itens: [{ produtoId: 'molho', quantidade: 6 }] },
        { id: 'r2', ts: Date.now() - 1000, data: hoje(), itens: [{ produtoId: 'molho', quantidade: 8 }] },
      ] },
    });
    abrir(<FecharTurno />);
    expect(screen.getByText('disponível 14 L')).toBeTruthy();
    fireEvent.change(campo('Data'), { target: { value: ontem() } });
    expect(screen.getByText('disponível 6 L')).toBeTruthy();
    await escrever('Sobra de Molho', 2);
    await tocar('Fechar turno');
    expect(gravou('addAjuste')).toMatchObject({ data: ontem(), itens: [{ produtoId: 'molho', quantidade: 2, recebido: 6, consumo: 4 }] });
  });
});

describe('pro-2: a tela que passa a noite aberta', () => {
  const file = produto('file', 'Filé', 'unid', { estoqueInicial: 50 });
  const recebido = { id: 'r', ts: new Date(2026, 11, 21, 10).getTime(), data: '2026-12-21', itens: [{ produtoId: 'file', quantidade: 5 }] };
  const TELAS = [
    ['Entrada', 'producao', <Entradas />, 'addEntrada', async () => { await escrever('Quantidade de Filé', 3); await tocar('Registrar Entrada'); }],
    ['Saída', 'producao', <Saidas />, 'addSaida', async () => { await escrever('Quantidade de Filé', 3); await tocar('Registrar Saída'); }],
    ['Produção', 'producao', <Producao />, 'addEntrada', async () => { await escrever('Quantidade', 3); await tocar('Registrar Produção'); }],
    ['Compra', 'producao', <Compras />, 'addCompra', async () => { await escrever(ITEM, 'Filé'); await escrever('Quantidade', 3); await tocar('Registrar Compra'); }],
    ['Apara', 'producao', <AparasPerdas />, 'addApara', async () => { await escrever('Descrição da apara', 'Ponta'); await escrever('Quantidade', 1); await tocar('Registrar Apara'); }],
    ['Perda', 'seco', <AparasPerdas />, 'addDesperdicio', async () => { await u.selectOptions(campo('Qual item foi perdido'), 'Filé'); await escrever('Quantidade', 1); await tocar('Registrar Perda'); }],
    ['Contagem', 'producao', <Inventario />, 'addAjuste', async () => { await escrever('Quantidade contada de Filé', 40); await tocar('Salvar Contagem (1)'); }],
    ['Fechamento', 'finalizacao', <FecharTurno />, 'addAjuste', async () => { await escrever('Sobra de Filé', 1); await tocar('Fechar turno'); }],
  ];
  // a receita só na Produção: a Entrada esconde o item que é feito em casa
  const receita = { id: 'p1', nome: 'Filé porcionado', produtoFinalId: 'file', rendimentoBase: 10, ingredientes: [] };
  const cena = (modulo, nome) => casa(modulo, {
    produtos: [file], registros: { recebimentos: modulo === 'finalizacao' ? [recebido] : [] },
    producoes: nome === 'Produção' ? [receita] : [],
  });
  const relogio = (...quando) => vi.setSystemTime(new Date(...quando));
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));

  it.each(TELAS)('%s: aberta às 23h50, de manhã grava a data de hoje', async (nome, modulo, tela, funcao, preencher) => {
    relogio(2026, 11, 21, 23, 50);
    cena(modulo, nome);
    abrir(tela);
    expect(campo('Data').value).toBe('2026-12-21');
    relogio(2026, 11, 22, 8);
    await preencher();
    expect(gravou(funcao)).toMatchObject({ data: '2026-12-22' });
    // a Contagem salva e vai para a lista de contagens: lá não há campo de data
    if (nome !== 'Contagem') expect(campo('Data').value).toBe('2026-12-22');
  });

  it('o jantar contado às 23h55 e fechado à 0h10 é do dia que acabou; o próximo já sai com o dia novo', async () => {
    relogio(2026, 11, 21, 23, 55);
    cena('finalizacao');
    abrir(<FecharTurno />);
    await escrever('Sobra de Filé', 1);
    relogio(2026, 11, 22, 0, 10);
    // quem quiser o dia novo escolhe, e pode voltar
    fireEvent.change(campo('Data'), { target: { value: '2026-12-22' } });
    expect(campo('Data').value).toBe('2026-12-22');
    fireEvent.change(campo('Data'), { target: { value: '2026-12-21' } });
    await tocar('Fechar turno');
    expect(gravou('addAjuste')).toMatchObject({ data: '2026-12-21', itens: [{ produtoId: 'file', quantidade: 1, recebido: 5 }] });
    expect(campo('Data').value).toBe('2026-12-22');
  });

  it('a data escolhida à mão fica, e o campo apagado não se preenche sozinho', async () => {
    relogio(2026, 11, 21, 23, 50);
    cena('producao');
    abrir(<Saidas />);
    fireEvent.change(campo('Data'), { target: { value: '' } });
    expect(campo('Data').value).toBe('');
    fireEvent.change(campo('Data'), { target: { value: '2026-12-20' } });
    relogio(2026, 11, 22, 8);
    await escrever('Quantidade de Filé', 3);
    await tocar('Registrar Saída');
    expect(gravou('addSaida')).toMatchObject({ data: '2026-12-20' });
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-6 e pro-13: o Financeiro', () => {
  const cartao = (titulo) => screen.getByText(titulo).parentElement.textContent.replace(/\s/g, ' ');
  const tomate = produto('tomate', 'Tomate', 'kg');

  it('40 kg perdidos no recebimento, a R$ 5 o quilo, aparecem como R$ 200', () => {
    casa('producao', {
      produtos: [tomate], precos: { tomate: { custo: 5, unidade: 'kg' } },
      registros: {
        compras: [{ id: 'c1', ts: 1, data: hoje(), item: 'Tomate', produtoId: 'tomate', quantidade: 100, unidade: 'kg' }],
        desperdicio: [{ id: 'p1', ts: 2, data: hoje(), origem: 'recebimento', compraId: 'c1', produtoId: '', item: 'Tomate amassado', quantidade: 40, unidade: 'kg' }],
      },
    });
    abrir(<Financeiro />);
    expect(cartao('Perdas · 30d')).toContain('R$ 200,00');
    expect(cartao('Perdas · 30d')).not.toMatch(/sem custo/);
  });

  it.each([7, 30, 90])('o período de %s dias tem esse número de dias, contando hoje', async (n) => {
    const perda = (dias, quantidade) => ({ id: `p${dias}`, ts: 1, data: addDias(hoje(), -dias), origem: 'estoque', produtoId: 'tomate', quantidade, unidade: 'kg' });
    casa('producao', { produtos: [tomate], precos: { tomate: { custo: 1, unidade: 'kg' } }, registros: { desperdicio: [perda(0, 1), perda(n - 1, 10), perda(n, 100)] } });
    abrir(<Financeiro />);
    await tocar(`${n} dias`);
    expect(cartao(`Perdas · ${n}d`)).toContain('R$ 11,00');
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-9 e pro-11: o Relatório', () => {
  it('no Seco a compra conta como entrada, no cartão e na tabela, e a chegada diz as caixas', () => {
    const compra = (id, extra) => ({ id, ts: 1, data: hoje(), item: 'Milho', produtoId: 'milho', quantidade: 48, unidade: 'unid', ...extra });
    casa('seco', {
      produtos: [produto('milho', 'Milho', 'unid')],
      registros: { compras: [compra('c1', { embalagem: { quantidade: 2, porCaixa: 24 } }), compra('c2', { quantidade: 3, unidade: 'cx' })] },
    });
    abrir(<Relatorio />);
    // 2 compras recebidas; uma só entrou no saldo
    expect(screen.getByText('Compras recebidas').previousSibling.textContent).toBe('2');
    expect(screen.getByText('Entradas no estoque').previousSibling.textContent).toBe('1');
    const linha = within(screen.getByRole('table')).getByText('Milho').closest('tr');
    expect([...linha.cells].map(c => c.textContent)).toEqual(['Milho', '+48', '—', '48']);
    expect(screen.getByText('2 caixas de 24 (48 unid) — Milho')).toBeTruthy();
    expect(screen.getByText('3 caixas — Milho')).toBeTruthy();
  });

  it('40 porções e 30 kg: dois gráficos, cada um com o pico na sua unidade', () => {
    const saida = (dias, itens) => ({ id: `s${dias}`, ts: 1, data: addDias(hoje(), -dias), destino: 'salao', itens });
    casa('producao', {
      produtos: [produto('picanha', 'Picanha', 'unid'), produto('batata', 'Batata', 'kg')],
      registros: { saidas: [
        saida(2, [{ produtoId: 'picanha', quantidade: 40 }, { produtoId: 'batata', quantidade: 2 }]),
        saida(1, [{ produtoId: 'picanha', quantidade: 5 }, { produtoId: 'batata', quantidade: 30 }]),
      ] },
    });
    abrir(<Relatorio />);
    const cartao = screen.getByRole('heading', { name: 'Saídas por dia' }).parentElement;
    expect(within(cartao).getAllByText(/^pico:/).map(e => e.textContent)).toEqual(['pico: 40 unid', 'pico: 30 kg']);
    expect(within(cartao).getAllByText(/^Em /).map(e => e.textContent)).toEqual(['Em unid', 'Em kg']);
  });

  it('uma unidade só: um gráfico, sem título de unidade; sem saída, "Sem dados"', () => {
    const itens = [{ produtoId: 'batata', quantidade: 3 }];
    casa('producao', { produtos: [produto('batata', 'Batata', 'kg')], registros: { saidas: [1, 2].map(d => ({ id: `s${d}`, ts: 1, data: addDias(hoje(), -d), destino: 'salao', itens })) } });
    abrir(<Relatorio />);
    const cartao = () => screen.getByRole('heading', { name: 'Saídas por dia' }).parentElement;
    expect(within(cartao()).getByText('pico: 3 kg')).toBeTruthy();
    expect(within(cartao()).queryByText(/^Em /)).toBeNull();
    cleanup();
    casa('producao', { produtos: [] });
    abrir(<Relatorio />);
    expect(within(cartao()).getByText('Sem dados no período.')).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-7: estoque inicial, mínimo e máximo ficam na trilha', () => {
  const ACAO = 'editou estoque inicial, mínimo ou máximo';
  const picanha = produto('p1', 'Picanha', 'unid', { estoqueInicial: 50, min: 10, max: 60, prazos: { congelado: 90 } });
  const naTrilha = () => palco.app.logAudit.mock.calls.filter(([acao]) => acao === ACAO).map(c => c[1]);
  const listaGravada = () => palco.app.setProdutos.mock.results[0].value;

  it('na ficha do item: livre para mudar, e a trilha diz de quanto para quanto', async () => {
    casa('producao', { produtos: [picanha] });
    abrir(<Itens />);
    await u.click(screen.getByText('Picanha'));
    await u.click(screen.getByText('Quantidade, mínimo e máximo'));
    await escrever('Estoque inicial', 45);
    await escrever('Mínimo', 8);
    await tocar('Salvar');
    expect(listaGravada()[0]).toMatchObject({ id: 'p1', estoqueInicial: 45, min: 8, max: 60 });
    expect(naTrilha()).toEqual(['Picanha: estoque inicial 50 → 45; mínimo 10 → 8']);
  });

  it('mudar só o nome não escreve nada na trilha', async () => {
    casa('producao', { produtos: [picanha] });
    abrir(<Itens />);
    await u.click(screen.getByText('Picanha'));
    await escrever('Nome', 'Picanha fatiada');
    await tocar('Salvar');
    expect(listaGravada()[0]).toMatchObject({ nome: 'Picanha fatiada', estoqueInicial: 50 });
    expect(naTrilha()).toEqual([]);
  });

  const queijo = produto('p2', 'Queijo', 'kg', { estoqueInicial: 3, min: 1, max: 5 });
  const importar = async (...linhas) => {
    const XLSX = await import('xlsx');
    const folha = XLSX.utils.aoa_to_sheet([['Nome *', 'Grupo *', 'Unidade *', 'Estoque inicial', 'Mínimo', 'Máximo'], ...linhas]);
    const livro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(livro, folha, 'Itens');
    const arquivo = new File([XLSX.write(livro, { type: 'array', bookType: 'xlsx' })], 'itens.xlsx');
    abrir(<PlanilhaDeItens soEtiq={false} aoFechar={() => {}} />);
    await u.upload(campo('Arquivo da planilha'), arquivo);
    await waitFor(() => expect(palco.app.setProdutos).toHaveBeenCalled());
  };

  it('na planilha importada, item por item', async () => {
    casa('producao', { produtos: [picanha, queijo] });
    await importar(['Picanha', 'ITENS', 'unid', 40, 10, 60], ['Queijo', 'ITENS', 'kg', 3, 1, 5], ['Alho', 'ITENS', 'kg', 9, 1, 2]);
    expect(listaGravada().map(p => [p.nome, p.estoqueInicial])).toEqual([['Picanha', 40], ['Queijo', 3], ['Alho', 9]]);
    // o item novo não tinha número antes: só a linha "1 novos, 2 atualizados"
    expect(naTrilha()).toEqual(['Picanha: estoque inicial 50 → 40']);
  });

  it('o que outro aparelho mudou com a pergunta da planilha aberta não vai no nome de quem importou', async () => {
    casa('producao', { produtos: [picanha, queijo] });
    palco.ui.confirm = vi.fn(async () => { palco.app.produtos = [picanha, { ...queijo, max: 8 }]; return true; });
    await importar(['Picanha', 'ITENS', 'unid', 40, 10, 60]);
    expect(naTrilha()).toEqual(['Picanha: estoque inicial 50 → 40']);
  });

  it('na sugestão aceita pela tela de Estoque', async () => {
    const saidas = Array.from({ length: 28 }, (_, d) => ({ id: `s${d}`, ts: 1, data: addDias(hoje(), -d), destino: 'salao', itens: [{ produtoId: 'p1', quantidade: 10 }] }));
    casa('producao', { produtos: [{ ...picanha, min: 1, max: 2 }], registros: { saidas } });
    abrir(<Estoque />);
    await tocar('Aplicar todos');
    const [{ min, max }] = listaGravada();
    expect(min).toBeGreaterThan(1);
    expect(naTrilha()).toEqual([`Picanha: mínimo 1 → ${min}; máximo 2 → ${max}`]);
  });
});
