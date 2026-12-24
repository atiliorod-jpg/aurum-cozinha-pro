// =====================================================================
//  A SUBIDA DA FILA (22/12/2026, auditoria: sync-1, 2 e 8)
//
//  Uma subida por vez, um item por vez, na ordem em que as coisas foram
//  feitas. Mora fora do React para ter teste com um servidor de mentira que
//  cai, demora e volta — é a parte do app que mais custa caro quando erra.
//
//  ⚠️ O QUE CADA REGRA EVITA:
//   • relê a fila ANTES de cada item: o que a pessoa apagou ou desfez enquanto
//     a fila subia não sobe mais (ia assim mesmo, da cópia tirada no começo);
//   • confere a CONTA antes de cada item: saiu e entrou outra casa no meio da
//     subida → para. As etiquetas de uma iam parar no restaurante da outra;
//   • o pedido NÃO CHEGOU (sem internet, servidor fora) → para e não conta
//     como tentativa. Só a recusa do banco conta (8 e o item para de tentar);
//   • o banco TROPEÇOU (500)? Conta, mas segura a fila nas primeiras vezes, para
//     o que veio depois não passar na frente (ver seguraAFila em utils/outbox);
//   • o item sai daqui com a marca `_semResposta`, posta ANTES de mandar, e só
//     a resposta do banco a tira. Ficou marcado (a rede caiu, o app fechou no
//     meio)? Ele PODE ter chegado: quem o apaga daqui manda apagar lá também, e
//     o "0 gravados" do reenvio quer dizer que já estava lá;
//   • cada resultado é gravado na hora, item a item: fechar o app no meio não
//     manda tudo de novo nem perde o que entrou depois.
// =====================================================================

import { outboxGet, outboxMudar, outboxGarantirUids } from './cache';
import { registrarFalha, naoChegou, seguraAFila } from '../utils/outbox';

// Prazo de um item. Rede ruim deixa o pedido pendurado por minutos; passou
// disso, vale como "não chegou" — mandar de novo não duplica (o código de cada
// coisa vem do aparelho).
export const PRAZO_POR_ITEM_MS = 45_000;

/** O resultado de um pedido ao Supabase, do jeito que a subida entende. */
export function doServidor({ data = null, error = null, status } = {}) {
  if (!error) return { fim: 'ok', data };
  return { fim: naoChegou(error, status) ? 'naoChegou' : 'falhou', error, status };
}

// ⚠️ SÓ O QUE É FRASE PARA GENTE vai para a tela: a nossa e a do `raise exception`
// das funções do banco (P0001). "new row violates row-level security…" não.
export const motivoLegivel = (erro) => (erro?.message && (!erro.code || erro.code === 'P0001') ? erro.message : undefined);

// Quem está esperando a resposta de UM item (o desperdício mostra na tela se
// foi aceito). A subida responde; ninguém esperando, a resposta some.
const esperas = new Map(); // _uid → [função]
const responder = (uid, res) => {
  const lista = esperas.get(uid);
  if (!lista) return false;
  esperas.delete(uid);
  lista.forEach(f => f(res));
  return true;
};

/**
 * Espera o item da fila ter resposta, até `prazoMs`. Devolve o resultado
 * ({ fim, data, error }) ou null se não deu tempo — ele continua na fila, e a
 * má notícia que vier depois aparece como aviso.
 * ⚠️ POUCO TEMPO, de propósito: com Wi-Fi e sem internet, cada pedido fica
 * pendurado, e a pessoa está com a mão suja esperando o botão.
 */
export function esperarEnvio(uid, prazoMs = 4000) {
  return new Promise((pronto) => {
    const relogio = setTimeout(() => {
      esperas.set(uid, (esperas.get(uid) || []).filter(f => f !== acabou));
      if (!esperas.get(uid).length) esperas.delete(uid);
      pronto(null);
    }, prazoMs);
    const acabou = (res) => { clearTimeout(relogio); pronto(res); };
    esperas.set(uid, [...(esperas.get(uid) || []), acabou]);
  });
}

/**
 * @param conta   () => { rid, dono } | null — de quem é a fila AGORA. null = não
 *                manda nada (demonstração, suporte só de leitura, ninguém logado).
 * @param semRede () => o aparelho sabe que está sem rede: nem tenta
 * @param enviar  (item, { rid, dono }) => { fim, uids?, data?, error?, status?, aviso? }
 *    fim: 'ok'        subiu: sai da fila
 *         'recusado'  o banco não aceita nunca, e quem enviou já desfez aqui: sai
 *         'falhou'    recusado: conta uma tentativa
 *         'espera'    ainda não é a hora (outra pessoa, Administração fechada,
 *                     conta sem liberação): não conta como tentativa
 *         'naoChegou' sem resposta do banco: para a subida
 *    naoSaiu: com 'naoChegou', o pedido nem saiu do aparelho (não há dúvida)
 *    uids: os itens que foram juntos (as mudanças de um mesmo documento)
 *    versao: com 'falhou' num documento, a versão do servidor quando ele recusou
 *    ficam: os códigos das linhas que o banco não gravou (M70): o resto do lote
 *           já está lá, e só elas continuam no item
 *    definitivo: com 'falhou', não adianta tentar de novo (a data não vai mudar)
 *    aviso: o que dizer à pessoa, se ninguém estiver esperando a resposta
 * @param aoDesistir (item) => o item gastou as tentativas
 * @param aoAvisar   (texto) =>
 * @param aoParar    ({ fim, enviados, rid }) => fim: 'fim' | 'naoChegou' | 'tropecou' | 'conta'
 */
export function criarFilaDeEnvio({
  conta, enviar, semRede = () => false, aoDesistir = () => {}, aoAvisar = () => {}, aoParar = () => {}, prazoMs = PRAZO_POR_ITEM_MS,
}) {
  let vez = null; // a subida em andamento

  const comPrazo = (promessa) => {
    let relogio;
    return Promise.race([
      Promise.resolve(promessa).finally(() => clearTimeout(relogio)),
      new Promise((pronto) => {
        relogio = setTimeout(() => pronto({ fim: 'naoChegou', error: { message: 'O servidor não respondeu a tempo.' }, status: 0 }), prazoMs);
      }),
    ]);
  };

  const mesmaConta = (v) => {
    const c = conta();
    return !!c && c.rid === v.rid && c.dono === v.dono;
  };

  // `sim`: pode ter chegado ao banco (ver _semResposta no topo do arquivo)
  const marcarDuvida = (rid, uids, sim) => outboxMudar(rid, fila => {
    const muda = (i) => uids.has(i._uid) && !!i._semResposta !== sim;
    return fila.some(muda) ? fila.map(i => (muda(i) ? { ...i, _semResposta: sim || undefined } : i)) : fila;
  });

  // o banco gravou uma parte do lote (M70): no item ficam só as linhas recusadas
  const soAsQueFicam = (i, { ficam }) => (ficam && i.payload?.itens
    ? { ...i, payload: { ...i.payload, itens: i.payload.itens.filter(l => ficam.includes(l.id)) } } : i);

  // ⚠️ quem espera resposta fica sabendo já: "guardado, vai sozinho"
  const semResposta = (v, res, fim = 'naoChegou') => { outboxGet(v.rid).forEach(i => responder(i._uid, res)); return fim; };

  async function rodada(v, soNovos) {
    const tentados = new Set();
    for (;;) {
      if (!mesmaConta(v)) return 'conta';
      const item = outboxGet(v.rid).find(i => !i._morto && !tentados.has(i._uid) && !(soNovos && i._tentativas && !seguraAFila(i)));
      if (!item) return 'fim';
      if (semRede()) return semResposta(v, { fim: 'naoChegou', error: { message: 'Sem internet.' }, status: 0 });
      const este = new Set([item._uid]);
      v.noCaminho = este;
      marcarDuvida(v.rid, este, true);
      let res;
      // `item` é o de antes da marca: quem envia vê só a dúvida das outras vezes
      try { res = await comPrazo(enviar(item, v)); } catch (e) { res = doServidor({ error: e || { message: 'erro' } }); }
      v.noCaminho = new Set();
      const uids = new Set(res.uids?.length ? res.uids : [item._uid]);
      uids.add(item._uid).forEach(u => tentados.add(u));
      const semDuvida = res.fim === 'falhou' || res.fim === 'espera' || !!res.naoSaiu;
      if (semDuvida && !item._semResposta) marcarDuvida(v.rid, este, false);
      if (res.fim === 'naoChegou') {
        if (!res.naoSaiu) marcarDuvida(v.rid, uids, true);
        return semResposta(v, res);
      }
      if (res.fim === 'ok' || res.fim === 'recusado') {
        outboxMudar(v.rid, fila => (fila.some(i => uids.has(i._uid)) ? fila.filter(i => !uids.has(i._uid)) : fila));
        v.enviados += 1;
      } else if (res.fim === 'falhou') {
        outboxMudar(v.rid, fila => fila.map(i => {
          if (!uids.has(i._uid)) return i;
          let falhou = registrarFalha({ ...soAsQueFicam(i, res), _ultimoErro: res.error?.message || 'erro', _motivo: motivoLegivel(res.error), _status: res.status ?? null, _versao: res.versao });
          if (res.definitivo) falhou = { ...falhou, _morto: true };
          if (falhou._morto && !i._morto) aoDesistir(falhou);
          return falhou;
        }));
        if (outboxGet(v.rid).some(i => uids.has(i._uid) && seguraAFila(i))) return semResposta(v, res, 'tropecou');
      } else if (res.fim === 'espera') {
        // o porquê da espera fica no item: "Sua conta" mostra
        const motivo = motivoLegivel(res.error);
        const muda = (i) => uids.has(i._uid) && (!!res.ficam || i._motivo !== motivo);
        outboxMudar(v.rid, fila => (fila.some(muda) ? fila.map(i => (muda(i) ? { ...soAsQueFicam(i, res), _motivo: motivo } : i)) : fila));
      }
      const alguemEsperava = [...uids].map(u => responder(u, res)).some(Boolean);
      if (res.aviso && !alguemEsperava) aoAvisar(res.aviso);
    }
  }

  /**
   * Pede uma subida. `completa` tenta também o que já foi recusado antes (ao
   * abrir, na volta da internet, no "Tentar de novo"); sem ela, só o que
   * entrou agora. Já tem uma andando? Ela mesma leva.
   */
  function pedir({ completa = false } = {}) {
    if (vez && mesmaConta(vez)) {
      vez.pedido = completa ? 'completa' : (vez.pedido || 'novos');
      return vez.promessa;
    }
    const c = conta();
    if (!c) return Promise.resolve('conta');
    const v = { rid: c.rid, dono: c.dono, noCaminho: new Set(), pedido: null, enviados: 0, promessa: null };
    vez = v;
    v.promessa = (async () => {
      let fim;
      try {
        // um respiro: o que a pessoa fez no mesmo toque (duas listas de uma
        // vez, por exemplo) entra na fila antes de a subida olhar
        await null;
        outboxGarantirUids(v.rid);
        let so = !completa;
        for (;;) {
          v.pedido = null;
          fim = await rodada(v, so);
          // parou no meio: só um pedido completo (a rede voltou, por exemplo) repete
          if (fim === 'conta' || !v.pedido || (fim !== 'fim' && v.pedido !== 'completa')) break;
          so = v.pedido !== 'completa';
        }
      } finally { if (vez === v) vez = null; }
      aoParar({ fim, enviados: v.enviados, rid: v.rid });
      return fim;
    })();
    return v.promessa;
  }

  return {
    pedir,
    /** O item está sendo mandado agora? (tirar da fila já não o segura) */
    noCaminho: (uid) => !!vez && vez.noCaminho.has(uid),
  };
}

/**
 * O servidor não respondeu: tenta de novo sozinho, cada vez mais espaçado.
 * ⚠️ Não dá para esperar só o aviso 'online' do navegador: quando quem caiu foi
 * o SERVIDOR (manutenção, projeto pausado), a internet nunca saiu, o aviso não
 * vem, e a fila ficava parada até alguém fechar e abrir o app.
 */
export function criarNovaTentativa({ tentar, esperasMs = [30_000, 60_000, 120_000, 300_000] }) {
  let relogio = null;
  let vezes = 0;
  const parar = () => { clearTimeout(relogio); relogio = null; };
  return {
    agendar() {
      if (relogio) return;
      const ms = esperasMs[Math.min(vezes, esperasMs.length - 1)];
      vezes += 1;
      relogio = setTimeout(() => { relogio = null; tentar(); }, ms);
    },
    deuCerto() { parar(); vezes = 0; },
    parar,
  };
}
