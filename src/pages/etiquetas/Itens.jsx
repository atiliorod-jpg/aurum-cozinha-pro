import { useState, useMemo, useEffect, useId } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import Abas from '../../components/ui/Abas';
import Filtros from '../../components/ui/Filtros';
import Chave from '../../components/ui/Chave';
import Layout from '../../components/Layout';
import Botao from '../../components/Botao';
import Dialogo from '../../components/Dialogo';
import Aviso from '../../components/Aviso';
import PlanilhaDeItens from '../../components/PlanilhaDeItens';
import ConferirProntos from '../../components/ConferirProntos';
import RodapeLancamento from '../../components/lancamento/RodapeLancamento';
import GuiaImpressora from '../../components/GuiaImpressora';
import { useApp } from '../../store/AppContext';
import { useUI } from '../../store/UIContext';
import { BIBLIOTECA_ETIQUETAS, buscarNaBiblioteca, agruparPorCategoria } from '../../data/bibliotecaEtiquetas';
import { armazenamentosAtivos, listarArmazenamentos, prazosDoProduto, comEspelhoDePrazos, temAlgumPrazo, nomeDoArmazenamento } from '../../utils/armazenamento';
import { metodosDoProduto, normalizarMetodo, espelhoDosMetodos, metodosRepetidos, novoIdDeMetodo,
         temPrazo, prazoComHoras, listarEstados, passaDoTetoDaGeladeira, MAX_DIAS_NA_GELADEIRA } from '../../utils/metodos';
import PreviaEtiquetaItem from '../../components/PreviaEtiquetaItem';
import OrganizarGrupos from '../../components/OrganizarGrupos';
import { gruposDoProduto, comGrupos, ordemDosGrupos, nomeDeGrupo } from '../../utils/grupos';
import { medidaDoProduto, gramasDeMedida, saidaSemPrazo } from '../../utils/etiquetas';
import { useAuth } from '../../store/AuthContext';
import { produtoAtivo, soEtiquetas as ehSoEtiquetas } from '../../utils/produto';
import { casaBusca, normalizarBusca } from '../../utils/busca';
import { temRecurso } from '../../utils/modulos';
import { calcSugestoesMinMax } from '../../utils/sugestoes';
import { fatorCorrecaoProduto } from '../../utils/analise';
import { fmtNum, plural } from '../../utils/formatters';
import { controlaEstoque, controlaPorPadrao, normalizarUnidade, UNIDADES_COMUNS } from '../../utils/itens';
import { idDoNome } from '../../utils/planilhaItens';
import { anotarMudancasDeEstoque } from '../../utils/trilhaItens';
import Icon from '../../components/Icons';
import PrazosDoItem from '../../components/PrazosDoItem';
import { PILULA } from '../../components/QuemImprime';
import { lerMedida, textoDaMedida } from '../../utils/medida';

// "1kg" → "1 kg" (redesign, 25/11/2026: "kg · 1kg" na lista era ambíguo)
const medidaLegivel = (m) => {
  const l = lerMedida(m);
  return l.numero ? textoDaMedida(l.numero, l.unidade) : (l.livre || '');
};

// Campo numérico fica como texto enquanto edita (apagar funciona); converte ao salvar.
const numVazio = (v) => (v === 0 || v == null ? '' : String(v));

/**
 * Meus itens — o cadastro de itens dos DOIS planos.
 *
 * ⚠️ UM EDITOR SÓ (Lote 4 da auditoria, 14/10/2026). O Pro tinha dois:
 * esta ficha e Configurações → Produtos, mexendo no mesmo catálogo com campos
 * diferentes — o subgrupo e a cocção só existiam lá, a medida e a data de
 * abertura só aqui, e cada um gravava o prazo de um jeito. Agora a ficha tem
 * três partes: Etiqueta (os dois planos), Estoque e Produção (só no Pro). No
 * plano Etiquetas ela continua curta: cadastro de 12 campos para etiquetar
 * alface é onde o cliente desiste.
 *
 * ⚠️ AQUI TAMBÉM VIVEM AS "AVULSAS". Antes eram uma aba separada, com um
 * cadastro paralelo (`etiquetasAvulsas`) só para itens tipo "Leite aberto".
 * Eram duas listas para a mesma pergunta — "o que eu etiqueto?" — e a pessoa
 * tinha que saber de antemão em qual das duas procurar. O que diferenciava
 * uma avulsa era só a DATA SER DE ABERTURA em vez de manipulação, e isso
 * virou um campo do item (`tipoData`).
 */
export default function Itens() {
  const { produtos, setProdutos, categorias, setCategorias, prefs, modulo,
          saidasParaConsumo, compras, aparas, desperdicio, logAudit } = useApp();
  // as etiquetas coloridas de prazo da lista (redesign, 25/11/2026)
  const armazenamentosDaCasa = armazenamentosAtivos(prefs);
  const estadosDaCasa = listarEstados(prefs);
  const { toast, confirm } = useUI();
  const { sessao, impersonando } = useAuth();
  const soEtiq = ehSoEtiquetas(produtoAtivo(sessao, impersonando));
  const armazenamentos = armazenamentosAtivos(prefs);
  // todos (também os desligados): o método antigo pode estar num deles
  const todosArmazenamentos = listarArmazenamentos(prefs);
  const estados = listarEstados(prefs);
  // No Estoque Seco a etiqueta é sempre de ABERTURA (o lacrado já vem
  // etiquetado pelo fabricante) — a ficha nasce assim, e controlando estoque.
  const abertoPorPadrao = temRecurso(modulo, 'etiquetaDeAbertura');
  const tipoPadrao = abertoPorPadrao ? 'abertura' : 'fabricacao';
  // cocção e fator de correção só fazem sentido onde se limpa e porciona
  const temProducao = !soEtiq && temRecurso(modulo, 'aparas');

  const [aba, setAba] = useState('meus');   // 'meus' | 'biblioteca' | 'impressora'
  // ⚠️ TOCAR DE NOVO EM "MEUS ITENS" NA BARRA VOLTA À LISTA (31/12/2026): na aba
  // Impressora o toque não fazia nada. Cada toque é uma visita nova (`key`).
  const { key: visita } = useLocation();
  const [ultimaVisita, setUltimaVisita] = useState(visita);
  if (visita !== ultimaVisita) { setUltimaVisita(visita); setAba('meus'); }
  const [busca, setBusca] = useState('');
  // ⚠️ "CADASTRAR" DO RELATÓRIO DE DESPERDÍCIO (24/11/2026): o item que a
  // equipe registrou fora da lista chega aqui com ?novo=<nome> e a ficha já
  // abre com o nome (e a unidade) — ninguém redigita.
  const [params, setParams] = useSearchParams();
  const [editando, setEditando] = useState(() => {
    const nome = (params.get('novo') || '').trim().slice(0, 120);
    return nome ? { nome, categoria: categorias[0] || 'OUTROS', unidade: params.get('unidade') === 'unid' ? 'unid' : 'kg',
      tipoData: tipoPadrao, prazos: {}, medidaPadrao: '', marca: '', sif: '' } : null;
  }); // {produto} | {rascunho} | null
  useEffect(() => { if (params.get('novo')) setParams({}, { replace: true }); }, [params, setParams]);
  const [planilha, setPlanilha] = useState(false);
  const [organizando, setOrganizando] = useState(false);
  // "Escolher vários" dos prontos: null = desligado; senão, os ids marcados
  const [marcados, setMarcados] = useState(null);
  const [conferindo, setConferindo] = useState(null); // as fichas em conferência

  const meus = useMemo(() => produtos.filter(p => p.ativo !== false), [produtos]);
  const removidos = useMemo(() => produtos.filter(p => p.ativo === false), [produtos]);
  const meusFiltrados = useMemo(() => {
    // a busca acha pelo nome e por QUALQUER grupo do item ("almoço" acha o frango)
    return busca.trim() ? meus.filter(p => casaBusca(busca, p.nome, ...gruposDoProduto(p))) : meus;
  }, [meus, busca]);

  // ⚠️ Agrupado por categoria, sempre — nas duas abas, com a MESMA ordem.
  // "Proteínas na ala delas" é requisito do produto, não enfeite: lista corrida
  // de 200 itens é onde se perde tempo no meio do serviço.
  // ⚠️ A ORDEM É A DA LISTA DA CASA (Lote 11, parte 2): o dono ordena em
  // "Organizar grupos". Conta nova nasce com a da biblioteca, na ordem dela.
  // O cabeçalho é o grupo PRINCIPAL do item (o primeiro): item em dois grupos
  // não aparece duas vezes na lista.
  const ordemCategorias = useMemo(() => ordemDosGrupos(categorias), [categorias]);

  const gruposMeus = useMemo(
    () => agruparPorCategoria(meusFiltrados, ordemCategorias),
    [meusFiltrados, ordemCategorias]);

  const jaTenho = useMemo(() => new Set(meus.map(p => (p.nome || '').toLowerCase())), [meus]);
  const gruposBiblioteca = useMemo(() => agruparPorCategoria(buscarNaBiblioteca(busca)), [busca]);
  // redesign (26/11/2026): os grupos da biblioteca em pílulas, para achar sem rolar
  const gruposDaBiblioteca = useMemo(() => agruparPorCategoria(buscarNaBiblioteca('')).map(([c]) => c), []);
  const [grupoBib, setGrupoBib] = useState('');
  const gruposBibVisiveis = grupoBib && !busca.trim() ? gruposBiblioteca.filter(([c]) => c === grupoBib) : gruposBiblioteca;
  const subgruposExistentes = useMemo(
    () => [...new Set(produtos.map(p => (p.subgrupo || '').trim()).filter(Boolean))].sort(),
    [produtos]);

  // O item como está gravado (a ficha trabalha com uma cópia em texto).
  const original = editando?.id ? produtos.find(p => p.id === editando.id) : null;
  // Sugestão de mín/máx pelo consumo e o fator de correção automático — os
  // dois só do item aberto, e só no Pro (o Etiquetas não tem consumo).
  const sugestao = useMemo(() => {
    if (soEtiq || !original) return null;
    return calcSugestoesMinMax([original], saidasParaConsumo, undefined,
      prefs.diasMin || 3, prefs.diasMax || 6, prefs.minMaxPorDiaSemana)[original.id] || null;
  }, [soEtiq, original, saidasParaConsumo, prefs.diasMin, prefs.diasMax, prefs.minMaxPorDiaSemana]);
  const fcAuto = useMemo(
    () => (temProducao && original ? fatorCorrecaoProduto(original, compras, aparas, desperdicio) : null),
    [temProducao, original, compras, aparas, desperdicio]);

  // ⚠️ Adicionar da biblioteca ABRE A FICHA em vez de salvar direto. O dono
  // pediu, e está certo: o item pronto traz sugestões (prazo, armazenamento,
  // unidade) que dependem da casa. Salvar sem mostrar seria o app decidindo
  // validade por um restaurante que ele não conhece.
  const rascunhoDoPronto = (item) => ({
    origemBiblioteca: item.id,
    nome: item.nome,
    categoria: item.categoria,
    unidade: item.unidade,
    tipoData: item.tipoData || tipoPadrao,
    valeEmbalagem: !!item.valeEmbalagem,
    armazenamentoSugerido: item.armazenamentoSugerido,
    prazos: item.prazos || {},
    medidaPadrao: '', marca: '', sif: '',
  });
  const abrirDaBiblioteca = (item) => {
    if (jaTenho.has(item.nome.toLowerCase())) { toast(`"${item.nome}" já está nos seus itens.`, 'aviso'); return; }
    setEditando(rascunhoDoPronto(item));
  };

  // ⚠️ VÁRIOS PRONTOS DE UMA VEZ (31/12/2026): marcar só escolhe. Quem cadastra
  // é a janela de conferência, com os prazos à vista (ver ConferirProntos).
  const marcar = (ids, sim) => setMarcados(m => {
    const novo = new Set(m || []);
    ids.forEach(i => (sim ? novo.add(i) : novo.delete(i)));
    return novo;
  });
  const conferirMarcados = () => {
    // outro aparelho pode ter cadastrado um deles enquanto a pessoa escolhia
    const escolhidos = BIBLIOTECA_ETIQUETAS.filter(i => marcados.has(i.id) && !jaTenho.has(i.nome.toLowerCase()));
    if (!escolhidos.length) { setMarcados(new Set()); return; }
    setConferindo(escolhidos.map(item => {
      const r = rascunhoDoPronto(item);
      return { ...r, grupos: gruposDoProduto(r), metodos: metodosDaFicha(r, armazenamentos,
        abertoPorPadrao && armazenamentos.some(a => a.id === 'ambiente') ? 'ambiente' : null) };
    }));
  };
  const adicionarVarios = (fichas) => {
    const prontos = fichas.map(f => [f, dadosDaFicha(f)]);
    const novos = [...new Set(prontos.flatMap(([, d]) => d.grupos))].filter(g => !categorias.includes(g));
    if (novos.length) setCategorias([...categorias, ...novos]);
    const juntar = (lista) => prontos.reduce((l, [f, d]) => comItemNovo(l, d, f.origemBiblioteca), lista);
    setProdutos(juntar);
    anotarMudancasDeEstoque(logAudit, produtos, juntar(produtos));
    toast(fichas.length === 1 ? `"${fichas[0].nome}" cadastrado.` : `${fichas.length} itens cadastrados.`, 'sucesso');
    setConferindo(null); setMarcados(null); setBusca(''); setAba('meus');
  };

  const abrirItem = (p) => setEditando({
    ...p, prazos: prazosDoProduto(p), medidaPadrao: medidaDoProduto(p),
    min: numVazio(p.min), max: numVazio(p.max), estoqueInicial: numVazio(p.estoqueInicial),
    pesoUnidade: numVazio(p.pesoUnidade), coccao: numVazio(p.coccao),
  });

  const gravarItens = (lista) => {
    setProdutos(lista);
    anotarMudancasDeEstoque(logAudit, produtos, lista);
  };

  // A ficha preenchida (ou o pronto conferido) → o item como ele é gravado.
  const dadosDaFicha = (form) => {
    const nome = (form.nome || '').trim();
    // ⚠️ Onde ESTE item fica guardado. Sem isto a impressão pegava sempre o
    // primeiro armazenamento da lista, e azeite saía com "CONGELADO" na
    // etiqueta — erro que vai colado no pote. Derivado, sem pedir mais um
    // campo no formulário: manda o que o usuário escolheu, senão o único
    // estado que tem prazo preenchido, senão a sugestão da biblioteca.
    // ⚠️ MÉTODOS (Lote 11): o primeiro cartão É o padrão do item. E o
    // formato antigo (`prazos`) continua gravado, espelhado dos métodos — é o
    // que o estoque e os aparelhos com versão velha leem (ver utils/metodos.js).
    // Prazo em horas mostra o horário sempre; a chave fica gravada ligada.
    // ⚠️ "NÃO VENCE DEPOIS DE ABERTO" ZERA O PRAZO AO SALVAR: a marca só vale em
    // item sem prazo, e o número escondido na ficha continuaria mandando no
    // papel. No Estoque Seco, só o do aberto (o 1º): os outros são o prazo de
    // prateleira da embalagem FECHADA, que o estoque usa.
    const tipoData = form.tipoData || tipoPadrao;
    const valeEmbalagem = tipoData === 'abertura' && !!form.valeEmbalagem;
    const metodos = (form.metodos || []).map(normalizarMetodo)
      .map((m, i) => (valeEmbalagem && !(abertoPorPadrao && i > 0) ? { ...m, dias: 0, horas: 0, minutos: 0 } : m))
      .map(m => (prazoComHoras(m) ? { ...m, mostrarHora: true } : m));
    const prazos = metodos.length ? espelhoDosMetodos(metodos) : (form.prazos || {});
    const comPrazo = Object.entries(prazos).filter(([, v]) => Number(v) > 0).map(([k]) => k);
    const armazenamentoPadrao = metodos[0]?.armazenamento
      || form.armazenamentoPadrao
      || (comPrazo.length === 1 ? comPrazo[0] : null)
      || form.armazenamentoSugerido
      || comPrazo[0]
      || armazenamentos[0]?.id
      || 'congelado';

    return {
      ...comEspelhoDePrazos({
        nome,
        // o principal vira a `categoria`, que o estoque lê (ver utils/grupos.js)
        ...comGrupos({}, form.grupos?.length ? form.grupos : [form.categoria]),
        unidade: normalizarUnidade(form.unidade),
        tipoData,
        valeEmbalagem,
        armazenamentoPadrao,
        marca: (form.marca || '').trim(),
        sif: (form.sif || '').trim(),
        medidaPadrao: (form.medidaPadrao || '').trim(),
        // Mantem `gramatura` numerica quando a medida for em gramas puras: e o
        // campo que o app COMPLETO usa, e o cliente pode migrar de plano.
        gramatura: gramasDeMedida(form.medidaPadrao),
        // ⚠️ Zero quando não foi preenchido, NUNCA undefined: o item nasce um
        // produto estruturalmente válido, para o dia em que a conta virar o
        // plano completo e ele aparecer na Cozinha de Produção sem remendo.
        min: Number(form.min) || 0,
        max: Number(form.max) || 0,
        estoqueInicial: Number(form.estoqueInicial) || 0,
        pesoUnidade: Number(form.pesoUnidade) || 0,
        ativo: true,
        metodos,
      }, prazos),
      // ⚠️ O Pro grava a escolha EXPLÍCITA de controlar estoque. A regra do
      // tipo de data (utils/itens.js) só vale para item que nunca passou por
      // esta ficha; no Seco, por exemplo, ela diria "só etiqueta" para tudo.
      // No plano Etiquetas não grava nada: a conta não tem estoque, e no dia
      // do upgrade quem decide é a regra.
      ...(!soEtiq && {
        controlaEstoque: form.controlaEstoque ?? controlaPorPadrao(tipoData, abertoPorPadrao),
        subgrupo: (form.subgrupo || '').trim(),
      }),
      ...(temProducao && {
        entradaCozida: !!form.entradaCozida,
        coccao: Math.min(parseFloat(form.coccao) || 0, 90),
        // vazio = o app calcula pelas aparas e perdas; número = fixado à mão
        fcManual: String(form.fcPct ?? '').trim() !== '',
        ...(String(form.fcPct ?? '').trim() !== '' && { fcMedio: Math.min(parseFloat(form.fcPct) || 0, 90) / 100 }),
      }),
    };
  };

  const salvar = (form) => {
    const dados = dadosDaFicha(form);
    const nome = dados.nome;

    // categoria nova criada na hora entra no catálogo do restaurante
    const novos = dados.grupos.filter(g => !categorias.includes(g));
    if (novos.length) {
      setCategorias([...categorias, ...novos]);
    }

    if (form.id) {
      gravarItens(produtos.map(p => p.id === form.id ? { ...p, ...dados } : p));
      toast('Item atualizado.', 'sucesso');
    } else {
      gravarItens(comItemNovo(produtos, dados, form.origemBiblioteca));
      toast(`"${nome}" cadastrado.`, 'sucesso');
    }
    setEditando(null);
  };

  const remover = async (p) => {
    const ok = await confirm({
      titulo: `Remover "${p.nome}"?`,
      mensagem: soEtiq
        ? 'O item sai da lista. As etiquetas já impressas dele continuam como estão. Dá para devolver depois, em "Itens removidos".'
        : 'O item sai das listas. O histórico dele e as etiquetas já impressas ficam guardados. Dá para devolver depois, em "Itens removidos".',
      perigo: true, confirmar: 'Remover',
    });
    if (!ok) return;
    setProdutos(agora => agora.map(x => x.id === p.id ? { ...x, ativo: false } : x));
    toast(`"${p.nome}" removido.`, 'sucesso');
    setEditando(null);
  };

  // O "Ativo/Inativo" de Configurações → Produtos virou isto: o item removido
  // não some do catálogo (o histórico aponta para ele) e pode voltar.
  const devolver = (p) => {
    setProdutos(produtos.map(x => x.id === p.id ? { ...x, ativo: true } : x));
    toast(`"${p.nome}" voltou para a lista.`, 'sucesso');
  };

  // sal, açúcar, farinha: sem prazo de propósito, vale a validade da embalagem
  const daEmbalagem = (p) => (p.tipoData || tipoPadrao) === 'abertura' && !!p.valeEmbalagem && !temAlgumPrazo(p);
  const semPrazo = meus.filter(p => !temAlgumPrazo(p) && !daEmbalagem(p));
  const tiposSemPrazo = [...new Set(semPrazo.map(p => p.tipoData || tipoPadrao))];

  return (
    <Layout title="Meus itens">
      {/* ⚠️ `aria-pressed` diz QUAL ABA ESTÁ ABERTA. Sem ele o leitor de tela
          anunciava as duas igual ("Meus itens, botão") e a pessoa não tinha
          como saber onde estava — a cor era o único sinal. As seis barras de
          aba do app seguem esta mesma marcação.
          ⚠️ E é `aria-pressed`, não `role="tab"`: o padrão de abas da ARIA
          exige foco itinerante (só UMA aba alcançável por Tab, as outras pelas
          setas). Aqui elas são poucas e ficam todas no caminho do Tab, que num
          aparelho com teclado é melhor — trocar o modelo de teclado por causa
          de um anúncio seria arriscar o que já funciona. */}
      {/* ⚠️ A ABA IMPRESSORA VEIO DA TELA IMPRIMIR (23/11/2026, pedido do
          dono): lá ficou só etiquetar. Ver components/GuiaImpressora.jsx. */}
      <Abas opcoes={[['meus', `Meus itens (${meus.length})`], ['biblioteca', 'Adicionar prontos'], ['impressora', 'Impressora']]}
        valor={aba} aoTrocar={setAba} className="mb-4 print:hidden" />

      {/* ⚠️ REDESIGN (25/11/2026): a busca e o "Novo item" na mesma linha; a
          Planilha e o Organizar grupos viraram pílulas embaixo (eram três
          botões grandes empilhados, disputando a atenção) */}
      {aba !== 'impressora' && (
        <div className="flex gap-2 mb-3">
          <input type="text" value={busca} onChange={e => setBusca(e.target.value)}
            placeholder={aba === 'meus' ? 'Buscar item…' : 'Buscar item pronto (ex.: picanha, sal, alface)…'}
            aria-label="Buscar item"
            className="busca-grande flex-1 min-w-0" />
          {aba === 'meus' && (
            <Botao largura="auto" className="px-4 flex-shrink-0"
              onClick={() => setEditando({ nome: '', categoria: categorias[0] || 'OUTROS', unidade: 'kg', tipoData: tipoPadrao, prazos: {}, medidaPadrao: '', marca: '', sif: '' })}>
              <Icon name="mais" size={20} />Novo item
            </Botao>
          )}
        </div>
      )}

      {aba === 'impressora' ? (
        <GuiaImpressora />
      ) : aba === 'meus' ? (
        <>
          {semPrazo.length > 0 && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
              {plural(semPrazo.length, 'item está', 'itens estão')} sem prazo de validade. A etiqueta sai{' '}
              {tiposSemPrazo.length === 1
                ? `${saidaSemPrazo(tiposSemPrazo[0])}.`
                : `${saidaSemPrazo('fabricacao')}; nos de abertura, ${saidaSemPrazo('abertura')}.`}
            </p>
          )}

          <div className="flex gap-2 mb-4 flex-wrap">
            {/* Cadastro em massa: baixar, mexer no Excel, importar de volta */}
            <button type="button" onClick={() => setPlanilha(true)} className={PILULA}>
              <Icon name="relatorio" size={18} />Planilha
            </button>
            {/* os grupos da casa: criar, renomear, ordenar e apagar (Lote 11) */}
            <button type="button" onClick={() => setOrganizando(true)} className={PILULA}>
              <Icon name="lista" size={18} />Organizar grupos
            </button>
          </div>

          {meus.length === 0 ? (
            <div className="bg-white rounded-xl p-6 text-center">
              <p className="text-sm font-semibold text-polo-navy mb-3">Sua lista está vazia</p>
              <Botao onClick={() => setAba('biblioteca')} largura="auto" tamanho="sm">Ver itens prontos</Botao>
            </div>
          ) : gruposMeus.length === 0 ? (
            <p className="text-sm text-gray-600 text-center py-6 break-words">Nenhum item encontrado para “{busca}”.</p>
          ) : (
            <div className="space-y-4">
              {gruposMeus.map(([cat, itens]) => (
                <div key={cat}>
                  {/* o grupo com a contagem: "BOVINOS · 4 ITENS" */}
                  <p className="titulo-secao mb-1.5 px-1">{cat} · {itens.length} {itens.length === 1 ? 'item' : 'itens'}</p>
                  <div className="bg-white rounded-2xl border-2 border-polo-linha divide-y divide-polo-linha/60 overflow-hidden">
                    {itens.map(p => (
                      <button key={p.id} onClick={() => abrirItem(p)}
                        className="w-full text-left px-4 py-3 min-h-14 flex items-center gap-3 active:bg-polo-beige">
                        <span className="min-w-0 flex-1">
                          {/* ⚠️ "Picanha · 200 g · marca Aurum" (era "kg · 200g · Aurum") */}
                          <span className="block text-polo-navy leading-tight break-words">
                            <span className="font-bold text-lg">{p.nome}</span>
                            <span className="text-sm text-polo-tinta">
                              {medidaLegivel(medidaDoProduto(p)) && ` · ${medidaLegivel(medidaDoProduto(p))}`}
                              {p.marca && ` · marca ${p.marca}`}
                              {p.tipoData === 'abertura' && ' · data de abertura'}
                            </span>
                          </span>
                          {(temAlgumPrazo(p) || daEmbalagem(p)) && <PrazosDoItem produto={p} armazenamentos={armazenamentosDaCasa} estados={estadosDaCasa} />}
                          {gruposDoProduto(p).length > 1 && (
                            <span className="block text-xs text-gray-600 truncate">
                              também em {gruposDoProduto(p).slice(1).join(', ')}
                            </span>
                          )}
                        </span>
                        {/* no Pro, o item que não entra nas contas do estoque
                            precisa se anunciar: senão a pessoa procura ele na
                            Contagem e conclui que o cadastro se perdeu */}
                        {!soEtiq && !controlaEstoque(p) && (
                          <span className="text-xs font-semibold text-gray-700 bg-gray-100 rounded-full px-2 py-0.5 flex-shrink-0">
                            só etiqueta
                          </span>
                        )}
                        {!temAlgumPrazo(p) && !daEmbalagem(p) && (
                          <span className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 flex-shrink-0">
                            sem prazo
                          </span>
                        )}
                        <span aria-hidden="true" className="w-8 text-center text-polo-tinta text-2xl leading-none flex-shrink-0">›</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {removidos.length > 0 && (
            <details className="mt-6 bg-white rounded-xl">
              <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-700">
                Itens removidos ({removidos.length})
              </summary>
              <ul className="divide-y divide-gray-100 border-t border-gray-100">
                {removidos.map(p => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-1">
                    <span className="flex-1 min-w-0 text-sm text-gray-700 truncate">{p.nome}</span>
                    <button type="button" onClick={() => devolver(p)} aria-label={`Devolver ${p.nome} para a lista`}
                      className="min-h-12 px-3 text-sm font-bold text-polo-navy">
                      Devolver
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}

        </>
      ) : (
        <div className="space-y-4">
          {/* ⚠️ REDESIGN (26/11/2026): os grupos em pílulas (somem enquanto busca);
              "Já tenho" em verde e "+ Adicionar" com cara de botão. Sem voz aqui
              (decisão do dono: adicionar pronto é coisa de quem cuida do cadastro) */}
          {!busca.trim() && (
            <Filtros rotulo="Grupo da biblioteca" valor={grupoBib} aoTrocar={setGrupoBib} opcoes={gruposDaBiblioteca} />
          )}
          <button type="button" aria-pressed={!!marcados} onClick={() => setMarcados(marcados ? null : new Set())} className={PILULA}>
            <Icon name={marcados ? 'fechar' : 'check'} size={18} />{marcados ? 'Cancelar escolha' : 'Escolher vários'}
          </button>
          {gruposBibVisiveis.length === 0 ? (
            <p className="text-sm text-polo-tinta text-center py-6 break-words">
              Nada encontrado para “{busca}”. Dá para cadastrar do zero na aba Meus itens.
            </p>
          ) : gruposBibVisiveis.map(([cat, itens]) => {
            const livres = itens.filter(i => !jaTenho.has(i.nome.toLowerCase())).map(i => i.id);
            const todos = !!marcados && livres.length > 0 && livres.every(i => marcados.has(i));
            return (
            <div key={cat}>
              <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
                <p className="titulo-secao">{cat}</p>
                {marcados && livres.length > 0 && (
                  <button type="button" onClick={() => marcar(livres, !todos)} aria-label={`${todos ? 'Desmarcar' : 'Marcar'} todos de ${cat}`}
                    className="min-h-11 px-2 text-sm font-bold text-polo-navy underline flex-shrink-0">
                    {todos ? 'Desmarcar todos' : 'Marcar todos'}
                  </button>
                )}
              </div>
              <div className="bg-white rounded-2xl border-2 border-polo-linha divide-y divide-polo-linha/60 overflow-hidden">
                {itens.map(item => {
                  const tem = jaTenho.has(item.nome.toLowerCase());
                  const marcado = !!marcados?.has(item.id);
                  return (
                    <button key={item.id} disabled={tem}
                      onClick={() => (marcados ? marcar([item.id], !marcado) : abrirDaBiblioteca(item))}
                      aria-pressed={marcados && !tem ? marcado : undefined}
                      aria-label={tem ? `${item.nome} — Já tenho` : marcados ? `Marcar ${item.nome}` : `${item.nome} — Adicionar`}
                      className={`w-full text-left px-4 py-3 min-h-14 flex items-center gap-3 ${tem ? 'bg-polo-beige/50' : 'active:bg-polo-beige'}`}>
                      <span className="min-w-0 flex-1">
                        <span className={`block font-bold text-base break-words ${tem ? 'text-polo-tinta' : 'text-polo-navy'}`}>{item.nome}</span>
                        <span className="flex flex-wrap gap-1.5 mt-1">
                          <span className="rounded-md px-2 py-0.5 text-xs font-semibold bg-polo-beige text-polo-tinta ring-1 ring-inset ring-polo-linha">{item.unidade}</span>
                          {item.tipoData === 'abertura' && (
                            <span className="rounded-md px-2 py-0.5 text-xs font-semibold bg-amber-100 text-amber-900">Abertura</span>
                          )}
                        </span>
                      </span>
                      {tem ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-ok-suave text-ok-tinta px-3 py-1 text-xs font-bold flex-shrink-0">
                          <Icon name="check" size={14} />Já tenho
                        </span>
                      ) : marcados ? (
                        <span aria-hidden="true" className={`w-8 h-8 rounded-lg border-2 border-polo-navy inline-flex items-center justify-center flex-shrink-0 ${marcado ? 'bg-polo-navy text-polo-gold' : 'bg-white'}`}>
                          {marcado && <Icon name="check" size={20} />}
                        </span>
                      ) : (
                        <span aria-hidden="true" className="inline-flex items-center gap-1.5 min-h-11 px-3 rounded-xl border-2 border-polo-navy text-polo-navy text-sm font-bold flex-shrink-0">
                          <Icon name="mais" size={16} /><span className="estreito:hidden">Adicionar</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            );
          })}
          {marcados && (
            <RodapeLancamento desativado={!marcados.size} aoTocar={conferirMarcados}
              falta={marcados.size ? '' : 'Toque nos itens que a sua cozinha usa.'}
              rotulo={marcados.size ? `Conferir ${plural(marcados.size, 'item', 'itens')}` : 'Conferir'} />
          )}
        </div>
      )}

      {conferindo && (
        <ConferirProntos fichas={conferindo} armazenamentos={todosArmazenamentos}
          aoAdicionar={adicionarVarios} aoFechar={() => setConferindo(null)} />
      )}

      {editando && (
        <ModalItem
          inicial={editando}
          categorias={categorias}
          armazenamentos={armazenamentos}
          todosArmazenamentos={todosArmazenamentos}
          estados={estados}
          soEtiq={soEtiq}
          tipoPadrao={tipoPadrao}
          abertoPorPadrao={abertoPorPadrao}
          temProducao={temProducao}
          sugestao={sugestao}
          autoMinMax={!!prefs.autoMinMax}
          fcAuto={fcAuto}
          subgruposExistentes={subgruposExistentes}
          outrosNomes={meus.filter(p => p.id !== editando.id).map(p => p.nome)}
          onSalvar={salvar}
          onRemover={editando.id ? () => remover(editando) : null}
          onFechar={() => setEditando(null)}
        />
      )}

      {planilha && <PlanilhaDeItens soEtiq={soEtiq} aoFechar={() => setPlanilha(false)} />}
      {organizando && (
        <OrganizarGrupos produtos={produtos} setProdutos={setProdutos}
          categorias={categorias} setCategorias={setCategorias} aoFechar={() => setOrganizando(false)} />
      )}
    </Layout>
  );
}

// A lista com o item novo no lugar certo.
function comItemNovo(produtos, dados, origemBiblioteca) {
  // Id estável quando vem da biblioteca: assim "remover e adicionar de
  // novo" REATIVA o item em vez de criar um gêmeo invisível (remover aqui
  // é desativar, não apagar).
  const id = origemBiblioteca && `bib_${origemBiblioteca}`;
  const existente = id && produtos.find(p => p.id === id);
  if (existente?.ativo === false) return produtos.map(p => (p.id === id ? { ...p, ...dados, ativo: true } : p));
  if (id && !existente) return [...produtos, { ...dados, id }];
  // ⚠️ O MESMO PRONTO DUAS VEZES, com nomes da casa ("Molho da pizza" e
  // "Molho do bar"), são DOIS itens: o segundo sobrescrevia o primeiro, com
  // os prazos dele, e a tela dizia "cadastrado" (23/12/2026).
  // ⚠️ Item criado do zero: o id vem do nome, e nome REPETE. Sem o
  // sufixo, cadastrar "Molho" duas vezes gerava o mesmo id e o segundo
  // SOBRESCREVIA o primeiro em silêncio — a pessoa via "cadastrado" e o
  // item anterior sumia com os prazos dele.
  return [...produtos, { ...dados, id: idDoNome(dados.nome, produtos) }];
}

// Os cartões da ficha: os números ficam como texto enquanto edita.
// ⚠️ O ARMAZENAMENTO PADRÃO DO ITEM É SEMPRE O PRIMEIRO CARTÃO, mesmo sem
// prazo — e o primeiro cartão vira o padrão ao salvar. Sem isto, o item
// antigo cujo padrão não tinha prazo mudava de padrão só por ser salvo. O caso
// grave é o Estoque Seco: o item abre em temperatura ambiente e o "congelado"
// dele é o prazo de prateleira da embalagem FECHADA (540 dias no extrato);
// salvar a ficha fazia o pote aberto sair "CONGELADO" com 540 dias. A ficha
// antiga já fazia isso (o padrão ia para o único prazo preenchido).
// Item sem método nenhum abre com um cartão vazio: nunca zero cartões.
function metodosDaFicha(inicial, armazenamentos, padraoDoModulo = null) {
  const padrao = inicial.armazenamentoPadrao || inicial.armazenamentoSugerido || padraoDoModulo;
  const lista = metodosDoProduto({ ...inicial, armazenamentoPadrao: padrao })
    .map(m => ({ ...m, dias: numVazio(m.dias), horas: numVazio(m.horas), minutos: numVazio(m.minutos) }));
  const vazio = (armazenamento) => ({ id: novoIdDeMetodo(lista), armazenamento, estado: '', dias: '', horas: '', minutos: '', mostrarHora: true });
  if (padrao && !lista.some(m => m.armazenamento === padrao)) return [vazio(padrao), ...lista];
  if (lista.length) return lista;
  return [vazio(armazenamentos[0]?.id || 'congelado')];
}

function ModalItem({ inicial, categorias, armazenamentos, todosArmazenamentos = armazenamentos, estados = [],
  onSalvar, onRemover, onFechar, soEtiq,
  tipoPadrao = 'fabricacao', abertoPorPadrao = false, temProducao = false, sugestao = null,
  autoMinMax = false, fcAuto = null, subgruposExistentes = [], outrosNomes = [] }) {
  const [form, setForm] = useState(() => {
    // no Seco, o aberto fica em temperatura ambiente (ver produtoParaEtiqueta)
    const metodos = metodosDaFicha(inicial, armazenamentos,
      abertoPorPadrao && armazenamentos.some(a => a.id === 'ambiente') ? 'ambiente' : null);
    return {
    ...inicial,
    tipoData: inicial.tipoData || tipoPadrao,
    // a marca só vale sem prazo: a planilha pode ter dado um ao item marcado
    valeEmbalagem: !!inicial.valeEmbalagem && !temPrazo(metodos[0]),
    // ⚠️ Item que JÁ EXISTE abre com o que vale hoje (a escolha gravada, ou a
    // regra do tipo de data) — é o que as telas de estoque estão mostrando.
    // Item NOVO fica `undefined`: a chave acompanha o tipo de data até a
    // pessoa mexer nela (marcou "Abertura" → desliga sozinha).
    controlaEstoque: inicial.id ? controlaEstoque(inicial) : inicial.controlaEstoque,
    fcPct: inicial.fcManual ? String(Math.round((inicial.fcMedio || 0) * 100)) : '',
    prazos: Object.fromEntries(Object.entries(inicial.prazos || {}).map(([k, v]) => [k, numVazio(v)])),
    grupos: gruposDoProduto(inicial),
    metodos,
    };
  });
  // qual cartão está com a prévia aberta ("Ver etiqueta")
  const [previa, setPrevia] = useState(null);
  const [novaCat, setNovaCat] = useState('');
  const [criandoCat, setCriandoCat] = useState(false);
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));
  const id = useId();

  // ⚠️ O QUE FOI DIGITADO NÃO SE PERDE SEM PERGUNTA (23/12/2026, auditoria): o
  // ×, o Esc e o Voltar do Android saíam da ficha na hora. O "Cancelar" não
  // pergunta: ali a pessoa já disse o que quer.
  const { confirm } = useUI();
  const [comoAbriu] = useState(() => JSON.stringify(form));
  const sair = async () => {
    if (JSON.stringify(form) === comoAbriu
      || await confirm({ titulo: 'Sair sem salvar?', mensagem: 'O que você mudou nesta ficha se perde.', confirmar: 'Sair', cancelar: 'Continuar', perigo: true })) onFechar();
  };

  // ⚠️ Os grupos ATUAIS do item entram na lista mesmo fora da lista da casa
  // (grupo apagado, planilha antiga): senão não teria como desmarcá-los.
  const opcoes = [...categorias, ...form.grupos.filter(g => !categorias.includes(g))];
  // recolhido: no plano Etiquetas a ficha é curta de propósito, e 13 grupos
  // abertos ocupariam meia tela de botões
  const [vendoGrupos, setVendoGrupos] = useState(false);

  const valeEmbalagem = form.tipoData === 'abertura' && !!form.valeEmbalagem;
  const semPrazo = !valeEmbalagem && !(form.metodos || []).some(temPrazo);
  const repetidos = metodosRepetidos(form.metodos);
  // ⚠️ AVISA, NÃO TRAVA (31/12/2026): dois "Molho" na tela de imprimir ficam
  // iguais, e a equipe não sabe em qual tocar. Mas "Leite" de duas marcas existe.
  const nomeDigitado = normalizarBusca(form.nome || '').trim();
  const nomeRepetido = nomeDigitado ? outrosNomes.find(n => normalizarBusca(n || '').trim() === nomeDigitado) : null;
  const mudarMetodo = (i, patch) => setForm(p => ({ ...p, metodos: p.metodos.map((m, j) => (j === i ? { ...m, ...patch } : m)) }));
  // ⚠️ O cartão novo nasce num armazenamento que o item AINDA NÃO usa: com o
  // primeiro da lista, quase sempre sairia repetido, já com o aviso vermelho.
  const adicionarMetodo = () => setForm(p => {
    const livre = armazenamentos.find(a => !p.metodos.some(m => m.armazenamento === a.id))
      || armazenamentos[0];
    return { ...p, metodos: [...p.metodos, {
      id: novoIdDeMetodo(p.metodos), armazenamento: livre?.id || 'congelado', estado: '',
      dias: '', horas: '', minutos: '', mostrarHora: true,
    }] };
  });
  const removerMetodo = (i) => {
    setForm(p => ({ ...p, metodos: p.metodos.filter((_, j) => j !== i) }));
    setPrevia(null);
  };
  const inputCls = 'campo';
  const daBiblioteca = !!inicial.origemBiblioteca;
  const controla = form.controlaEstoque ?? controlaPorPadrao(form.tipoData, abertoPorPadrao);
  const porUnidade = normalizarUnidade(form.unidade) === 'unid';
  const minN = parseFloat(form.min), maxN = parseFloat(form.max);
  const resumoEstoque = [
    parseFloat(form.estoqueInicial) > 0 && `${inicial.id ? 'inicial' : 'tem hoje'} ${fmtNum(form.estoqueInicial)}`,
    minN > 0 && `mínimo ${fmtNum(form.min)}`,
    maxN > 0 && `máximo ${fmtNum(form.max)}`,
  ].filter(Boolean).join(' · ');
  const resumoProducao = [
    form.entradaCozida && `entra cozido${parseFloat(form.coccao) > 0 ? `, perde ${fmtNum(form.coccao)}%` : ''}`,
    String(form.fcPct || '').trim() !== '' && `fator de correção ${form.fcPct}%`,
  ].filter(Boolean).join(' · ');

  // o grupo criado aqui já entra marcado (e na lista da casa, ao salvar)
  const confirmarCat = () => {
    const c = nomeDeGrupo(novaCat);
    if (!c) return;
    setForm(p => ({ ...p, grupos: p.grupos.includes(c) ? p.grupos : [...p.grupos, c] }));
    setNovaCat(''); setCriandoCat(false);
  };
  // ⚠️ O item precisa de PELO MENOS UM grupo: sem nenhum ele cairia em
  // "OUTROS" sem ninguém pedir. Desmarcar o único não faz nada (o texto
  // embaixo diz por quê).
  const alternarGrupo = (g) => setForm(p => {
    if (!p.grupos.includes(g)) return { ...p, grupos: [...p.grupos, g] };
    if (p.grupos.length === 1) return p;
    return { ...p, grupos: p.grupos.filter(x => x !== g) };
  });
  const tornarPrincipal = (g) => setForm(p => ({ ...p, grupos: [g, ...p.grupos.filter(x => x !== g)] }));

  const tituloParte = 'text-sm font-bold text-polo-navy uppercase tracking-wide pt-2 border-t border-gray-100';

  return (
    <Dialogo aoFechar={sair} forma="ficha" largura="lg" camada={70} classeCaixa="space-y-4"
      fecharNoFundo={false}
      titulo={inicial.id ? 'Editar item' : daBiblioteca ? 'Conferir e adicionar' : 'Novo item'}>
      <>
        {daBiblioteca && (
          <p className="text-xs text-gray-600 bg-polo-beige rounded-lg px-2.5 py-2">
            Já preenchemos o que dá. <strong>Confira o prazo de validade</strong> — ele muda
            conforme o processo e a câmara da sua cozinha.
          </p>
        )}

        <div>
          <label htmlFor="mi-nome" className="rotulo">Nome</label>
          <input id="mi-nome" type="text" value={form.nome} autoFocus={!daBiblioteca}
            onChange={e => set('nome', e.target.value)}
            placeholder="Ex.: Molho de tomate da casa" className={inputCls} />
          {nomeRepetido && (
            <Aviso tom="atencao" className="mt-2">
              Você já tem “{nomeRepetido}” na lista. Mude o nome para a equipe não confundir os dois.
            </Aviso>
          )}
        </div>

        <div>
          {/* ⚠️ ERA "Onde fica", e isto é categoria, não lugar. Dois campos
              abaixo a MESMA ficha pergunta de verdade onde o item é guardado
              (congelado/resfriado, no bloco de prazos). Com os dois rótulos na
              tela, a pessoa respondia "geladeira" aqui e criava um grupo com
              nome de câmara. "Grupo" é a palavra que o próprio botão + Novo já
              usa no campo de baixo. */}
          {/* ⚠️ VÁRIOS GRUPOS (Lote 11, parte 2 — visto no Suflex): o item
              pode estar em "AVES" e em "ALMOÇO DE FUNCIONÁRIOS". O primeiro é
              o principal: é o cabeçalho dele nas listas e o que o estoque lê. */}
          <div className="flex items-center gap-2">
            <p id="mi-grupos" className="flex-1 min-w-0 text-xs text-gray-600">
              <span className="block font-semibold">Grupos</span>
              <span className="block text-sm font-bold text-polo-navy truncate">{form.grupos.join(' · ')}</span>
            </p>
            <button type="button" onClick={() => setVendoGrupos(v => !v)} aria-expanded={vendoGrupos}
              className="min-h-12 text-sm font-bold text-polo-navy border-2 border-polo-navy/20 rounded-xl px-3 flex-shrink-0">
              {vendoGrupos ? 'Fechar' : 'Escolher grupos'}
            </button>
          </div>
          {vendoGrupos && (
            <div className="mt-2 space-y-2">
              <div role="group" aria-labelledby="mi-grupos" className="flex flex-wrap gap-1.5">
                {opcoes.map(g => {
                  const marcado = form.grupos.includes(g);
                  return (
                    <button key={g} type="button" aria-pressed={marcado} onClick={() => alternarGrupo(g)}
                      className={`min-h-12 px-3 rounded-full border-2 text-sm font-bold flex items-center gap-1
                        ${marcado ? 'border-polo-navy bg-polo-beige text-polo-navy' : 'border-gray-200 text-gray-700'}`}>
                      {marcado && <span aria-hidden="true"><Icon name="check" size={14} /></span>}
                      {g}
                    </button>
                  );
                })}
              </div>
              {criandoCat ? (
                <div className="flex items-center gap-2">
                  <input type="text" value={novaCat} onChange={e => setNovaCat(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') confirmarCat(); }}
                    autoFocus placeholder="Nome do grupo (ex.: Almoço de funcionários)" maxLength={40}
                    aria-label="Nome do novo grupo" className={inputCls} />
                  <Botao onClick={confirmarCat} tamanho="sm" largura="auto">OK</Botao>
                  <button onClick={() => { setCriandoCat(false); setNovaCat(''); }}
                    className="min-h-12 text-sm text-gray-600 px-2">Cancelar</button>
                </div>
              ) : (
                <button type="button" onClick={() => setCriandoCat(true)}
                  className="min-h-12 text-sm font-bold text-polo-navy underline">
                  + Novo grupo
                </button>
              )}
              {form.grupos.length > 1 ? (
                <div>
                  <label htmlFor="mi-principal" className="rotulo">Grupo principal</label>
                  <select id="mi-principal" value={form.grupos[0]} onChange={e => tornarPrincipal(e.target.value)}
                    className={`${inputCls} bg-white min-h-12`}>
                    {form.grupos.map(g => <option key={g} value={g}>{g}</option>)}
                  </select>
                  <p className="text-xs text-gray-600 mt-1">
                    Nas listas, o item aparece neste grupo.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-gray-600">Toque para marcar mais de um. O item precisa de pelo menos um grupo.</p>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            {/* ⚠️ Texto livre com sugestões, e a grafia é acertada ao salvar
                ("Kg", "un" → kg, unid): o estoque compara a unidade como
                texto, e "un" não convertia peso para a lista de compras. */}
            <label htmlFor="mi-unid" className="rotulo">Unidade</label>
            <input id="mi-unid" type="text" value={form.unidade} list={`${id}-unidades`}
              onChange={e => set('unidade', e.target.value)} placeholder="kg, L, unid" className={inputCls} />
            <datalist id={`${id}-unidades`}>
              {UNIDADES_COMUNS.map(u => <option key={u} value={u} />)}
            </datalist>
          </div>
          <div>
            {/* Porcionamento: vira sugestão do campo Medida ao imprimir, para
                não digitar "150 g" a cada etiqueta. */}
            {/* ⚠️ TEXTO LIVRE, igual ao campo Medida da tela de impressão.
                Antes aqui era "Porção (g)", só numero em gramas — então um
                item de 1 kg nao tinha como ser cadastrado, e a tela de
                impressão (que aceita "1 kg") mostrava algo que o cadastro nao
                conseguia gerar. Dois campos para a mesma coisa, com regras
                diferentes, é onde o usuário conclui que o sistema está errado. */}
            <label htmlFor="mi-medida" className="rotulo">Medida padrão</label>
            <input id="mi-medida" type="text" value={form.medidaPadrao}
              onChange={e => set('medidaPadrao', e.target.value)}
              placeholder="ex.: 150 g, 1 kg, 500 mL" className={inputCls} />
          </div>
        </div>

        {!soEtiq && <h3 className={tituloParte}>Etiqueta</h3>}

        {/* ⚠️ Isto é o que antes fazia um item ser "avulso". O dono disse que
            não entendia a diferença na prática — e a explicação honesta é que
            ela é PEQUENA: os dois contam os dias a partir de hoje. O que muda
            é a PALAVRA IMPRESSA na etiqueta, e essa palavra importa para quem
            pega o pote na prateleira (e para o fiscal). Então o texto diz
            exatamente isso, em vez de sugerir uma diferença de cálculo que não
            existe. */}
        <div>
          {/* ⚠️ ESTA ESCOLHA DECIDE A PALAVRA QUE SAI IMPRESSA NO POTE, e era a
              menos visível da tela: o cartão escolhido se distinguia SÓ por uma
              borda dourada, que dá 2,40 de contraste contra o branco — abaixo
              do mínimo de 3 e, num aparelho com reflexo de cozinha,
              praticamente invisível. Agora são três sinais que não dependem de
              enxergar cor: a borda escura (navy), o fundo bege e um ✓.
              ⚠️ E `radiogroup`/`radio` em vez de dois botões soltos: sem isso o
              leitor de tela anunciava "Manipulação, botão" sem dizer qual das
              duas estava marcada — a informação que mais importa aqui. */}
          <p id="mi-tipodata" className="text-xs font-semibold text-gray-600 mb-1.5">O que aconteceu com o produto?</p>
          <div className="grid grid-cols-2 estreito:grid-cols-1 gap-2" role="radiogroup" aria-labelledby="mi-tipodata">
            {[['fabricacao', 'Manipulação', 'você porcionou, cortou ou cozinhou'],
              ['abertura', 'Abertura', 'você abriu a embalagem do fabricante']].map(([v, l, d]) => (
              <button key={v} type="button" onClick={() => set('tipoData', v)}
                role="radio" aria-checked={form.tipoData === v}
                className={`text-left rounded-lg p-2.5 border-2 transition-colors
                  ${form.tipoData === v ? 'border-polo-navy bg-polo-beige' : 'border-gray-200'}`}>
                <span className="flex items-center gap-1 text-sm font-bold text-polo-navy">
                  <span aria-hidden="true" className={form.tipoData === v ? 'opacity-100' : 'opacity-0'}><Icon name="check" size={16} /></span>
                  {l}
                </span>
                <span className="block text-xs text-gray-600 leading-tight mt-0.5">{d}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="mi-marca" className="rotulo">Marca / fornecedor</label>
            <input id="mi-marca" type="text" value={form.marca}
              onChange={e => set('marca', e.target.value)} placeholder="opcional" className={inputCls} />
          </div>
          <div>
            <label htmlFor="mi-sif" className="rotulo">SIF</label>
            <input id="mi-sif" type="text" value={form.sif}
              onChange={e => set('sif', e.target.value)} placeholder="opcional" className={inputCls} />
          </div>
        </div>

        <div>
          {/* ⚠️ O RÓTULO MUDA COM O tipoData, e é isto que tira a confusão do
              dono: para item aberto, a pergunta que a embalagem responde é
              "depois de aberto, dura quantos dias?" — o leite que diz
              "consumir em 3 dias após aberto" vira 3 aqui, e a etiqueta sai
              com a data certa. Perguntar "validade" genérica fazia parecer
              que era a validade de fábrica, que não é o que o app calcula. */}
          {/* ⚠️ TEXTO CURTO (23/11/2026, pedido do dono: "simplifique"). Eram
              três frases; a pergunta e uma linha bastam. */}
          <p className="text-xs font-semibold text-gray-600 mb-1.5">
            {form.tipoData === 'abertura' ? 'Quanto dura depois de aberto?' : 'Quanto dura depois de manipulado?'}
          </p>
          {/* ⚠️ SAL, AÇÚCAR, FARINHA (24/12/2026): abrir o pacote não muda a
              validade. Ligada, a chave tira os campos de prazo dos cartões. */}
          {form.tipoData === 'abertura' && (
            <div className="flex items-center gap-3 border-2 border-gray-200 rounded-xl px-3 py-1.5 mb-3">
              <span className="flex-1 min-w-0">
                <span id={`${id}-embalagem`} className="block text-sm font-bold text-polo-navy">Não vence depois de aberto</span>
                <span className="block text-xs text-gray-600">Sal, açúcar, farinha: vale a data da embalagem.</span>
              </span>
              <Chave ligada={valeEmbalagem} aoTrocar={v => set('valeEmbalagem', v)} rotuladoPor={`${id}-embalagem`} />
            </div>
          )}
          <p className="text-xs text-gray-600 mb-2">
            {valeEmbalagem
              ? 'A data se digita na hora de imprimir. Em branco, a etiqueta diz "VER EMBALAGEM".'
              : form.tipoData === 'abertura'
                ? 'O prazo vem na embalagem ("após aberto, consumir em 3 dias"). O principal já vem escolhido na hora de imprimir.'
                : 'Um método para cada jeito de guardar. O principal já vem escolhido na hora de imprimir.'}
          </p>
          {/* ⚠️ MÉTODOS EM CARTÕES (Lote 11, ideia do Suflex): antes eram um
              campo de dias para CADA armazenamento da casa, usado ou não, e um
              só prazo por armazenamento. Agora o item tem só os métodos que
              usa, o mesmo armazenamento pode repetir com um estado diferente,
              e o prazo pode ser em horas. */}
          <div className="space-y-3">
            {form.metodos.map((m, i) => {
              const base = `${id}-m${i}`;
              const titulo = i === 0 ? 'Método principal' : `Método ${i + 1}`;
              const repetido = repetidos.has(`${m.armazenamento}|${m.estado || ''}`);
              // no Seco, os outros cartões são o prazo da embalagem fechada
              const semCampos = valeEmbalagem && !(abertoPorPadrao && i > 0);
              const comHoras = prazoComHoras(m) && !semCampos;
              // ⚠️ O valor ATUAL entra na lista mesmo fora dela (armazenamento
              // desligado, estado apagado): um <select> sem a opção mostra a
              // primeira e, ao salvar, troca o método sem ninguém pedir.
              const opcoesArm = armazenamentos.some(a => a.id === m.armazenamento)
                ? armazenamentos
                : [{ id: m.armazenamento, nome: `${nomeDoArmazenamento(todosArmazenamentos, m.armazenamento)} (desligado)` }, ...armazenamentos];
              const opcoesEst = !m.estado || estados.some(e => e.id === m.estado)
                ? estados : [{ id: m.estado, nome: `${m.estado} (apagado)` }, ...estados];
              return (
                <div key={m.id} role="group" aria-labelledby={`${base}-t`}
                  className={`rounded-xl border-2 p-3 space-y-2 ${repetido ? 'border-red-300 bg-red-50' : 'border-gray-200'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p id={`${base}-t`} className="text-sm font-bold text-polo-navy">{titulo}</p>
                    {form.metodos.length > 1 && (
                      <button type="button" onClick={() => removerMetodo(i)}
                        aria-label={`Remover ${titulo.toLowerCase()}`}
                        className="min-h-12 px-2 text-sm font-bold text-red-700">
                        Remover
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor={`${base}-arm`} className="block text-xs text-gray-600 mb-1">Armazenamento</label>
                      <select id={`${base}-arm`} value={m.armazenamento}
                        onChange={e => mudarMetodo(i, { armazenamento: e.target.value })}
                        className={`${inputCls} bg-white min-h-12`}>
                        {/* só o nome: em meia largura, com a faixa, o celular
                            cortava no meio ("Refrigerado · 0°C..."). A faixa
                            aparece na prévia, que é o papel. */}
                        {opcoesArm.map(a => <option key={a.id} value={a.id}>{a.nome}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor={`${base}-est`} className="block text-xs text-gray-600 mb-1">Estado (opcional)</label>
                      <select id={`${base}-est`} value={m.estado || ''}
                        onChange={e => mudarMetodo(i, { estado: e.target.value })}
                        className={`${inputCls} bg-white min-h-12`}>
                        <option value="">Nenhum</option>
                        {opcoesEst.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                      </select>
                    </div>
                  </div>
                  {!semCampos && <div className="grid grid-cols-3 gap-2">
                    {[['dias', 'Dias', 3650], ['horas', 'Horas', 23], ['minutos', 'Minutos', 59]].map(([k, rotulo, max]) => (
                      <div key={k}>
                        <label htmlFor={`${base}-${k}`} className="block text-xs text-gray-600 mb-1">{rotulo}</label>
                        <input id={`${base}-${k}`} type="number" inputMode="numeric" min="0" max={max}
                          value={m[k] ?? ''} placeholder="0"
                          onChange={e => mudarMetodo(i, { [k]: e.target.value })}
                          className={inputCls} />
                      </div>
                    ))}
                  </div>}
                  <div className="flex items-center gap-3">
                    <span id={`${base}-hora`} className="flex-1 text-sm text-gray-800">Mostrar horário na etiqueta</span>
                    {/* ⚠️ Prazo em horas: a chave trava LIGADA. "Vence 14/10"
                        de um molho que dura 2 h não diz quando jogar fora. */}
                    <Chave ligada={comHoras || m.mostrarHora !== false} desativada={comHoras}
                      aoTrocar={v => mudarMetodo(i, { mostrarHora: v })} rotuladoPor={`${base}-hora`} />
                  </div>
                  <p className="text-xs text-gray-600">
                    {comHoras
                      ? 'Prazo em horas: o horário sai sempre, na manipulação e na validade.'
                      : m.mostrarHora === false ? 'As datas saem sem o horário.'
                        : semCampos ? 'A data de abertura sai com o horário.'
                          : 'A manipulação e a validade saem com o horário (a validade repete a hora da manipulação).'}
                  </p>
                  {passaDoTetoDaGeladeira(m, form.tipoData) && (
                    <Aviso tom="atencao">
                      A Anvisa aceita no máximo {MAX_DIAS_NA_GELADEIRA} dias na geladeira para alimento preparado (RDC 216/2004). Confirme com o responsável técnico.
                    </Aviso>
                  )}
                  {repetido && (
                    <p className="text-xs font-semibold text-red-700">
                      Já existe outro método com este armazenamento e este estado. Mude um dos dois ou remova este.
                    </p>
                  )}
                  <button type="button" onClick={() => setPrevia(previa === m.id ? null : m.id)}
                    aria-expanded={previa === m.id}
                    className="min-h-12 text-sm font-bold text-polo-navy underline">
                    {previa === m.id ? 'Esconder etiqueta' : 'Ver etiqueta'}
                  </button>
                  {previa === m.id && <PreviaEtiquetaItem item={form} metodo={semCampos ? { ...m, dias: 0, horas: 0, minutos: 0 } : m} />}
                </div>
              );
            })}
            <button type="button" onClick={adicionarMetodo}
              className="w-full min-h-12 rounded-xl border-2 border-dashed border-polo-navy/40 text-sm font-bold text-polo-navy">
              + Adicionar método
            </button>
          </div>
          {/* Aviso, não bloqueio — mas o texto antigo dizia que ficar em branco
              era "certo para item que segue a validade do fabricante", e o dono
              leu isso como "pode deixar vazio", o que está errado para quase
              tudo. Agora o padrão é PREENCHER, e o vazio é a exceção nomeada. */}
          {semPrazo && (
            <Aviso tom="atencao" className="mt-2">
              <strong>Sem prazo, a etiqueta sai {saidaSemPrazo(form.tipoData)}.</strong>{' '}
              {form.tipoData === 'abertura' ? 'Se a embalagem diz outro prazo, preencha.' : 'Deixe vazio só no que não vence.'}
            </Aviso>
          )}
        </div>

        {/* ⚠️ ESTOQUE E PRODUÇÃO SÓ EXISTEM NO PRO. Quem comprou só etiqueta
            não tem estoque para controlar, e mostrar mínimo/máximo ali seria
            oferecer tela que a conta não tem. */}
        {!soEtiq && (
          <>
            <h3 className={tituloParte}>Estoque</h3>
            <div>
              <div className="flex items-center gap-3">
                <span id={`${id}-controla`} className="flex-1 text-sm font-semibold text-gray-800">Controla estoque</span>
                <Chave ligada={controla} aoTrocar={v => set('controlaEstoque', v)} rotuladoPor={`${id}-controla`} />
              </div>
              <p className="text-xs text-gray-600">
                {controla
                  ? 'Aparece no Início, nas Entradas, nas Saídas e na Contagem.'
                  : 'Só etiqueta: não entra nas contas do estoque. Bom para o que é aberto e usado aos poucos, como leite e molho.'}
              </p>
            </div>

            {controla && (
              // ⚠️ RECOLHIDO de propósito: quem tem estoque abre uma vez, no
              // cadastro, e não vê mais. O resumo mostra o que já está
              // preenchido sem precisar abrir.
              <details className="border border-gray-200 rounded-lg">
                <summary className="cursor-pointer px-3 py-3 text-sm font-semibold text-gray-700">
                  Quantidade, mínimo e máximo
                  <span className="block text-xs font-normal text-gray-600">{resumoEstoque || 'opcional — dá para preencher depois'}</span>
                </summary>
                <div className="px-3 pb-3 space-y-3 border-t border-gray-100 pt-3">
                  <div className="grid grid-cols-3 gap-2">
                    {/* ⚠️ "Tem hoje" SÓ NO ITEM NOVO. No item que já tem lançamentos
                        o campo é o PONTO DE PARTIDA: digitar ali o que se contou hoje
                        somava em cima das entradas e saídas e o saldo dobrava. */}
                    {[['estoqueInicial', inicial.id ? 'Estoque inicial' : 'Tem hoje'], ['min', 'Mínimo'], ['max', 'Máximo']].map(([k, l]) => (
                      <div key={k}>
                        <label htmlFor={`mi-${k}`} className="block text-xs text-gray-600 mb-1">{l}</label>
                        <input id={`mi-${k}`} type="number" inputMode="decimal" min="0" step="any"
                          value={form[k] ?? ''} onChange={e => set(k, e.target.value)}
                          placeholder="0" className={inputCls} />
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-gray-600">
                    {inicial.id && 'Estoque inicial é o ponto de partida, antes dos lançamentos — para acertar o saldo de hoje, use a Contagem. '}
                    Abaixo do mínimo, o item vai para a lista de compras. 0 = sem meta.
                  </p>
                  {maxN > 0 && minN > maxN && (
                    <p className="text-xs text-orange-800 bg-orange-50 rounded-lg px-2 py-1.5">
                      O máximo ({fmtNum(form.max)}) está abaixo do mínimo ({fmtNum(form.min)}) — assim o item
                      aparece como BAIXO e EXCESSO ao mesmo tempo. Confira os dois valores.
                    </p>
                  )}
                  {autoMinMax ? (
                    <p className="text-xs text-gray-600">O mínimo e o máximo se ajustam sozinhos pelo consumo (mínimo e máximo automáticos ligados).</p>
                  ) : sugestao && (
                    <div className="flex items-center justify-between gap-2 bg-polo-beige border border-polo-gold/50 rounded-xl px-3 py-1">
                      <p className="text-xs text-polo-navy">
                        Pelo consumo dos últimos {sugestao.dias} dias:{' '}
                        <strong>mínimo {fmtNum(sugestao.min)} · máximo {fmtNum(sugestao.max)}</strong>
                      </p>
                      <button type="button" onClick={() => setForm(prev => ({ ...prev, min: String(sugestao.min), max: String(sugestao.max) }))}
                        className="min-h-12 text-sm font-bold text-polo-navy px-2 flex-shrink-0">
                        Aplicar
                      </button>
                    </div>
                  )}
                  {porUnidade && (
                    <div>
                      <label htmlFor="mi-peso" className="block text-xs text-gray-600 mb-1">Peso por unidade (g)</label>
                      <input id="mi-peso" type="number" inputMode="decimal" min="0"
                        value={form.pesoUnidade ?? ''} onChange={e => set('pesoUnidade', e.target.value)}
                        placeholder="ex.: 180" className={inputCls} />
                      <p className="text-xs text-gray-600 mt-1">Converte a lista de compras em kg (ex.: 120 unid de 130 g ≈ 15,6 kg).</p>
                    </div>
                  )}
                  <div>
                    <label htmlFor="mi-subgrupo" className="block text-xs text-gray-600 mb-1">Subgrupo (opcional)</label>
                    <input id="mi-subgrupo" type="text" list={`${id}-subgrupos`} value={form.subgrupo || ''}
                      onChange={e => set('subgrupo', e.target.value)}
                      placeholder="Ex.: Bovinos, Aves, Molhos base" className={inputCls} />
                    <datalist id={`${id}-subgrupos`}>
                      {subgruposExistentes.map(sg => <option key={sg} value={sg} />)}
                    </datalist>
                    <p className="text-xs text-gray-600 mt-1">Divide um grupo grande no Início (PROTEÍNAS → Bovinos, Aves, Peixes).</p>
                  </div>
                </div>
              </details>
            )}

            {temProducao && controla && (
              <>
                <h3 className={tituloParte}>Produção</h3>
                <details className="border border-gray-200 rounded-lg">
                  <summary className="cursor-pointer px-3 py-3 text-sm font-semibold text-gray-700">
                    Cocção e fator de correção
                    <span className="block text-xs font-normal text-gray-600">{resumoProducao || 'usados na lista de compras'}</span>
                  </summary>
                  <div className="px-3 pb-3 space-y-3 border-t border-gray-100 pt-3">
                    <div>
                      <div className="flex items-center gap-3">
                        <span id={`${id}-cozido`} className="flex-1 text-sm text-gray-800">Entra no estoque já cozido</span>
                        <Chave ligada={!!form.entradaCozida} cor="laranja" rotuladoPor={`${id}-cozido`}
                          aoTrocar={v => set('entradaCozida', v)} />
                      </div>
                      <p className="text-xs text-gray-600">Ex.: cupim cozido, carne de sol desfiada. Filé de frango entra cru (deixe desligado).</p>
                    </div>
                    {form.entradaCozida && (
                      <div>
                        <label htmlFor="mi-coccao" className="block text-xs text-gray-600 mb-1">Perda na cocção (%)</label>
                        <input id="mi-coccao" type="number" inputMode="numeric" min="0" max="90" step="1"
                          value={form.coccao ?? ''} onChange={e => set('coccao', e.target.value)}
                          placeholder="Ex.: 30" className={inputCls} />
                        <p className="text-xs text-gray-600 mt-1">A lista de compras pede mais cru para chegar ao cozido que falta.</p>
                      </div>
                    )}
                    <div>
                      <label htmlFor="mi-fc" className="block text-xs text-gray-600 mb-1">Fator de correção — perda na limpeza (%)</label>
                      <input id="mi-fc" type="number" inputMode="numeric" min="0" max="90" step="1"
                        value={form.fcPct ?? ''} onChange={e => set('fcPct', e.target.value)}
                        placeholder={fcAuto != null ? String(Math.round(fcAuto * 100)) : 'automático'} className={inputCls} />
                      <p className="text-xs text-gray-600 mt-1">
                        {fcAuto != null
                          ? `Vazio = automático: hoje ${Math.round(fcAuto * 100)}%, pelas aparas e perdas registradas. Preencha só para fixar outro valor.`
                          : 'Vazio = automático: o app calcula quando houver compras e aparas deste item. Preencha só para fixar um valor.'}
                      </p>
                    </div>
                  </div>
                </details>
              </>
            )}
          </>
        )}

        {/* redesign (25/11/2026): Cancelar em contorno; o principal de 72 px
            (56 no celular) */}
        <div className="flex flex-wrap gap-3 pt-1">
          <Botao variante="contorno" tamanho="lg" onClick={onFechar} className="flex-1">Cancelar</Botao>
          {/* método repetido trava: dois "Resfriado" sem estado, e a impressão
              não teria como saber qual dos dois prazos vale */}
          <Botao tamanho="lg" onClick={() => onSalvar(form)} disabled={!(form.nome || '').trim() || repetidos.size > 0} className="flex-1">
            {inicial.id ? 'Salvar' : 'Adicionar'}
          </Botao>
        </div>
        {onRemover && (
          <button onClick={onRemover} className="w-full min-h-12 text-red-700 text-sm font-bold">
            Remover item
          </button>
        )}
      </>
    </Dialogo>
  );
}
