import { useState, useEffect } from 'react';
import { useAuth } from '../store/AuthContext';
import { supabase } from '../lib/supabase';

/**
 * As impressoras que a conta está pagando ou já pagou (M60). No modo suporte
 * o super-admin lê pela função do painel: a do cliente olha o restaurante de
 * QUEM ESTÁ LOGADO, que ali é a Aurum.
 *
 * ⚠️ FALHA CALADA: sem a migração ou sem rede, a lista vem vazia e a tela
 * mostra só o sistema — o painel continua sabendo da impressora e cobra.
 * ⚠️ Na RELEITURA (`versao` mudou) que falha, fica o que já estava: a lista
 * vazia tiraria a parcela do Pix que a pessoa está vendo.
 */
export function useMinhasImpressoras(versao = 0) {
  const { sessao, impersonando } = useAuth();
  const rid = impersonando?.restauranteId || sessao?.restauranteId || null;
  const [lista, setLista] = useState({ rid: null, itens: [] });
  useEffect(() => {
    if (!rid || sessao?.demo) return undefined;
    let vivo = true;
    const falhou = () => { if (vivo) setLista(antes => (antes.rid === rid ? antes : { rid, itens: [] })); };
    const pedido = impersonando ? supabase.rpc('impressoras_admin') : supabase.rpc('minhas_impressoras_todas');
    Promise.resolve(pedido).then(({ data, error }) => {
      if (!vivo) return;
      if (error) { falhou(); return; }
      setLista({ rid, itens: (data || []).filter(i => !impersonando || i.restaurante_id === rid) });
    }, falhou);
    return () => { vivo = false; };
  }, [rid, sessao?.demo, impersonando, versao]);
  // a lista de OUTRA conta (troca de conta, modo suporte) nunca aparece aqui
  return lista.rid === rid ? lista.itens : [];
}
