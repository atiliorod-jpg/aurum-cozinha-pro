// @vitest-environment jsdom
// =====================================================================
//  O nome de quem imprime sai junto com a conta (22/12/2026, auditoria:
//  acesso-5). Monta o OperadorProvider de verdade; os outros contextos são
//  objetos simples.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';

const estado = vi.hoisted(() => ({ app: null, sessao: null }));
vi.mock('../AppContext', () => ({ useApp: () => estado.app }));
vi.mock('../AuthContext', () => ({ useAuth: () => ({ sessao: estado.sessao }) }));

import { OperadorProvider, useOperador } from '../OperadorContext';

let op;
const espiar = (v) => { op = v; };
const Sonda = () => { espiar(useOperador()); return null; };
const Tela = () => <OperadorProvider><Sonda /></OperadorProvider>;
const conta = (rid, usuarioId, pessoas = ['Maria', 'João']) => {
  estado.sessao = usuarioId ? { usuarioId } : null;
  estado.app = {
    rid, pessoas, senhasEquipe: {},
    criarSenhaDaPessoa: async () => ({ ok: true }), marcarUsoDaPessoa: () => {},
  };
};

beforeEach(() => { localStorage.clear(); conta('casa-a', 'u1'); });
afterEach(cleanup);

async function entrarComoMaria() {
  let r;
  await act(async () => { r = await op.criarSenha('Maria', '24'); });
  expect(r).toEqual({ ok: true });
  expect(op.operador).toBe('Maria');
}

describe('quem assina sai junto com a conta', () => {
  it('⚠️ sair e entrar de novo com a MESMA conta, sem fechar o app: pede o nome outra vez', async () => {
    const { rerender } = render(<Tela />);
    await entrarComoMaria();
    conta(null, null); rerender(<Tela />); // saiu da conta
    expect(op.operador).toBe('');
    conta('casa-a', 'u1'); rerender(<Tela />); // a mesma casa entrou de novo
    expect(op.operador).toBe('');
  });

  it('trocar de casa e voltar: também não traz o nome', async () => {
    const { rerender } = render(<Tela />);
    await entrarComoMaria();
    conta('casa-b', 'u1'); rerender(<Tela />);
    conta('casa-a', 'u1'); rerender(<Tela />);
    expect(op.operador).toBe('');
  });

  it('a equipe mudou, mas a conta é a mesma: quem estava continua', async () => {
    const { rerender } = render(<Tela />);
    await entrarComoMaria();
    conta('casa-a', 'u1', ['Maria', 'João', 'Ana']); rerender(<Tela />);
    expect(op.operador).toBe('Maria');
  });
});
