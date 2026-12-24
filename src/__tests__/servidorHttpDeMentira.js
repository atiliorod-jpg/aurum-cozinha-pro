// O servidor de mentira do teste do APP INTEIRO (App.jsx com a biblioteca de
// verdade do Supabase, falando HTTP). Regras que ele imita:
//  • login (GoTrue): cada entrada é uma sessão; renovar troca o refresh token;
//    trocar a senha pede a atual e encerra as OUTRAS sessões da conta;
//  • banco (PostgREST): só olha a assinatura e a validade do token (a sessão
//    encerrada continua valendo até o token vencer, como no de verdade);
//  • aparelhos e Administração: as regras das migrações 62 e 64.
export const ANON = 'chave-publica';
export const DIA = 86400_000;
export const SUPER = '00000000-aaaa-4000-8000-000000000000';
const { Buffer } = globalThis;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const ler = (t) => { try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()); } catch { return null; } };

export function criarServidorHttp() {
  let n = 0;
  const s = {
    // o relógio do servidor em relação ao do aparelho (ms)
    desvio: 0, agora: () => Date.now() + s.desvio,
    usuarios: [], perfis: [], restaurantes: [], sessoes: new Map(), aparelhos: [], senhaAdm: {}, admAberta: new Map(),
    documentos: [], avisos: [], pedidos: [], autorizadas: {}, visitas: new Set(),
    // botões
    rede: true, lento: 5, interceptar: null, avisosDePagamento: [],
  };
  s.token = (sid) => {
    const x = s.sessoes.get(sid);
    const seg = Math.floor(s.agora() / 1000);
    n += 1;
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: x.uid, session_id: sid, iat: seg, exp: seg + 3600, aal: x.aal, amr: [...(x.codigoEm ? [{ method: 'totp', timestamp: Math.floor(x.codigoEm / 1000) }] : []), { method: 'password', timestamp: Math.floor(x.entrouEm / 1000) }], role: 'authenticated', n })}.assinatura`;
  };
  const publico = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, user_metadata: u.user_metadata || {}, app_metadata: {}, factors: u.factors || [] });
  s.corpoDaSessao = (sid) => {
    const x = s.sessoes.get(sid);
    x.refresh = `r-${sid}-${++n}`;
    return { access_token: s.token(sid), refresh_token: x.refresh, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(s.agora() / 1000) + 3600, user: publico(s.usuarios.find(u => u.id === x.uid)) };
  };
  s.abrirSessao = (uid, { aal = 'aal1', dias = 0, codigoHa = 0 } = {}) => {
    const sid = `sessao-${++n}`;
    s.sessoes.set(sid, { uid, aal, entrouEm: s.agora() - dias * DIA, codigoEm: aal === 'aal2' ? s.agora() - codigoHa : 0, refresh: '' });
    return sid;
  };
  s.trocarSenha = (uid, nova, fica) => {
    s.usuarios.find(u => u.id === uid).senha = nova;
    for (const [sid, x] of [...s.sessoes]) if (x.uid === uid && sid !== fica) s.sessoes.delete(sid);
  };
  const R = (status, corpo, extra = {}) => new Response(corpo === null || corpo === undefined ? (status === 204 ? null : 'null') : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', 'x-supabase-api-version': '2024-01-01', ...extra } });
  s.R = R;

  const rpc = {
    hora_do_servidor: () => new Date(s.agora()).toISOString(),
    tem_senha_administracao: (_a, c) => !!s.senhaAdm[c.rid],
    abrir_administracao: ({ p_senha }, c) => {
      if (!s.senhaAdm[c.rid]) return { ok: false, motivo: 'sem_senha' };
      if (s.senhaAdm[c.rid] !== p_senha) return { ok: false, motivo: 'senha', restantes: 4 };
      s.admAberta.set(c.sid, s.agora() + 5 * 60_000); return { ok: true };
    },
    renovar_administracao: (_a, c) => { const ok = (s.admAberta.get(c.sid) || 0) > s.agora(); if (ok) s.admAberta.set(c.sid, s.agora() + 5 * 60_000); return { ok }; },
    fechar_administracao: (_a, c) => { s.admAberta.delete(c.sid); return null; },
    definir_senha_administracao: ({ p_nova }, c) => {
      const aberta = (s.admAberta.get(c.sid) || 0) > s.agora();
      const login = s.agora() - (s.sessoes.get(c.sid)?.entrouEm ?? 0) <= 600_000;
      if (!aberta && !(c.perfil?.cargo === 'diretoria' && login)) throw new Error('Para criar ou trocar a senha da Administração, abra a Administração ou confirme a senha do login da conta dona.');
      s.senhaAdm[c.rid] = p_nova; return { ok: true };
    },
    registrar_aparelho: ({ p_nome }, c) => {
      if (c.uid === SUPER || !c.rid) return { situacao: 'isento' };
      const rest = s.restaurantes.find(r => r.id === c.rid);
      const limite = (rest.produto || 'completo') === 'etiquetas' ? 3 + (rest.aparelhos_extras || 0) : null;
      s.aparelhos = s.aparelhos.filter(a => !(a.rid === c.rid && a.sessao !== c.sid && a.visto < s.agora() - 30 * DIA));
      let eu = s.aparelhos.find(a => a.sessao === c.sid);
      if (eu?.situacao === 'removido') return { situacao: 'removido' };
      const usados = s.aparelhos.filter(a => a.rid === c.rid && a.situacao === 'ativo' && a !== eu).length;
      if (eu?.situacao === 'ativo') { eu.visto = s.agora(); return { situacao: 'ativo', usados: usados + 1, limite, extras: rest.aparelhos_extras || 0 }; }
      if (!eu) { eu = { id: `ap-${c.sid}`, rid: c.rid, sessao: c.sid, nome: p_nome, visto: s.agora() }; s.aparelhos.push(eu); }
      eu.visto = s.agora();
      eu.situacao = limite === null || usados < limite ? 'ativo' : 'aguardando';
      return { situacao: eu.situacao, usados: eu.situacao === 'ativo' ? usados + 1 : usados, limite, extras: rest.aparelhos_extras || 0, pedido_em: eu.pedido || null };
    },
    sair_do_aparelho: (_a, c) => { s.aparelhos = s.aparelhos.filter(a => a.sessao !== c.sid); return true; },
    meus_aparelhos: (_a, c) => ({ limite: 3, extras: 0, lista: s.aparelhos.filter(a => a.rid === c.rid && a.situacao !== 'removido').map(a => ({ id: a.id, nome: a.nome, situacao: a.situacao, visto_em: new Date(a.visto).toISOString(), este: a.sessao === c.sid })) }),
    remover_aparelho: ({ p_id }, c) => {
      if (!((s.admAberta.get(c.sid) || 0) > s.agora())) throw new Error('Abra a Administração para tirar um aparelho.');
      s.aparelhos.find(a => a.id === p_id).situacao = 'removido'; return true;
    },
    avisar_pagamento: (a, c) => { if (!c.rid) throw new Error('Sem restaurante.'); s.avisosDePagamento.push({ ...a, rid: c.rid }); return true; },
    recuperacao_permitida: () => true,
    salvar_documento: ({ p_restaurante, p_chave, p_dados, p_versao }, c) => {
      s.documentos.push({ por: c.sid, casa: p_restaurante, chave: p_chave, dados: p_dados });
      return { ok: true, versao: (p_versao || 0) + 1 };
    },
    // a M69: o banco confere a autorização, grava a entrada e só então abre
    entrar_como_suporte: ({ p_restaurante }, c) => {
      const permissao = s.autorizadas[p_restaurante];
      if (c.rid || !permissao) throw new Error('Esta casa não autorizou o suporte, ou a autorização acabou.');
      s.avisos.push({ suporte: p_restaurante, por: c.uid });
      s.visitas.add(p_restaurante);
      return { ok: true, pode_mexer: permissao === 'mexer' };
    },
    sair_do_suporte: ({ p_restaurante }) => { s.visitas.delete(p_restaurante); return null; },
    casas_em_suporte: () => [...s.visitas].filter(id => s.autorizadas[id]),
    meu_encargo_pendente: () => [], minhas_impressoras_todas: () => [], minhas_cobrancas_avulsas: () => [], marcar_presenca: () => null,
  };
  s.rpc = rpc;

  s.fetch = async (alvo, op = {}) => {
    const u = String(alvo?.url || alvo);
    await new Promise(r => setTimeout(r, s.lento));
    if (!s.rede) throw new TypeError('Failed to fetch');
    const { pathname, searchParams } = new URL(u);
    const cab = new Headers(op.headers || {});
    const token = (cab.get('Authorization') || '').replace('Bearer ', '');
    const claims = token && token !== ANON ? ler(token) : null;
    const corpo = op.body ? JSON.parse(op.body) : {};
    const p = { metodo: op.method || 'GET', caminho: pathname, tipo: searchParams.get('grant_type'), sid: claims?.session_id || null, corpo, em: Date.now() };
    s.pedidos.push(p);
    const troca = s.interceptar?.(p);
    if (troca) return troca;

    if (pathname === '/auth/v1/token') {
      if (p.tipo === 'password') {
        const usuario = s.usuarios.find(x => x.email === corpo.email && x.senha === corpo.password);
        if (!usuario) return R(400, { code: 'invalid_credentials', message: 'Invalid login credentials' });
        return R(200, s.corpoDaSessao(s.abrirSessao(usuario.id)));
      }
      const achada = [...s.sessoes].find(([, x]) => x.refresh === corpo.refresh_token);
      if (!achada) return R(400, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' });
      return R(200, s.corpoDaSessao(achada[0]));
    }
    if (pathname.startsWith('/auth/v1/')) {
      if (pathname === '/auth/v1/recover') return R(200, {});
      const viva = claims && claims.exp * 1000 > s.agora() && s.sessoes.get(claims.session_id);
      if (!claims || claims.exp * 1000 <= s.agora()) return R(403, { code: 'bad_jwt', message: 'invalid JWT: unable to parse or verify signature, token has invalid claims: token is expired' });
      if (!viva) return R(403, { code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' });
      const usuario = s.usuarios.find(x => x.id === claims.sub);
      if (pathname === '/auth/v1/user' && p.metodo === 'PUT') {
        if (corpo.password) {
          if (corpo.current_password !== usuario.senha) return R(400, { code: corpo.current_password ? 'current_password_invalid' : 'current_password_required', message: 'Current password required when setting new password.' });
          if (s.agora() - viva.entrouEm > DIA && (!corpo.nonce || corpo.nonce !== s.codigo)) return R(corpo.nonce ? 422 : 400, corpo.nonce ? { code: 'reauthentication_not_valid', message: 'Verify the nonce provided is valid' } : { code: 'reauthentication_needed', message: 'Password update requires reauthentication' });
          s.trocarSenha(usuario.id, corpo.password, claims.session_id);
        }
        return R(200, publico(usuario));
      }
      if (pathname === '/auth/v1/user') return R(200, publico(usuario));
      if (pathname === '/auth/v1/logout') { s.sessoes.delete(claims.session_id); return R(204, null); }
      // o código do aplicativo: '000000' é errado, qualquer outro serve
      if (pathname.endsWith('/challenge')) return R(200, { id: 'desafio', type: 'totp', expires_at: Math.floor(s.agora() / 1000) + 300 });
      if (pathname.endsWith('/verify') && pathname.includes('/factors/')) {
        if (corpo.code === '000000') return R(422, { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' });
        viva.aal = 'aal2'; viva.codigoEm = s.agora();
        return R(200, s.corpoDaSessao(claims.session_id));
      }
      if (pathname === '/auth/v1/reauthenticate') { s.codigo = '123456'; return R(200, {}); }
      return R(200, {});
    }
    if (pathname.startsWith('/rest/v1/')) {
      if (claims && claims.exp * 1000 <= s.agora()) return R(401, { code: 'PGRST303', message: 'JWT expired', details: null, hint: null });
      const uid = claims?.sub || null;
      const perfil = s.perfis.find(x => x.id === uid) || null;
      const rid = perfil && perfil.ativo !== false ? perfil.restaurante_id : null;
      const c = { uid, sid: claims?.session_id, perfil, rid };
      const f = pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1];
      if (f) {
        if (!uid) return R(401, { code: '42501', message: `permission denied for function ${f}`, details: null, hint: null });
        if (!rpc[f]) return R(200, null);
        try { return R(200, rpc[f](corpo, c) ?? null); } catch (e) { return R(400, { code: 'P0001', message: e.message, details: null, hint: null }); }
      }
      const tabela = pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1];
      let linhas = [];
      if (tabela === 'perfis') linhas = s.perfis.filter(x => x.id === uid || (rid && x.restaurante_id === rid));
      if (tabela === 'restaurantes') linhas = s.restaurantes.filter(x => x.id === rid || uid === SUPER);
      for (const [k, v] of searchParams) if (v.startsWith('eq.') && tabela !== 'documentos') linhas = linhas.filter(l => String(l[k]) === v.slice(3));
      // só as colunas pedidas, como o PostgREST faz
      const colunas = (searchParams.get('select') || '*').split(',').map(c => c.trim());
      if (!colunas.includes('*')) linhas = linhas.map(l => Object.fromEntries(colunas.map(c => [c, l[c] ?? null])));
      const uma = /pgrst\.object/.test(cab.get('accept') || '');
      const extra = /count=/.test(cab.get('prefer') || '') ? { 'content-range': `*/${linhas.length}` } : {};
      if (p.metodo === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': '*/0' } });
      if (uma) return linhas.length ? R(200, linhas[0]) : R(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: 'The result contains 0 rows', hint: null });
      return R(200, linhas, extra);
    }
    return R(200, null);
  };
  /** Conta quantos pedidos de um caminho. */
  s.quantos = (trecho, tipo) => s.pedidos.filter(p => p.caminho.includes(trecho) && (!tipo || p.tipo === tipo)).length;
  return s;
}

/** A casa de sempre: uma conta dona do Etiquetas, assinatura em dia. */
export function casaA(s, { restaurante = {}, perfil = {}, senhaAdm = '4321' } = {}) {
  s.usuarios.push({ id: 'u1', email: 'dona@teste.invalid', senha: 'login-certo' });
  s.perfis.push({ id: 'u1', nome: 'Casa A', cargo: 'diretoria', ativo: true, restaurante_id: 'casa-a', ...perfil });
  s.restaurantes.push({ id: 'casa-a', nome: 'Casa A', cnpj: '', produto: 'etiquetas', regime: 'pagante', bloqueado: false, max_usuarios: 3,
    created_at: new Date(Date.now() - 90 * DIA).toISOString(), assinatura_ate: new Date(Date.now() + 20 * DIA).toISOString(), aparelhos_extras: 0, ...restaurante });
  if (senhaAdm) s.senhaAdm['casa-a'] = senhaAdm;
}
