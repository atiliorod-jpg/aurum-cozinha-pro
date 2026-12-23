// Cálculo de estoque puro (testável): base = estoqueInicial do produto,
// sobrescrita pela contagem física mais recente; depois soma entradas e
// abate saídas e perdas de origem 'estoque'. Aparas nunca abatem.

// IDs são `Date.now().toString(36)_random`, então o fallback precisa ler base36
// (não base10) para recuperar o timestamp de registros antigos sem `ts`.
export const ordemTs = (r) => {
  if (r.ts) return r.ts;
  if (typeof r.id === 'string') {
    const v = parseInt(r.id.split('_')[0], 36);
    if (!Number.isNaN(v)) return v;
  }
  return 0;
};

// ── A ORDEM DOS LANÇAMENTOS (22/12/2026) ─────────────────────────────────
//
// ⚠️ VALE A DATA ESCOLHIDA, NÃO A HORA DO TOQUE. A contagem de domingo à noite
// digitada na segunda apagava do saldo a entrega de segunda cedo; e a entrega
// de sábado lançada na segunda somava por cima da contagem que já a incluía.
//
// O que foi salvo no próprio dia fica na hora em que foi salvo. O ATRASADO
// (salvo depois que o dia dele acabou) vai para o fim do dia escolhido, atrás
// de tudo o que foi lançado naquele dia; entre dois atrasados do mesmo dia,
// vale a ordem em que foram salvos.
//
// Sem data, ou com data à frente da hora em que foi salvo (relógio errado),
// não há atraso: vale a hora, como sempre valeu.
//
// ⚠️ SALDO, LOTES E TURNO USAM ESTA ORDEM. Se um deles usar outra, o app
// mostra dois números para a mesma prateleira.

// Guardado por dia: a conta passa por todos os lançamentos a cada registro novo,
// e uma conta com milhares deles tem poucas centenas de dias.
const FINS = new Map();

/** O último instante do dia, na hora do aparelho; sem dia, não acaba nunca. */
export const fimDoDia = (iso) => {
  if (!FINS.has(iso)) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    FINS.set(iso, m ? new Date(+m[1], +m[2] - 1, +m[3] + 1).getTime() - 1 : Infinity);
  }
  return FINS.get(iso);
};

export function ordemDoLancamento(r) {
  const ts = ordemTs(r);
  const fim = fimDoDia(r.data);
  return ts > fim ? { t: fim, atrasado: 1, ts } : { t: ts, atrasado: 0, ts };
}

export const compararOrdem = (a, b) => a.t - b.t || a.atrasado - b.atrasado || a.ts - b.ts;

/**
 * O lançamento vem depois da contagem? No empate, não: a contagem é a
 * fotografia do que já tinha acontecido. Sem contagem, tudo conta.
 */
export const vemDepois = (quando, contagem) =>
  (contagem ? compararOrdem(quando, contagem) > 0 : quando.ts > 0);

/**
 * As contagens, na ordem em que valem: [{ produtoId, quantidade, quando }].
 *
 * ⚠️ DUAS FORMAS de contagem convivem, e ignorar uma delas some com o número:
 *   • Inventário (Produção/Seco): um ajuste POR PRODUTO, com produtoId e
 *     quantidade na raiz.
 *   • Fechamento de turno (Finalização): UM ajuste com vários itens[], onde
 *     `quantidade` é a SOBRA contada na bancada.
 * A versão anterior só lia a forma da raiz. Para o fechamento de turno,
 * `aj.produtoId` era undefined, a condição falhava e a contagem inteira era
 * descartada EM SILÊNCIO — a bancada contava a sobra e o estoque continuava
 * mostrando tudo o que havia recebido, sem nunca abater o consumo.
 */
export function contagensEmOrdem(ajustes) {
  const contagens = [];
  (ajustes || []).forEach(aj => {
    if (!aj) return;
    const quando = ordemDoLancamento(aj);
    const linhas = Array.isArray(aj.itens) && aj.itens.length ? aj.itens : [aj];
    linhas.forEach(i => {
      if (i?.produtoId) contagens.push({ produtoId: i.produtoId, quantidade: i.quantidade, quando });
    });
  });
  return contagens.sort((a, b) => compararOrdem(a.quando, b.quando));
}

/**
 * O saldo no fim de um dia: a mesma conta, só com o que valia até ali. É com ele
 * que se compara uma contagem de domingo digitada na segunda.
 */
export function saldoNoFimDoDia(listas, dia) {
  const limite = fimDoDia(dia);
  const ate = (lista) => (lista || []).filter(r => ordemDoLancamento(r).t <= limite);
  return calcEstoquePuro({
    produtos: listas.produtos || [],
    entradas: ate(listas.entradas), saidas: ate(listas.saidas),
    ajustes: ate(listas.ajustes), desperdicio: ate(listas.desperdicio),
  });
}

export function calcEstoquePuro({ produtos, entradas, saidas, ajustes, desperdicio }) {
  const estoque = {};
  const contado = {};   // produtoId -> quando foi a última contagem

  produtos.forEach(p => {
    estoque[p.id] = parseFloat(p.estoqueInicial) || 0;
  });

  contagensEmOrdem(ajustes).forEach(c => {
    if (estoque[c.produtoId] !== undefined) {
      estoque[c.produtoId] = parseFloat(c.quantidade) || 0;
      contado[c.produtoId] = c.quando;
    }
  });

  entradas.forEach(e => {
    const quando = ordemDoLancamento(e);
    (e.itens || []).forEach(item => {
      if (estoque[item.produtoId] !== undefined && vemDepois(quando, contado[item.produtoId])) {
        estoque[item.produtoId] += parseFloat(item.quantidade) || 0;
      }
    });
  });

  saidas.forEach(s => {
    const quando = ordemDoLancamento(s);
    (s.itens || []).forEach(item => {
      if (estoque[item.produtoId] !== undefined && vemDepois(quando, contado[item.produtoId])) {
        estoque[item.produtoId] -= parseFloat(item.quantidade) || 0;
      }
    });
  });

  desperdicio.forEach(r => {
    if (r.origem === 'estoque' && r.produtoId && estoque[r.produtoId] !== undefined
        && vemDepois(ordemDoLancamento(r), contado[r.produtoId])) {
      estoque[r.produtoId] -= parseFloat(r.quantidade) || 0;
    }
  });

  return estoque;
}
