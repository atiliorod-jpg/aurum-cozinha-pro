// @vitest-environment jsdom
// O aceite dos Termos e o primeiro acesso da conta aberta pela Aurum (M69).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
const palco = vi.hoisted(() => ({ auth: {}, linhas: [], filtros: [] }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => palco.auth, SENHA_PRECISA_CODIGO: 'PRECISA' }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
vi.mock('../../lib/supabase', () => {
  const consulta = { select: () => consulta, order: () => consulta, eq: (c, v) => { palco.filtros.push([c, v]); return consulta; },
    limit: () => Promise.resolve({ data: palco.linhas, error: null }) };
  return { supabase: { from: () => consulta } };
});

import PrimeiroAcesso from '../../components/PrimeiroAcesso';
import AcessosDaAurum from '../../components/config/AcessosDaAurum';
import { ComSenha } from '../../components/SenhaDaAdministracao';
import { UIProvider } from '../../store/UIContext';
import { aceiteEmDia, faltaAceitar } from '../../utils/termos';
import { TERMOS_VERSAO } from '../Termos';

const conta = (extra) => ({
  sessao: { usuarioId: 'u1', restauranteId: 'r1', restauranteNome: 'Bistrô da Praça', cargo: 'cozinha' },
  temSenhaAdministracao: false, administracaoComSenha: true, administracaoAberta: false,
  aceite: { versao: null, senha_inicial: true, montagem: true },
  aceitarTermos: vi.fn(async (v) => { palco.auth = { ...palco.auth, aceite: { ...palco.auth.aceite, versao: v, montagem: false } }; return null; }),
  confirmarSenhaDoLogin: vi.fn(async (s) => (s === 'da-aurum' ? null : 'Senha do login errada.')),
  definirSenhaAdministracao: vi.fn(async () => { palco.auth = { ...palco.auth, temSenhaAdministracao: true }; return null; }),
  abrirAdministracao: vi.fn(async () => ({ ok: true })),
  conferirSenhaDaAdministracao: vi.fn(),
  atualizarSenha: vi.fn(async () => null), pedirCodigoDaSenha: vi.fn(), soltarOutrosAparelhos: vi.fn(async () => 0),
  conferirAceite: vi.fn(async () => {}),
  ...extra,
});
const abrir = (tela) => {
  const ver = () => <MemoryRouter><UIProvider>{tela}</UIProvider></MemoryRouter>;
  const r = render(ver());
  return { ...r, redesenhar: () => r.rerender(ver()) };
};
const tecla = (nome) => userEvent.click(screen.getByRole('button', { name: nome }));
const digitar = async (pin, fim) => { for (const n of pin) await tecla(n); await tecla(fim); };

beforeEach(() => { localStorage.clear(); palco.auth = conta(); palco.linhas = []; palco.filtros = []; });
afterEach(cleanup);

describe('qual versão falta aceitar', () => {
  it('compara como versão, e não como texto', () => {
    expect(aceiteEmDia('1.10', '1.9')).toBe(true);
    expect(aceiteEmDia('1.9', '1.10')).toBe(false);
    expect(aceiteEmDia('1.4', '1.4')).toBe(true);
    expect(aceiteEmDia(null, '1.4')).toBe(false);
  });
  it('sem resposta do banco, ou com a Aurum ainda montando a conta: não cobra', () => {
    expect(faltaAceitar(null, '1.4')).toBe(false);
    expect(faltaAceitar({ versao: null, montagem: true }, '1.4')).toBe(false);
    expect(faltaAceitar({ versao: null, montagem: false }, '1.4')).toBe(true);
    // aparelho com o app velho não pede uma versão que já ficou para trás
    expect(faltaAceitar({ versao: '1.5', montagem: false }, '1.4')).toBe(false);
  });
});

describe('o primeiro acesso', () => {
  it('Termos, senha da Administração e senha nova, pedindo a senha da Aurum uma vez só', async () => {
    const tela = abrir(<PrimeiroAcesso aoPular={() => {}} aoSair={() => {}} />);
    expect(screen.getByText(/passo 1 de 3/)).toBeTruthy();
    const aceitar = screen.getByRole('button', { name: 'Aceitar e continuar' });
    expect(aceitar.disabled).toBe(true); // sem marcar, não aceita
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(aceitar);
    expect(palco.auth.aceitarTermos).toHaveBeenCalledWith(TERMOS_VERSAO);

    tela.redesenhar();
    expect(screen.getByText(/passo 2 de 3/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Senha do login'), 'da-aurum');
    await tecla('Confirmar');
    await digitar('1357', 'Continuar');
    await digitar('1357', 'Salvar');
    expect(palco.auth.definirSenhaAdministracao).toHaveBeenCalledWith('1357', { peloLogin: true });

    tela.redesenhar();
    expect(screen.getByText(/passo 3 de 3/)).toBeTruthy();
    expect(screen.getByLabelText('Senha atual').value).toBe('da-aurum');
    await userEvent.type(screen.getByLabelText('Nova senha'), 'so-eu-sei-9');
    await userEvent.type(screen.getByLabelText('Repita a nova senha'), 'so-eu-sei-9');
    await tecla('Salvar senha');
    await waitFor(() => expect(palco.auth.conferirAceite).toHaveBeenCalled());
    expect(palco.auth.atualizarSenha).toHaveBeenCalledWith('so-eu-sei-9', { codigo: undefined, atual: 'da-aurum' });
  });

  it('antes do aceite, só pula quem ainda monta a conta; depois dele, dá para deixar a senha para depois', async () => {
    const pular = vi.fn();
    const tela = abrir(<PrimeiroAcesso aoPular={pular} aoSair={() => {}} />);
    await tecla(/montando esta conta/);
    expect(pular).toHaveBeenCalledTimes(1);
    palco.auth = conta({ aceite: { versao: null, senha_inicial: true, montagem: false } }); tela.redesenhar();
    expect(screen.queryByRole('button', { name: /montando|depois/ })).toBeNull();
    palco.auth = conta({ aceite: { versao: TERMOS_VERSAO, senha_inicial: true, montagem: false } }); tela.redesenhar();
    await tecla('Fazer depois');
    expect(pular).toHaveBeenCalledTimes(2);
  });

  it('se o aceite não gravar, diz o motivo e não avança', async () => {
    palco.auth = conta({ aceitarTermos: vi.fn(async () => 'Sem internet.') });
    abrir(<PrimeiroAcesso aoPular={() => {}} aoSair={() => {}} />);
    await userEvent.click(screen.getByRole('checkbox'));
    await tecla('Aceitar e continuar');
    expect(await screen.findByText('Sem internet.')).toBeTruthy();
  });
});

describe('a porta da Administração', () => {
  const porta = (liberado) => abrir(<ComSenha liberado={liberado}><p>por dentro</p></ComSenha>);
  const aberta = { administracaoAberta: true, temSenhaAdministracao: true };

  it('aberta e por aceitar: o aceite vem antes', () => {
    palco.auth = conta({ ...aberta, aceite: { versao: '1.1', senha_inicial: false, montagem: false } });
    porta(true);
    expect(screen.getByText(/mudaram desde a versão 1\.1/)).toBeTruthy();
    expect(screen.queryByText('por dentro')).toBeNull();
  });
  it('tela livre com a Administração fechada (a cozinha): nada na frente', () => {
    palco.auth = conta({ temSenhaAdministracao: true, aceite: { versao: null, senha_inicial: false, montagem: false } });
    porta(true);
    expect(screen.getByText('por dentro')).toBeTruthy();
  });
  it('já aceito, sem resposta do banco, ou a Aurum montando: entra direto', () => {
    for (const aceite of [{ versao: TERMOS_VERSAO }, null, { versao: null, montagem: true }]) {
      palco.auth = conta({ ...aberta, aceite });
      porta(true);
      expect(screen.getByText('por dentro')).toBeTruthy();
      cleanup();
    }
  });
});

describe('o que a Aurum fez nesta conta', () => {
  it('mostra data, ação e detalhe, só das linhas do suporte', async () => {
    palco.linhas = [{ id: '1', ts: new Date(2026, 11, 24, 14, 30).getTime(), dados: { acao: 'devolveu uma versão antiga', detalhe: 'itens, como estava em 20/12/2026 10:00' } }];
    abrir(<AcessosDaAurum />);
    expect(await screen.findByText(/Devolveu uma versão antiga: itens/)).toBeTruthy();
    expect(screen.getByText(/24\/12\/2026/)).toBeTruthy();
    expect(palco.filtros).toEqual([['restaurante_id', 'r1'], ['tipo', 'auditoria'], ['dados->>cargo', 'suporte']]);
  });
  it('sem acesso nenhum, diz isso; na demonstração, não pergunta', async () => {
    abrir(<AcessosDaAurum />);
    expect(await screen.findByText('A Aurum ainda não entrou nesta conta.')).toBeTruthy();
    cleanup(); palco.filtros = [];
    palco.auth = conta({ sessao: { demo: true, restauranteId: 'demo' } });
    abrir(<AcessosDaAurum />);
    expect(palco.filtros).toEqual([]);
  });
});
