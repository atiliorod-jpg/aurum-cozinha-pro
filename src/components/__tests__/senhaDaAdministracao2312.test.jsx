// @vitest-environment jsdom
// A senha da Administração na tela: o que a pessoa vê quando repete errado, e
// quando a senha foi criada noutro aparelho (23/12/2026, auditoria).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const estado = vi.hoisted(() => ({ auth: {}, ui: {} }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => estado.auth }));
vi.mock('../../store/UIContext', () => ({ useUI: () => estado.ui }));
vi.mock('../Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
import SenhaDaAdministracao, { CartaoSenhaDaAdministracao } from '../SenhaDaAdministracao';

const digitar = async (u, numeros, botao) => {
  for (const n of numeros) await u.click(screen.getByRole('button', { name: n }));
  await u.click(screen.getByRole('button', { name: botao }));
};
beforeEach(() => { estado.auth = {}; estado.ui = { toast: vi.fn() }; window.matchMedia = () => ({ matches: false }); });
afterEach(cleanup);

describe('repetir a senha errado', () => {
  it('na primeira senha: avisa que as duas não ficaram iguais, e o aviso sai ao recomeçar', async () => {
    const u = userEvent.setup();
    estado.auth = {
      sessao: { usuarioId: 'u1' }, temSenhaAdministracao: false, abrirAdministracao: vi.fn(async () => ({ ok: true })),
      confirmarSenhaDoLogin: vi.fn(async () => null), definirSenhaAdministracao: vi.fn(async () => null),
    };
    render(<SenhaDaAdministracao />);
    await u.type(screen.getByLabelText('Senha do login'), 'x');
    await u.click(screen.getByRole('button', { name: 'Confirmar' }));
    await digitar(u, '1234', 'Continuar');
    await digitar(u, '1235', 'Salvar');
    expect(screen.getByText('As duas não ficaram iguais. Crie de novo.')).toBeTruthy();
    expect(estado.auth.definirSenhaAdministracao).not.toHaveBeenCalled();
    await digitar(u, '1234', 'Continuar');
    expect(screen.queryByText(/não ficaram iguais/)).toBeNull();
    await digitar(u, '1234', 'Salvar');
    expect(estado.auth.definirSenhaAdministracao).toHaveBeenCalledWith('1234', { peloLogin: true });
  });

  it('em "Trocar a senha", o mesmo aviso', async () => {
    const u = userEvent.setup();
    estado.auth = { sessao: { usuarioId: 'u1' }, administracaoComSenha: true, definirSenhaAdministracao: vi.fn(async () => null) };
    render(<CartaoSenhaDaAdministracao />);
    await u.click(screen.getByRole('button', { name: 'Trocar a senha da Administração' }));
    await digitar(u, '1234', 'Continuar');
    await digitar(u, '1235', 'Salvar');
    expect(screen.getByText('As duas não ficaram iguais. Digite de novo.')).toBeTruthy();
  });
});

it('a senha foi criada noutro aparelho: a tela pergunta de novo e passa a pedir a senha', async () => {
  let contar;
  const Tela = () => {
    const [tem, setTem] = useState(false);
    contar = () => setTem(true);
    estado.auth = { ...estado.auth, temSenhaAdministracao: tem };
    return <SenhaDaAdministracao key="fixa" />;
  };
  const conferir = vi.fn();
  estado.auth = {
    sessao: { usuarioId: 'u1' }, abrirAdministracao: vi.fn(), confirmarSenhaDoLogin: vi.fn(),
    definirSenhaAdministracao: vi.fn(), conferirSenhaDaAdministracao: conferir,
  };
  render(<Tela />);
  expect(screen.getByRole('heading').textContent).toBe('Criar a senha da Administração');
  expect(conferir).toHaveBeenCalledTimes(1);
  await act(async () => { contar(); }); // o servidor respondeu: já tem senha
  expect(screen.getByRole('heading').textContent).toBe('Senha da Administração');
  expect(screen.getByRole('button', { name: 'Entrar' })).toBeTruthy();
});

it('a senha travou (20 erros): a tela explica e já leva a criar outra com a senha do login', async () => {
  const u = userEvent.setup();
  estado.auth = {
    sessao: { usuarioId: 'u1' }, temSenhaAdministracao: true, abrirAdministracao: vi.fn(async () => ({ ok: false, motivo: 'travada' })),
    confirmarSenhaDoLogin: vi.fn(async () => null), definirSenhaAdministracao: vi.fn(async () => null),
  };
  render(<SenhaDaAdministracao />);
  await digitar(u, '1234', 'Entrar');
  expect(screen.getByRole('heading').textContent).toBe('Esqueci a senha da Administração');
  expect(screen.getByRole('alert').textContent).toMatch(/a senha travou/);
  await u.type(screen.getByLabelText('Senha do login'), 'x');
  await u.click(screen.getByRole('button', { name: 'Confirmar' }));
  expect(screen.getByRole('heading').textContent).toBe('Crie a senha da Administração');
});
