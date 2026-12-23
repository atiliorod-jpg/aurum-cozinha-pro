// =====================================================================
//  ESTOQUE INICIAL, MÍNIMO E MÁXIMO NA TRILHA (22/12/2026)
//
//  Meus itens é livre por decisão do dono, e continua livre: nada trava aqui.
//  Só que esses três números mexem no saldo e na lista de compras. O estoque
//  inicial de 50 virava 45, o saldo descia 5, e o Histórico de mudanças não
//  dizia nada. Agora ele diz o item, de quanto e para quanto.
//
//  ⚠️ SÓ O QUE UMA PESSOA MUDOU. O mínimo e máximo automáticos regravam o
//  catálogo a cada saída: na trilha, enterrariam todo o resto.
// =====================================================================

import { fmtNum } from './formatters';
import { CABE_NO_DETALHE } from './auditoria';

const CAMPOS = [['estoqueInicial', 'estoque inicial'], ['min', 'mínimo'], ['max', 'máximo']];

const ACAO = 'editou estoque inicial, mínimo ou máximo';

const num = (v) => parseFloat(v) || 0;

/**
 * "Picanha: estoque inicial 50 → 45; mínimo 10 → 8", um texto por item que já
 * existia e mudou. Item novo não entra: não havia número antes.
 */
export function mudancasDeEstoque(antes = [], depois = []) {
  const era = new Map(antes.map(p => [p.id, p]));
  return depois.filter(p => era.has(p.id)).flatMap(p => {
    const mudou = CAMPOS
      .filter(([campo]) => num(era.get(p.id)[campo]) !== num(p[campo]))
      .map(([campo, nome]) => `${nome} ${fmtNum(era.get(p.id)[campo], 3)} → ${fmtNum(p[campo], 3)}`);
    // o nome é cortado antes dos números: eles é que não podem se perder
    return mudou.length ? [`${String(p.nome || '').slice(0, 120)}: ${mudou.join('; ')}`] : [];
  });
}

/** Anota na trilha o que mudou, em quantas linhas for preciso para caber tudo. */
export function anotarMudancasDeEstoque(logAudit, antes, depois) {
  let linha = '';
  mudancasDeEstoque(antes, depois).forEach(texto => {
    const junto = linha ? `${linha} · ${texto}` : texto;
    if (linha && junto.length > CABE_NO_DETALHE) { logAudit(ACAO, linha); linha = texto; } else linha = junto;
  });
  if (linha) logAudit(ACAO, linha);
}
