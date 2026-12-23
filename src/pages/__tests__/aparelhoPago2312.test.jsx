// @vitest-environment jsdom
// (23/12/2026) O 4º aparelho pagou os R$ 20, tocou "Já paguei" e está
// esperando a Aurum. O AuthProvider DE VERDADE e a tela de espera, como o
// App.jsx monta (aoSair = logout), contra o banco de mentira da casa — com
// `pedir_aparelho_extra` e `sair_do_aparelho` como estão no banco.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { criarContas } from '../../store/__tests__/contasDeMentira';

vi.setConfig({ testTimeout: 30_000 });
const palco = vi.hoisted(() => { import.meta.env.VITE_PIX_CHAVE = 'chave-de-teste'; return { principal: null }; });
vi.mock('../../lib/supabase', () => ({
  supabase: new Proxy({}, { get: (_alvo, nome) => palco.principal[nome] }),
  clienteAvulso: () => null, soltarAvulso: async () => {},
}));
vi.mock('../../lib/relatarErro', () => ({ enviarPendentes: vi.fn(), definirUsuarioDosErros: vi.fn(), relatarErro: vi.fn() }));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => '' } }));

let contas; let app;
const espiar = (a) => { app = a; };
const pagosEsperando = () => contas.bd.aparelhos.filter(a => a.pedido_em);

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear();
  vi.spyOn(window, 'open').mockImplementation(() => null);
  contas = criarContas();
  // a casa já tem os 3 aparelhos do plano
  contas.bd.aparelhos.push(...['a', 'b', 'c'].map(x => ({ sessao: x, situacao: 'ativo' })));
  const cliente = contas.criarCliente({ principal: true, sessao: contas.sessaoAntiga() });
  const original = cliente.rpc;
  cliente.rpc = async (nome, args) => {
    const meu = contas.bd.aparelhos.find(a => a.sessao === cliente.sessaoAtual()?.id);
    if (nome === 'pedir_aparelho_extra') { Object.assign(meu, { pedido_em: new Date().toISOString(), pagador: args.p_pagador }); return { data: true, error: null }; }
    const r = await original(nome, args);
    if (nome === 'registrar_aparelho' && r.data?.situacao === 'aguardando') r.data.pedido_em = contas.bd.aparelhos.find(a => a.sessao === cliente.sessaoAtual()?.id)?.pedido_em ?? null;
    return r;
  };
  palco.principal = cliente;
  vi.stubGlobal('fetch', async () => new Response(''));
  vi.resetModules();
  const { AuthProvider, useAuth } = await import('../../store/AuthContext');
  const { UIProvider } = await import('../../store/UIContext');
  const { default: AparelhoAMais } = await import('../../components/AparelhoAMais');
  const App = () => {
    const a = useAuth();
    espiar(a);
    return a.aparelho?.situacao === 'aguardando' ? <AparelhoAMais aoSair={a.logout} /> : <p>{a.sessao ? 'app' : 'tela de entrada'}</p>;
  };
  render(<MemoryRouter><AuthProvider><UIProvider><App /></UIProvider></AuthProvider></MemoryRouter>);
  await screen.findByText('Limite de aparelhos');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('I — pagou o aparelho a mais e está esperando a Aurum', () => {
  it('I1: "Sair desta conta" não pode apagar, calado, o aviso de que ele pagou', async () => {
    await userEvent.click(screen.getByText('Pagar R$ 20,00 pelo Pix'));
    fireEvent.change(screen.getByLabelText('Nome de quem fez o Pix'), { target: { value: 'João' } });
    await userEvent.click(screen.getByText('Já paguei'));
    await screen.findByText(/Pagamento avisado/);
    expect(pagosEsperando()).toHaveLength(1); // o painel da Aurum mostra na fila

    // não entrou na hora: a pessoa sai para tentar entrar de novo
    await userEvent.click(screen.getByText('Sair desta conta'));
    await act(async () => { await new Promise(ok => setTimeout(ok, 50)); });
    expect(screen.getByRole('dialog').textContent).toMatch(/perder o aviso/);
    await userEvent.click(screen.getByText('Esperar aqui'));
    expect(app.sessao, 'continua na conta').toBeTruthy();
    expect(pagosEsperando(), 'o Pix pago que o painel mostra').toHaveLength(1);
  });

  it('sem Pix avisado, sair é direto', async () => {
    await userEvent.click(screen.getByText('Sair desta conta'));
    await waitFor(() => expect(app.sessao).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
