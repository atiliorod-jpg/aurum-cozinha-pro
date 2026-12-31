// @vitest-environment jsdom
// =====================================================================
//  O APP INTEIRO, ENTRANDO E FICANDO NA CONTA (23/12/2026, auditoria)
//
//  App.jsx de verdade, com a biblioteca de verdade do Supabase e um servidor
//  HTTP de mentira. É o que o login simulado dos outros testes não mostra: o
//  que acontece com a cozinha quando o servidor tropeça, a sessão acaba, a
//  senha muda noutro aparelho ou o relógio do celular está errado.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { criarServidorHttp, casaA, ANON, DIA } from './servidorHttpDeMentira';
import { APP_VERSAO } from '../data/novidades';

vi.setConfig({ testTimeout: 60_000 });

const palco = vi.hoisted(() => ({ cliente: null, guardados: new Map() }));
// O arquivo DE VERDADE (com a busca que protege a sessão); só o canal ao vivo é
// de mentira. ⚠️ Refeito a cada abertura: `resetModules` não esquece o que veio
// de um vi.mock, e todos os testes dividiriam o mesmo cliente.
const appNovo = () => {
  vi.resetModules();
  vi.doMock('../lib/supabase', async (importar) => {
    const real = await importar();
    const canal = { on: () => canal, subscribe: () => canal, unsubscribe: () => {}, track: () => {} };
    real.supabase.channel = () => canal;
    real.supabase.removeChannel = async () => {};
    palco.cliente = real.supabase;
    return real;
  });
};
vi.mock('../lib/registrosLocais', () => ({
  lerRegistrosLocais: async (chave) => palco.guardados.get(chave) || null,
  gravarRegistrosLocais: async (chave, linhas, ate) => { palco.guardados.set(chave, JSON.parse(JSON.stringify({ linhas, ate }))); },
  apagarRegistrosLocais: async () => palco.guardados.clear(),
}));

const H = 3600_000;
let s;
// ⚠️ UM ENDEREÇO POR TESTE: o cliente do teste anterior pode ainda estar
// tentando renovar o acesso. Com o mesmo endereço, ele falaria com o servidor
// do teste seguinte e apagaria a sessão dele (a chave guardada sai do endereço).
let teste = 0; let endereco; let CHAVE;
const guardarLogin = (sid) => localStorage.setItem(CHAVE, JSON.stringify(s.corpoDaSessao(sid)));
const copiaConfirmada = (haHoras = 1, campos = {}) => localStorage.setItem('pe::_sessao::ultima', JSON.stringify({
  usuarioId: 'u1', confirmadoEm: Date.now() - haHoras * H, desvioMs: 0, usuarios: [],
  sessao: {
    usuarioId: 'u1', email: 'dona@teste.invalid', nome: 'Casa A', cargo: 'diretoria', restauranteId: 'casa-a', restauranteNome: 'Casa A',
    produto: 'etiquetas', assinaturaLida: true, assinaturaAte: new Date(Date.now() + 20 * DIA).toISOString(), regime: 'pagante', ...campos,
  },
}));

async function abrirApp(rota = '/') {
  appNovo();
  window.history.replaceState(null, '', rota);
  const { default: App } = await import('../App');
  return render(<App />);
}
async function abrirSoOLogin() {
  appNovo();
  const { AuthProvider, useAuth } = await import('../store/AuthContext');
  const app = {};
  const Sonda = () => { app.atual = useAuth(); return null; };
  render(<AuthProvider><Sonda /></AuthProvider>);
  await waitFor(() => expect(app.atual.carregando).toBe(false), { timeout: 20_000 });
  return app;
}
const fecharApp = async () => {
  cleanup();
  try { await palco.cliente?.auth.stopAutoRefresh(); await palco.cliente?.auth.dispose?.(); } catch { /* nada */ }
};
// ⚠️ em fatias curtas: dentro de um `act` só, o React segura os efeitos até o fim
const esperar = async (ms) => { for (let t = 0; t < ms; t += 40) await act(async () => { await new Promise(r => setTimeout(r, 40)); }); };
const titulos = () => screen.queryAllByRole('heading').map(h => h.textContent.trim());
const tela = () => document.body.textContent.replace(/\s+/g, ' ');
const vaiPara = (titulo) => waitFor(() => expect(titulos()).toContain(titulo), { timeout: 20_000 });
const digitar = async (u, numeros, botao) => {
  for (const d of numeros) await u.click(screen.getByRole('button', { name: d }));
  await u.click(screen.getByRole('button', { name: botao }));
};
const abrirAdministracao = async (u, rota = '/administracao') => {
  await abrirApp(rota);
  await vaiPara('Senha da Administração');
  await digitar(u, '4321', 'Entrar');
};
/** Anda com o relógio e "volta" para o app (como quem foi ao e-mail ou ao WhatsApp). */
const voltarDepoisDe = async (ms) => {
  const real = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => real() + ms);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
};
const entrarNaTela = async (u, senha) => {
  await vaiPara('Entrar');
  await u.clear(screen.getByLabelText('E-mail ou usuário'));
  await u.type(screen.getByLabelText('E-mail ou usuário'), 'dona@teste.invalid');
  await u.type(screen.getByLabelText('Senha'), senha);
  await u.click(screen.getByRole('button', { name: 'Entrar' }));
};
const outroAparelho = (nome) => {
  const sid = s.abrirSessao('u1', { dias: 10 });
  s.aparelhos.push({ id: `ap-${sid}`, rid: 'casa-a', sessao: sid, nome, visto: s.agora() - H, situacao: 'ativo' });
  return sid;
};

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); palco.guardados.clear();
  localStorage.setItem('aurum_versao_vista', APP_VERSAO);
  teste += 1; endereco = `https://robo${teste}.invalid`; CHAVE = `sb-robo${teste}-auth-token`;
  vi.stubEnv('VITE_SUPABASE_URL', endereco);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', ANON);
  s = criarServidorHttp();
  window.scrollTo = () => {};
  window.open = () => null;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  vi.stubGlobal('fetch', async (alvo, op) => {
    const u = String(alvo?.url || alvo);
    if (u.startsWith(endereco)) return s.fetch(alvo, op);
    if (!s.rede || u.includes('.invalid')) throw new TypeError('Failed to fetch');
    return new Response('');
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => { await fecharApp(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('o app fica guardado no aparelho (31/12/2026)', () => {
  const comEspaco = (persist) => Object.defineProperty(navigator, 'storage', { configurable: true, value: { persisted: async () => false, persist } });
  afterEach(() => { delete navigator.storage; });

  it('aparelho da casa pede para o navegador não apagar o app; a tela de entrada, não', async () => {
    const persist = vi.fn(async () => true); comEspaco(persist);
    casaA(s);
    await abrirApp(); await vaiPara('Entrar');
    expect(persist).not.toHaveBeenCalled();
    await fecharApp();
    guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirApp(); await vaiPara('Imprimir etiqueta');
    expect(persist).toHaveBeenCalledTimes(1);
  });
});

describe('o servidor tropeça e a cozinha continua imprimindo', () => {
  it('a 1ª leitura da conta falha: quem está em teste não lê "Falta liberarmos o seu acesso"', async () => {
    casaA(s, { restaurante: { assinatura_ate: null, teste_ate: new Date(Date.now() + 9 * DIA).toISOString() } });
    guardarLogin(s.abrirSessao('u1', { dias: 5 }));
    let falhas = 0;
    s.interceptar = (p) => {
      if (p.caminho !== '/rest/v1/restaurantes' || falhas) return null;
      falhas += 1;
      return s.R(500, { code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null });
    };
    await abrirApp();
    await vaiPara('Imprimir etiqueta');
    // e a cópia que abre sem internet guarda a conta inteira
    await waitFor(() => expect(JSON.parse(localStorage.getItem('pe::_sessao::ultima')).sessao).toMatchObject({ produto: 'etiquetas', testeAte: s.restaurantes[0].teste_ate }));
  });

  for (const [nome, status] of [['500, banco do login reiniciando', 500], ['429, pedidos demais', 429], ['540, projeto pausado', 540]]) {
    it(`${nome}, ao abrir de manhã: não cai no login`, async () => {
      casaA(s);
      const sid = s.abrirSessao('u1', { dias: 20 });
      s.desvio = -9 * H; guardarLogin(sid); s.desvio = 0; copiaConfirmada(9);
      s.interceptar = () => s.R(status, { message: 'indisponível' });
      await abrirApp();
      await vaiPara('Imprimir etiqueta');
      expect(localStorage.getItem(CHAVE)).toBeTruthy();
    });
  }

  it('540 com o app já aberto há 1 hora: continua na conta', async () => {
    casaA(s); guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirApp(); await vaiPara('Imprimir etiqueta'); await esperar(300);
    s.interceptar = () => s.R(540, { message: 'Project paused' });
    await voltarDepoisDe(61 * 60_000);
    await esperar(1500);
    expect(titulos()).toContain('Imprimir etiqueta');
    expect(localStorage.getItem(CHAVE)).toBeTruthy();
  });

  it('o banco acordando não abre a Administração sem senha', async () => {
    const u = userEvent.setup();
    casaA(s); guardarLogin(s.abrirSessao('u1', { dias: 20 })); copiaConfirmada();
    s.interceptar = (p) => (p.caminho.startsWith('/rest/')
      ? s.R(503, { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.', details: null, hint: null }) : null);
    await abrirApp(); await vaiPara('Imprimir etiqueta'); await esperar(400);
    s.interceptar = null;
    await u.click(screen.getByRole('link', { name: /Administração/ }));
    await vaiPara('Senha da Administração');
  });
});

describe('o relógio do aparelho está errado', () => {
  it('5 horas adiantado: renova o acesso uma vez, e não a cada pedido', async () => {
    s.desvio = -5 * H;
    casaA(s); guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirApp(); await esperar(2000);
    expect(s.pedidos.length).toBeGreaterThan(5);
    expect(s.quantos('/auth/v1/token', 'refresh_token')).toBeLessThanOrEqual(2);
  });

  it('1 hora atrasado: renova sozinho, e a Administração abre', async () => {
    const u = userEvent.setup();
    casaA(s); const sid = s.abrirSessao('u1', { dias: 20 });
    s.desvio = H - 61 * 60_000; guardarLogin(sid); // o acesso saiu há 61 min
    s.desvio = H; copiaConfirmada();
    await abrirAdministracao(u);
    await waitFor(() => expect(titulos()).not.toContain('Senha da Administração'), { timeout: 10_000 });
    expect(tela()).not.toMatch(/JWT expired/);
  });

  // 31/12/2026: a etiqueta usa a hora do aparelho, e nada avisava
  it('26 horas adiantado: avisa onde se imprime, e some quando a pessoa acerta', async () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(180); // o GitHub roda em UTC
    s.desvio = -26 * H;
    casaA(s); guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirApp(); await vaiPara('Imprimir etiqueta');
    await waitFor(() => expect(tela()).toMatch(/A data deste aparelho está errada/), { timeout: 10_000 });
    s.desvio = 0; // foi aos ajustes e voltou o relógio: "agora" fica antes da última conferida
    await voltarDepoisDe(-26 * H);
    await waitFor(() => expect(tela()).not.toMatch(/deste aparelho está errada/), { timeout: 10_000 });
  });
});

describe('a sessão acabou', () => {
  it('senha trocada noutro aparelho: abre na tela de entrada, e não num app sem casa', async () => {
    casaA(s); const sid = s.abrirSessao('u1', { dias: 3 }); guardarLogin(sid); copiaConfirmada();
    s.sessoes.delete(sid);
    await abrirApp();
    await vaiPara('Entrar');
    await esperar(400);
    expect(titulos()).toContain('Entrar');
  });

  it('a da Aurum, no modo suporte: quem entra depois não cai na casa do cliente', async () => {
    const { SUPER_ADMIN_ID } = await import('../lib/superAdmin');
    casaA(s);
    s.usuarios.push({ id: SUPER_ADMIN_ID, email: 'aurum@teste.invalid', senha: 'da-aurum', factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] });
    const sid = s.abrirSessao(SUPER_ADMIN_ID, { aal: 'aal2' }); guardarLogin(sid);
    const app = await abrirSoOLogin();
    s.autorizadas['casa-z'] = 'ver';
    await act(async () => { expect(await app.atual.verComoRestaurante('casa-z', 'Restaurante Z', 'etiquetas')).toBeNull(); });
    expect(app.atual.impersonando).toMatchObject({ restauranteId: 'casa-z' });
    s.sessoes.delete(sid);
    await act(async () => { await palco.cliente.auth.refreshSession(); }); await esperar(200);
    await act(async () => { await app.atual.login('dona@teste.invalid', 'login-certo'); });
    await waitFor(() => expect(app.atual.sessao?.restauranteNome).toBe('Casa A'));
    expect(app.atual.impersonando).toBeNull();
  });
});

describe('o código do painel da Aurum vale 12 horas (M68)', () => {
  const abrirPainel = async (codigoHa) => {
    const { SUPER_ADMIN_ID } = await import('../lib/superAdmin');
    s.usuarios.push({ id: SUPER_ADMIN_ID, email: 'aurum@teste.invalid', senha: 'da-aurum', factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] });
    guardarLogin(s.abrirSessao(SUPER_ADMIN_ID, { aal: 'aal2', codigoHa }));
    return abrirSoOLogin();
  };

  it('digitado há 2 horas: entra direto, mesmo com o relógio do aparelho 3 dias adiantado', async () => {
    s.desvio = -3 * DIA;
    const app = await abrirPainel(2 * H);
    await waitFor(() => expect(app.atual.nivelLogin).toBe('aal2'), { timeout: 10_000 });
  });

  it('digitado há 13 horas: pede de novo, e o código novo abre o painel', async () => {
    const app = await abrirPainel(13 * H);
    await waitFor(() => expect(app.atual.nivelLogin).toBe('vencido'), { timeout: 10_000 });
    await act(async () => { await palco.cliente.auth.mfa.challengeAndVerify({ factorId: 'f1', code: '123456' }); await app.atual.verificarNivel(); });
    expect(app.atual.nivelLogin).toBe('aal2');
  });
});

describe('a senha do login', () => {
  const pedirATroca = async (u, atual = 'login-certo') => {
    await u.click(await screen.findByRole('button', { name: 'Trocar senha' }, { timeout: 15_000 }));
    await u.type(screen.getByLabelText('Senha atual'), atual);
    await u.type(screen.getByLabelText('Nova senha'), 'senha-nova-1');
    await u.type(screen.getByLabelText('Repita a nova senha'), 'senha-nova-1');
    await u.click(screen.getByRole('button', { name: 'Salvar senha' }));
  };

  it('a Administração fechou enquanto a pessoa buscava o código no e-mail: o campo do código continua lá', async () => {
    const u = userEvent.setup();
    casaA(s); guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirAdministracao(u, '/administracao/conta');
    await pedirATroca(u);
    await screen.findByLabelText('Código que chegou no e-mail', {}, { timeout: 5000 });
    await voltarDepoisDe(4 * 60_000);
    await vaiPara('Senha da Administração');
    await digitar(u, '4321', 'Entrar');
    const campo = await screen.findByLabelText('Código que chegou no e-mail', {}, { timeout: 5000 });
    // o código que ela tem na mão ainda vale: nenhum outro foi mandado
    await u.type(screen.getByLabelText('Senha atual'), 'login-certo');
    await u.type(screen.getByLabelText('Nova senha'), 'senha-nova-1');
    await u.type(screen.getByLabelText('Repita a nova senha'), 'senha-nova-1');
    await u.type(campo, '123456');
    await u.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(s.usuarios[0].senha).toBe('senha-nova-1'));
    expect(s.quantos('/reauthenticate')).toBe(1);
  });

  it('quem não sabe a senha atual não troca, nem logo depois de entrar', async () => {
    const u = userEvent.setup();
    casaA(s); guardarLogin(s.abrirSessao('u1'));
    await abrirAdministracao(u, '/administracao/conta');
    await pedirATroca(u, 'chute');
    await waitFor(() => expect(tela()).toMatch(/A senha atual não confere/), { timeout: 10_000 });
    expect(s.usuarios[0].senha).toBe('login-certo');
  });

  it('trocada: os outros aparelhos entram com a nova, sem "Limite de aparelhos"', async () => {
    const u = userEvent.setup();
    casaA(s); guardarLogin(s.abrirSessao('u1')); // entrou agora: não pede código
    outroAparelho('Celular B'); outroAparelho('Celular C');
    s.aparelhos.push({ id: 'ap-espera', rid: 'casa-a', sessao: 'outra', nome: 'Celular D', visto: s.agora(), situacao: 'aguardando', pedido: new Date().toISOString() });
    await abrirAdministracao(u, '/administracao/conta');
    await pedirATroca(u);
    await waitFor(() => expect(tela()).toMatch(/outros aparelhos vão pedir a senha nova/), { timeout: 10_000 });
    expect(s.aparelhos.filter(a => a.situacao === 'ativo')).toHaveLength(1);
    // quem já avisou o Pix do aparelho a mais continua na fila da Aurum
    expect(s.aparelhos.find(a => a.id === 'ap-espera').situacao).toBe('aguardando');

    // o Celular B: a sessão caiu, entra com a senha nova
    await fecharApp();
    localStorage.clear(); sessionStorage.clear(); localStorage.setItem('aurum_versao_vista', APP_VERSAO);
    await abrirApp();
    await entrarNaTela(u, 'senha-nova-1');
    await vaiPara('Imprimir etiqueta');
  });

  it('sem internet, o aviso sai em português', async () => {
    const u = userEvent.setup();
    casaA(s); guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirAdministracao(u, '/administracao/conta');
    await u.click(await screen.findByRole('button', { name: 'Trocar senha' }, { timeout: 15_000 }));
    s.rede = false;
    await u.type(screen.getByLabelText('Senha atual'), 'login-certo');
    await u.type(screen.getByLabelText('Nova senha'), 'senha-nova-1');
    await u.type(screen.getByLabelText('Repita a nova senha'), 'senha-nova-1');
    await u.click(screen.getByRole('button', { name: 'Salvar senha' }));
    await waitFor(() => expect(tela()).toMatch(/A senha não foi trocada: Este aparelho está sem internet/), { timeout: 40_000 });
  });

  it('o e-mail da conta mudou com o app aberto: "Esqueci a senha" da Administração aceita a senha certa', async () => {
    const u = userEvent.setup();
    casaA(s); guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirApp('/administracao'); await vaiPara('Senha da Administração');
    s.usuarios[0].email = 'nova@teste.invalid';
    await u.click(screen.getByRole('button', { name: 'Esqueci a senha' }));
    await u.type(screen.getByLabelText('Senha do login'), 'login-certo');
    await u.click(screen.getByRole('button', { name: 'Confirmar' }));
    await vaiPara('Crie a senha da Administração');
  });
});

describe('quem está esperando volta sozinho', () => {
  it('a conta venceu, pagou, e a Aurum liberou em 4 minutos', async () => {
    casaA(s, { restaurante: { assinatura_ate: new Date(Date.now() - DIA).toISOString() } });
    guardarLogin(s.abrirSessao('u1', { dias: 20 }));
    await abrirApp(); await vaiPara('Sua assinatura venceu');
    s.restaurantes[0].assinatura_ate = new Date(Date.now() + 30 * DIA).toISOString();
    await voltarDepoisDe(4 * 60_000);
    await vaiPara('Imprimir etiqueta');
  });

  it('o 4º aparelho de quem esqueceu a senha da Administração: cria outra e tira um antigo', async () => {
    const u = userEvent.setup();
    casaA(s); outroAparelho('Celular B'); outroAparelho('Celular C'); outroAparelho('Celular D');
    guardarLogin(s.abrirSessao('u1'));
    await abrirApp(); await vaiPara('Limite de aparelhos');
    await u.click(screen.getByRole('button', { name: 'Ver aparelhos conectados' }));
    await u.click(await screen.findByRole('button', { name: 'Tirar Celular B da conta' }));
    await u.click(screen.getByRole('button', { name: 'Esqueci a senha' }));
    await u.type(screen.getByLabelText('Senha do login'), 'login-certo');
    await u.click(screen.getByRole('button', { name: 'Confirmar' }));
    await vaiPara('Crie a senha da Administração');
    await digitar(u, '9876', 'Continuar');
    await digitar(u, '9876', 'Salvar');
    await vaiPara('Imprimir etiqueta');
    expect(s.aparelhos.find(a => a.nome === 'Celular B').situacao).toBe('removido');
    expect(s.senhaAdm['casa-a']).toBe('9876');
  });
});
