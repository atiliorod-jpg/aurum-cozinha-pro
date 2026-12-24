// =====================================================================
//  O LOGIN DE MENTIRA, na memória, para testar a entrada do app sem rede
//  (22/12/2026, auditoria de 21/12: lote de acesso)
//
//  Imita o Supabase no que importa aqui: cada entrada com senha é uma SESSÃO
//  nova; o banco reconhece o aparelho e a Administração aberta PELA SESSÃO;
//  a senha da Administração só é aceita com ela aberta ou com um login de
//  menos de 10 minutos; sem internet, a resposta volta com erro, sem estourar.
//  As regras das funções são as das migrações (M62 e M64).
// =====================================================================

const DIA = 24 * 60 * 60 * 1000;
const SEM_REDE = { message: 'TypeError: Failed to fetch' };
const copia = (v) => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));

export const EMAIL = 'dona@teste.invalid';
export const SENHA_DO_LOGIN = 'login-certo';

export function criarContas({ perfil = {}, restaurante = {}, semPerfil = false, metadata = {}, senhaAdm = null } = {}) {
  let numero = 0;
  const bd = {
    usuarios: [{ id: 'u1', email: EMAIL, senha: SENHA_DO_LOGIN, user_metadata: metadata }],
    perfis: semPerfil ? [] : [{ id: 'u1', nome: 'Casa A', cargo: 'diretoria', ativo: true, restaurante_id: 'casa-a', ...perfil }],
    restaurantes: semPerfil ? [] : [{
      id: 'casa-a', nome: 'Casa A', cnpj: '', produto: 'etiquetas', regime: 'pagante', bloqueado: false,
      created_at: new Date(Date.now() - 90 * DIA).toISOString(), assinatura_ate: new Date(Date.now() + 20 * DIA).toISOString(),
      ...restaurante,
    }],
    senhaAdm, aceites: [], senhaInicial: false,
    admAberta: new Set(), // as sessões com a Administração aberta
    aparelhos: [],        // { sessao, situacao }
    sessoes: new Map(),   // id → { uid, entrouEm }
  };
  const s = { bd, modo: 'ok', recusar: null, pedidos: [], agora: () => Date.now() };

  const abrirSessao = (usuario) => {
    const id = `sessao-${++numero}`;
    bd.sessoes.set(id, { uid: usuario.id, entrouEm: s.agora() });
    return { id, access_token: `token-${id}`, refresh_token: `renova-${id}`, user: { id: usuario.id, email: usuario.email, user_metadata: copia(usuario.user_metadata) } };
  };
  /** Uma sessão já aberta no servidor (o aparelho que está logado há semanas). */
  s.sessaoAntiga = (dias = 20) => {
    const nova = abrirSessao(bd.usuarios[0]);
    bd.sessoes.get(nova.id).entrouEm = s.agora() - dias * DIA;
    return nova;
  };

  const funcoes = {
    hora_do_servidor: () => new Date(s.agora()).toISOString(),
    tem_senha_administracao: () => !!bd.senhaAdm,
    abrir_administracao: ({ p_senha }, sessao) => {
      if (!bd.senhaAdm) return { ok: false, motivo: 'sem_senha' };
      if (p_senha !== bd.senhaAdm) return { ok: false, motivo: 'senha', restantes: 4 };
      bd.admAberta.add(sessao);
      return { ok: true };
    },
    renovar_administracao: (_a, sessao) => ({ ok: bd.admAberta.has(sessao) }),
    fechar_administracao: (_a, sessao) => { bd.admAberta.delete(sessao); return null; },
    definir_senha_administracao: ({ p_nova }, sessao, perfilDeQuem) => {
      const recente = s.agora() - bd.sessoes.get(sessao).entrouEm <= 10 * 60 * 1000;
      if (!bd.admAberta.has(sessao) && !(perfilDeQuem?.cargo === 'diretoria' && recente)) {
        throw new Error('Para criar ou trocar a senha da Administração, abra a Administração ou confirme a senha do login da conta dona.');
      }
      bd.senhaAdm = p_nova;
      return { ok: true };
    },
    registrar_aparelho: (_a, sessao) => {
      let eu = bd.aparelhos.find(a => a.sessao === sessao);
      const outros = bd.aparelhos.filter(a => a.sessao !== sessao && a.situacao === 'ativo').length;
      if (!eu) { eu = { sessao, situacao: outros < 3 ? 'ativo' : 'aguardando' }; bd.aparelhos.push(eu); }
      return { situacao: eu.situacao, usados: outros + 1, limite: 3, extras: 0 };
    },
    sair_do_aparelho: (_a, sessao) => { bd.aparelhos = bd.aparelhos.filter(a => a.sessao !== sessao); return null; },
    criar_restaurante: ({ p_nome_restaurante, p_nome_admin, p_cnpj, p_produto }, _sessao, perfilDeQuem, uid) => {
      if (perfilDeQuem) throw new Error('Esta conta já tem um restaurante.');
      if (p_cnpj && bd.restaurantes.some(r => r.cnpj === p_cnpj)) throw new Error('Já existe uma conta com este CNPJ.');
      const id = `casa-${bd.restaurantes.length + 1}`;
      bd.restaurantes.push({ id, nome: p_nome_restaurante, cnpj: p_cnpj, produto: p_produto, regime: 'pagante', bloqueado: false, created_at: new Date(s.agora()).toISOString() });
      bd.perfis.push({ id: uid, nome: p_nome_admin, cargo: 'diretoria', ativo: true, restaurante_id: id });
      return id;
    },
    salvar_documento: () => ({ ok: true, versao: 1 }),
    // o aceite dos Termos (M69): a caixa do cadastro só vale se confere com os
    // dados do login; depois dela, só com a Administração aberta ou a senha inicial
    meu_aceite: (_a, _s, perfilDeQuem) => (perfilDeQuem ? { versao: null, aceito_em: null, senha_inicial: bd.senhaInicial, montagem: bd.senhaInicial, ...bd.aceites.at(-1) } : null),
    aceitar_termos: ({ p_versao }, sessao, perfilDeQuem, uid) => {
      if (perfilDeQuem?.cargo !== 'diretoria') throw new Error('Só a conta dona aceita os Termos.');
      const marcada = bd.usuarios.find(u => u.id === uid).user_metadata?.aurum_cadastro?.termosVersao;
      const doCadastro = marcada === p_versao && !bd.aceites.length;
      if (!doCadastro && !bd.senhaInicial && !bd.admAberta.has(sessao)) throw new Error('Abra a Administração para aceitar os Termos.');
      bd.aceites.push({ versao: p_versao, aceito_em: new Date(s.agora()).toISOString() });
      return funcoes.meu_aceite(null, sessao, perfilDeQuem);
    },
  };

  s.criarCliente = ({ sessao = null, principal = false } = {}) => {
    let atual = sessao;
    const escutas = new Set();
    const avisar = async (evento) => { for (const cb of [...escutas]) await cb(evento, atual); };
    const rpc = async (nome, args = {}) => {
      s.pedidos.push({ nome, args: copia(args), principal });
      if (s.modo === 'semRede') return { data: null, error: SEM_REDE, status: 0 };
      const recusado = s.recusar?.({ nome, args });
      if (recusado) return { data: null, error: recusado, status: recusado.status ?? 400 };
      const viva = atual && bd.sessoes.get(atual.id);
      if (!viva) return { data: null, error: { message: 'JWT expired', code: 'PGRST301' }, status: 401 };
      const f = funcoes[nome];
      if (!f) return { data: null, error: null, status: 200 };
      try { return { data: copia(f(args, atual.id, bd.perfis.find(p => p.id === viva.uid), viva.uid)), error: null, status: 200 }; }
      catch (e) { return { data: null, error: { message: e.message, code: 'P0001' }, status: 400 }; }
    };
    const from = (tabela) => {
      const filtros = [];
      const responder = async (um) => {
        s.pedidos.push({ nome: `${tabela}.select`, principal });
        if (s.modo === 'semRede') return { data: null, error: SEM_REDE, status: 0 };
        const linhas = (bd[tabela] || []).filter(l => filtros.every(([c, v]) => l[c] === v));
        return { data: copia(um ? (linhas[0] ?? null) : linhas), error: null, status: 200 };
      };
      const consulta = {
        select: () => consulta,
        eq: (c, v) => { filtros.push([c, v]); return consulta; },
        order: () => consulta,
        maybeSingle: () => responder(true),
        then: (ok, erro) => responder(false).then(ok, erro),
      };
      return consulta;
    };
    const auth = {
      storageKey: 'sb-robo-auth-token',
      getSession: async () => ({ data: { session: atual }, error: null }),
      getUser: async () => (s.modo === 'semRede'
        ? { data: { user: null }, error: { name: 'AuthRetryableFetchError', message: '{}' } }
        : { data: { user: atual?.user ?? null }, error: null }),
      onAuthStateChange: (cb) => {
        escutas.add(cb);
        queueMicrotask(() => cb('INITIAL_SESSION', atual));
        return { data: { subscription: { unsubscribe: () => escutas.delete(cb) } } };
      },
      signInWithPassword: async ({ email, password }) => {
        s.pedidos.push({ nome: 'entrar', principal });
        if (s.modo === 'semRede') return { data: {}, error: { name: 'AuthRetryableFetchError', message: '{}' } };
        const u = bd.usuarios.find(x => x.email === email && x.senha === password);
        if (!u) return { data: {}, error: { message: 'Invalid login credentials' } };
        atual = abrirSessao(u);
        await avisar('SIGNED_IN');
        return { data: { session: atual, user: atual.user }, error: null };
      },
      signOut: async () => {
        if (s.modo === 'semRede') return { error: { name: 'AuthRetryableFetchError', message: '{}' } };
        if (atual) bd.sessoes.delete(atual.id);
        atual = null;
        await avisar('SIGNED_OUT');
        return { error: null };
      },
      updateUser: async ({ password }) => {
        if (!atual) return { data: {}, error: { message: 'Auth session missing!' } };
        bd.usuarios.find(u => u.id === atual.user.id).senha = password;
        return { data: { user: atual.user }, error: null };
      },
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1' }, error: null }) },
    };
    return {
      auth, rpc, from,
      // só para o teste
      sessaoAtual: () => atual,
      /** O link de "esqueci minha senha" entrou (o Supabase avisa todo mundo). */
      linkDeRecuperacao: async () => { atual = abrirSessao(bd.usuarios[0]); await avisar('PASSWORD_RECOVERY'); },
    };
  };
  return s;
}
