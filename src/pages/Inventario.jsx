import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import Abas from '../components/ui/Abas';
import Filtros from '../components/ui/Filtros';
import Vazio from '../components/ui/Vazio';
import Layout from '../components/Layout';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { useUI } from '../store/UIContext';
import { pode } from '../utils/permissoes';
import QuemRegistra from '../components/QuemRegistra';
import { useQuemRegistra, AVISO_FALTA_QUEM } from '../store/OperadorContext';
import { fmtNum, fmtData, hoje, fmtHora, plural } from '../utils/formatters';
import LeitorQR from '../components/LeitorQR';
import { lerLoteIdDoQR, quantoSomaNaContagem } from '../utils/etiquetas';
import { embalagensRestantes } from '../utils/baixaEtiqueta';
import { cacheGet, cacheSet } from '../lib/cache';
import { useDataDoLancamento } from '../lib/useDataDoLancamento';
import { casaBusca } from '../utils/busca';
import { ativoNoEstoque } from '../utils/itens';
import RodapeLancamento from '../components/lancamento/RodapeLancamento';
import Passador from '../components/lancamento/Passador';
import { nomeProduto } from '../utils/calculos';
import { saldoNoFimDoDia } from '../utils/estoque';

export default function Inventario() {
  const { produtos, estoque, entradasDoEstoque, saidas, desperdicio, addAjuste, ajustes, removeAjuste, categorias, prefs, setPref, etiquetasImpressas, permissoes, modulo, rid } = useApp();
  const { toast, confirm } = useUI();
  const { sessao } = useAuth();
  // Mesma trava do Histórico: sem isto o cozinheiro não via 'Remover' lá, mas
  // via aqui — a permissão existia numa porta e faltava nas outras quatro.
  const podeRemover = pode(sessao, permissoes, 'removerRegistros');
  const [data, setData] = useDataDoLancamento();
  // ⚠️ CONTAGEM DE OUTRO DIA (22/12/2026) vale como o fim daquele dia, e o que
  // veio depois continua somando. A diferença é contra o saldo de lá: contra o
  // de agora, a entrega de segunda aparecia como falta na contagem de domingo.
  // Sai das MESMAS listas do saldo desta cozinha: as da Administração só vêm da
  // nuvem, e sem internet todo item aparecia com zero.
  const outroDia = data && data < hoje() ? data : '';
  const saldo = useMemo(
    () => (outroDia ? saldoNoFimDoDia({ produtos, entradas: entradasDoEstoque, saidas, ajustes, desperdicio }, outroDia) : estoque),
    [outroDia, produtos, entradasDoEstoque, saidas, ajustes, desperdicio, estoque],
  );
  const [responsavel, setResponsavel] = useState(prefs.responsavel || '');
  // quem assina: com equipe, quem entrou pelo nome (Lote 2); sem, o seletor
  const quem = useQuemRegistra(responsavel);

  // ⚠️ RASCUNHO da contagem. Antes `contagem` vivia só na memória do
  // componente: qualquer toque na barra, o Voltar do tablet, um refresh do
  // service worker ou a aba sendo reciclada por falta de memória desmontavam a
  // página e apagavam tudo. Um inventário de 80 itens leva ~25 minutos e
  // evaporava sem uma única pergunta.
  const chaveRascunho = `rascunho::inventario::${modulo}`;
  const [contagem, setContagem] = useState(() => cacheGet(rid, chaveRascunho, {}));
  // ref para não regravar no primeiro render nem depois de salvar
  const salvouRef = useRef(false);
  useEffect(() => {
    if (salvouRef.current) return;
    const t = setTimeout(() => cacheSet(rid, chaveRascunho, contagem), 500);
    return () => clearTimeout(t);
  }, [contagem, rid, chaveRascunho]);
  // ⚠️ ABRE EM "TODOS", COM BUSCA (28/09/2026): abria na primeira categoria do
  // catálogo (que podia estar vazia) e não tinha busca — contar 80 itens era
  // caçar aba por aba. '' = todas.
  const [catAtiva, setCatAtiva] = useState('');
  const [buscaCont, setBuscaCont] = useState('');
  const [tab, setTab] = useState('novo');
  const produtosAtivos = produtos.filter(ativoNoEstoque);

  const setCont = (id, val) => {
    setContagem(prev => ({ ...prev, [id]: val }));
  };

  // ── Contagem por leitura de QR ──────────────────────────────
  // Cada etiqueta lida SOMA 1 ao produto dela. É o ganho real: em vez de
  // procurar o item na lista e digitar, a pessoa passa a câmera nos potes.
  const [lendo, setLendo] = useState(false);
  const [lidos, setLidos] = useState([]); // feedback do que já entrou
  const aoLerQR = useCallback((texto) => {
    const loteId = lerLoteIdDoQR(texto);
    if (!loteId) { toast('Esse QR não é de uma etiqueta do app.', 'aviso'); return; }
    const etq = (etiquetasImpressas || []).find(e => e.id === loteId);
    if (!etq) { toast('Etiqueta não encontrada neste estoque.', 'aviso'); return; }
    // Cada POTE conta uma vez. Sem isto, passar a câmera duas vezes no mesmo
    // pote (comum quando não se vê o toast) contava em dobro — e a contagem
    // física vira a nova base do estoque.
    // A checagem de duplicado usa o UPDATER do setLidos, não a lista do
    // closure: com `lidos` nas dependências, cada leitura recriava aoLerQR, o
    // LeitorQR desmontava o stream e a câmera reabria — e o mesmo QR ainda
    // enquadrado disparava de novo, cuspindo "já foi contado" após cada acerto.
    // ⚠️ UM CÓDIGO PODE SER VÁRIAS EMBALAGENS (30/09/2026): pelo Bluetooth as
    // N cópias saem com o mesmo QR. Conta até o número de embalagens que ainda
    // estão na prateleira — além disso, é a mesma lida de novo.
    const cabe = embalagensRestantes(etq);
    let repetido = false;
    setLidos(prev => {
      if (prev.filter(l => l.loteId === loteId).length >= cabe) { repetido = true; return prev; }
      return [{ loteId, nome: etq.nome, validade: etq.validade }, ...prev];
    });
    if (repetido) {
      toast(cabe > 1 ? `As ${cabe} embalagens de "${etq.nome}" com este código já foram contadas.` : `"${etq.nome}" já foi contado.`, 'aviso');
      return;
    }
    if (!etq.produtoId) { toast(`"${etq.nome}" é etiqueta avulsa — não entra na contagem.`, 'aviso'); return; }
    const prod = produtos.find(p => p.id === etq.produtoId);
    // Quanto cada etiqueta SOMA depende da unidade do produto. Somar sempre 1
    // corrompia o estoque de quem vende por peso: 5 potes de 2 kg viravam
    // "5 kg" em vez de 10 kg — e a contagem vira a nova base do estoque.
    // ⚠️ E NA UNIDADE DO PRODUTO: "150 g" num item em kg soma 0,15 (somava 150)
    const passo = quantoSomaNaContagem(etq.medida, prod?.unidade);
    if (!passo || passo <= 0) {
      toast(`"${etq.nome}" é por ${prod?.unidade || 'peso'} e a medida da etiqueta não converte — digite a quantidade na lista.`, 'aviso', { duracao: 5000 });
      return;
    }
    setContagem(prev => ({ ...prev, [etq.produtoId]: String((parseFloat(prev[etq.produtoId]) || 0) + passo) }));
    toast(`+1 ${etq.nome}`, 'sucesso', { duracao: 1200 });
  }, [etiquetasImpressas, produtos, toast]);

  const itensContados = Object.entries(contagem).filter(([, v]) => v !== '' && v != null && !isNaN(parseFloat(v)));

  const [salvando, setSalvando] = useState(false); // trava anti-duplo-toque
  const handleSalvar = async () => {
    if (salvando) return; // toque repetido — já registrando
    if (quem.falta) { toast(AVISO_FALTA_QUEM, 'aviso'); return; }
    if (!itensContados.length) {
      toast('Conte ao menos um produto.', 'aviso');
      return;
    }
    if (itensContados.some(([, v]) => parseFloat(v) < 0)) {
      toast('A contagem não pode ser negativa.', 'aviso');
      return;
    }
    // A trava sobe ANTES do await da confirmação: senão um segundo toque
    // passa pela guarda enquanto o diálogo está aberto.
    setSalvando(true);
    const ok = await confirm({
      titulo: 'Confirmar contagem física',
      mensagem: `Você está ajustando o estoque de ${plural(itensContados.length, 'produto', 'produtos')} para o valor contado fisicamente. Isso passa a ser a nova base de cálculo.${outroDia ? ` A contagem vale para o fim de ${fmtData(outroDia)}: o que foi lançado depois continua valendo.` : ''}`,
      confirmar: 'Salvar contagem',
    });
    if (!ok) { setSalvando(false); return; }
    setTimeout(() => setSalvando(false), 800);
    if (quem.nome) setPref('responsavel', quem.nome);
    const inventarioId = `inv_${Date.now().toString(36)}`;
    itensContados.forEach(([produtoId, quantidade]) => {
      addAjuste({ data, hora: fmtHora(), responsavel: quem.nome, produtoId, quantidade: parseFloat(quantidade), inventarioId });
    });
    salvouRef.current = true;
    setContagem({});
    cacheSet(rid, chaveRascunho, {});     // rascunho só some depois de gravar
    setTimeout(() => { salvouRef.current = false; }, 600);
    toast('Contagem registrada.', 'sucesso');
    setTab('historico');
  };

  // Agrupa ajustes por inventarioId (sessão de contagem) ou exibe individualmente se legado
  const sessoesInventario = useMemo(() => {
    const grupos = {};
    [...ajustes].sort((a, b) => (b.ts || 0) - (a.ts || 0)).forEach(aj => {
      const chave = aj.inventarioId || aj.id;
      if (!grupos[chave]) grupos[chave] = { inventarioId: chave, itens: [], ts: aj.ts, data: aj.data, hora: aj.hora, responsavel: aj.responsavel };
      grupos[chave].itens.push(aj);
    });
    return Object.values(grupos).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }, [ajustes]);

  return (
    <Layout title="Contagem">
      <Abas opcoes={[['novo', 'Contar'], ['historico', 'Histórico']]} valor={tab} aoTrocar={setTab} className="mb-4" />

      {tab === 'novo' ? (
        <div className="space-y-4">
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-800">
            Conte o que existe na prateleira. O valor digitado substitui o saldo do sistema.
          </div>

          <div className="bg-white rounded-2xl border-2 border-polo-navy/10 p-4 space-y-3">
            <div>
              <label className="rotulo">Data</label>
              <input aria-label="Data" type="date" value={data} max={hoje()} onChange={e => setData(e.target.value)}
                className="campo" />
            </div>
            <QuemRegistra manual={responsavel} aoManual={setResponsavel} />
          </div>

          {/* Contagem por câmera: cada etiqueta lida soma 1 ao produto dela */}
          <div className="bg-white rounded-2xl border-2 border-polo-navy/10 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-polo-navy">Contar escaneando</p>
                <p className="text-xs text-gray-500">
                  Passe a câmera no QR de cada pote. Produto por unidade soma 1; por peso/volume soma a medida da etiqueta. Dá para misturar com a digitação.
                </p>
              </div>
              <button onClick={() => setLendo(v => !v)}
                className={`text-sm font-bold px-3 min-h-12 rounded-xl flex-shrink-0 ${lendo ? 'bg-gray-100 text-gray-600' : 'bg-polo-navy text-polo-gold'}`}>
                {lendo ? 'Parar' : 'Escanear'}
              </button>
            </div>
            {lendo && (
              <div className="mt-3">
                <LeitorQR onLer={aoLerQR} onFechar={() => setLendo(false)} />
              </div>
            )}
            {lidos.length > 0 && (
              <ul className="mt-3 space-y-1">
                {lidos.slice(0, 8).map((l) => (
                  <li key={l.loteId} className="text-xs text-gray-600 flex justify-between gap-2">
                    <span className="truncate">{l.nome}</span>
                    <span className="text-gray-600 flex-shrink-0">
                      {l.validade ? `val. ${fmtData(l.validade)}` : 'sem validade'} · {l.loteId}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <input type="search" value={buscaCont} onChange={e => setBuscaCont(e.target.value)}
            placeholder="Buscar item" aria-label="Buscar item para contar"
            className="w-full min-h-12 bg-white border-2 border-polo-navy/15 rounded-xl px-4 text-base" />
          <Filtros rotulo="Categoria" valor={catAtiva} aoTrocar={setCatAtiva}
            opcoes={categorias.filter(c => produtosAtivos.some(p => p.categoria === c))} />

          <div className="bg-white rounded-xl overflow-hidden">
            {produtosAtivos.filter(p => (!catAtiva || p.categoria === catAtiva) && casaBusca(buscaCont, p.nome)).map((p, i, arr) => {
              const calc = saldo[p.id] ?? 0;
              const cont = contagem[p.id];
              const diff = cont !== '' && cont != null && !isNaN(parseFloat(cont)) ? parseFloat(cont) - calc : null;
              return (
                <div key={p.id} className={`px-4 py-3 ${i < arr.length - 1 ? 'border-b border-gray-100' : ''}`}>
                  <div className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      {/* o nome quebra em duas linhas em vez de cortar (U6) */}
                      <div className="font-medium text-sm text-gray-800 line-clamp-2 break-words">{p.nome}</div>
                      <div className="text-xs text-gray-600">Sistema{outroDia ? ` em ${fmtData(outroDia)}` : ''}: {fmtNum(calc)} {p.unidade}</div>
                    </div>
                    {/* − / + também aqui (Lote 5): contar de um em um é o gesto */}
                    <Passador valor={contagem[p.id]} aoMudar={v => setCont(p.id, v)}
                      rotulo={`Quantidade contada de ${p.nome}`} placeholder="—" />
                  </div>
                  {diff !== null && diff !== 0 && (
                    <div className={`text-xs font-semibold mt-1 text-right ${diff > 0 ? 'text-blue-600' : 'text-red-600'}`}>
                      {diff > 0 ? '+' : ''}{fmtNum(diff)} {p.unidade} de diferença
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <RodapeLancamento
            resumo={itensContados.length ? `${plural(itensContados.length, 'item contado', 'itens contados')} · ${outroDia ? `vale para o fim de ${fmtData(outroDia)}` : 'o contado vira o novo saldo'}` : ''}
            rotulo={`Salvar Contagem (${itensContados.length})`} aoTocar={handleSalvar} rotuloOcupado="Salvando…"
            desativado={!itensContados.length || quem.falta} ocupado={salvando}
            falta={quem.falta ? AVISO_FALTA_QUEM : !itensContados.length ? 'Para salvar, conte pelo menos um item.' : ''} />
        </div>
      ) : (
        <div className="space-y-3">
          {sessoesInventario.length === 0 && (
            <Vazio texto="Nenhuma contagem registrada ainda." />
          )}
          {sessoesInventario.map(sessao => (
            <div key={sessao.inventarioId} className="bg-white rounded-2xl border-2 border-polo-navy/10 p-4">
              <div className="flex justify-between items-start mb-2">
                <div>
                  <div className="font-semibold text-sm text-polo-navy">
                    Contagem — {plural(sessao.itens.length, 'item', 'itens')}
                  </div>
                  <div className="text-xs text-gray-500">
                    {fmtData(sessao.data)} {sessao.hora && `• ${sessao.hora}`} {sessao.responsavel && `• ${sessao.responsavel}`}
                  </div>
                </div>
                {podeRemover && (
                <button onClick={async () => {
                  const ok = await confirm({ titulo: 'Remover contagem', mensagem: `Remover todos os ${sessao.itens.length} ajustes desta contagem?`, perigo: true, confirmar: 'Remover' });
                  if (ok) {
                    sessao.itens.forEach(aj => removeAjuste(aj.id));
                    toast('Contagem removida.', 'sucesso');
                  }
                }} aria-label="Remover esta contagem"
                  className="text-red-500 text-lg font-semibold ml-2 min-w-11 min-h-12 flex items-center justify-center flex-shrink-0">×</button>
                )}
              </div>
              {sessao.itens.map(aj => {
                const p = produtos.find(x => x.id === aj.produtoId);
                return (
                  <div key={aj.id} className="flex justify-between text-sm border-t border-gray-50 pt-1 mt-1">
                    <span className="text-gray-700">{p?.nome || nomeProduto(produtos, aj.produtoId)}</span>
                    <span className="font-bold text-blue-700">{fmtNum(aj.quantidade)} {p?.unidade}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </Layout>
  );
}
