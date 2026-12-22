// @vitest-environment jsdom
// =====================================================================
//  A ENTRADA NO APP, INTEIRA, com um login de mentira (22/12/2026, auditoria
//  de 21/12: acesso-2, 3, 4 e 6)
//
//  Monta o AuthProvider de verdade e faz o que a pessoa faz: entra, cria a
//  senha da Administração, sai, entra de novo, abre o link do e-mail. Confere
//  a tela E o banco (sessões, aparelhos, Administração aberta).
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';
import { criarContas, EMAIL, SENHA_DO_LOGIN } from './contasDeMentira';

// máquina ocupada não é defeito: aqui se mede o comportamento, não a pressa
vi.setConfig({ testTimeout: 30_000 });

const palco = vi.hoisted(() => ({ contas: null, principal: null }));
vi.mock('../../lib/supabase', () => ({
  supabase: new Proxy({}, { get: (_alvo, nome) => palco.principal[nome] }),
  clienteAvulso: () => palco.contas.criarCliente(),
  soltarAvulso: async (c) => { if (c) await c.auth.signOut({ scope: 'local' }); },
}));
vi.mock('../../lib/relatarErro', () => ({ enviarPendentes: vi.fn(), definirUsuarioDosErros: vi.fn(), relatarErro: vi.fn() }));

let app;
let contas;
const espiar = (v) => { app = v; };
const fazer = async (gesto) => { let r; await act(async () => { r = await gesto(); }); return r; };

/**
 * Abre o app: `logado` = o aparelho já tem a sessão guardada; `endereco` = o
 * que vem depois do # (lido quando o arquivo carrega); `antesDaTela` roda com
 * o app carregado e ainda sem nada montado.
 */
async function abrir({ logado = true, endereco = '', antesDaTela } = {}) {
  vi.resetModules();
  window.history.replaceState(null, '', `/${endereco ? `#${endereco}` : ''}`);
  palco.contas = contas;
  palco.principal = contas.criarCliente({ principal: true, sessao: logado ? contas.sessaoAntiga() : null });
  const { AuthProvider, useAuth } = await import('../AuthContext');
  const Sonda = () => { espiar(useAuth()); return null; };
  await antesDaTela?.();
  render(<AuthProvider><Sonda /></AuthProvider>);
  await waitFor(() => expect(app.carregando).toBe(false));
  if (logado && contas.bd.perfis.length) await waitFor(() => expect(app.sessao?.restauranteId).toBeTruthy());
}
const vagas = () => contas.bd.aparelhos.filter(a => a.situacao === 'ativo').length;

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  app = null;
  contas = criarContas();
  vi.stubGlobal('fetch', async () => { if (contas.modo !== 'ok') throw new TypeError('Failed to fetch'); return new Response(''); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

describe('criar a senha da Administração com a senha do login', () => {
  it('⚠️ o aparelho continua o MESMO: a sessão não muda, nenhuma vaga a mais, e nada fica aberto no servidor', async () => {
    await abrir();
    await waitFor(() => expect(vagas()).toBe(1));
    const sessaoAntes = palco.principal.sessaoAtual().id;

    expect(await fazer(() => app.confirmarSenhaDoLogin(SENHA_DO_LOGIN))).toBeNull();
    expect(await fazer(() => app.definirSenhaAdministracao('4321', { peloLogin: true }))).toBeNull();
    expect(contas.bd.senhaAdm).toBe('4321');
    expect(await fazer(() => app.abrirAdministracao('4321'))).toEqual({ ok: true });
    expect(app.administracaoAberta).toBe(true);
    // quem ficou com a Administração aberta no banco é a sessão deste aparelho
    expect([...contas.bd.admAberta]).toEqual([sessaoAntes]);

    // a conferência de sempre (a cada 5 minutos) não acha um aparelho novo
    await fazer(() => app.conferirAparelho());
    expect(vagas()).toBe(1);
    expect(palco.principal.sessaoAtual().id).toBe(sessaoAntes);
    expect([...contas.bd.sessoes.keys()]).toEqual([sessaoAntes]);
  });

  it('com as 3 vagas ocupadas, "Esqueci a senha" não joga este aparelho para a fila do 4º', async () => {
    contas.bd.senhaAdm = '1111';
    await abrir();
    await waitFor(() => expect(vagas()).toBe(1));
    contas.bd.aparelhos.push({ sessao: 'x', situacao: 'ativo' }, { sessao: 'y', situacao: 'ativo' });
    await fazer(() => app.confirmarSenhaDoLogin(SENHA_DO_LOGIN));
    await fazer(() => app.definirSenhaAdministracao('2222', { peloLogin: true }));
    await fazer(() => app.conferirAparelho());
    expect(app.aparelho.situacao).toBe('ativo');
    expect(contas.bd.aparelhos).toHaveLength(3);
  });

  it('senha do login errada: diz isso, e nada muda', async () => {
    await abrir();
    expect(await fazer(() => app.confirmarSenhaDoLogin('outra'))).toBe('Senha do login errada.');
    expect(contas.bd.sessoes.size).toBe(1);
    expect(app.sessao.usuarioId).toBe('u1');
  });

  it('sem internet: diz que é a internet (e não "sua sessão expirou")', async () => {
    await abrir();
    contas.modo = 'semRede';
    expect(await fazer(() => app.confirmarSenhaDoLogin(SENHA_DO_LOGIN))).toMatch(/sem internet/);
  });

  it('passou de 10 minutos entre confirmar e salvar: pede a senha do login de novo', async () => {
    await abrir();
    await fazer(() => app.confirmarSenhaDoLogin(SENHA_DO_LOGIN));
    const agora = Date.now();
    contas.agora = () => agora + 11 * 60 * 1000;
    const erro = await fazer(() => app.definirSenhaAdministracao('4321', { peloLogin: true }));
    expect(erro).toMatch(/Digite de novo a senha do login/);
    expect(contas.bd.senhaAdm).toBeNull();
    // sem prova nenhuma, a resposta é a mesma (a tela volta para a senha do login)
    expect(await fazer(() => app.definirSenhaAdministracao('4321', { peloLogin: true }))).toBe(erro);
  });

  it('trocar a senha com a Administração aberta usa a sessão deste aparelho', async () => {
    contas.bd.senhaAdm = '1111';
    await abrir();
    expect(await fazer(() => app.definirSenhaAdministracao('2222'))).toMatch(/abra a Administração/);
    await fazer(() => app.abrirAdministracao('1111'));
    expect(await fazer(() => app.definirSenhaAdministracao('2222'))).toBeNull();
    expect(contas.bd.senhaAdm).toBe('2222');
  });

  it('desistiu e saiu da conta: a confirmação não fica aberta no servidor', async () => {
    await abrir();
    await fazer(() => app.confirmarSenhaDoLogin(SENHA_DO_LOGIN));
    expect(contas.bd.sessoes.size).toBe(2);
    await fazer(() => app.logout());
    await waitFor(() => expect(contas.bd.sessoes.size).toBe(0));
  });
});

describe('sair da conta fecha a Administração', () => {
  it('⚠️ entrar de novo com a MESMA conta, sem fechar o app: a Administração vem fechada', async () => {
    contas.bd.senhaAdm = '1111';
    await abrir();
    await waitFor(() => expect(vagas()).toBe(1));
    await fazer(() => app.abrirAdministracao('1111'));
    expect(app.sessao.cargo).toBe('diretoria');

    await fazer(() => app.logout());
    expect(app.sessao).toBeNull();
    // o banco fechou também, e a vaga do aparelho voltou
    expect(contas.bd.admAberta.size).toBe(0);
    expect(vagas()).toBe(0);

    expect(await fazer(() => app.login(EMAIL, SENHA_DO_LOGIN))).toBeNull();
    await waitFor(() => expect(app.sessao?.restauranteId).toBe('casa-a'));
    expect(app.administracaoAberta).toBe(false);
    expect(app.sessao.cargo).toBe('cozinha');
  });

  it('a sessão caiu por fora (outra aba saiu): a mesma coisa', async () => {
    contas.bd.senhaAdm = '1111';
    await abrir();
    await fazer(() => app.abrirAdministracao('1111'));
    await fazer(() => palco.principal.auth.signOut());
    await waitFor(() => expect(app.sessao).toBeNull());
    await fazer(() => app.login(EMAIL, SENHA_DO_LOGIN));
    await waitFor(() => expect(app.sessao?.restauranteId).toBe('casa-a'));
    expect(app.administracaoAberta).toBe(false);
  });

  it('a demonstração começa do zero para o próximo visitante (senha 1234 e fechada)', async () => {
    await abrir({ logado: false });
    await fazer(() => app.entrarDemo('etiquetas'));
    await fazer(() => app.abrirAdministracao('1234'));
    await fazer(() => app.definirSenhaAdministracao('9999'));
    await fazer(() => app.logout());

    await fazer(() => app.entrarDemo('etiquetas'));
    expect(app.administracaoAberta).toBe(false);
    expect(await fazer(() => app.abrirAdministracao('1234'))).toEqual({ ok: true });
  });
});

describe('o link de "esqueci minha senha"', () => {
  it('⚠️ só escrever type=recovery no endereço NÃO abre a tela de senha nova numa conta aberta', async () => {
    await abrir({ endereco: 'type=recovery' });
    expect(app.recuperando).toBe(false);
    expect(app.sessao.restauranteId).toBe('casa-a');
    expect(window.location.hash).toBe('');
  });

  it('nem com um código inventado (o Supabase recusa e mantém a sessão de antes)', async () => {
    await abrir({ endereco: 'type=recovery&access_token=inventado&refresh_token=x' });
    expect(app.recuperando).toBe(false);
    expect(window.location.hash).toBe('');
  });

  it('o link de verdade abre a tela, mesmo que o aviso chegue antes de o app montar', async () => {
    await abrir({ logado: false, endereco: 'type=recovery&access_token=bom', antesDaTela: () => palco.principal.linkDeRecuperacao() });
    expect(app.recuperando).toBe(true);
  });

  it('o aviso que chega depois também abre; "Agora não" entra no app com a senha de antes', async () => {
    await abrir({ logado: false });
    await fazer(() => palco.principal.linkDeRecuperacao());
    expect(app.recuperando).toBe(true);
    await fazer(() => app.sairDaRecuperacao());
    expect(app.recuperando).toBe(false);
    await waitFor(() => expect(app.sessao?.restauranteId).toBe('casa-a'));
    expect(contas.bd.usuarios[0].senha).toBe(SENHA_DO_LOGIN);
  });

  it('senha nova salva: fecha a tela e entra no app', async () => {
    await abrir({ logado: false });
    await fazer(() => palco.principal.linkDeRecuperacao());
    expect(await fazer(() => app.atualizarSenha('senha-nova-1'))).toBeNull();
    expect(app.recuperando).toBe(false);
    await waitFor(() => expect(app.sessao?.restauranteId).toBe('casa-a'));
    expect(contas.bd.usuarios[0].senha).toBe('senha-nova-1');
  });

  it('link que não entrou, sem conta aberta: a tela de entrada explica', async () => {
    await abrir({ logado: false, endereco: 'type=recovery&access_token=velho' });
    expect(app.recuperando).toBe(false);
    expect(app.erroDoLink).toBe('O link não funcionou. Peça um novo em "Esqueci minha senha".');
  });

  it('o motivo que o Supabase mandou no endereço continua valendo', async () => {
    await abrir({ logado: false, endereco: 'error=access_denied&error_code=otp_expired&error_description=x' });
    expect(app.erroDoLink).toMatch(/Este link expirou/);
  });
});

describe('o cadastro que para no meio', () => {
  const CADASTRO = { aurum_cadastro: { nome: 'Ana', nomeRestaurante: 'Casa Nova', cnpj: '11222333000181', produto: 'etiquetas' } };

  it('⚠️ duas abas no link do e-mail: a segunda não diz "CNPJ já usado" para a dona dele', async () => {
    contas = criarContas({ semPerfil: true, metadata: CADASTRO });
    // a outra aba criou a casa um instante antes desta
    contas.recusar = ({ nome }) => {
      if (nome !== 'criar_restaurante' || contas.bd.perfis.length) return null;
      contas.bd.restaurantes.push({ id: 'casa-nova', nome: 'Casa Nova', cnpj: '11222333000181', produto: 'etiquetas', regime: 'pagante', bloqueado: false });
      contas.bd.perfis.push({ id: 'u1', nome: 'Ana', cargo: 'diretoria', ativo: true, restaurante_id: 'casa-nova' });
      return { message: 'Já existe uma conta com este CNPJ.', code: 'P0001' };
    };
    await abrir();
    await waitFor(() => expect(app.sessao?.restauranteId).toBe('casa-nova'));
    expect(app.cadastroPendenteErro).toBeNull();
  });

  it('CNPJ de outra conta: explica, e "Tentar de novo" resolve quando ele é liberado', async () => {
    contas = criarContas({ semPerfil: true, metadata: CADASTRO });
    contas.bd.restaurantes.push({ id: 'outra', nome: 'Outra', cnpj: '11222333000181' });
    await abrir();
    await waitFor(() => expect(app.cadastroPendenteErro).toBe('Já existe uma conta com este CNPJ.'));
    expect(app.sessao.restauranteId).toBeNull();

    contas.bd.restaurantes = [];
    expect(await fazer(() => app.reconfirmar())).toBe(true);
    await waitFor(() => expect(app.sessao?.restauranteId).toBeTruthy());
    expect(app.cadastroPendenteErro).toBeNull();
  });

  it('a internet caiu bem na hora de criar: a frase fala da internet, e tentar de novo cria', async () => {
    contas = criarContas({ semPerfil: true, metadata: CADASTRO });
    contas.recusar = ({ nome }) => (nome === 'criar_restaurante' ? { message: 'TypeError: Failed to fetch', status: 0 } : null);
    await abrir();
    await waitFor(() => expect(app.cadastroPendenteErro).toBeTruthy());
    expect(app.cadastroPendenteErro).not.toMatch(/fetch/i);

    contas.recusar = null;
    await fazer(() => app.reconfirmar());
    await waitFor(() => expect(app.sessao?.restauranteNome).toBe('Casa Nova'));
  });
});
