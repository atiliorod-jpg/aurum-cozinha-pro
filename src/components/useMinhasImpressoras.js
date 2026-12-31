import { useState, useEffect } from 'react';
import { useAuth } from '../store/AuthContext';
import { supabase } from '../lib/supabase';

const VAZIA = [];
// o banco sem a função (migração não rodada) não tem impressora para cobrar
export const semAFuncao = (erro) => erro?.code === 'PGRST202';

/**
 * As impressoras que a conta está pagando ou já pagou (M60). No modo suporte
 * o super-admin lê pela função do painel: a do cliente olha o restaurante de
 * QUEM ESTÁ LOGADO, que ali é a Aurum.
 *
 * Devolve { itens, leitura }: 'lendo', 'lida' ou 'falhou'.
 *
 * ⚠️ LISTA VAZIA NÃO É "SEM IMPRESSORA" (31/12/2026). Antes a falha era calada:
 * sem rede, a tela montava o Pix só com o sistema, e quem compra a impressora
 * parcelada pagava a menos sem saber. Quem cobra confere a `leitura`.
 * ⚠️ Na RELEITURA (`versao` mudou) que falha, fica o que já estava: a lista
 * vazia tiraria a parcela do Pix que a pessoa está vendo.
 */
export function useMinhasImpressoras(versao = 0) {
  const { sessao, impersonando } = useAuth();
  const rid = impersonando?.restauranteId || sessao?.restauranteId || null;
  const [lista, setLista] = useState({ rid: null, itens: VAZIA, leitura: 'lendo' });
  useEffect(() => {
    if (!rid || sessao?.demo) return undefined;
    let vivo = true;
    const falhou = () => { if (vivo) setLista(antes => (antes.rid === rid ? antes : { rid, itens: VAZIA, leitura: 'falhou' })); };
    const pedido = impersonando ? supabase.rpc('impressoras_admin') : supabase.rpc('minhas_impressoras_todas');
    Promise.resolve(pedido).then(({ data, error }) => {
      if (!vivo) return;
      if (error && !semAFuncao(error)) { falhou(); return; }
      setLista({ rid, leitura: 'lida', itens: (data || []).filter(i => !impersonando || i.restaurante_id === rid) });
    }, falhou);
    return () => { vivo = false; };
  }, [rid, sessao?.demo, impersonando, versao]);
  // a lista de OUTRA conta (troca de conta, modo suporte) nunca aparece aqui
  if (!rid || sessao?.demo) return { itens: VAZIA, leitura: 'lida' };
  return lista.rid === rid ? lista : { itens: VAZIA, leitura: 'lendo' };
}
