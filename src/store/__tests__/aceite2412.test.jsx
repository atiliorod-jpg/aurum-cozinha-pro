// @vitest-environment jsdom
// O aceite dos Termos na sessão (M69, 24/12/2026): quem marcou a caixa no
// cadastro não é perguntado de novo, e sem resposta do banco nada é cobrado.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';
import { criarContas } from './contasDeMentira';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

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
const pedidos = (nome) => contas.pedidos.filter(p => p.nome === nome);

async function abrir() {
  vi.resetModules();
  palco.contas = contas;
  palco.principal = contas.criarCliente({ principal: true, sessao: contas.sessaoAntiga() });
  const { AuthProvider, useAuth } = await import('../AuthContext');
  const Sonda = () => { espiar(useAuth()); return null; };
  render(<AuthProvider><Sonda /></AuthProvider>);
  await waitFor(() => expect(app.carregando).toBe(false));
  await waitFor(() => expect(app.confirmacao.confirmadoEm).toBeTruthy());
}
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); app = null; vi.stubGlobal('fetch', async () => new Response('')); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('a caixa marcada no cadastro', () => {
  it('vira aceite sozinha, na versão que a pessoa leu', async () => {
    contas = criarContas({ metadata: { aurum_cadastro: { termosVersao: '1.4' } } });
    await abrir();
    await waitFor(() => expect(app.aceite?.versao).toBe('1.4'));
    expect(pedidos('aceitar_termos').map(p => p.args)).toEqual([{ p_versao: '1.4' }]);
  });

  it('se o banco recusar, a tela pede como em qualquer conta (e não some a pergunta)', async () => {
    contas = criarContas({ metadata: { aurum_cadastro: { termosVersao: '1.4' } } });
    contas.recusar = ({ nome }) => (nome === 'aceitar_termos' ? { message: 'recusado', code: 'P0001' } : null);
    await abrir();
    await waitFor(() => expect(app.aceite).toBeTruthy());
    expect(app.aceite.versao).toBeNull();
  });
});

describe('conta sem a caixa', () => {
  it('fica por aceitar; com a Administração aberta, o aceite grava', async () => {
    contas = criarContas({ senhaAdm: '4321' });
    await abrir();
    await waitFor(() => expect(app.aceite).toBeTruthy());
    expect(app.aceite.versao).toBeNull();
    expect(await fazer(() => app.aceitarTermos('1.4'))).toMatch(/Abra a Administração/);
    await fazer(() => app.abrirAdministracao('4321'));
    expect(await fazer(() => app.aceitarTermos('1.4'))).toBeNull();
    expect(app.aceite.versao).toBe('1.4');
  });

  it('banco sem a M69 ou sem resposta: nada é cobrado', async () => {
    contas = criarContas();
    contas.recusar = ({ nome }) => (nome === 'meu_aceite' ? { message: 'Could not find the function', code: 'PGRST202' } : null);
    await abrir();
    await fazer(() => new Promise(r => setTimeout(r, 50)));
    expect(app.aceite).toBeNull();
  });
});

it('o cadastro não guarda mais o aceite nos ajustes da casa', async () => {
  contas = criarContas({ semPerfil: true, metadata: { aurum_cadastro: { nome: 'Ana', nomeRestaurante: 'Casa Nova', produto: 'etiquetas', cidade: 'Recife', uf: 'PE', termosVersao: '1.4' } } });
  await abrir();
  await waitFor(() => expect(app.aceite?.versao).toBe('1.4'));
  const [semeado] = pedidos('salvar_documento');
  expect(semeado.args.p_dados).toEqual({ estabelecimento: { cidade: 'Recife - PE' } });
});
