// =====================================================================
//  OS LANÇAMENTOS NA TELA = o banco + o que este aparelho ainda não mandou
//  (22/12/2026, auditoria: sync-7)
//
//  Antes a leitura do banco era JUNTADA à lista que já estava na tela, e tudo
//  o que o banco não tinha ficava. Uma saída apagada em outro aparelho
//  enquanto este dormia continuava aqui para sempre: o saldo ficava errado até
//  alguém sair da conta. Agora só fica o que tem motivo para ficar:
//   • o que está na fila deste aparelho (ou parou de tentar subir);
//   • o que mudou ENQUANTO a leitura era feita (este aparelho mandou, ou
//     chegou pelo tempo real) — a foto do banco pode ser de um instante antes.
// =====================================================================

import { tipoModulo } from './modulos';

const semIdTs = ({ id: _id, ts: _ts, ...resto }) => resto;

/** O lançamento de uma baixa pela etiqueta, no formato da linha do banco. */
export function linhaDaBaixa(b, rid) {
  if (!b?.registro) return null;
  return {
    id: b.registro.id, restaurante_id: rid, tipo: tipoModulo(b.cozinha, b.acao === 'saida' ? 'saida' : 'perda'),
    ts: b.registro.ts, dados: semIdTs(b.registro), deleted: false,
  };
}

/**
 * Até que hora vale um "apagar todos os registros" que está na fila: a do gesto.
 * O que foi lançado depois dele, aqui ou em outro aparelho, fica.
 */
export const horaDaLimpeza = (i) => i?.payload?.ate ?? i?._enfileiradoEm ?? Infinity;

/** O que a fila ainda vai fazer com os lançamentos, na ordem dela. */
export function registrosNaFila(fila, rid) {
  const entram = new Map(); // id → linha
  const saem = new Set();
  const limpos = new Map(); // tipo → até que hora apagar ("apagar tudo" ainda por subir)
  const entra = (l) => { if (l?.id) { saem.delete(l.id); entram.set(l.id, l); } };
  const sai = (id) => { if (id) { entram.delete(id); saem.add(id); } };
  for (const i of fila || []) {
    if (i.kind === 'registro' && i.op === 'insert') entra(i.payload);
    else if (i.kind === 'registro' && i.op === 'delete') sai(i.payload?.id);
    else if (i.kind === 'baixaEtiqueta') entra(linhaDaBaixa(i.payload?.local, rid));
    else if (i.kind === 'desfazerBaixa') sai(i.payload?.local?.registro?.id);
    else if (i.kind === 'clearAll') {
      const ate = horaDaLimpeza(i);
      for (const tipo of i.payload?.tipos || []) {
        limpos.set(tipo, Math.max(ate, limpos.get(tipo) ?? -Infinity));
        for (const [id, l] of entram) if (l.tipo === tipo && (l.ts || 0) <= ate) entram.delete(id);
      }
    }
  }
  return { entram, saem, limpos };
}

/**
 * As linhas que valem agora.
 * @param doServidor linhas vivas lidas do banco
 * @param fila       a fila deste aparelho (vivos e mortos)
 * @param recentes   o que se soube do banco por fora da leitura (criarRecentes)
 * @param desde      quando a leitura começou: só vale o recente depois disso
 */
export function juntarRegistros({ doServidor, fila = [], recentes: { registros: recentes, limpezas } = criarRecentes(), desde = 0, rid }) {
  const { entram, saem, limpos } = registrosNaFila(fila, rid);
  // a linha saiu num "apagar tudo": ainda na fila, ou confirmado depois de `em`
  const limpou = (l, em) => {
    const feita = limpezas.get(l.tipo);
    return (l.ts || 0) <= Math.max(limpos.get(l.tipo) ?? -Infinity, feita?.em >= em ? feita.ate : -Infinity);
  };
  const porId = new Map();
  for (const l of doServidor || []) if (!limpou(l, desde)) porId.set(l.id, l);
  for (const [id, r] of recentes) {
    if (r.em < desde) continue;
    if (!r.linha || limpou(r.linha, r.em)) porId.delete(id);
    else porId.set(id, r.linha);
  }
  for (const id of saem) porId.delete(id);
  for (const [id, l] of entram) porId.set(id, l);
  return [...porId.values()];
}

/**
 * O que mudou no banco e este aparelho já sabe: ele mesmo mandou, ou chegou
 * pelo tempo real. A leitura que estava em andamento pode ter tirado a foto um
 * instante antes, e juntarRegistros/juntarEtiquetas põem isto por cima dela.
 */
export function criarRecentes(agora = Date.now) {
  const registros = new Map(); // id → { em, linha } (linha null = apagada)
  const limpezas = new Map();  // tipo → { em, ate }: quando o "apagar tudo" daqui foi confirmado, e até que hora ele vale
  const etiquetas = new Map(); // id → quando mudou
  const linha = (id, l) => { if (id) registros.set(id, { em: agora(), linha: l }); };
  const etiqueta = (id) => { if (id) etiquetas.set(id, agora()); };
  return {
    registros, limpezas, etiquetas, etiqueta,
    registro: (l) => linha(l?.id, l?.deleted ? null : l),
    /** Um item da fila que o banco confirmou. */
    confirmou(item, rid) {
      const { kind, op, payload: p = {} } = item;
      if (kind === 'registro') linha(p.id, op === 'delete' ? null : p);
      else if (kind === 'clearAll') (p.tipos || []).forEach(t => limpezas.set(t, { em: agora(), ate: horaDaLimpeza(item) }));
      else if (kind === 'etiquetas') (p.itens || []).forEach(e => etiqueta(e.id));
      else if (kind === 'baixaEtiqueta' || kind === 'desfazerBaixa') {
        etiqueta(p.local?.etiquetaId);
        linha(p.local?.registro?.id, kind === 'baixaEtiqueta' ? linhaDaBaixa(p.local, rid) : null);
      }
    },
    /** O que é de antes de `quando` já está em qualquer leitura nova. */
    esquecer(quando) {
      for (const [id, r] of registros) if (r.em < quando) registros.delete(id);
      for (const [tipo, l] of limpezas) if (l.em < quando) limpezas.delete(tipo);
      for (const [id, em] of etiquetas) if (em < quando) etiquetas.delete(id);
    },
  };
}
