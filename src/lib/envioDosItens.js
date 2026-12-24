// =====================================================================
//  COMO CADA ITEM DA FILA VAI PARA O BANCO (saiu do AppContext em 22/12/2026)
//
//  Quem decide a ordem, o prazo e o que fazer com cada resposta é a subida
//  (filaDeEnvio.js). Aqui mora só o pedido de cada tipo e o que a resposta dele
//  quer dizer: subiu, não chegou, foi recusado, ainda não é a hora.
//
//  ⚠️ TUDO AQUI PODE SER MANDADO DUAS VEZES (a resposta se perdeu no caminho) e
//  não duplica: o código de cada coisa nasce no aparelho e o banco ignora o
//  repetido, até na trilha de ações (desde a M70, 24/12/2026).
// =====================================================================

import { doServidor } from './filaDeEnvio';
import { outboxGet } from './cache';
import { ehErroDefinitivo, tropecou } from '../utils/outbox';
import { ehMudancaDePrefs } from '../utils/prefsDaConta';
import { ehMudancaDeDoc, esperaAAdministracao, recusouPelaAdministracao } from '../utils/docsNaFila';
import { horaDaLimpeza } from '../utils/registrosNaTela';
import { ehChaveImpressas, cozinhaDaChaveImpressas, emLotes } from '../utils/etiquetasLinhas';

// ⚠️ RECUSA DO QUE ACABOU DE SER FEITO desfaz na tela e conta o porquê: a
// pessoa ainda está ali para corrigir. O que foi feito sem internet, horas
// atrás, NÃO é desfeito pelas costas dela: fica na fila, com o aviso vermelho.
const ACABOU_DE_FAZER_MS = 60_000;
const acabouDeFazer = (item) => !item._tentativas && Date.now() - (item._enfileiradoEm || 0) < ACABOU_DE_FAZER_MS;

const falhou = (mensagem) => ({ fim: 'falhou', error: { message: mensagem } });

// ⚠️ O BANCO DIZ O QUE NÃO GRAVOU E POR QUÊ (M70). Antes vinha só a conta de
// quantos gravaram: zero podia ser "já estava aqui" ou "a conta está sem
// liberação", e o app adivinhava. O repetido não vem na lista: já está lá.
//  • sem liberação ESPERA na fila, sem gastar tentativa: renovou, sobe sozinho;
//  • data ou dado que o banco não aceita não vai passar nunca: para na hora, com
//    o motivo na Administração, em vez de insistir oito vezes.
const MOTIVOS = {
  sem_liberacao: 'A conta está sem liberação. Vai subir quando ela for renovada.',
  data: 'A data está fora do prazo aceito. Confira a data e a hora deste aparelho.',
  dados: 'Alguma informação não foi aceita.',
};
function comRecusas(res) {
  const recusados = (res.fim === 'ok' && res.data?.recusados) || [];
  if (!recusados.length) return res;
  const espera = recusados.some(r => r.motivo === 'sem_liberacao');
  const mensagem = espera ? MOTIVOS.sem_liberacao : MOTIVOS[recusados[0].motivo] || MOTIVOS.dados;
  return { fim: espera ? 'espera' : 'falhou', definitivo: !espera, ficam: recusados.map(r => r.id), error: { message: mensagem }, status: 200 };
}

/**
 * @param administracaoAberta () => a Administração está aberta neste aparelho?
 * @param subirDocumento      (rid, chave) => resultado, com os `uids` que foram
 *                            juntos (todas as mudanças daquele documento)
 * @param recusarBaixa        (rid, local, motivo) => texto: desfaz na tela a baixa que o banco não aceitou
 * @param refazerBaixa        (rid, local) => devolve à tela a baixa que não pôde ser desfeita
 * @param recusarRegistro     (rid, linha, mensagem) => tira da tela o lançamento que o banco não aceita
 * @param aoConfirmar         (item, { rid, dono }) => o banco tem
 */
export function criarEnvio({
  supabase, administracaoAberta, subirDocumento, recusarBaixa, refazerBaixa, recusarRegistro, aoConfirmar = () => {},
}) {
  // ⚠️ ITEM ANTIGO DA FILA (antes da M49): a lista de impressas inteira, como
  // documento. Não se grava mais o documento — as etiquetas dele viram linhas.
  const absorverImpressas = async (item) => {
    const cozinha = cozinhaDaChaveImpressas(item.payload.chave);
    const itens = (Array.isArray(item.payload.dados) ? item.payload.dados : []).filter(e => e && e.id).map(e => ({ ...e, cozinha }));
    for (const lote of emLotes(itens)) {
      const { ficam: _linhas, ...res } = comRecusas(doServidor(await supabase.rpc('enviar_etiquetas', { p_itens: lote })));
      // linha estragada da lista antiga não segura as outras
      if (res.fim !== 'ok' && !res.definitivo) return res;
    }
    return { fim: 'ok' };
  };

  const POR_TIPO = {
    'registro/insert': async (item, { rid }) => {
      // ⚠️ JÁ ESTÁ LÁ? FICA COMO ESTÁ (23/12/2026). A resposta da primeira vez se
      // perdeu e, antes de o reenvio chegar, o gerente apagou o lançamento no
      // computador: gravar por cima o trazia de volta. Só o Desfazer (`volta`)
      // regrava — ali é para voltar mesmo.
      const res = doServidor(await supabase.from('registros').upsert(item.payload, { ignoreDuplicates: !item.volta }));
      // ⚠️ Tipo de estoque que o banco não conhece, coluna que não existe:
      // NUNCA passa. Foi assim que o Estoque Seco passou semanas gravando só no
      // tablet, com a tela dizendo "salvo". Mentir sobre sucesso é pior que erro.
      if (res.fim === 'falhou' && ehErroDefinitivo(res.error?.message) && acabouDeFazer(item)) {
        recusarRegistro(rid, item.payload, res.error.message);
        return { ...res, fim: 'recusado' };
      }
      return res;
    },
    'registro/delete': async (item, { rid }) => doServidor(await supabase.from('registros').update({ deleted: true })
      .eq('restaurante_id', rid).eq('id', item.payload.id)),
    // Os tipos vão no PAYLOAD: a subida acontece depois, possivelmente com
    // outra cozinha aberta. Sem isso, "apagar tudo" feito sem internet no Seco
    // varria a Produção inteira na volta.
    // ⚠️ E SÓ O QUE EXISTIA NA HORA DO GESTO (23/12/2026): sem internet, a limpeza
    // chegava horas depois e levava o que a cozinha tinha lançado nesse meio-tempo.
    'clearAll/clearAll': async (item, { rid }) => {
      const pedido = supabase.from('registros').update({ deleted: true })
        .eq('restaurante_id', rid).in('tipo', item.payload?.tipos?.length ? item.payload.tipos : ['__nenhum__']);
      // indo na hora, apaga tudo: o relógio de outro aparelho pode estar adiantado
      const naHora = !item._tentativas && !item._semResposta && Date.now() - (item._enfileiradoEm || 0) < 10_000;
      const ate = horaDaLimpeza(item);
      return doServidor(await (naHora || ate === Infinity ? pedido : pedido.lte('ts', ate)));
    },

    'etiquetas/rpc': async (item) => comRecusas(doServidor(await supabase.rpc('enviar_etiquetas', { p_itens: item.payload?.itens || [] }))),
    // relatório de etiquetas (M43)
    'impressao/rpc': async (item) => comRecusas(doServidor(await supabase.rpc('enviar_impressoes', { p_itens: item.payload?.itens || [] }))),

    // baixa pela etiqueta (M59): o banco confere e grava lançamento e contador
    // juntos. Recusou (outro aparelho levou a última embalagem) → desfaz aqui.
    'baixaEtiqueta/rpc': async (item, { rid }) => {
      const { args, local } = item.payload || {};
      const r = await supabase.rpc('baixar_etiqueta', args || {});
      const res = doServidor(r);
      if (res.fim === 'falhou' && (r.error.code === 'P0001' || ehErroDefinitivo(r.error.message)) && acabouDeFazer(item)) {
        return { ...res, fim: 'recusado', aviso: recusarBaixa(rid, local, r.error.message) };
      }
      if (res.fim !== 'ok' || r.data?.ok !== false) return res;
      if (r.data.motivo === 'nao_encontrada') return falhou('a etiqueta ainda não chegou ao banco');
      return { fim: 'recusado', aviso: recusarBaixa(rid, local, r.data.motivo) };
    },
    'desfazerBaixa/rpc': async (item, { rid }) => {
      const r = await supabase.rpc('desfazer_baixa', { p_baixa: item.payload?.p_baixa });
      if (r.error || r.data?.ok !== false) return doServidor(r);
      if (r.data.motivo === 'antiga') {
        refazerBaixa(rid, item.payload?.local);
        return { fim: 'recusado', aviso: 'Passaram mais de 24 horas: corrija esta baixa pelo Histórico.' };
      }
      // não encontrada: a baixa foi recusada antes de chegar — nada a desfazer
      return { fim: 'ok' };
    },

    // desperdício (M65), com a hora em que foi feito
    'descarte/rpc': async (item) => {
      const res = comRecusas(doServidor(await supabase.rpc('enviar_descartes', { p_itens: item.payload?.itens || [] })));
      // ⚠️ O BANCO TROPEÇOU NÃO É "NÃO ACEITOU" (23/12/2026): a tela já tinha dito
      // "guardado neste aparelho", e o registro saía da fila por uma demora do banco
      return res.fim === 'falhou' && !tropecou(res.status) && acabouDeFazer(item)
        ? { ...res, fim: 'recusado', aviso: 'O registro do desperdício não foi aceito.' } : res;
    },
    // ⚠️ o "Alterar" (M66) vale 15 minutos, contados da hora em que a pessoa
    // alterou (`feito_em`, M70): sem internet ele chega tarde e vale. O que o
    // banco recusa não passa nunca, e tentar 8 vezes só escondia a má notícia.
    'descarte/alterar': async (item, { rid }) => {
      const a = item.payload || {};
      const res = doServidor(await supabase.rpc('alterar_meu_descarte', {
        p_id: a.id, p_item_id: a.item_id ?? null, p_item_nome: a.item_nome,
        p_quantidade: a.quantidade, p_unidade: a.unidade, p_motivo: a.motivo, p_feito_em: a.feito_em ?? null,
      }));
      if (res.fim !== 'falhou' || res.error?.code !== 'P0001') return res;
      // o registro em si ainda está na fila: a alteração espera por ele
      const semRegistro = outboxGet(rid).some(i => i.kind === 'descarte' && i.op === 'rpc' && (i.payload?.itens || []).some(l => l.id === a.id));
      return semRegistro ? res
        : { ...res, fim: 'recusado', aviso: `A alteração do desperdício de ${a.item_nome || 'um item'} não foi aceita. ${res.error.message}` };
    },

    // ⚠️ a trilha é assinada pelo banco com quem estiver logado AGORA: a ação de
    // OUTRA pessoa (saiu sem internet) espera ela voltar
    'auditoria/rpc': async (item, { dono }) => {
      if (item._usuario && item._usuario !== dono) return { fim: 'espera' };
      return doServidor(await supabase.rpc('registrar_auditoria', {
        p_acao: item.payload?.acao, p_detalhe: item.payload?.detalhe ?? null, p_codigo: item.payload?.local ?? null,
        p_ha_segundos: item._enfileiradoEm ? Math.max(0, Math.round((Date.now() - item._enfileiradoEm) / 1000)) : null,
      }));
    },
  };

  // ⚠️ "SEM PERMISSÃO" PODE SER A CONTA SEM LIBERAÇÃO (M70): lançamento e
  // cadastro o banco recusa pela regra da tabela, sem dizer qual. Pergunta: se
  // for isso, espera na fila com o motivo, em vez de morrer na oitava tentativa.
  const semLiberacao = async (res, rid) => {
    if (res.fim !== 'falhou' || !['42501', 'P0001'].includes(res.error?.code)) return false;
    const { data } = await supabase.rpc('restaurante_pode_escrever', { rid });
    return data === false;
  };

  return async function enviar(item, conta) {
    // ⚠️ O PEDIDO VAI COM O LOGIN QUE O SUPABASE TEM AGORA, e não com o que a
    // tela mostra: outra aba entrou em outra casa, ou o login venceu e sem
    // internet ninguém o renovou. Não é o dono desta fila → não manda.
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user?.id !== conta.dono) return { fim: 'naoChegou', naoSaiu: true, error: { message: 'O login deste aparelho ainda não foi renovado.' }, status: 0 };

    const prefs = ehMudancaDePrefs(item);
    if (prefs || ehMudancaDeDoc(item)) {
      const chave = prefs ? 'prefs' : item.payload.chave;
      const res = await subirDocumento(conta.rid, chave);
      // custos, estoques, permissões e os ajustes da casa: o banco só aceita com
      // a Administração aberta. Fechou antes de subir → espera ela abrir de novo.
      const daAdm = esperaAAdministracao(chave) || recusouPelaAdministracao(res.error);
      if (await semLiberacao(res, conta.rid)) return { ...res, fim: 'espera', error: { message: MOTIVOS.sem_liberacao } };
      return res.fim === 'falhou' && daAdm && !administracaoAberta()
        ? { ...res, fim: 'espera', error: { message: 'Sobe quando a Administração for aberta neste aparelho.' } } : res;
    }
    const mandar = item.kind === 'doc' && ehChaveImpressas(item.payload?.chave) ? absorverImpressas : POR_TIPO[`${item.kind}/${item.op}`];
    // item que esta versão não conhece: fica (não some calado)
    if (!mandar) return falhou(`item desconhecido: ${item.kind}/${item.op}`);
    const res = await mandar(item, conta);
    if (res.fim === 'ok') aoConfirmar(item, conta);
    return await semLiberacao(res, conta.rid) ? { ...res, fim: 'espera', error: { message: MOTIVOS.sem_liberacao } } : res;
  };
}
