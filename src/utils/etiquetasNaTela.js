// =====================================================================
//  AS ETIQUETAS IMPRESSAS NA TELA = o banco + o que este aparelho ainda não
//  mandou (22/12/2026, auditoria: sync-7) — a mesma ideia de registrosNaTela.js
//
//  A leitura do banco trocava a lista inteira e só repunha as etiquetas novas
//  da fila: a baixa feita sem internet sumia da tela até subir, e o pote que
//  saiu da câmara voltava a aparecer em Validades.
// =====================================================================

import { podarEtiquetas } from './etiquetas';
import { etiquetaComBaixa } from './baixaEtiqueta';

/**
 * @param daNuvem  as etiquetas desta cozinha lidas do banco
 * @param antigas  as do documento antigo que o banco ainda não tem (M49)
 * @param fila     a fila deste aparelho (vivos e mortos), na ordem
 * @param naTela   a lista que está na tela
 * @param recentes o que se soube do banco por fora da leitura (criarRecentes)
 * @param desde    quando a leitura começou
 */
export function juntarEtiquetas({ daNuvem, antigas = [], fila = [], cozinha, naTela = [], recentes, desde = 0, hojeISO }) {
  const porId = new Map();
  for (const e of [...(daNuvem || []), ...antigas]) if (e?.id && !porId.has(e.id)) porId.set(e.id, e);
  for (const { kind, payload: p } of fila) {
    if (kind === 'etiquetas') {
      for (const { cozinha: dela, ...e } of p?.itens || []) if (e.id && dela === cozinha && !porId.has(e.id)) porId.set(e.id, e);
    } else if (kind === 'baixaEtiqueta' || kind === 'desfazerBaixa') {
      const etq = porId.get(p?.local?.etiquetaId);
      if (etq) porId.set(etq.id, etiquetaComBaixa(etq, p.local, kind === 'baixaEtiqueta' ? 1 : -1));
    }
  }
  // mudou enquanto a leitura era feita: a tela sabe mais do que ela
  const tela = new Map(naTela.map(e => [e?.id, e]));
  for (const [id, em] of recentes?.etiquetas || []) {
    if (em < desde) continue;
    if (tela.has(id)) porId.set(id, tela.get(id)); else porId.delete(id);
  }
  return podarEtiquetas([...porId.values()], hojeISO);
}

const ehDaEtiqueta = (e) => (x) => x.id === e.id || (!!e.impressaoId && x.id === e.impressaoId);

/** Este item da fila leva a etiqueta, ou a linha dela no relatório? */
export const temEstaEtiqueta = (item, e) => (item?.kind === 'etiquetas' || item?.kind === 'impressao')
  && (item.payload?.itens || []).some(ehDaEtiqueta(e));

/** A fila sem a etiqueta (a MESMA lista, se ela não estava lá). */
export function semEstaEtiqueta(fila, e) {
  if (!fila.some(i => temEstaEtiqueta(i, e))) return fila;
  const eh = ehDaEtiqueta(e);
  return fila.flatMap(i => {
    if (!temEstaEtiqueta(i, e)) return [i];
    const itens = i.payload.itens.filter(x => !eh(x));
    return itens.length ? [{ ...i, payload: { ...i.payload, itens } }] : [];
  });
}
