import { describe, it, expect } from 'vitest';
import { limparSessoesDeOutroBanco } from '../sessoesAntigas';

const guardaCom = (chaves) => {
  const g = Object.fromEntries(chaves.map(k => [k, 'x']));
  Object.defineProperty(g, 'removeItem', { value: (k) => { delete g[k]; }, enumerable: false });
  return g;
};

describe('login do banco antigo', () => {
  it('sai o de outro projeto e ficam o atual, as irmãs dele e o resto do app', () => {
    const g = guardaCom(['sb-velho-auth-token', 'sb-velho-auth-token-user', 'sb-novo-auth-token',
      'sb-novo-auth-token-code-verifier', 'pe::fila', 'sb-outra-coisa']);
    expect(limparSessoesDeOutroBanco('sb-novo-auth-token', g)).toBe(2);
    expect(Object.keys(g).sort()).toEqual(['pe::fila', 'sb-novo-auth-token',
      'sb-novo-auth-token-code-verifier', 'sb-outra-coisa']);
  });

  it('sem saber qual é a chave atual, não apaga nada', () => {
    const g = guardaCom(['sb-velho-auth-token']);
    expect(limparSessoesDeOutroBanco(undefined, g)).toBe(0);
    expect(limparSessoesDeOutroBanco('outra', g)).toBe(0);
    expect(Object.keys(g)).toHaveLength(1);
  });

  it('aparelho sem armazenamento não derruba o app', () => {
    expect(limparSessoesDeOutroBanco('sb-novo-auth-token', null)).toBe(0);
  });
});
