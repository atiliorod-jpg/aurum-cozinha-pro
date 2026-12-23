import { useState, useMemo } from 'react';
import { useDataDoLancamento } from '../lib/useDataDoLancamento';
import Layout from '../components/Layout';
import { useApp } from '../store/AppContext';
import { useUI } from '../store/UIContext';
import QuemRegistra from '../components/QuemRegistra';
import { useQuemRegistra, AVISO_FALTA_QUEM } from '../store/OperadorContext';
import { hoje, fmtHora, fmtNum, fmtData } from '../utils/formatters';
import { turnoAberto, consumoDoTurno, linhasParaGravar, turnoDaLista } from '../utils/turno';
import { plural } from '../utils/formatters';
import RodapeLancamento from '../components/lancamento/RodapeLancamento';
import Passador from '../components/lancamento/Passador';
import { resumoDeQuantidades } from '../utils/lancamento';

const TURNOS = ['Almoço', 'Jantar'];

/**
 * Fechamento de turno da Cozinha de Finalização.
 *
 * A equipe NÃO registra prato a prato durante o serviço. Aqui ela conta o que
 * sobrou na bancada e o app deduz o consumo pela diferença. A sobra contada
 * vira a abertura do próximo turno.
 */
export default function FecharTurno() {
  const { produtos, recebimentos, desperdicio, ajustes, addAjuste, prefs, setPref } = useApp();
  const { toast, confirm } = useUI();

  const [sobras, setSobras] = useState({});
  const [data, setData] = useDataDoLancamento(Object.values(sobras).some(v => v !== ''));
  const [turno, setTurno] = useState(() => turnoDaLista(prefs.turno, TURNOS));
  const [responsavel, setResponsavel] = useState(prefs.responsavel || '');
  // quem assina: com equipe, quem entrou pelo nome (Lote 2); sem, o seletor
  const quem = useQuemRegistra(responsavel);
  const [salvando, setSalvando] = useState(false);

  // `ajustes` no módulo finalização = fechamentos de turno já gravados.
  // Fechamento de outro dia: conta só até o fim dele (ver turnoAberto)
  const ate = data < hoje() ? data : '';
  const aberto = useMemo(
    () => turnoAberto({ produtos, recebimentos, perdas: desperdicio, fechamentos: ajustes, ate }),
    [produtos, recebimentos, desperdicio, ajustes, ate]);

  const linhas = useMemo(() => consumoDoTurno(aberto.linhas, sobras), [aberto.linhas, sobras]);
  const temInconsistencia = linhas.some(l => l.inconsistente);
  // ⚠️ POR UNIDADE (Lote 5): o total somava 3 unid + 3 L + 2 unid num "18"
  // sem unidade nenhuma — o mesmo defeito que o relatório já teve
  const consumoTexto = resumoDeQuantidades(linhas.map(l => ({ quantidade: Math.max(0, l.consumo), unidade: l.unidade }))) || '0';
  // quantos itens já têm a sobra digitada (em branco vale zero)
  const contados = aberto.linhas.filter(l => String(sobras[l.produtoId] ?? '').trim() !== '').length;

  const setSobra = (id, v) => {
    const n = parseFloat(v);
    setSobras(prev => ({ ...prev, [id]: isNaN(n) || n < 0 ? '' : v }));
  };

  const fechar = async () => {
    if (salvando) return;
    if (quem.falta) { toast(AVISO_FALTA_QUEM, 'aviso'); return; }
    if (!aberto.linhas.length) { toast('Nada recebido neste turno ainda.', 'aviso'); return; }
    setSalvando(true);
    // ⚠️ CONTAR ANTES DE FECHAR (Lote 5, U10). O botão ficava ANTES da
    // contagem: um toque sem contar nada fechava o turno com sobra zero em
    // tudo — o disponível inteiro virava consumo. Em branco continua valendo
    // zero (é o jeito de dizer "acabou"), mas nada contado pede confirmação.
    if (!contados) {
      const ok = await confirm({
        titulo: 'Nenhuma sobra contada',
        mensagem: 'Fechar sem contar nada é dizer que não sobrou nada na bancada: tudo o que estava disponível vira consumo do turno. Fechar assim mesmo?',
        perigo: true, confirmar: 'Fechar sem sobra',
      });
      if (!ok) { setSalvando(false); return; }
    }
    if (temInconsistencia) {
      const quais = linhas.filter(l => l.inconsistente).map(l => `• ${l.nome}: contou ${fmtNum(l.sobra)}, disponível ${fmtNum(l.disponivel)}`).join('\n');
      const ok = await confirm({
        titulo: 'Sobra maior que o disponível',
        mensagem: `Estes itens têm sobra acima do que entrou:\n\n${quais}\n\nIsso costuma ser recebimento não registrado ou erro de contagem. Fechar assim mesmo?`,
        perigo: true, confirmar: 'Fechar assim mesmo',
      });
      if (!ok) { setSalvando(false); return; }
    }
    setTimeout(() => setSalvando(false), 800);

    addAjuste({
      data, hora: fmtHora(), responsavel: quem.nome, turno,
      // guarda a SOBRA (vira abertura do próximo turno) e o consumo calculado
      itens: linhasParaGravar(linhas).map(l => ({
        produtoId: l.produtoId,
        quantidade: l.sobra,
        recebido: l.recebido,
        abertura: l.abertura,
        perdido: l.perdido,
        consumo: l.consumo,
      })),
    });
    if (quem.nome) setPref('responsavel', quem.nome);
    setPref('turno', turno);
    setSobras({});
    toast(`Turno ${turno} fechado. Consumo calculado para ${plural(linhas.length, 'item', 'itens')}.`, 'sucesso');
  };

  const fechados = useMemo(() => [...ajustes].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 5), [ajustes]);

  return (
    <Layout title="Fechar turno">
      <div className="space-y-4">
        <div className="bg-polo-navy text-white rounded-2xl p-4">
          <p className="text-polo-gold font-bold text-sm">Fechamento do turno</p>
          <p className="text-xs text-white/80 mt-1">
            1. Conte o que <strong>sobrou na bancada</strong>. 2. Feche o turno no pé da tela.
          </p>
        </div>

        <div className="bg-white rounded-2xl border-2 border-polo-navy/10 p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="rotulo">Data</label>
              <input aria-label="Data" type="date" value={data} max={hoje()} onChange={e => setData(e.target.value)}
                className="campo" />
            </div>
            <div>
              <label className="rotulo">Turno</label>
              <div className="grid grid-cols-2 gap-1.5">
                {TURNOS.map(t => (
                  <button key={t} type="button" onClick={() => setTurno(t)}
                    className={`min-h-12 py-2 rounded-xl text-sm font-semibold border-2 transition-colors
                      ${turno === t ? 'border-polo-gold bg-polo-navy text-polo-gold' : 'border-gray-200 bg-gray-50 text-gray-600'}`}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <QuemRegistra manual={responsavel} aoManual={setResponsavel} />
          {aberto.aberturaEm && (
            <p className="text-xs text-gray-600">
              Turno aberto desde o último fechamento ({fmtData(aberto.aberturaEm)}).
            </p>
          )}
        </div>

        {!aberto.linhas.length ? (
          <div className="bg-white rounded-xl p-6 text-center">
            <p className="text-sm text-gray-500">Nada recebido da produção ainda neste turno.</p>
            <p className="text-xs text-gray-600 mt-1">
              Assim que a produção registrar uma saída com destino <strong>Cozinha de Finalização</strong>,
              os itens aparecem aqui sozinhos.
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border-2 border-polo-navy/10 p-4">
            <p className="text-sm font-bold text-polo-navy mb-1">Contagem da bancada</p>
            <p className="text-xs text-gray-500 mb-3">Deixe em branco o que zerou — em branco vale como sobra 0.</p>
            <div className="space-y-2">
              {linhas.map(l => (
                <div key={l.produtoId} className={`border rounded-xl p-3 ${l.inconsistente ? 'border-orange-300 bg-orange-50' : 'border-gray-200'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      {/* o nome quebra em duas linhas em vez de cortar (U6) */}
                      <p className="font-semibold text-sm text-gray-800 line-clamp-2 break-words">{l.nome}</p>
                      <p className="text-xs text-gray-600">
                        {l.abertura > 0 && <>abriu {fmtNum(l.abertura)} · </>}
                        recebeu {fmtNum(l.recebido)}
                        {l.perdido > 0 && <> · perdeu {fmtNum(l.perdido)}</>}
                        {' '}· <strong>disponível {fmtNum(l.disponivel)} {l.unidade}</strong>
                      </p>
                    </div>
                    <Passador valor={sobras[l.produtoId]} aoMudar={v => setSobra(l.produtoId, v)}
                      rotulo={`Sobra de ${l.nome}`} />
                  </div>
                  <p className={`text-xs mt-1.5 font-semibold ${l.inconsistente ? 'text-orange-700' : 'text-polo-navy'}`}>
                    {l.inconsistente
                      ? `Sobra acima do disponível (${fmtNum(l.sobra)} > ${fmtNum(l.disponivel)})`
                      : `Consumo do turno: ${fmtNum(l.consumo)} ${l.unidade}`}
                  </p>
                </div>
              ))}
            </div>
            {!temInconsistencia && (
              <p className="text-xs text-gray-600 mt-3">Consumo do turno: <strong className="text-polo-navy">{consumoTexto}</strong></p>
            )}
          </div>
        )}

        {aberto.linhas.length > 0 && (
          <RodapeLancamento
            resumo={`Sobra contada em ${contados} de ${plural(aberto.linhas.length, 'item', 'itens')}${!temInconsistencia ? ` · consumo ${consumoTexto}` : ''}`}
            rotulo="Fechar turno" rotuloOcupado="Fechando…" aoTocar={fechar}
            desativado={quem.falta} ocupado={salvando}
            falta={quem.falta ? AVISO_FALTA_QUEM : ''} />
        )}

        {fechados.length > 0 && (
          <div className="bg-white rounded-2xl border-2 border-polo-navy/10 p-4">
            <p className="text-sm font-bold text-polo-navy mb-2">Últimos turnos fechados</p>
            <ul className="space-y-1.5">
              {fechados.map(f => (
                <li key={f.id} className="text-xs text-gray-600 flex justify-between gap-2 border-b border-gray-50 pb-1.5">
                  <span>{fmtData(f.data)} · {f.turno || '—'}{f.responsavel ? ` · ${f.responsavel}` : ''}</span>
                  <span className="text-gray-600 flex-shrink-0">{plural((f.itens || []).length, 'item', 'itens')}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Layout>
  );
}
