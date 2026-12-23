// @vitest-environment jsdom
// (23/12/2026) "o cliente vê na hora". O AuthProvider DE VERDADE e a
// tela Planos e pagamento, com o app do cliente já aberto quando a Aurum mexe
// no preço pelo painel. O Pix da tela tem de ser o que o painel vai conferir.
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

import { useState } from 'react';
import { avisoDaConta } from '../../utils/painel';
import { fmtPreco } from '../../utils/assinatura';

let contas; let app; let irPara;
const espiar = (a, ir) => { app = a; irPara = ir; };

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear();
  contas = criarContas();
  palco.principal = contas.criarCliente({ principal: true, sessao: contas.sessaoAntiga() });
  vi.stubGlobal('fetch', async () => new Response(''));
  vi.resetModules(); // o AuthContext lê o Supabase ao carregar o arquivo
  const { AuthProvider, useAuth } = await import('../../store/AuthContext');
  const { UIProvider } = await import('../../store/UIContext');
  const { default: Pagamento } = await import('../Pagamento');
  const App = () => {
    const [tela, setTela] = useState('imprimir');
    espiar(useAuth(), setTela);
    return tela === 'pagamento' ? <Pagamento /> : <p>Tela de imprimir</p>;
  };
  render(<MemoryRouter><AuthProvider><UIProvider><App /></UIProvider></AuthProvider></MemoryRouter>);
  await waitFor(() => expect(app.sessao?.restauranteId).toBeTruthy());
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const abrirPagamento = async () => {
  await act(async () => { irPara('pagamento'); });
  await act(async () => { await new Promise(ok => setTimeout(ok, 200)); }); // toda conferência que a tela faz ao abrir
  return screen.getByText(/^Pague por Pix — R\$/).textContent.match(/R\$ [\d.,]+/)[0];
};
const doPainel = () => `R$ ${fmtPreco(avisoDaConta({ ...contas.bd.restaurantes[0], aviso_pagamento_plano: 'mensal' }).valor)}`;

describe('S — "Desconto salvo: o cliente já vê os preços com ele"', () => {
  it('S1: com o app aberto no cliente, abrir Planos e pagamento já traz o desconto', async () => {
    Object.assign(contas.bd.restaurantes[0], { desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: null });
    const pix = await abrirPagamento();
    expect(pix, `o painel vai conferir ${doPainel()}`).toBe(doPainel());
  });

  it('S2: o contrato recém-registrado, idem', async () => {
    contas.bd.restaurantes[0].parcela_contrato = 149.9;
    const pix = await abrirPagamento();
    expect(pix, `o painel vai conferir ${doPainel()}`).toBe(doPainel());
  });

  it('S3: 15 minutos depois, ou reabrindo o app, o preço certo aparece', async () => {
    Object.assign(contas.bd.restaurantes[0], { desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: null });
    await act(async () => { await app.reconfirmar(); }); // o que o relógio de 15 min chama
    expect(await abrirPagamento()).toBe('R$ 69,90');
  });
});
