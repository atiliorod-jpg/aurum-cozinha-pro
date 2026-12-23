// Cálculos de custo do estoque. Funções PURAS — sem React, sem rede.
//
// De onde vem o custo: do documento `precos`, protegido pela migração 20 (a
// linha não sai do servidor para quem não tem `verFinanceiro`). Cada entrada é
// gravada na COMPRA, com a unidade em que a compra foi feita:
//
//   precos = { <produtoId>: { custo, unidade, em, fornecedor } }
//
// ⚠️ O PONTO DELICADO É A UNIDADE. A compra é registrada na unidade do
// fornecedor (kg de picanha) e o estoque na unidade de uso (porção). Multiplicar
// um pelo outro sem conferir produz um número errado com cara de certo — que é
// o pior tipo de erro num relatório financeiro, porque ninguém desconfia.
// Por isso `custoUnitario` devolve null quando não dá para converter, e quem
// soma precisa dizer na tela o que ficou de fora.

import { controlaEstoque, fatorDeConversao } from './itens.js';

/** Converte o custo da unidade da COMPRA para a unidade do ESTOQUE. */
export function custoUnitario(produto, registro) {
  if (!produto || !registro) return null;
  const custo = Number(registro.custo);
  if (!Number.isFinite(custo) || custo <= 0) return null;
  // sem unidade anotada não dá para saber do que é o custo
  if (!String(registro.unidade || '').trim() || !String(produto.unidade || '').trim()) return null;

  // Comprado a granel (kg) e contado em gramas ou por peça, pelo peso dela.
  // Caixa não tem tamanho fixo, e litro x quilo exigiria densidade: aí volta
  // null, porque devolver um número seria inventar dado.
  const cabem = fatorDeConversao(produto.unidade, registro.unidade, produto.pesoUnidade);
  return cabem == null ? null : custo * cabem;
}

const arred2 = (n) => Math.round(n * 100) / 100;
// ⚠️ O CUSTO DE UMA UNIDADE GUARDA SEIS CASAS (22/12/2026): em centavos, o
// grama de R$ 0,004 virava zero e a compra saía sem custo.
const arred6 = (n) => Math.round(n * 1e6) / 1e6;

/** O custo de UMA unidade na tela: abaixo de 10 centavos, com quatro casas ("R$ 0,0042" o grama). */
export const custoEmReais = (v) => (Number(v) || 0).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL', maximumFractionDigits: v < 0.1 ? 4 : 2,
});

/**
 * Quanto há parado na prateleira, em R$.
 *
 * Devolve TAMBÉM o que não deu para calcular (`semCusto`) — um total que
 * esconde os itens sem preço mente por omissão, e é justamente onde mora o
 * dinheiro que ninguém está vendo.
 */
export function valorDoEstoque(produtos, estoque, precos) {
  const itens = [];
  const semCusto = [];
  let total = 0;
  const porCategoria = {};

  (produtos || []).forEach(p => {
    // só de etiqueta (Lote 4): não tem saldo, então não tem valor parado
    if (!p || p.ativo === false || !controlaEstoque(p)) return;
    const qtd = Number(estoque?.[p.id]) || 0;
    const unit = custoUnitario(p, precos?.[p.id]);
    if (unit == null) {
      // Só interessa avisar sobre o que EXISTE na prateleira: item zerado sem
      // preço é ruído, e uma lista cheia de ruído deixa de ser lida.
      if (qtd > 0) semCusto.push({ id: p.id, nome: p.nome, quantidade: qtd, unidade: p.unidade });
      return;
    }
    const valor = arred2(qtd * unit);
    total += valor;
    const cat = p.categoria || 'SEM CATEGORIA';
    porCategoria[cat] = arred2((porCategoria[cat] || 0) + valor);
    itens.push({ id: p.id, nome: p.nome, categoria: cat, quantidade: qtd, unidade: p.unidade, custoUnit: unit, valor });
  });

  itens.sort((a, b) => b.valor - a.valor);
  return { total: arred2(total), porCategoria, itens, semCusto };
}

/**
 * Curva ABC — onde o dinheiro está concentrado.
 *
 * A = os itens que somam os primeiros 80% do valor; B = até 95%; C = o resto.
 * Serve para decidir onde apertar o controle: contar A toda semana e C uma vez
 * por mês costuma render mais do que contar tudo com a mesma frequência.
 *
 * A classificação é pelo ACUMULADO: o item que CRUZA a fronteira ainda entra na
 * classe de baixo. Sem isso, um item sozinho com 85% do valor cairia em B e a
 * classe A ficaria vazia — a curva diria o contrário do que o dinheiro diz.
 */
export function curvaABC(itens) {
  const lista = [...(itens || [])].filter(i => i.valor > 0).sort((a, b) => b.valor - a.valor);
  const total = lista.reduce((s, i) => s + i.valor, 0);
  if (!total) return [];
  let acumulado = 0;
  return lista.map(i => {
    const antes = acumulado;
    acumulado += i.valor;
    const pctAcumulado = (acumulado / total) * 100;
    const classe = antes / total < 0.8 ? 'A' : (antes / total < 0.95 ? 'B' : 'C');
    return { ...i, pct: arred2((i.valor / total) * 100), pctAcumulado: arred2(pctAcumulado), classe };
  });
}

/**
 * Quanto custou o que saiu/estragou num período.
 *
 * `registros` são lançamentos com `itens: [{produtoId, quantidade}]` (saídas,
 * produção) OU com `produtoId`/`quantidade` na raiz (perdas, aparas) — as duas
 * formas convivem na base desde antes do multi-módulo.
 */
export function custoDosRegistros(registros, produtos, precos, { de, ate, compras } = {}) {
  const porId = new Map((produtos || []).map(p => [p.id, p]));
  const porCompra = new Map((compras || []).filter(c => c && c.id).map(c => [c.id, c]));
  let total = 0;
  const porProduto = {};
  let semCusto = 0;

  // a perda diz a própria unidade; saída e entrada vão na do item
  const somar = (produtoId, quantidade, unidade) => {
    const p = porId.get(produtoId);
    const unit = custoUnitario(p && unidade ? { ...p, unidade } : p, precos?.[produtoId]);
    const qtd = Number(quantidade) || 0;
    if (!p || unit == null || qtd <= 0) { if (qtd > 0) semCusto++; return; }
    const valor = arred2(qtd * unit);
    total += valor;
    porProduto[produtoId] = arred2((porProduto[produtoId] || 0) + valor);
  };

  (registros || []).forEach(r => {
    if (!r) return;
    if (de && r.data && r.data < de) return;
    if (ate && r.data && r.data > ate) return;
    if (Array.isArray(r.itens) && r.itens.length) r.itens.forEach(i => somar(i.produtoId, i.quantidade));
    else if (r.produtoId) somar(r.produtoId, r.quantidade, r.unidade);
    else {
      // Perda no RECEBIMENTO nunca tem produtoId: OrigemCorrecao limpa o campo
      // e o formulário troca o seletor de produto pelo de COMPRA. O item é o da
      // compra ligada; sem compra, ou comprado fora do catálogo, ela ao menos
      // conta como "sem custo".
      // ⚠️ O CUSTO VEM DE `precos` (22/12/2026). Era lido do valor pago na
      // compra, que ela não guarda (Compras.jsx tira antes de gravar, para a
      // cozinha não ver), e 40 kg jogados fora saíam por R$ 0,00.
      const c = r.compraId ? porCompra.get(r.compraId) : null;
      // unidade ausente assume a da compra (registro antigo não tinha o campo)
      somar(c?.produtoId, r.quantidade, r.unidade || c?.unidade);
    }
  });

  return { total: arred2(total), porProduto, semCusto };
}

/**
 * Registro de preço a partir de uma compra.
 *
 * "Última compra" (decisão do dono): o custo mais recente manda. Guarda a data
 * e o fornecedor para a tela poder mostrar DE QUANDO é o número — um custo de
 * seis meses atrás apresentado sem data é pior que custo nenhum, porque parece
 * atual.
 */
export function precoDaCompra(compra) {
  const qtd = Number(compra?.quantidade);
  const valor = Number(compra?.valorTotal);
  if (!compra?.produtoId || !Number.isFinite(qtd) || qtd <= 0) return null;
  if (!Number.isFinite(valor) || valor <= 0) return null;
  return {
    custo: arred6(valor / qtd),
    unidade: compra.unidade || '',
    em: compra.data || '',
    fornecedor: compra.fornecedor || '',
  };
}
