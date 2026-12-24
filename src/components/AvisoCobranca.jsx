import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { supabase } from '../lib/supabase';
import { parcelasComPixProprio } from '../utils/assinatura';
import { hoje, plural } from '../utils/formatters';
import Icon from './Icons';

const CHAVE = 'aurum_aviso_cobranca';
const DE_NOVO_MS = 6 * 3600 * 1000;

/**
 * O cartão do canto para o que se paga FORA do plano (24/12/2026, regra R9).
 *
 * ⚠️ A COBRANÇA À PARTE SÓ APARECIA PARA QUEM ABRISSE "Planos e pagamento", e
 * ninguém abre essa tela com a assinatura em dia: a Aurum lançava e esperava.
 *
 * ⚠️ SEM O VALOR: a cozinha inteira vê esta tela. Some quando a pessoa toca
 * "Já paguei", e o X dispensa por hoje, como no aviso do vencimento.
 */
export default function AvisoCobranca() {
  const { sessao, impersonando } = useAuth();
  const { pathname } = useLocation();
  const [quantas, setQuantas] = useState(0);
  const [dispensadoEm, setDispensadoEm] = useState(() => {
    try { return localStorage.getItem(CHAVE); } catch { return null; }
  });
  const rid = sessao?.demo || sessao?.eSuperAdmin || impersonando ? null : sessao?.restauranteId || null;

  // lê ao abrir, ao sair de Planos e pagamento (pode ter acabado de pagar) e a
  // cada 6 horas: o aparelho da cozinha fica dias com o app aberto
  const naTelaDePagar = pathname === '/pagamento';
  useEffect(() => {
    if (!rid || naTelaDePagar) return undefined;
    let vivo = true;
    const ler = () => Promise.all([supabase.rpc('minhas_cobrancas_avulsas'), supabase.rpc('minhas_impressoras_todas')])
      .then(([c, i]) => {
        if (!vivo || c.error || i.error) return; // sem resposta: fica como estava
        setQuantas((c.data || []).filter(x => !x.avisado_em).length
          + parcelasComPixProprio(i.data).filter(x => !x.avisadoEm).length);
      }, () => {});
    ler();
    const relogio = setInterval(ler, DE_NOVO_MS);
    return () => { vivo = false; clearInterval(relogio); };
  }, [rid, naTelaDePagar]);

  if (!rid || naTelaDePagar || !quantas || dispensadoEm === hoje()) return null;

  const dispensar = () => {
    try { localStorage.setItem(CHAVE, hoje()); } catch { /* sem storage */ }
    setDispensadoEm(hoje());
  };

  return (
    <div className="fixed bottom-20 left-3 z-40 max-w-[15rem] print:hidden">
      <div className="relative bg-white border border-polo-gold shadow-lg rounded-xl p-3 pr-11">
        <button onClick={dispensar} aria-label="Dispensar aviso"
          className="absolute top-0 right-0 w-11 h-11 flex items-center justify-center text-gray-600 rounded-full hover:bg-gray-100"><Icon name="fechar" size={16} /></button>
        <p className="text-xs font-bold text-polo-navy">{plural(quantas, 'cobrança à parte', 'cobranças à parte')}</p>
        <p className="text-xs text-gray-600 mt-0.5 mb-2">Fora do plano, com Pix próprio.</p>
        <Link to="/pagamento#cobrancas"
          className="flex items-center justify-center bg-polo-navy text-polo-gold text-xs font-bold min-h-11 rounded-lg">
          Ver e pagar
        </Link>
      </div>
    </div>
  );
}
