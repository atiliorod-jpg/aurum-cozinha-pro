import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { fmtPreco } from '../utils/assinatura';
import { resumoDoFinanceiro, dividaDaConta } from '../utils/painel';
import { fmtDataDoBanco, plural } from '../utils/formatters';

const brl = (v) => `R$ ${fmtPreco(v)}`;
const NOMES = { avulsa: 'cobrança à parte', aparelho: 'aparelho a mais' };
const emAberto = (x) => !x.quitado_em && !x.dispensado_em;

/**
 * Contas apagadas (24/12/2026, regra R7) — no fim do painel super-admin.
 *
 * ⚠️ O DINHEIRO SUMIA COM A CONTA. Apagar um cliente levava junto o que ele
 * pagou, o que devia e a impressora que ainda estava pagando. Agora o banco
 * guarda datas e valores (M71), e é aqui que se olha. Sem nome de quem pagou e
 * sem observação: é o que a contabilidade pede, e nada mais da pessoa.
 *
 * Só busca quando abre: é tela de uma vez por ano.
 */
export default function ContasApagadas({ rodada = 0 }) {
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState('');
  const [detalhe, setDetalhe] = useState('');

  useEffect(() => {
    if (!aberto) return undefined;
    let vivo = true;
    supabase.rpc('exclusoes_admin').then(({ data, error }) => {
      if (!vivo) return;
      setErro(error?.message || '');
      setLista(data || []);
    });
    return () => { vivo = false; };
  }, [aberto, rodada]);

  return (
    <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
      <button onClick={() => setAberto(v => !v)} aria-expanded={aberto}
        className="w-full text-left px-4 py-3 min-h-11">
        <span className="block text-sm font-bold text-polo-navy">Contas apagadas</span>
        <span className="block text-xs text-gray-600">O que cada uma pagou e o que ficou devendo.</span>
      </button>
      {aberto && (
        <div className="border-t border-gray-100 px-4 py-3 space-y-2">
          {lista === null && <p className="text-xs text-gray-600 animate-pulse">Carregando…</p>}
          {erro && <p role="alert" className="text-xs text-red-700">Não carregou: {erro}</p>}
          {lista && !erro && lista.length === 0 && <p className="text-xs text-gray-600">Nenhuma conta apagada.</p>}
          {(lista || []).map(c => {
            const f = c.financeiro;
            const { recebido, quantos, deve } = resumoDoFinanceiro(f);
            const expandida = detalhe === c.id;
            const divida = f ? dividaDaConta({ avulsas: (f.cobrancas || []).filter(emAberto), impressoras: f.impressoras }) : null;
            return (
              <div key={c.id} className="bg-gray-50 rounded-lg px-3 py-2">
                <button onClick={() => setDetalhe(expandida ? '' : c.id)} aria-expanded={expandida} className="w-full text-left min-h-11">
                  <span className="block text-sm font-semibold text-polo-navy break-words">{c.nome}</span>
                  <span className="block text-xs text-gray-600">
                    Apagada em {fmtDataDoBanco(c.apagado_em)}{c.cnpj ? ` · CNPJ ${c.cnpj}` : ''}
                  </span>
                  <span className="block text-xs text-gray-700">
                    {!f ? 'Apagada antes de o financeiro ser guardado.'
                      : <>Pagou <strong>{brl(recebido)}</strong> em {plural(quantos, 'pagamento', 'pagamentos')}
                        {deve > 0 && <> · <strong className="text-red-700">ficou devendo {brl(deve)}</strong></>}</>}
                  </span>
                </button>
                {expandida && f && (
                  <ul className="mt-1 pt-1 border-t border-gray-200 text-xs text-gray-700 space-y-0.5">
                    {(f.pagamentos || []).map((p, i) => (
                      <li key={`p${i}`} className="flex justify-between gap-2">
                        <span>{fmtDataDoBanco(p.pago_em)} · {NOMES[p.plano] || p.plano || '—'}</span>
                        <span className="tabular-nums">{brl(Number(p.valor) + Number(p.valor_extras || 0))}</span>
                      </li>
                    ))}
                    {divida.linhas.map((l, i) => (
                      <li key={`d${i}`} className="flex justify-between gap-2 text-red-700">
                        <span>Em aberto · {l.texto}</span><span className="tabular-nums">{brl(l.valor)}</span>
                      </li>
                    ))}
                    {(f.encargos || []).filter(emAberto).map((e, i) => (
                      <li key={`e${i}`} className="flex justify-between gap-2 text-red-700">
                        <span>Em aberto · juros de atraso</span><span className="tabular-nums">{brl(e.valor)}</span>
                      </li>
                    ))}
                    {!quantos && !deve && <li>Nenhum pagamento registrado.</li>}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
