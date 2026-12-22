// =====================================================================
//  RESTAURAR UMA CÓPIA DE SEGURANÇA NO BANCO (22/12/2026, auditoria: banco-4)
//
//  ⚠️ PRIMEIRO GRAVA O QUE VEIO NA CÓPIA, SÓ DEPOIS APAGA O RESTO. Antes os
//  dois pedidos iam ao mesmo tempo: o "apagar tudo" alcançava linhas que a
//  cópia acabava de gravar, a tela dizia "Cópia restaurada", e na abertura
//  seguinte parte das saídas não existia. Nesta ordem, uma falha no meio não
//  apaga nada, e importar de novo termina o serviço (repetir não duplica).
//
//  O que separa "veio na cópia" de "já estava aqui" é a hora da última mudança
//  (`atualizado_em`, que o BANCO põe em cada linha). Por isso a hora de corte
//  também é a do banco: o relógio do aparelho pode estar errado.
// =====================================================================

import { emLotes } from '../utils/etiquetasLinhas';
import { naoChegou } from '../utils/outbox';

export const COPIA_SEM_INTERNET = 'Restaurar a cópia precisa de internet. Nada foi mudado: confira a conexão e tente de novo.';

/** Troca os lançamentos dos `tipos` pelos da cópia. Falhou → exceção com a frase para a tela. */
export async function trocarRegistros({ supabase, rid, tipos, linhas }) {
  const { data: agora, error: semHora } = await supabase.rpc('hora_do_servidor');
  if (semHora || !agora) throw new Error(COPIA_SEM_INTERNET);
  for (const lote of emLotes(linhas, 500)) {
    const { error, status } = await supabase.from('registros').upsert(lote);
    if (!error) continue;
    if (naoChegou(error, status)) throw new Error('A internet caiu no meio da restauração. Nada foi apagado: importe a cópia de novo.');
    throw new Error(/row-level security/i.test(error.message || '')
      ? 'O servidor não aceitou os lançamentos desta cópia. Ela é desta conta, e a assinatura está em dia? Nada foi apagado.'
      : `O servidor recusou um lançamento da cópia (${error.message || 'erro'}). Nada foi apagado.`);
  }
  const { error } = await supabase.from('registros').update({ deleted: true })
    .eq('restaurante_id', rid).in('tipo', tipos).eq('deleted', false).lt('atualizado_em', agora);
  if (error) throw new Error('Os lançamentos da cópia voltaram, mas os que já existiam não saíram. Importe a cópia de novo para terminar.');
}
