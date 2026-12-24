// =====================================================================
//  UM SERVIDOR FALSO DENTRO DO NAVEGADOR (22/12/2026)
//
//  O robô anda quase sempre na demonstração, que não fala com o banco. Várias
//  coisas só existem com conta de verdade (conta vencida, primeiro uso, senha
//  da Administração no servidor) e ficavam sem teste — foi assim que uma conta
//  vencida passou meses sem conseguir pagar. Aqui o app compilado abre com uma
//  sessão inventada e TODA chamada ao Supabase é respondida pelo teste: nada
//  sai para a internet, nenhuma conta real é usada.
//
//  O nome da chave da sessão depende do endereço do banco (VITE_SUPABASE_URL);
//  sem ele, quem usa isto deve pular (ver SEM_ENDERECO).
//  (O nome do arquivo não termina em .pw.js de propósito: não é um teste.)
// =====================================================================

import { APP_VERSAO } from '../src/data/novidades.js';
import { SUPER_ADMIN_ID } from '../src/lib/superAdmin.js';

const URL_BANCO = process.env.VITE_SUPABASE_URL || '';
export const SEM_ENDERECO = !URL_BANCO;
export const CHAVE_SESSAO = URL_BANCO ? `sb-${new URL(URL_BANCO).hostname.split('.')[0]}-auth-token` : '';
export const RID = '00000000-0000-4000-8000-00000000cafe';
export const SENHA_ADM = '4321';
export const SENHA_LOGIN = 'login-do-robo';
export const TOKEN_DO_APARELHO = 'token-do-aparelho';
export const TOKEN_DA_PROVA = 'token-da-prova';

const DIA = 24 * 60 * 60 * 1000;
export const dias = (n) => new Date(Date.now() + n * DIA).toISOString();
const usuarioDe = (id) => ({ id, aud: 'authenticated', role: 'authenticated', email: 'robo@teste.invalid', user_metadata: {}, app_metadata: {} });

// O login da Aurum, com o código das duas etapas digitado há um minuto (ele vale
// 12 horas). O app lê isso de dentro do token; a assinatura dele quem confere é o banco, que aqui não existe.
const parte = (dados) => Buffer.from(JSON.stringify(dados)).toString('base64url');
const AGORA = Math.floor(Date.now() / 1000);
const TOKEN_DA_AURUM = [
  { alg: 'HS256', typ: 'JWT' }, { sub: SUPER_ADMIN_ID, aal: 'aal2', iat: AGORA, amr: [{ method: 'totp', timestamp: AGORA - 60 }] }, { robo: true },
].map(parte).join('.');

const sessaoDe = (usuario) => (token) => ({
  access_token: token, refresh_token: `renova-${token}`, token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: usuario,
});

/**
 * Abre o app com uma conta inventada. `restaurante` e `perfil` completam as
 * linhas do banco; `tabelas` dá linhas para outras tabelas; `rpc[nome]` responde
 * uma função ((args, token) => dados, que pode demorar). `aurum` entra com a conta do painel, que
 * não tem perfil nem casa. Devolve { erros, pedidos }.
 */
export async function abrirComConta(page, { perfil = {}, restaurante = {}, tabelas = {}, rpc = {}, temSenhaAdm = true, endereco = '/', aurum = false } = {}) {
  const usuario = usuarioDe(aurum ? SUPER_ADMIN_ID : 'u-robo');
  const sessao = sessaoDe(usuario);
  const erros = [];
  const pedidos = []; // { nome, args, token } das funções e das entradas com senha
  page.on('pageerror', (e) => erros.push(`erro de JavaScript: ${e.message}`));
  const linhas = {
    perfis: aurum ? [] : [{ id: 'u-robo', nome: 'Casa do Robô', cargo: 'diretoria', ativo: true, restaurante_id: RID, ...perfil }],
    restaurantes: [{
      id: RID, nome: 'Casa do Robô', cnpj: '', produto: 'etiquetas', regime: 'pagante', bloqueado: false, max_usuarios: 3,
      created_at: dias(-90), assinatura_ate: dias(20), ...restaurante,
    }],
    ...tabelas,
  };
  let temSenha = temSenhaAdm;
  const funcoes = {
    hora_do_servidor: () => new Date().toISOString(),
    tem_senha_administracao: () => temSenha,
    abrir_administracao: ({ p_senha }) => (p_senha === SENHA_ADM ? { ok: true } : { ok: false, motivo: 'senha', restantes: 4 }),
    renovar_administracao: () => ({ ok: true }),
    definir_senha_administracao: () => { temSenha = true; return { ok: true }; },
    registrar_aparelho: () => ({ situacao: 'ativo', usados: 1, limite: 3, extras: 0 }),
    salvar_documento: ({ p_versao }) => ({ ok: true, versao: (p_versao || 0) + 1 }),
    ...rpc,
  };
  const cors = {
    'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
    'access-control-allow-methods': '*', 'access-control-expose-headers': '*',
  };
  await page.route(/supabase\.co/, async (rota) => {
    const pedido = rota.request();
    const { pathname, searchParams } = new URL(pedido.url());
    const responder = (corpo, status = 200) => rota.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(corpo ?? null) });
    if (pedido.method() === 'OPTIONS') return rota.fulfill({ status: 204, headers: cors });
    const token = (await pedido.headerValue('authorization') || '').replace(/^Bearer /, '');
    if (pathname === '/auth/v1/user') return responder(usuario);
    if (pathname === '/auth/v1/logout') return rota.fulfill({ status: 204, headers: cors });
    if (pathname === '/auth/v1/token') {
      if (searchParams.get('grant_type') !== 'password') return responder(sessao(TOKEN_DO_APARELHO));
      const certo = pedido.postDataJSON()?.password === SENHA_LOGIN;
      pedidos.push({ nome: 'entrar', certo });
      return certo ? responder(sessao(TOKEN_DA_PROVA)) : responder({ code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
    }
    const funcao = pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1];
    if (funcao) {
      const args = pedido.postDataJSON() || {};
      pedidos.push({ nome: funcao, args, token });
      return responder(await funcoes[funcao]?.(args, token));
    }
    const tabela = pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1];
    if (tabela) {
      const achadas = pedido.method() === 'GET' ? (linhas[tabela] || []) : [];
      const uma = /pgrst\.object/.test(await pedido.headerValue('accept') || '');
      return responder(uma ? (achadas[0] ?? null) : achadas);
    }
    return responder(null);
  });
  await page.routeWebSocket(/supabase\.co/, (ws) => ws.close());
  await page.addInitScript(({ chave, valor, versao }) => {
    window.open = () => null; window.print = () => {};
    if (sessionStorage.getItem('robo-montado')) return; // recarregar vê o que o app deixou
    sessionStorage.setItem('robo-montado', '1');
    localStorage.setItem(chave, JSON.stringify(valor));
    // sem isto, a janela das novidades abre por cima de tudo
    localStorage.setItem('aurum_versao_vista', versao);
  }, { chave: CHAVE_SESSAO, valor: sessao(aurum ? TOKEN_DA_AURUM : TOKEN_DO_APARELHO), versao: APP_VERSAO });
  await page.goto(endereco);
  return { erros, pedidos };
}
