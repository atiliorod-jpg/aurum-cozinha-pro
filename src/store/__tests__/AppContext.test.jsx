// @vitest-environment jsdom
// =====================================================================
//  O ARMAZENAMENTO DO APP, INTEIRO, com um servidor de mentira que cai e volta
//  (22/12/2026, auditoria de 21/12: sync-1 a sync-10 e banco-4)
//
//  Aqui não se lê o texto do código: monta o AppProvider de verdade, faz o que
//  a cozinha faz, derruba a internet, fecha e abre o app, e confere o que ficou
//  na TELA e no BANCO.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';

const palco = vi.hoisted(() => ({ servidor: null, auth: null, guardados: null, online: true }));
vi.mock('../../lib/supabase', () => ({
  supabase: new Proxy({}, { get: (_alvo, nome) => palco.servidor.supabase[nome] }),
}));
vi.mock('../AuthContext', () => ({ useAuth: () => palco.auth }));
vi.mock('../../lib/presenca', () => ({ iniciarPresenca: () => () => {} }));
vi.mock('../../lib/relatarErro', () => ({ relatarErro: vi.fn() }));
// o IndexedDB do aparelho (o jsdom não tem): na memória
vi.mock('../../lib/registrosLocais', () => ({
  lerRegistrosLocais: async (chave) => palco.guardados.get(chave) || null,
  gravarRegistrosLocais: async (chave, linhas, ate) => { palco.guardados.set(chave, JSON.parse(JSON.stringify({ linhas, ate }))); },
  apagarRegistrosLocais: async () => palco.guardados.clear(),
}));

import { AppProvider, useApp } from '../AppContext';
import { criarServidor } from './servidorDeMentira';
import { outboxGet, outboxMortos } from '../../lib/cache';
import { MAX_TENTATIVAS_OUTBOX } from '../../utils/outbox';
import { hoje } from '../../utils/formatters';
import { faltasDoPrimeiroUso } from '../../utils/primeiroUso';

// máquina ocupada não é defeito: aqui se mede o comportamento, não a pressa
vi.setConfig({ testTimeout: 30_000 });

const RID = 'casa-a';
const DONA = { usuarioId: 'u1', nome: 'Maria', cargo: 'cozinha', cargoDaConta: 'diretoria', restauranteId: RID, restauranteNome: 'Casa A', produto: 'completo' };
const item = (id, extra = {}) => ({ id, nome: id, categoria: 'Carnes', unidade: 'kg', min: 0, max: 0, ativo: true, ...extra });
const etiqueta = (id, extra = {}) => ({ id, nome: 'Frango', produtoId: 'frango', copias: 1, impressoEm: hoje(), validade: hoje(), medida: '1 kg', ...extra });

let app;
let avisos;
const espiar = (valor) => { app = valor; };
const Sonda = () => { espiar(useApp()); return null; };
const Tela = () => <AppProvider><Sonda /></AppProvider>;
const servidor = () => palco.servidor;
const fila = () => outboxGet(RID);

const internet = async (tem) => {
  palco.online = tem;
  servidor().modo = tem ? 'ok' : 'semRede';
  await act(async () => { window.dispatchEvent(new Event(tem ? 'online' : 'offline')); });
};
let aberto = null;
const abrir = async () => {
  aberto = render(<Tela />);
  await waitFor(() => expect(app.nuvemCarregada).toBe(true));
};
/** Fecha o app (ou o celular apaga) e abre de novo: só fica o que está no aparelho. */
const fechar = () => { aberto.unmount(); app = null; };
const assentar = async () => { await act(async () => { await new Promise(r => setTimeout(r, 30)); }); };
const fazer = async (gesto) => { let r; await act(async () => { r = await gesto(); }); return r; };
const semFila = () => waitFor(() => expect(fila()).toEqual([]));

beforeEach(() => {
  localStorage.clear();
  palco.servidor = criarServidor({ rid: RID });
  palco.guardados = new Map();
  palco.online = true;
  palco.auth = { sessao: DONA, impersonando: null, administracaoAberta: false };
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => palco.online });
  vi.stubGlobal('fetch', async () => { if (servidor().modo !== 'ok') throw new TypeError('Failed to fetch'); return new Response(''); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  avisos = [];
  for (const nome of ['aviso-da-fila', 'registro-recusado', 'escrita-bloqueada', 'fila-cheia']) {
    window.addEventListener(nome, anotar);
  }
  // a conta já tem itens
  servidor().gravarDoc('produtos', [item('frango', { nome: 'Frango' }), item('carne', { nome: 'Carne' })]);
  servidor().gravarDoc('prefs', { guia: true, gramaturasMigradas: true, produtoVisto: 'completo' });
});
const anotar = (e) => avisos.push([e.type, e.detail]);
afterEach(() => {
  cleanup();
  for (const nome of ['aviso-da-fila', 'registro-recusado', 'escrita-bloqueada', 'fila-cheia']) window.removeEventListener(nome, anotar);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const entrada = (quantidade = 1) => ({ data: hoje(), itens: [{ produtoId: 'frango', quantidade }] });

describe('lançamentos sem internet', () => {
  it('com internet: vai na hora, uma vez, e a fila fica vazia', async () => {
    await abrir();
    await fazer(() => app.addEntrada(entrada(3)));
    await semFila();
    expect(servidor().vivos('entrada')).toHaveLength(1);
    expect(app.entradas).toHaveLength(1);
    expect(app.estoque.frango).toBe(3);
  });

  it('a tarde inteira sem internet, app fechado e reaberto: tudo sobe na volta, sem repetir (sync-1)', async () => {
    await abrir();
    await internet(false);
    for (let n = 1; n <= 12; n++) await fazer(() => app.addEntrada(entrada(1)));
    expect(app.entradas).toHaveLength(12);
    // abre e fecha mais vezes do que o limite de tentativas
    for (let vez = 0; vez <= MAX_TENTATIVAS_OUTBOX; vez++) {
      fechar();
      await abrir();
      expect(app.entradas).toHaveLength(12);
    }
    expect(outboxMortos(RID)).toHaveLength(0);
    await internet(true);
    await semFila();
    expect(servidor().vivos('entrada')).toHaveLength(12);
    expect(app.entradas).toHaveLength(12);
  });

  it('aparelho reaberto sem internet: itens, equipe, senhas e lançamentos continuam lá', async () => {
    servidor().gravarDoc('pessoas', ['Ana', 'Bia']);
    servidor().gravarDoc('senhasEquipe', { Ana: { s: 'sal', h: 'resumo', i: 1 } });
    servidor().gravarRegistro({ id: 'e1', restaurante_id: RID, tipo: 'entrada', ts: 1, dados: { itens: [{ produtoId: 'frango', quantidade: 7 }] } });
    await abrir();
    fechar();
    palco.online = false; servidor().modo = 'semRede';
    await abrir();
    expect(app.pessoas).toEqual(['Ana', 'Bia']);
    expect(app.senhasEquipe).toEqual({ Ana: { s: 'sal', h: 'resumo', i: 1 } });
    expect(app.produtos.map(p => p.nome).sort()).toEqual(['Carne', 'Frango']);
    expect(app.entradas.map(e => e.id)).toEqual(['e1']);
    expect(app.estoque.frango).toBe(7);
  });

  it('o servidor caiu, e não a internet: sobe sozinho quando ele volta, sem ninguém reabrir o app', async () => {
    await abrir();
    servidor().modo = 'fora';
    await fazer(() => app.addEntrada(entrada(1)));
    await assentar();
    expect(servidor().vivos('entrada')).toHaveLength(0);
    servidor().modo = 'ok';
    // o próximo gesto (ou a nova tentativa marcada) leva o que ficou
    await fazer(() => app.addEntrada(entrada(2)));
    await semFila();
    expect(servidor().vivos('entrada')).toHaveLength(2);
  });

  it('fechou o app com o pedido no caminho: não perde, não duplica e não vira aviso vermelho', async () => {
    await abrir();
    let soltar;
    servidor().segurar = (p) => (/impressoes|registros\.upsert/.test(p.nome) ? new Promise(r => { soltar = r; }) : null);
    await fazer(() => { app.registrarImpressoes([{ id: 'i1', item: 'Frango', copias: 2 }]); app.addEntrada(entrada(5)); });
    await assentar();
    expect(fila().length).toBeGreaterThan(0);
    fechar(); // o banco gravou a impressão, mas a resposta nunca chegou
    servidor().segurar = null;
    await abrir();
    await semFila();
    soltar?.();
    expect(servidor().bd.impressoes).toHaveLength(1);
    expect(servidor().vivos('entrada')).toHaveLength(1);
    expect(app.mortos).toEqual([]);
  });

  it('apagou o que nem tinha subido: nunca vai ao banco (e não ressuscita)', async () => {
    await abrir();
    await internet(false);
    const novo = await fazer(() => app.addSaida({ data: hoje(), destino: 'salao', itens: [{ produtoId: 'frango', quantidade: 1 }] }));
    await fazer(() => app.removeSaida(novo.id));
    expect(app.saidas).toEqual([]);
    await internet(true);
    await semFila();
    expect(servidor().bd.registros.filter(r => r.tipo === 'saida')).toEqual([]);
  });

  it('apagou um que o banco gravou sem a resposta chegar: apaga lá também (sync-8)', async () => {
    await abrir();
    servidor().perder = (p) => p.nome === 'registros.upsert';
    const novo = await fazer(() => app.addEntrada(entrada(1)));
    await assentar();
    servidor().perder = null;
    expect(servidor().vivos('entrada')).toHaveLength(1);
    await fazer(() => app.removeEntrada(novo.id));
    await semFila();
    expect(servidor().vivos('entrada')).toHaveLength(0);
    expect(app.entradas).toEqual([]);
  });

  it('o banco nunca vai aceitar: sai da tela na hora e a pessoa fica sabendo', async () => {
    await abrir();
    servidor().recusar = (p) => (p.nome === 'registros.upsert' ? { message: 'new row for relation "registros" violates check constraint "registros_tipo_check"' } : null);
    await fazer(() => app.addEntrada(entrada(1)));
    await semFila();
    expect(app.entradas).toEqual([]);
    expect(avisos.map(a => a[0])).toContain('registro-recusado');
  });
});

describe('dois aparelhos', () => {
  it('a saída apagada no outro aparelho enquanto este dormia some daqui (sync-7)', async () => {
    servidor().gravarRegistro({ id: 's1', restaurante_id: RID, tipo: 'saida', ts: 1, dados: { itens: [{ produtoId: 'frango', quantidade: 2 }] } });
    servidor().gravarRegistro({ id: 'e1', restaurante_id: RID, tipo: 'entrada', ts: 1, dados: { itens: [{ produtoId: 'frango', quantidade: 9 }] } });
    await abrir();
    expect(app.saidas.map(x => x.id)).toEqual(['s1']);
    fechar();
    servidor().gravarRegistro({ id: 's1', deleted: true });
    await abrir();
    expect(app.saidas).toEqual([]);
    expect(app.entradas.map(x => x.id)).toEqual(['e1']);
  });

  it('o tempo real caiu e voltou sozinho: relê o que passou nesse meio tempo', async () => {
    await abrir();
    servidor().tempoReal = false;
    servidor().gravarRegistro({ id: 'e9', restaurante_id: RID, tipo: 'entrada', ts: 5, dados: { itens: [{ produtoId: 'frango', quantidade: 4 }] } });
    servidor().tempoReal = true;
    expect(app.entradas).toEqual([]);
    await act(async () => { servidor().reconectar(); });
    await waitFor(() => expect(app.entradas.map(x => x.id)).toEqual(['e9']));
  });

  it('item mudado aqui sem internet e item criado lá: ficam os dois', async () => {
    await abrir();
    await internet(false);
    await fazer(() => app.setProdutos(app.produtos.map(p => (p.id === 'frango' ? { ...p, nome: 'Frango inteiro' } : p))));
    servidor().gravarDoc('produtos', [...servidor().doc('produtos').dados, item('peixe', { nome: 'Peixe' })]);
    await internet(true);
    await semFila();
    const nomes = (lista) => lista.map(p => p.nome).sort();
    expect(nomes(servidor().doc('produtos').dados)).toEqual(['Carne', 'Frango inteiro', 'Peixe']);
    await waitFor(() => expect(nomes(app.produtos)).toEqual(['Carne', 'Frango inteiro', 'Peixe']));
  });

  it('os dois mudam ao mesmo tempo, com internet: ninguém precisa refazer', async () => {
    await abrir();
    servidor().tempoReal = false; // este aparelho ainda não soube da mudança de lá
    servidor().gravarDoc('categorias', ['Carnes', 'De lá']);
    await fazer(() => app.setCategorias([...app.categorias, 'Daqui']));
    await semFila();
    expect(servidor().doc('categorias').dados).toEqual(expect.arrayContaining(['De lá', 'Daqui']));
    expect(app.categorias).toEqual(expect.arrayContaining(['De lá', 'Daqui']));
  });

  it('a leitura não desfaz na tela o que ainda não subiu', async () => {
    await abrir();
    servidor().recusar = (p) => (p.nome === 'salvar_documento' ? { message: 'canceling statement due to statement timeout', code: '57014', status: 500 } : null);
    await fazer(() => app.setProdutos([...app.produtos, item('novo', { nome: 'Novo' })]));
    await assentar();
    fechar();
    await abrir(); // o banco responde a leitura SEM o item novo
    expect(app.produtos.map(p => p.id)).toContain('novo');
    // e o tempo real de outra mudança também não o tira
    await act(async () => { servidor().gravarDoc('produtos', [item('frango', { nome: 'Mudou lá' })]); });
    expect(app.produtos.map(p => p.nome).sort()).toEqual(['Mudou lá', 'Novo']);
  });

  it('mínimo e máximo de um item não apagam os de outro, mudados lá', async () => {
    servidor().gravarDoc('metas', { frango: { min: 1, max: 2 }, carne: { min: 1, max: 2 } });
    await abrir();
    await internet(false);
    await fazer(() => app.setProdutos(app.produtos.map(p => (p.id === 'frango' ? { ...p, min: 5, max: 9 } : p))));
    servidor().gravarDoc('metas', { frango: { min: 1, max: 2 }, carne: { min: 7, max: 8 } });
    await internet(true);
    await semFila();
    expect(servidor().doc('metas').dados).toEqual({ frango: { min: 5, max: 9 }, carne: { min: 7, max: 8 } });
  });
});

describe('etiquetas e baixa', () => {
  it('impressa sem internet: aparece, sobrevive a fechar o app e sobe uma vez', async () => {
    await abrir();
    await internet(false);
    await fazer(() => app.adicionarEtiquetas([etiqueta('aaaa1111')]));
    fechar();
    await abrir();
    expect(app.etiquetasImpressas.map(e => e.id)).toEqual(['aaaa1111']);
    expect(app.etiquetaAindaSubindo(app.etiquetasImpressas[0])).toBe(true);
    await internet(true);
    await semFila();
    expect(servidor().bd.etiquetas.map(e => e.id)).toEqual(['aaaa1111']);
    expect(app.etiquetaAindaSubindo(app.etiquetasImpressas[0])).toBe(false);
  });

  it('a baixa feita sem internet continua valendo na tela depois de reler, e sobe depois da etiqueta', async () => {
    await abrir();
    await internet(false);
    await fazer(() => app.adicionarEtiquetas([etiqueta('bbbb2222', { copias: 2 })]));
    await fazer(() => app.baixarEtiqueta({ etq: app.etiquetasImpressas[0], acao: 'saida', potes: 1, quantidade: 1, destino: 'salao' }));
    expect(app.etiquetasImpressas[0].baixadas).toBe(1);
    fechar();
    await abrir();
    expect(app.etiquetasImpressas[0].baixadas).toBe(1);
    expect(app.saidas).toHaveLength(1);
    await internet(true);
    await semFila();
    expect(servidor().bd.etiquetas[0].baixadas).toBe(1);
    expect(servidor().vivos('saida')).toHaveLength(1);
    await assentar();
    expect(app.etiquetasImpressas[0].baixadas).toBe(1);
    expect(app.saidas).toHaveLength(1);
  });

  it('outro aparelho levou a última embalagem: a baixa daqui é desfeita E a pessoa é avisada', async () => {
    servidor().gravarEtiqueta(etiqueta('cccc3333'));
    await abrir();
    await internet(false);
    await fazer(() => app.baixarEtiqueta({ etq: app.etiquetasImpressas[0], acao: 'saida', potes: 1, quantidade: 1, destino: 'salao' }));
    expect(app.saidas).toHaveLength(1);
    const e = servidor().bd.etiquetas[0];
    Object.assign(e, { baixadas: 1, status: 'consumida', atualizado_em: servidor().agora() });
    await internet(true);
    await semFila();
    await waitFor(() => expect(app.saidas).toEqual([]));
    expect(avisos.find(a => a[0] === 'aviso-da-fila')?.[1]).toMatch(/já tinha saído por outro aparelho/);
    expect(servidor().vivos('saida')).toEqual([]);
  });

  it('desfez a baixa antes de ela subir: o banco nem fica sabendo', async () => {
    servidor().gravarEtiqueta(etiqueta('dddd4444'));
    await abrir();
    await internet(false);
    const b = await fazer(() => app.baixarEtiqueta({ etq: app.etiquetasImpressas[0], acao: 'usada', potes: 1 }));
    await fazer(() => app.desfazerBaixa(b));
    await internet(true);
    await semFila();
    expect(servidor().bd.baixas).toEqual([]);
    expect(app.etiquetasImpressas[0].baixadas || 0).toBe(0);
  });

  it('a etiqueta apagada pela conta dona não volta pelo documento antigo', async () => {
    servidor().gravarEtiqueta(etiqueta('eeee5555'));
    Object.assign(servidor().bd.etiquetas[0], { apagada_em: servidor().agora(), atualizado_em: servidor().agora() });
    servidor().gravarDoc('etiquetasImpressas', [etiqueta('eeee5555'), etiqueta('ffff6666')]);
    await abrir();
    // a outra, que o banco nunca teve, vira linha
    await semFila();
    expect(app.etiquetasImpressas.map(e => e.id)).toEqual(['ffff6666']);
    expect(servidor().bd.etiquetas.filter(e => !e.apagada_em).map(e => e.id)).toEqual(['ffff6666']);
  });

  it('a conta não está liberada: fica na fila com o motivo na tela, e sobe quando renovar', async () => {
    await abrir();
    servidor().liberada = false;
    await fazer(() => { app.registrarImpressoes([{ id: 'i7', item: 'Frango', copias: 1 }]); app.setCategorias(l => [...l, 'CALDOS']); });
    for (let n = 0; n < MAX_TENTATIVAS_OUTBOX + 1; n++) await act(async () => { window.dispatchEvent(new Event('forcar-sync')); await new Promise(r => setTimeout(r, 5)); });
    await waitFor(() => expect(app.motivoDaEspera).toMatch(/sem liberação/), { timeout: 2000 });
    expect({ mortos: app.mortos, naFila: fila().length }).toEqual({ mortos: [], naFila: 2 });
    servidor().liberada = true;
    await act(async () => { window.dispatchEvent(new Event('forcar-sync')); });
    await semFila();
    expect(servidor().bd.impressoes).toHaveLength(1);
    expect(servidor().doc('categorias').dados).toContain('CALDOS');
    await waitFor(() => expect(app.motivoDaEspera).toBe(''), { timeout: 2000 });
  });

  it('a data do aparelho está errada: o relatório de etiquetas para na primeira, e diz por quê', async () => {
    await abrir();
    servidor().recusarLinha = () => 'data';
    await fazer(() => app.registrarImpressoes([{ id: 'i8', item: 'Frango', copias: 1 }]));
    await waitFor(() => expect(app.mortos).toHaveLength(1), { timeout: 2000 });
    expect(app.mortos[0]._motivo).toMatch(/Confira a data e a hora/);
  });
});

describe('o que o banco recusa de vez', () => {
  it('para depois de 8 tentativas, aparece na tela, e "Tentar de novo" manda', async () => {
    await abrir();
    servidor().recusar = (p) => (p.nome === 'registros.upsert' ? { message: 'new row violates row-level security policy', code: '42501', status: 403 } : null);
    await fazer(() => app.addEntrada(entrada(1)));
    for (let n = 0; n < MAX_TENTATIVAS_OUTBOX; n++) await act(async () => { window.dispatchEvent(new Event('forcar-sync')); await new Promise(r => setTimeout(r, 5)); });
    await waitFor(() => expect(app.mortos).toHaveLength(1), { timeout: 2000 });
    expect(app.entradas).toHaveLength(1); // continua na tela
    expect(await fazer(() => app.esvaziarFila())).toEqual({ vivos: 0, mortos: 1 });
    servidor().recusar = null;
    await fazer(() => app.retentarMortos());
    await semFila();
    expect(servidor().vivos('entrada')).toHaveLength(1);
  });

  it('"Descartar" tira da tela e volta a valer o que o servidor tem', async () => {
    await abrir();
    servidor().recusar = (p) => (p.nome === 'salvar_documento' ? { message: 'Sem permissão para alterar o cadastro de itens.', code: 'P0001' } : null);
    await fazer(() => app.setProdutos([...app.produtos, item('novo')]));
    for (let n = 0; n < MAX_TENTATIVAS_OUTBOX; n++) await act(async () => { window.dispatchEvent(new Event('forcar-sync')); await new Promise(r => setTimeout(r, 5)); });
    await waitFor(() => expect(app.mortos).toHaveLength(1), { timeout: 2000 });
    expect(app.produtos.map(p => p.id)).toContain('novo');
    await fazer(() => app.descartarMortos());
    await waitFor(() => expect(app.produtos.map(p => p.id).sort()).toEqual(['carne', 'frango']));
    expect(fila()).toEqual([]);
  });

  it('custo digitado e a Administração fechou antes de subir: espera, e sobe quando ela abrir', async () => {
    palco.auth = { ...palco.auth, administracaoAberta: true, sessao: { ...DONA, cargo: 'diretoria' } };
    servidor().admAberta = true;
    await abrir();
    await internet(false);
    await fazer(() => app.setPrecos({ frango: { custo: 12, unidade: 'kg' } }));
    servidor().admAberta = false;
    palco.auth = { ...palco.auth, administracaoAberta: false, sessao: DONA };
    aberto.rerender(<Tela />);
    await internet(true);
    for (let n = 0; n < MAX_TENTATIVAS_OUTBOX + 2; n++) await act(async () => { window.dispatchEvent(new Event('forcar-sync')); await new Promise(r => setTimeout(r, 2)); });
    expect(outboxMortos(RID)).toHaveLength(0);
    expect(fila().filter(i => i.kind === 'doc')).toHaveLength(1);
    servidor().admAberta = true;
    palco.auth = { ...palco.auth, administracaoAberta: true, sessao: { ...DONA, cargo: 'diretoria' } };
    await act(async () => { aberto.rerender(<Tela />); });
    await semFila();
    expect(servidor().doc('precos').dados).toEqual({ frango: { custo: 12, unidade: 'kg' } });
  });
});

describe('a conta certa', () => {
  it('saiu e entrou outra casa: a fila da primeira espera, e nada dela vai para a segunda (sync-2)', async () => {
    await abrir();
    await internet(false);
    await fazer(() => app.addEntrada(entrada(1)));
    await fazer(() => app.registrarImpressoes([{ id: 'da-casa-a', item: 'Frango', copias: 1 }]));
    fechar();
    palco.auth = { ...palco.auth, sessao: { ...DONA, usuarioId: 'u2', restauranteId: 'casa-b' } };
    servidor().usuario = 'u2';
    await internet(true);
    await abrir();
    await assentar();
    expect(servidor().bd.impressoes).toEqual([]);
    expect(servidor().vivos('entrada')).toEqual([]);
    expect(fila().length).toBeGreaterThan(0);
  });

  it('trocou de casa NO MEIO da subida: o que falta da primeira não vai parar na segunda (sync-2)', async () => {
    await abrir();
    await internet(false);
    for (let n = 1; n <= 3; n++) await fazer(() => app.registrarImpressoes([{ id: `a${n}`, item: 'Frango', copias: 1 }]));
    let soltar;
    servidor().segurar = (p) => (p.nome === 'enviar_impressoes' && !soltar ? new Promise(r => { soltar = r; }) : null);
    await internet(true);
    await waitFor(() => expect(soltar).toBeTruthy());
    palco.auth = { ...palco.auth, sessao: { ...DONA, usuarioId: 'u2', restauranteId: 'casa-b' } };
    servidor().usuario = 'u2';
    await act(async () => { aberto.rerender(<Tela />); });
    await act(async () => { soltar(); });
    await assentar();
    // só a que já estava no ar quando a conta mudou
    expect(servidor().bd.impressoes.map(i => i.id)).toEqual(['a1']);
    expect(fila().map(i => i.payload.itens[0].id)).toEqual(['a2', 'a3']);
  });

  it('o login do aparelho não é o da tela (outra aba trocou de conta): não manda nada', async () => {
    await abrir();
    servidor().usuario = 'outra-pessoa';
    await fazer(() => app.registrarImpressoes([{ id: 'x1', item: 'Frango', copias: 1 }]));
    await assentar();
    expect(servidor().bd.impressoes).toEqual([]);
    servidor().usuario = 'u1';
    await act(async () => { window.dispatchEvent(new Event('forcar-sync')); });
    await semFila();
    expect(servidor().bd.impressoes).toHaveLength(1);
  });

  it('a trilha de quem saiu sem internet espera a pessoa voltar; o resto da casa sobe', async () => {
    await abrir();
    await internet(false);
    await fazer(() => app.logAudit('fechou o turno'));
    await fazer(() => app.registrarImpressoes([{ id: 'x2', item: 'Frango', copias: 1 }]));
    fechar();
    palco.auth = { ...palco.auth, sessao: { ...DONA, usuarioId: 'u3', nome: 'João' } };
    servidor().usuario = 'u3';
    await internet(true);
    await abrir();
    await waitFor(() => expect(fila().map(i => i.kind)).toEqual(['auditoria']));
    expect(servidor().vivos('auditoria')).toEqual([]);
    fechar();
    palco.auth = { ...palco.auth, sessao: DONA };
    servidor().usuario = 'u1';
    await abrir();
    await semFila();
    expect(servidor().vivos('auditoria').map(r => r.dados.usuario)).toEqual(['u1']);
    // e aparece uma vez só na tela, mesmo com a hora do banco diferente
    await waitFor(() => expect(app.auditoria.filter(a => a.acao === 'fechou o turno')).toHaveLength(1));
  });
});

describe('modo suporte', () => {
  const suporte = (podeMexer) => {
    palco.auth = {
      sessao: { usuarioId: 'aurum', eSuperAdmin: true, cargo: null, restauranteId: null },
      impersonando: { restauranteId: RID, restauranteNome: 'Casa A', podeMexer, produto: 'completo' },
      administracaoAberta: false,
    };
    servidor().usuario = 'aurum';
  };

  it('só leitura: nada entra na fila nem vai ao banco', async () => {
    suporte(false);
    servidor().gravarDoc('locais', []); // documento antigo, sem o destino fixo: o suporte não conserta sozinho
    const antes = JSON.stringify(servidor().bd.documentos);
    await abrir();
    await fazer(() => { app.setProdutos([]); app.addEntrada(entrada(1)); app.adicionarEtiquetas([etiqueta('zzzz0000')]); app.setPref('guia', false); });
    await assentar();
    expect(fila()).toEqual([]);
    expect(JSON.stringify(servidor().bd.documentos)).toBe(antes);
    expect(app.entradas).toEqual([]);
    expect(avisos.map(a => a[0])).toContain('escrita-bloqueada');
  });

  it('edição autorizada: conserta item e lançamento; etiqueta, preferência e custo são da casa (sync-10)', async () => {
    suporte(true);
    await abrir();
    await fazer(() => app.setProdutos(app.produtos.map(p => (p.id === 'frango' ? { ...p, nome: 'Frango certo' } : p))));
    await semFila();
    expect(servidor().doc('produtos').dados.map(p => p.nome)).toContain('Frango certo');
    expect(avisos).toEqual([]);
    await fazer(() => {
      app.adicionarEtiquetas([etiqueta('zzzz0001')]); app.registrarImpressoes([{ id: 'imp', copias: 1 }]);
      app.setPref('guia', false); app.setPrecos({ frango: { custo: 1 } });
    });
    await assentar();
    expect(fila()).toEqual([]);
    expect(app.etiquetasImpressas).toEqual([]);
    expect(servidor().doc('prefs').dados.guia).toBe(true);
    // a visita não vira ação na trilha da casa, nem "acabou de subir de plano"
    expect(servidor().vivos('auditoria')).toEqual([]);
    expect(servidor().doc('prefs').dados.upgradeEm).toBeUndefined();
  });
});

describe('subiu de plano', () => {
  it('o aviso aparece também no aparelho que já tinha a conta guardada', async () => {
    servidor().gravarDoc('prefs', { guia: true, gramaturasMigradas: true, produtoVisto: 'etiquetas' });
    palco.auth = { ...palco.auth, sessao: { ...DONA, produto: 'etiquetas' } };
    await abrir();
    fechar();
    palco.auth = { ...palco.auth, sessao: DONA }; // a Aurum mudou o plano no painel
    await abrir();
    await waitFor(() => expect(servidor().doc('prefs').dados.upgradeEm).toBe(hoje()));
    expect(app.prefs).toMatchObject({ produtoVisto: 'completo', upgradeEm: hoje() });
  });

  it('conta que já estava no plano não recebe aviso nenhum', async () => {
    await abrir();
    await semFila();
    fechar();
    await abrir();
    await assentar();
    expect(servidor().doc('prefs').dados.upgradeEm).toBeUndefined();
  });
});

describe('apagar tudo e restaurar cópia (banco-4)', () => {
  const lancar = () => {
    servidor().gravarRegistro({ id: 'velha', restaurante_id: RID, tipo: 'entrada', ts: 1, dados: { itens: [] } });
    servidor().gravarRegistro({ id: 'doSeco', restaurante_id: RID, tipo: 'seco:entrada', ts: 1, dados: { itens: [] } });
  };
  const copia = {
    produtos: [item('frango', { nome: 'Da cópia', min: 3, max: 6 })],
    entradas: [{ id: 'daCopia', ts: 2, itens: [{ produtoId: 'frango', quantidade: 1 }] }],
  };

  it('"Apagar todos os registros" sem internet: só os desta cozinha, e o que entrou depois fica', async () => {
    lancar();
    await abrir();
    await internet(false);
    await fazer(() => app.limparTudo());
    expect(app.entradas).toEqual([]);
    const nova = await fazer(() => app.addEntrada(entrada(1)));
    fechar();
    await abrir();
    expect(app.entradas.map(e => e.id)).toEqual([nova.id]);
    await internet(true);
    await semFila();
    expect(servidor().vivos('entrada').map(r => r.id)).toEqual([nova.id]);
    expect(servidor().vivos('seco:entrada')).toHaveLength(1);
  });

  it('restaurar: o que está na cópia entra, o resto DESTA cozinha sai, e o mín/máx fica neste estoque', async () => {
    lancar();
    await abrir();
    await fazer(() => app.importarBackup(copia));
    await semFila();
    expect(servidor().vivos('entrada').map(r => r.id)).toEqual(['daCopia']);
    expect(servidor().vivos('seco:entrada')).toHaveLength(1);
    expect(app.entradas.map(e => e.id)).toEqual(['daCopia']);
    expect(app.produtos).toMatchObject([{ id: 'frango', nome: 'Da cópia', min: 3, max: 6 }]);
    expect(servidor().doc('metas').dados.frango).toMatchObject({ min: 3, max: 6 });
    expect(servidor().doc('produtos').dados[0].min ?? 0).toBe(0); // a lista de itens é de todos os estoques
  });

  it('sem internet, ou o banco recusa no meio: diz o que houve e nada muda, nem aqui nem lá', async () => {
    lancar();
    await abrir();
    await internet(false);
    await expect(fazer(() => app.importarBackup(copia))).rejects.toThrow(/precisa de internet/);
    await internet(true);
    servidor().recusar = (p) => (p.nome === 'registros.upsert' ? { message: 'new row violates row-level security policy', code: '42501', status: 403 } : null);
    await expect(fazer(() => app.importarBackup(copia))).rejects.toThrow(/Nada foi apagado/);
    expect(servidor().vivos('entrada').map(r => r.id)).toEqual(['velha']);
    expect(app.entradas.map(e => e.id)).toEqual(['velha']);
    expect(app.produtos.map(p => p.nome).sort()).toEqual(['Carne', 'Frango']);
  });
});

// ── A demonstração (22/12/2026, auditoria: acesso-7) ─────────────────────
describe('a demonstração já nasce pronta para imprimir', () => {
  it.each(['etiquetas', 'completo'])('plano %s: tem equipe e endereço, então o cartão do primeiro uso não aparece', async (produto) => {
    palco.auth = {
      sessao: { usuarioId: 'demo', nome: 'Visitante', cargo: 'cozinha', cargoDaConta: 'diretoria', restauranteId: 'demo', restauranteNome: 'Restaurante Exemplo', produto, demo: true },
      impersonando: null, administracaoAberta: false,
    };
    render(<Tela />);
    await waitFor(() => expect(app.pessoas.length).toBeGreaterThan(0));
    expect(faltasDoPrimeiroUso({ pessoas: app.pessoas, prefs: app.prefs, ehDiretoria: true, prefsConhecidas: app.prefsConhecidas }).mostrar).toBe(false);
    expect(app.prefs.estabelecimento.endereco).toBeTruthy();
  });
});
