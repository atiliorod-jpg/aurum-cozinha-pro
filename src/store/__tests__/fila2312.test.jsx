// @vitest-environment jsdom
// =====================================================================
//  A FILA DE ENVIO, SEGUNDA CONFERÊNCIA (23/12/2026, auditoria)
//
//  O que ainda se perdia, ou voltava sem ser chamado: o banco que tropeça uma
//  vez (500), a mudança recusada que ficou parada, a cópia no estoque errado,
//  a fila que a versão anterior deixou e duas casas no mesmo aparelho.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from '@testing-library/react';

const palco = vi.hoisted(() => ({ servidor: null, auth: null, guardados: null, online: true }));
vi.mock('../../lib/supabase', () => ({ supabase: new Proxy({}, { get: (_a, nome) => palco.servidor.supabase[nome] }) }));
vi.mock('../AuthContext', () => ({ useAuth: () => palco.auth }));
vi.mock('../../lib/presenca', () => ({ iniciarPresenca: () => () => {} }));
vi.mock('../../lib/relatarErro', () => ({ relatarErro: vi.fn() }));
vi.mock('../../lib/registrosLocais', () => ({
  lerRegistrosLocais: async (c) => palco.guardados.get(c) || null,
  gravarRegistrosLocais: async (c, linhas, ate) => { palco.guardados.set(c, JSON.parse(JSON.stringify({ linhas, ate }))); },
  apagarRegistrosLocais: async () => palco.guardados.clear(),
}));

import { criarPalco, RID, DONA, item, entrada, etiqueta } from './palcoDaFila';
import { cacheGet, outboxMortos, outboxSoNaMemoria } from '../../lib/cache';
import { registrarDescarte } from '../../lib/descartes';
import { hoje } from '../../utils/formatters';

vi.setConfig({ testTimeout: 40_000 });
const p = criarPalco(palco);
beforeEach(() => p.preparar());
afterEach(() => p.desmontar());

const TROPECO = { message: 'canceling statement due to statement timeout', code: '57014', status: 500 };
const RLS = { message: 'new row violates row-level security policy for table "documentos"', code: '42501', status: 403 };
const TRES_SEMANAS = 21 * 86400_000;
const reg = (id, tipo = 'entrada', extra = {}) => ({ id, restaurante_id: RID, tipo, ts: Date.now() - 1000, dados: { data: hoje(), itens: [{ produtoId: 'frango', quantidade: 5 }] }, ...extra });
const semear = (itens) => localStorage.setItem(`pe::${RID}::_outbox`, JSON.stringify(itens));
const forcar = async () => { await act(async () => { window.dispatchEvent(new Event('forcar-sync')); }); await p.assentar(40); };
/** O banco erra as primeiras `vezes` deste pedido. */
const tropecar = (nome, vezes = 1) => { let n = vezes; p.servidor().recusar = (q) => (q.nome === nome && n > 0 ? (n -= 1, TROPECO) : null); };
const comPrazo = (dias) => (l) => l.map(x => (x.id === 'frango' ? { ...x, validades: { resfriado: dias } } : x));
const prazoNaTela = () => p.app.produtos.find(x => x.id === 'frango').validades?.resfriado;
const prazoNoBanco = () => p.servidor().doc('produtos').dados.find(x => x.id === 'frango').validades?.resfriado;
const linhaDeDescarte = (id) => ({ id, quando: new Date().toISOString(), turno: 'Almoço', item_id: 'frango', item_nome: 'Frango', quantidade: 2, unidade: 'kg', motivo: 'Vencido', responsavel: 'Ana' });

describe('a resposta se perdeu, e outro aparelho mexeu antes do reenvio (M70)', () => {
  it('⚠️ o item criado aqui e apagado lá não volta; o que ainda não tinha subido sobe', async () => {
    await p.abrir();
    let perdeu = false;
    p.servidor().perder = (q) => q.nome === 'salvar_documento' && !perdeu && (perdeu = true);
    await p.fazer(() => p.app.setProdutos(l => [...l, item('molho')])); await p.assentar(40);
    expect(p.servidor().doc('produtos').dados.some(x => x.id === 'molho')).toBe(true); // gravou, e aqui ninguém sabe
    expect(p.fila()).toHaveLength(1);
    p.servidor().tempoReal = false;
    p.servidor().gravarDoc('produtos', p.servidor().doc('produtos').dados.filter(x => x.id !== 'molho')); // apagado no computador
    await p.fazer(() => p.app.setProdutos(l => [...l, item('caldo')]));
    await forcar(); await p.semFila();
    const ids = p.servidor().doc('produtos').dados.map(x => x.id);
    expect({ molho: ids.includes('molho'), caldo: ids.includes('caldo') }).toEqual({ molho: false, caldo: true });
    expect(p.app.produtos.some(x => x.id === 'molho')).toBe(false);
  });

  it('a mesma ação não aparece duas vezes na trilha', async () => {
    await p.abrir();
    let perdeu = false;
    p.servidor().perder = (q) => q.nome === 'registrar_auditoria' && !perdeu && (perdeu = true);
    await p.fazer(() => p.app.logAudit('fechou o turno', 'noite')); await p.assentar(40);
    await forcar(); await p.semFila();
    expect(p.servidor().vivos('auditoria').filter(r => r.dados.acao === 'fechou o turno')).toHaveLength(1);
  });
});

describe('o banco tropeçou uma vez (500)', () => {
  it('desperdício guardado sem internet: na volta o banco demora, e o registro continua guardado até subir', async () => {
    await p.abrir();
    p.servidor().modo = 'semRede'; // Wi-Fi ligado, sem internet
    expect(await p.fazer(() => registrarDescarte({ rid: RID, demo: false }, linhaDeDescarte('d1')))).toEqual({ enviado: false });
    tropecar('enviar_descartes');
    p.servidor().modo = 'ok';
    await forcar(); await forcar();
    expect(p.servidor().bd.descartes.map(d => d.id)).toEqual(['d1']);
    expect(p.avisos).toEqual([]);
  });

  it('recusa de verdade do que acabou de ser feito continua avisando na hora', async () => {
    await p.abrir();
    p.servidor().recusar = (q) => (q.nome === 'enviar_descartes' ? RLS : null);
    expect(await p.fazer(() => registrarDescarte({ rid: RID, demo: false }, linhaDeDescarte('d2')))).toEqual({ enviado: false, recusado: true });
  });

  it('apagou, deu erro, tocou em Desfazer: o lançamento fica', async () => {
    p.servidor().gravarRegistro(reg('r1'));
    await p.abrir();
    const r1 = p.app.entradas[0];
    tropecar('registros.update');
    await p.fazer(() => p.app.removeEntrada('r1')); await p.assentar(40);
    await p.fazer(() => p.app.restaurarRegistro('entrada', r1)); await p.assentar(40);
    await forcar(); await p.semFila();
    expect({ noBanco: p.servidor().vivos('entrada').map(r => r.id), naTela: p.app.entradas.map(x => x.id) }).toEqual({ noBanco: ['r1'], naTela: ['r1'] });
  });

  it('sem internet: apagou, desfez e apagou de novo — ele sai do banco', async () => {
    p.servidor().gravarRegistro(reg('r1'));
    await p.abrir();
    const r1 = p.app.entradas[0];
    await p.internet(false);
    await p.fazer(() => p.app.removeEntrada('r1'));
    await p.fazer(() => p.app.restaurarRegistro('entrada', r1));
    await p.fazer(() => p.app.removeEntrada('r1'));
    await p.internet(true); await p.semFila();
    expect(p.servidor().vivos('entrada')).toEqual([]);
  });

  it('"apagar tudo" deu erro: o que foi lançado depois fica', async () => {
    p.servidor().gravarRegistro(reg('velho'));
    await p.abrir();
    tropecar('registros.update');
    await p.fazer(() => p.app.limparTudo()); await p.assentar(40);
    const novo = await p.fazer(() => p.app.addEntrada(entrada(3))); await p.assentar(40);
    expect(p.app.entradas.map(x => x.id)).toEqual([novo.id]);
    await forcar(); await p.semFila(); await p.assentar(40);
    expect({ noBanco: p.servidor().vivos('entrada').map(r => r.id), naTela: p.app.entradas.map(x => x.id) }).toEqual({ noBanco: [novo.id], naTela: [novo.id] });
  });

  it('a etiqueta é tentada de novo sozinha, sem ninguém mexer no aparelho', async () => {
    await p.abrir(); await p.assentar(50);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    try {
      tropecar('enviar_etiquetas');
      await act(async () => { p.app.adicionarEtiquetas([etiqueta('e1')]); await vi.advanceTimersByTimeAsync(1000); });
      expect(p.fila()).toHaveLength(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(p.servidor().bd.etiquetas.map(e => e.id)).toEqual(['e1']);
    } finally { vi.useRealTimers(); }
  });

  it('banco errando sempre no mesmo item: o resto passa, e ele não morre em meia hora', async () => {
    await p.abrir();
    p.servidor().recusar = (q) => (q.nome === 'enviar_impressoes' ? TROPECO : null);
    await p.fazer(() => { p.app.registrarImpressoes([{ id: 'i1', dia: hoje(), copias: 1, item: 'Frango' }]); p.app.adicionarEtiquetas([etiqueta('e1')]); });
    for (let i = 0; i < 12; i++) await forcar();
    expect(p.servidor().bd.etiquetas.map(e => e.id)).toEqual(['e1']);
    expect(p.fila().map(i => [i.kind, !!i._morto])).toEqual([['impressao', false]]);
    p.servidor().recusar = null;
    await forcar();
    expect(p.servidor().bd.impressoes.map(i => i.id)).toEqual(['i1']);
  });

  it('projeto acima da cota (402): não gasta as tentativas', async () => {
    await p.abrir();
    p.servidor().recusar = () => ({ message: 'Service for this project is restricted: exceed_egress_quota.', status: 402 });
    await p.fazer(() => p.app.adicionarEtiquetas([etiqueta('e1')]));
    for (let i = 0; i < 9; i++) await forcar();
    expect(p.fila().filter(i => i._morto)).toEqual([]);
    p.servidor().recusar = null;
    await forcar(); await p.semFila();
    expect(p.servidor().bd.etiquetas).toHaveLength(1);
  });
});

describe('a mudança que o banco recusou de vez', () => {
  const recusarDe = async (nome, chave, gesto) => {
    p.servidor().recusar = (q) => (q.nome === nome && q.args.p_chave === chave ? RLS : null);
    await p.fazer(gesto); await p.assentar(30);
    for (let i = 0; i < 8; i++) await forcar();
    expect(outboxMortos(RID)).toHaveLength(1);
    p.servidor().recusar = null;
  };

  it('corrigida aqui depois: sobe uma vez só, e não sobra "Tentar de novo" com o prazo antigo', async () => {
    await p.abrir();
    await recusarDe('salvar_documento', 'produtos', () => p.app.setProdutos(comPrazo(5)));
    expect(prazoNaTela()).toBe(5); // o que a pessoa pôs continua na tela
    await p.fazer(() => p.app.setProdutos(comPrazo(2))); await p.semFila();
    expect({ tela: prazoNaTela(), banco: prazoNoBanco() }).toEqual({ tela: 2, banco: 2 });
  });

  it('o item novo ficou parado, e a pessoa corrige o prazo dele: vai o item com o prazo certo', async () => {
    await p.abrir();
    await recusarDe('salvar_documento', 'produtos', () => p.app.setProdutos(l => [...l, item('molho', { validades: { resfriado: 5 } })]));
    await p.fazer(() => p.app.setProdutos(l => l.map(x => (x.id === 'molho' ? { ...x, validades: { resfriado: 2 } } : x)))); await p.semFila();
    expect(p.servidor().doc('produtos').dados.find(x => x.id === 'molho').validades.resfriado).toBe(2);
  });

  it('corrigida em OUTRO aparelho: a tela mostra a do banco', async () => {
    await p.abrir();
    await recusarDe('salvar_documento', 'produtos', () => p.app.setProdutos(comPrazo(5)));
    p.servidor().gravarDoc('produtos', comPrazo(2)(p.servidor().doc('produtos').dados)); await p.assentar(60);
    expect(prazoNaTela()).toBe(2);
    p.fechar(); await p.abrir(); await p.assentar(40);
    expect(prazoNaTela()).toBe(2);
    // e outra mudança daqui não leva a recusada junto
    await p.fazer(() => p.app.setProdutos(l => [...l, item('sal')])); await p.assentar(60);
    expect(prazoNoBanco()).toBe(2);
  });

  it('a parada é ruim de verdade: a mudança seguinte sobe sem ela', async () => {
    await p.abrir();
    p.servidor().recusar = (q) => (q.nome === 'salvar_documento' && JSON.stringify(q.args.p_dados).includes('ruim') ? RLS : null);
    await p.fazer(() => p.app.setProdutos(l => [...l, item('ruim')])); await p.assentar(30);
    for (let i = 0; i < 8; i++) await forcar();
    await p.fazer(() => p.app.setProdutos(l => [...l, item('sal')])); await p.assentar(60);
    expect(p.servidor().doc('produtos').dados.map(x => x.id)).toEqual(['frango', 'carne', 'sal']);
    expect(outboxMortos(RID)).toHaveLength(1);
  });

  it('endereço recusado, corrigido depois: o antigo não volta', async () => {
    await p.abrir();
    await recusarDe('salvar_documento', 'prefs', () => p.app.setPrefs({ estabelecimento: { endereco: 'Rua Velha, 1' } }));
    await p.fazer(() => p.app.setPrefs({ estabelecimento: { endereco: 'Rua Nova, 2' } })); await p.semFila();
    await p.fazer(() => p.app.retentarMortos()); await p.assentar(40);
    expect(p.servidor().doc('prefs').dados.estabelecimento.endereco).toBe('Rua Nova, 2');
  });
});

describe('o que a versão anterior deixou parado por falta de internet', () => {
  const morto = (extra) => ({ _uid: `velho_${extra.kind}`, _enfileiradoEm: Date.now() - TRES_SEMANAS, _usuario: 'u1', _tentativas: 8, _morto: true, _ultimoErro: 'TypeError: Failed to fetch', ...extra });
  const doc = (chave, dados) => morto({ kind: 'doc', op: 'upsert', payload: { restaurante_id: RID, chave, dados } });
  const abrirCom = async (i) => { semear([i]); await p.abrir(); await p.assentar(50); };

  it('a cópia inteira dos itens não passa por cima do prazo corrigido; "Tentar de novo" só completa o que falta', async () => {
    p.servidor().gravarDoc('produtos', [item('frango', { validades: { resfriado: 1 } })]);
    await abrirCom(doc('produtos', [item('frango', { validades: { resfriado: 3 } }), item('so-daqui')]));
    expect({ banco: prazoNoBanco(), tela: prazoNaTela(), parados: outboxMortos(RID).length }).toEqual({ banco: 1, tela: 1, parados: 1 });
    await p.fazer(() => p.app.retentarMortos()); await p.semFila();
    expect(prazoNoBanco()).toBe(1);
    expect(p.servidor().doc('produtos').dados.map(x => x.id).sort()).toEqual(['frango', 'so-daqui']);
  });

  it('o nome que saiu da equipe e a senha trocada não voltam', async () => {
    p.servidor().gravarDoc('pessoas', ['Ana']);
    p.servidor().gravarDoc('senhasEquipe', { Ana: { s: 'novo', h: 'novo', i: 1 } });
    semear([doc('pessoas', ['Ana', 'Joao']), { ...doc('senhasEquipe', { Ana: { s: 'velho', h: 'velho', i: 1 } }), _uid: 'velho_senha' }]);
    await p.abrir(); await p.assentar(50);
    expect(p.app.pessoas).toEqual(['Ana']);
    expect(p.servidor().doc('pessoas').dados).toEqual(['Ana']);
    expect(p.servidor().doc('senhasEquipe').dados.Ana.h).toBe('novo');
  });

  it('o "apagar tudo" só leva o que existia na hora do gesto', async () => {
    p.servidor().gravarRegistro(reg('antes', 'entrada', { ts: Date.now() - 2 * TRES_SEMANAS }));
    p.servidor().gravarRegistro(reg('de-ontem', 'entrada', { ts: Date.now() - 86400_000 }));
    await abrirCom(morto({ kind: 'clearAll', op: 'clearAll', payload: { tipos: ['entrada'] } }));
    expect(p.servidor().vivos('entrada').map(r => r.id)).toEqual(['de-ontem']);
    expect(p.app.entradas.map(r => r.id)).toEqual(['de-ontem']);
  });

  it('o lançamento que outro aparelho apagou não volta; a etiqueta presa sobe', async () => {
    p.servidor().gravarRegistro(reg('r1', 'entrada', { deleted: true }));
    semear([morto({ kind: 'registro', op: 'insert', payload: reg('r1') }), morto({ kind: 'etiquetas', op: 'rpc', payload: { itens: [{ ...etiqueta('e1'), cozinha: 'producao' }] } })]);
    await p.abrir(); await p.semFila();
    expect(p.servidor().vivos('entrada')).toEqual([]);
    expect(p.servidor().bd.etiquetas.map(e => e.id)).toEqual(['e1']);
  });
});

describe('dois aparelhos', () => {
  it('"apagar tudo" sem internet, que sobe mais tarde: fica o que os outros lançaram depois', async () => {
    p.servidor().gravarRegistro(reg('velho', 'entrada', { ts: Date.now() - 7200_000 }));
    await p.abrir();
    await p.internet(false);
    await p.fazer(() => p.app.limparTudo());
    const umaHoraAtras = Date.now() - 3600_000;
    semear(p.fila().map(i => (i.kind === 'clearAll' ? { ...i, _enfileiradoEm: umaHoraAtras, payload: { ...i.payload, ate: umaHoraAtras } } : i)));
    p.servidor().gravarRegistro(reg('depois-1')); p.servidor().gravarRegistro(reg('depois-2', 'saida'));
    await p.internet(true); await p.semFila(); await p.assentar(60);
    expect(p.servidor().vivos().filter(r => r.tipo !== 'auditoria').map(r => r.id)).toEqual(['depois-1', 'depois-2']);
    expect(p.app.entradas.map(r => r.id)).toEqual(['depois-1']);
  });

  it('a resposta se perdeu e o gerente apagou o lançamento: o reenvio não o traz de volta', async () => {
    await p.abrir();
    p.servidor().perder = (q) => q.nome === 'registros.upsert';
    const novo = await p.fazer(() => p.app.addEntrada(entrada(5))); await p.assentar(50);
    p.servidor().gravarRegistro({ ...p.servidor().bd.registros.find(r => r.id === novo.id), deleted: true });
    p.servidor().perder = null;
    await p.internet(true); await p.semFila(); await p.assentar(50);
    expect(p.servidor().vivos('entrada')).toEqual([]);
  });

  const base = { guia: true, gramaturasMigradas: true, produtoVisto: 'completo' };
  it('dados do estabelecimento: o telefone mudado aqui sem internet não apaga o CNPJ posto no computador', async () => {
    p.servidor().gravarDoc('prefs', { ...base, estabelecimento: { nome: 'Casa A', endereco: 'Rua Um', telefone: '1', cnpj: '' } });
    await p.abrir();
    await p.internet(false);
    await p.fazer(() => p.app.setPref('estabelecimento', e => ({ ...e, telefone: '2' })));
    p.servidor().gravarDoc('prefs', { ...base, estabelecimento: { nome: 'Casa A', endereco: 'Rua Um', telefone: '1', cnpj: 'do computador' } });
    await p.internet(true); await p.semFila();
    expect(p.servidor().doc('prefs').dados.estabelecimento).toEqual({ nome: 'Casa A', endereco: 'Rua Um', telefone: '2', cnpj: 'do computador' });
  });

  it('métodos de conservação: desligar um aqui não apaga o que entrou lá', async () => {
    const m = (id, ativo = true) => ({ id, nome: id, ativo });
    p.servidor().gravarDoc('prefs', { ...base, armazenamentos: [m('resfriado'), m('congelado')] });
    await p.abrir();
    await p.internet(false);
    await p.fazer(() => p.app.setPref('armazenamentos', l => l.map(a => (a.id === 'congelado' ? { ...a, ativo: false } : a))));
    p.servidor().gravarDoc('prefs', { ...base, armazenamentos: [m('resfriado'), m('congelado'), m('vacuo')] });
    await p.internet(true); await p.semFila();
    expect(p.servidor().doc('prefs').dados.armazenamentos).toEqual([m('resfriado'), m('congelado', false), m('vacuo')]);
  });
});

describe('a cópia de segurança', () => {
  const copiaDe = (ids, extra = {}) => ({ versao: 3, compras: [], saidas: [], aparas: [], desperdicio: [], ajustes: [], entradas: ids.map((id, i) => ({ id, ts: i + 1, data: hoje(), itens: [] })), ...extra });
  const importar = async (c) => { let erro = null; await p.fazer(() => p.app.importarBackup(c).catch(e => { erro = e.message; })); await p.assentar(60); return erro; };

  it('da Produção, com o Seco aberto: recusa, e a Produção continua com os lançamentos', async () => {
    p.servidor().gravarRegistro(reg('p1')); p.servidor().gravarRegistro(reg('p2'));
    localStorage.setItem('pe::modulo', 'seco');
    await p.abrir();
    expect(await importar(copiaDe(['p1', 'p2'], { produtos: [item('outro')] }))).toMatch(/Abra esse estoque e importe a cópia nele\. Nada foi mudado/);
    expect(p.servidor().vivos('entrada').map(r => r.id)).toEqual(['p1', 'p2']);
    // a cópia nova diz de que estoque é, mesmo sem lançamento nenhum em comum
    expect(await importar(copiaDe(['nenhum'], { conta: { id: RID }, estoque: 'producao' }))).toMatch(/Nada foi mudado/);
    // e a do próprio estoque entra
    expect(await importar(copiaDe(['s1'], { conta: { id: RID }, estoque: 'seco' }))).toBeNull();
    expect(p.servidor().vivos('seco:entrada').map(r => r.id)).toEqual(['s1']);
  });

  it('um "apagar tudo" que tinha falhado não apaga a cópia restaurada depois', async () => {
    p.servidor().gravarRegistro(reg('r1')); p.servidor().gravarRegistro(reg('r2'));
    await p.abrir();
    tropecar('registros.update', 4); // o gesto e as tentativas que vêm antes da cópia
    await p.fazer(() => p.app.limparTudo()); await p.assentar(40);
    let erro = 'x';
    for (let i = 0; i < 6 && erro; i++) erro = await importar(copiaDe(['r1', 'r2']));
    expect(erro).toBeNull();
    await forcar(); await p.semFila();
    expect(p.servidor().vivos('entrada').map(r => r.id).sort()).toEqual(['r1', 'r2']);
  });
});

it('duas casas no mesmo aparelho: a resposta atrasada de uma não aparece na outra', async () => {
  await p.abrir();
  let soltarA;
  p.servidor().segurar = (q) => (q.nome === 'registros.upsert' ? new Promise(r => { soltarA = r; }) : null);
  await p.fazer(() => p.app.addEntrada(entrada(7))); await p.assentar(30);
  const soltarB = [];
  p.servidor().segurar = (q) => (q.nome === 'registros.select' ? new Promise(r => soltarB.push(r)) : null);
  p.servidor().usuario = 'u2';
  palco.auth = { sessao: null, impersonando: null, administracaoAberta: false };
  await p.redesenhar();
  palco.auth = { sessao: { ...DONA, usuarioId: 'u2', restauranteId: 'casa-b', restauranteNome: 'Casa B' }, impersonando: null, administracaoAberta: false };
  await p.redesenhar(); await p.assentar(50);
  soltarA(); await p.assentar(30);
  p.servidor().segurar = null;
  soltarB.forEach(f => f()); await p.assentar(120);
  expect({ naTela: p.app.entradas.length, noCache: cacheGet('casa-b', 'entradas', []).length }).toEqual({ naTela: 0, noCache: 0 });
});

describe('memória do aparelho cheia', () => {
  let original;
  beforeEach(() => { original = Storage.prototype.setItem; });
  afterEach(() => { Storage.prototype.setItem = original; });

  it('item novo sem internet: fechou e abriu, ele continua na tela', async () => {
    await p.abrir();
    await p.internet(false);
    // a trilha guardada (refazível) enche a memória
    localStorage.setItem(`pe::${RID}::auditoria`, JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ id: `a${i}`, ts: 1, acao: 'registrou entrada', detalhe: 'x' }))));
    const usado = (s, fora) => { let t = 0; for (let i = 0; i < s.length; i++) { const c = s.key(i); if (c !== fora) t += c.length + s.getItem(c).length; } return t; };
    const teto = usado(localStorage) + 20;
    Storage.prototype.setItem = function (k, v) {
      if (usado(this, k) + k.length + String(v).length > teto) { const e = new Error('cheio'); e.name = 'QuotaExceededError'; throw e; }
      return original.call(this, k, v);
    };
    await p.fazer(() => p.app.setProdutos(l => [...l, item('molho', { nome: 'Molho de tomate da casa' })])); await p.assentar(40);
    expect(outboxSoNaMemoria(RID)).toBe(false);
    p.fechar(); await p.abrir(false); await p.assentar(80);
    expect(p.app.produtos.map(x => x.id)).toEqual(['frango', 'carne', 'molho']);
  });
});
