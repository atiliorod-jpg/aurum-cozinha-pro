// =====================================================================
//  OS DOCUMENTOS DA CONTA NA FILA DE ENVIO (22/12/2026)
//
//  Cada mudança em itens, categorias, equipe, destinos, custos… entra na fila
//  como a DIFERENÇA (ver diferencaDeDoc.js) e sobe por cima do documento que o
//  servidor tiver. A tela mostra o do servidor com o que ainda falta subir.
//
//  Item da fila:
//   { kind:'doc', op:'mesclar', payload:{ restaurante_id, chave, dif, semente? } }
//   `semente`: como o documento era antes da mudança — vai só no PRIMEIRO item
//   da chave, e só quando este aparelho não sabe se o servidor tem o documento
//   (conta nova, ou aberta sem internet). Servidor sem o documento: ele nasce
//   da semente, e não com um item só.
//   Antes de 22/12: { kind:'doc', op:'upsert', payload:{ chave, dados } }, a
//   cópia inteira — vira união, que não apaga nada de ninguém.
//
//  As preferências (`prefs`) têm o caminho delas (prefsDaConta.js), e a lista
//  antiga de etiquetas impressas virou linhas (etiquetasLinhas.js).
// =====================================================================

import { aplicarDiferenca, uniao } from './diferencaDeDoc';
import { aindaVale } from './outbox';
import { ehChaveImpressas } from './etiquetasLinhas';

export const ehMudancaDeDoc = (i) => i?.kind === 'doc' && (i.op === 'mesclar' || i.op === 'upsert')
  && !!i.payload?.chave && i.payload.chave !== 'prefs' && !ehChaveImpressas(i.payload.chave);

/**
 * As mudanças de um documento que ainda vão subir, na ordem. Com a `versao` do
 * servidor, também as que ele recusou de vez e ainda valem (ver aindaVale).
 */
export const itensDoDoc = (fila, chave, versao) => (Array.isArray(fila) ? fila : [])
  .filter(i => ehMudancaDeDoc(i) && i.payload.chave === chave && aindaVale(i, versao));

/** O documento do servidor (ou null) com as mudanças da fila por cima. */
export function comMudancas(dados, itens) {
  let doc = dados ?? null;
  for (const i of itens || []) {
    if (i.op === 'upsert') {
      // `_voltou`: cópia antiga que a pessoa mandou tentar de novo — vale o do
      // servidor, e dela só entra o que ele não tem
      doc = i._voltou && doc !== null ? uniao(i.payload.dados, doc) : uniao(doc, i.payload.dados);
      continue;
    }
    if (doc === null && i.payload.semente !== undefined) doc = i.payload.semente;
    doc = aplicarDiferenca(doc, i.payload.dif);
  }
  return doc;
}

/** Todos os documentos conhecidos (`espelho`: chave → { dados, versao }) como a tela os vê. */
export function vistasDosDocs(espelho, fila) {
  const chaves = new Set([...Object.keys(espelho || {}), ...(fila || []).filter(ehMudancaDeDoc).map(i => i.payload.chave)]);
  return Object.fromEntries([...chaves].map(c => [c, comMudancas(espelho?.[c]?.dados ?? null, itensDoDoc(fila, c, espelho?.[c]?.versao ?? 0))]));
}

// ⚠️ Documentos em que cada chave vale inteira — ver `inteiras` em
// diferencaDeDoc.js. A chave pode vir com a cozinha na frente ('seco::metas').
const CHAVES_INTEIRAS = ['precos', 'metas', 'senhasEquipe', 'usoEquipe'];
export const opcoesDaDiferenca = (chave) => ({ inteiras: CHAVES_INTEIRAS.includes(String(chave || '').split('::').pop()) });

/**
 * ⚠️ SÓ COM A ADMINISTRAÇÃO ABERTA o banco grava custos, estoques e permissões
 * (M22/M62). Fechou a janela antes de subir: a mudança ESPERA na fila, sem
 * contar como erro, e sobe na próxima vez que a Administração abrir.
 */
export const esperaAAdministracao = (chave) => ['precos', 'estoques', 'permissoes'].includes(String(chave || '').split('::').pop());

/**
 * ⚠️ OS AJUSTES TAMBÉM (M68, 23/12/2026): o banco confere os ajustes da casa e a
 * equipe, mas só o que é da Administração — acrescentar um nome continua livre.
 * Como o documento é o mesmo, quem diz é a RESPOSTA dele, e não a chave: as
 * recusas da M68 começam com "Abra a Administração".
 */
export const recusouPelaAdministracao = (erro) => /^abra a administração/i.test(String(erro?.message || '').trim());
