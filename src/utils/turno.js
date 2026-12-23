// Fechamento de turno da Cozinha de Finalização.
//
// A regra que evita digitação no corre do serviço: ninguém registra prato a
// prato. O app sabe o que ENTROU (a produção mandou) e a equipe conta só o que
// SOBROU no fim do turno. O consumo é a diferença:
//
//   consumo = (sobra do turno anterior + recebido no turno) − perdas − sobra contada
//              └──────────── disponível no turno ────────────┘
//
// A sobra contada num fechamento vira a ABERTURA do turno seguinte — é o mesmo
// espírito da contagem física da produção, só que como rotina de fim de turno.

import { ordemDoLancamento, compararOrdem, vemDepois, fimDoDia } from './estoque.js';

const num = (v) => parseFloat(v) || 0;

// A bancada fecha Almoço e Jantar; apara e perda são de Manhã, Tarde ou Noite.
export const TURNOS_DO_DIA = ['Manhã', 'Tarde', 'Noite'];
const TURNO_EQUIVALENTE = { 'Almoço': 'Manhã', 'Jantar': 'Noite', 'Manhã': 'Almoço', 'Noite': 'Jantar' };

/**
 * O último turno deste aparelho, dito com as palavras da tela que vai usar.
 * ⚠️ Sem isto (22/12/2026), quem fechava o Jantar e depois lançava uma perda via
 * "Manhã" na lista, que não tinha "Jantar", e o registro saía "Jantar".
 */
export function turnoDaLista(turno, lista) {
  if (lista.includes(turno)) return turno;
  const equivale = TURNO_EQUIVALENTE[turno];
  return lista.includes(equivale) ? equivale : lista[0];
}

/**
 * Último fechamento: o que VALE por último, na mesma ordem do saldo. O de
 * domingo digitado na segunda não passa na frente do que chegou na segunda.
 */
export function ultimoFechamento(fechamentos = []) {
  return [...fechamentos]
    .sort((a, b) => compararOrdem(ordemDoLancamento(b), ordemDoLancamento(a)))[0] || null;
}

/** Sobra por produto no último fechamento = saldo de abertura do turno atual. */
export function saldoAbertura(fechamentos = []) {
  const ult = ultimoFechamento(fechamentos);
  const out = {};
  (ult?.itens || []).forEach(i => { out[i.produtoId] = num(i.quantidade); });
  return out;
}

/**
 * Situação do turno EM ABERTO, por produto.
 * Considera só o que aconteceu DEPOIS do último fechamento — é isso que separa
 * um turno do outro sem precisar de "início de turno" explícito.
 *
 * `ate` (22/12/2026): o dia de um fechamento ATRASADO. O que chegou depois
 * desse dia é do turno seguinte; sem o corte, a entrega de segunda virava
 * consumo do domingo.
 */
export function turnoAberto({ produtos = [], recebimentos = [], perdas = [], fechamentos = [], ate = '' }) {
  const limite = fimDoDia(ate);
  const ateODia = (r) => ordemDoLancamento(r).t <= limite;
  const anteriores = fechamentos.filter(ateODia);
  const ult = ultimoFechamento(anteriores);
  const desde = ult && ordemDoLancamento(ult);
  const abertura = saldoAbertura(anteriores);
  const noTurno = (r) => ateODia(r) && vemDepois(ordemDoLancamento(r), desde);

  const recebido = {};
  recebimentos.filter(noTurno).forEach(r => {
    (r.itens || []).forEach(i => {
      recebido[i.produtoId] = (recebido[i.produtoId] || 0) + num(i.quantidade);
    });
  });

  const perdido = {};
  perdas.filter(noTurno).forEach(p => {
    // a MESMA regra do saldo (calcEstoquePuro): só a perda do que está no
    // estoque abate — senão o turno e o saldo contavam disponíveis diferentes
    if (!p.produtoId || p.origem !== 'estoque') return;
    perdido[p.produtoId] = (perdido[p.produtoId] || 0) + num(p.quantidade);
  });

  const ids = new Set([...Object.keys(abertura), ...Object.keys(recebido), ...Object.keys(perdido)]);
  const linhas = [...ids].map(produtoId => {
    const p = produtos.find(x => x.id === produtoId);
    const ab = abertura[produtoId] || 0;
    const re = recebido[produtoId] || 0;
    const pe = perdido[produtoId] || 0;
    return {
      produtoId,
      nome: p?.nome || produtoId,
      unidade: p?.unidade || '',
      abertura: ab,
      recebido: re,
      perdido: pe,
      // quanto deveria estar na bancada agora, se nada tivesse sido consumido
      disponivel: Math.round((ab + re - pe) * 1000) / 1000,
    };
  });
  return {
    desde: ult?.ts || 0,
    aberturaEm: ult?.data || null,
    linhas: linhas.sort((a, b) => a.nome.localeCompare(b.nome)),
  };
}

/**
 * Consumo do turno a partir da sobra contada.
 * `sobras` = { [produtoId]: quantidade contada na bancada }
 *
 * Sobra MAIOR que o disponível não é erro de conta do app — é sinal de que
 * chegou coisa sem registro ou que a contagem anterior estava baixa. Devolvemos
 * o consumo negativo marcado como `inconsistente` para a tela poder avisar, em
 * vez de esconder o problema zerando.
 */
export function consumoDoTurno(linhas = [], sobras = {}) {
  return linhas.map(l => {
    const sobra = num(sobras[l.produtoId]);
    const consumo = Math.round((l.disponivel - sobra) * 1000) / 1000;
    return { ...l, sobra, consumo, inconsistente: consumo < 0 };
  });
}

/**
 * Só as linhas que valem gravar no fechamento (evita poluir com zeros).
 * ⚠️ Item que TEVE movimento no turno entra mesmo com disponível zerado ou
 * negativo (perdeu tudo o que chegou): é a contagem dele que zera o saldo e
 * os lotes — sem ela o item ficava com saldo e lote fantasmas para sempre.
 */
export const linhasParaGravar = (linhas) =>
  linhas.filter(l => l.disponivel > 0 || l.sobra > 0 || l.abertura > 0 || l.recebido > 0);

/**
 * Consumo por produto a partir dos FECHAMENTOS DE TURNO, no formato de saídas.
 *
 * A Cozinha de Finalização não tem tela de saída: ninguém registra prato a
 * prato. O consumo dela nasce da diferença entre o que estava disponível e a
 * sobra contada — e fica gravado em `itens[].consumo` de cada fechamento.
 *
 * Converter para o formato de saída (`{ data, itens: [{produtoId, quantidade}] }`)
 * é o que permite reaproveitar `mediaDiariaSaidas`, `previsaoRuptura` e
 * `calcSugestoesMinMax` sem duplicar nenhuma dessas contas — que é justamente
 * onde duas implementações da mesma regra começam a divergir.
 *
 * Consumo negativo é DESCARTADO: significa que sobrou mais do que entrou
 * (recebimento não registrado ou contagem anterior baixa). Somar isso puxaria a
 * média para baixo e o app sugeriria mínimo menor do que a casa precisa.
 */
export function consumoComoSaidas(fechamentos = []) {
  return (fechamentos || [])
    .filter(f => f && Array.isArray(f.itens))
    .map(f => ({
      id: f.id,
      ts: f.ts,
      data: f.data,
      itens: f.itens
        .filter(i => i && i.produtoId && num(i.consumo) > 0)
        .map(i => ({ produtoId: i.produtoId, quantidade: num(i.consumo) })),
    }))
    .filter(f => f.itens.length > 0);
}
