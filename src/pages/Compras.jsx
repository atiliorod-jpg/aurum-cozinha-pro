import { useState, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useDataDoLancamento } from '../lib/useDataDoLancamento';
import Abas from '../components/ui/Abas';
import Layout from '../components/Layout';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { pode } from '../utils/permissoes';
import { precoDaCompra, custoEmReais } from '../utils/financeiro';
import { temRecurso } from '../utils/modulos';
import { useUI } from '../store/UIContext';
import QuemRegistra from '../components/QuemRegistra';
import { useQuemRegistra, AVISO_FALTA_QUEM } from '../store/OperadorContext';
import AutocompleteInput from '../components/AutocompleteInput';
import { hoje, fmtData, fmtHora, fmtNum, plural } from '../utils/formatters';
import { validarDataRegistro } from '../utils/datas';
import { listaDeCompras, agruparListaPorMateriaPrima, fcEfetivo, preparacoesDoItem } from '../utils/analise';
import { casaBusca } from '../utils/busca';
import { mesmaUnidade } from '../utils/itens';
import { compraNaUnidadeDoItem, embalagemDaCompra, quantidadeDaCompra, nomeDaUnidade } from '../utils/lancamento';
import { comprasForaDoSaldo } from '../utils/visaoEstoque';
import Icon from '../components/Icons';
import RodapeLancamento from '../components/lancamento/RodapeLancamento';
import { CampoNumerico } from '../components/ui/TecladoNumerico';

// Faixas de boas práticas no recebimento. Não bloqueia nada — só avisa, porque
// a decisão de aceitar ou recusar a carga é de quem está na doca.
const avisoTemp = (v) => {
  const t = parseFloat(v);
  if (isNaN(t)) return '';
  if (t <= -12) return '';                                   // congelado ok
  if (t >= 0 && t <= 7) return '';                            // resfriado ok
  if (t > -12 && t < 0) return 'Congelado deve chegar a −12 °C ou menos. Registre a ocorrência.';
  return 'Acima de 7 °C: fora da faixa de resfriado. Confira com o fornecedor antes de aceitar.';
};

const rotuloDaUnidade = (u) => (u === 'cx' ? 'caixa' : u);

export default function Compras() {
  const { sessao } = useAuth();
  const { compras, addCompra, fichas, estoque, produtos, aparas, desperdicio, ajustes, listaManual, setListaManual, producoes, prefs, setPref, setPrecos, permissoes, modulo } = useApp();
  const { toast, confirm } = useUI();
  const location = useLocation();
  const [data, setData] = useDataDoLancamento();
  const [form, setForm] = useState({
    fornecedor: '', item: '', quantidade: '', unidade: 'kg', porCaixa: '', responsavel: prefs.responsavel || '', temperatura: '', valorTotal: '', validade: '',
  });
  const [tab, setTab] = useState(location.state?.tab === 'lista' ? 'lista' : 'novo'); // novo | lista
  const [fornecedorAuto, setFornecedorAuto] = useState(false);
  const [busca, setBusca] = useState('');

  const listaCompleta = useMemo(
    () => listaDeCompras(produtos, estoque, compras, aparas, desperdicio),
    [produtos, estoque, compras, aparas, desperdicio]
  );

  // compra antiga em caixa (ou kg de um item contado em peça) não soma no saldo
  const foraDoSaldo = useMemo(
    () => comprasForaDoSaldo(modulo, compras, produtos, ajustes),
    [modulo, compras, produtos, ajustes],
  );

  // Filtro de busca (por nome do produto / categoria / matéria-prima)
  const b = busca.trim();
  const lista = b
    ? listaCompleta.filter(({ p }) => casaBusca(b, p.nome, p.categoria, p.materiaPrima))
    : listaCompleta;
  const manualFiltrada = b
    ? listaManual.filter(m => casaBusca(b, m.nome))
    : listaManual;

  // Linhas para exibir: produtos da mesma matéria-prima viram uma linha só (somada)
  const listaAgrupada = useMemo(() => agruparListaPorMateriaPrima(lista), [lista]);
  const [expandido, setExpandido] = useState({}); // materiaPrima -> bool

  // Ingredientes não controlados em estoque (abate: false) por receita — referência para o comprador
  const ingredientesReceita = useMemo(() => {
    const mapa = new Map();
    producoes.forEach(r => {
      (r.ingredientes || []).filter(i => !i.abate && (i.nome || '').trim()).forEach(i => {
        const chave = i.nome.trim().toLowerCase();
        if (!mapa.has(chave)) mapa.set(chave, { nome: i.nome.trim(), usos: [] });
        mapa.get(chave).usos.push({ receita: r.nome, quantidade: i.quantidade, unidade: i.unidade || 'un' });
      });
    });
    return [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome));
  }, [producoes]);

  const copiarLista = async () => {
    const linhas = [`LISTA DE COMPRAS — ${fmtData(hoje())}`];
    const textoItem = ({ p, atual, brutoKg, liquidoKg, fc, fornecedor }) => {
      const kgTexto = brutoKg
        ? `${fmtNum(brutoKg)} kg bruto${fc ? ` (FC ${Math.round(fc * 100)}%)` : ''}`
        : liquidoKg
          ? `${fmtNum(liquidoKg)} kg`
          : `${fmtNum(Math.max((p.max || p.min) - atual, 0))} ${p.unidade}`;
      const fornTexto = fornecedor ? ` — fornecedor: ${fornecedor}` : '';
      return `${kgTexto}${fornTexto} (tem ${fmtNum(atual)} ${p.unidade})`;
    };
    agruparListaPorMateriaPrima(listaCompleta).forEach(e => {
      if (e.tipo === 'grupo') {
        const fornTexto = e.fornecedor ? ` — fornecedor: ${e.fornecedor}` : '';
        linhas.push(`• ${e.materiaPrima}: comprar ${fmtNum(e.brutoKg)} kg bruto${fornTexto}`);
        e.itens.forEach(it => linhas.push(`   └ ${it.p.nome}: ${it.brutoKg ? `${fmtNum(it.brutoKg)} kg` : `${fmtNum(it.sugerido)} ${it.p.unidade}`}`));
      } else {
        linhas.push(`• ${e.p.nome}: comprar ${textoItem(e)}`);
      }
    });
    if (listaManual.length) {
      linhas.push('', '— Adicionados manualmente —');
      listaManual.forEach(m => linhas.push(`• ${m.nome}: ${fmtNum(m.quantidade)} ${m.unidade}${m.origem ? ` (${m.origem})` : ''}`));
    }
    try {
      await navigator.clipboard.writeText(linhas.join('\n'));
      toast('Lista copiada! Cole onde precisar.', 'sucesso');
    } catch {
      toast('Não foi possível copiar automaticamente.', 'aviso');
    }
  };

  const removerManual = (id) => setListaManual(listaManual.filter(m => m.id !== id));
  const limparManuais = () => setListaManual([]);

  const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));

  // Sugestões de itens: produtos cadastrados + itens já comprados
  const itensSugeridos = useMemo(() => {
    const m = new Map();
    produtos.forEach(p => p.nome && m.set(p.nome.toLowerCase(), p.nome));
    compras.forEach(c => c.item && m.set(c.item.toLowerCase(), c.item));
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }, [produtos, compras]);

  const fornecedoresSugeridos = useMemo(() => {
    const m = new Map();
    compras.forEach(c => {
      const f = (c.fornecedor || '').trim();
      if (f) m.set(f.toLowerCase(), f);
    });
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }, [compras]);

  // Ao escolher um item já conhecido, pré-preenche o fornecedor do último recebimento dele
  const onItemChange = (valor) => {
    setForm(atual => {
      // quantas vêm na caixa é de cada item: a de 24 latas não vale para o óleo
      const prev = { ...atual, porCaixa: '' };
      const ultima = [...compras]
        .sort((a, b) => (b.ts || 0) - (a.ts || 0))
        .find(c => (c.item || '').toLowerCase() === valor.toLowerCase() && (c.fornecedor || '').trim());
      if (ultima && (!prev.fornecedor || fornecedorAuto)) {
        setFornecedorAuto(true);
        return { ...prev, item: valor, fornecedor: ultima.fornecedor, unidade: ultima.unidade || prev.unidade };
      }
      return { ...prev, item: valor };
    });
  };

  // Fator de correção do ingrediente que está sendo comprado + preparações que o usam.
  // O FC é do INGREDIENTE (matéria-prima), não de cada preparação: um único FC do filé
  // já cobre parmegiana, strogonoff, filé com fritas etc. — todas saem do mesmo estoque limpo.
  // ⚠️ O vínculo com o catálogo é por nome EXATO (ver o `prodExato` de salvar).
  // Isso decide coisas grandes e silenciosas: no Seco é o que faz a compra
  // virar (ou não) saldo — a tela promete "o que chegou entra no estoque ao
  // salvar" e quebrava a promessa sem avisar quando o nome não batia. Na
  // Produção, é o que liga a compra ao rendimento e ao custo.
  const vinculo = useMemo(() => {
    const digitado = form.item.trim();
    if (!digitado) return { estado: 'vazio' };
    const exato = produtos.find(p => p.ativo && (p.nome || '').trim().toLowerCase() === digitado.toLowerCase());
    if (exato) return { estado: 'ok', produto: exato };
    // Sugere o mais parecido para a pessoa não ter que caçar o nome certo.
    const alvo = digitado.toLowerCase();
    const parecido = produtos.find(p => {
      if (!p.ativo) return false;
      const n = (p.nome || '').toLowerCase();
      return n.includes(alvo) || alvo.includes(n);
    });
    return { estado: 'semVinculo', parecido };
  }, [form.item, produtos]);

  const itemInfo = useMemo(() => {
    const item = form.item.trim();
    if (!item) return null;
    const itemMin = item.toLowerCase();
    const prod = produtos.find(p => {
      const n = (p.nome || '').toLowerCase();
      if (!n) return false;
      const menor = n.length <= itemMin.length ? n : itemMin;
      if (menor.length < 4) return n === itemMin;
      return n === itemMin || n.includes(itemMin) || itemMin.includes(n);
    });
    const fc = prod ? fcEfetivo(prod, compras, aparas, desperdicio) : 0;
    const preparacoes = preparacoesDoItem(item, fichas);
    if (!fc && preparacoes.length === 0) return null;
    return { fc, preparacoes, prodNome: prod?.nome || item };
  }, [form.item, produtos, fichas, compras, aparas, desperdicio]);

  // ⚠️ NO SECO A COMPRA É A ENTRADA (22/12/2026): ligada a um item, ela é
  // gravada na unidade DELE, como já era na perda. A lista tinha sempre kg, unid
  // e caixa: "2 caixa" somava 2 latas no saldo, e 60 kg em sacos de 5 somavam 60
  // sacos. Quem recebe em caixa diz quantas vêm dentro. Nos outros estoques nada
  // muda: lá a compra é do insumo cru e não mexe no saldo.
  const itemDoSaldo = (temRecurso(modulo, 'compraEntraNoEstoque') && vinculo.produto) || null;
  const unidadeDoItem = itemDoSaldo?.unidade || 'unid';
  const unidades = !itemDoSaldo ? ['kg', 'unid', 'cx']
    : mesmaUnidade(unidadeDoItem, 'cx') ? [unidadeDoItem] : [unidadeDoItem, 'cx'];
  // o que a lista mostra é o que grava, mesmo se a última compra foi noutra
  const unidade = unidades.includes(form.unidade) ? form.unidade : unidades[0];
  const emCaixa = !!itemDoSaldo && unidade !== unidadeDoItem;
  const perguntaDaCaixa = mesmaUnidade(unidadeDoItem, 'unid')
    ? 'Quantas unidades vêm na caixa?' : `Quanto vem na caixa (${unidadeDoItem})?`;
  const digitada = parseFloat(form.quantidade);
  const medida = itemDoSaldo ? compraNaUnidadeDoItem({ ...form, unidade }, itemDoSaldo)
    : digitada > 0 ? { quantidade: digitada, unidade } : null;

  // Só quem tem a capacidade vê e grava custo. O campo some para os demais —
  // e mesmo que aparecesse, o banco recusaria a escrita em `precos`.
  const podeCusto = pode(sessao, permissoes, 'verFinanceiro');

  // Prévia do custo unitário enquanto digita: confere de imediato se o valor
  // foi digitado no campo certo (total da nota, não preço por quilo).
  const custoPrevisto = (() => {
    const v = parseFloat(form.valorTotal);
    return medida && Number.isFinite(v) && v > 0 ? v / medida.quantidade : null;
  })();

  const [salvando, setSalvando] = useState(false); // trava anti-duplo-toque
  // quem assina: com equipe, quem entrou pelo nome (Lote 2); sem, o seletor
  const quem = useQuemRegistra(form.responsavel);

  const handleSalvar = async () => {
    if (salvando) return; // toque repetido — já registrando
    if (quem.falta) { toast(AVISO_FALTA_QUEM, 'aviso'); return; }
    if (!form.item.trim() || !medida) {
      toast('Preencha o item e a quantidade.', 'aviso');
      return;
    }
    const v = validarDataRegistro(data);
    if (!v.ok) { toast('Não é possível registrar compra em data futura.', 'erro'); return; }
    // A trava sobe ANTES do await, igual às outras telas de registro: com o
    // diálogo aberto, `salvando` já precisa estar ligado — senão o segundo
    // toque abre outro diálogo e grava a compra duas vezes.
    setSalvando(true);
    if (v.confirmar) {
      const ok = await confirm({ titulo: 'Registro antigo', mensagem: `Esta compra é de ${v.dias} dias atrás (${fmtData(data)}). Confirma a data?`, confirmar: 'Sim, registrar' });
      if (!ok) { setSalvando(false); return; }
    }
    setTimeout(() => setSalvando(false), 800);
    // Vincula ao produto do catálogo quando o nome digitado é IGUAL (o match por
    // id é exato e blinda o FC/fornecedor contra ambiguidade de texto livre)
    const prodExato = produtos.find(p => p.ativo && (p.nome || '').trim().toLowerCase() === form.item.trim().toLowerCase());

    // ⚠️ `valorTotal` é retirado ANTES de gravar a compra. A compra vive em
    // `registros`, que TODO MUNDO do restaurante enxerga — deixar o valor ali
    // entregaria o custo dos insumos para a cozinha inteira e anularia a trava
    // da migração 20. O valor vai só para o documento `precos`, que o servidor
    // não entrega a quem não tem `verFinanceiro`.
    const { valorTotal, porCaixa, ...compraSemValor } = form;
    const emCaixas = embalagemDaCompra(medida);
    const compra = {
      ...compraSemValor, ...medida, data, responsavel: quem.nome,
      ...(prodExato ? { produtoId: prodExato.id } : {}), hora: fmtHora(),
      // o Histórico mostra a observação embaixo da quantidade
      ...(emCaixas ? { obs: emCaixas } : {}),
    };
    addCompra(compra);

    // Custo unitário = valor pago ÷ quantidade, na unidade em que foi comprado.
    // "Última compra manda" (decisão do dono): sobrescreve o anterior.
    if (podeCusto) {
      const novoPreco = precoDaCompra({ ...compra, valorTotal });
      // ⚠️ SOBRE A LISTA DE AGORA (23/12/2026): com "Registro antigo" aberto, outro
      // aparelho podia mudar um preço, e ele voltava ao de antes. E a compra
      // lançada com atraso não é a última: não passa por cima de uma mais nova.
      if (novoPreco) {
        setPrecos(agora => ((agora?.[compra.produtoId]?.em || '') > novoPreco.em
          ? agora : { ...(agora || {}), [compra.produtoId]: novoPreco }));
      }
      else if (String(valorTotal || '').trim() && !prodExato) {
        // Avisa em vez de descartar em silêncio: sem produto vinculado não há
        // a quem atribuir o custo, e a pessoa digitou o valor achando que valia.
        toast('Compra registrada, mas o valor não virou custo: o item não está no catálogo com este nome exato.', 'aviso', { duracao: 7000 });
      }
    }

    if (quem.nome) setPref('responsavel', quem.nome);
    // validade fica: a entrega costuma ter o mesmo lote
    setForm(prev => ({
      ...prev, item: '', quantidade: '', fornecedor: '', valorTotal: '', porCaixa: '',
      ...(itemDoSaldo ? { unidade: unidadeDoItem } : {}), // caixa se escolhe de novo a cada item
    }));
    if (!(podeCusto && String(form.valorTotal || '').trim() && !prodExato)) toast('Compra registrada!', 'sucesso');
  };

  return (
    <Layout title="Compras">
      <Abas opcoes={[ ['novo', '+ Nova compra'], ['lista', `Lista de compras${listaCompleta.length + listaManual.length ? ` (${listaCompleta.length + listaManual.length})` : ''}`], ]} valor={tab} aoTrocar={setTab} className="mb-4" />

      {foraDoSaldo.length > 0 && (
        <div role="note" className="mb-4 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-900 space-y-1">
          <p className="font-semibold">
            {plural(foraDoSaldo.length, 'compra ficou fora', 'compras ficaram fora')} do estoque, porque a unidade não é a do item:
          </p>
          {foraDoSaldo.slice(0, 3).map(({ compra, produto }) => (
            <p key={compra.id}>
              {fmtData(compra.data)} · {quantidadeDaCompra(compra)} de {produto.nome}, contado em {nomeDaUnidade(produto.unidade)}
            </p>
          ))}
          {foraDoSaldo.length > 3 && <p>E mais {foraDoSaldo.length - 3}.</p>}
          <p>Conte estes itens em Contagem física, ou remova a compra no Histórico e registre de novo.</p>
        </div>
      )}

      {tab === 'lista' && (
        <div className="space-y-3">
          <div className="bg-polo-beige border border-polo-gold/40 rounded-xl p-3 text-xs text-polo-navy">
            <strong>Automática:</strong> produtos abaixo do mínimo. <strong>Manual:</strong> itens adicionados ao planejar uma produção.
          </div>

          {/* Busca na lista */}
          {(listaCompleta.length > 0 || listaManual.length > 0) && (
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-600" aria-hidden="true"><Icon name="busca" size={16} /></span>
              <input aria-label="Pesquisar item ou categoria"
                type="text"
                value={busca}
                onChange={e => setBusca(e.target.value)}
                placeholder="Pesquisar item ou categoria…"
                className="w-full border border-gray-200 rounded-xl pl-9 pr-9 py-2.5 text-sm"
              />
              {busca && (
                <button onClick={() => setBusca('')} aria-label="Limpar busca"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-600 font-bold">×</button>
              )}
            </div>
          )}

          {listaCompleta.length === 0 && listaManual.length === 0 ? (
            <div className="bg-white rounded-xl p-8 text-center">
              <div className="flex justify-center mb-2 text-green-700" aria-hidden="true"><Icon name="check" size={28} /></div>
              <p className="text-sm font-semibold text-gray-700">Nada para comprar!</p>
              <p className="text-xs text-gray-500 mt-1">Nenhum produto está abaixo do mínimo.</p>
            </div>
          ) : b && lista.length === 0 && manualFiltrada.length === 0 ? (
            <div className="bg-white rounded-xl p-8 text-center">
              <div className="flex justify-center mb-2 text-gray-500" aria-hidden="true"><Icon name="busca" size={28} /></div>
              <p className="text-sm font-semibold text-gray-700">Nenhum item encontrado</p>
              <p className="text-xs text-gray-500 mt-1">Nada na lista corresponde a "{busca}".</p>
            </div>
          ) : (
            <>
              {listaAgrupada.length > 0 && (
                <div className="space-y-2">
                  <div className="flex justify-between items-center px-1">
                    <p className="titulo-secao">Abaixo do mínimo</p>
                    <span className="text-xs text-gray-600">{listaAgrupada.length} {listaAgrupada.length === 1 ? 'linha' : 'linhas'} • mais crítico primeiro</span>
                  </div>
                  {listaAgrupada.map((entrada) => {
                    // ── Linha de GRUPO (matéria-prima unificada) ──
                    if (entrada.tipo === 'grupo') {
                      const aberto = !!expandido[entrada.materiaPrima];
                      return (
                        <div key={`g-${entrada.materiaPrima}`} className="bg-white rounded-xl overflow-hidden border border-polo-gold/50">
                          <div className="px-4 py-2 bg-polo-beige border-b border-polo-gold/30 flex items-center justify-between">
                            <span className="text-xs font-bold text-polo-navy bg-polo-gold px-1.5 py-0.5 rounded uppercase">
                              Matéria-prima
                            </span>
                            <span className="text-xs text-polo-navy/60">{entrada.itens.length} produtos</span>
                          </div>
                          <div className="px-4 py-3 space-y-2">
                            <div className="font-semibold text-sm text-gray-900">{entrada.materiaPrima}</div>
                            <div className="bg-polo-navy rounded-lg px-3 py-2.5 flex items-center justify-between">
                              <div className="text-xs text-white/70">Comprar (bruto total)</div>
                              <div className="text-right">
                                {entrada.brutoKg != null ? (
                                  <div className="text-base font-bold text-polo-gold">{fmtNum(entrada.brutoKg)} kg</div>
                                ) : (
                                  <div className="text-base font-bold text-polo-gold">{fmtNum(entrada.sugerido)}</div>
                                )}
                                {entrada.liquidoKg != null && (
                                  <div className="text-xs text-white/75">líquido {fmtNum(entrada.liquidoKg)} kg somado</div>
                                )}
                              </div>
                            </div>
                            <button onClick={() => setExpandido(s => ({ ...s, [entrada.materiaPrima]: !aberto }))}
                              className="w-full flex items-center justify-between text-xs text-polo-navy font-semibold pt-1">
                              <span>{aberto ? 'Ocultar' : 'Ver'} detalhe por produto</span>
                              <span className={`transition-transform ${aberto ? 'rotate-180' : ''}`}>⌄</span>
                            </button>
                            {aberto && (
                              <div className="space-y-1.5 border-t border-gray-100 pt-2">
                                {entrada.itens.map(it => (
                                  <div key={it.p.id} className="flex items-center justify-between text-xs bg-gray-50 rounded-lg px-3 py-2">
                                    <div className="min-w-0">
                                      <div className="font-medium text-gray-800 truncate">{it.p.nome}</div>
                                      <div className="text-xs text-gray-500">
                                        tem {fmtNum(it.atual)} {it.p.unidade} • mín {fmtNum(it.p.min)}
                                        {it.fc != null && it.fc > 0 && ` • FC ${Math.round(it.fc * 100)}%`}
                                      </div>
                                    </div>
                                    <span className="font-bold text-polo-navy bg-white border border-gray-200 px-2 py-1 rounded-lg flex-shrink-0 ml-2">
                                      {it.brutoKg != null ? `${fmtNum(it.brutoKg)} kg` : `${fmtNum(it.sugerido)} ${it.p.unidade}`}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                            {entrada.fornecedor && (
                              <div className="text-xs text-gray-500 flex items-center gap-1">
                                <span aria-hidden="true"><Icon name="loja" size={14} /></span>
                                <span>Último fornecedor: <span className="font-semibold text-gray-700">{entrada.fornecedor}</span></span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    }
                    // ── Linha simples (item) ──
                    const { p, atual, brutoKg, liquidoKg, fc, fornecedor } = entrada;
                    const zerado = atual <= 0;
                    const pctMin = p.min > 0 ? Math.min(100, Math.round((atual / p.min) * 100)) : 0;
                    const urgencia = zerado ? 'zerado' : pctMin < 30 ? 'critico' : 'alerta';
                    return (
                      <div key={p.id} className="bg-white rounded-xl overflow-hidden border border-gray-100">
                        {/* Cabeçalho do card */}
                        <div className={`px-4 py-2 flex items-center justify-between
                          ${urgencia === 'zerado' ? 'bg-red-50 border-b border-red-100'
                            : urgencia === 'critico' ? 'bg-orange-50 border-b border-orange-100'
                            : 'bg-yellow-50 border-b border-yellow-100'}`}>
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`text-xs font-bold px-1.5 py-0.5 rounded uppercase flex-shrink-0
                              ${urgencia === 'zerado' ? 'bg-red-600 text-white'
                                : urgencia === 'critico' ? 'bg-orange-500 text-white'
                                : 'bg-yellow-400 text-yellow-950'}`}>
                              {urgencia === 'zerado' ? 'Zerado' : 'Abaixo do mínimo'}
                            </span>
                            <span className="text-xs text-gray-500 flex-shrink-0">{p.categoria}</span>
                          </div>
                          <span className={`text-xs font-semibold flex-shrink-0
                            ${urgencia === 'zerado' ? 'text-red-600' : urgencia === 'critico' ? 'text-orange-600' : 'text-yellow-700'}`}>
                            {pctMin}% do mínimo
                          </span>
                        </div>
                        {/* Corpo */}
                        <div className="px-4 py-3 space-y-2">
                          <div className="font-semibold text-sm text-gray-900">{p.nome}</div>
                          {/* Linha de estoque atual */}
                          <div className="flex items-center gap-3 text-xs text-gray-500">
                            <span>Tem: <span className={`font-bold ${zerado ? 'text-red-600' : 'text-gray-700'}`}>{fmtNum(atual)} {p.unidade}</span></span>
                            <span className="text-gray-300">|</span>
                            <span>Mín: <span className="font-semibold text-gray-700">{fmtNum(p.min)} {p.unidade}</span></span>
                            {p.max > 0 && <>
                              <span className="text-gray-300">|</span>
                              <span>Meta: <span className="font-semibold text-gray-700">{fmtNum(p.max)} {p.unidade}</span></span>
                            </>}
                          </div>
                          {/* Quantidade a comprar — destaque principal */}
                          <div className="bg-polo-navy rounded-lg px-3 py-2.5 flex items-center justify-between">
                            <div className="text-xs text-white/70">Comprar (bruto)</div>
                            <div className="text-right">
                              {brutoKg ? (
                                <>
                                  <div className="text-base font-bold text-polo-gold">{fmtNum(brutoKg)} kg</div>
                                  {fc != null && (
                                    <div className="text-xs text-white/75">
                                      líquido {fmtNum(liquidoKg)} kg • FC {Math.round(fc * 100)}% histórico
                                    </div>
                                  )}
                                  {fc == null && liquidoKg && (
                                    <div className="text-xs text-white/75">sem FC histórico ainda</div>
                                  )}
                                </>
                              ) : liquidoKg ? (
                                <div className="text-base font-bold text-polo-gold">{fmtNum(liquidoKg)} kg</div>
                              ) : (
                                <>
                                  <div className="text-base font-bold text-polo-gold">
                                    {fmtNum(Math.max((p.max || p.min) - atual, 0))} {p.unidade}
                                  </div>
                                  {p.unidade === 'unid' && !p.pesoUnidade && (
                                    <div className="text-xs text-amber-400">cadastre peso/unid para ver em kg</div>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                          {/* Fornecedor */}
                          <div className="text-xs text-gray-500 flex items-center gap-1">
                            <span aria-hidden="true"><Icon name="loja" size={14} /></span>
                            {fornecedor
                              ? <span>Último fornecedor: <span className="font-semibold text-gray-700">{fornecedor}</span></span>
                              : <span className="italic">Fornecedor não informado nas compras anteriores</span>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {manualFiltrada.length > 0 && (
                <div className="bg-white rounded-xl overflow-hidden">
                  <div className="bg-polo-gold px-4 py-2.5 flex justify-between items-center">
                    <h2 className="text-polo-navy text-sm font-bold">Adicionados manualmente</h2>
                    <button onClick={limparManuais} className="text-polo-navy/70 text-xs font-semibold">Limpar</button>
                  </div>
                  {manualFiltrada.map((m, i, arr) => (
                    <div key={m.id} className={`flex items-center justify-between px-4 py-3 ${i < arr.length - 1 ? 'border-b border-gray-100' : ''}`}>
                      <div className="min-w-0">
                        <div className="font-bold text-base text-polo-navy truncate">{m.nome}</div>
                        {m.origem && <div className="text-xs text-amber-700">{m.origem}</div>}
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                        <span className="font-bold text-polo-navy text-sm bg-polo-beige px-3 py-1.5 rounded-lg">
                          {fmtNum(m.quantidade)} {m.unidade}
                        </span>
                        <button onClick={() => removerManual(m.id)} aria-label={`Remover ${m.nome}`}
                          className="text-red-700 font-bold text-lg w-6">×</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {ingredientesReceita.length > 0 && (
                <div className="bg-white rounded-xl overflow-hidden border border-gray-100">
                  <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-100 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-polo-navy">Ingredientes de receita (referência)</p>
                      <p className="text-xs text-gray-500 mt-0.5">Não controlados em estoque — lembrete para o comprador.</p>
                    </div>
                    <span className="text-xs font-bold text-gray-500 bg-white border border-gray-200 rounded-full px-2 py-0.5 flex-shrink-0">
                      {ingredientesReceita.length} {ingredientesReceita.length === 1 ? 'item' : 'itens'}
                    </span>
                  </div>
                  {ingredientesReceita.map((item, i, arr) => (
                    <div key={item.nome} className={`px-4 py-3 ${i < arr.length - 1 ? 'border-b border-gray-50' : ''}`}>
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className="font-semibold text-sm text-gray-800">{item.nome}</span>
                        <span className="text-xs text-gray-600">· {item.usos.length} {item.usos.length === 1 ? 'receita' : 'receitas'}</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {item.usos.map((u, j) => (
                          <span key={j} className="text-xs bg-gray-50 border border-gray-200 rounded-full px-2 py-0.5 text-gray-600">
                            {u.receita} <span className="font-bold text-gray-800">{u.quantidade}{u.unidade}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-3">
                <button onClick={copiarLista}
                  className="flex-1 bg-polo-navy text-polo-gold font-bold py-3 rounded-xl text-sm">
                  Copiar lista
                </button>
                <button onClick={() => window.print()}
                  className="flex-1 border border-polo-navy text-polo-navy font-semibold py-3 rounded-xl text-sm">
                  Imprimir
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'novo' ? (
        <div className="space-y-4">
          {/* ⚠️ Condicionado ao recurso. O texto fixo dizia "não entra no
              estoque automaticamente" nos três estoques, mas no Seco
              `compraEntraNoEstoque` é true e o saldo mexe — o app afirmava o
              contrário do que fazia, e quem lia ia procurar uma tela de entrada
              que não existe ali, ou lançar em duplicidade em outro lugar. */}
          <div className="bg-blue-50 border border-blue-300 rounded-xl p-3 text-xs text-blue-900">
            {temRecurso(modulo, 'compraEntraNoEstoque')
              ? 'O que chegou entra no estoque ao salvar.'
              : 'Registre o que chegou cru. O estoque só muda quando a porção for produzida.'}
          </div>

          <div className="bg-white rounded-2xl border-2 border-polo-navy/10 p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="rotulo">Data</label>
                <input aria-label="Data" type="date" value={data} max={hoje()} onChange={e => setData(e.target.value)}
                  className="campo" />
              </div>
              <div>
                <label className="rotulo">
                  Fornecedor (opcional)
                  {fornecedorAuto && form.fornecedor && (
                    <span className="ml-1 text-xs font-bold text-polo-gold bg-polo-navy px-1.5 py-0.5 rounded">auto</span>
                  )}
                </label>
                <AutocompleteInput
                  value={form.fornecedor}
                  onChange={v => { setFornecedorAuto(false); set('fornecedor', v); }}
                  sugestoes={fornecedoresSugeridos}
                  placeholder="Nome do fornecedor"
                  className="campo"
                />
              </div>
            </div>

            {/* "quem" logo depois da data, como em todo lançamento (Lote 5):
                estava no fim do formulário, depois de tudo preenchido */}
            <QuemRegistra manual={form.responsavel} aoManual={v => set('responsavel', v)} />

            <div>
              <label className="rotulo">Item comprado</label>
              <AutocompleteInput
                value={form.item}
                onChange={onItemChange}
                sugestoes={itensSugeridos}
                placeholder="Ex: Filé Mignon, Frango Filé, Picanha..."
                className="campo"
              />
              <p className="text-xs text-gray-500 mt-1">Digite e escolha da lista — o fornecedor do último recebimento deste item entra sozinho.</p>

              {vinculo.estado === 'semVinculo' && (
                <div className="mt-2 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-900">
                  <p className="font-semibold">
                    {temRecurso(modulo, 'compraEntraNoEstoque')
                      ? 'Este item não está no catálogo — a compra NÃO vai entrar no estoque.'
                      : 'Este item não está no catálogo — não dá para calcular rendimento nem custo dele.'}
                  </p>
                  {vinculo.parecido ? (
                    <button type="button" onClick={() => onItemChange(vinculo.parecido.nome)}
                      className="mt-1.5 min-h-12 px-3 rounded-xl bg-polo-navy text-polo-gold font-bold text-sm">
                      Usar “{vinculo.parecido.nome}”
                    </button>
                  ) : (
                    <p className="mt-1">Cadastre-o em Meus itens, ou salve assim mesmo para só registrar a compra.</p>
                  )}
                </div>
              )}

              {itemInfo && (
                <div className="mt-2 bg-polo-beige border border-polo-gold/50 rounded-xl p-3 space-y-2">
                  {itemInfo.fc > 0 ? (
                    <p className="text-xs text-polo-navy">
                      <strong>{itemInfo.prodNome}</strong> perde{' '}
                      <strong>{Math.round(itemInfo.fc * 100)}%</strong> na limpeza. A lista de compras já pede a mais.
                    </p>
                  ) : (
                    <p className="text-xs text-polo-navy/80">
                      Sem perda de limpeza registrada para <strong>{itemInfo.prodNome}</strong>. Registre uma apara deste produto para a lista de compras acertar a quantidade.
                    </p>
                  )}
                  {itemInfo.preparacoes.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-polo-navy/70 mb-1">
                        Esse FC vale para as {itemInfo.preparacoes.length} preparações que usam este ingrediente:
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {itemInfo.preparacoes.map((pr, i) => (
                          <span key={i} className="text-xs bg-white text-polo-navy border border-polo-gold/40 rounded-full px-2 py-0.5">
                            {pr.preparacao}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Temperatura de recebimento: exigência de boas práticas (RDC 216) e
                a primeira coisa que um fiscal pergunta.

                ⚠️ SÓ onde existe câmara fria. No Estoque Seco isso não faz
                sentido: arroz, enlatado e descartável chegam em temperatura
                ambiente, e pedir a temperatura ali é campo que a pessoa aprende
                a ignorar — o que estraga o hábito de preencher onde importa.
                O recurso `armazenamento` é exatamente o que separa os dois. */}
            {temRecurso(modulo, 'armazenamento') && (
            <div>
              <label htmlFor="cmp-temp" className="rotulo">
                Temperatura no recebimento (°C) — opcional
              </label>
              <input id="cmp-temp" type="number" inputMode="decimal" step="0.1" value={form.temperatura}
                onChange={e => set('temperatura', e.target.value)}
                placeholder="Ex.: -18 congelado, 4 resfriado"
                className="campo" />
              {form.temperatura !== '' && !isNaN(parseFloat(form.temperatura)) && (
                <p className={`text-xs mt-1 ${avisoTemp(form.temperatura) ? 'text-orange-700 bg-orange-50 rounded-lg px-2 py-1' : 'text-green-700'}`}>
                  {avisoTemp(form.temperatura) || 'Dentro da faixa esperada.'}
                </p>
              )}
            </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                {/* "bruta" só faz sentido onde existe limpeza/porcionamento
                    depois. No Seco o pacote chega e é o item do estoque. */}
                <label className="rotulo">
                  {temRecurso(modulo, 'aparas') ? 'Quantidade bruta' : 'Quantidade'}
                </label>
                <CampoNumerico rotulo="Quantidade" step="0.1" valor={form.quantidade} aoMudar={v => set('quantidade', v)} />
              </div>
              <div>
                <label className="rotulo">Unidade</label>
                <select aria-label="Unidade" value={unidade} onChange={e => set('unidade', e.target.value)}
                  className="campo">
                  {unidades.map(u => <option key={u} value={u}>{rotuloDaUnidade(u)}</option>)}
                </select>
              </div>
            </div>
            {emCaixa && (
              <div>
                <label className="rotulo">{perguntaDaCaixa}</label>
                <CampoNumerico rotulo={perguntaDaCaixa} valor={form.porCaixa} aoMudar={v => set('porCaixa', v)} />
              </div>
            )}
            {itemDoSaldo && (
              <p className="text-xs text-gray-600">Este item é contado em {nomeDaUnidade(unidadeDoItem)}.</p>
            )}

            {/* VALIDADE DO PRODUTOR — a data impressa na embalagem.
                Antes o sistema CALCULAVA a validade do mantimento somando um
                prazo do cadastro à data de entrada. Isso inventa número: cada
                lote sai da fábrica com uma data diferente, e o que vale é a que
                está no pacote. Uma data só por entrega, porque o lote é o mesmo.
                Opcional de propósito — quem não preencher fica sem alerta de
                vencimento, e essa é uma escolha legítima de quem lança. */}
            {temRecurso(modulo, 'validadeDoProdutor') && (
              <div>
                <label htmlFor="cmp-val" className="rotulo">
                  Validade impressa na embalagem (opcional)
                </label>
                <input id="cmp-val" type="date" value={form.validade}
                  onChange={e => set('validade', e.target.value)}
                  className="campo" />
                <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                  Vale para tudo o que veio nesta entrega. Sem ela o item entra no estoque
                  normalmente, só não aparece nos alertas de vencimento.
                </p>
              </div>
            )}

            {podeCusto && (
              <div>
                <label className="rotulo">
                  Valor pago (opcional)
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-500">R$</span>
                  <input aria-label="Valor pago (opcional)" type="number" inputMode="decimal" min="0" step="0.01"
                    value={form.valorTotal} onChange={e => set('valorTotal', e.target.value)}
                    placeholder="total da nota deste item"
                    className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                </div>
                <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                  {custoPrevisto != null
                    ? `Fica ${custoEmReais(custoPrevisto)} por ${rotuloDaUnidade(medida.unidade)}. Atualiza o custo do item.`
                    : 'Vira o custo do item, usado no Financeiro. Não aparece para quem não tem acesso a custos.'}
                </p>
              </div>
            )}
          </div>

          <RodapeLancamento
            resumo={form.item.trim() && medida
              ? `${form.item.trim()} · ${quantidadeDaCompra(medida)}${form.fornecedor.trim() ? ` · ${form.fornecedor.trim()}` : ''}`
              : ''}
            rotulo="Registrar Compra" aoTocar={handleSalvar}
            desativado={!form.item.trim() || !medida || quem.falta} ocupado={salvando}
            falta={quem.falta ? AVISO_FALTA_QUEM : !form.item.trim() ? 'Para registrar, escreva o item comprado.'
              : !(digitada > 0) ? 'Para registrar, digite a quantidade.' : !medida ? 'Para registrar, diga quanto vem na caixa.' : ''} />
        </div>
      ) : null}
    </Layout>
  );
}
