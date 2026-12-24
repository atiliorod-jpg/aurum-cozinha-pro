import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../store/AuthContext';

const QUANTOS = 5;
const quando = (ts) => new Date(Number(ts)).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const frase = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * O que a Aurum fez dentro desta conta, para o cliente conferir (M69).
 * ⚠️ POR QUE AQUI: os Termos dizem que todo acesso fica registrado para o
 * contratante, e o Histórico de mudanças só existe no Cozinha Pro. O cliente
 * do Etiquetas não tinha onde ver. Quem escreve estas linhas é o banco.
 */
export default function AcessosDaAurum() {
  const { sessao } = useAuth();
  const casa = sessao && !sessao.demo ? sessao.restauranteId : null;
  const [linhas, setLinhas] = useState(null); // null = ainda não sei
  useEffect(() => {
    if (!casa) return undefined;
    let vivo = true;
    supabase.from('registros').select('id, ts, dados')
      .eq('restaurante_id', casa).eq('tipo', 'auditoria').eq('dados->>cargo', 'suporte')
      .order('ts', { ascending: false }).limit(QUANTOS)
      .then(({ data, error }) => { if (vivo && !error) setLinhas(data || []); }, () => {});
    return () => { vivo = false; };
  }, [casa]);

  if (!linhas) return null; // sem internet: não afirma nada
  if (!linhas.length) return <p className="text-xs text-polo-tinta">A Aurum ainda não entrou nesta conta.</p>;
  return (
    <div>
      <h3 className="text-sm font-bold text-polo-navy">Últimos acessos da Aurum</h3>
      <ul className="mt-1 divide-y divide-polo-linha">
        {linhas.map(l => (
          <li key={l.id} className="py-1.5 text-xs text-polo-tinta">
            <strong className="text-polo-navy">{quando(l.ts)}</strong>{' · '}
            {frase(String(l.dados?.acao || 'acesso'))}{l.dados?.detalhe ? `: ${l.dados.detalhe}` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}
