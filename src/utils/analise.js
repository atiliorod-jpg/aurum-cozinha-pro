import { hoje } from './formatters';
// relatorios.js não importa daqui — sem ciclo.
import { rendimentoPorItem, unidadeBase, quantidadeBase } from './relatorios';
import { ITEM_APAGADO } from './calculos';
import { ativoNoEstoque, converterQuantidade, normalizarUnidade } from './itens';

const num = (v) => parseFloat(v) || 0;
const DIA_MS = 86400000;

/**
 * Média diária de saídas por produto na janela recente (padrão 14 dias).
 * Diferente das sugestões de mín/máx, funciona desde os primeiros dias de uso
 * (com pelo menos 3 dias de histórico) — serve para prever ruptura.
 */
export function mediaDiariaSaidas(saidas, ref = hoje(), janelaDias = 15) {
  if (!saidas.length) return {};
  const inicio = new Date(new Date(ref).getTime() - (janelaDias - 1) * DIA_MS).toISOString().slice(0, 10);

  // Total E primeira saída POR PRODUTO. Dividir todo mundo pelo histórico do
  // restaurante diluía item novo: numa casa com 60 dias de uso, um produto que
  // vendeu 10/dia por 3 dias virava média 2/dia — e daí saía previsão de
  // ruptura errada, sugestão de mín/máx baixa e, com o auto-mín/máx ligado, o
  // app sobrescrevia sozinho o valor correto que o dono tinha cadastrado.
  const tot = {};
  const desde = {};
  saidas.forEach(s => {
    if (!s.data || s.data < inicio || s.data > ref) return;
    (s.itens || []).forEach(it => {
      const q = num(it.quantidade);
      if (!q) return;
      tot[it.produtoId] = (tot[it.produtoId] || 0) + q;
      if (!desde[it.produtoId] || s.data < desde[it.produtoId]) desde[it.produtoId] = s.data;
    });
  });

  const m = {};
  Object.entries(tot).forEach(([id, t]) => {
    const dias = Math.min(janelaDias, Math.round((new Date(ref) - new Date(desde[id])) / DIA_MS) + 1);
    if (dias < 3) return; // pouco histórico DAQUELE item — não arrisca uma média
    m[id] = t / dias;
  });
  return m;
}

/**
 * Previsão de ruptura: no ritmo atual, em quantos dias o estoque acaba.
 * Retorna só produtos com consumo e estoque positivos, ordenados pelo risco.
 */
export function previsaoRuptura(produtos, estoque, medias) {
  return produtos
    .filter(p => ativoNoEstoque(p) && (medias[p.id] || 0) > 0 && (estoque[p.id] ?? 0) > 0)
    .map(p => ({ p, dias: (estoque[p.id] ?? 0) / medias[p.id] }))
    .sort((a, b) => a.dias - b.dias);
}

/**
 * Lista de compras automática: produtos abaixo do mínimo, com a quantidade
 * sugerida para voltar ao máximo (ou ao mínimo, quando não há máximo).
 * Quando compras/aparas/desperdicio são fornecidos, calcula o fator de correção
 * histórico e o kg bruto real a comprar.
 * brutoKg = líquido / (1-FC) / (1-coccão), onde coccão só se aplica quando
 * entradaCozida=true (produto entra no estoque já cozido, ex.: cupim, carne de sol).
 */
export function listaDeCompras(produtos, estoque, compras = [], aparas = [], desperdicio = []) {
  return produtos
    .filter(p => ativoNoEstoque(p) && p.min > 0 && (estoque[p.id] ?? 0) < p.min)
    .map(p => {
      const atual = estoque[p.id] ?? 0;
      const alvo = p.max > p.min ? p.max : p.min;
      const liquido = Math.max(alvo - atual, 0);
      const sugerido = p.unidade === 'unid' ? Math.ceil(liquido) : Math.ceil(liquido * 2) / 2;

      // kg líquido equivalente (necessário para calcular bruto)
      const liquidoKg = p.unidade === 'kg'  ? sugerido
        : p.unidade === 'unid' && p.pesoUnidade > 0 ? Math.round(sugerido * p.pesoUnidade / 100) / 10
        : null;

      // FC: manual travado nas Configurações sempre vence; senão o automático
      // (aparas + perdas ligadas ao produto ou a uma compra dele).
      const fc = fcEfetivo(p, compras, aparas, desperdicio);
      // Cocção só entra na compra quando o produto JÁ ENTRA NO ESTOQUE COZIDO
      // (cupim porcionado, carne de sol desfiada etc.) — o cozimento acontece ANTES de entrar no estoque.
      const coccaoFator = p.entradaCozida && p.coccao > 0 ? p.coccao / 100 : 0;
      // kg bruto = líquido / (1 - FC) / (1 - coccão)
      // Cap: bruto nunca pode ser mais que 5× o líquido (combinações absurdas de FC + coccão)
      const brutoKg = liquidoKg != null
        ? Math.min(Math.ceil(liquidoKg / (1 - (fc || 0)) / (1 - coccaoFator) * 10) / 10, liquidoKg * 5)
        : null;

      // Último fornecedor que vendeu este produto (produtoId gravado na compra
      // tem prioridade; compras antigas sem id casam por nome com fronteira de palavra)
      const ultimaCompra = [...compras]
        .sort((a, b) => (b.ts || 0) - (a.ts || 0))
        .find(c => c.produtoId ? c.produtoId === p.id : nomesCasam(c.item, p.nome));

      return { p, atual, sugerido, liquidoKg, brutoKg, fc, fornecedor: ultimaCompra?.fornecedor || null };
    })
    .sort((a, b) => (a.atual / a.p.min) - (b.atual / b.p.min)); // mais crítico primeiro
}

/**
 * Agrupa a lista de compras pela "matéria-prima de compra" (produto.materiaPrima).
 * Vários produtos finais distintos (ex.: "camarão salada" e "camarão yakisoba")
 * que compartilham a mesma matéria-prima ("camarão") viram UMA linha só, somando
 * o bruto a comprar — mas guardam o detalhe de cada produto (itens) para expandir.
 * Produtos sem materiaPrima (ou sozinhos no grupo) saem como item normal.
 *
 * Retorna entradas com `tipo`:
 *  - 'item':  { tipo, ...entradaOriginal }                       (linha simples)
 *  - 'grupo': { tipo, materiaPrima, itens, brutoKg, liquidoKg,   (linha somada)
 *               sugerido, fornecedor, criticidade }
 */
export function agruparListaPorMateriaPrima(lista = []) {
  const grupos = new Map(); // chave normalizada -> { materiaPrima, itens: [] }
  const itens = [];

  lista.forEach(entrada => {
    const mp = (entrada.p.materiaPrima || '').trim();
    if (!mp) { itens.push({ tipo: 'item', ...entrada }); return; }
    const chave = mp.toLowerCase();
    if (!grupos.has(chave)) grupos.set(chave, { materiaPrima: mp, itens: [] });
    grupos.get(chave).itens.push(entrada);
  });

  const criticidadeItem = (e) => (e.p.min > 0 ? e.atual / e.p.min : 0);

  grupos.forEach(g => {
    if (g.itens.length === 1) { itens.push({ tipo: 'item', ...g.itens[0] }); return; }
    const somaKg = (campo) => {
      const vals = g.itens.map(i => i[campo]).filter(v => v != null);
      return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
    };
    const fornecs = [...new Set(g.itens.map(i => i.fornecedor).filter(Boolean))];
    itens.push({
      tipo: 'grupo',
      materiaPrima: g.materiaPrima,
      itens: g.itens,
      brutoKg: somaKg('brutoKg'),
      liquidoKg: somaKg('liquidoKg'),
      sugerido: g.itens.reduce((s, i) => s + (i.sugerido || 0), 0),
      fornecedor: fornecs.length === 1 ? fornecs[0] : null,
      criticidade: Math.min(...g.itens.map(criticidadeItem)),
    });
  });

  const crit = (e) => (e.tipo === 'grupo' ? e.criticidade : criticidadeItem(e));
  return itens.sort((a, b) => crit(a) - crit(b)); // mais crítico primeiro
}

/**
 * Match entre o texto livre de uma compra e o nome de um produto/matéria-prima.
 * Casa quando: são iguais (normalizados) OU o menor é prefixo/sufixo do maior
 * em FRONTEIRA DE PALAVRA ("peito" ⇢ "peito de frango"; "frango" ⇢ "peito de
 * frango"). Substring solta era falso positivo ("sal" casava "salmão").
 */
export function nomesCasam(a, b) {
  const x = (a || '').toLowerCase().trim();
  const y = (b || '').toLowerCase().trim();
  if (!x || !y) return false;
  if (x === y) return true;
  const [menor, maior] = x.length <= y.length ? [x, y] : [y, x];
  if (menor.length < 4) return false;
  return maior.startsWith(menor + ' ') || maior.endsWith(' ' + menor);
}

/**
 * Rendimento por fornecedor: % de rendimento, o que foi comprado e a correção.
 * Quanto maior o rendimento, melhor a matéria-prima entregue.
 *
 * ⚠️ Calculado a partir do rendimento POR ITEM, não somando tudo do fornecedor.
 * A versão anterior agrupava só por fornecedor e somava `quantidade` de todas
 * as compras: 10 kg de filé + 5 cx de tomate + 30 unid de ovo viravam
 * "comprado = 45", e a correção (em kg) era dividida por esse 45. O "%" saía na
 * tela como barra verde/âmbar/vermelha e ia ser lido como NOTA DO FORNECEDOR —
 * que é justamente para o que o dono quer usar.
 *
 * Agora: rendimento de cada par (item, unidade) e média ponderada pelo volume
 * comprado, contando só os pares comparáveis. `itensDeFora` diz quantos ficaram
 * de fora, para a tela poder avisar em vez de esconder.
 */
export function rendimentoPorFornecedor(compras, aparas, desperdicio) {
  const porF = {};
  (compras || []).forEach(c => {
    const f = (c.fornecedor || '').trim() || '(sem fornecedor)';
    (porF[f] = porF[f] || []).push(c);
  });

  return Object.entries(porF).map(([fornecedor, cs]) => {
    const itens = rendimentoPorItem(cs, aparas, desperdicio);
    const validos = itens.filter(i => i.rendimento != null);

    // A média é ponderada pelo VOLUME comprado — e volume só compara dentro da
    // mesma unidade. Ponderar 10 kg contra 2 cx daria peso arbitrário a cada
    // item, então a conta roda na unidade em que este fornecedor mais entrega e
    // `itensDeFora` conta o que sobrou, para a tela poder avisar.
    const volumePorUnidade = {};
    validos.forEach(i => {
      const u = unidadeBase(i.unidade);
      volumePorUnidade[u] = (volumePorUnidade[u] || 0) + i.comprado;
    });
    const dominante = Object.entries(volumePorUnidade)
      .sort((a, b) => b[1] - a[1])[0]?.[0];
    const naConta = validos.filter(i => unidadeBase(i.unidade) === dominante);
    const peso = naConta.reduce((s, i) => s + i.comprado, 0);

    return {
      fornecedor,
      n: cs.length,
      comprado: peso,
      correcao: naConta.reduce((s, i) => s + i.correcao, 0),
      unidade: dominante || '',          // em que unidade o número está
      unidades: [...new Set(itens.map(i => unidadeBase(i.unidade)).filter(Boolean))],
      itensNaConta: naConta.length,
      itensDeFora: itens.length - naConta.length,
      rendimento: peso > 0
        ? naConta.reduce((s, i) => s + i.rendimento * i.comprado, 0) / peso
        : null,
    };
  }).sort((a, b) => b.comprado - a.comprado);
}

/**
 * Aparas e perdas sobre o comprado, de 0 a 0,9; null sem base de cálculo.
 *
 * ⚠️ SÓ O QUE SE COMPARA (22/12/2026): 3 kg de apara sobre "2 caixa" davam 90%
 * de perda, e a lista pedia 30 kg para repor 6. A conta roda numa unidade só: a
 * do item ou, quando ele é contado noutra (comprado em kg, contado em porção
 * sem peso), a da própria compra. A compra que não vira essa unidade fica de
 * fora, e as aparas dela saem junto.
 */
function fatorDeCorrecao(compras, correcoes, unidade, pesoUnidade) {
  const porId = new Map(compras.map(c => [c.id, c]));
  // sem unidade anotada (registro antigo): a da compra; sem ela, a do item
  const daCompra = (c) => c?.unidade || unidade;
  for (const base of new Set([unidade, ...compras.map(daCompra)])) {
    const naBase = (r, u) => converterQuantidade(num(r.quantidade), u, base, pesoUnidade);
    const deFora = new Set();
    let comprado = 0, correcao = 0;
    compras.forEach(c => {
      const q = naBase(c, daCompra(c));
      if (q == null) deFora.add(c.id); else comprado += q;
    });
    correcoes.forEach(r => {
      if (r.compraId && deFora.has(r.compraId)) return;
      correcao += naBase(r, r.unidade || daCompra(porId.get(r.compraId))) || 0;
    });
    if (comprado > 0 && correcao > 0) return Math.min(correcao / comprado, 0.9);
    // Na unidade do item cabe a metade das compras, ou mais, e nelas nada se
    // perdeu: a peça estragada numa entrega avulsa não vale pelo item inteiro.
    if (unidade && base === unidade && deFora.size * 2 <= compras.length) return null;
  }
  return null;
}

/**
 * Fator de correção histórico de uma matéria-prima (proporção 0..1 de
 * aparas/perdas sobre o total comprado). null quando não há dados.
 */
export function fatorCorrecaoItem(materiaPrima, compras, aparas, desperdicio) {
  if (!(materiaPrima || '').trim()) return null;
  const dele = compras.filter(c => nomesCasam(c.item, materiaPrima));
  const ids = new Set(dele.map(c => c.id));
  return fatorDeCorrecao(dele, [...aparas, ...desperdicio].filter(r => r.compraId && ids.has(r.compraId)));
}

// Compras que correspondem a um produto: produtoId gravado na compra tem
// prioridade absoluta; sem id, casa por nome com fronteira de palavra.
function comprasDoProduto(produto, compras) {
  if (!produto?.id) return [];
  return compras.filter(c => c.produtoId ? c.produtoId === produto.id : nomesCasam(c.item, produto.nome));
}

/**
 * Fator de correção de um PRODUTO (matéria-prima). Diferente de fatorCorrecaoItem,
 * conta as correções ligadas explicitamente ao produto (produtoId) OU a qualquer
 * compra dele (compraId) — incluindo APARAS *e* PERDAS associadas a uma compra.
 * Retorna proporção 0..1, ou null quando não há base de cálculo.
 */
export function fatorCorrecaoProduto(produto, compras = [], aparas = [], desperdicio = []) {
  if (!produto) return null;
  const comprasP = comprasDoProduto(produto, compras);
  const idsCompras = new Set(comprasP.map(c => c.id));
  // ligado = aponta para este produto (produtoId) ou para uma compra dele (compraId)
  const ligado = (r) => r.produtoId === produto.id || (r.compraId && idsCompras.has(r.compraId));
  return fatorDeCorrecao(comprasP, [...aparas, ...desperdicio].filter(ligado), produto.unidade, produto.pesoUnidade);
}

// FC efetivo de um produto: manual (travado) vence; senão o automático (aparas+perdas).
export function fcEfetivo(produto, compras = [], aparas = [], desperdicio = []) {
  if (produto?.fcManual) return produto.fcMedio || 0;
  return fatorCorrecaoProduto(produto, compras, aparas, desperdicio) || 0;
}

// Agrupa as preparações (fichas técnicas) por matéria-prima.
// Ex.: "Filé Mignon" → [Parmegiana, Strogonoff, Filé com Fritas…].
// Serve para mostrar que UM fator de correção do ingrediente cobre TODAS
// as preparações que o usam — não é preciso um FC por preparação.
export function preparacoesPorMateriaPrima(fichas = []) {
  const m = new Map();
  fichas.forEach(f => {
    const key = (f.materiaPrima || '').trim();
    if (!key || !f.preparacao) return;
    if (!m.has(key)) m.set(key, []);
    m.get(key).push({ preparacao: f.preparacao, gramatura: f.gramatura });
  });
  return m;
}

// Encontra as preparações que usam um ingrediente, casando o nome digitado
// (item comprado) com a matéria-prima das fichas (fronteira de palavra).
export function preparacoesDoItem(item, fichas = []) {
  if (!(item || '').trim()) return [];
  return fichas
    .filter(f => nomesCasam(f.materiaPrima, item))
    .map(f => ({ preparacao: f.preparacao, gramatura: f.gramatura, materiaPrima: f.materiaPrima }));
}

/**
 * Saídas dia a dia, UMA SÉRIE POR UNIDADE, da mais volumosa para a menos:
 * [{ unidade, dados: [{ data, total }] }]. `unidade` vazia = item já apagado do
 * cadastro. Saída interna (destino='producao') não entra.
 *
 * ⚠️ 40 porções e 2 kg de queijo davam "42" no gráfico (22/12/2026). Todas as
 * séries têm os MESMOS dias, com zero onde nada saiu naquela unidade; senão
 * cada linha esticaria só os dias dela na largura inteira.
 */
export function saidasPorDia(saidas, produtos, inicio, fim) {
  const unidadeDe = new Map((produtos || []).map(p => [p.id, normalizarUnidade(p.unidade)]));
  const dias = new Set();
  const series = {}; // unidade -> { data: total }
  saidas.forEach(s => {
    if (s.data < inicio || s.data > fim) return;
    if (s.destino === 'producao') return;
    dias.add(s.data);
    (s.itens || []).forEach(i => {
      const un = unidadeDe.get(i.produtoId);
      const u = un ? normalizarUnidade(unidadeBase(un)) : ''; // g entra em kg; mL, em L
      if (!series[u]) series[u] = {};
      series[u][s.data] = (series[u][s.data] || 0) + quantidadeBase(i.quantidade, un);
    });
  });
  const emOrdem = [...dias].sort();
  const soma = (porDia) => Object.values(porDia).reduce((t, v) => t + v, 0);
  return Object.entries(series)
    .sort((a, b) => soma(b[1]) - soma(a[1]))
    .map(([unidade, porDia]) => ({ unidade, dados: emOrdem.map(data => ({ data, total: porDia[data] || 0 })) }));
}

// Top produtos por saída no período, com qtd por destino
// (as colunas por destino saem das chaves do próprio resultado).
export function topProdutosSaida(produtos, saidasFiltradas, limite = 8) {
  const tot = {};
  saidasFiltradas.forEach(s => {
    if (s.destino === 'producao') return;
    (s.itens || []).forEach(i => {
      if (!tot[i.produtoId]) tot[i.produtoId] = { total: 0 };
      tot[i.produtoId].total += num(i.quantidade);
      if (s.destino) tot[i.produtoId][s.destino] = (tot[i.produtoId][s.destino] || 0) + num(i.quantidade);
    });
  });
  return Object.entries(tot)
    .map(([id, v]) => {
      const p = produtos.find(x => x.id === id);
      return { nome: p?.nome || ITEM_APAGADO, unidade: p?.unidade || '', ...v };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, limite);
}

// Agrupa registros por um campo (ex.: motivo da perda, destino da apara)
export function somaPorCampo(registros, campo, unidade = null) {
  const m = {};
  (registros || []).forEach(r => {
    // ⚠️ Um donut por UNIDADE. Sem o filtro, uma fatia "estragou: 13" somava
    // 10 kg de filé com 3 unid de pão — e num gráfico de proporção a fatia
    // errada distorce todas as outras junto.
    if (unidade && unidadeBase(r.unidade) !== unidade) return;
    const k = r[campo] || '?';
    m[k] = (m[k] || 0) + quantidadeBase(r.quantidade, r.unidade);
  });
  return Object.entries(m).map(([cod, valor]) => ({ cod, valor })).sort((a, b) => b.valor - a.valor);
}

/**
 * Unidades presentes numa lista de registros, da mais volumosa para a menos.
 * Serve para a tela desenhar um gráfico por unidade em vez de um só, misturado.
 */
export function unidadesPresentes(registros) {
  const m = {};
  (registros || []).forEach(r => {
    const u = unidadeBase(r?.unidade) || '—';
    m[u] = (m[u] || 0) + quantidadeBase(r?.quantidade, r?.unidade);
  });
  return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([u]) => u);
}
