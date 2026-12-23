// =====================================================================
//  RESUMO DO LANÇAMENTO (Lote 5 da auditoria, 14/10/2026)
//
//  O pé de todo formulário de lançamento diz, antes do toque, o que vai ser
//  gravado: "3 itens · 12 unid + 2,5 kg → Unidade Centro". Antes cada tela
//  tinha (ou não) uma caixa "Itens a registrar" no fim da rolagem, longe do
//  botão — que em umas telas ficava no topo e em outras no fim (U3).
//
//  ⚠️ NUNCA SOMA UNIDADES DIFERENTES: 10 kg de filé + 3 unid de pão viravam
//  "13" no relatório antigo. Aqui cada unidade tem a sua parcela.
// =====================================================================

import { fmtNum, plural } from './formatters';
import { mesmaUnidade } from './itens';

/** A unidade por extenso, para uma frase: "contado em unidades", "em kg". */
export const nomeDaUnidade = (u) =>
  (mesmaUnidade(u, 'unid') ? 'unidades' : mesmaUnidade(u, 'cx') ? 'caixas' : u);

/**
 * O que foi digitado na compra, na unidade do item (22/12/2026).
 *
 * ⚠️ NO SECO A COMPRA É A ENTRADA: o número gravado é o que soma no saldo.
 * Caixa vira o que vem dentro dela, e o digitado vai junto em `embalagem`, para
 * o histórico dizer "2 caixas de 24". null enquanto falta alguma coisa.
 */
export function compraNaUnidadeDoItem({ quantidade, unidade, porCaixa }, produto) {
  const q = parseFloat(quantidade);
  if (!(q > 0)) return null;
  const doItem = produto.unidade || 'unid';
  if (mesmaUnidade(unidade, doItem)) return { quantidade: q, unidade: doItem };
  const cada = parseFloat(porCaixa);
  if (!(cada > 0)) return null;
  return {
    quantidade: Math.round(q * cada * 1e6) / 1e6, unidade: doItem,
    embalagem: { quantidade: q, porCaixa: cada },
  };
}

/** "2 caixas de 24" ou "3 caixas de 5 kg"; vazio na compra que não veio em caixa. */
export function embalagemDaCompra(c) {
  const { quantidade, porCaixa } = c?.embalagem || {};
  if (!(quantidade > 0 && porCaixa > 0)) return '';
  // "de 24" basta para peça; "de 5 kg" precisa dizer de quê
  const cada = `${fmtNum(porCaixa, 3)}${mesmaUnidade(c.unidade, 'unid') ? '' : ` ${c.unidade}`}`;
  return `${plural(fmtNum(quantidade), 'caixa', 'caixas')} de ${cada}`;
}

/** A quantidade da compra do jeito que foi dita: "2 caixas de 24 (48 unid)". */
export function quantidadeDaCompra(c) {
  const total = mesmaUnidade(c?.unidade, 'cx')
    ? plural(fmtNum(c.quantidade), 'caixa', 'caixas')
    : `${fmtNum(c?.quantidade, 3)} ${c?.unidade || ''}`.trim();
  const embalagem = embalagemDaCompra(c);
  return embalagem ? `${embalagem} (${total})` : total;
}

/** "12 unid + 2,5 kg" — a soma de cada unidade, na ordem em que aparecem. */
export function resumoDeQuantidades(linhas = []) {
  const por = new Map();
  for (const { quantidade, unidade } of linhas) {
    const q = Number(String(quantidade ?? '').replace(',', '.'));
    if (!(q > 0)) continue;
    const u = (unidade || '').trim();
    por.set(u, (por.get(u) || 0) + q);
  }
  return [...por].map(([u, q]) => (u ? `${fmtNum(q)} ${u}` : fmtNum(q))).join(' + ');
}

/**
 * "3 itens · 12 unid + 2,5 kg → Unidade Centro". Vazio quando nada foi
 * preenchido (o pé mostra então o que falta, não um resumo de zero).
 */
export function resumoDoLancamento(linhas = [], destino = '') {
  const preenchidas = linhas.filter(l => Number(String(l.quantidade ?? '').replace(',', '.')) > 0);
  if (!preenchidas.length) return '';
  const texto = `${plural(preenchidas.length, 'item', 'itens')} · ${resumoDeQuantidades(preenchidas)}`;
  return destino ? `${texto} → ${destino}` : texto;
}
