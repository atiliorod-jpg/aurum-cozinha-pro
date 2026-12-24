// =====================================================================
//  Painel super-admin — as contas que respondem "o que eu faço hoje"
//
//  ⚠️ POR QUE ESTAS FUNÇÕES SAÍRAM DA TELA. O painel só abre com a conta
//  super-admin, então ninguém — nem eu, ao mexer — consegue conferir no
//  navegador se a fila trouxe quem devia. Aqui elas são funções puras com
//  teste: a regra de quem entra na fila e de quanto entra por mês passa a ser
//  verificável sem precisar da conta do dono.
//
//  ⚠️ E A SEPARAÇÃO É REAL, não organizacional: são REGRAS COMERCIAIS
//  (quem precisa de atenção, quanto a operação fatura), não desenho de tela.
// =====================================================================

import {
  statusRestaurante, mensalCombinado, descontoDaLinha, PLANOS, precoPlano, parcelaDasImpressoras, impressoraEmPagamento, produtoDe, rotuloRegime, fmtPreco,
  somarMeses, diasAte, saldoDaImpressora, ADICIONAL_APARELHO, TOLERANCIA_CONTRATO_DIAS,
} from './assinatura';
import { fmtData, fmtDataDoBanco, fmtNum, isoLocal, plural } from './formatters';

// Aviso primeiro: é o único caso em que o CLIENTE está esperando resposta —
// ele avisou que pagou e está olhando para uma conta que ainda não liberou.
// Depois o teste acabando, que ainda dá para virar venda. Vencido por último:
// já aconteceu, e não fica pior por esperar mais uma hora.
// ⚠️ FEEDBACK LOGO DEPOIS DO AVISO, e pelo mesmo motivo: nos dois casos há
// alguém do outro lado ESPERANDO RESPOSTA. Teste acabando e vencido são
// coisas nossas, não do cliente — podem esperar mais uma hora.
// ⚠️ ATRASO DE CONTRATO (M45) logo depois: é dinheiro vencido de quem assinou
// contrato, e o prazo corre — com 10 dias o acesso cai, e o encargo lançado
// só entra no QR do cliente depois do toque.
// ⚠️ O PIX DO APARELHO A MAIS (M64) junto do aviso de pagamento: há um
// aparelho PARADO na tela de espera até a Aurum confirmar.
// ⚠️ CADASTRO NOVO logo em seguida (22/12/2026): quem se cadastra sozinho cai
// na tela "Falta liberarmos o seu acesso" e espera. O painel não dizia nada:
// nem a fila, nem os números, e o selo do cartão era "Vencido".
const ORDEM = { aviso: 0, aparelho: 1, novo: 2, feedback: 3, atraso: 4, teste: 5, vencido: 6 };

/** Quantos dias antes do fim do teste a conta entra na fila. */
export const DIAS_TESTE_ACABANDO = 2;
/**
 * Por quantos dias um cadastro sem liberação fica na fila. Depois disso é gente
 * que desistiu: continua no placar ("Falta liberar"), mas uma fila com item que
 * nunca sai é uma fila que se aprende a ignorar.
 */
export const DIAS_CADASTRO_NOVO = 30;
/**
 * E por quantos dias a conta vencida fica nela (24/12/2026, regra R13): quem
 * saiu em março ainda era "coisa para hoje" em dezembro. Continua no placar.
 */
export const DIAS_VENCIDO_NA_FILA = 30;

/**
 * As situações do placar: a chave do filtro e o rótulo. O selo do filtro ligado
 * usa a mesma lista — cortesia não estava na dele, e o selo saía só com o X.
 */
export const SITUACOES = [
  ['pagantes', 'Pagando'], ['teste', 'Em teste'], ['aguardando', 'Falta liberar'],
  ['vencidos', 'Vencidos'], ['bloqueados', 'Suspensos'], ['cortesia', 'Cortesia'],
];

// ─────────────────────────────────────────────────────────────────────
//  Os recados dos clientes (22/12/2026)
//
//  ⚠️ O QUE IMPORTA É QUEM FALOU POR ÚLTIMO. A tela perguntava se a Aurum já
//  tinha respondido alguma vez (`resposta`, que nunca volta a ficar vazia), e a
//  segunda mensagem do cliente ia para "Aguardando o cliente": ele esperando a
//  Aurum, a Aurum esperando por ele.
// ─────────────────────────────────────────────────────────────────────
const falasDe = (f) => (Array.isArray(f?.mensagens) ? f.mensagens : []);

/** Em que aba o recado fica: 'abertos' (espera a Aurum), 'respondidos' ou 'resolvidos'. */
export function abaDoFeedback(f) {
  if (f?.status === 'resolvido') return 'resolvidos';
  // 'novo' é o que o banco grava quando o cliente escreve, e o que o "Reabrir"
  // grava aqui; responder troca para 'visto'.
  if (f?.status === 'novo') return 'abertos';
  const falas = falasDe(f);
  const ultimo = falas.length ? falas[falas.length - 1]?.de : (f?.resposta ? 'aurum' : 'cliente');
  return ultimo === 'aurum' ? 'respondidos' : 'abertos';
}

/**
 * O recado em uma linha, para a fila: { rotulo, texto, quando }. Vale a última
 * mensagem do cliente; sem conversa, o que ele escreveu no formulário (cada tipo
 * tem o seu campo: BotaoFeedback.jsx). Procurava-se `mensagem` e `texto`, que
 * nenhum formulário manda, e a fila dizia "sem texto" para todos.
 */
export function resumoDoFeedback(f) {
  const d = f?.dados || {};
  const ultima = falasDe(f).filter(m => m?.de === 'cliente').pop();
  const texto = String(ultima?.texto || d.aconteceu || d.pedido || d.ideia || d.onde || d.porque || '').replace(/\s+/g, ' ').trim();
  return {
    rotulo: { bug: 'Problema', pedido: 'Pedido', sugestao: 'Sugestão' }[f?.tipo] || 'Recado',
    texto: texto.length > 70 ? `${texto.slice(0, 69).trimEnd()}…` : texto,
    quando: new Date(ultima?.em || f?.created_at || 0).getTime(),
  };
}

/**
 * A fila de trabalho do dia.
 *
 * Devolve `[{ r, tipo, quando }]` ordenado por urgência e, dentro de cada
 * tipo, do mais antigo para o mais novo — quem esperou mais aparece primeiro.
 *
 * ⚠️ CADA PIX AVISADO É UMA LINHA (24/12/2026, regra R8). O aviso era um campo
 * só na conta: quem pagava a visita e a mensalidade no mesmo dia deixava aqui
 * só o último. `avulsas` e `impressoras` são os mapas por conta; a linha vem com
 * `cobranca: { id, de, texto, valor, quem }`, e `de` diz em que lista ela está.
 */
export function filaDoPainel(restaurantes, agora = Date.now(), feedbacks = [], { avulsas = {}, impressoras = {} } = {}) {
  const itens = [];

  // ⚠️ FEEDBACK ENTRA NA FILA (G5). O painel já contava feedback aberto num
  // selo vermelho lá embaixo, mas a fila do topo o ignorava — então com dois
  // feedbacks e nenhum aviso de pagamento a fila NÃO APARECIA, e a única
  // pista de que havia gente esperando estava a três telas de rolagem.
  // Uma fila que diz "o que fazer hoje" e omite metade do que há para fazer
  // é pior que fila nenhuma: ela ensina a confiar num número incompleto.
  for (const f of feedbacks || []) {
    // já respondido espera o cliente: não é coisa para hoje
    if (abaDoFeedback(f) !== 'abertos') continue;
    itens.push({
      // `restaurante_nome` é como a RPC `feedback_todos` (M15) devolve.
      r: { id: f.restaurante_id, nome: f.restaurante_nome || 'Restaurante' },
      tipo: 'feedback',
      quando: resumoDoFeedback(f).quando,
      feedback: f,
    });
  }

  for (const r of restaurantes || []) {
    const st = statusRestaurante(r, agora);
    // ⚠️ QUEM JÁ AVISOU QUE PAGOU O PLANO NÃO É DEVEDOR (23/12/2026): a mesma
    // conta aparecia duas vezes, "avisou pagamento" e "vencido — cobrar juros".
    // Aviso de cobrança à parte não conta: o plano continua por pagar.
    const avisouPlano = !!r.aviso_pagamento_em && !!planoDoAviso(r);
    // ⚠️ O AVISO VALE MESMO COM A CONTA ATIVA, e é de propósito: quem paga
    // adiantado avisa antes de vencer. Descartar o aviso porque "está em dia"
    // deixaria o cliente esperando confirmação que nunca vem.
    // ⚠️ E VALE NA CORTESIA (22/12/2026). O piloto em cortesia até o dia 31 que
    // pagava no dia 28 não aparecia aqui: a cortesia acabava, a conta era
    // bloqueada, e só então o aviso surgia. O mesmo com o Pix do aparelho.
    if (r.aviso_pagamento_em) {
      itens.push({ r, tipo: 'aviso', quando: new Date(r.aviso_pagamento_em).getTime() });
    }
    for (const a of avulsas[r.id] || []) {
      if (a.avisado_em) itens.push({ r, tipo: 'aviso', quando: new Date(a.avisado_em).getTime(),
        cobranca: { id: a.id, de: 'avulsas', texto: a.descricao, valor: Number(a.valor) || 0, quem: a.avisado_por || '' } });
    }
    for (const i of impressoras[r.id] || []) {
      if (i.avisado_em && i.pix_proprio && impressoraEmPagamento(i)) itens.push({ r, tipo: 'aviso', quando: new Date(i.avisado_em).getTime(),
        cobranca: { id: i.id, de: 'impressoras', texto: `impressora, parcela ${(Number(i.parcelas_pagas) || 0) + 1} de ${i.parcelas}`, valor: Number(i.valor_parcela) || 0, quem: i.avisado_por || '' } });
    }
    for (const a of r.aparelhos || []) {
      if (a?.pedido_em) itens.push({ r, tipo: 'aparelho', quando: new Date(a.pedido_em).getTime(), aparelho: a });
    }
    // ⚠️ DAQUI PARA BAIXO É COBRANÇA, E CORTESIA NÃO SE COBRA. É o ponto do
    // regime existir: sem isso, a conta que a Aurum decidiu não cobrar
    // apareceria todo dia entre as que precisam de cobrança — e uma fila com
    // item que nunca sai é uma fila que se aprende a ignorar inteira.
    if (st.tipo === 'cortesia' || avisouPlano) continue;
    // quem já avisou que pagou está na fila por esse aviso: uma linha só
    if (st.tipo === 'aguardando' && !r.aviso_pagamento_em) {
      const criado = new Date(r.created_at || 0).getTime();
      if (agora - criado <= DIAS_CADASTRO_NOVO * 86400000) itens.push({ r, tipo: 'novo', quando: criado });
    }
    if (st.tipo === 'teste' && st.diasRestantes <= DIAS_TESTE_ACABANDO) {
      itens.push({ r, tipo: 'teste', quando: st.ate });
    }
    if (st.tipo === 'atraso') {
      itens.push({ r, tipo: 'atraso', quando: st.ate });
    }
    if (st.tipo === 'vencido') {
      // a última data que valeu: o teste de quem nunca assinou também vence
      const datas = [r.assinatura_ate, r.teste_ate, r.cortesia_ate].filter(Boolean).map(d => new Date(d).getTime());
      const quando = datas.length ? Math.max(...datas) : new Date(r.created_at || 0).getTime();
      if (agora - quando <= DIAS_VENCIDO_NA_FILA * 86400000) itens.push({ r, tipo: 'vencido', quando });
    }
  }
  return itens.sort((a, b) => ORDEM[a.tipo] - ORDEM[b.tipo] || a.quando - b.quando);
}

// ─────────────────────────────────────────────────────────────────────
//  O próximo pagamento da conta: plano, dias e valor (22/12/2026)
//
//  ⚠️ É A CONTA DO PIX QUE O CLIENTE VÊ (src/pages/Pagamento.jsx). A fila, os
//  botões de "Ativar plano pago" e o "Registrar pagamento" saem todos daqui: o
//  número que o dono procura no extrato tem de ser o que o cliente pagou.
// ─────────────────────────────────────────────────────────────────────

const temContrato = (r) => Number(r?.parcela_contrato) > 0;
// Contrato parcelado não escolhe plano: é a parcela, e ela vale 30 dias.
const PARCELA_DO_CONTRATO = { id: 'mensal', label: 'Parcela do contrato', meses: 1, dias: 30, desconto: 0 };

/**
 * O que a conta paga por MÊS (sem impressora nem juros). ⚠️ Com contrato é a
 * parcela, que não acompanha a tabela, o desconto nem os aparelhos: a receita
 * estimada e as perguntas do painel anunciavam um valor que o Pix não cobrava.
 */
export const mesDaConta = (r, agora = Date.now()) => (temContrato(r) ? Number(r.parcela_contrato)
  : mensalCombinado(r?.produto, Number(r?.aparelhos_extras) || 0, descontoDaLinha(r), agora));

/** Os planos que o painel oferece a esta conta (com contrato, só a parcela). */
export const planosDaConta = (r) => (temContrato(r) ? [PARCELA_DO_CONTRATO] : PLANOS);

// ⚠️ O AVISO GUARDA UM TEXTO, NÃO SÓ PLANO (22/12/2026). O "Já paguei" da
// cobrança à parte manda "cobrança à parte" no mesmo campo, e `planoPorId`
// devolve o mensal para o que não conhece: um Pix de R$ 150 de outra coisa
// chegava à fila como a mensalidade, com 30 dias prontos para liberar.
// Aviso antigo, sem nada escrito, era sempre o mensal.
const textoDoAviso = (r) => String(r?.aviso_pagamento_plano || 'mensal').trim();
const planoDoAviso = (r) => PLANOS.find(p => p.id === textoDoAviso(r)) || null;

/**
 * O que esta conta paga agora: { plano, valor, incluiEncargo, incluiImpressora }.
 *
 * `encargo` e `impressoras` são os da conta. Sem `planoId`, vale o plano da
 * impressora em pagamento (a tela do cliente só oferece esse), depois o do
 * aviso, depois o mensal. Os juros e a parcela da impressora entram sempre que
 * existem; passar `false` tira — o cliente pagou só a mensalidade.
 *
 * ⚠️ COM AVISO, A CONTA É A DA HORA DO AVISO (23/12/2026). O Pix já foi feito:
 * o desconto que acabou ontem à noite, a impressora vendida e os juros lançados
 * hoje não estavam nele. O painel pedia R$ 99,90 de quem pagou R$ 69,90 — e
 * quem pagou o anual virava "mensal" se comprasse a impressora depois. Marcar a
 * caixa (`true`) continua incluindo.
 *
 * ⚠️ IMPRESSORA POR IMPRESSORA (24/12/2026). Com duas, a que foi vendida (ou
 * começou) depois do aviso somava no valor e avançava uma parcela que ninguém
 * pagou. `impressora` é a lista que a caixa do formulário mostra: as que vieram
 * no Pix; sem nenhuma, as de hoje, para a Aurum marcar à mão.
 *
 * ⚠️ COM CONTRATO, A FORMA DA IMPRESSORA NÃO MUDA O PLANO. Vendida no anual,
 * ela fazia o painel sugerir R$ 1.638,92 e 365 dias para quem tinha pago a
 * parcela do mês mais a impressora (R$ 659,90).
 */
export function cobrancaDaConta(r, { encargo, impressoras, planoId, incluiEncargo, incluiImpressora } = {}) {
  const avisado = r?.aviso_pagamento_em ? planoDoAviso(r) : null;
  const quando = avisado ? new Date(r.aviso_pagamento_em).getTime() : Date.now();
  const depoisDoAviso = (carimbo) => !!avisado && !!carimbo && new Date(carimbo).getTime() > quando;
  const contrato = temContrato(r);
  const noPix = parcelaDasImpressoras((impressoras || []).filter(i => !depoisDoAviso(i.criada_em)), quando, { contrato });
  // sem contrato, a impressora em pagamento TRAVA o plano na forma dela: aviso
  // de outro plano só pode ser de antes da venda
  const veio = noPix.total > 0 && !(avisado && !contrato && noPix.forma !== avisado.id);
  // com contrato, a parcela adiantada (fora da folga dos 15 dias) também se marca
  const deHoje = parcelaDasImpressoras(impressoras, Date.now(), { contrato });
  const daImpressora = veio ? noPix : deHoje.total ? deHoje : parcelaDasImpressoras(impressoras);
  const id = planoId || (veio ? noPix.forma : null) || planoDoAviso(r)?.id;
  const planos = planosDaConta(r);
  const plano = planos.find(p => p.id === id) || planos[0];
  const comEncargo = !!encargo && (incluiEncargo ?? !depoisDoAviso(encargo.lancado_em));
  const comImpressora = daImpressora.total > 0 && (incluiImpressora ?? veio);
  const base = contrato ? Number(r.parcela_contrato)
    : precoPlano(plano, r?.produto, r?.aparelhos_extras, descontoDaLinha(r), quando);
  const valor = base + (comEncargo ? Number(encargo.valor) || 0 : 0) + (comImpressora ? daImpressora.total : 0);
  return {
    plano, valor: Math.round(valor * 100) / 100, incluiEncargo: comEncargo, incluiImpressora: comImpressora,
    // as impressoras que vieram NESTE Pix: só elas avançam uma parcela
    parcelas: comImpressora ? daImpressora.linhas.map(l => l.id) : [], impressora: daImpressora, quando,
  };
}

// ─────────────────────────────────────────────────────────────────────
//  Até quando a conta vai (24/12/2026, regras R3 e R4)
// ─────────────────────────────────────────────────────────────────────

export const somarDias = (iso, n) => { const [a, m, d] = iso.split('-').map(Number); return isoLocal(new Date(a, m - 1, d + n)); };
/** O primeiro "dia do contrato" DEPOIS de uma data (dia 31 em mês curto = o último). */
export function proximoDiaDoContrato(de, dia) {
  const doMes = somarMeses(de, 0, dia);
  return doMes > de ? doMes : somarMeses(`${de.slice(0, 7)}-01`, 1, dia);
}

/**
 * Até quando a conta vai com mais `dias`: { ate: 'AAAA-MM-DD', puladas, dia }.
 *
 * ⚠️ PARIDADE com _acesso_com_mais() (M71): quem grava é o banco, e esta é a
 * data que o painel mostra ANTES de confirmar. Os mesmos exemplos estão nas
 * provas da migração e no teste daqui.
 *
 * • Sem contrato: soma a partir do que ainda vale. O teste e a cortesia com data
 *   contam — quem pagava no teste perdia os dias que faltavam.
 * • Contrato, em 30, 60, 90…: conta em meses, no dia combinado. A parcela do dia
 *   10 paga no dia 19 vence de novo no dia 10.
 * • `puladas`: parcelas que continuam em aberto. Quem ficou meses sem pagar e
 *   paga UMA volta a ter acesso, então a data pula as que já passaram.
 * • A parcela paga vale pelo menos meio mês, mesmo com dias de graça no meio.
 * • Dia de graça soma os dias; só conta em meses com a conta em dia, no dia dela.
 */
export function acessoDepoisDe(r, dias, { pagou = true, agora = Date.now() } = {}) {
  const ms = (v) => (v ? new Date(v).getTime() : 0);
  const valendo = (v) => (ms(v) > agora ? ms(v) : 0);
  const pagante = (r?.regime || 'pagante') === 'pagante';
  const base = Math.max(ms(r?.assinatura_ate), valendo(r?.teste_ate), pagante ? 0 : valendo(r?.cortesia_ate));
  const diaDoContrato = Number(r?.contrato_dia) || 0;
  const noDia = () => base > agora && diaDoContrato && proximoDiaDoContrato(somarDias(isoLocal(new Date(base)), -1), diaDoContrato) === isoLocal(new Date(base));
  if (!temContrato(r) || !pagante || dias % 30 !== 0 || (!pagou && !noDia())) {
    return { ate: isoLocal(new Date(Math.max(base, agora) + dias * 86400000)), puladas: [], dia: r?.contrato_dia ?? null };
  }
  const hoje = isoLocal(new Date(agora));
  let ate = isoLocal(new Date(r.contrato_dia && base ? base : Math.max(base, agora)));
  const dia = diaDoContrato || Number(ate.slice(8));
  for (let i = 0; i < dias / 30; i++) ate = proximoDiaDoContrato(i ? ate : somarDias(ate, 14), dia);
  const puladas = [];
  while (pagou && somarDias(ate, TOLERANCIA_CONTRATO_DIAS) < hoje) { puladas.push(ate); ate = proximoDiaDoContrato(ate, dia); }
  return { ate, puladas, dia };
}

/**
 * O que falta cobrar do aparelho a mais posto no MEIO de um plano já pago
 * (regra R2): { meses, valor, desconto } ou null.
 *
 * O Pix que libera o aparelho é o 1º mês. No mensal o resto vem na próxima
 * cobrança; quem pagou o ano só ia pagar o 2º mês no ano seguinte, e os do meio
 * ninguém cobrava. `pagamentos` são os da conta: o desconto é o do último plano
 * pago (Termos: os mesmos descontos do semestral e do anual). O desconto
 * combinado da conta entra mês a mês, como no Pix do plano.
 */
export function faltaDoAparelho(r, pagamentos, { primeiroPago = true, agora = Date.now() } = {}) {
  if (temContrato(r) || (r?.regime || 'pagante') !== 'pagante') return null;
  const dias = r?.assinatura_ate ? diasAte(r.assinatura_ate, agora) : 0;
  if (dias < 60) return null; // a próxima cobrança já vem com ele
  const meses = Math.floor((dias - (primeiroPago ? 30 : 0)) / 30);
  const dePlano = (pagamentos || []).filter(p => Number(p.dias) > 0 && PLANOS.some(x => x.id === p.plano));
  const ultimo = dePlano.sort((a, b) => String(b.pago_em).localeCompare(String(a.pago_em)))[0];
  const desconto = PLANOS.find(p => p.id === ultimo?.plano)?.desconto || 0;
  const combinado = descontoDaLinha(r);
  let bruto = 0;
  for (let i = 0; i < meses; i++) {
    const nesse = new Date(`${somarMeses(isoLocal(new Date(agora)), i + (primeiroPago ? 1 : 0))}T12:00:00`).getTime();
    bruto += mensalCombinado(r?.produto, 1, combinado, nesse) - mensalCombinado(r?.produto, 0, combinado, nesse);
  }
  const valor = Math.round(bruto * (1 - desconto) * 100) / 100;
  return valor > 0 ? { meses, desconto, valor, cheio: Math.round(meses * ADICIONAL_APARELHO * 100) / 100 } : null;
}

/** Os vencimentos do contrato que passaram sem pagamento (no máximo os 12 do ano). */
export function parcelasVencidas(r, agora = Date.now()) {
  const vale = (v) => v && new Date(v).getTime() > agora;
  if (!temContrato(r) || (r.regime || 'pagante') !== 'pagante' || !r.assinatura_ate || vale(r.teste_ate)) return [];
  const hoje = isoLocal(new Date(agora));
  let d = isoLocal(new Date(r.assinatura_ate));
  const dia = Number(r.contrato_dia) || Number(d.slice(8));
  const lista = [];
  while (d < hoje && lista.length < 12) { lista.push(d); d = proximoDiaDoContrato(d, dia); }
  return lista;
}

/**
 * O que a conta ainda deve, para avisar antes de apagá-la (regra R7):
 * { total, linhas: [{ texto, valor }] }. `conta` traz as parcelas do contrato.
 */
export function dividaDaConta({ encargo, avulsas, impressoras, conta, agora } = {}) {
  const vencidas = parcelasVencidas(conta, agora);
  const linhas = [
    ...(vencidas.length ? [{ texto: `${plural(vencidas.length, 'parcela', 'parcelas')} do contrato, desde ${fmtData(vencidas[0])}`,
      valor: Math.round(vencidas.length * Number(conta.parcela_contrato) * 100) / 100 }] : []),
    ...(avulsas || []).map(a => ({ texto: a.descricao, valor: Number(a.valor) || 0 })),
    ...(impressoras || []).map(i => ({ texto: 'saldo da impressora', valor: saldoDaImpressora(i) })),
    ...(encargo ? [{ texto: 'juros de atraso', valor: Number(encargo.valor) || 0 }] : []),
  ].filter(l => l.valor > 0);
  return { linhas, total: Math.round(linhas.reduce((s, l) => s + l.valor, 0) * 100) / 100 };
}

/** O resumo do histórico guardado de uma conta apagada: { recebido, quantos, deve, divida }. `quando`: o dia em que foi apagada. */
export function resumoDoFinanceiro(f, quando) {
  const pagos = f?.pagamentos || [];
  const aberto = (x) => !x.quitado_em && !x.dispensado_em;
  const divida = dividaDaConta({
    conta: f, agora: quando ? new Date(quando).getTime() : undefined,
    avulsas: (f?.cobrancas || []).filter(aberto), impressoras: f?.impressoras,
    encargo: { valor: (f?.encargos || []).filter(aberto).reduce((s, e) => s + (Number(e.valor) || 0), 0) },
  });
  const recebido = pagos.reduce((s, p) => s + (Number(p.valor) || 0) + (Number(p.valor_extras) || 0), 0);
  return { quantos: pagos.length, recebido: Math.round(recebido * 100) / 100, deve: divida.total, divida };
}

/**
 * O aviso "Já paguei" como a fila e o cartão mostram: { aParte, texto, valor }.
 * `aParte`: o Pix foi de outra coisa, não do plano. Aí não há valor — quem sabe
 * quanto era é a lista de cobranças à parte do cliente.
 */
export function avisoDaConta(r, contas = {}) {
  if (!planoDoAviso(r)) return { aParte: true, texto: textoDoAviso(r), valor: null };
  const { plano, valor } = cobrancaDaConta(r, contas);
  return { aParte: false, texto: plano.label.toLowerCase(), valor };
}

/**
 * Os números do negócio.
 *
 * ⚠️ `mrr` É ESTIMATIVA, e o nome do campo não deixa isso claro sozinho — a
 * tela é obrigada a escrever "estimada". Ele sai do PREÇO DO PLANO de cada
 * conta ativa, não de pagamento registrado, porque nada no sistema guarda que
 * houve pagamento: ao liberar dias, o aviso é apagado e não fica registro
 * nenhum (ver a seção H da auditoria de 31/08/2026). Enquanto for assim, este
 * número responde "quanto deveria entrar", nunca "quanto entrou".
 */
export function numerosDoPainel(restaurantes, agora = Date.now()) {
  const n = { total: 0, pagantes: 0, teste: 0, aguardando: 0, vencidos: 0, bloqueados: 0, cortesia: 0, mrr: 0 };
  for (const r of restaurantes || []) {
    n.total++;
    const st = statusRestaurante(r, agora);
    if (st.tipo === 'bloqueado') { n.bloqueados++; continue; }
    // ⚠️ Conta contada à parte e FORA da receita: somar cortesia inflaria o
    // faturamento exatamente onde não há dinheiro nenhum entrando.
    if (st.tipo === 'cortesia') { n.cortesia++; continue; }
    // ⚠️ Com os aparelhos a mais pagos (M64): R$ 20 cada. (Até 24/11/2026
    // eram as unidades extras da M46, 1/3 do plano cada.)
    if (st.tipo === 'assinatura') {
      n.pagantes++;
      n.mrr += mesDaConta(r);
      continue;
    }
    if (st.tipo === 'teste') { n.teste++; continue; }
    if (st.tipo === 'aguardando') { n.aguardando++; continue; }
    // ⚠️ Contrato em atraso conta como VENCIDO no número do topo: o dinheiro
    // já venceu, e é o número que manda cobrar. O acesso aberto (tolerância)
    // é detalhe do cartão, não do placar.
    if (st.tipo === 'vencido' || st.tipo === 'atraso') n.vencidos++;
  }
  return n;
}

/**
 * O filtro da lista: situação comercial OU produto, somado com a busca.
 *
 * ⚠️ Situação e produto dividem o mesmo estado de propósito — são duas
 * maneiras de cortar a MESMA lista, e a tela nunca mostra as duas ativas ao
 * mesmo tempo. Dois estados independentes criariam combinações vazias
 * ("pagantes" + "etiquetas" sem nenhum) que a pessoa não pediu.
 */
export function passaNoFiltro(r, situacao, agora = Date.now()) {
  if (!situacao || situacao === 'todos') return true;
  if (situacao === 'etiquetas') return (r.produto || 'completo') === 'etiquetas';
  if (situacao === 'completo') return (r.produto || 'completo') === 'completo';
  const st = statusRestaurante(r, agora).tipo;
  if (situacao === 'pagantes') return st === 'assinatura';
  if (situacao === 'teste') return st === 'teste';
  if (situacao === 'aguardando') return st === 'aguardando';
  if (situacao === 'vencidos') return st === 'vencido' || st === 'atraso';
  if (situacao === 'bloqueados') return st === 'bloqueado';
  if (situacao === 'cortesia') return st === 'cortesia';
  return true;
}

// ─────────────────────────────────────────────────────────────────────
//  Presença (M58): o sinalzinho de "em uso agora" do cartão
//
//  `linha` é o que `presenca_dos_restaurantes` devolve para a conta:
//  { agora, quem, ultimo } — ou nada, para quem nunca deu sinal (conta que
//  ainda não abriu o app depois da M58).
//
//  ⚠️ O "agora" vem do BANCO (sinal nos últimos 5 minutos pelo relógio
//  dele). Aqui só se escreve o texto: o relógio do computador do dono
//  adiantado ou atrasado não acende nem apaga ninguém.
// ─────────────────────────────────────────────────────────────────────
export function situacaoPresenca(linha, agora = Date.now()) {
  if (!linha || !linha.ultimo) return { online: false, texto: 'ainda não abriu o app', quem: [] };
  const n = Number(linha.agora) || 0;
  const quem = (linha.quem || []).filter(Boolean);
  if (n > 0) {
    return { online: true, quem, texto: n === 1 ? 'em uso agora' : `em uso agora · ${n} pessoas` };
  }
  const min = Math.max(1, Math.round((agora - new Date(linha.ultimo).getTime()) / 60000));
  let ha;
  if (min < 60) ha = `${min} min`;
  else if (min < 48 * 60) ha = `${Math.round(min / 60)} h`;
  else ha = `${Math.round(min / 1440)} dias`;
  return { online: false, quem: [], texto: `visto há ${ha}` };
}

/** Quantas contas têm alguém usando agora. */
export const contasEmUso = (presenca) =>
  Object.values(presenca || {}).filter(l => (Number(l?.agora) || 0) > 0).length;

// ── "O que fizemos aqui" (admin_log, M39) ────────────────────────────
// ⚠️ O gatilho do banco grava o nome da coluna e o valor cru, e a tela mostrava
// assim mesmo: "assinatura_ate: 2026-11-25T19:41:02.079Z → …" (22/12/2026).
// Quem lê isto está com o cliente no telefone.
const COISAS = {
  restaurantes: 'conta', documentos: 'dados do cliente', feedback: 'mensagem', impressoras_vendidas: 'impressora',
  encargos: 'juros de atraso', cobrancas_avulsas: 'cobrança à parte', unidades: 'unidade', 'auth.users': 'login',
};
const VERBOS = { INSERT: 'Lançou', UPDATE: 'Mudou', DELETE: 'Apagou', COPIA: 'Baixou a cópia' };
const CAMPOS = {
  assinatura_ate: 'assinatura até', teste_ate: 'teste até', cortesia_ate: 'cortesia até', regime: 'cobrança', regime_motivo: 'motivo',
  produto: 'plano', produto_teste: 'plano emprestado', produto_teste_ate: 'emprestado até', bloqueado: 'suspensa', ativo: 'ativa',
  parcela_contrato: 'parcela do contrato', contrato_dia: 'dia do vencimento', desconto_tipo: 'tipo do desconto', desconto_valor: 'desconto', desconto_ate: 'desconto até',
  desconto_motivo: 'motivo do desconto', aparelhos_extras: 'aparelhos a mais', max_usuarios: 'limite de logins',
  aviso_pagamento_em: 'aviso de pagamento', aviso_pagamento_plano: 'plano avisado', aviso_pagamento_nome: 'quem pagou',
  nome: 'nome', cnpj: 'CNPJ', whatsapp: 'WhatsApp', cidade: 'cidade', uf: 'UF', apelido: 'apelido', email: 'e-mail',
  forma: 'forma de pagamento', parcelas: 'parcelas', parcelas_pagas: 'parcelas pagas', valor_parcela: 'valor da parcela',
  inicio: 'início', observacao: 'observação', saldo_cobrado_em: 'saldo cobrado em', removida_em: 'removida em',
  pix_proprio: 'Pix próprio', avisado_em: 'aviso de pagamento', avisado_por: 'quem pagou',
  dados: 'conteúdo', versao: 'versão', encargo: 'juros',
};
// carimbo de quem gravou: repete a linha de cima
const SEM_INTERESSE = new Set(['atualizado_em', 'atualizado_por', 'etiquetas_impressas']);
const EM_REAIS = new Set(['parcela_contrato', 'valor_parcela']);

function valorLegivel(campo, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (typeof v === 'object') return '(conteúdo)';
  if (campo === 'produto' || campo === 'produto_teste') return produtoDe({ produto: v }).label;
  if (campo === 'regime') return rotuloRegime(v) || 'Pagante';
  if (EM_REAIS.has(campo)) return `R$ ${fmtPreco(v)}`;
  if (typeof v === 'number') return fmtNum(v);
  const texto = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return fmtDataDoBanco(texto);
  if (/^\d{4}-\d{2}-\d{2}T/.test(texto)) {
    const hora = new Date(texto).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return campo.endsWith('_ate') ? fmtDataDoBanco(texto) : `${fmtDataDoBanco(texto)} ${hora}`;
  }
  return texto;
}

/** Uma linha do registro, em português: { titulo, linhas: [{ campo, de, para }] }. */
export function linhaDoRegistro(l) {
  const coisa = COISAS[l?.tabela] || l?.tabela || 'registro';
  const linhas = [];
  for (const [campo, v] of Object.entries(l?.mudancas || {})) {
    if (SEM_INTERESSE.has(campo)) continue;
    const rotulo = CAMPOS[campo] || campo;
    if (v && typeof v === 'object' && 'para' in v) {
      const conteudo = [v.de, v.para].some(x => x && typeof x === 'object');
      linhas.push(conteudo ? { campo: rotulo, de: null, para: 'trocado' }
        : { campo: rotulo, de: v.de == null ? null : valorLegivel(campo, v.de), para: valorLegivel(campo, v.para) });
    } else if (campo !== 'chave' && v != null) {
      linhas.push({ campo: rotulo, de: null, para: valorLegivel(campo, v) });
    }
    // `chave` só marca o que era (o tipo da mensagem, a chave do documento)
  }
  return { titulo: `${VERBOS[l?.acao] || 'Mexeu em'}: ${coisa}`, linhas };
}
