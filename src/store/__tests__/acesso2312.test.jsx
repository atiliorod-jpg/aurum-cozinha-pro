// @vitest-environment jsdom
// Entrar e ficar na conta (23/12/2026, auditoria): a senha criada noutro
// aparelho, o acesso desativado com o app aberto e o aviso do link velho.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';
import { criarContas, EMAIL, SENHA_DO_LOGIN } from './contasDeMentira';

vi.setConfig({ testTimeout: 30_000 });

const palco = vi.hoisted(() => ({ contas: null, principal: null }));
vi.mock('../../lib/supabase', () => ({
  supabase: new Proxy({}, { get: (_alvo, nome) => palco.principal[nome] }),
  clienteAvulso: () => palco.contas.criarCliente(),
  soltarAvulso: async (c) => { if (c) await c.auth.signOut({ scope: 'local' }); },
}));
vi.mock('../../lib/relatarErro', () => ({ enviarPendentes: vi.fn(), definirUsuarioDosErros: vi.fn(), relatarErro: vi.fn() }));

let app;
let contas;
const espiar = (v) => { app = v; };
const fazer = async (gesto) => { let r; await act(async () => { r = await gesto(); }); return r; };

async function abrir({ logado = true, endereco = '', sessao } = {}) {
  vi.resetModules();
  window.history.replaceState(null, '', `/${endereco ? `#${endereco}` : ''}`);
  palco.contas = contas;
  palco.principal = contas.criarCliente({ principal: true, sessao: sessao ?? (logado ? contas.sessaoAntiga() : null) });
  const { AuthProvider, useAuth } = await import('../AuthContext');
  const Sonda = () => { espiar(useAuth()); return null; };
  render(<AuthProvider><Sonda /></AuthProvider>);
  await waitFor(() => expect(app.carregando).toBe(false));
}
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  app = null;
  contas = criarContas();
  vi.stubGlobal('fetch', async () => { if (contas.modo !== 'ok') throw new TypeError('Failed to fetch'); return new Response(''); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

describe('a senha da Administração criada noutro aparelho', () => {
  it('o aparelho que já estava aberto passa a pedir a senha (e não a "criar a primeira")', async () => {
    await abrir();
    await waitFor(() => expect(app.temSenhaAdministracao).toBe(false));
    // o dono cria a senha no celular dele
    contas.bd.senhaAdm = '4321';
    // passam 15 minutos: o app reconfirma a conta, e a tela volta a ficar visível
    await fazer(() => app.reconfirmar());
    await fazer(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('online')); });
    await fazer(() => new Promise(r => setTimeout(r, 50)));
    expect(app.temSenhaAdministracao).toBe(true);
  });
});

describe('acesso desativado com o app aberto', () => {
  it('diz "acesso desativado" (e não "sem internet")', async () => {
    await abrir();
    await waitFor(() => expect(app.confirmacao.confirmadoEm).toBeTruthy());
    // desativado: o banco deixa ler o próprio perfil, mas não a linha da casa
    contas.bd.perfis[0].ativo = false;
    const casa = contas.bd.restaurantes; contas.bd.restaurantes = [];
    await fazer(() => app.reconfirmar());
    contas.bd.restaurantes = casa;
    expect(app.sessao.desativado).toBe(true);
  });
});

describe('o aviso do link que falhou', () => {
  it('não volta a aparecer depois de entrar e sair', async () => {
    await abrir({ logado: false, endereco: 'error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid' });
    expect(app.erroDoLink).toMatch(/expirou/);
    await fazer(() => app.login(EMAIL, SENHA_DO_LOGIN));
    await waitFor(() => expect(app.sessao?.restauranteId).toBe('casa-a'));
    await fazer(() => app.logout());
    expect(app.erroDoLink).toBe('');
  });
});
