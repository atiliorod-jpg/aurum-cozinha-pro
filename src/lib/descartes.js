// =====================================================================
//  REGISTRO DE DESPERDÍCIO — o banco (M65) e a fila sem internet
//
//  Registrar: entra na MESMA fila do app (outbox, kind 'descarte') e a tela
//  espera alguns segundos a resposta do banco. Sem internet, fica na fila e
//  sobe sozinho quando a conexão volta — com a hora em que foi feito, e sem
//  duplicar (o id vem do aparelho).
//  Ler, corrigir e apagar: só com a Administração aberta (o banco confere).
//  ⚠️ NA DEMONSTRAÇÃO não há banco: tudo fica no aparelho, numa chave
//  `pe::demo::` — que o "Sair da demo" já apaga.
// =====================================================================
import { supabase } from './supabase';
import { outboxAdd } from './cache';
import { esperarEnvio, motivoLegivel } from './filaDeEnvio';
import { buscarTodas } from './paginar';
import { addDias } from '../utils/datas';
import { ehFalhaDeRede, textoDoErro } from '../utils/conexao';
import { MAX_DIAS_DO_PERIODO, relogioDeRecife } from '../utils/desperdicio';
import { descartesDeExemplo } from '../data/demoExemplos';

const CHAVE_DEMO = 'pe::demo::descartes';
// ⚠️ Enquanto o visitante não mexe, valem os dias de exemplo (31/12/2026). O
// primeiro registro, correção ou exclusão grava a lista toda, já com eles.
// Menos 5 h: até o turno da manhã, "hoje" ainda é o dia de trabalho de ontem.
const lerDemo = () => {
  try {
    const gravado = localStorage.getItem(CHAVE_DEMO);
    return gravado ? JSON.parse(gravado) || [] : descartesDeExemplo(relogioDeRecife(Date.now() - 5 * 3600000).dia);
  } catch { return []; }
};
const gravarDemo = (l) => { try { localStorage.setItem(CHAVE_DEMO, JSON.stringify(l)); } catch { /* sem storage */ } };

export const novoIdDeDescarte = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const n = Math.floor(Math.random() * 16);
    return (c === 'x' ? n : ((n % 4) + 8)).toString(16);
  }));

/**
 * Registra um descarte. `linha` = { id, quando, turno, item_id, item_nome,
 * quantidade, unidade, motivo, responsavel }. Devolve { enviado: true },
 * { enviado: false } (ficou na fila, vai sozinho depois) ou
 * { enviado: false, recusado: true } (o banco não aceitou, e nada fica na fila).
 * `motivo`: o porquê, quando o banco disse (M70) — relógio do aparelho muito
 * atrasado, ou a conta sem liberação (essa fica na fila até renovar).
 */
export async function registrarDescarte({ rid, demo }, linha) {
  if (demo) {
    // o dia e a hora como o banco os gravaria
    gravarDemo([{ ...linha, ...relogioDeRecife(linha.quando), editado_em: null, original: null }, ...lerDemo()]);
    return { enviado: true };
  }
  const res = await esperarEnvio(outboxAdd(rid, { kind: 'descarte', op: 'rpc', payload: { itens: [linha] } }));
  if (res?.fim === 'recusado') return { enviado: false, recusado: true, motivo: motivoLegivel(res.error) };
  return res?.fim === 'espera' ? { enviado: false, motivo: res.error?.message } : { enviado: res?.fim === 'ok' };
}

/**
 * O "ALTERAR" DE QUEM ACABOU DE REGISTRAR (24/11/2026, pedido do dono, M66):
 * anotou errado, corrige ali mesmo, sem a senha da Administração. O banco só
 * deixa no registro feito NESTE aparelho, nos primeiros 15 minutos e enquanto
 * a Administração não corrigiu; guarda como estava e marca "Alterado na hora".
 * `a` = { id, item_id, item_nome, quantidade, unidade, motivo, feito_em }.
 * `feito_em`: a hora desta alteração, pelo mesmo relógio que marcou o registro —
 * sem internet ela chega depois dos 15 minutos, e é por essa hora que vale (M70).
 * ⚠️ SEM INTERNET: a alteração entra na MESMA fila, DEPOIS do registro — a
 * fila sobe em ordem, então o registro chega primeiro e a alteração em seguida.
 * Devolve { enviado }; erro do banco (passou o tempo...) vira exceção.
 */
export async function alterarMeuDescarte({ rid, demo }, a) {
  const campos = { item_id: a.item_id || null, item_nome: a.item_nome, quantidade: a.quantidade, unidade: a.unidade, motivo: a.motivo };
  if (demo) {
    gravarDemo(lerDemo().map(l => (l.id !== a.id ? l : {
      ...l,
      original: l.original || { item_id: l.item_id, item_nome: l.item_nome, quantidade: l.quantidade, unidade: l.unidade, motivo: l.motivo },
      ...campos,
      alterado_em: new Date().toISOString(),
    })));
    return { enviado: true };
  }
  const res = await esperarEnvio(outboxAdd(rid, { kind: 'descarte', op: 'alterar', payload: { id: a.id, ...campos, feito_em: a.feito_em } }));
  if (res?.fim === 'recusado') throw new Error(res.error?.message || 'Não deu para alterar.');
  return { enviado: res?.fim === 'ok' };
}

// o banco devolve no máximo tantos registros por chamada, os mais novos (M65)
const MAX_POR_CHAMADA = 20000;

/**
 * Os registros dos dias do CALENDÁRIO de `de` até `ate`, do mais novo para o
 * mais velho (Administração aberta). `restaurante`: só no modo suporte.
 * ⚠️ TODOS (22/12/2026): o Supabase entrega no máximo 1.000 linhas por resposta,
 * sem avisar — acima disso o mês vinha cortado e as somas saíam menores. Agora
 * vem em páginas; o que passa dos limites da função do banco (400 dias, 20.000
 * registros) vem noutra chamada, do dia em que ela parou para trás.
 */
export async function listarDescartes({ demo, restaurante = null }, de, ate) {
  if (demo) return lerDemo().filter(l => l.dia >= de && l.dia <= ate).sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
  // pelo id: um registro novo no meio da leitura repete a última linha da página
  const porId = new Map();
  let fim = ate;
  for (;;) {
    const longe = addDias(fim, -MAX_DIAS_DO_PERIODO);
    const inicio = longe > de ? longe : de;
    const { data, error } = await buscarTodas(() => supabase.rpc('descartes_do_periodo', {
      p_de: inicio, p_ate: fim, ...(restaurante ? { p_restaurante: restaurante } : {}),
    }));
    if (error) throw new Error(ehFalhaDeRede(error) ? 'Sem internet para ver os registros.' : textoDoErro(error));
    for (const l of data) porId.set(l.id, l);
    const parou = data.length >= MAX_POR_CHAMADA ? data[data.length - 1].dia : '';
    if (parou === fim) throw new Error('São registros demais num dia só para mostrar aqui.');
    if (!parou && inicio === de) return [...porId.values()];
    fim = parou || addDias(inicio, -1);
  }
}

/** Corrige item, quantidade, unidade ou motivo; o banco guarda como a pessoa registrou. */
export async function corrigirDescarte({ demo }, c) {
  if (demo) {
    gravarDemo(lerDemo().map(l => (l.id !== c.id ? l : {
      ...l,
      original: l.original || { item_id: l.item_id, item_nome: l.item_nome, quantidade: l.quantidade, unidade: l.unidade, motivo: l.motivo },
      item_id: c.item_id || null, item_nome: c.item_nome, quantidade: c.quantidade, unidade: c.unidade, motivo: c.motivo,
      editado_em: new Date().toISOString(),
    })));
    return;
  }
  const { error } = await supabase.rpc('corrigir_descarte', {
    p_id: c.id, p_item_id: c.item_id || null, p_item_nome: c.item_nome,
    p_quantidade: c.quantidade, p_unidade: c.unidade, p_motivo: c.motivo,
  });
  if (error) throw new Error(textoDoErro(error));
}

export async function voltarDescarteOriginal({ demo }, id) {
  if (demo) {
    gravarDemo(lerDemo().map(l => (l.id !== id || !l.original ? l : { ...l, ...l.original, original: null, editado_em: null, alterado_em: null })));
    return;
  }
  const { error } = await supabase.rpc('voltar_descarte_original', { p_id: id });
  if (error) throw new Error(textoDoErro(error));
}

const erroAoApagar = (error) => new Error(ehFalhaDeRede(error) ? 'Sem internet para apagar.' : textoDoErro(error));

/** Apaga um registro. Devolve se ele ainda estava lá. */
export async function apagarDescarte({ demo }, id) {
  if (demo) { gravarDemo(lerDemo().filter(l => l.id !== id)); return true; }
  const { data, error } = await supabase.rpc('apagar_descarte', { p_id: id });
  if (error) throw erroAoApagar(error);
  return data !== false;
}

const APAGA_POR_VEZ = 500;

/**
 * Apaga de vez os registros QUE A TELA MOSTRA, e nenhum outro: vai a lista, e
 * não o período. ⚠️ Um registro que chegou depois de a tela abrir (aparelho que
 * estava sem internet) não sai junto. Devolve { apagados, erro }: se uma parte
 * falha, para ali, e a tela diz quantos saíram.
 */
export async function apagarDescartesDaTela(onde, registros) {
  const ids = registros.map(r => r.id);
  if (onde.demo) {
    const antes = lerDemo();
    const ficam = antes.filter(l => !ids.includes(l.id));
    gravarDemo(ficam);
    return { apagados: antes.length - ficam.length, erro: '' };
  }
  let apagados = 0;
  for (let i = 0; i < ids.length; i += APAGA_POR_VEZ) {
    const { data, error } = await supabase.rpc('apagar_descartes', { p_ids: ids.slice(i, i + APAGA_POR_VEZ) });
    if (error) return { apagados, erro: erroAoApagar(error).message || 'Não foi possível apagar.' };
    apagados += Number(data) || 0;
  }
  return { apagados, erro: '' };
}
