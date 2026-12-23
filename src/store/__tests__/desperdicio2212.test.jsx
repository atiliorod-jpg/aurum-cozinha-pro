// @vitest-environment jsdom
// =====================================================================
//  O DIA DE USO DA EQUIPE, COM O APP INTEIRO (auditoria de 22/12/2026)
//
//  Um login num aparelho em 2028 deixava 2028 como o "dia mais novo" da conta
//  para sempre: quem entrava depois ganhava 2028, e ninguém mais saía da lista
//  por 60 dias parado. Aqui: o AppProvider de verdade sobre o servidor de
//  mentira. A regra está em src/utils/usoEquipe.js.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';

const palco = vi.hoisted(() => ({ servidor: null, auth: null }));
vi.mock('../../lib/supabase', () => ({
  supabase: new Proxy({}, { get: (_alvo, nome) => palco.servidor.supabase[nome] }),
}));
vi.mock('../AuthContext', () => ({ useAuth: () => palco.auth }));
vi.mock('../../lib/presenca', () => ({ iniciarPresenca: () => () => {} }));
vi.mock('../../lib/relatarErro', () => ({ relatarErro: vi.fn() }));
vi.mock('../../lib/registrosLocais', () => ({
  lerRegistrosLocais: async () => null, gravarRegistrosLocais: async () => {}, apagarRegistrosLocais: async () => {},
}));

import { AppProvider, useApp } from '../AppContext';
import { criarServidor } from './servidorDeMentira';

vi.setConfig({ testTimeout: 30_000 });

const RID = 'casa-a';
const DONA = { usuarioId: 'u1', nome: 'Maria', cargo: 'cozinha', cargoDaConta: 'diretoria', restauranteId: RID, restauranteNome: 'Casa A', produto: 'completo' };
const HOJE = new Date(2026, 11, 22, 12, 0);
const EM_2028 = new Date(2028, 2, 1, 12, 0);
// o que o login mede: a hora do servidor menos a do aparelho
const medida = (aparelho) => ({ confirmadoEm: HOJE.getTime(), desvioMs: HOJE - aparelho });
// n dias antes de 22/12/2026
const antes = (n) => new Date(Date.UTC(2026, 11, 22) - n * 86_400_000).toISOString().slice(0, 10);

let app;
const espiar = (valor) => { app = valor; };
const Sonda = () => { espiar(useApp()); return null; };
const Tela = () => <AppProvider><Sonda /></AppProvider>;
const uso = () => palco.servidor.doc('usoEquipe')?.dados;
const abrir = async () => {
  const aberto = render(<Tela />);
  await waitFor(() => expect(app.nuvemCarregada).toBe(true));
  return aberto;
};
const fazer = (gesto) => act(async () => { await gesto(); });
const assentar = () => fazer(() => new Promise(r => { setTimeout(r, 60); }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(HOJE);
  localStorage.clear();
  palco.servidor = criarServidor({ rid: RID });
  palco.auth = { sessao: DONA, impersonando: null, administracaoAberta: false, confirmacao: medida(HOJE) };
  vi.stubGlobal('fetch', async () => new Response(''));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  palco.servidor.gravarDoc('produtos', [{ id: 'frango', nome: 'Frango', categoria: 'Carnes', unidade: 'kg', min: 0, max: 0, ativo: true }]);
  palco.servidor.gravarDoc('prefs', { guia: true, gramaturasMigradas: true, produtoVisto: 'completo' });
  palco.servidor.gravarDoc('pessoas', ['Maria', 'João']);
  palco.servidor.gravarDoc('usoEquipe', { dias: [antes(1)], nomes: { Maria: antes(1), João: antes(1) } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('o dia do uso é o do servidor', () => {
  it('⚠️ entrar (e cadastrar alguém) num aparelho em 2028 guarda o dia de verdade', async () => {
    vi.setSystemTime(EM_2028);
    palco.auth.confirmacao = medida(EM_2028);
    await abrir();
    await fazer(() => app.marcarUsoDaPessoa('Maria'));
    await waitFor(() => expect(uso()).toEqual({ dias: ['2026-12-22', antes(1)], nomes: { Maria: '2026-12-22', João: antes(1) } }));
    await fazer(() => app.addPessoa('Nova'));
    await waitFor(() => expect(uso().nomes).toEqual({ Maria: '2026-12-22', João: antes(1), Nova: '2026-12-22' }));
    expect(uso().dias).toEqual(['2026-12-22', antes(1)]);
  });

  it('⚠️ ao abrir, a limpeza espera a hora ser conferida (senão daria 2028 a quem não tem data)', async () => {
    vi.setSystemTime(EM_2028);
    palco.auth.confirmacao = { confirmadoEm: null, desvioMs: 0, semInternet: false };
    palco.servidor.gravarDoc('pessoas', ['Maria', 'João', 'Nova']);
    const aberto = await abrir();
    await assentar();
    expect(uso().nomes.Nova).toBeUndefined();
    palco.auth = { ...palco.auth, confirmacao: medida(EM_2028) }; // o login terminou de conferir
    aberto.rerender(<Tela />);
    await waitFor(() => expect(uso().nomes).toEqual({ Maria: antes(1), João: antes(1), Nova: '2026-12-22' }));
  });
});

describe('a conta que já estava com a data do futuro', () => {
  it('⚠️ se conserta ao abrir o app, e ninguém some da lista por causa disso', async () => {
    const sessenta = Array.from({ length: 59 }, (_, i) => antes(i + 1));
    palco.servidor.gravarDoc('usoEquipe', {
      dias: ['2028-03-01', ...sessenta],
      nomes: { Maria: '2028-03-01', João: antes(1) }, // Maria entrou pela última vez no aparelho adiantado
    });
    await abrir();
    await waitFor(() => expect(uso().nomes).toEqual({ Maria: '2026-12-22', João: antes(1) }));
    expect(uso().dias).toEqual(sessenta);
    await assentar();
    expect(palco.servidor.doc('pessoas').dados).toEqual(['Maria', 'João']);
    expect(app.pessoas).toEqual(['Maria', 'João']);
  });

  it('⚠️ e quem está parado há 60 dias volta a sair, como combinado', async () => {
    palco.servidor.gravarDoc('usoEquipe', {
      dias: ['2028-03-01', ...Array.from({ length: 59 }, (_, i) => antes(i + 1))],
      nomes: { Maria: antes(1), João: antes(60) }, // João: o último dia foi antes de todos os guardados
    });
    await abrir();
    // hoje a Maria entra: com ela, são 60 dias de uso sem o João
    await fazer(() => app.marcarUsoDaPessoa('Maria'));
    await waitFor(() => expect(uso().dias).toEqual(Array.from({ length: 60 }, (_, i) => antes(i))));
    expect(palco.servidor.doc('pessoas').dados).toEqual(['Maria', 'João']); // com 59 ele ainda ficava
    cleanup();
    localStorage.clear();
    await abrir();
    await waitFor(() => expect(palco.servidor.doc('pessoas').dados).toEqual(['Maria']));
  });
});
