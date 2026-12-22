// =====================================================================
//  SÓ O QUE MUDOU NUM DOCUMENTO (22/12/2026, auditoria: sync-5)
//
//  Itens, categorias, nomes da equipe, destinos, custos… cada lista é UM
//  documento da conta inteira. Sem internet, a fila guardava a cópia INTEIRA
//  deste aparelho e, na volta, gravava por cima do servidor: os itens que o
//  dono tinha cadastrado no computador nesse meio-tempo sumiam sem aviso, e
//  as etiquetas seguintes saíam com o prazo antigo.
//  (As preferências tinham o mesmo defeito, consertado em 23/11/2026 — ver
//  prefsDaConta.js. Aqui é a mesma ideia para os outros documentos.)
//
//  Agora a fila guarda a DIFERENÇA: "o prazo do Frango passou para 2", "o
//  item X saiu", "João entrou na equipe". Ela é aplicada por cima do que o
//  servidor tiver na hora da subida — quem mexeu em outra coisa não perde nada.
//
//  ⚠️ REGRAS QUE OS TESTES TRAVAM:
//   • aplicar(antes, diferenca(antes, depois)) é igual a `depois`;
//   • aplicar duas vezes dá o mesmo que uma (a resposta do servidor pode se
//     perder no caminho e a fila mandar de novo);
//   • item apagado em outro aparelho NÃO volta por causa de uma edição daqui.
//
//  Formato (vai para o localStorage, por isso as letras curtas):
//   { t:'v', v }                          o valor inteiro
//   { t:'o', m:[[chave, dif]], s:[…] }    objeto: chaves mudadas e tiradas
//   { t:'l', c:'id', m:[[id, dif]], n:[itens novos], s:[ids tirados], o:[ordem] }
//   { t:'n', n:[nomes novos], s:[nomes tirados], o:[ordem] }
//  `o` só vai quando a ordem final não sai sozinha.
//  ⚠️ PARES, e não objeto por chave: nome de pessoa pode ser "__proto__".
// =====================================================================

const ehObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const tem = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// O que o JSON guarda (undefined some, NaN vira null): a diferença vai para o
// localStorage e para o banco, então é nesse formato que se compara.
const limpar = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** Iguais como JSON, sem ligar para a ordem das chaves (o banco reordena). */
export function igual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => igual(x, b[i]));
  }
  if (!ehObjeto(a) || !ehObjeto(b)) return false;
  const ka = Object.keys(a).filter(k => a[k] !== undefined);
  const kb = Object.keys(b).filter(k => b[k] !== undefined);
  return ka.length === kb.length && ka.every(k => tem(b, k) && igual(a[k], b[k]));
}

// A lista é de coisas com código próprio? 'id' (itens, fichas, receitas,
// locais) ou 'cod' (destinos de apara). Sem código, ou com código repetido,
// não dá para saber quem é quem — vai o valor inteiro.
function chaveDasListas(a, b) {
  const todos = [...a, ...b];
  if (!todos.length || !todos.every(ehObjeto)) return null;
  const serve = (c) => [a, b].every(l => {
    const ids = l.map(x => x[c]);
    return ids.every(i => (typeof i === 'string' && i !== '') || typeof i === 'number') && new Set(ids).size === ids.length;
  });
  return ['id', 'cod'].find(serve) || null;
}
const saoNomes = (a, b) => [a, b].every(l => l.every(x => typeof x === 'string') && new Set(l).size === l.length);

function difDeObjeto(a, b, inteiras) {
  const m = [];
  for (const k of Object.keys(b)) {
    const d = !tem(a, k) ? { t: 'v', v: b[k] }
      : inteiras ? (igual(a[k], b[k]) ? null : { t: 'v', v: b[k] })
      : difDeValor(a[k], b[k]);
    if (d) m.push([k, d]);
  }
  const s = Object.keys(a).filter(k => !tem(b, k));
  return m.length || s.length ? { t: 'o', m, s } : null;
}

// com a ordem final, se ela não sair sozinha de "tira os que saíram e põe os
// novos no fim"
function comOrdem(dif, a, b, cod) {
  const saiu = aplicarDiferenca(a, dif).map(cod);
  const quero = b.map(cod);
  return igual(saiu, quero) ? dif : { ...dif, o: quero };
}

function difDeLista(a, b) {
  const c = chaveDasListas(a, b);
  if (c) {
    const eram = new Map(a.map(x => [x[c], x]));
    const sao = new Set(b.map(x => x[c]));
    const m = [];
    const n = [];
    for (const x of b) {
      if (!eram.has(x[c])) { n.push(x); continue; }
      const d = difDeObjeto(eram.get(x[c]), x, false);
      if (d) m.push([x[c], d]);
    }
    const s = a.map(x => x[c]).filter(i => !sao.has(i));
    return comOrdem({ t: 'l', c, m, n, s }, a, b, x => x[c]);
  }
  if (saoNomes(a, b)) {
    const eram = new Set(a);
    const sao = new Set(b);
    return comOrdem({ t: 'n', n: b.filter(x => !eram.has(x)), s: a.filter(x => !sao.has(x)) }, a, b, x => x);
  }
  return { t: 'v', v: b };
}

function difDeValor(a, b) {
  if (igual(a, b)) return null;
  if (ehObjeto(a) && ehObjeto(b)) return difDeObjeto(a, b, false);
  if (Array.isArray(a) && Array.isArray(b)) return difDeLista(a, b);
  return { t: 'v', v: b };
}

/**
 * O que mudou de `antes` para `depois` (null = nada).
 *
 * `inteiras`: no objeto, cada chave vale INTEIRA — não se junta metade de uma
 * versão com metade de outra. É o caso dos custos ({ custo, unidade }: R$ 10 o
 * quilo de um aparelho com "unidade" do outro viraria R$ 10 a unidade), das
 * metas ({ min, max }) e da senha de cada nome (sal e código andam juntos).
 */
export function diferenca(antes, depois, { inteiras = false } = {}) {
  const a = limpar(antes);
  const b = limpar(depois);
  if (b === undefined || igual(a, b)) return null;
  if (inteiras && ehObjeto(a) && ehObjeto(b)) return difDeObjeto(a, b, true);
  return difDeValor(a, b);
}

const emOrdem = (lista, ordem, cod) => {
  if (!ordem) return lista;
  const lugar = new Map(ordem.map((i, n) => [i, n]));
  // quem a outra ponta criou (e esta não conhecia) vai para o fim, na ordem dela
  return lista
    .map((x, n) => [lugar.has(cod(x)) ? lugar.get(cod(x)) : ordem.length + n, x])
    .sort((p, q) => p[0] - q[0]).map(p => p[1]);
};

/** O documento com a diferença por cima. Não mexe no original. */
export function aplicarDiferenca(doc, dif) {
  if (!dif) return doc;
  if (dif.t === 'v') return dif.v;
  if (dif.t === 'o') {
    const base = ehObjeto(doc) ? doc : {};
    const sai = new Set(dif.s || []);
    const muda = new Map(dif.m || []);
    const pares = Object.keys(base).filter(k => !sai.has(k))
      .map(k => [k, muda.has(k) ? aplicarDiferenca(base[k], muda.get(k)) : base[k]]);
    for (const [k, d] of muda) if (!tem(base, k)) pares.push([k, aplicarDiferenca(undefined, d)]);
    return Object.fromEntries(pares); // fromEntries: "__proto__" vira chave comum
  }
  const base = Array.isArray(doc) ? doc : [];
  const sai = new Set(dif.s || []);
  if (dif.t === 'n') {
    const ficam = base.filter(x => !sai.has(x));
    const ja = new Set(ficam);
    return emOrdem([...ficam, ...(dif.n || []).filter(x => !ja.has(x))], dif.o, x => x);
  }
  if (dif.t === 'l') {
    const cod = (x) => x?.[dif.c];
    const muda = new Map(dif.m || []);
    // ⚠️ o que mudou aqui e foi apagado lá continua apagado: a mudança dele
    // simplesmente não acha o item
    const ficam = base.filter(x => !sai.has(cod(x)))
      .map(x => (muda.has(cod(x)) ? aplicarDiferenca(x, muda.get(cod(x))) : x));
    const onde = new Map(ficam.map((x, i) => [cod(x), i]));
    for (const novo of dif.n || []) {
      // ⚠️ já está lá (a resposta da primeira vez se perdeu): vale o de lá, que
      // pode ter sido corrigido depois; daqui só entra o que faltar nele
      if (onde.has(cod(novo))) { const i = onde.get(cod(novo)); ficam[i] = { ...novo, ...ficam[i] }; } else ficam.push(novo);
    }
    return emOrdem(ficam, dif.o, cod);
  }
  return doc;
}

/**
 * Item ANTIGO da fila (antes de 22/12/2026): a cópia inteira do documento, sem
 * dizer o que tinha mudado. Junta as duas sem apagar nada: o que os dois têm
 * fica como estava neste aparelho; o que só o servidor tem, fica.
 */
export function uniao(servidor, local) {
  if (servidor === null || servidor === undefined) return local;
  if (ehObjeto(servidor) && ehObjeto(local)) {
    const pares = new Map(Object.entries(servidor));
    for (const [k, v] of Object.entries(local)) {
      pares.set(k, tem(servidor, k) && (Array.isArray(v) || ehObjeto(v)) ? uniao(servidor[k], v) : v);
    }
    return Object.fromEntries(pares);
  }
  if (Array.isArray(servidor) && Array.isArray(local)) {
    const c = chaveDasListas(servidor, local);
    if (c) {
      const daqui = new Map(local.map(x => [x[c], x]));
      const la = new Set(servidor.map(x => x[c]));
      return [...servidor.map(x => (daqui.has(x[c]) ? { ...x, ...daqui.get(x[c]) } : x)), ...local.filter(x => !la.has(x[c]))];
    }
    if (saoNomes(servidor, local)) return [...servidor, ...local.filter(x => !servidor.includes(x))];
  }
  return local;
}
