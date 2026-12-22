import { describe, it, expect } from 'vitest';
import { erroDaTrocaDeSenha, erroDoPedidoDeCodigo, SENHA_PRECISA_CODIGO } from './erroDaSenha.js';

describe('troca de senha com o código do e-mail (21/12/2026)', () => {
  it('login aberto há mais de 24 h: pede o código em vez de falhar em inglês', () => {
    expect(erroDaTrocaDeSenha({ code: 'reauthentication_needed', message: 'Password update requires reauthentication' }))
      .toBe(SENHA_PRECISA_CODIGO);
    expect(erroDaTrocaDeSenha({ code: 'reauth_nonce_missing' })).toBe(SENHA_PRECISA_CODIGO);
  });

  it('código errado, senha repetida: frase em português', () => {
    expect(erroDaTrocaDeSenha({ code: 'reauthentication_not_valid' })).toMatch(/Código errado/);
    expect(erroDaTrocaDeSenha({ code: 'same_password' })).toMatch(/igual à atual/);
  });

  it('erro sem tradução fica para a mensagem de sempre', () => {
    expect(erroDaTrocaDeSenha({ code: 'weak_password', message: 'x' })).toBeNull();
    expect(erroDaTrocaDeSenha(null)).toBeNull();
  });

  it('pedir o código de novo antes de 1 minuto', () => {
    expect(erroDoPedidoDeCodigo({ code: 'over_email_send_rate_limit' })).toMatch(/um minuto/);
    expect(erroDoPedidoDeCodigo({ status: 429 })).toMatch(/um minuto/);
    expect(erroDoPedidoDeCodigo({ code: 'outra_coisa' })).toBeNull();
  });
});
