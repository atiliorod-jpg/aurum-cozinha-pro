// =====================================================================
//  UM SUPABASE DE MENTIRA, na memória, para testar o app inteiro sem rede
//  (22/12/2026, auditoria de 21/12)
//
//  Responde como o de verdade no que importa para a fila: a falta de internet
//  volta como `{ error, status: 0 }` SEM estourar; a hora da mudança
//  (`atualizado_em`) é a do banco; repetir o mesmo código não duplica; o
//  documento tem versão e devolve conflito; a resposta pode se perder DEPOIS
//  de o banco gravar.
//
//  Os botões do teste:
//   modo            'ok' | 'semRede' | 'fora' (502)
//   recusar(p)      devolve { message, code?, status? } para recusar o pedido p
//   perder(p)       true = o banco grava, mas a resposta não chega
//   segurar(p)      devolve uma promessa: o pedido fica no ar até ela terminar
//   usuario         quem está logado no Supabase (null = login vencido)
//   admAberta       a Administração está aberta (custos, estoques, permissões)
//   liberada        false = a conta está sem liberação para gravar
//   recusarLinha(l) devolve o motivo ('data' | 'dados') para recusar UMA linha do lote
//   p = { nome, args, tabela, acao }   (nome = a função, ou "tabela.acao")
// =====================================================================

const FALTA_DE_REDE = { data: null, error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' }, status: 0, count: null };
const FORA_DO_AR = { data: null, error: { message: '<html><body>502 Bad Gateway</body></html>' }, status: 502, count: null };
const copia = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const recusa = (message) => Object.assign(new Error(message), { code: 'P0001', status: 400 });

export function criarServidor({ rid = 'casa-a' } = {}) {
  const bd = { documentos: [], registros: [], etiquetas: [], impressoes: [], descartes: [], baixas: [] };
  const s = {
    bd, rid, modo: 'ok', usuario: 'u1', admAberta: false, liberada: true,
    recusar: null, recusarLinha: null, perder: null, segurar: null, pedidos: [], canais: [],
  };

  // o relógio do banco: nunca dá a mesma hora duas vezes
  let ultimaHora = 0;
  s.agora = () => { ultimaHora = Math.max(ultimaHora + 1, Date.now()); return new Date(ultimaHora).toISOString(); };

  // ── tempo real ─────────────────────────────────────────────
  const avisar = (tabela, linha, tipo) => {
    for (const c of s.canais) {
      if (!c.ouvindo) continue;
      for (const { cfg, cb } of c.escutas) {
        if (cfg.table !== tabela || (cfg.event !== '*' && cfg.event !== tipo)) continue;
        cb({ eventType: tipo, new: copia(linha), old: {} });
      }
    }
  };
  s.tempoReal = true;
  const mudou = (tabela, linha, tipo) => { if (s.tempoReal) queueMicrotask(() => avisar(tabela, linha, tipo)); };
  /** A conexão do tempo real caiu e voltou sozinha: entra de novo, sem repor nada. */
  s.reconectar = () => s.canais.filter(c => c.ouvindo).forEach(c => c.aoSituacao?.('SUBSCRIBED'));

  // ── as tabelas ─────────────────────────────────────────────
  const gravarRegistro = (linha) => {
    const antes = bd.registros.findIndex(r => r.id === linha.id);
    const nova = { deleted: false, ...(antes >= 0 ? bd.registros[antes] : {}), ...copia(linha), atualizado_em: s.agora() };
    if (antes >= 0) bd.registros[antes] = nova; else bd.registros.push(nova);
    mudou('registros', nova, antes >= 0 ? 'UPDATE' : 'INSERT');
  };
  s.vivos = (tipo) => bd.registros.filter(r => !r.deleted && (!tipo || r.tipo === tipo));
  s.doc = (chave, casa = rid) => bd.documentos.find(d => d.restaurante_id === casa && d.chave === chave);
  /** Outro aparelho gravou o documento. */
  s.gravarDoc = (chave, dados, casa = rid) => {
    const d = s.doc(chave, casa);
    if (d) Object.assign(d, { dados: copia(dados), versao: d.versao + 1, updated_at: s.agora() });
    else bd.documentos.push({ restaurante_id: casa, chave, dados: copia(dados), versao: 1, updated_at: s.agora() });
    mudou('documentos', s.doc(chave, casa), d ? 'UPDATE' : 'INSERT');
  };
  /** Outro aparelho lançou, mudou ou apagou um registro. */
  s.gravarRegistro = gravarRegistro;
  s.gravarEtiqueta = (e) => {
    const { cozinha = 'producao', ...dados } = e;
    const linha = {
      id: e.id, restaurante_id: rid, cozinha, status: 'valida', baixadas: 0, apagada_em: null, dados,
      produto_id: e.produtoId || null, impresso_em: e.impressoEm || null, validade: e.validade || null, atualizado_em: s.agora(),
    };
    bd.etiquetas.push(linha);
    mudou('etiquetas', linha, 'INSERT');
  };

  // ── as funções do banco ────────────────────────────────────
  const novas = (lista, itens, por = 'id') => itens.filter(i => !lista.some(x => x[por] === i[por]));
  // a M70: diz quais linhas não gravou e por quê; a repetida não é recusa
  const receber = (lista, itens, gravar) => {
    const r = { gravados: 0, recusados: [] };
    for (const i of novas(lista, itens)) {
      const motivo = s.recusarLinha?.(i) || (s.liberada ? null : 'sem_liberacao');
      if (motivo) r.recusados.push({ id: i.id, motivo }); else { gravar(copia(i)); r.gravados += 1; }
    }
    return r;
  };
  const aplicadas = new Map(); // chave do documento → os códigos das mudanças que já entraram (M70)
  const RPC = {
    restaurante_pode_escrever: () => s.liberada,
    hora_do_servidor: () => s.agora(),
    marcar_presenca: () => null,
    salvar_documento: ({ p_restaurante, p_chave, p_dados, p_versao, p_mudancas = [] }) => {
      if (/(precos|estoques|permissoes)$/.test(p_chave) && !s.admAberta) throw recusa('Sem permissão para alterar.');
      if (!s.liberada) throw Object.assign(new Error('new row violates row-level security policy for table "documentos"'), { code: '42501', status: 403 });
      const d = s.doc(p_chave, p_restaurante);
      const ja = aplicadas.get(`${p_restaurante}/${p_chave}`) || aplicadas.set(`${p_restaurante}/${p_chave}`, new Set()).get(`${p_restaurante}/${p_chave}`);
      const jaForam = p_mudancas.filter(u => ja.has(u));
      if (d && jaForam.length) return { ok: false, conflito: true, ja_aplicadas: jaForam, versao: d.versao, dados: copia(d.dados) };
      if (d && p_versao !== -1 && p_versao !== d.versao) return { ok: false, conflito: true, versao: d.versao, dados: copia(d.dados) };
      s.gravarDoc(p_chave, p_dados, p_restaurante);
      p_mudancas.forEach(u => ja.add(u));
      return { ok: true, versao: s.doc(p_chave, p_restaurante).versao };
    },
    enviar_etiquetas: ({ p_itens }) => receber(bd.etiquetas, p_itens, s.gravarEtiqueta),
    enviar_impressoes: ({ p_itens }) => receber(bd.impressoes, p_itens, i => bd.impressoes.push(i)),
    enviar_descartes: ({ p_itens }) => receber(bd.descartes, p_itens, i => bd.descartes.push(i)),
    descartes_do_periodo: ({ p_de, p_ate }) => {
      if (!s.admAberta) throw recusa('Abra a Administração para ver o desperdício.');
      return bd.descartes.filter(d => d.dia >= p_de && d.dia <= p_ate);
    },
    alterar_meu_descarte: ({ p_id, p_item_nome, p_quantidade }) => {
      const d = bd.descartes.find(x => x.id === p_id);
      if (!d) throw recusa('Registro não encontrado.');
      Object.assign(d, { item_nome: p_item_nome, quantidade: p_quantidade });
      return null;
    },
    baixar_etiqueta: ({ p_baixa, p_etiqueta, p_acao, p_potes, p_registro_id, p_dados, p_ts }) => {
      const e = bd.etiquetas.find(x => x.id === p_etiqueta && !x.apagada_em);
      if (bd.baixas.some(b => b.id === p_baixa)) return { ok: true, repetida: true };
      if (!e) return { ok: false, motivo: 'nao_encontrada' };
      const copias = e.dados.copias || 1;
      if (e.baixadas >= copias) return { ok: false, motivo: 'ja_baixada' };
      if (p_potes > copias - e.baixadas) return { ok: false, motivo: 'poucos_potes' };
      Object.assign(e, { baixadas: e.baixadas + p_potes, atualizado_em: s.agora() });
      if (e.baixadas >= copias) e.status = p_acao === 'perda' ? 'descartada' : 'consumida';
      if (p_registro_id) gravarRegistro({ id: p_registro_id, restaurante_id: rid, tipo: p_acao, ts: p_ts, dados: p_dados });
      bd.baixas.push({ id: p_baixa, etiqueta: p_etiqueta, potes: p_potes, registro: p_registro_id });
      mudou('etiquetas', e, 'UPDATE');
      return { ok: true };
    },
    desfazer_baixa: ({ p_baixa }) => {
      const b = bd.baixas.find(x => x.id === p_baixa);
      if (!b) return { ok: false, motivo: 'nao_encontrada' };
      if (b.desfeita) return { ok: true, repetida: true };
      b.desfeita = true;
      const e = bd.etiquetas.find(x => x.id === b.etiqueta);
      Object.assign(e, { baixadas: e.baixadas - b.potes, status: 'valida', atualizado_em: s.agora() });
      const r = bd.registros.find(x => x.id === b.registro);
      if (r) gravarRegistro({ ...r, deleted: true });
      mudou('etiquetas', e, 'UPDATE');
      return { ok: true };
    },
    registrar_auditoria: ({ p_acao, p_detalhe, p_codigo }) => {
      const id = p_codigo ? `trilha${p_codigo.replace(/_/g, '')}` : `${bd.registros.length}abcdef0123456789`.slice(0, 16);
      if (bd.registros.some(r => r.id === id)) return null; // a mesma ação, mandada de novo
      gravarRegistro({ id, restaurante_id: rid, tipo: 'auditoria', ts: Date.now(), dados: { acao: p_acao, detalhe: p_detalhe || '', usuario: s.usuario } });
      return null;
    },
  };

  // ── o pedido: a rede, a recusa, a resposta que se perde ────
  async function atender(pedido, fazer) {
    s.pedidos.push(pedido);
    await null;
    if (s.modo === 'semRede') return copia(FALTA_DE_REDE);
    if (s.modo === 'fora') return copia(FORA_DO_AR);
    const nao = s.recusar?.(pedido);
    if (nao) return { data: null, error: { message: nao.message, code: nao.code || '' }, status: nao.status ?? 400, count: null };
    let r;
    try { r = fazer(); } catch (e) { return { data: null, error: { message: e.message, code: e.code || '' }, status: e.status ?? 400, count: null }; }
    await s.segurar?.(pedido);
    if (s.perder?.(pedido) || s.modo === 'semRede') return copia(FALTA_DE_REDE);
    return { data: copia(r.data ?? null), error: null, status: 200, count: r.count ?? null };
  }

  // ── from('tabela')… (só o que o app usa) ───────────────────
  function consulta(tabela) {
    const q = { acao: 'select', filtros: [], ordens: [], valores: null, soNovas: false, umSo: false, contar: false, soNumero: false, fatia: null, maximo: Infinity };
    const filtro = (f) => { q.filtros.push(f); return elo; };
    const like = (padrao) => new RegExp(`^${padrao.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`);
    const executar = () => {
      const passa = (l) => q.filtros.every(f => f(l));
      if (q.acao === 'upsert') { (q.soNovas ? novas(bd.registros, q.valores) : q.valores).forEach(gravarRegistro); return { data: null }; }
      const achadas = bd[tabela].filter(passa);
      if (q.acao === 'update') {
        achadas.forEach(l => { if (tabela === 'registros') gravarRegistro({ ...l, ...q.valores }); else Object.assign(l, q.valores); });
        return { data: null };
      }
      const linhas = [...achadas].sort((a, b) => {
        for (const c of q.ordens) if (a[c] !== b[c]) return a[c] < b[c] ? -1 : 1;
        return 0;
      });
      const recorte = (q.fatia ? linhas.slice(q.fatia[0], q.fatia[1] + 1) : linhas).slice(0, q.maximo);
      return { data: q.soNumero ? null : q.umSo ? recorte[0] ?? null : recorte, count: q.contar ? achadas.length : null };
    };
    const elo = {
      select: (_colunas, { count, head } = {}) => { q.contar = !!count; q.soNumero = !!head; return elo; },
      upsert: (v, { ignoreDuplicates } = {}) => { q.acao = 'upsert'; q.soNovas = !!ignoreDuplicates; q.valores = Array.isArray(v) ? v : [v]; return elo; },
      update: (v) => { q.acao = 'update'; q.valores = v; return elo; },
      eq: (c, v) => filtro(l => l[c] === v),
      is: (c, v) => filtro(l => (l[c] ?? null) === v),
      in: (c, lista) => filtro(l => lista.includes(l[c])),
      gte: (c, v) => filtro(l => l[c] >= v),
      gt: (c, v) => filtro(l => l[c] > v),
      lt: (c, v) => filtro(l => l[c] < v),
      lte: (c, v) => filtro(l => l[c] <= v),
      not: (c, _op, padrao) => filtro(l => !like(padrao).test(l[c])),
      or: (txt) => {
        const partes = txt.split(',').map(p => p.split('.gte.'));
        return filtro(l => partes.some(([c, v]) => (l[c] || '') >= v));
      },
      order: (c) => { q.ordens.push(c); return elo; },
      range: (de, ate) => { q.fatia = [de, ate]; return elo; },
      limit: (n) => { q.maximo = n; return elo; },
      maybeSingle: () => { q.umSo = true; return elo; },
      then: (sim, nao) => atender({ nome: `${tabela}.${q.acao}`, tabela, acao: q.acao, args: q.valores }, executar).then(sim, nao),
    };
    return elo;
  }

  s.supabase = {
    auth: { getSession: async () => ({ data: { session: s.usuario ? { user: { id: s.usuario } } : null }, error: null }) },
    from: consulta,
    rpc: (nome, args = {}) => {
      const pedir = (fatia) => atender({ nome, args }, () => {
        if (!RPC[nome]) throw new Error(`o servidor de mentira não conhece ${nome}`);
        const data = RPC[nome](args);
        return { data: fatia ? data.slice(fatia[0], fatia[1] + 1) : data };
      });
      // só pede quando alguém espera a resposta, como o de verdade
      return { range: (de, ate) => pedir([de, ate]), then: (sim, nao) => pedir().then(sim, nao), catch: (nao) => pedir().catch(nao) };
    },
    channel: (nome) => {
      const c = { nome, escutas: [], ouvindo: false, aoSituacao: null };
      const elo = {
        on: (_tipo, cfg, cb) => { c.escutas.push({ cfg, cb }); return elo; },
        subscribe: (cb) => {
          c.aoSituacao = cb;
          queueMicrotask(() => { if (s.canais.includes(c)) { c.ouvindo = true; cb?.('SUBSCRIBED'); } });
          return elo;
        },
        c,
      };
      s.canais.push(c);
      return elo;
    },
    removeChannel: (elo) => { elo.c.ouvindo = false; s.canais = s.canais.filter(x => x !== elo.c); },
  };
  s.vezes = (nome) => s.pedidos.filter(p => p.nome === nome).length;
  return s;
}
