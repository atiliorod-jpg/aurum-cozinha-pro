// @vitest-environment jsdom
// O painel da Aurum e a autorização do cliente (M69, 24/12/2026): a lista vem
// do banco já filtrada, devolver versão pede "Ver e editar", os motivos moram
// nas notas, e a cópia antes de apagar abre (e fecha) a própria porta.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
const banco = vi.hoisted(() => ({ contas: [], rpc: {}, chamadas: [], tabelas: [], colunas: '', auth: {} }));
vi.mock('../../lib/supabase', () => {
  const rpc = (nome, args) => {
    banco.chamadas.push([nome, args]);
    let r;
    try { r = { data: banco.rpc[nome] ? banco.rpc[nome](args) : [], error: null }; }
    catch (e) { r = { data: null, error: { message: e.message } }; }
    return Object.assign(Promise.resolve(r), { range: async () => r });
  };
  const from = (tabela) => {
    banco.tabelas.push(tabela); banco.chamadas.push([`ler ${tabela}`]);
    const q = { select: (c) => { if (tabela === 'restaurantes' && !banco.colunas) banco.colunas = c; return q; }, order: () => q, in: () => q, eq: () => q, range: () => q,
      then: (ok, erro) => Promise.resolve({ data: tabela === 'restaurantes' ? structuredClone(banco.contas) : [], error: null }).then(ok, erro) };
    return q;
  };
  return { supabase: { rpc, from, auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } } };
});
vi.mock('../../store/AuthContext', () => ({ useAuth: () => banco.auth }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
vi.mock('../../components/ErrosDosAparelhos', () => ({ default: () => null }));

import Admin from '../Admin';
import { UIProvider } from '../../store/UIContext';

const emDias = (n) => new Date(Date.now() + n * 86400000).toISOString();
const conta = (extra) => ({ id: 'r1', nome: 'Cozinha Teste', created_at: emDias(-100), assinatura_ate: emDias(5), produto: 'etiquetas', regime: 'pagante', aparelhos_extras: 0, ...extra });
const nomes = () => banco.chamadas.map(([n]) => n);
const args = (nome) => banco.chamadas.filter(([n]) => n === nome).map(([, a]) => a);
const tecla = (nome) => userEvent.click(screen.getByRole('button', { name: nome }));

async function abrir({ rpc = {}, contas = [conta()], entrar = vi.fn(async () => null) } = {}) {
  Object.assign(banco, { contas, rpc, chamadas: [], tabelas: [], colunas: '', auth: { sessao: { eSuperAdmin: true, email: 'aurum@teste.invalid' }, verComoRestaurante: entrar, entrarDemo: vi.fn() } });
  render(<MemoryRouter><UIProvider><Admin /></UIProvider></MemoryRouter>);
  await waitFor(() => expect(document.body.textContent).not.toMatch(/Carregando restaurantes/));
  await act(async () => { await new Promise(ok => setTimeout(ok, 0)); });
  await tecla('Abrir Cozinha Teste');
  return { entrar };
}
const autoriza = (pode_mexer) => ({ suportes_abertos: () => [{ restaurante_id: 'r1', ate: emDias(0.5), pode_mexer }] });

beforeEach(() => { Element.prototype.scrollIntoView = () => {}; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('quem autorizou o suporte', () => {
  it('vem do banco: o painel não lê mais os ajustes das casas, nem os motivos na linha do cliente', async () => {
    await abrir({ rpc: autoriza(false) });
    expect(banco.tabelas).not.toContain('documentos');
    expect(banco.colunas).not.toMatch(/motivo/);
    expect(screen.getByRole('button', { name: 'Ver como este restaurante (somente leitura)' })).toBeTruthy();
  });

  it('entrar espera o banco; recusou, diz o motivo e fica no painel', async () => {
    const { entrar } = await abrir({ rpc: autoriza(true), entrar: vi.fn(async () => 'Esta casa não autorizou o suporte, ou a autorização acabou.') });
    await tecla('Entrar como este restaurante (pode EDITAR)');
    expect(entrar).toHaveBeenCalledWith('r1', 'Cozinha Teste', 'etiquetas');
    expect(await screen.findByText(/Não entrou: Esta casa não autorizou/)).toBeTruthy();
  });
});

describe('devolver uma versão antiga', () => {
  const historico_restaurante = () => [{ id: 'h1', chave: 'produtos', versao: 3, criado_em: emDias(-2), itens: 10, bytes: 1 }];
  it.each([['sem autorização', {}], ['com "só visualizar"', autoriza(false)]])('%s: o botão fica desligado e a tela diz o que pedir', async (_n, rpc) => {
    await abrir({ rpc: { ...rpc, historico_restaurante } });
    await tecla('Histórico e restaurar');
    expect((await screen.findByRole('button', { name: 'Restaurar' })).disabled).toBe(true);
    expect(screen.getByText(/peça que o cliente autorize “Ver e editar”/)).toBeTruthy();
  });
  it('com "Ver e editar": devolve', async () => {
    await abrir({ rpc: { ...autoriza(true), historico_restaurante } });
    await tecla('Histórico e restaurar');
    await userEvent.click(await screen.findByRole('button', { name: 'Restaurar' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(args('restaurar_documento')).toEqual([{ p_hist: 'h1' }]));
  });
});

describe('o que é só da Aurum', () => {
  it('os motivos do desconto e da cortesia vêm das notas', async () => {
    await abrir({
      contas: [conta({ regime: 'cortesia', cortesia_ate: null, desconto_tipo: 'percentual', desconto_valor: 10 })],
      rpc: { notas_admin_todas: () => [{ restaurante_id: 'r1', notas: '', desconto_motivo: 'indicou dois clientes', regime_motivo: 'parceria' }] },
    });
    expect(document.body.textContent).toMatch(/Cortesia: parceria/);
    expect(document.body.textContent).toMatch(/indicou dois clientes/);
  });
  it('mostra quem aceitou os Termos, e quem ainda usa a senha inicial', async () => {
    await abrir({ rpc: { aceites_admin: () => [{ restaurante_id: 'r1', versao: '1.4', aceito_em: '2026-12-24T15:00:00Z', senha_inicial: true }] } });
    expect(document.body.textContent).toMatch(/Termos: versão 1\.4, em 24\/12\/2026 · ainda com a senha inicial/);
    cleanup();
    await abrir({ rpc: { aceites_admin: () => [{ restaurante_id: 'r1', versao: null, senha_inicial: false }] } });
    expect(document.body.textContent).toMatch(/Termos: ainda não aceitos/);
  });
});

describe('a cópia antes de apagar a conta', () => {
  beforeEach(() => {
    vi.spyOn(window, 'prompt').mockReturnValue('Cozinha Teste');
    URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  const apagar = async () => userEvent.click(screen.getByText(/^Apagar .*definitivamente$/));

  it('abre com o nome digitado, lê, e fecha a porta', async () => {
    const servidor = vi.fn(async () => new Response(JSON.stringify({ ok: true, usuariosApagados: 1 })));
    vi.stubGlobal('fetch', servidor);
    await abrir();
    await apagar();
    await waitFor(() => expect(servidor).toHaveBeenCalled());
    expect(args('abrir_copia_para_apagar')).toEqual([{ p_restaurante: 'r1', p_confirmacao: 'Cozinha Teste' }]);
    const ordem = nomes().filter(n => /copia|ler documentos|ler registros|sair_do/.test(n));
    expect(ordem).toEqual(['abrir_copia_para_apagar', 'ler documentos', 'ler registros', 'sair_do_suporte']);
  });

  it('se o banco não abrir a leitura, nada é apagado', async () => {
    const servidor = vi.fn();
    vi.stubGlobal('fetch', servidor);
    await abrir({ rpc: { abrir_copia_para_apagar: () => { throw new Error('não'); } } });
    await apagar();
    expect(await screen.findByText('Não consegui baixar a cópia. Nada foi apagado.')).toBeTruthy();
    expect(servidor).not.toHaveBeenCalled();
    expect(nomes()).not.toContain('ler documentos');
  });
});
