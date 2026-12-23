// @vitest-environment jsdom
// =====================================================================
//  O COZINHA PRO COM O APP INTEIRO MONTADO (22/12/2026, auditoria de 21/12)
//
//  O AppProvider de verdade com o servidor de mentira: o saldo e os lotes que
//  a casa vê, a demonstração, e o que cada lançamento escreve na trilha. As
//  contas estão em utils/__tests__/pro2212.test.js; as telas, em
//  pages/__tests__/pro2212.test.jsx.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const palco = vi.hoisted(() => ({ servidor: null, auth: null }));
vi.mock('../../lib/supabase', () => ({
  supabase: new Proxy({}, { get: (_alvo, nome) => palco.servidor.supabase[nome] }),
}));
vi.mock('../AuthContext', () => ({ useAuth: () => palco.auth }));
vi.mock('../UIContext', () => ({ useUI: () => ({ toast: vi.fn(), confirm: async () => true }) }));
vi.mock('../OperadorContext', () => ({ useQuemRegistra: () => ({ nome: 'Maria', falta: false }), AVISO_FALTA_QUEM: '' }));
vi.mock('../../components/QuemRegistra', () => ({ default: () => null }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../lib/presenca', () => ({ iniciarPresenca: () => () => {} }));
vi.mock('../../lib/relatarErro', () => ({ relatarErro: vi.fn() }));
vi.mock('../../lib/registrosLocais', () => ({
  lerRegistrosLocais: async () => null, gravarRegistrosLocais: async () => {}, apagarRegistrosLocais: async () => {},
}));

import { AppProvider, useApp } from '../AppContext';
import { criarServidor } from './servidorDeMentira';
import Inventario from '../../pages/Inventario';
import { outboxGet } from '../../lib/cache';
import * as lancamento from '../../utils/lancamento';
import { hoje } from '../../utils/formatters';
import { addDias } from '../../utils/datas';

// máquina ocupada não é defeito: aqui se mede o comportamento, não a pressa
vi.setConfig({ testTimeout: 30_000 });

const RID = 'casa-a';
const DONA = { usuarioId: 'u1', nome: 'Maria', cargo: 'cozinha', cargoDaConta: 'diretoria', restauranteId: RID, restauranteNome: 'Casa A', produto: 'completo' };
const item = (id, nome, unidade, extra = {}) => ({ id, nome, unidade, categoria: 'Itens', min: 0, max: 0, estoqueInicial: 0, ativo: true, ...extra });

let app;
const espiar = (valor) => { app = valor; };
const Sonda = () => { espiar(useApp()); return null; };
const servidor = () => palco.servidor;
/** Abre o app numa cozinha: `producao`, `seco` ou `finalizacao`. */
const abrirEm = async (cozinha) => {
  localStorage.setItem('pe::modulo', cozinha);
  render(<AppProvider><Sonda /></AppProvider>);
  await waitFor(() => expect(app.nuvemCarregada).toBe(true));
  expect(app.modulo).toBe(cozinha);
};
const fazer = async (gesto) => { let r; await act(async () => { r = await gesto(); }); return r; };
const semFila = () => waitFor(() => expect(outboxGet(RID)).toEqual([]));
/** O que já está no banco: outro aparelho lançou antes. */
const lancado = (tipo, ts, dados) => servidor().gravarRegistro({ id: `${tipo}_${ts}`, restaurante_id: RID, tipo, ts, dados });
const naTrilha = () => servidor().vivos('auditoria').map(r => [r.dados.acao, r.dados.detalhe]);

beforeEach(() => {
  localStorage.clear();
  app = null;
  palco.servidor = criarServidor({ rid: RID });
  palco.auth = { sessao: DONA, impersonando: null, administracaoAberta: false };
  vi.stubGlobal('fetch', async () => new Response(''));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  servidor().gravarDoc('prefs', { guia: true, gramaturasMigradas: true, produtoVisto: 'completo' });
  servidor().gravarDoc('produtos', [item('frango', 'Frango', 'kg'), item('molho', 'Molho', 'L')]);
  servidor().gravarDoc('seco::produtos', [item('milho', 'Milho em lata', 'unid'), item('sal', 'Sal', 'kg')]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// ─────────────────────────────────────────────────────────────────────
describe('pro-1 e pro-9: o Estoque Seco', () => {
  const compra = (n, dados) => lancado('seco:compra', Date.now() - 60_000 + n, { data: hoje(), validade: addDias(hoje(), 90), ...dados });

  it('o saldo, os lotes e a visão da Administração contam a compra na unidade do item, e a caixa antiga não', async () => {
    compra(1, { item: 'Milho em lata', produtoId: 'milho', quantidade: 24, unidade: 'unid' });
    compra(2, { item: 'Milho em lata', produtoId: 'milho', quantidade: 2, unidade: 'cx' });
    compra(3, { item: 'Sal', produtoId: 'sal', quantidade: 500, unidade: 'g' });
    await abrirEm('seco');
    expect(app.compras).toHaveLength(3); // nenhuma some da lista
    expect(app.estoque).toEqual({ milho: 24, sal: 0.5 });
    expect(app.lotes.milho.map(l => l.restante)).toEqual([24]);
    expect(app.lotes.sal.map(l => l.restante)).toEqual([0.5]);
    const visao = app.visoesPorEstoque.seco;
    expect(visao.estoque).toEqual(app.estoque);
    expect(visao.entradasDoSaldo.flatMap(e => e.itens.map(i => i.quantidade))).toEqual([24, 0.5]);
  });

  it('2 caixas de 24 registradas agora: 48 no saldo, e a trilha diz as caixas', async () => {
    await abrirEm('seco');
    const medida = lancamento.compraNaUnidadeDoItem({ quantidade: '2', unidade: 'cx', porCaixa: '24' }, app.produtos[0]);
    await fazer(() => app.addCompra({ ...medida, item: 'Milho em lata', produtoId: 'milho', fornecedor: 'Atacado', data: hoje() }));
    expect(app.estoque.milho).toBe(48);
    await semFila();
    expect(servidor().vivos('seco:compra')[0].dados).toMatchObject({ quantidade: 48, unidade: 'unid', embalagem: { quantidade: 2, porCaixa: 24 } });
    expect(naTrilha()).toEqual([['registrou compra', '2 caixas de 24 (48 unid) de Milho em lata (Atacado)']]);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-2: a contagem com a data de ontem, digitada hoje', () => {
  const ontem = addDias(hoje(), -1);
  const chegou = (quantidade) => [{ produtoId: 'frango', quantidade, validade: addDias(hoje(), 3) }];
  /** 10 kg ontem de manhã e 20 kg agora há pouco. */
  const duasEntregas = () => {
    lancado('entrada', new Date(`${ontem}T09:00:00`).getTime(), { data: ontem, itens: chegou(10) });
    lancado('entrada', Date.now() - 1, { data: hoje(), itens: chegou(20) });
  };

  it('não apaga a entrega de hoje, nem do saldo nem dos lotes', async () => {
    duasEntregas();
    await abrirEm('producao');
    expect(app.estoque.frango).toBe(30);
    await fazer(() => app.addAjuste({ data: ontem, produtoId: 'frango', quantidade: 8 }));
    expect(app.estoque.frango).toBe(28);
    expect(app.lotes.frango.reduce((s, l) => s + l.restante, 0)).toBe(28);
    // a de hoje, sim, é a última palavra
    await fazer(() => app.addAjuste({ data: hoje(), produtoId: 'frango', quantidade: 5 }));
    expect(app.estoque.frango).toBe(5);
  });

  it('com o app aberto sem internet, a tela compara com o saldo de ontem que o aparelho guardou', async () => {
    duasEntregas();
    await abrirEm('producao');
    cleanup(); // o app fechou, e a internet caiu
    servidor().modo = 'semRede';
    render(<AppProvider><MemoryRouter><Inventario /></MemoryRouter></AppProvider>);
    expect(await screen.findByText('Sistema: 30 kg')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Data'), { target: { value: ontem } });
    expect(screen.getByText(/^Sistema em .*: 10 kg$/)).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-8: o fechamento de turno na trilha', () => {
  const fechamento = (itens) => ({ data: hoje(), turno: 'Jantar', itens: itens.map(([produtoId, quantidade]) => ({ produtoId, quantidade, consumo: 1 })) });

  it('registrar, remover e desfazer dizem o turno, os itens e quanto sobrou de cada um', async () => {
    await abrirEm('finalizacao');
    const feito = await fazer(() => app.addAjuste(fechamento([['frango', 2.5], ['molho', 0]])));
    await fazer(() => app.removeAjuste(feito.id));
    await fazer(() => app.restaurarRegistro('ajuste', feito));
    await semFila();
    const frase = 'fechamento de turno (Jantar), sobra: 2,5 Frango, 0 Molho';
    expect(naTrilha()).toEqual([
      ['registrou contagem física', frase], ['removeu contagem física', frase], ['restaurou contagem física (desfazer)', frase],
    ]);
  });

  it('a contagem de um item só, a apara e a perda ficam com a frase de sempre, e o número com vírgula', async () => {
    await abrirEm('producao');
    const doFrango = { data: hoje(), produtoId: 'frango', item: 'Frango', unidade: 'kg' };
    await fazer(() => app.addAjuste({ data: hoje(), produtoId: 'frango', quantidade: 12.5 }));
    await fazer(() => app.addApara({ ...doFrango, quantidade: 0.25, destino: 'STG' }));
    await fazer(() => app.addDesperdicio({ ...doFrango, quantidade: 0.125, origem: 'estoque', motivo: 'V' }));
    await semFila();
    expect(naTrilha()).toEqual([
      ['registrou contagem física', 'Frango → 12,5'], ['registrou apara', '0,25 kg de Frango → STG'],
      ['registrou perda', '0,125 kg de Frango (motivo Vencimento, abateu estoque)'],
    ]);
  });

  it('com 40 itens a frase cabe no que o banco guarda, e a ação aparece uma vez só na tela', async () => {
    const muitos = Array.from({ length: 40 }, (_, i) => item(`i${i}`, `Molho da casa número ${i}`, 'L'));
    servidor().gravarDoc('produtos', muitos);
    // o banco de verdade corta o detalhe em 400 letras (função registrar_auditoria)
    const { rpc } = servidor().supabase;
    servidor().supabase.rpc = (nome, args) => rpc(nome, nome === 'registrar_auditoria' ? { ...args, p_detalhe: args.p_detalhe.slice(0, 400) } : args);
    await abrirEm('finalizacao');
    await fazer(() => app.addAjuste(fechamento(muitos.map(p => [p.id, 1]))));
    await semFila();
    const [[, detalhe]] = naTrilha();
    expect(detalhe).toMatch(/^fechamento de turno \(Jantar\), sobra: 1 Molho da casa número 0, .* e mais \d+ itens$/);
    // a linha do banco volta pelo tempo real, com o código dela (sem "_")
    await waitFor(() => expect(app.auditoria.some(a => !a.id.includes('_'))).toBe(true));
    expect(app.auditoria.map(a => [a.acao, a.detalhe])).toEqual([['registrou contagem física', detalhe]]);
  });
});

// ─────────────────────────────────────────────────────────────────────
describe('pro-10: a demonstração aberta no Estoque Seco', () => {
  it('nenhum item de exemplo passa do máximo, e nenhum está negativo', async () => {
    palco.auth = {
      sessao: { usuarioId: 'demo', nome: 'Visitante', cargo: 'cozinha', cargoDaConta: 'diretoria', restauranteId: 'demo', restauranteNome: 'Restaurante Exemplo', produto: 'completo', demo: true },
      impersonando: null, administracaoAberta: false,
    };
    localStorage.setItem('pe::modulo', 'seco');
    render(<AppProvider><Sonda /></AppProvider>);
    await waitFor(() => expect(app.compras.length).toBeGreaterThan(0));
    expect(app.modulo).toBe('seco');
    const errados = app.produtos.filter(p => (p.max > 0 && app.estoque[p.id] > p.max) || app.estoque[p.id] < 0);
    expect(errados.map(p => `${p.nome}: ${app.estoque[p.id]} de ${p.max}`)).toEqual([]);
    expect(app.produtos.some(p => app.estoque[p.id] > 0)).toBe(true);
  });
});
