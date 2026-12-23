// =====================================================================
//  AS CONTAS DO COZINHA PRO (22/12/2026, auditoria de 21/12: pro-1 a pro-13)
//
//  Aqui, as contas puras: a unidade da compra do Seco, a ordem dos lançamentos
//  no saldo, o fator de correção, o custo da perda e as séries do relatório.
//  As telas estão em pages/__tests__/pro2212.test.jsx; a trilha e o saldo com o
//  app inteiro montado, em store/__tests__/pro2212.test.jsx.
// =====================================================================
import { describe, it, expect } from 'vitest';
import * as visao from '../visaoEstoque';
import * as lancamento from '../lancamento';
import * as estoqueMod from '../estoque';
import { calcEstoquePuro } from '../estoque';
import { calcLotes } from '../lotes';
import { turnoAberto, consumoDoTurno } from '../turno';
import { registroDaBaixa } from '../baixaEtiqueta';
import { fatorCorrecaoProduto, fatorCorrecaoItem, listaDeCompras, saidasPorDia } from '../analise';
import * as financeiro from '../financeiro';
import * as auditoria from '../auditoria';
import { chegadasPorDia } from '../relatorios';
import { isoLocal } from '../formatters';
import { gerarDemoSeed } from '../../data/demo';
import { calcEstoqueAntigo, calcLotesAntigo } from './saldoAntigo2212';

const { comprasQueEntram, visaoDoEstoque } = visao;
const { custoDosRegistros, custoUnitario, precoDaCompra, valorDoEstoque } = financeiro;

const produto = (id, unidade, extra = {}) => ({ id, nome: id, unidade, ativo: true, estoqueInicial: 0, min: 0, max: 0, ...extra });
const saldo = (h) => calcEstoquePuro({ produtos: [], entradas: [], saidas: [], ajustes: [], desperdicio: [], ...h });
const lotes = (h) => calcLotes(h.entradas, h.saidas || [], h.desperdicio || [], h.produtos, h.ajustes || []);

// ─────────────────────────────────────────────────────────────────────
describe('pro-1: no Seco, a compra soma na unidade do item', () => {
  const produtos = [
    produto('milho', 'unid'),
    produto('arroz', 'unid', { pesoUnidade: 5000 }), // o saco de 5 kg
    produto('sal', 'kg'),
    produto('acafrao', 'g'),
    produto('oleo', 'L'),
  ];
  const compra = (produtoId, quantidade, unidade, extra = {}) =>
    ({ id: `c_${produtoId}_${quantidade}${unidade}`, ts: 1000, data: '1970-01-01', produtoId, item: produtoId, quantidade, unidade, ...extra });
  const entrou = (...compras) => saldo({ produtos, entradas: comprasQueEntram('seco', compras, produtos) });

  it('2 caixas não viram 2 latas: sem saber quantas vêm dentro, a compra fica fora do saldo', () => {
    expect(entrou(compra('milho', 2, 'cx')).milho).toBe(0);
  });

  it('60 kg de arroz em sacos de 5 kg são 12 sacos, não 60', () => {
    expect(entrou(compra('arroz', 60, 'kg')).arroz).toBe(12);
  });

  it('grama vira quilo e quilo vira grama; litro e mililitro também', () => {
    const s = entrou(compra('sal', 500, 'g'), compra('acafrao', 0.25, 'kg'), compra('oleo', 900, 'mL'));
    expect(s).toMatchObject({ sal: 0.5, acafrao: 250, oleo: 0.9 });
  });

  it('kg de um item contado em peça, sem o peso da peça, fica de fora', () => {
    expect(entrou(compra('milho', 60, 'kg')).milho).toBe(0);
  });

  it('o que já estava certo não muda: a mesma unidade (de qualquer jeito escrita), a compra antiga sem unidade e o item que saiu do catálogo', () => {
    expect(entrou(compra('milho', 24, 'unid')).milho).toBe(24);
    expect(entrou(compra('milho', 24, 'Unidade')).milho).toBe(24);
    expect(entrou(compra('milho', 24, undefined)).milho).toBe(24);
    expect(comprasQueEntram('seco', [compra('sumiu', 3, 'cx')], produtos)[0].itens[0].quantidade).toBe(3);
  });

  it('nos outros estoques a compra continua sem mexer no saldo', () => {
    expect(comprasQueEntram('producao', [compra('sal', 5, 'kg')], produtos)).toEqual([]);
    expect(comprasQueEntram('finalizacao', [compra('sal', 5, 'kg')], produtos)).toEqual([]);
  });

  it('o lote com validade recebe a quantidade convertida', () => {
    const entradas = comprasQueEntram('seco', [compra('arroz', 60, 'kg', { validade: '2027-05-01' }), compra('milho', 2, 'cx', { validade: '2027-05-01' })], produtos);
    const l = lotes({ produtos, entradas });
    expect(l.arroz.map(x => [x.validade, x.restante])).toEqual([['2027-05-01', 12]]);
    expect(l.milho).toBeUndefined();
  });

  it('a compra que ficou fora aparece na lista da tela, até o item ser contado', () => {
    const { comprasForaDoSaldo } = visao;
    const caixas = compra('milho', 2, 'cx', { ts: 5000 });
    const compras = [compra('milho', 24, 'unid'), caixas, compra('arroz', 60, 'kg')];
    expect(comprasForaDoSaldo('seco', compras, produtos, [])).toEqual([{ compra: caixas, produto: produtos[0] }]);
    expect(comprasForaDoSaldo('seco', compras, produtos, [{ id: 'a', ts: 6000, produtoId: 'milho', quantidade: 48 }])).toEqual([]);
    // contado ANTES da compra: ela continua por resolver
    expect(comprasForaDoSaldo('seco', compras, produtos, [{ id: 'a', ts: 4000, produtoId: 'milho', quantidade: 48 }])).toHaveLength(1);
    expect(comprasForaDoSaldo('producao', compras, produtos, [])).toEqual([]);
  });

  it('"2 caixas" de 24 gravam 48 unidades, com o digitado guardado; "3 caixas de 5 kg", 15 kg', () => {
    const { compraNaUnidadeDoItem, quantidadeDaCompra, embalagemDaCompra } = lancamento;
    const latas = compraNaUnidadeDoItem({ quantidade: '2', unidade: 'cx', porCaixa: '24' }, produtos[0]);
    expect(latas).toEqual({ quantidade: 48, unidade: 'unid', embalagem: { quantidade: 2, porCaixa: 24 } });
    expect(embalagemDaCompra(latas)).toBe('2 caixas de 24');
    expect(quantidadeDaCompra(latas)).toBe('2 caixas de 24 (48 unid)');
    const sal = compraNaUnidadeDoItem({ quantidade: '3', unidade: 'cx', porCaixa: '5' }, produtos[2]);
    expect(sal).toEqual({ quantidade: 15, unidade: 'kg', embalagem: { quantidade: 3, porCaixa: 5 } });
    expect(quantidadeDaCompra(sal)).toBe('3 caixas de 5 kg (15 kg)');
    // caixinha de 125 g: 0,125 kg, sem arredondar o que a pessoa digitou
    expect(quantidadeDaCompra(compraNaUnidadeDoItem({ quantidade: '4', unidade: 'cx', porCaixa: '0.125' }, produtos[2]))).toBe('4 caixas de 0,125 kg (0,5 kg)');
    // na unidade do item não há o que guardar; faltando o tamanho da caixa, não há compra
    expect(compraNaUnidadeDoItem({ quantidade: '7', unidade: 'unid' }, produtos[0])).toEqual({ quantidade: 7, unidade: 'unid' });
    expect(compraNaUnidadeDoItem({ quantidade: '2', unidade: 'cx', porCaixa: '' }, produtos[0])).toBeNull();
    // a compra antiga, em caixa e sem tamanho, continua legível
    expect(quantidadeDaCompra({ quantidade: 1, unidade: 'cx' })).toBe('1 caixa');
    expect(quantidadeDaCompra({ quantidade: 7.5, unidade: 'kg' })).toBe('7,5 kg');
  });

  it('unidade escrita à mão ("pacote"): a compra sai nela; a antiga em "unid" não se compara e fica no aviso', () => {
    const { compraNaUnidadeDoItem, quantidadeDaCompra } = lancamento;
    const fosforo = produto('fosforo', 'pacote');
    const nova = { ...compra('fosforo', 20, 'pacote'), ...compraNaUnidadeDoItem({ quantidade: '2', unidade: 'cx', porCaixa: '10' }, fosforo) };
    expect(quantidadeDaCompra(nova)).toBe('2 caixas de 10 pacote (20 pacote)');
    const antiga = compra('fosforo', 5, 'unid');
    expect(saldo({ produtos: [fosforo], entradas: comprasQueEntram('seco', [nova, antiga], [fosforo]) }).fosforo).toBe(20);
    expect(visao.comprasForaDoSaldo('seco', [nova, antiga], [fosforo], []).map(f => f.compra)).toEqual([antiga]);
  });

  it('o custo sai por unidade do item, e o valor do estoque deixa de sair "sem custo"', () => {
    const preco = precoDaCompra({ produtoId: 'milho', quantidade: 48, unidade: 'unid', valorTotal: '240', data: '2026-12-22' });
    expect(preco).toMatchObject({ custo: 5, unidade: 'unid' });
    expect(valorDoEstoque(produtos, { milho: 48 }, { milho: preco })).toMatchObject({ total: 240, semCusto: [] });
    // o grama de R$ 0,004 não pode arredondar para zero
    const grama = precoDaCompra({ produtoId: 'acafrao', quantidade: 500, unidade: 'g', valorTotal: '2', data: '2026-12-22' });
    expect(custoUnitario(produtos[3], grama)).toBe(0.004);
    // e o preço antigo por quilo serve para o item contado em gramas
    expect(custoUnitario(produtos[3], { custo: 40, unidade: 'kg' })).toBe(0.04);
  });

  it('na tela, o custo de centavos para baixo tem quatro casas; o resto, duas', () => {
    const naTela = (v) => financeiro.custoEmReais(v).replace(/\s/g, ' ');
    expect([0.0042, 0.05, 0.1, 2, 1234.5, undefined].map(naTela)).toEqual(['R$ 0,0042', 'R$ 0,05', 'R$ 0,10', 'R$ 2,00', 'R$ 1.234,50', 'R$ 0,00']);
  });
});

// ─────────────────────────────────────────────────────────────────────
//  A ORDEM DOS LANÇAMENTOS
// ─────────────────────────────────────────────────────────────────────

// sorteio com semente fixa: a mesma rodada, sempre
const sorteio = (semente) => () => {
  semente = (semente + 0x6D2B79F5) | 0;
  let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const DIA = 86400000;
const PRODUTOS = [
  produto('picanha', 'unid', { estoqueInicial: 12 }), produto('file', 'kg', { estoqueInicial: 3.5 }),
  produto('queijo', 'kg'), produto('molho', 'L', { estoqueInicial: '2' }),
];

/**
 * Dez dias de uma cozinha, sorteados: entradas com e sem validade, saídas,
 * perdas e as duas formas de contagem, com lançamentos no mesmo instante, nas
 * bordas do dia, sem `ts` (a hora vem do código) e sem data.
 * `atrasados`: um terço dos lançamentos leva a data de um dia anterior.
 */
function cozinhaSorteada(semente, { atrasados = false } = {}) {
  const r = sorteio(semente);
  const ate = (n) => Math.floor(r() * n);
  const um = (lista) => lista[ate(lista.length)];
  const h = { produtos: PRODUTOS, entradas: [], saidas: [], desperdicio: [], ajustes: [] };
  const inicio = new Date(2026, 11, 10).getTime();
  const quantidade = () => um([ate(20), Math.round(r() * 8000) / 1000, String(ate(9)), '2.5']);
  const validade = () => `2026-12-${String(18 + ate(6)).padStart(2, '0')}`;
  const item = () => {
    const q = quantidade();
    const base = { produtoId: um(PRODUTOS).id, quantidade: q };
    const sorte = r();
    if (sorte < 0.5) return { ...base, validade: validade() };
    if (sorte < 0.7) return { ...base, porValidade: [{ validade: validade(), quantidade: Number(q) / 2 }, { validade: validade(), quantidade: Number(q) / 4 }] };
    return base;
  };
  const itens = () => Array.from({ length: 1 + ate(3) }, item);
  let anterior = inicio;
  const total = 30 + ate(60);
  for (let n = 0; n < total; n++) {
    const sorte = r();
    const ts = sorte < 0.12 ? anterior
      : inicio + ate(10) * DIA + (sorte < 0.2 ? um([0, DIA - 1]) : ate(DIA));
    anterior = ts;
    const dia = isoLocal(new Date(ts - (atrasados && r() < 0.35 ? (1 + ate(3)) * DIA : 0)));
    const registro = {
      ...(r() < 0.08 ? { id: `${ts.toString(36)}_${n}` } : { id: `r${n}`, ts }),
      ...(r() < 0.05 ? {} : { data: dia }),
    };
    const tipo = r();
    if (tipo < 0.35) h.entradas.push({ ...registro, itens: itens() });
    else if (tipo < 0.65) h.saidas.push({ ...registro, itens: itens() });
    else if (tipo < 0.8) h.desperdicio.push({ ...registro, ...(r() < 0.75 ? { origem: 'estoque', ...item() } : { origem: 'recebimento', compraId: 'c1', quantidade: 3 }) });
    else if (r() < 0.5) h.ajustes.push({ ...registro, produtoId: um(PRODUTOS).id, quantidade: quantidade() });
    else h.ajustes.push({ ...registro, itens: PRODUTOS.filter(() => r() < 0.6).map(p => ({ produtoId: p.id, quantidade: quantidade() })) });
  }
  return h;
}

const horaDe = (x) => x.ts || parseInt(x.id, 36);
const fimDe = (dia) => new Date(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8) + 1).getTime() - 1;

/** O mesmo histórico, como se cada atrasado tivesse sido salvo no fim do dia dele. */
function salvosNoDia(h) {
  const listas = ['entradas', 'saidas', 'desperdicio', 'ajustes'];
  const horas = [...new Set(listas.flatMap(l => h[l].map(horaDe)))].sort((a, b) => a - b);
  const arrumar = (x) => {
    const hora = horaDe(x);
    if (!x.data || hora <= fimDe(x.data)) return x;
    // cabe entre o último instante do dia e o primeiro do dia seguinte
    return { ...x, ts: fimDe(x.data) + (horas.indexOf(hora) + 1) / (horas.length + 1) };
  };
  return { ...h, ...Object.fromEntries(listas.map(l => [l, h[l].map(arrumar)])) };
}

const antigo = (h) => ({ saldo: calcEstoqueAntigo(h), lotes: calcLotesAntigo(h.entradas, h.saidas, h.desperdicio, h.produtos, h.ajustes) });
const novo = (h) => ({ saldo: calcEstoquePuro(h), lotes: calcLotes(h.entradas, h.saidas, h.desperdicio, h.produtos, h.ajustes) });

describe('pro-2: o saldo segue a data escolhida', () => {
  it('500 cozinhas em que tudo foi lançado no próprio dia: saldo e lotes idênticos aos da conta antiga', () => {
    let comLote = 0, comContagem = 0;
    for (let semente = 1; semente <= 500; semente++) {
      const h = cozinhaSorteada(semente);
      const agora = novo(h);
      expect(agora, `semente ${semente}`).toEqual(antigo(h));
      if (Object.values(agora.lotes).some(l => l.length)) comLote++;
      if (h.ajustes.length > 3) comContagem++;
    }
    // o sorteio não pode virar 500 cozinhas vazias
    expect(comLote).toBeGreaterThan(450);
    expect(comContagem).toBeGreaterThan(450);
  });

  it('500 cozinhas com lançamento atrasado: o mesmo que se cada um tivesse sido salvo no fim do dia dele', () => {
    let mudou = 0;
    for (let semente = 1001; semente <= 1500; semente++) {
      const h = cozinhaSorteada(semente, { atrasados: true });
      const agora = novo(h);
      expect(agora, `semente ${semente}`).toEqual(antigo(salvosNoDia(h)));
      if (JSON.stringify(agora) !== JSON.stringify(antigo(h))) mudou++;
    }
    expect(mudou).toBeGreaterThan(250); // e o atraso fazia diferença
  });

  const hora = (dia, h, m = 0) => new Date(2026, 11, dia, h, m).getTime();
  const file = [produto('file', 'kg')];
  const mov = (id, ts, dia, quantidade, extra = {}) =>
    ({ id, ts, data: `2026-12-${dia}`, itens: [{ produtoId: 'file', quantidade, validade: '2026-12-30', ...extra }] });
  const contagem = (ts, dia, quantidade) => ({ id: `ct${ts}`, ts, data: `2026-12-${dia}`, produtoId: 'file', quantidade });
  const doLote = (h) => lotes(h).file?.reduce((s, l) => s + l.restante, 0) || 0;
  // domingo 20, segunda 21

  it('contagem de domingo digitada na segunda à tarde não apaga a entrega de segunda cedo', () => {
    const h = {
      produtos: file,
      entradas: [mov('sab', hora(19, 9), '19', 10), mov('seg', hora(21, 8, 5), '21', 20)],
      ajustes: [contagem(hora(21, 15), '20', 10)],
    };
    expect(saldo(h).file).toBe(30);
    expect(doLote(h)).toBe(30);
  });

  it('entrega de sábado lançada depois da contagem de segunda não soma por cima dela', () => {
    const h = {
      produtos: file,
      entradas: [mov('sex', hora(18, 9), '18', 30), mov('sab', hora(21, 11), '19', 20)],
      ajustes: [contagem(hora(21, 10), '21', 30)],
    };
    expect(saldo(h).file).toBe(30);
    expect(doLote(h)).toBe(30);
  });

  it('a contagem de domingo vale como o fim do domingo: depois de tudo o que foi lançado nele', () => {
    const saidas = [{ id: 's', ts: hora(20, 22), data: '2026-12-20', itens: [{ produtoId: 'file', quantidade: 4 }] }];
    const h = { produtos: file, entradas: [mov('dom', hora(20, 9), '20', 10)], saidas, ajustes: [contagem(hora(21, 8), '20', 6)] };
    expect(saldo(h).file).toBe(6);
    expect(doLote(h)).toBe(6);
  });

  it('dois atrasados do mesmo dia ficam na ordem em que foram digitados', () => {
    const antes = { produtos: file, entradas: [mov('dom', hora(21, 8), '20', 10)], ajustes: [contagem(hora(21, 9), '20', 6)] };
    expect(saldo(antes).file).toBe(6);  // a contagem já tinha visto a entrada
    const depois = { ...antes, ajustes: [contagem(hora(21, 7), '20', 6)] };
    expect(saldo(depois).file).toBe(16);
  });

  it('sem data vale o dia da hora em que foi salvo; data à frente (relógio errado) também não atrasa ninguém', () => {
    const semData = { produtos: file, entradas: [{ ...mov('e', hora(21, 11), '21', 5), data: undefined }], ajustes: [contagem(hora(21, 10), '21', 2)] };
    expect(saldo(semData).file).toBe(7);
    const aFrente = { produtos: file, entradas: [mov('e', hora(21, 9), '24', 5)], ajustes: [contagem(hora(21, 10), '21', 2)] };
    expect(saldo(aFrente).file).toBe(2);
  });

  describe('fechamento de turno', () => {
    const bancada = [produto('molho', 'L')];
    const chegou = (id, ts, dia, quantidade) => ({ id, ts, data: `2026-12-${dia}`, itens: [{ produtoId: 'molho', quantidade }] });
    const fecha = (ts, dia, quantidade) => ({ id: `f${ts}`, ts, data: `2026-12-${dia}`, turno: 'Jantar', itens: [{ produtoId: 'molho', quantidade }] });
    const recebimentos = [chegou('dom', hora(20, 10), '20', 6), chegou('seg', hora(21, 8), '21', 8)];

    it('o de domingo digitado na segunda não engole o que chegou na segunda', () => {
      const aberto = turnoAberto({ produtos: bancada, recebimentos, fechamentos: [fecha(hora(21, 9), '20', 2)] });
      expect(aberto.linhas).toMatchObject([{ abertura: 2, recebido: 8, disponivel: 10 }]);
      expect(saldo({ produtos: bancada, entradas: recebimentos, ajustes: [fecha(hora(21, 9), '20', 2)] }).molho).toBe(10);
    });

    it('fechando o domingo na segunda, a conta para no fim do domingo', () => {
      const doDomingo = turnoAberto({ produtos: bancada, recebimentos, fechamentos: [], ate: '2026-12-20' });
      expect(doDomingo.linhas).toMatchObject([{ recebido: 6, disponivel: 6 }]);
      expect(consumoDoTurno(doDomingo.linhas, { molho: 2 })[0].consumo).toBe(4);
    });
  });

  it('o saldo no fim de um dia é a conta só com o que valia até ali', () => {
    const { saldoNoFimDoDia } = estoqueMod;
    const h = {
      produtos: file, saidas: [], desperdicio: [],
      entradas: [mov('sab', hora(19, 9), '19', 10), mov('dom', hora(21, 7), '20', 5), mov('seg', hora(21, 8), '21', 20)],
      ajustes: [contagem(hora(21, 9), '21', 40)],
    };
    expect(saldoNoFimDoDia(h, '2026-12-19').file).toBe(10);
    expect(saldoNoFimDoDia(h, '2026-12-20').file).toBe(15); // inclui o de domingo digitado na segunda
    expect(saldoNoFimDoDia(h, '2026-12-21').file).toBe(40);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-4: o fator de correção só compara o que se compara', () => {
  const tomate = produto('tomate', 'kg', { min: 10, max: 15 });
  const compra = (quantidade, unidade, id = 'c1') => ({ id, ts: 1, data: '2026-12-01', produtoId: 'tomate', item: 'tomate', quantidade, unidade });
  const apara = (quantidade, unidade = 'kg', compraId = 'c1') => ({ id: `a${quantidade}`, compraId, produtoId: 'tomate', quantidade, unidade });
  const pedido = (compras, aparas) => listaDeCompras([tomate], { tomate: 9 }, compras, aparas, [])[0];

  it('2 caixas e 3 kg de apara não dão fator: a lista pede os 6 que faltam, não 30', () => {
    const compras = [compra(2, 'cx')], aparas = [apara(3)];
    expect(fatorCorrecaoProduto(tomate, compras, aparas, [])).toBeNull();
    expect(fatorCorrecaoItem('tomate', compras, aparas, [])).toBeNull();
    expect(pedido(compras, aparas)).toMatchObject({ sugerido: 6, brutoKg: 6 });
  });

  it('a mesma compra em quilos dá 7,5%, e a lista pede 6,5', () => {
    const compras = [compra(40, 'kg')], aparas = [apara(3)];
    expect(fatorCorrecaoProduto(tomate, compras, aparas, [])).toBeCloseTo(0.075, 6);
    expect(fatorCorrecaoItem('tomate', compras, aparas, [])).toBeCloseTo(0.075, 6);
    expect(pedido(compras, aparas).brutoKg).toBe(6.5);
  });

  it('a caixa no meio dos quilos sai da conta com as aparas dela', () => {
    const compras = [compra(2, 'cx'), compra(40, 'kg', 'c2')];
    const aparas = [apara(9, 'kg', 'c1'), apara(3, 'kg', 'c2')];
    expect(fatorCorrecaoProduto(tomate, compras, aparas, [])).toBeCloseTo(0.075, 6);
    expect(fatorCorrecaoItem('tomate', compras, aparas, [])).toBeCloseTo(0.075, 6);
  });

  it('gramas e quilos se somam', () => {
    expect(fatorCorrecaoProduto(tomate, [compra(20000, 'g'), compra(20, 'kg', 'c2')], [apara(3)], [])).toBeCloseTo(0.075, 6);
  });

  it('item contado em peça: com o peso dela, compra e apara em quilos; sem o peso, a conta fica nos quilos', () => {
    const kg = [compra(10, 'kg')], limpeza = [apara(1.5)];
    expect(fatorCorrecaoProduto(produto('tomate', 'unid', { pesoUnidade: 200 }), kg, limpeza, [])).toBeCloseTo(0.15, 6);
    expect(fatorCorrecaoProduto(produto('tomate', 'unid'), kg, limpeza, [])).toBeCloseTo(0.15, 6);
    // 20 peças perdidas: só com o peso dá para saber que são 4 kg
    const pecas = [{ id: 'p', produtoId: 'tomate', quantidade: 20, unidade: 'unid' }];
    expect(fatorCorrecaoProduto(produto('tomate', 'unid', { pesoUnidade: 200 }), kg, [], pecas)).toBeCloseTo(0.4, 6);
    expect(fatorCorrecaoProduto(produto('tomate', 'unid'), kg, [], pecas)).toBeNull();
  });

  it('caixa sobre caixa continua valendo: 1 de 10 perdida é 10%', () => {
    expect(fatorCorrecaoProduto(tomate, [compra(10, 'cx')], [], [apara(1, 'cx')])).toBeCloseTo(0.1, 6);
  });

  it('1 peça estragada numa entrega avulsa de 10 não vira 10% de um item comprado em quilos', () => {
    const compras = [compra(10, 'unid'), compra(100, 'kg', 'c2')];
    expect(fatorCorrecaoProduto(tomate, compras, [], [apara(1, 'unid')])).toBeNull();
    // já quando quase tudo vem em quilos, é nos quilos que a conta do item contado em peça fica
    const emPeca = produto('tomate', 'unid');
    const quilos = [compra(12, 'unid'), compra(10, 'kg', 'c2'), compra(10, 'kg', 'c3')];
    expect(fatorCorrecaoProduto(emPeca, quilos, [apara(3, 'kg', 'c2')], [])).toBeCloseTo(0.15, 6);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-6: a perda no recebimento tem o custo do item da compra', () => {
  // a compra do jeito que a tela grava: sem valor nenhum
  const compras = [{ id: 'c1', produtoId: 'tomate', item: 'Tomate', quantidade: 100, unidade: 'kg', data: '2026-12-20' }];
  const precos = { tomate: { custo: 5, unidade: 'kg' } };
  const perda = (extra) => ({ id: 'p', data: '2026-12-20', origem: 'recebimento', produtoId: '', compraId: 'c1', quantidade: 40, unidade: 'kg', ...extra });
  const custo = (registro, p = produto('tomate', 'kg'), precosDela = precos) => custoDosRegistros([registro], [p], precosDela, { compras });

  it('40 kg perdidos de um tomate a R$ 5 o quilo são R$ 200', () => {
    expect(custo(perda())).toMatchObject({ total: 200, semCusto: 0 });
  });

  it('o item é contado em peça, a perda foi pesada: vale o custo do quilo', () => {
    expect(custo(perda({ quantidade: 2 }), produto('tomate', 'unid', { pesoUnidade: 200 }))).toMatchObject({ total: 10, semCusto: 0 });
  });

  it('unidade que não converte, compra fora do catálogo e perda sem compra contam como "sem custo"', () => {
    expect(custo(perda({ unidade: 'unid' }))).toMatchObject({ total: 0, semCusto: 1 });
    expect(custo(perda(), produto('tomate', 'kg'), { tomate: { custo: 90, unidade: 'cx' } })).toMatchObject({ total: 0, semCusto: 1 });
    expect(custo(perda({ compraId: 'outra' }))).toMatchObject({ total: 0, semCusto: 1 });
    expect(custo(perda({ compraId: '' }))).toMatchObject({ total: 0, semCusto: 1 });
  });

  it('a perda do estoque continua custeada pelo item dela', () => {
    expect(custo({ id: 'p', data: '2026-12-20', origem: 'estoque', produtoId: 'tomate', quantidade: 3, unidade: 'kg' })).toMatchObject({ total: 15, semCusto: 0 });
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-9: o relatório conta as mesmas entradas do saldo', () => {
  const ver = (id, registros, produtos) => visaoDoEstoque({
    id, docs: { [`${id === 'seco' ? 'seco::' : ''}produtos`]: produtos },
    registrosFatiados: { [id]: { compras: [], entradas: [], saidas: [], aparas: [], desperdicio: [], ajustes: [], recebimentos: [], ...registros } },
  });
  const entrou = (v) => (v.entradasDoSaldo || []).flatMap(e => e.itens).reduce((s, i) => s + i.quantidade, 0);

  it('no Seco, a compra; e o que não entrou no saldo também não entra no relatório', () => {
    const compras = [
      { id: 'c1', ts: 1, data: '2026-12-20', produtoId: 'oleo', item: 'oleo', quantidade: 24, unidade: 'unid' },
      { id: 'c2', ts: 2, data: '2026-12-20', produtoId: 'oleo', item: 'oleo', quantidade: 2, unidade: 'cx' },
    ];
    const v = ver('seco', { compras }, [produto('oleo', 'unid')]);
    expect(v.estoque.oleo).toBe(24);
    expect(entrou(v)).toBe(24);
    expect(v.entradas).toEqual([]); // as lançadas à mão continuam à parte
  });

  it('na Finalização, o que chegou da Produção; na Produção, só as entradas', () => {
    const recebimentos = [{ id: 's1', ts: 1, data: '2026-12-20', itens: [{ produtoId: 'molho', quantidade: 6 }] }];
    expect(entrou(ver('finalizacao', { recebimentos }, [produto('molho', 'L')]))).toBe(6);
    const compras = [{ id: 'c1', ts: 1, data: '2026-12-20', produtoId: 'molho', item: 'molho', quantidade: 9, unidade: 'L' }];
    expect(entrou(ver('producao', { compras, entradas: recebimentos }, [produto('molho', 'L')]))).toBe(6);
  });

  it('as chegadas do dia somam o peso também da compra em gramas, e guardam as caixas', () => {
    const embalagem = { quantidade: 2, porCaixa: 24 };
    const [dia] = chegadasPorDia([
      { data: '2026-12-20', item: 'Sal', quantidade: 2, unidade: 'kg' },
      { data: '2026-12-20', item: 'Açafrão', quantidade: 500, unidade: 'g' },
      { data: '2026-12-20', item: 'Milho', quantidade: 48, unidade: 'unid', embalagem },
    ]);
    expect(dia.pesoKg).toBe(2.5);
    expect(dia.itens[2].embalagem).toEqual(embalagem);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-10: a demonstração não mostra item acima do máximo', () => {
  const saldoDaDemo = (modulo) => {
    const { catalogos: { produtos }, registros: r } = gerarDemoSeed(modulo);
    const recebimentos = modulo === 'finalizacao'
      ? gerarDemoSeed('producao').registros.saidas.filter(s => s.destino === 'finalizacao') : [];
    return {
      produtos,
      estoque: calcEstoquePuro({ ...r, produtos, entradas: [...r.entradas, ...recebimentos, ...comprasQueEntram(modulo, r.compras, produtos)] }),
    };
  };

  it.each(['producao', 'seco', 'finalizacao'])('%s', (modulo) => {
    const { produtos, estoque } = saldoDaDemo(modulo);
    const acima = produtos.filter(p => p.max > 0 && estoque[p.id] > p.max).map(p => `${p.nome}: ${estoque[p.id]} de ${p.max}`);
    expect(acima).toEqual([]);
    expect(produtos.filter(p => estoque[p.id] < 0)).toEqual([]);
    expect(produtos.some(p => estoque[p.id] > 0)).toBe(true);
  });

  it('o arroz e o óleo do Seco batem com os movimentos de exemplo', () => {
    expect(saldoDaDemo('seco').estoque).toMatchObject({ seco_arroz: 9, seco_oleo: 18 });
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-11: as saídas por dia, uma série por unidade', () => {
  const produtos = [produto('picanha', 'unid'), produto('queijo', 'kg'), produto('batata', 'kg'), produto('acafrao', 'g')];
  const saida = (data, itens, destino = 'cozinha') => ({ data, destino, itens: Object.entries(itens).map(([produtoId, quantidade]) => ({ produtoId, quantidade })) });
  const saidas = [
    saida('2026-12-21', { picanha: 5, batata: 30 }),
    saida('2026-12-20', { picanha: 40, queijo: 2 }),
    saida('2026-12-20', { batata: 99 }, 'producao'), // baixa de ingrediente, não é saída da casa
    saida('2026-11-01', { picanha: 500 }),           // fora do período
  ];
  const serie = (lista) => saidasPorDia(lista, produtos, '2026-12-16', '2026-12-22');

  it('40 porções e 2 kg de queijo não viram 42', () => {
    expect(serie(saidas)).toEqual([
      { unidade: 'unid', dados: [{ data: '2026-12-20', total: 40 }, { data: '2026-12-21', total: 5 }] },
      { unidade: 'kg', dados: [{ data: '2026-12-20', total: 2 }, { data: '2026-12-21', total: 30 }] },
    ]);
  });

  it('gramas entram no quilo, e as séries têm os mesmos dias, com zero onde nada saiu', () => {
    expect(serie([saida('2026-12-20', { picanha: 3 }), saida('2026-12-21', { acafrao: 500 })])).toEqual([
      { unidade: 'unid', dados: [{ data: '2026-12-20', total: 3 }, { data: '2026-12-21', total: 0 }] },
      { unidade: 'kg', dados: [{ data: '2026-12-20', total: 0 }, { data: '2026-12-21', total: 0.5 }] },
    ]);
  });

  it('sem saída, sem série; item apagado do cadastro fica numa série sem unidade', () => {
    expect(serie([])).toEqual([]);
    expect(serie([saida('2026-12-20', { sumiu: 7 })])).toEqual([{ unidade: '', dados: [{ data: '2026-12-20', total: 7 }] }]);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-7: o que mudou no estoque inicial, no mínimo e no máximo', () => {
  const picanha = { id: 'p1', nome: 'Picanha', estoqueInicial: 50, min: 10, max: 60 };
  const anotado = async (antes, depois) => {
    const { anotarMudancasDeEstoque } = await import('../trilhaItens');
    const linhas = [];
    anotarMudancasDeEstoque((acao, detalhe) => linhas.push([acao, detalhe]), antes, depois);
    return linhas;
  };

  it('diz o item, de quanto e para quanto, e só o que mudou', async () => {
    expect(await anotado([picanha], [{ ...picanha, estoqueInicial: 45, min: 8 }]))
      .toEqual([['editou estoque inicial, mínimo ou máximo', 'Picanha: estoque inicial 50 → 45; mínimo 10 → 8']]);
  });

  it('nada mudou, só o nome mudou, vazio virou zero ou o item é novo: nenhuma linha', async () => {
    expect(await anotado([picanha], [{ ...picanha, nome: 'Picanha (porção)' }])).toEqual([]);
    expect(await anotado([{ id: 'x', nome: 'X' }], [{ id: 'x', nome: 'X', estoqueInicial: 0, min: 0, max: 0 }])).toEqual([]);
    expect(await anotado([], [picanha])).toEqual([]);
  });

  it('planilha com muitos itens: ninguém some, e cada linha cabe nas 400 letras do banco', async () => {
    const antes = Array.from({ length: 60 }, (_, i) => ({ id: `i${i}`, nome: `Item de nome comprido número ${i}`, estoqueInicial: i, min: 1, max: 2 }));
    const linhas = await anotado(antes, antes.map(p => ({ ...p, estoqueInicial: p.estoqueInicial + 1.5 })));
    expect(linhas.length).toBeGreaterThan(1);
    expect(linhas.every(([, detalhe]) => detalhe.length <= 400)).toBe(true);
    const tudo = linhas.map(l => l[1]).join(' · ').split(' · ');
    expect(tudo).toHaveLength(60);
    expect(tudo[59]).toBe('Item de nome comprido número 59: estoque inicial 59 → 60,5');
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-8: a lista de itens cabe no que a trilha guarda', () => {
  const { listaNaTrilha } = auditoria;
  const itens = (n) => Array.from({ length: n }, (_, i) => `${i + 1} Item de nome comprido`);

  it('inteira quando cabe; senão, o que couber e quantos ficaram de fora', () => {
    expect(listaNaTrilha([])).toBe('');
    expect(listaNaTrilha(['2,5 Frango', '3 Arroz'], 50)).toBe('2,5 Frango, 3 Arroz');
    expect(listaNaTrilha(itens(10))).toBe(itens(10).join(', '));
    const cortada = listaNaTrilha(itens(60), 40);
    expect(cortada.length).toBeLessThanOrEqual(360);
    const [, ate, fora] = /, (\d+) Item de nome comprido e mais (\d+) itens$/.exec(cortada);
    expect(Number(ate) + Number(fora)).toBe(60);
  });

  it('um a menos é "1 item", e nem um nome gigante passa do limite', () => {
    const gigante = 'x'.repeat(300);
    expect(listaNaTrilha([gigante, gigante])).toBe(`${gigante} e mais 1 item`);
    expect(listaNaTrilha(['y'.repeat(500), gigante])).toBe('2 itens');
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-12: a perda dada pela etiqueta usa os turnos da tela de Perdas', () => {
  it.each([['Jantar', 'Noite'], ['Almoço', 'Manhã'], ['Tarde', 'Tarde'], ['', '']])('"%s" vira "%s"', (guardado, gravado) => {
    const baixa = registroDaBaixa({
      acao: 'perda', etq: { id: 'k3f9x2ab', nome: 'Molho', produtoId: 'molho' }, produto: produto('molho', 'L'),
      quantidade: 1, responsavel: 'Maria', turno: guardado, dia: '2026-12-22', hora: '22:10', baixaId: 'bx_teste123',
    });
    expect(baixa.turno).toBe(gravado);
  });
});
