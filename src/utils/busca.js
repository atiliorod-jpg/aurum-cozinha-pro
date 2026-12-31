// =====================================================================
//  BUSCA — uma regra só para o app inteiro (23/09/2026)
//
//  ⚠️ O cozinheiro digita no celular ou no tablet com pressa e sem acento: "file", "pure",
//  "feijao", "limao". Com `toLowerCase().includes`, isso dava "Nada
//  encontrado" para Filé, Purê, Feijão e Limão — e a pessoa concluía que o
//  item não existia: escrevia à mão ou cadastrava de novo (item duplicado).
//  Só a biblioteca ignorava acento; as telas do dia a dia não. O mesmo dado
//  se comportava de dois jeitos.
//
//  Regra: sem acento, sem maiúscula, e CADA palavra digitada tem de aparecer
//  em algum dos textos, em qualquer ordem — "mignon porc" acha "Filé mignon
//  porcionado".
// =====================================================================

/** Texto comparável: sem acento (ç → c) e minúsculo. */
export const normalizarBusca = (s) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// O que muda no fim da palavra sem mudar o item. Cada par em ordem alfabética.
// "pão/pães" sobra "o" e "es", depois do "pa".
const PLURAIS = new Set(['|s', '|es', 'ao|oes', 'es|o', 'is|l', 'm|ns']);
const PLURAIS_DE_PALAVRA_CURTA = new Set(['es|o', 'is|l']); // pães, sais; não "ovo" e "ova"
const GENEROS = new Set(['|a', 'a|o', 'as|os', 'a|os', 'as|o']);
// "muçarela", "mussarela", "muzarela": a mesma fala, escrita de três jeitos
const som = (p) => p.replace(/ss|sc|[cxz]/g, 's');

// ⚠️ O MESMO ALIMENTO, COM O NOME DE CADA LUGAR (31/12/2026): "macaxeira" e
// "jerimum" davam "Nada encontrado" com Mandioca e Abóbora na lista. Só entra
// aqui o que é a mesma coisa, sem acento e no singular.
const OUTROS_NOMES = new Map([
  ['macaxeira', 'mandioca', 'aipim'], ['jerimum', 'abobora'], ['charque', 'jaba'], ['tangerina', 'mexerica', 'bergamota'],
  ['strogonoff', 'estrogonofe', 'strogonofe', 'estrogonoff', 'stroganoff'], ['ketchup', 'catchup'],
  ['champignon', 'champinhom', 'champinhon'],
].flatMap((nomes, i) => nomes.map(n => [n, i])));
const grupoDoNome = (p) => OUTROS_NOMES.get(p) ?? OUTROS_NOMES.get(p.replace(/s$/, ''));

/**
 * A MESMA palavra, só no plural, escrita de outro jeito ou, com `genero`, no
 * outro gênero ("desfiada" e "desfiado", na voz).
 * ⚠️ NÃO BASTA SER PARECIDA (23/12/2026, auditoria): "maminha" abria a etiqueta
 * de Farinha, "limão" a de Camarão limpo e "rabada" a de Ralada.
 */
export function mesmaPalavra(uma, outra, { genero = true } = {}) {
  if (uma === outra) return true;
  const grupo = grupoDoNome(uma);
  if (grupo !== undefined && grupo === grupoDoNome(outra)) return true;
  let igual = 0;
  while (igual < uma.length && uma[igual] === outra[igual]) igual++;
  const fins = [uma.slice(igual), outra.slice(igual)].sort().join('|');
  if (igual >= 3 ? PLURAIS.has(fins) || (genero && GENEROS.has(fins)) : igual === 2 && PLURAIS_DE_PALAVRA_CURTA.has(fins)) return true;
  return uma.length >= 6 && som(uma) === som(outra);
}

/**
 * O item casa com o que foi digitado? `textos` são os campos onde procurar
 * (nome, categoria, responsável...). Busca vazia casa com tudo.
 */
export function casaBusca(termo, ...textos) {
  const palavras = normalizarBusca(termo).split(/\s+/).filter(Boolean);
  if (!palavras.length) return true;
  const alvo = normalizarBusca(textos.filter(t => t != null && t !== '').join(' '));
  // ⚠️ O PLURAL TAMBÉM ACHA (23/12/2026, auditoria): "tomates", "limões" e
  // "muçarela" davam "Nada encontrado" com o item na lista. Sem o gênero:
  // procurar "Paulo" no histórico não traz a Paula.
  // O hífen separa: "couve-flores" acha a couve-flor.
  let doAlvo;
  const noPlural = (p) => p.length >= 3 && p.split('-').filter(Boolean).every(q =>
    (doAlvo ??= alvo.split(/[^a-z0-9]+/).filter(Boolean)).some(a => mesmaPalavra(q, a, { genero: false })));
  return palavras.every(p => alvo.includes(p) || noPlural(p));
}
