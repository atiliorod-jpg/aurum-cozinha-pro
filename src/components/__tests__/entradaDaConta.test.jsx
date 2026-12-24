// @vitest-environment jsdom
// =====================================================================
//  As telas de quem ainda não entrou de vez (22/12/2026, auditoria: acesso-1,
//  3, 4 e 7): conta vencida, cadastro que parou no meio, senha nova pelo link
//  do e-mail e o cartão do primeiro uso.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const estado = vi.hoisted(() => ({ app: {}, auth: {} }));
vi.mock('../../store/AppContext', () => ({ useApp: () => estado.app }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => estado.auth }));
vi.mock('../../store/UIContext', () => ({ useUI: () => ({ toast: estado.toast }) }));
vi.mock('../../utils/conexao', () => ({ textoDaFalhaDeRede: async () => 'SEM INTERNET AQUI.', explicarErroAuth: async (e) => `Erro: ${e}` }));

import BloqueioAssinatura from '../BloqueioAssinatura';
import CadastroIncompleto from '../CadastroIncompleto';
import PrimeiroUso from '../PrimeiroUso';
import NovaSenha from '../../pages/NovaSenha';

const zap = () => decodeURIComponent(screen.getByRole('link', { name: 'Falar com a Aurum no WhatsApp' }).getAttribute('href'));

beforeEach(() => {
  estado.app = { exportarBackup: vi.fn(async () => ({ faltou: ['o desperdício'] })) };
  estado.toast = vi.fn();
  estado.auth = {};
});
afterEach(cleanup);

describe('conta que não abre', () => {
  const abrir = (props) => render(<MemoryRouter><BloqueioAssinatura onSair={() => {}} {...props} /></MemoryRouter>);

  it('⚠️ vencida: o caminho para pagar aparece, sem perguntar o cargo; o WhatsApp também', () => {
    abrir({ eraAssinante: true });
    expect(screen.getByRole('heading', { name: 'Sua assinatura venceu' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver plano e assinar' }).getAttribute('href')).toBe('/pagamento');
    expect(screen.getByText('Pede a senha da Administração.')).toBeTruthy();
    expect(screen.queryByText(/Só a conta dona/)).toBeNull();
    expect(zap()).toMatch(/venceu/);
  });

  it('teste terminado: idem, com a frase de quem nunca pagou', () => {
    abrir({});
    expect(screen.getByRole('heading', { name: 'Seu período de teste terminou' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver plano e assinar' })).toBeTruthy();
  });

  it('esperando a Aurum liberar: WhatsApp, e nenhum botão de pagar', () => {
    abrir({ aguardando: true });
    expect(screen.queryByRole('link', { name: 'Ver plano e assinar' })).toBeNull();
    expect(zap()).toMatch(/liberar o acesso/);
  });

  it('suspensa: sem pagar, e com o link do suporte que a frase manda procurar', () => {
    abrir({ bloqueado: true });
    expect(screen.queryByRole('link', { name: 'Ver plano e assinar' })).toBeNull();
    expect(zap()).toMatch(/suspensa/);
  });

  it('baixar os dados e sair funcionam em qualquer situação', async () => {
    const u = userEvent.setup();
    const sair = vi.fn();
    abrir({ bloqueado: true, onSair: sair });
    await u.click(screen.getByRole('button', { name: /Baixar meus dados/ }));
    await u.click(screen.getByRole('button', { name: 'Sair da conta' }));
    expect(estado.app.exportarBackup).toHaveBeenCalledTimes(1);
    // vencida, o banco não mostra tudo: a pessoa fica sabendo
    expect(estado.toast.mock.calls[0][0]).toMatch(/sem o desperdício/);
    expect(sair).toHaveBeenCalledTimes(1);
  });
});

describe('cadastro que parou no meio', () => {
  it('diz o motivo e tenta de novo ali mesmo', async () => {
    const u = userEvent.setup();
    const tentar = vi.fn(async () => true);
    render(<CadastroIncompleto motivo="Já existe uma conta com este CNPJ." aoTentar={tentar} aoSair={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Não consegui criar o restaurante' })).toBeTruthy();
    expect(screen.getByText(/Já existe uma conta usando este CNPJ/)).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(tentar).toHaveBeenCalledTimes(1);
    // respondeu, mas a conta continua sem casa
    expect(await screen.findByText(/Ainda não deu certo/)).toBeTruthy();
    expect(zap()).toMatch(/cadastro/);
  });

  it('sem internet na tentativa: diz que é a internet', async () => {
    const u = userEvent.setup();
    render(<CadastroIncompleto aoTentar={async () => false} aoSair={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Cadastro incompleto' })).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('SEM INTERNET AQUI.')).toBeTruthy();
  });
});

describe('senha nova pelo link do e-mail', () => {
  it('tem saída: "Agora não"', async () => {
    const u = userEvent.setup();
    estado.auth = { atualizarSenha: vi.fn(async () => null), sairDaRecuperacao: vi.fn() };
    render(<NovaSenha />);
    await u.click(screen.getByRole('button', { name: 'Agora não' }));
    expect(estado.auth.sairDaRecuperacao).toHaveBeenCalledTimes(1);
    expect(estado.auth.atualizarSenha).not.toHaveBeenCalled();
  });

  it('confere as duas senhas antes de mandar, e mostra o erro traduzido', async () => {
    const u = userEvent.setup();
    estado.auth = { atualizarSenha: vi.fn(async () => 'igual à antiga'), sairDaRecuperacao: vi.fn() };
    render(<NovaSenha />);
    await u.type(screen.getByLabelText('Nova senha (mínimo 8 caracteres)'), 'senha-nova-1');
    await u.type(screen.getByLabelText('Confirme a nova senha'), 'senha-nova-2');
    await u.click(screen.getByRole('button', { name: 'Salvar senha' }));
    expect(screen.getByText('As senhas não conferem.')).toBeTruthy();
    expect(estado.auth.atualizarSenha).not.toHaveBeenCalled();

    await u.clear(screen.getByLabelText('Confirme a nova senha'));
    await u.type(screen.getByLabelText('Confirme a nova senha'), 'senha-nova-1');
    await u.click(screen.getByRole('button', { name: 'Salvar senha' }));
    expect(await screen.findByText('Erro: igual à antiga')).toBeTruthy();
  });
});

describe('o cartão do primeiro uso', () => {
  const NOVA = { pessoas: [], prefs: {}, prefsConhecidas: true, addPessoa: vi.fn(), setPref: vi.fn() };
  const titulo = () => screen.queryByRole('heading', { name: 'Antes de imprimir o primeiro rolo' });

  it('⚠️ aparece no login da casa mesmo com a Administração fechada (o cargo que vale é "cozinha")', () => {
    estado.app = NOVA;
    estado.auth = { sessao: { cargo: 'cozinha', cargoDaConta: 'diretoria' }, temPermissao: () => false };
    render(<PrimeiroUso />);
    expect(titulo()).toBeTruthy();
  });

  it('um login antigo da equipe não vê', () => {
    estado.app = NOVA;
    estado.auth = { sessao: { cargo: 'cozinha', cargoDaConta: 'cozinha' }, temPermissao: () => false };
    render(<PrimeiroUso />);
    expect(titulo()).toBeNull();
  });

  it('com nome e endereço cadastrados, some', () => {
    estado.auth = { sessao: { cargo: 'cozinha', cargoDaConta: 'diretoria' }, temPermissao: () => false };
    estado.app = { ...NOVA, pessoas: ['Ana'], prefs: { estabelecimento: { endereco: 'Rua Um, 10' } } };
    render(<PrimeiroUso />);
    expect(titulo()).toBeNull();
  });
});
