// =====================================================================
//  O QUE FICA E O QUE SAI DO APARELHO (auditoria de 21/12/2026)
// =====================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  cacheSet, limparCacheDaConta, limparCacheLocal, outboxAdd, outboxAddVarios, outboxGet, outboxSet, outboxSoNaMemoria,
} from '../cache';

let guardado, cheio, eventos;
beforeEach(() => {
  guardado = {}; cheio = false; eventos = [];
  vi.stubGlobal('localStorage', new Proxy({}, {
    get: (_a, nome) => ({
      getItem: (k) => guardado[k] ?? null,
      setItem: (k, v) => { if (cheio) throw new Error('QuotaExceededError'); guardado[k] = String(v); },
      removeItem: (k) => { delete guardado[k]; },
    })[nome],
    ownKeys: () => Object.keys(guardado),
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  }));
  const janela = new EventTarget();
  for (const nome of ['fila-nova', 'outbox-mudou']) janela.addEventListener(nome, () => eventos.push(nome));
  vi.stubGlobal('window', janela);
  outboxSet('casa', []); outboxSet('outra', []);
  guardado = {}; eventos = [];
});

describe('o suporte saiu da casa do cliente (sync-10)', () => {
  it('leva tudo dela, preferência do aparelho inclusive, e não toca nas outras', () => {
    for (const chave of ['produtos', 'precos', 'senhasEquipe', 'prefs', '_prefs_device', 'seco::entradas']) cacheSet('casa', chave, [1]);
    cacheSet('outra', 'produtos', [1]);
    guardado['pe::modulo'] = 'seco';
    expect(limparCacheDaConta('casa')).toBe(6);
    expect(Object.keys(guardado).sort()).toEqual(['pe::modulo', 'pe::outra::produtos']);
    expect(limparCacheDaConta(null)).toBe(0);
  });

  it('só a fila com algo por enviar fica', () => {
    cacheSet('casa', 'produtos', [1]);
    outboxAdd('casa', { kind: 'registro', op: 'insert', payload: { id: 'r' } });
    limparCacheDaConta('casa');
    expect(Object.keys(guardado)).toEqual(['pe::casa::_outbox']);
    outboxSet('casa', []);
    limparCacheDaConta('casa');
    expect(guardado).toEqual({});
  });
});

describe('a memória do aparelho encheu', () => {
  it('a fila continua valendo enquanto o app está aberto, e o Sair não a apaga', () => {
    cheio = true;
    outboxAdd('casa', { kind: 'registro', op: 'insert', payload: { id: 'r1' } });
    outboxAdd('casa', { kind: 'registro', op: 'insert', payload: { id: 'r2' } });
    expect(outboxSoNaMemoria('casa')).toBe(true);
    expect(outboxGet('casa').map(i => i.payload.id)).toEqual(['r1', 'r2']);
    limparCacheLocal();
    expect(outboxGet('casa')).toHaveLength(2);
    // abriu espaço: volta para o aparelho
    cheio = false;
    outboxAdd('casa', { kind: 'registro', op: 'insert', payload: { id: 'r3' } });
    expect(outboxSoNaMemoria('casa')).toBe(false);
    expect(JSON.parse(guardado['pe::casa::_outbox'])).toHaveLength(3);
  });
});

describe('vários de uma vez', () => {
  it('uma gravação e um aviso só, na ordem, cada um com o seu código', () => {
    outboxAddVarios('casa', [1, 2, 3].map(n => ({ kind: 'etiquetas', op: 'rpc', payload: { n } })));
    expect(outboxGet('casa').map(i => i.payload.n)).toEqual([1, 2, 3]);
    expect(new Set(outboxGet('casa').map(i => i._uid)).size).toBe(3);
    expect(eventos).toEqual(['outbox-mudou', 'fila-nova']);
    outboxAddVarios('casa', []);
    expect(eventos).toHaveLength(2);
  });
});

it('a etiqueta que só cabia na memória vai para o aparelho quando o Sair abre espaço (23/12)', () => {
  cheio = true;
  outboxAdd('casa', { kind: 'etiquetas', op: 'rpc', payload: { itens: [{ id: 'e1' }] } });
  expect(outboxSoNaMemoria('casa')).toBe(true);
  cheio = false; // a limpeza abriu espaço
  limparCacheLocal();
  expect(outboxSoNaMemoria('casa')).toBe(false);
  expect(JSON.parse(guardado['pe::casa::_outbox'])).toHaveLength(1);
});
