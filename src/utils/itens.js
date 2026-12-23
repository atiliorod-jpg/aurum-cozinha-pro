// =====================================================================
//  ITEM QUE SÓ SERVE PARA ETIQUETA (Lote 4 da auditoria, 14/10/2026)
//
//  Leite aberto, molho do dia, azeite aberto: a cozinha etiqueta o pote, mas
//  não controla quanto tem. No Pro esses itens entravam em Entradas, Saídas,
//  Contagem e no Início com saldo zero e situação "—" — barulho na tela de
//  quem conta estoque.
//
//  Decisão do dono: item com DATA DE ABERTURA nasce "só etiqueta"; dá para
//  mudar item a item na ficha (Meus itens). A regra mora aqui, num lugar só.
//
//  ⚠️ O CATÁLOGO CONTINUA INTEIRO. `produtos` (AppContext) é a lista que se
//  grava; filtrar ela e gravar de volta APAGARIA os itens só de etiqueta. As
//  telas de estoque filtram na leitura, com `ativoNoEstoque`.
//
//  ⚠️ NO ESTOQUE SECO a etiqueta é SEMPRE de abertura (o pacote lacrado já vem
//  etiquetado pelo fabricante) e mesmo assim o item é de estoque. Por isso a
//  ficha, no Seco, nasce controlando estoque — e grava a escolha explícita
//  (`controlaEstoque: true`), que vale mais que a regra do tipo de data.
// =====================================================================

export const controlaEstoque = (p) =>
  (p?.controlaEstoque ?? (p?.tipoData !== 'abertura')) !== false;

// ativo e controlado: o que aparece nas listas de estoque
export const ativoNoEstoque = (p) => !!p?.ativo && controlaEstoque(p);

/**
 * O padrão da chave "Controla estoque" num item NOVO.
 * `abertoPorPadrao`: a cozinha imprime etiqueta de abertura em tudo (Seco).
 */
export const controlaPorPadrao = (tipoData, abertoPorPadrao = false) =>
  abertoPorPadrao || tipoData !== 'abertura';

// ⚠️ A UNIDADE É COMPARADA COMO TEXTO no app inteiro: peso por unidade, o
// limiar de alerta e a lista de compras só reconhecem 'kg' e 'unid'. Digitado
// à mão, "Kg", "un" e "unidade" viravam unidades diferentes em silêncio — o
// item contado por peça perdia a conversão para kg na lista de compras.
const GRAFIAS = {
  kg: 'kg', kilo: 'kg', kilos: 'kg', quilo: 'kg', quilos: 'kg',
  g: 'g', gr: 'g', grama: 'g', gramas: 'g',
  l: 'L', litro: 'L', litros: 'L', lt: 'L',
  ml: 'mL',
  un: 'unid', 'un.': 'unid', und: 'unid', unid: 'unid', 'unid.': 'unid',
  unidade: 'unid', unidades: 'unid', uni: 'unid',
};

export const UNIDADES_COMUNS = ['kg', 'g', 'L', 'mL', 'unid'];

/** Grafia única da unidade; o que não é conhecido fica como foi digitado. */
export function normalizarUnidade(u) {
  const t = String(u ?? '').trim();
  if (!t) return 'unid';
  return GRAFIAS[t.toLowerCase()] || t;
}

// ── Converter entre unidades (22/12/2026) ────────────────────────────────
//
// ⚠️ UMA CONTA SÓ. A compra do Seco, a perda, o custo e o fator de correção
// olhavam a unidade cada um do seu jeito, ou não olhavam: 2 caixas viravam 2
// latas no saldo, e 3 kg de apara sobre "2 caixa" davam 90% de perda.
//
// Só converte o que o cadastro sabe: kg e g, L e mL, e peça pelo peso dela
// (`pesoUnidade`, em gramas). Caixa não tem tamanho fixo, e litro com quilo
// pediria densidade: aí a resposta é null, e quem chama diz o que ficou de fora.
const MEDIDAS = { kg: ['peso', 1000], g: ['peso', 1], l: ['volume', 1000], ml: ['volume', 1] };

const chaveDaUnidade = (u) => {
  const t = normalizarUnidade(u).toLowerCase();
  return t === 'caixa' || t === 'caixas' ? 'cx' : t;
};

/** A mesma unidade, ainda que escrita de outro jeito ("Kg" e "kg"). */
export const mesmaUnidade = (a, b) => chaveDaUnidade(a) === chaveDaUnidade(b);

/** Quantas `para` cabem em uma `de`; null quando não se comparam. */
export function fatorDeConversao(de, para, pesoUnidade = 0) {
  if (mesmaUnidade(de, para)) return 1;
  const peso = Number(pesoUnidade);
  const medida = (u) => {
    const k = chaveDaUnidade(u);
    return k === 'unid' && peso > 0 ? ['peso', peso] : MEDIDAS[k];
  };
  const a = medida(de), b = medida(para);
  return a && b && a[0] === b[0] ? a[1] / b[1] : null;
}

/** A quantidade na unidade `para`; null quando não converte. */
export function converterQuantidade(quantidade, de, para, pesoUnidade = 0) {
  const f = fatorDeConversao(de, para, pesoUnidade);
  const q = Number(quantidade);
  if (f == null || !Number.isFinite(q)) return null;
  // seis casas: tira o ruído da conta (0,1 + 0,2) sem comer nem um grama
  return f === 1 ? q : Math.round(q * f * 1e6) / 1e6;
}
