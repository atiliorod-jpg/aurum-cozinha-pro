// =====================================================================
//  A SUBIDA DA FILA, com um servidor de mentira que cai, demora e volta
//  (auditoria de 21/12/2026: sync-1, sync-2, sync-3 e sync-8)
// =====================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  outboxAdd, outboxAddVarios, outboxGet, outboxSet, outboxMudar, outboxMortos, outboxSoNaMemoria,
  limparCacheLocal, limparCacheDaConta, cacheSet, cacheGet,
} from '../cache';
import { criarFilaDeEnvio, esperarEnvio, doServidor } from '../filaDeEnvio';
import { MAX_TENTATIVAS_OUTBOX, naoChegou, registrarFalha, morreuPorFaltaDeRede, rotuloDoItem } from '../../utils/outbox';

// localStorage de mentira, com cota: Object.keys devolve as chaves guardadas
let cota;
beforeEach(() => {
  cota = Infinity;
  const guardado = {};
  Object.defineProperties(guardado, {
    getItem: { value: (k) => (Object.prototype.hasOwnProperty.call(guardado, k) ? guardado[k] : null) },
    setItem: { value: (k, v) => { if (String(v).length > cota) throw new Error('QuotaExceededError'); guardado[k] = String(v); } },
    removeItem: { value: (k) => { delete guardado[k]; } },
  });
  vi.stubGlobal('localStorage', guardado);
});

const registro = (id) => ({ kind: 'registro', op: 'insert', payload: { id, restaurante_id: 'A', tipo: 'entrada', dados: {} } });
const ids = (rid) => outboxGet(rid).map(i => i.payload.id);

// O servidor: guarda o que recebeu e de que conta era quem mandou.
function montar({ rid = 'A', dono = 'u1', prazoMs } = {}) {
  const s = { conta: { rid, dono }, recebidos: [], modo: 'ok', antesDeResponder: null, desistidos: [], avisos: [], paradas: [] };
  s.fila = criarFilaDeEnvio({
    conta: () => s.conta,
    enviar: async (item) => {
      const quem = s.conta?.rid;
      const modo = typeof s.modo === 'function' ? s.modo(item) : s.modo;
      await null;
      if (modo === 'pendurado') return new Promise(() => {});
      if (modo === 'semRede') return doServidor({ error: { message: 'TypeError: Failed to fetch' }, status: 0 });
      if (modo === 'fora') return doServidor({ error: { message: '<html>502 Bad Gateway</html>' }, status: 502 });
      if (modo === 'estoura') throw new TypeError('Failed to fetch');
      if (modo === 'recusa') return doServidor({ error: { message: 'new row violates row-level security policy', code: '42501' }, status: 403 });
      if (modo === 'nuncaVai') return doServidor({ error: { message: 'violates check constraint "x"' }, status: 400 });
      if (modo === 'espera') return { fim: 'espera' };
      if (modo === 'loginVencido') return { fim: 'naoChegou', naoSaiu: true, status: 0 };
      s.recebidos.push({ id: item.payload.id, conta: quem });
      s.antesDeResponder?.(item);
      return doServidor({ data: 1 });
    },
    aoDesistir: (i) => s.desistidos.push(i.payload.id),
    aoAvisar: (t) => s.avisos.push(t),
    aoParar: (p) => s.paradas.push(p),
    ...(prazoMs ? { prazoMs } : {}),
  });
  return s;
}

describe('sem internet, nada morre na fila (sync-1)', () => {
  it('40 etiquetas numa tarde inteira sem rede: 20 rodadas depois, todas sobem, na ordem', async () => {
    const s = montar();
    for (let n = 1; n <= 40; n++) outboxAdd('A', registro(`r${n}`));
    for (const modo of ['semRede', 'fora', 'estoura']) {
      s.modo = modo;
      for (let vez = 0; vez < 20; vez++) expect(await s.fila.pedir({ completa: true })).toBe('naoChegou');
    }
    expect(outboxMortos('A')).toHaveLength(0);
    expect(outboxGet('A').every(i => !i._tentativas)).toBe(true);
    s.modo = 'ok';
    expect(await s.fila.pedir({ completa: true })).toBe('fim');
    expect(s.recebidos.map(r => r.id)).toEqual(Array.from({ length: 40 }, (_, i) => `r${i + 1}`));
    expect(outboxGet('A')).toEqual([]);
  });

  it('para no primeiro pedido que não chega: não gasta a fila inteira batendo na porta', async () => {
    const s = montar();
    const tentou = vi.fn(() => 'semRede');
    s.modo = tentou;
    for (let n = 0; n < 10; n++) outboxAdd('A', registro(`r${n}`));
    await s.fila.pedir({ completa: true });
    expect(tentou).toHaveBeenCalledTimes(1);
  });

  it('servidor que não responde: passa o prazo, para, e o item fica', async () => {
    const s = montar({ prazoMs: 20 });
    s.modo = 'pendurado';
    outboxAdd('A', registro('r1'));
    expect(await s.fila.pedir({ completa: true })).toBe('naoChegou');
    expect(ids('A')).toEqual(['r1']);
    expect(outboxGet('A')[0]._tentativas).toBeUndefined();
  });

  it('a recusa do banco conta: 8 e o item para de tentar, avisando uma vez', async () => {
    const s = montar();
    s.modo = (i) => (i.payload.id === 'ruim' ? 'recusa' : 'ok');
    outboxAdd('A', registro('ruim'));
    outboxAdd('A', registro('bom'));
    for (let n = 0; n < MAX_TENTATIVAS_OUTBOX + 3; n++) await s.fila.pedir({ completa: true });
    expect(s.recebidos.map(r => r.id)).toEqual(['bom']); // não segura os outros
    expect(outboxMortos('A').map(i => i.payload.id)).toEqual(['ruim']);
    expect(s.desistidos).toEqual(['ruim']);
  });

  it('erro que nunca vai passar morre na primeira', async () => {
    const s = montar();
    s.modo = 'nuncaVai';
    outboxAdd('A', registro('r1'));
    await s.fila.pedir({ completa: true });
    expect(outboxMortos('A')).toHaveLength(1);
  });

  it('o que chegou e o que não chegou ao banco', () => {
    const rede = { message: 'TypeError: Failed to fetch' };
    expect(naoChegou(rede, 0)).toBe(true);
    expect(naoChegou(rede)).toBe(true);
    for (const st of [401, 429, 502, 503, 504, 521, 540]) expect(naoChegou({ message: 'x' }, st)).toBe(true);
    for (const st of [400, 403, 404, 409, 500]) expect(naoChegou({ message: 'x' }, st)).toBe(false);
    expect(naoChegou({ message: 'violates check constraint' }, 0)).toBe(false);
    expect(naoChegou(null, 0)).toBe(false);
    const i = { _uid: 'a', _ultimoErro: 'Failed to fetch' };
    expect(registrarFalha(i)).toBe(i);
  });

  it('os que morreram por falta de rede na versão anterior são reconhecidos; os recusados não', () => {
    expect(morreuPorFaltaDeRede({ _morto: true, _ultimoErro: 'TypeError: Failed to fetch' })).toBe(true);
    expect(morreuPorFaltaDeRede({ _morto: true, _ultimoErro: 'JWT expired' })).toBe(true);
    expect(morreuPorFaltaDeRede({ _morto: true, _ultimoErro: 'violates check constraint' })).toBe(false);
    expect(morreuPorFaltaDeRede({ _morto: true, _status: 403, _ultimoErro: 'network' })).toBe(false);
    expect(morreuPorFaltaDeRede({ _ultimoErro: 'Failed to fetch' })).toBe(false);
  });
});

describe('a fila é de uma conta só (sync-2)', () => {
  it('saiu e entrou outra casa no meio: para, e nada da primeira vai para a segunda', async () => {
    const s = montar();
    for (let n = 1; n <= 10; n++) outboxAdd('A', registro(`a${n}`));
    s.antesDeResponder = (i) => { if (i.payload.id === 'a3') s.conta = { rid: 'B', dono: 'u2' }; };
    expect(await s.fila.pedir({ completa: true })).toBe('conta');
    expect(s.recebidos.every(r => r.conta === 'A')).toBe(true);
    expect(s.recebidos).toHaveLength(3);
    expect(ids('A')).toEqual(['a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10']);
    // a casa B manda o dela, e só o dela
    outboxAdd('B', registro('b1'));
    await s.fila.pedir({ completa: true });
    expect(s.recebidos.at(-1)).toEqual({ id: 'b1', conta: 'B' });
    // voltou para A: continua de onde parou
    s.conta = { rid: 'A', dono: 'u1' };
    await s.fila.pedir({ completa: true });
    expect(ids('A')).toEqual([]);
    expect(s.recebidos.filter(r => r.conta === 'B')).toHaveLength(1);
  });

  it('a subida presa num pedido da conta antiga não segura a nova', async () => {
    const s = montar({ prazoMs: 60 });
    s.modo = 'pendurado';
    outboxAdd('A', registro('a1'));
    const presa = s.fila.pedir({ completa: true });
    await null; await null;
    s.conta = { rid: 'B', dono: 'u2' };
    s.modo = 'ok';
    outboxAdd('B', registro('b1'));
    await s.fila.pedir({ completa: true });
    expect(s.recebidos.map(r => r.id)).toEqual(['b1']);
    await presa;
    expect(ids('A')).toEqual(['a1']);
  });

  it('ninguém logado, demonstração ou suporte só de leitura: não manda nada', async () => {
    const s = montar();
    outboxAdd('A', registro('a1'));
    s.conta = null;
    expect(await s.fila.pedir({ completa: true })).toBe('conta');
    expect(s.recebidos).toEqual([]);
  });
});

describe('o que muda na fila durante a subida (sync-8)', () => {
  it('o que a pessoa apagou enquanto subia não sobe', async () => {
    const s = montar();
    for (let n = 1; n <= 4; n++) outboxAdd('A', registro(`r${n}`));
    s.antesDeResponder = (i) => { if (i.payload.id === 'r1') outboxMudar('A', f => f.filter(x => x.payload.id !== 'r3')); };
    await s.fila.pedir({ completa: true });
    expect(s.recebidos.map(r => r.id)).toEqual(['r1', 'r2', 'r4']);
  });

  it('o que entrou no meio sobe na mesma subida, depois dos outros', async () => {
    const s = montar();
    outboxAdd('A', registro('r1'));
    outboxAdd('A', registro('r2'));
    s.antesDeResponder = (i) => { if (i.payload.id === 'r1') { outboxAdd('A', registro('novo')); s.fila.pedir(); } };
    await s.fila.pedir({ completa: true });
    expect(s.recebidos.map(r => r.id)).toEqual(['r1', 'r2', 'novo']);
    expect(outboxGet('A')).toEqual([]);
  });

  it('sabe dizer o que está no caminho', async () => {
    const s = montar();
    const uid = outboxAdd('A', registro('r1'));
    const outro = outboxAdd('A', registro('r2'));
    let durante = null;
    s.antesDeResponder = () => { durante = durante || [s.fila.noCaminho(uid), s.fila.noCaminho(outro)]; };
    await s.fila.pedir({ completa: true });
    expect(durante).toEqual([true, false]);
    expect(s.fila.noCaminho(uid)).toBe(false);
  });

  it('duas subidas pedidas juntas são uma só: nada vai dobrado', async () => {
    const s = montar();
    outboxAdd('A', registro('r1'));
    await Promise.all([s.fila.pedir(), s.fila.pedir({ completa: true }), s.fila.pedir()]);
    expect(s.recebidos).toHaveLength(1);
  });

  it('a internet voltou enquanto o pedido falhava: tenta de novo na hora', async () => {
    const s = montar();
    outboxAdd('A', registro('r1'));
    let primeira = true;
    s.modo = () => {
      if (!primeira) return 'ok';
      primeira = false;
      s.fila.pedir({ completa: true }); // o aviso 'online' do navegador
      return 'semRede';
    };
    expect(await s.fila.pedir()).toBe('fim');
    expect(ids('A')).toEqual([]);
  });

  it('item que espera a vez não conta tentativa nem segura os outros', async () => {
    const s = montar();
    s.modo = (i) => (i.payload.id === 'custos' ? 'espera' : 'ok');
    outboxAdd('A', registro('custos'));
    outboxAdd('A', registro('r1'));
    for (let n = 0; n < 12; n++) await s.fila.pedir({ completa: true });
    expect(ids('A')).toEqual(['custos']);
    expect(outboxGet('A')[0]._tentativas).toBeUndefined();
    expect(s.recebidos.map(r => r.id)).toEqual(['r1']);
  });

  it('uma gravação nova não gasta as tentativas do que já foi recusado', async () => {
    const s = montar();
    s.modo = (i) => (i.payload.id === 'ruim' ? 'recusa' : 'ok');
    outboxAdd('A', registro('ruim'));
    await s.fila.pedir({ completa: true });
    for (let n = 0; n < 20; n++) { outboxAdd('A', registro(`r${n}`)); await s.fila.pedir(); }
    expect(outboxGet('A')[0]._tentativas).toBe(1);
    expect(s.recebidos).toHaveLength(20);
  });
});

describe('a dúvida: pode ter chegado ao banco? (_semResposta)', () => {
  const marca = (rid = 'A') => outboxGet(rid).map(i => !!i._semResposta);

  it('o item leva a marca ANTES de sair: fechar o app no meio deixa a dúvida registrada', async () => {
    const s = montar({ prazoMs: 40 });
    s.modo = 'pendurado';
    outboxAdd('A', registro('r1'));
    outboxAdd('A', registro('r2'));
    const subida = s.fila.pedir();
    await null; await null; await null;
    expect(marca()).toEqual([true, false]); // já está gravado no aparelho, com o pedido ainda no ar
    await subida;
    expect(marca()).toEqual([true, false]);
  });

  it('o banco respondeu que não: não há dúvida — a não ser que já houvesse de antes', async () => {
    const s = montar();
    s.modo = 'recusa';
    outboxAdd('A', registro('r1'));
    await s.fila.pedir({ completa: true });
    expect(marca()).toEqual([false]);
    s.modo = 'semRede';
    await s.fila.pedir({ completa: true });
    expect(marca()).toEqual([true]);
    s.modo = 'recusa';
    await s.fila.pedir({ completa: true });
    expect(marca()).toEqual([true]);
    expect(outboxGet('A')[0]._tentativas).toBe(2);
  });

  it('nem saiu do aparelho (esperando a vez, ou o login não renovou): sem dúvida', async () => {
    const s = montar();
    outboxAdd('A', registro('r1'));
    s.modo = 'espera';
    await s.fila.pedir({ completa: true });
    expect(marca()).toEqual([false]);
    s.modo = 'loginVencido';
    expect(await s.fila.pedir({ completa: true })).toBe('naoChegou');
    expect(marca()).toEqual([false]);
  });
});

describe('quem espera a resposta', () => {
  it('sabe se subiu, se não chegou, e desiste no prazo', async () => {
    const s = montar({ prazoMs: 60 });
    const u1 = outboxAdd('A', registro('r1'));
    const r1 = esperarEnvio(u1);
    s.fila.pedir();
    expect(await r1).toMatchObject({ fim: 'ok', data: 1 });

    s.modo = 'semRede';
    const u2 = outboxAdd('A', registro('r2'));
    const r2 = esperarEnvio(u2);
    s.fila.pedir();
    expect(await r2).toMatchObject({ fim: 'naoChegou' });

    s.modo = 'pendurado';
    const u3 = outboxAdd('A', registro('r3'));
    expect(await esperarEnvio(u3, 10)).toBeNull();
  });
});

describe('a fila no aparelho', () => {
  it('memória do navegador cheia: fica na memória do app e sobe assim mesmo', async () => {
    const s = montar();
    cota = 20;
    outboxAdd('A', registro('r1'));
    expect(outboxSoNaMemoria('A')).toBe(true);
    expect(ids('A')).toEqual(['r1']);
    await s.fila.pedir();
    expect(s.recebidos.map(r => r.id)).toEqual(['r1']);
    expect(outboxSoNaMemoria('A')).toBe(false);
  });

  it('vários de uma vez, na ordem', () => {
    outboxAddVarios('A', [{ kind: 'clearAll', op: 'clearAll', payload: { tipos: ['entrada'] } }, registro('r1'), registro('r2')]);
    expect(outboxGet('A').map(i => i.kind)).toEqual(['clearAll', 'registro', 'registro']);
    expect(new Set(outboxGet('A').map(i => i._uid)).size).toBe(3);
  });

  it('fila estragada no aparelho não derruba o app', () => {
    localStorage.setItem('pe::A::_outbox', '{"a":1}');
    expect(outboxGet('A')).toEqual([]);
  });

  it('sair da casa do cliente (suporte) apaga só o que é dela', () => {
    cacheSet('cliente', 'produtos', [1]); cacheSet('cliente', '_prefs_device', { responsavel: 'X' });
    cacheSet('outra', 'produtos', [2]);
    limparCacheDaConta('cliente');
    expect(Object.keys(localStorage)).toEqual(['pe::outra::produtos']);
    outboxSet('cliente', [registro('r1')]);
    cacheSet('cliente', 'produtos', [1]);
    limparCacheDaConta('cliente');
    expect(cacheGet('cliente', 'produtos', null)).toBeNull();
    expect(outboxGet('cliente')).toHaveLength(1);
    expect(limparCacheDaConta('')).toBe(0);
  });

  it('Sair guarda a fila com o que falhou (sync-3)', () => {
    outboxSet('A', [{ ...registro('r1'), _uid: 'x', _morto: true }]);
    cacheSet('A', 'produtos', [1]);
    limparCacheLocal();
    expect(outboxGet('A')).toHaveLength(1);
    expect(cacheGet('A', 'produtos', null)).toBeNull();
  });
});

describe('o nome de cada coisa presa na fila', () => {
  it('diz o que é, e não "Lançamento" para tudo', () => {
    const em = new Date(2026, 11, 21, 10).getTime();
    expect(rotuloDoItem({ kind: 'registro', op: 'insert', payload: { tipo: 'seco:entrada', dados: { data: '2026-12-20' } } })).toBe('Entrada de 20/12/2026');
    expect(rotuloDoItem({ kind: 'doc', op: 'mesclar', payload: { chave: 'seco::produtos' }, _enfileiradoEm: em })).toBe('Itens · 21/12/2026');
    expect(rotuloDoItem({ kind: 'etiquetas', payload: { itens: [] }, _enfileiradoEm: em })).toBe('Etiquetas impressas · 21/12/2026');
    expect(rotuloDoItem({ kind: 'descarte' })).toBe('Desperdício');
    expect(rotuloDoItem({ kind: 'coisaNova' })).toBe('Lançamento');
    expect(rotuloDoItem(undefined)).toBe('Lançamento');
  });
});
