// Cache offline em localStorage, isolado por restaurante.
// Permite o app funcionar sem internet e sincronizar ao reconectar.

import { contarVivos, contarMortos, comItemNovo } from '../utils/outbox';
import { apagarRegistrosLocais } from './registrosLocais';

const ns = (rid, chave) => `pe::${rid}::${chave}`;

export const cacheGet = (rid, chave, fallback) => {
  if (!rid) return fallback;
  try {
    const s = localStorage.getItem(ns(rid, chave));
    return s ? JSON.parse(s) : fallback;
  } catch { return fallback; }
};

export const cacheSet = (rid, chave, valor) => {
  if (!rid) return;
  try { localStorage.setItem(ns(rid, chave), JSON.stringify(valor)); } catch { /* cota cheia/modo privado — ignora */ }
};

// ── Outbox: TUDO o que este aparelho manda para a nuvem ──────
// Cada item: { kind, op, payload, _uid, _enfileiradoEm, _usuario }
//
// ⚠️ PRIMEIRO A FILA, DEPOIS A REDE (22/12/2026). Antes o app tentava mandar
// direto e só guardava se desse erro: fechar o app (ou o celular apagar) com o
// pedido no caminho perdia o lançamento sem ninguém saber, e o que ia direto
// passava na frente do que já estava esperando. Agora tudo entra aqui e uma
// subida só (lib/filaDeEnvio.js) manda, em ordem.
const avisa = (nome) => { try { window.dispatchEvent(new Event(nome)); } catch { /* sem window (SSR/teste) — ignora */ } };
// a UI (selo de pendências) sabe sempre que a fila muda
const avisaOutbox = () => avisa('outbox-mudou');

// ⚠️ SEM LUGAR NO APARELHO (memória do navegador cheia ou bloqueada): a fila
// fica aqui enquanto o app está aberto. Com internet ela sobe em seguida e
// ninguém nota; sem internet, a tela avisa ('fila-cheia').
const naMemoria = new Map();
export const outboxSoNaMemoria = (rid) => naMemoria.has(rid);

export const outboxGet = (rid) => {
  const fila = naMemoria.has(rid) ? naMemoria.get(rid) : cacheGet(rid, '_outbox', []);
  return Array.isArray(fila) ? fila : [];
};
// ⚠️ A FILA NÃO PODE FALHAR CALADA (28/09/2026, achado da análise). O cache e
// a fila dividem os ~5 MB do localStorage; com ele cheio, `cacheSet` engolia o
// erro e o lançamento feito sem internet se perdia sem ninguém saber. Agora:
// falhou → apaga os caches que se refazem pelo banco (listas desta conta) e
// tenta de novo; ainda falhou → guarda na memória, e a subida que não
// conseguir mandar avisa a tela ('fila-cheia').
const REFAZIVEIS = /::(compras|entradas|saidas|aparas|desperdicio|ajustes|recebimentos|auditoria|etiquetasImpressas)$/;
export const outboxSet = (rid, fila) => {
  if (!rid) return false;
  const txt = JSON.stringify(fila);
  const gravar = () => { try { localStorage.setItem(ns(rid, '_outbox'), txt); return true; } catch { return false; } };
  let ok = gravar();
  if (!ok) {
    try {
      Object.keys(localStorage)
        .filter(k => k.startsWith(`pe::${rid}::`) && REFAZIVEIS.test(k))
        .forEach(k => localStorage.removeItem(k));
    } catch { /* sem storage */ }
    ok = gravar();
  }
  if (ok) naMemoria.delete(rid); else naMemoria.set(rid, fila);
  avisaOutbox();
  return ok;
};

/** Lê, muda e grava de uma vez (`mudar` devolve a MESMA lista se nada mudou). */
export const outboxMudar = (rid, mudar) => {
  const antes = outboxGet(rid);
  const depois = mudar(antes);
  if (depois !== antes) outboxSet(rid, depois);
  return depois;
};

// Identidade estável de cada item da fila. Sem isso o flush (que é assíncrono)
// só sabe remover itens por POSIÇÃO — e um registro salvo no meio de um flush
// era sobrescrito e perdido para sempre. Ver flush() em store/AppContext.
let seq = 0;
export const outboxUid = () => `${Date.now().toString(36)}_${(seq++).toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

// Documento repetido substitui a cópia anterior da mesma chave — ver comItemNovo.
// Quem está usando o aparelho agora (o AppContext avisa). Vai carimbado em cada
// item da fila: a AUDITORIA assina com quem enviar, então o item de outra
// pessoa espera ela voltar em vez de subir no nome de quem entrou depois.
let usuarioDaFila = null;
export const definirUsuarioDaFila = (id) => { usuarioDaFila = id || null; };

/** Põe na fila e avisa a subida ('fila-nova'). Devolve o código do item. */
export const outboxAdd = (rid, item) => {
  const _uid = outboxUid();
  outboxSet(rid, comItemNovo(outboxGet(rid), { ...item, _uid, _enfileiradoEm: Date.now(), _usuario: usuarioDaFila }));
  avisa('fila-nova');
  return _uid;
};

/** Vários de uma vez, na ordem, numa gravação só. */
export const outboxAddVarios = (rid, itens) => {
  if (!itens?.length) return;
  const agora = Date.now();
  outboxSet(rid, itens.reduce((fila, item) => comItemNovo(fila, { ...item, _uid: outboxUid(), _enfileiradoEm: agora, _usuario: usuarioDaFila }), outboxGet(rid)));
  avisa('fila-nova');
};

// Garante _uid em itens antigos (enfileirados antes desta versão) — chamado
// pelo flush antes de qualquer await, para que a remoção seja sempre por id.
export const outboxGarantirUids = (rid) => {
  const fila = outboxGet(rid);
  if (fila.every(i => i._uid)) return fila;
  const comUid = fila.map(i => (i._uid ? i : { ...i, _uid: outboxUid() }));
  outboxSet(rid, comUid);
  return comUid;
};

export const outboxClear = (rid) => outboxSet(rid, []);

// Badge de "sincronizando": conta só os itens VIVOS (os mortos aparecem numa
// lista separada de erro permanente — ver utils/outbox e Configurações).
export const outboxCount = (rid) => contarVivos(outboxGet(rid));
export const outboxMortos = (rid) => outboxGet(rid).filter(i => i._morto);
export const outboxMortosCount = (rid) => contarMortos(outboxGet(rid));

// ── Limpeza no logout ────────────────────────────────────────
//
// ⚠️ SEGURANÇA. Até aqui o logout só apagava as chaves da DEMO
// (`pe::demo::*`). Numa conta real não apagava NADA: produtos, entradas,
// saídas, histórico e a trilha de auditoria ficavam no aparelho depois que a
// pessoa saía. Num tablet de cozinha — que é compartilhado por definição — o
// próximo usuário lia tudo pelo DevTools sem precisar de senha. Pior no modo
// suporte: os dados do CLIENTE ficavam no aparelho do super-admin.
//
// Formato das chaves: `pe::<rid>::<chave>` (dados) e `pe::<algo>` (preferência
// do APARELHO, ex.: `pe::modulo`). Só as de três partes são dados de conta —
// as de duas partes ficam, senão o tablet esquece em qual estoque estava.

const ehChaveDeDados = (k) => {
  const p = String(k).split('::');
  return p[0] === 'pe' && p.length >= 3;
};

// ⚠️ A FILA QUE SÓ COUBE NA MEMÓRIA (23/12/2026): a limpeza abriu espaço, e ela
// vai para o aparelho. Sem isto, fechar o app depois do Sair levava as
// etiquetas que a tela tinha dito que ficavam guardadas.
const guardarOQueEstavaNaMemoria = () => { for (const [rid, fila] of [...naMemoria]) outboxSet(rid, fila); };

/** Itens da fila que o servidor ainda NÃO recebeu, somando todas as contas. */
export function pendenciasNaoSincronizadas() {
  let total = 0;
  try {
    Object.keys(localStorage).forEach(k => {
      const p = k.split('::');
      if (p[0] !== 'pe' || p.slice(2).join('::') !== '_outbox') return;
      total += contarVivos(cacheGet(p[1], '_outbox', []));
    });
  } catch { /* storage indisponível */ }
  return total;
}

// ⚠️ SOBREVIVE AO LOGOUT, e isto foi um defeito relatado pelo dono: ele saía da
// conta e, ao voltar, o RESPONSÁVEL da etiqueta tinha sumido — e com ele o
// último armazenamento usado, o turno e o destino. Os quatro moram nesta chave
// (`PREFS_APARELHO` em store/AppContext.jsx) e a limpeza levava tudo junto.
//
// Por que preservar não fura a regra do tablet compartilhado: a limpeza existe
// para o próximo usuário não alcançar PRODUTOS, CUSTOS e HISTÓRICO da conta
// anterior. Isto aqui é a memória de um punhado de campos de formulário —
// primeiro nome de quem assina, estado de conservação, turno —, guardada sob o
// id daquele restaurante, que a conta seguinte nem lê. O que sai da mesa é
// dado do negócio; o que fica é conveniência de preenchimento.
//
// ⚠️ Se um dia entrar algo sensível em PREFS_APARELHO, esta isenção precisa ser
// revista JUNTO — é por isso que a lista mora num lugar só e é nomeada aqui.
const CHAVE_PREFS_APARELHO = '_prefs_device';

/**
 * Apaga o cache local de TODAS as contas neste aparelho.
 *
 * `preservarOutbox` (padrão) mantém as filas que ainda têm item: é trabalho
 * que o servidor não recebeu, e apagá-lo no logout seria destruir lançamento.
 * Quem chama deve AVISAR antes quando houver pendência.
 * ⚠️ ITEM MORTO TAMBÉM FICA (22/12/2026, auditoria: sync-3): "não consegui
 * mandar" não é "pode jogar fora". O Sair apagava tudo sem perguntar; quem
 * descarta é a Administração, no botão que pede confirmação.
 *
 * Devolve quantas chaves saíram (útil para teste e para log).
 */
export function limparCacheLocal({ preservarOutbox = true } = {}) {
  let removidas = 0;
  try {
    Object.keys(localStorage).filter(ehChaveDeDados).forEach(k => {
      const p = k.split('::');
      const chave = p.slice(2).join('::');
      if (preservarOutbox && chave === '_outbox' && outboxGet(p[1]).length > 0) return;
      if (chave === CHAVE_PREFS_APARELHO) return;
      localStorage.removeItem(k);
      removidas++;
    });
  } catch { /* storage indisponível */ }
  guardarOQueEstavaNaMemoria();
  // os lançamentos guardados no IndexedDB (M53) vão junto — sem esperar
  apagarRegistrosLocais().catch(() => { /* sem IndexedDB: nada guardado */ });
  return removidas;
}

/**
 * Apaga deste aparelho o que é de UMA conta (o suporte da Aurum saindo da casa
 * de um cliente — 22/12/2026, auditoria: sync-10). Antes, itens, custos,
 * endereço e senhas da equipe de cada cliente visitado ficavam no computador
 * do suporte até ele sair da própria conta. Só a fila com algo por enviar fica
 * (suporte com edição autorizada).
 */
export function limparCacheDaConta(rid) {
  if (!rid) return 0;
  let removidas = 0;
  try {
    Object.keys(localStorage).filter(k => k.startsWith(`pe::${rid}::`)).forEach(k => {
      if (k === ns(rid, '_outbox') && outboxGet(rid).length > 0) return;
      localStorage.removeItem(k);
      removidas++;
    });
  } catch { /* storage indisponível */ }
  return removidas;
}
