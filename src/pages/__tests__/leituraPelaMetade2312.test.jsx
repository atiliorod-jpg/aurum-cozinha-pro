// @vitest-environment jsdom
// A CONTA LIDA PELA METADE (23/12/2026, auditoria). A linha do restaurante era
// lida em até quatro tentativas, cada uma com menos colunas ("banco sem a
// migração"). Falhando a 1ª por rede ou por erro do servidor, a 2ª passava e a
// conta chegava sem plano, contrato, desconto, teste e cortesia: o Pix saía com
// o preço de outro plano. AuthProvider DE VERDADE e Planos e pagamento.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { criarContas } from '../../store/__tests__/contasDeMentira';

vi.setConfig({ testTimeout: 30_000 });
const palco = vi.hoisted(() => { import.meta.env.VITE_PIX_CHAVE = 'chave-de-teste'; return { principal: null }; });
vi.mock('../../lib/supabase', () => ({
  supabase: new Proxy({}, { get: (_alvo, nome) => palco.principal[nome] }),
  clienteAvulso: () => null, soltarAvulso: async () => {},
}));
vi.mock('../../lib/relatarErro', () => ({ enviarPendentes: vi.fn(), definirUsuarioDosErros: vi.fn(), relatarErro: vi.fn() }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => '' } }));

import { avisoDaConta } from '../../utils/painel';
import { fmtPreco, statusAssinatura } from '../../utils/assinatura';

let app; let contas;
const FALHA = { message: 'TypeError: Failed to fetch' };

/** O mesmo servidor de mentira, que devolve SÓ as colunas pedidas e falha as `quantas` primeiras leituras da conta. */
async function abrirOApp(restaurante, quantas) {
  contas = criarContas({ restaurante });
  const cliente = contas.criarCliente({ principal: true, sessao: contas.sessaoAntiga() });
  let leituras = 0;
  const from = (tabela) => {
    const consulta = cliente.from(tabela);
    if (tabela !== 'restaurantes') return consulta;
    let colunas = [];
    const embrulho = {
      select: (c) => { colunas = c.split(',').map(x => x.trim()); return embrulho; },
      eq: (c, v) => { consulta.eq(c, v); return embrulho; },
      maybeSingle: async () => {
        leituras += 1;
        if (leituras <= quantas) return { data: null, error: FALHA, status: 0 };
        const { data } = await consulta.maybeSingle();
        return { data: data && Object.fromEntries(colunas.map(c => [c, data[c] ?? null])), error: null, status: 200 };
      },
    };
    return embrulho;
  };
  palco.principal = new Proxy(cliente, { get: (alvo, nome) => (nome === 'from' ? from : alvo[nome]) });
  vi.resetModules();
  const { AuthProvider, useAuth } = await import('../../store/AuthContext');
  const { UIProvider } = await import('../../store/UIContext');
  const { default: Pagamento } = await import('../Pagamento');
  const { ResumoDoPlano } = await import('../../components/PlanoExtras');
  const App = () => { app = useAuth(); return app.sessao?.restauranteId ? <><div data-testid="faixa"><ResumoDoPlano /></div><Pagamento /></> : null; };
  render(<MemoryRouter><AuthProvider><UIProvider><App /></UIProvider></AuthProvider></MemoryRouter>);
  await waitFor(() => expect(app.sessao?.restauranteId).toBeTruthy());
  await act(async () => { await new Promise(ok => setTimeout(ok, 200)); });
}
const pix = () => screen.queryByText(/^Pague por Pix — R\$/)?.textContent.match(/R\$ [\d.,]+/)[0] ?? 'nenhum Pix';
const doPainel = () => `R$ ${fmtPreco(avisoDaConta({ ...contas.bd.restaurantes[0], aviso_pagamento_plano: 'mensal' }).valor)}`;

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('fetch', async () => new Response('')); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a conta lida pela metade', () => {
  it('sem falha, o Pix é o do painel', async () => {
    await abrirOApp({ parcela_contrato: 149.9 }, 0);
    expect(pix()).toBe('R$ 149,90');
  });
  it('a 1ª leitura falha e a 2ª passa: o Pix do Etiquetas não pode ser o do Cozinha Pro', async () => {
    await abrirOApp({}, 1);
    expect(['nenhum Pix', doPainel()], `plano na tela: ${app.sessao.produto}`).toContain(pix());
  });
  it('a 1ª falha e a 2ª passa, com contrato de R$ 149,90', async () => {
    await abrirOApp({ parcela_contrato: 149.9 }, 1);
    expect(['nenhum Pix', doPainel()]).toContain(pix());
  });
  it('conta em teste não pode perder o acesso por uma leitura que falhou', async () => {
    await abrirOApp({ assinatura_ate: null, teste_ate: new Date(Date.now() + 10 * 86400000).toISOString() }, 1);
    expect.soft(statusAssinatura(app.sessao)).toMatchObject({ ok: true });
    // a cópia guardada no aparelho é a que abre o app sem internet, por até 72 h
    const chave = Object.keys(localStorage).find(k => k.includes('_sessao'));
    const guardada = chave ? JSON.parse(localStorage.getItem(chave)) : null;
    const sessao = guardada?.sessao ?? guardada?.v?.sessao ?? guardada?.dados?.sessao ?? null;
    if (sessao) expect(statusAssinatura(sessao), 'a cópia para usar sem internet').toMatchObject({ ok: true });
  });
  it('as quatro falham e não há cópia no aparelho: a tela não pode oferecer um Pix que ninguém conferiu', async () => {
    await abrirOApp({}, 4);
    expect(screen.getAllByText(/Situação indisponível/).length).toBeGreaterThan(0);
    expect(['nenhum Pix', doPainel()]).toContain(pix());
  });
  it('as quatro falham: a faixa "Seu plano" da Administração não pode dizer que a assinatura venceu', async () => {
    await abrirOApp({}, 4);
    expect(screen.getByTestId('faixa').textContent).not.toMatch(/vencida|Cozinha Pro/);
  });
});
