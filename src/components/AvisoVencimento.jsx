import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { statusAssinatura, diasAte } from '../utils/assinatura';
import Icon from './Icons';
import { hoje } from '../utils/formatters';

// Faixa discreta no canto quando faltam <=3 dias para vencer (teste ou assinatura).
// Fica no cantinho, tem X para dispensar (por hoje) e não cobre a barra de navegação.
// Como o "dispensar" é por DIA, o aviso volta no dia seguinte com menos dias — assim
// vai lembrando conforme o prazo se esgota.
const CHAVE = 'aurum_aviso_venc';
// ⚠️ O DIA DO APARELHO, não o de UTC (auditoria de 14/10/2026): com
// toISOString, dispensar depois das 21h gravava o dia seguinte e o aviso
// sumia até as 21h de amanhã.
const hojeStr = () => hoje();

// `senao`: o que mostrar quando não há vencimento por perto. O canto é um só, e
// dois cartões ali se cobririam (a cobrança à parte espera a vez dela).
export default function AvisoVencimento({ senao = null }) {
  const { sessao } = useAuth();
  const [dispensadoEm, setDispensadoEm] = useState(() => {
    try { return localStorage.getItem(CHAVE); } catch { return null; }
  });

  if (!sessao?.restauranteId || sessao.demo || sessao.eSuperAdmin) return null;

  // eslint-disable-next-line react-hooks/purity -- a contagem depende da hora atual; recalcular por render é o desejado
  const agora = Date.now();
  const st = statusAssinatura(sessao, agora);
  // vencido já mostra a tela de bloqueio; aqui só avisamos quando está PERTO de vencer
  if (st.tipo !== 'teste' && st.tipo !== 'assinatura') return senao;
  // dias de CALENDÁRIO: no próprio dia é "vence hoje" (ver diasAte)
  const dias = diasAte(st.ate, agora);
  if (dias > 3 || dispensadoEm === hojeStr()) return senao;

  const dispensar = () => {
    try { localStorage.setItem(CHAVE, hojeStr()); } catch { /* sem storage */ }
    setDispensadoEm(hojeStr());
  };

  const quando = dias === 0 ? 'vence hoje' : dias === 1 ? 'vence amanhã' : `vence em ${dias} dias`;

  return (
    <div className="fixed bottom-20 left-3 z-40 max-w-[15rem] print:hidden">
      <div className="relative bg-white border border-polo-gold shadow-lg rounded-xl p-3 pr-11">
        <button onClick={dispensar} aria-label="Dispensar aviso"
          className="absolute top-0 right-0 w-11 h-11 flex items-center justify-center text-gray-600 rounded-full hover:bg-gray-100"><Icon name="fechar" size={16} /></button>
        <p className="text-xs font-bold text-polo-navy">
          {st.tipo === 'teste' ? 'Seu teste ' : 'Sua assinatura '}{quando}
        </p>
        <p className="text-xs text-gray-600 mt-0.5 mb-2">
          Pague por Pix com <strong>24h de antecedência</strong> para não ficar sem o sistema.
        </p>
        <Link to="/pagamento" onClick={dispensar}
          className="flex items-center justify-center bg-polo-navy text-polo-gold text-xs font-bold min-h-11 rounded-lg">
          Ver planos e pagar
        </Link>
      </div>
    </div>
  );
}
