import { describe, it, expect, vi, afterEach } from 'vitest';
import { pedirParaNaoApagar } from '../guardarNoAparelho';

const navegador = (storage, userAgent = 'Mozilla/5.0 (Linux; Android 13) Chrome/140 Mobile') => vi.stubGlobal('navigator', { storage, userAgent });
afterEach(() => vi.unstubAllGlobals());

describe('pedir para o navegador não apagar o app', () => {
  it('pede uma vez, e não repete quando já foi aceito', async () => {
    const persist = vi.fn(async () => true);
    navegador({ persist, persisted: async () => false });
    expect(await pedirParaNaoApagar()).toBe(true);
    navegador({ persist, persisted: async () => true });
    expect(await pedirParaNaoApagar()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
  });
  it('no Firefox não pede: abriria uma pergunta no meio da tela', async () => {
    const persist = vi.fn();
    navegador({ persist }, 'Mozilla/5.0 (Android 13; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0');
    expect(await pedirParaNaoApagar()).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });
  it('navegador sem isso, ou que recusa com erro: segue o jogo', async () => {
    for (const st of [undefined, {}, { persist: async () => { throw new Error('x'); } }, { persist: async () => false }]) {
      navegador(st); expect(await pedirParaNaoApagar()).toBe(false);
    }
  });
});
