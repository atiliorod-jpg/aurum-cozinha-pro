import { createContext, useContext, useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { PESSOAS_BASE, DESTINOS_APARA, rotuloMotivo } from '../data/produtos';
import { FICHAS_BASE } from '../data/fichas';
import { iniciarPresenca } from '../lib/presenca';
import { gerarDemoSeed, PRODUTOS_DEMO_ETIQUETAS, PREFS_DEMO_ETIQUETAS, SENHAS_EQUIPE_DEMO, PRECOS_DEMO } from '../data/demo';
import { comSenha, semOrfas, temSenha } from '../utils/senhaEquipe';
import { marcarUso, completarUso, nomesParados, semUso, podarUso, diaDeUso, DIAS_SEM_USO } from '../utils/usoEquipe';
import { ehFalhaDeRede, temInternet, aparelhoSemRede } from '../utils/conexao';
import { calcSugestoesMinMax, DIAS_MIN, DIAS_MAX } from '../utils/sugestoes';
import { consumoComoSaidas } from '../utils/turno';
import { conciliarAuditoria, confirmarAuditoria, listaNaTrilha } from '../utils/auditoria';
import { calcEstoquePuro } from '../utils/estoque';
import { useAuth } from './AuthContext';
import { supabase } from '../lib/supabase';
import {
  cacheGet, cacheSet, outboxGet, outboxMudar, outboxAdd, outboxAddVarios, outboxCount, outboxMortos, outboxSoNaMemoria, definirUsuarioDaFila,
} from '../lib/cache';
import { criarFilaDeEnvio, criarNovaTentativa, doServidor } from '../lib/filaDeEnvio';
import { criarEnvio } from '../lib/envioDosItens';
import { trocarRegistros, COPIA_SEM_INTERNET } from '../lib/restaurarCopia';
import { estaMorto, ressuscitar, morreuPorFaltaDeRede, temTropeco, naoChegou } from '../utils/outbox';
import { diferenca, aplicarDiferenca, igual } from '../utils/diferencaDeDoc';
import { ehMudancaDeDoc, itensDoDoc, comMudancas, vistasDosDocs, opcoesDaDiferenca, esperaAAdministracao } from '../utils/docsNaFila';
import { itensDePrefs, comMudancasDePrefs, mudancaDePrefs, subirPatches } from '../utils/prefsDaConta';
import { prefsDaCopia } from '../utils/copiaDeSeguranca';
import { lerParaACopia, outrasCozinhas } from '../lib/copiaCompleta';
import { juntarRegistros, criarRecentes, linhaDaBaixa } from '../utils/registrosNaTela';
import { juntarEtiquetas, temEstaEtiqueta, semEstaEtiqueta } from '../utils/etiquetasNaTela';
import { MODULO_PADRAO, moduloValido, chaveModulo, tipoModulo, lerTipo, ehTipoGlobal, catalogoDe, mesclarFixos, tipoBase, temRecurso, ehIdInstancia } from '../utils/modulos';
import { listarEstoques, moduloUtilizavel, acharEstoque, locaisPadrao } from '../utils/instancias';
import { cozinhaDeEtiquetas, acharUnidade, baseDoCatalogo, cozinhaDaFixa, cozinhasDaFixa } from '../utils/unidades';

// ⚠️ SEM UNIDADES DESDE 24/11/2026 (pedido do dono): "outro CNPJ" saiu do app
// inteiro — cada CNPJ é uma conta. A lista fica VAZIA, sempre, e todo o
// código que separava casas (etiqueta, seletor, relatórios, balanço) cai no
// caminho da conta de um estabelecimento só, que é o que sempre existiu
// (utils/unidades.js: "conta sem unidade extra se comporta exatamente como
// antes"). A tabela `unidades` continua no banco, sem uso — e sem linhas.
const SEM_UNIDADES = [];
import {
  ehChaveImpressas, linhaParaEtiqueta, janelaDaLista, etiquetasDoDocumentoAntigo,
  juntarNaLista, aplicarLinhaNaLista, emLotes,
} from '../utils/etiquetasLinhas';
import { buscarTodas, buscarTodasPorId } from '../lib/paginar';
import { lerRegistrosLocais, gravarRegistrosLocais } from '../lib/registrosLocais';
import { juntarDelta, pedirDesde, horaMaisNova } from '../utils/registrosDelta';
import { relatarErro } from '../lib/relatarErro';
import { CATEGORIAS_BIBLIOTECA } from '../data/bibliotecaEtiquetas';
import { produtoAtivo, soEtiquetas as ehSoEtiquetas, marcaDeUpgrade } from '../utils/produto';
import { comMetas, separarMetas, fatiarPorEstoque, visaoDoEstoque, comprasQueEntram } from '../utils/visaoEstoque';
import { calcLotes } from '../utils/lotes';
import { SECO_BASE, SECO_CATEGORIAS } from '../data/seco';
import { armazenamentosAtivos, comEspelhoDePrazos } from '../utils/armazenamento';
import { hoje, fmtHora, fmtNum } from '../utils/formatters';
import { registroDaBaixa, novaBaixaId, etiquetaComBaixa, codigoLegivel, candidatosDoCodigo } from '../utils/baixaEtiqueta';
import { quantidadeDaCompra } from '../utils/lancamento';
import { pode } from '../utils/permissoes';

// Valores iniciais (usados ao criar um restaurante novo / sem internet no 1º uso)
const CAT = {
  // ⚠️ CONTA NOVA COMEÇA VAZIA, nos dois planos (decisão do dono, 14/10/2026).
  // O Pro nascia com dois itens de exemplo ("Filé (exemplo — edite ou
  // apague)"), que a pessoa tinha de apagar antes de cadastrar o que usa. Quem
  // preenche é a biblioteca de itens prontos (Meus itens → Adicionar prontos),
  // e as categorias são as dela, como no Etiquetas.
  produtos:   [],
  categorias: [...CATEGORIAS_BIBLIOTECA],
  pessoas:    PESSOAS_BASE,
  destinos:   DESTINOS_APARA,
  fichas:     FICHAS_BASE,
  producoes:  [],
  // Destinos de saída (editáveis em Config). "Cozinha de Finalização" é FIXO:
  // enviar para ele é o que faz o item aparecer como recebimento do outro lado.
  locais:     [
    { id: 'finalizacao', nome: 'Cozinha de Finalização', fixo: true },
    { id: 'salao', nome: 'Salão' },
  ],
  // Itens adicionados manualmente à lista de compras (ex.: faltantes de uma
  // produção planejada). Cada item: { id, nome, unidade, quantidade, origem }
  listaManual: [],
  // Etiquetas avulsas: itens FORA do estoque que a cozinha etiqueta mesmo assim
  // (ex.: "Leite aberto"). Cada item: { id, nome, tipoData: 'fabricacao'|'abertura', diasValidade }
  etiquetasAvulsas: [],
  // Etiquetas FÍSICAS já impressas (uma por pote), com id de lote e status.
  // Fica em catálogo (não em registros) porque os registros são carregados
  // TODOS a cada abertura do app — milhares de etiquetas ali dentro deixariam
  // o start lento no tablet. Aqui o histórico é podado (ver podarEtiquetas).
  etiquetasImpressas: [],
  // Matriz de permissões da equipe. Chave PRÓPRIA (não dentro de prefs) porque
  // a migração 18 só deixa a DIRETORIA gravar `permissoes` — dentro de prefs
  // qualquer membro reescrevia a matriz que o restringia.
  permissoes: {},
  // Tabela de custos: { <produtoId>: { custo, unidade, em, fornecedor } }.
  // Chave PRÓPRIA e da conta (sem namespace de módulo), protegida pela
  // migração 20 — quem não tem `verFinanceiro` simplesmente NÃO RECEBE esta
  // linha do servidor. Por isso o padrão é {} e nunca uma exceção: para essa
  // pessoa o app funciona igual, só sem número de dinheiro.
  precos: {},
  // Registro dos estoques criados pelo dono. As TRÊS raízes não entram aqui:
  // são sintetizadas na leitura, então conta que nunca criou instância não tem
  // documento nenhum e não há o que migrar. Só a diretoria grava (migração 22).
  estoques: {},
  // Senha de 4 números de cada nome da equipe, para imprimir no nome dela
  // (13/10/2026): { [nome]: { s: sal, h: hash, i: voltas } }. Chave PRÓPRIA
  // e da conta. NÃO é semeada: documento ausente = ninguém tem senha. Ver o
  // limite honesto em utils/senhaEquipe.js.
  senhasEquipe: {},
  // Último uso de cada nome da equipe e os dias em que a cozinha usou o app
  // (23/11/2026): quem fica 60 dias de uso sem entrar sai da lista. Da
  // conta, como as senhas, e também NÃO é semeado. Ver utils/usoEquipe.js.
  usoEquipe: {},
  prefs:      { responsavel: '', turno: 'Manhã', destino: '', guia: true },
};

// Padrões de catálogo POR MÓDULO. O seco tem itens e categorias próprios e não
// usa receita/produção — quem abre o módulo pela primeira vez vê exemplos do
// seu ramo, não filé e molho.
const catalogosPadrao = (mod, soEtiquetas = false) => {
  // ⚠️ Plano Aurum Etiquetas começa com "Meus itens" VAZIO, e isso é regra do
  // produto. Semear o catálogo de exemplo aqui entregaria ao cliente uma lista
  // de carnes que não é dele — ele teria que APAGAR item por item antes de
  // cadastrar o que realmente usa, que é o oposto de facilitar. Quem preenche
  // é a biblioteca de itens prontos (data/bibliotecaEtiquetas.js), item a
  // item, com a ficha aberta para conferência.
  // As CATEGORIAS vêm da biblioteca: sem elas o primeiro cadastro não teria
  // onde classificar o item, e classificar é requisito desta tela.
  if (soEtiquetas) {
    return { ...CAT, produtos: [], categorias: [...CATEGORIAS_BIBLIOTECA], fichas: [], producoes: [], listaManual: [] };
  }
  return mod === 'seco'
    ? { ...CAT, produtos: SECO_BASE, categorias: SECO_CATEGORIAS, fichas: [], producoes: [], listaManual: [] }
    : CAT;
};

// tipo no banco → rótulo legível para a trilha de auditoria
const ROTULO = {
  compra: 'compra', entrada: 'entrada', saida: 'saída',
  apara: 'apara', perda: 'perda', ajuste: 'contagem física',
};

// Linha do banco ↔ registro do app
const semIdTs = ({ id, ts, ...resto }) => resto;
const linhaParaRegistro = (row) => ({ id: row.id, ts: Number(row.ts), ...row.dados });

// Preferências de APARELHO (ficam só no tablet, não sincronizam):
// "último responsável/turno/destino" são conveniência local de cada aparelho.
// As demais (ex.: autoMinMax) são do restaurante e vão para a nuvem.
// ⚠️ `ultimoArmazenamento` é HÁBITO DE QUEM IMPRIME, não regra da casa: a
// cozinha e o estoque seco usam estados diferentes no mesmo item, e subir
// isso para a nuvem faria um tablet mudar o padrão do outro no meio do turno.
const PREFS_APARELHO = ['responsavel', 'turno', 'destino', 'ultimoArmazenamento'];
const soRestaurante = (p) => { const o = { ...p }; PREFS_APARELHO.forEach(k => delete o[k]); return o; };
const soAparelho = (p) => { const o = {}; PREFS_APARELHO.forEach(k => { if (p[k] !== undefined) o[k] = p[k]; }); return o; };

// ── Avisos para a tela (o UIContext escuta) ─────────────────
const avisa = (nome, detail) => { try { window.dispatchEvent(new CustomEvent(nome, { detail })); } catch { /* sem window (SSR/teste) */ } };

// Uma escrita foi barrada pelo modo suporte (só leitura, ou o que é só da casa),
// para não exibir um "sucesso" enganoso ao super-admin (AUR-SUP-002).
const avisaBloqueioLeitura = () => avisa('escrita-bloqueada');

// O servidor recusou em DEFINITIVO e o lançamento foi desfeito. A UI escuta e
// mostra — este app tem histórico de mostrar sucesso quando o banco recusou, e
// esse é o evento que quebra o silêncio.
const avisaErroDefinitivo = (msg) => avisa('registro-recusado', msg);

// O que a fila mandou voltou com má notícia: a baixa pela etiqueta foi desfeita
// (outro aparelho levou a última embalagem), a alteração do desperdício chegou
// tarde. ⚠️ Até 22/12/2026 ninguém escutava o aviso da baixa, e ela voltava
// atrás calada.
const avisaDaFila = (texto) => avisa('aviso-da-fila', texto);
const MOTIVO_BAIXA_DESFEITA = {
  ja_baixada: 'Esta embalagem já tinha saído por outro aparelho. A baixa repetida foi desfeita.',
  poucos_potes: 'Não há tantas embalagens com este código. A baixa foi desfeita.',
  avulsa: 'Esta etiqueta não tem item do estoque. A baixa foi desfeita.',
  nao_encontrada: 'O banco não achou esta etiqueta. A baixa foi desfeita.',
};

// De quem é cada documento (utils/docsNaFila.js conta como eles sobem):
//  • da CONTA inteira → chave crua. A equipe e a matriz de permissões valem em
//    todas as cozinhas. Pôr o nome da cozinha em 'permissoes' era grave:
//    'seco::permissoes' escapava do filtro da policy (que olha a chave) e
//    qualquer membro conseguia reescrever a matriz por ali.
//  • do CATÁLOGO → a chave de onde vem a lista de itens (a Finalização lê a da
//    Produção).
//  • o resto → a chave da própria cozinha.
const DOCS_DA_CONTA = ['pessoas', 'permissoes', 'precos', 'estoques', 'senhasEquipe', 'usoEquipe'];
const DOCS_DO_CATALOGO = ['produtos', 'categorias', 'fichas'];
// o nome dele em dadosRef, quando não é o mesmo
const NOME_NA_TELA = { produtos: 'produtosCat', estoques: 'estoquesDoc' };

// tipo do lançamento → a lista onde ele mora
const LISTA_DO_TIPO = { compra: 'compras', entrada: 'entradas', saida: 'saidas', apara: 'aparas', perda: 'desperdicio', ajuste: 'ajustes' };
const linhaDoRegistro = (rid, cozinha, tipo, reg) => ({
  // tipo com a cozinha embutida ('seco:entrada') — é o que separa os estoques
  id: reg.id, restaurante_id: rid, tipo: tipoModulo(cozinha, tipo), ts: reg.ts || Date.now(), dados: semIdTs(reg), deleted: false,
});
const semEle = (id) => (lista) => lista.filter(x => x.id !== id);
const novoIdDeRegistro = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

// Modo demonstração: rid 'demo' NUNCA fala com o Supabase — tudo fica só no
// cache local do navegador (apagado ao sair). Retorna o rid quando é de nuvem.
const nuvemDe = (r) => (r && r !== 'demo' ? r : null);

// Prazo para o servidor responder quando a pessoa está esperando na tela
// (criar e zerar senha da equipe — ver salvarMesclando).
const PRAZO_DO_SERVIDOR_MS = 15_000;
function comPrazo(promessa, ms) {
  let relogio;
  return Promise.race([
    Promise.resolve(promessa).finally(() => clearTimeout(relogio)),
    new Promise((pronto) => { relogio = setTimeout(() => pronto(null), ms); }),
  ]);
}

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const { sessao, impersonando, administracaoAberta, confirmacao } = useAuth() || {};
  // Produto contratado — decide se o catalogo nasce vazio (plano Etiquetas).
  const soEtiq = ehSoEtiquetas(produtoAtivo(sessao, impersonando));
  // Em modo suporte, o super-admin carrega o restaurante impersonado em SOMENTE
  // LEITURA — nada é escrito na conta do cliente (o RLS também bloqueia).
  const rid = impersonando?.restauranteId || sessao?.restauranteId || null;
  // Modo suporte: somente leitura, EXCETO quando o cliente autorizou "ver e
  // editar" (24h) — aí o RLS (migration7) também libera a escrita do super-admin.
  const soLeitura = !!impersonando && !impersonando.podeMexer;

  // ── Estado (hidratado do cache → rede) ─────────────────────
  const [produtosCat, setProdutosRaw]    = useState(CAT.produtos); // catálogo COMPARTILHADO
  const [categorias,  setCategoriasRaw]  = useState(CAT.categorias);
  const [pessoas,     setPessoasRaw]     = useState(CAT.pessoas);
  const [destinos,    setDestinosRaw]    = useState(CAT.destinos);
  const [fichas,      setFichasRaw]      = useState(CAT.fichas);
  const [producoes,   setProducoesRaw]   = useState(CAT.producoes);
  const [locais,      setLocaisRaw]      = useState(CAT.locais);
  const [listaManual, setListaManualRaw] = useState(CAT.listaManual);
  const [etiquetasAvulsas, setEtiquetasAvulsasRaw] = useState(CAT.etiquetasAvulsas);
  const [etiquetasImpressas, setEtiquetasImpressasRaw] = useState(CAT.etiquetasImpressas);
  const [permissoes, setPermissoesRaw] = useState(CAT.permissoes);
  // quem pode gravar o catálogo (a mesma regra que o banco confere na M56)
  const podeCatalogoRef = useRef(false);
  podeCatalogoRef.current = !soLeitura && !!sessao && pode(sessao, permissoes, 'gerenciarProdutos'); // eslint-disable-line react-hooks/refs
  const [precos,      setPrecosRaw]      = useState(CAT.precos);
  const [estoquesDoc, setEstoquesDocRaw] = useState(CAT.estoques);
  const [senhasEquipe, setSenhasEquipeRaw] = useState(CAT.senhasEquipe);
  const [usoEquipe, setUsoEquipeRaw] = useState(CAT.usoEquipe);
  // sem unidades (24/11/2026): ver SEM_UNIDADES lá em cima
  const unidades = SEM_UNIDADES;
  // mín/máx DESTE estoque, sobrepostos ao catálogo compartilhado (Fase 3)
  const [metas,       setMetasRaw]       = useState({});
  const [prefs,       setPrefsRaw]       = useState(CAT.prefs);
  const [compras,     setComprasRaw]     = useState([]);
  const [entradas,    setEntradasRaw]    = useState([]);
  const [saidas,      setSaidasRaw]      = useState([]);
  const [aparas,      setAparasRaw]      = useState([]);
  const [desperdicio, setDesperdicioRaw] = useState([]);
  const [ajustes,     setAjustesRaw]     = useState([]);
  const [auditoria,   setAuditoriaRaw]   = useState([]);
  // Recebimentos da finalização = saídas da produção com destino Finalização.
  // Derivado, nunca gravado: a produção é a dona do registro.
  const [recebimentos, setRecebimentosRaw] = useState([]);
  // Observabilidade da sincronização: nº de operações na fila offline + status de rede.
  const [pendencias,  setPendencias]     = useState(0);
  const [mortos,      setMortos]         = useState([]); // itens que falharam demais (erro permanente)
  const [motivoDaEspera, setMotivoDaEspera] = useState(''); // por que o que está na fila ainda não subiu, quando o banco disse
  const [online,      setOnline]         = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [rodadaSync, setRodadaSync]      = useState(0); // +1 = ler o banco de novo (ver "O aparelho acordou")

  // refs estáveis para callbacks não dependerem de closures velhas.
  // A atribuição DURANTE o render é deliberada: os callbacks (useCallback [])
  // precisam ler o valor do render corrente mesmo antes dos efeitos rodarem —
  // mover para useEffect deixaria uma janela de valor velho no primeiro uso.
  /* eslint-disable react-hooks/refs -- espelho síncrono de estado em ref (padrão fundacional deste contexto) */
  const ridRef = useRef(rid); ridRef.current = rid;
  const sessaoRef = useRef(sessao); sessaoRef.current = sessao;
  const soLeituraRef = useRef(soLeitura); soLeituraRef.current = soLeitura;
  definirUsuarioDaFila(sessao?.demo ? null : sessao?.usuarioId);
  // o suporte da Aurum não guarda os lançamentos do cliente no próprio aparelho (M53)
  const guardaLocalRef = useRef(!impersonando); guardaLocalRef.current = !impersonando;
  // ⚠️ SUPORTE COM EDIÇÃO AUTORIZADA conserta cadastro e lançamento, e só: a
  // etiqueta, a baixa, o relatório e a trilha são da casa, e o banco não os
  // aceita de quem não é dela (nem as preferências, os custos e as permissões).
  const emSuporteRef = useRef(!!impersonando); emSuporteRef.current = !!impersonando;
  const administracaoRef = useRef(!!administracaoAberta); administracaoRef.current = !!administracaoAberta;
  // quanto o relógio deste aparelho erra (medido contra o servidor): o dia de uso da equipe sai daqui
  const desvioRef = useRef(0); desvioRef.current = confirmacao?.desvioMs || 0;
  // o que mudou no banco e este aparelho soube por fora da leitura (utils/registrosNaTela.js)
  const recentesRef = useRef(null);
  if (!recentesRef.current) recentesRef.current = criarRecentes();

  // ── Módulo ativo (multi-cozinha) ───────────────────────────
  // Qual estoque está aberto: produção, seco… Fica por APARELHO (quem só
  // trabalha no seco já abre nele), não na nuvem.
  const [modulo, setModuloRaw] = useState(() => {
    try {
      const salvo = localStorage.getItem('pe::modulo');
      return moduloValido(salvo) ? salvo : MODULO_PADRAO;
    } catch { return MODULO_PADRAO; }
  });
  // Lista completa dos estoques: as três raízes (sintetizadas) + as instâncias
  // que o dono criou. Derivada, nunca gravada — ver utils/instancias.js.
  // ⚠️ Com as unidades (M46): a Produção principal de cada unidade extra é
  // sintetizada aqui, a partir da tabela — ver utils/instancias.js.
  const estoques = useMemo(() => listarEstoques(estoquesDoc, unidades), [estoquesDoc, unidades]);

  // ⚠️ O id do estoque aberto fica no APARELHO. Um tablet levado para outra
  // unidade abriria o estoque de lá; e um id ARQUIVADO continuaria passando na
  // validação de formato, deixando a pessoa operar um estoque que ninguém mais
  // vê. Aqui ele é corrigido para a raiz do tipo — a tela avisa (ver Layout).
  // ⚠️ NO PLANO ETIQUETAS O MÓDULO É SEMPRE O PADRÃO, e isto é correção de bug
  // real, não zelo. O módulo aberto mora no localStorage DO APARELHO
  // (`pe::modulo`). Quem já tinha usado o app completo naquele navegador ficava
  // com 'seco' salvo — e o Estoque Seco tem `armazenamento: false`, porque
  // mantimento não vai para câmara fria. Resultado no plano Etiquetas, que não
  // tem seletor de estoque para a pessoa corrigir:
  //   • o seletor de congelado/resfriado SUMIA da tela de impressão;
  //   • a etiqueta saía SEM a linha do armazenamento;
  //   • o prazo caía no ramo "prateleira única" de diasDoCadastro.
  // Tudo em silêncio, e sem caminho de volta. Foi assim que o dono viu.
  //
  // ⚠️ COM UNIDADES (M46) o plano Etiquetas deixa de ser cravado na raiz: ele
  // usa a Produção principal da UNIDADE do aparelho. A correção acima continua
  // valendo — um 'seco' guardado é da unidade principal e cai em 'producao',
  // exatamente como antes. Ver cozinhaDeEtiquetas (utils/unidades.js).
  //
  // ⚠️ CONTA PRESA A UMA UNIDADE (M48): só as cozinhas dela. A guardada no
  // aparelho vale se for de lá; senão, a Produção principal da unidade. O modo
  // suporte (super-admin vendo o cliente) nunca fica preso.
  const chaveFixa = impersonando || !sessao?.unidadeFixa ? '' : (sessao.unidadeFixa.id || 'principal');
  const unidadeFixa = useMemo(() => (chaveFixa ? { id: chaveFixa === 'principal' ? null : chaveFixa } : null), [chaveFixa]);
  const moduloEfetivo = useMemo(() => {
    const livre = soEtiq ? cozinhaDeEtiquetas(estoques, modulo) : moduloUtilizavel(estoques, modulo);
    return unidadeFixa ? cozinhaDaFixa(estoques, unidadeFixa, livre) : livre;
  }, [estoques, modulo, soEtiq, unidadeFixa]);
  // as cozinhas que ESTA conta pode abrir (seletor, balanço, relatórios)
  const estoquesPermitidos = useMemo(() => cozinhasDaFixa(estoques, unidadeFixa), [estoques, unidadeFixa]);
  // ⚠️ DE ONDE VEM A LISTA DE ITENS (M48): por tipo, como sempre — ou a da
  // unidade, quando ela tem lista própria. É uma STRING nas deps da
  // hidratação: ligar a lista própria recarrega os catálogos na hora.
  const baseCatalogo = useMemo(() => baseDoCatalogo(estoques, unidades, moduloEfetivo), [estoques, unidades, moduloEfetivo]);
  const estoqueAtual = useMemo(() => acharEstoque(estoques, moduloEfetivo), [estoques, moduloEfetivo]);
  // A unidade da cozinha aberta: sempre a da própria conta (`null`) — é dela
  // que a etiqueta tira nome, CNPJ e endereço.
  const unidadeAtual = null;

  // ⚠️ NÃO colocar `estoques` nas deps do efeito de hidratação. Ele é um array
  // NOVO a cada mudança de `estoquesDoc`, e o próprio efeito grava esse estado
  // (o ramo demo lê do cache, que devolve objeto novo toda vez) — cada volta
  // gerava um objeto novo e disparava a próxima: laço infinito de render, que
  // no tablet trava o app. A chave abaixo é uma STRING e só muda quando algo
  // que o efeito realmente usa muda: quais finalizações existem e como se
  // chamam (é o que vira destino de saída).
  // O nome da UNIDADE entra na chave (M46): ele faz parte do nome do destino
  // ("Finalização · Centro"), então renomear a unidade tem de refazer a lista.
  const chaveDestinos = useMemo(
    () => estoques.filter(e => e.tipo === 'finalizacao' && !e.arquivado)
      .map(e => `${e.id}:${e.nome}:${acharUnidade(unidades, e.unidade)?.nome || ''}`).join('|'),
    [estoques, unidades],
  );
  const estoquesRef = useRef(estoques); estoquesRef.current = estoques;
  const unidadesRef = useRef(unidades); unidadesRef.current = unidades;

  const moduloRef = useRef(moduloEfetivo); moduloRef.current = moduloEfetivo;
  const catalogoRef = useRef(baseCatalogo); catalogoRef.current = baseCatalogo;
  // Mesmo padrao do moduloRef: o produto so muda com troca de sessao, e por-lo
  // nas deps da hidratacao faria o app re-hidratar a toa.
  const soEtiqRef = useRef(soEtiq); soEtiqRef.current = soEtiq;
  const setModulo = useCallback((id) => {
    if (!moduloValido(id)) return;
    try { localStorage.setItem('pe::modulo', id); } catch { /* storage indisponível */ }
    setModuloRaw(id);
  }, []);
  // k() = chave de catálogo/cache do módulo ativo. No módulo padrão devolve o
  // valor original — é o que mantém os dados de quem já usa o app exatamente
  // onde sempre estiveram.
  const k = useCallback((chave) => chaveModulo(moduloRef.current, chave), []);
  // Tipos que pertencem AO MÓDULO ABERTO. "Apagar todos os registros" e a
  // restauração de backup usavam só restaurante_id e varriam os outros
  // estoques junto — quem limpasse o Seco levava a Produção inteira.
  const tiposDoModulo = useCallback(
    () => ['compra', 'entrada', 'saida', 'apara', 'perda', 'ajuste'].map(x => tipoModulo(moduloRef.current, x)),
    []);
  // kc() = chave de CATÁLOGO. A finalização não cadastra produto: ela lê o
  // catálogo da produção, senão o mesmo semiacabado teria ids diferentes dos
  // dois lados e a ponte nunca casaria. Com lista própria da unidade (M48), a
  // base é a da unidade — ver baseDoCatalogo.
  const kc = useCallback((chave) => chaveModulo(catalogoRef.current, chave), []);
  // ── O que o app inteiro enxerga como `produtos` ────────────
  // Catálogo COMPARTILHADO entre estoques do mesmo tipo + as METAS deste
  // estoque. É o ponto único de injeção: os oito consumidores de p.min/p.max
  // (calculos, analise, NavBar, Dashboard, Compras, Producao, sugestoes)
  // continuam iguais, sem uma linha alterada.
  const produtos = useMemo(() => comMetas(produtosCat, metas), [produtosCat, metas]);

  // Dados CRUS da última hidratação — o cliente já baixa tudo da conta e antes
  // jogava fora o que não era do estoque aberto. Guardar permite a Administração
  // mostrar o relatório de outro estoque SEM trocar o que está aberto, e o
  // balanço consolidado somar todos. Custo zero de rede.
  // ESTADO, não ref: o cálculo das visões acontece no render, e ler ref durante
  // o render quebra no modo concorrente do React (o lint pega). Muda só na
  // hidratação, então não custa render extra.
  const [brutos, setBrutos] = useState({ registros: [], docs: {} });
  // ⚠️ "CARREGANDO" NÃO É "VAZIO" (28/09/2026): o Sair apaga o cache, então
  // toda entrada num aparelho mostrava "Você ainda não tem itens" até a nuvem
  // responder. As telas usam isto para mostrar um esqueleto nesse intervalo.
  const [nuvemCarregada, setNuvemCarregada] = useState(false);
  // ⚠️ AS PREFERÊNCIAS JÁ SÃO AS DA CONTA? (23/11/2026) Num aparelho sem cache,
  // até a nuvem responder, `prefs` é o padrão — sem endereço. O cartão de
  // primeiro uso pedia o endereço de novo nesse intervalo, e sem internet o
  // intervalo não acaba. Fica falso até o cache ou a nuvem dizer o que vale.
  const [prefsConhecidas, setPrefsConhecidas] = useState(false);

  const dadosRef = useRef({});
  // ⚠️ produtosCat e metas PRECISAM estar aqui: setProdutos lê os dois deste
  // espelho. Sem eles, separarMetas recebia (undefined, lista, undefined),
  // devolvia sempre { catalogo: <lista com mín/máx dentro>, metas: null }, e o
  // documento `metas` nunca era gravado — o mín/máx de um restaurante ia para a
  // chave compartilhada por tipo e sobrescrevia o do outro, em silêncio.
  dadosRef.current = { produtos, produtosCat, metas, categorias, pessoas, senhasEquipe, usoEquipe, destinos, fichas, producoes, locais, listaManual, etiquetasAvulsas, permissoes, precos, estoquesDoc, prefs, compras, entradas, saidas, aparas, desperdicio, ajustes, auditoria, unidades, brutos };
  /* eslint-enable react-hooks/refs */

  // nome do documento → quem põe na tela
  const SET_DOC = useMemo(() => ({
    produtos: setProdutosRaw, metas: setMetasRaw, categorias: setCategoriasRaw, pessoas: setPessoasRaw, destinos: setDestinosRaw,
    fichas: setFichasRaw, producoes: setProducoesRaw, locais: setLocaisRaw, listaManual: setListaManualRaw,
    etiquetasAvulsas: setEtiquetasAvulsasRaw, permissoes: setPermissoesRaw, precos: setPrecosRaw, estoques: setEstoquesDocRaw,
    senhasEquipe: setSenhasEquipeRaw, usoEquipe: setUsoEquipeRaw,
  }), []);

  // Só lê refs (estáveis) — identidade fixa para entrar nos deps dos callbacks.
  const nomeProduto = useCallback((id) => dadosRef.current.produtos.find(p => p.id === id)?.nome || id, []);

  // ── Resumos para a auditoria ───────────────────────────────
  const resumoItens = useCallback((r, antes = '', depois = '') => {
    const partes = (r.itens || []).map(i => `${fmtNum(i.quantidade, 3)} ${nomeProduto(i.produtoId)}`);
    return `${antes}${listaNaTrilha(partes, antes.length + depois.length)}${depois}`;
  }, [nomeProduto]);
  const RESUMOS = useMemo(() => ({
    compra: (r) => `${quantidadeDaCompra(r)} de ${r.item}${r.fornecedor ? ` (${r.fornecedor})` : ''}`,
    entrada: (r) => resumoItens(r),
    'saída': (r) => resumoItens(r, '', ` → ${r.destino === 'producao' ? 'Produção' : (dadosRef.current.locais.find(l => l.id === r.destino)?.nome || r.destino)}`),
    apara: (r) => `${fmtNum(r.quantidade, 3)} ${r.unidade} de ${r.item} → ${r.destinoOutro || r.destino}`,
    perda: (r) => `${fmtNum(r.quantidade, 3)} ${r.unidade} de ${r.item} (motivo ${rotuloMotivo(r.motivo, r.motivoOutro)}${r.origem === 'estoque' ? ', abateu estoque' : ''})`,
    // ⚠️ o fechamento de turno é UM ajuste com vários itens[] (22/12/2026):
    // lido como contagem de um item só, a trilha guardava "undefined → undefined"
    'contagem física': (r) => (Array.isArray(r.itens)
      ? resumoItens(r, `fechamento de turno${r.turno ? ` (${r.turno})` : ''}, sobra: `)
      : `${nomeProduto(r.produtoId)} → ${fmtNum(r.quantidade, 3)}`),
  }), [resumoItens, nomeProduto]);

  // ── AS LISTAS DA COZINHA ABERTA, E AS DAS OUTRAS ───────────
  // Quem muda uma lista é o lançamento DE UMA COZINHA, que pode não ser mais a
  // aberta (a fila responde depois, a pessoa já trocou). Aberta: muda a tela e
  // o cache. Senão: só o cache dela.
  const SET_LISTA = useMemo(() => ({
    compras: setComprasRaw, entradas: setEntradasRaw, saidas: setSaidasRaw,
    aparas: setAparasRaw, desperdicio: setDesperdicioRaw, ajustes: setAjustesRaw,
    etiquetasImpressas: setEtiquetasImpressasRaw,
  }), []);
  const mudarLista = useCallback((r, cozinha, key, mudar) => {
    if (!r) return;
    const chave = chaveModulo(cozinha, key);
    if (ridRef.current !== r || moduloRef.current !== cozinha) { cacheSet(r, chave, mudar(cacheGet(r, chave, []))); return; }
    SET_LISTA[key](prev => { const lista = mudar(prev || []); cacheSet(r, chave, lista); return lista; });
  }, [SET_LISTA]);

  // ⚠️ A CÓPIA BRUTA ACOMPANHA (28/09/2026, achado da análise): Relatório,
  // Financeiro e Balanço leem `brutos`, que só era preenchido na abertura — o
  // que se lançava depois não aparecia neles até reabrir o app.
  const acompanharBrutos = useCallback((row) => {
    if (!row?.id || !row.restaurante_id) return;
    setBrutos(b => ({ ...b, registros: juntarDelta(b.registros, [row], row.restaurante_id) }));
  }, []);

  // ── A FILA DESTE APARELHO (22/12/2026) ─────────────────────
  // ⚠️ TUDO O QUE VAI PARA A NUVEM ENTRA NELA, com ou sem internet, e uma
  // subida só manda, em ordem (lib/filaDeEnvio.js). Antes cada gesto tentava
  // mandar direto e só guardava se desse erro: fechar o app com o pedido no
  // caminho perdia o lançamento, e o que ia direto passava na frente do que
  // já esperava na fila. A subida mora num efeito, mais abaixo.
  const subidaRef = useRef(null); // { pedir, noCaminho, leitura }

  /**
   * Tira da fila o que ainda não subiu. Devolve true se o banco PODE ter
   * recebido (já foi, está indo agora, ou foi e a resposta se perdeu): aí quem
   * chamou manda apagar lá também — apagar o que não existe não faz mal.
   */
  const tirarDaFila = useCallback((r, ehEle) => {
    let podeEstarLa = true;
    outboxMudar(r, fila => {
      const item = fila.find(ehEle);
      if (!item || subidaRef.current?.noCaminho(item._uid)) return fila;
      podeEstarLa = !!item._semResposta || !!item.volta; // `volta`: o Desfazer, de um lançamento que já esteve lá
      return fila.filter(i => i !== item);
    });
    return podeEstarLa;
  }, []);

  /** Antes de sair da conta: alguns segundos para a fila subir. Devolve o que sobrou. */
  const esvaziarFila = useCallback(async (prazoMs = 5000) => {
    const r = nuvemDe(ridRef.current);
    if (!r) return { vivos: 0, mortos: 0 };
    if (outboxCount(r) && subidaRef.current) await comPrazo(subidaRef.current.pedir({ completa: true }), prazoMs);
    return { vivos: outboxCount(r), mortos: outboxMortos(r).length };
  }, []);

  // ── Trilha de auditoria (registro tipo 'auditoria') ────────
  const logAudit = useCallback((acao, detalhe = '') => {
    // suporte: só leitura. E, com a edição autorizada, o banco também não
    // assina a trilha do cliente em nome de quem não é da casa.
    if (soLeituraRef.current || emSuporteRef.current) return;
    const r = ridRef.current;
    const reg = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      usuario: sessaoRef.current?.nome || '—',
      cargo: sessaoRef.current?.cargo || '',
      acao, detalhe,
    };
    setAuditoriaRaw(prev => {
      const next = [...(prev || []).slice(-1999), reg];
      if (r) cacheSet(r, 'auditoria', next);
      return next;
    });
    // A trilha é gravada por RPC (migração 18): o `usuario`/`cargo` da linha
    // definitiva vem do BANCO, não daqui. Antes a linha era montada no
    // navegador e dava para forjar uma entrada assinada pela diretoria — e,
    // como a policy proíbe apagar auditoria, ninguém conseguia removê-la.
    // O objeto local acima vale só para a tela responder na hora; `local` diz
    // qual é, para ela não aparecer duas vezes quando a definitiva chegar.
    if (nuvemDe(r)) outboxAdd(r, { kind: 'auditoria', op: 'rpc', payload: { acao, detalhe: detalhe || null, local: reg.id } });
  }, []);

  // ── Relatório de etiquetas (M43) ───────────────────────────
  // Cada impressão vira uma linha no banco, e é o que alimenta o relatório do
  // dono por dia, semana e mês. Vai pela fila: um mês com buraco nos dias em
  // que a internet caiu seria um número errado com cara de certo. O reenvio não
  // conta em dobro: cada linha leva um id gerado no aparelho.
  //
  // ⚠️ Em lotes de 200, o teto por chamada do banco. Um lote maior que isso
  // seria recusado inteiro e morreria na fila.
  const registrarImpressoes = useCallback((eventos) => {
    if (soLeituraRef.current || emSuporteRef.current) return; // a impressão do suporte não é da casa
    const r = nuvemDe(ridRef.current);
    if (r) outboxAddVarios(r, emLotes(eventos, 200).map(itens => ({ kind: 'impressao', op: 'rpc', payload: { itens } })));
  }, []);

  // ── DOCUMENTOS DA CONTA (itens, grupos, equipe, destinos, custos…) ──
  // `espelhoRef`: o que o servidor mostrou por último de cada um, com a versão
  // (dados null = a conta ainda não tem). A tela é o espelho com as mudanças
  // deste aparelho que ainda não subiram por cima — ver utils/docsNaFila.js.
  // `docsDaTelaRef`: os que a cozinha aberta mostra (o efeito de sincronização
  // monta): chave completa → { setRaw, padrao, reparar }.
  const espelhoRef = useRef({ rid: null, docs: {} }); // docs: chave → { dados, versao, em }
  const docsDaTelaRef = useRef({});
  const docsDoServidor = useCallback((r) => (espelhoRef.current.rid === r ? espelhoRef.current.docs : {}), []);
  const receberDoc = useCallback((r, chave, dados, versao) => {
    const docs = docsDoServidor(r);
    // de uma conta que já não está aberta, ou o eco atrasado de uma gravação
    // já superada: não volta a tela para trás
    if (espelhoRef.current.rid !== r || versao < (docs[chave]?.versao ?? 0)) return;
    docs[chave] = { dados, versao, em: Date.now() };
  }, [docsDoServidor]);

  // Põe na tela (e no cache) o documento como ele está agora. `subiram`: as
  // mudanças que o banco acabou de aceitar e ainda não saíram da fila — o
  // documento já as tem, e aplicar de novo mostrava o item apagado em outro
  // aparelho até a próxima leitura.
  const mostrarDoc = useCallback((r, chave, subiram = []) => {
    const srv = docsDoServidor(r)[chave];
    // nunca visto do servidor: a tela fica com o que o aparelho guardou
    if (!srv || ridRef.current !== r) return;
    const fila = outboxGet(r).filter(i => !subiram.includes(i._uid));
    if (chave === 'prefs') {
      const vista = comMudancasDePrefs(srv.dados ?? soRestaurante(CAT.prefs), itensDePrefs(fila, srv.versao));
      cacheSet(r, 'prefs', vista);
      const tudo = { ...vista, ...cacheGet(r, '_prefs_device', {}) };
      setPrefsRaw(prev => (igual(prev, tudo) ? prev : tudo));
      return;
    }
    const doc = comMudancas(srv.dados, itensDoDoc(fila, chave, srv.versao));
    setBrutos(b => (igual(b.docs[chave] ?? null, doc) ? b : { ...b, docs: { ...b.docs, [chave]: doc } }));
    const tela = docsDaTelaRef.current[chave];
    if (!tela) return; // de outra cozinha: só os relatórios usam
    const vista = tela.reparar ? tela.reparar(doc ?? tela.padrao) : doc ?? tela.padrao;
    cacheSet(r, chave, vista);
    tela.setRaw(prev => (igual(prev, vista) ? prev : vista));
  }, [docsDoServidor]);

  const salvarNoServidor = useCallback((r, chave, dados, versao, mudancas) => supabase.rpc('salvar_documento', {
    p_restaurante: r, p_chave: chave, p_dados: dados, p_versao: versao, ...(mudancas ? { p_mudancas: mudancas } : {}),
  }), []);

  // A subida da fila chama para cada documento com mudança: TODAS as mudanças
  // dele de uma vez, por cima do que o servidor tem (utils/prefsDaConta.js).
  // ⚠️ E AS QUE ELE TINHA RECUSADO DE VEZ, se ainda valem (23/12/2026, ver
  // aindaVale): a conta voltou a ser aceita e a pessoa corrige o prazo do item
  // que ficou parado — sozinha, a correção não achava o item, e o "Tentar de
  // novo" depois punha o prazo antigo por cima do corrigido.
  // ⚠️ O CÓDIGO DE CADA MUDANÇA VAI JUNTO (M70). A resposta se perdeu, alguém
  // apagou o item em outro aparelho, e o reenvio o trazia de volta: agora o
  // banco diz quais já tinham entrado, e elas saem da fila sem valer de novo.
  const subirDocumento = useCallback(async (r, chave) => {
    const fila = outboxGet(r);
    const mudancas = (versao) => (chave === 'prefs' ? itensDePrefs(fila, versao) : itensDoDoc(fila, chave, versao));
    const vivas = mudancas();
    if (!vivas.length) return { fim: 'ok', uids: [] };
    const jaForam = new Set();
    const subir = async (quais) => {
      let foram = [];
      const res = await subirPatches({
        servidor: docsDoServidor(r)[chave] || null,
        aplicar: (dados, versao) => {
          foram = quais(versao).filter(i => !jaForam.has(i._uid));
          return chave === 'prefs' ? comMudancasDePrefs(dados ?? soRestaurante(CAT.prefs), foram) : comMudancas(dados, foram);
        },
        salvar: (dados, versao) => salvarNoServidor(r, chave, dados, versao, foram.map(i => i._uid)),
        aoConflito: (resposta) => (resposta.ja_aplicadas || []).forEach(uid => jaForam.add(uid)),
        ler: () => supabase.from('documentos').select('dados, versao').eq('restaurante_id', r).eq('chave', chave).maybeSingle(),
      });
      return { ...res, foram };
    };
    let res = await subir(mudancas);
    // recusou com as paradas junto: pode ser por causa delas
    if (!res.ok && res.foram.length > vivas.length && !naoChegou(res.error, res.status)) res = await subir(() => vivas);
    if (!res.ok) return { ...doServidor({ error: res.error, status: res.status }), versao: res.versao, uids: vivas.map(i => i._uid) };
    const uids = [...res.foram.map(i => i._uid), ...jaForam];
    receberDoc(r, chave, res.dados, res.versao);
    mostrarDoc(r, chave, uids);
    return { fim: 'ok', uids };
  }, [docsDoServidor, receberDoc, mostrarDoc, salvarNoServidor]);

  // Fora da fila: o documento que a conta ainda não tem (nasce com o padrão) ou
  // o conserto de um antigo. Falhou? Tenta de novo na próxima abertura.
  const gravarSemFila = useCallback(async (r, chave, dados, versao) => {
    const { data } = await salvarNoServidor(r, chave, dados, versao);
    if (data?.ok) receberDoc(r, chave, dados, data.versao);
    else if (data?.conflito) receberDoc(r, chave, data.dados, data.versao);
    else return;
    mostrarDoc(r, chave);
  }, [salvarNoServidor, receberDoc, mostrarDoc]);

  const chaveDoDoc = useCallback((nome) => (DOCS_DA_CONTA.includes(nome) ? nome
    : DOCS_DO_CATALOGO.includes(nome) ? kc(nome) : k(nome)), [k, kc]);

  // ⚠️ SÓ O QUE MUDOU VAI PARA A FILA (22/12/2026). `valor` é a lista inteira,
  // como as telas sempre mandaram; daqui sai a diferença para o que está na
  // tela, e é ela que sobe. A cópia inteira apagava o que outro aparelho tinha
  // salvado enquanto este estava sem internet.
  // ⚠️ DEPOIS DE UMA PERGUNTA NA TELA, MANDE UMA FUNÇÃO (23/12/2026):
  // `setProdutos(agora => agora.filter(…))`. A lista que a tela tinha quando a
  // pergunta abriu já é velha quando a pessoa responde, e o que outro aparelho
  // acrescentou nesse meio-tempo saía daqui como "apagado".
  const persistCatalogo = useCallback((nome, setRaw, valor) => {
    const chave = chaveDoDoc(nome);
    // suporte: só leitura — e custos, estoques e permissões o banco não aceita
    // dele nem com a edição autorizada
    if (soLeituraRef.current || (emSuporteRef.current && esperaAAdministracao(chave))) { avisaBloqueioLeitura(); return; }
    const r = ridRef.current;
    const antes = dadosRef.current[NOME_NA_TELA[nome] || nome];
    const dif = diferenca(antes, typeof valor === 'function' ? valor(antes) : valor, opcoesDaDiferenca(chave));
    if (!dif) return;
    cacheSet(r, chave, aplicarDiferenca(cacheGet(r, chave, antes), dif));
    setRaw(prev => aplicarDiferenca(prev, dif));
    setBrutos(b => ({ ...b, docs: { ...b.docs, [chave]: aplicarDiferenca(b.docs[chave] ?? antes, dif) } }));
    if (!nuvemDe(r)) return;
    // o servidor não tem este documento, ou este aparelho ainda não sabe: a
    // primeira mudança leva como ele era, para ele nascer inteiro
    const semDoc = (docsDoServidor(r)[chave]?.dados ?? null) === null && !itensDoDoc(outboxGet(r), chave).length;
    outboxAdd(r, { kind: 'doc', op: 'mesclar', payload: { restaurante_id: r, chave, dif, ...(semDoc ? { semente: antes } : {}) } });
  }, [chaveDoDoc, docsDoServidor]);

  // ── Gravar COM A PESSOA ESPERANDO, mesclando (23/11/2026) ─────────────
  // Para os documentos da equipe que a cozinha inteira grava: a senha que a
  // pessoa cria, o uso de cada nome e a saída de quem ficou parado.
  // `mudar(doc)` devolve o documento novo, ou o MESMO se não há o que mudar.
  // ⚠️ CONFLITO NÃO VIRA AVISO NEM SOBRESCREVE: outro aparelho gravou antes →
  // pega o que está no servidor e aplica a mudança de novo, por cima (até 3
  // vezes).
  // ⚠️ SEM INTERNET, NÃO GRAVA NADA (nem no aparelho): a senha só vale depois
  // que o servidor guardou — duas pessoas criando a do mesmo nome em dois
  // aparelhos sem internet ficariam com senhas diferentes.
  // ⚠️ RESPOSTA EM SEGUNDOS, NÃO EM MEIO MINUTO: com o login vencido e sem
  // internet, o Supabase tenta renovar o login por até 30 s antes de
  // desistir, e a pessoa ficaria olhando "Guardando a senha…". Por isso a
  // internet é conferida antes (no próprio endereço do app), e o servidor tem
  // PRAZO_DO_SERVIDOR_MS para responder.
  // Devolve { ok, doc } ou { ok: false, semRede | soLeitura | erro }.
  const salvarMesclando = useCallback(async (chave, setRaw, mudar) => {
    if (!['pessoas', 'senhasEquipe', 'usoEquipe'].includes(chave)) {
      throw new Error(`salvarMesclando: "${chave}" não é documento da conta`);
    }
    if (soLeituraRef.current) return { ok: false, soLeitura: true };
    const r = ridRef.current;
    if (!r) return { ok: false, erro: 'Nenhuma conta aberta.' };
    // O documento como ele está agora. ⚠️ Do espelho (e, antes de a nuvem
    // responder, do CACHE), não do estado: esse só muda no próximo desenho da tela.
    const agora = () => {
      const srv = docsDoServidor(r)[chave];
      return srv ? comMudancas(srv.dados, itensDoDoc(outboxGet(r), chave)) ?? CAT[chave] : cacheGet(r, chave, dadosRef.current[chave]);
    };
    if (!nuvemDe(r)) { // demonstração: só no aparelho
      const base = agora();
      const novo = mudar(base);
      if (novo !== base) { setRaw(novo); cacheSet(r, chave, novo); }
      return { ok: true, doc: novo };
    }
    if (aparelhoSemRede()) return { ok: false, semRede: true };
    const primeira = agora();
    if (mudar(primeira) === primeira) return { ok: true, doc: primeira };
    if (!(await temInternet())) return { ok: false, semRede: true };
    for (let vez = 0; vez < 3; vez++) {
      const base = agora();
      const novo = mudar(base);
      if (novo === base) return { ok: true, doc: base };
      const resposta = await comPrazo(salvarNoServidor(r, chave, novo, docsDoServidor(r)[chave]?.versao ?? 0), PRAZO_DO_SERVIDOR_MS);
      if (!resposta) return { ok: false, semRede: true }; // o servidor não respondeu a tempo
      const { data, error } = resposta;
      // trocou de conta no meio do caminho: a resposta é da anterior
      if (ridRef.current !== r) return { ok: false, erro: 'A conta foi trocada.' };
      if (error) {
        // dois aparelhos criando o documento ao mesmo tempo: o segundo bate na
        // chave única — tenta de novo, e aí cai no conflito de versão normal
        if (/duplicate key|unique/i.test(error.message || '')) continue;
        return ehFalhaDeRede(error) ? { ok: false, semRede: true } : { ok: false, erro: error.message || 'Não foi possível salvar.' };
      }
      if (!data?.ok && !data?.conflito) return { ok: false, erro: 'O servidor respondeu de um jeito inesperado.' };
      receberDoc(r, chave, data.ok ? novo : data.dados, data.versao);
      mostrarDoc(r, chave);
      if (data.ok) return { ok: true, doc: novo };
    }
    return { ok: false, erro: 'Outros aparelhos gravaram ao mesmo tempo. Tente de novo.' };
  }, [docsDoServidor, receberDoc, mostrarDoc, salvarNoServidor]);

  const setMetas = useCallback((v) => persistCatalogo('metas', setMetasRaw, v), [persistCatalogo]);

  /**
   * PONTO ÚNICO da separação catálogo x metas.
   *
   * Todas as telas continuam chamando setProdutos com a lista inteira, como
   * sempre — Configurações, importação de planilha, sugestão do Dashboard,
   * auto-mín/máx. Se cada uma tivesse que saber da separação, bastava UMA
   * esquecer para gravar o mín do Restaurante Y por cima do X, em silêncio.
   */
  const setProdutos = useCallback((v) => {
    const lista = typeof v === 'function' ? v(dadosRef.current.produtos) : v;
    const { catalogo, metas: novasMetas } =
      separarMetas(dadosRef.current.produtosCat, lista, dadosRef.current.metas);
    if (novasMetas) persistCatalogo('metas', setMetasRaw, novasMetas);
    if (catalogo) persistCatalogo('produtos', setProdutosRaw, catalogo);
  }, [persistCatalogo]);
  const setCategorias = useCallback((v) => persistCatalogo('categorias', setCategoriasRaw, v), [persistCatalogo]);
  const setDestinos   = useCallback((v) => persistCatalogo('destinos',   setDestinosRaw,   v), [persistCatalogo]);
  const setFichas     = useCallback((v) => persistCatalogo('fichas',     setFichasRaw,     v), [persistCatalogo]);
  const setProducoes  = useCallback((v) => persistCatalogo('producoes',  setProducoesRaw,  v), [persistCatalogo]);
  const setLocais     = useCallback((v) => persistCatalogo('locais',     setLocaisRaw,     v), [persistCatalogo]);
  const setListaManual = useCallback((v) => persistCatalogo('listaManual', setListaManualRaw, v), [persistCatalogo]);
  const setEtiquetasAvulsas = useCallback((v) => persistCatalogo('etiquetasAvulsas', setEtiquetasAvulsasRaw, v), [persistCatalogo]);
  // ── ETIQUETAS IMPRESSAS (M49): uma linha por etiqueta ───────────────
  // ⚠️ NÃO EXISTE MAIS "GRAVAR A LISTA INTEIRA". Eram três gestos, e cada um
  // regravava até 1,5 MB: imprimir, mudar a situação (Validades) e a conta
  // dona apagar. Agora cada um manda só o que mudou, pela fila (idempotente
  // pelo id), e a tela já mostra na hora.
  const adicionarEtiquetas = useCallback((novas) => {
    // a etiqueta impressa pelo suporte não é da casa (e o banco não a aceita)
    if (soLeituraRef.current || emSuporteRef.current) { avisaBloqueioLeitura(); return; }
    if (!novas?.length) return;
    const r = ridRef.current;
    const cozinha = moduloRef.current;
    mudarLista(r, cozinha, 'etiquetasImpressas', lista => juntarNaLista(lista, novas, hoje()));
    if (nuvemDe(r)) outboxAddVarios(r, emLotes(novas.map(e => ({ ...e, cozinha }))).map(itens => ({ kind: 'etiquetas', op: 'rpc', payload: { itens } })));
  }, [mudarLista]);

  // A etiqueta (ou a linha dela no relatório) ainda está na fila deste
  // aparelho? Apagar agora não acharia nada no banco, e ela voltaria quando a
  // fila subisse — Impressas.jsx espera a fila antes de apagar.
  const etiquetaAindaSubindo = useCallback((e) => {
    const r = nuvemDe(ridRef.current);
    return !!r && !!e?.id && outboxGet(r).some(i => !i._morto && temEstaEtiqueta(i, e));
  }, []);

  // Só a tela: quem apaga no banco é `apagar_impressao` (conta dona, com
  // internet — Impressas.jsx chama antes). Na demonstração é só isto.
  const tirarEtiquetaDaLista = useCallback((etq) => {
    const r = ridRef.current;
    mudarLista(r, moduloRef.current, 'etiquetasImpressas', semEle(etq.id));
    if (!nuvemDe(r)) return;
    recentesRef.current.etiqueta(etq.id);
    // a que não conseguiu subir sai da fila também, senão voltava na próxima leitura
    outboxMudar(r, fila => semEstaEtiqueta(fila, etq));
  }, [mudarLista]);
  const setPermissoes = useCallback((v) => persistCatalogo('permissoes', setPermissoesRaw, v), [persistCatalogo]);
  const setPrecos = useCallback((v) => persistCatalogo('precos', setPrecosRaw, v), [persistCatalogo]);
  const setEstoquesDoc = useCallback((v) => persistCatalogo('estoques', setEstoquesDocRaw, v), [persistCatalogo]);

  // ── PREFERÊNCIAS DA CONTA: SOBEM POR CHAVE (23/11/2026) ───────────────
  // O porquê está em utils/prefsDaConta.js. O que sobe é o documento do
  // SERVIDOR com as mudanças deste aparelho por cima — nunca a cópia inteira
  // daqui, que apagava os dados do estabelecimento salvos em outro aparelho.
  //
  // ⚠️ VÁRIAS DE UMA VEZ VÃO NUMA CHAMADA SÓ (`setPrefs`), e as que são lidas
  // juntas do outro lado têm de ser gravadas juntas: `suporteAtivo` e
  // `suportePermissao` separados faziam a tela do cliente dizer "autorizado a
  // editar" enquanto o painel da Aurum via só leitura.
  // ⚠️ A MUDANÇA É SOMADA AO QUE ESTÁ LÁ (`prev` e o cache), não a uma cópia
  // tirada no desenho da tela: duas chamadas no mesmo toque perdiam uma.
  const setPrefs = useCallback((patch) => {
    const doAparelho = Object.fromEntries(Object.entries(patch).filter(([c]) => PREFS_APARELHO.includes(c)));
    const daConta = soRestaurante(patch);
    const mudaConta = Object.keys(daConta).length > 0;
    // suporte: só leitura — e as da conta o banco não aceita dele nem com a edição autorizada
    if (soLeituraRef.current || (emSuporteRef.current && mudaConta)) { avisaBloqueioLeitura(); return; }
    const r = ridRef.current;
    const naTela = dadosRef.current.prefs;
    const mudanca = mudancaDePrefs(naTela, daConta);
    setPrefsRaw(prev => ({ ...prev, ...patch }));
    // as de aparelho não sobem; as da conta sobem, só as chaves que mudaram
    if (Object.keys(doAparelho).length) cacheSet(r, '_prefs_device', { ...cacheGet(r, '_prefs_device', soAparelho(naTela)), ...doAparelho });
    if (!mudaConta) return;
    cacheSet(r, 'prefs', { ...cacheGet(r, 'prefs', soRestaurante(naTela)), ...daConta });
    if (nuvemDe(r) && Object.keys(mudanca.patch).length) outboxAdd(r, { kind: 'prefs', op: 'mesclar', payload: mudanca });
  }, []);
  // `valor` também pode ser uma função, como nas listas (ver persistCatalogo)
  const setPref = useCallback((chave, valor) => setPrefs({
    [chave]: typeof valor === 'function' ? valor(dadosRef.current.prefs[chave]) : valor,
  }), [setPrefs]);

  const addPessoa = useCallback((nome) => {
    const n = (nome || '').trim();
    if (!n) return;
    if (dadosRef.current.pessoas.some(p => p.toLowerCase() === n.toLowerCase())) return;
    // ⚠️ NOME QUE VOLTA NÃO HERDA SENHA ANTIGA: se sobrou uma senha com este
    // nome (removido em outro aparelho sem internet, cópia importada), a
    // pessoa nova com o mesmo nome não pode cair na senha de quem saiu.
    // ⚠️ E ANTES DE O NOME VOLTAR (M68): a senha de quem não está na equipe
    // qualquer um tira; a de quem está, o banco só aceita da Administração.
    if (temSenha(dadosRef.current.senhasEquipe, n)) {
      persistCatalogo('senhasEquipe', setSenhasEquipeRaw, comSenha(dadosRef.current.senhasEquipe, n, null));
    }
    persistCatalogo('pessoas', setPessoasRaw, [...dadosRef.current.pessoas, n]);
    // o prazo de 60 dias de uso começa no cadastro
    salvarMesclando('usoEquipe', setUsoEquipeRaw, (doc) => marcarUso(doc, n, diaDeUso(desvioRef.current))).catch(() => {});
  }, [persistCatalogo, salvarMesclando]);

  const removePessoa = useCallback((nome) => {
    persistCatalogo('pessoas', setPessoasRaw, dadosRef.current.pessoas.filter(p => p !== nome));
    // a senha sai junto com o nome
    if (temSenha(dadosRef.current.senhasEquipe, nome)) {
      persistCatalogo('senhasEquipe', setSenhasEquipeRaw, comSenha(dadosRef.current.senhasEquipe, nome, null));
    }
    salvarMesclando('usoEquipe', setUsoEquipeRaw, (doc) => semUso(doc, nome)).catch(() => {});
  }, [persistCatalogo, salvarMesclando]);

  // ── A senha de cada nome (no jeito do Magurō, 23/11/2026) ─────────────
  // A PRÓPRIA PESSOA cria a senha, no primeiro toque no nome. O registro já
  // chega codificado (gerarRegistroDeSenha): a senha em si nunca passa por
  // aqui nem vai para a nuvem.
  // ⚠️ PRECISA DE INTERNET (salvarMesclando): a senha só vale depois que o
  // servidor guardou. E se outro aparelho criou a senha deste nome primeiro,
  // fica a dele — a pessoa digita a que já existe.
  // Devolve { ok } ou { ok: false, temSenha | semRede | soLeitura | erro }.
  const criarSenhaDaPessoa = useCallback(async (nome, registro) => {
    if (!registro || !dadosRef.current.pessoas.includes(nome)) return { ok: false, erro: 'Este nome não está mais na equipe.' };
    let jaTinha = false;
    const r = await salvarMesclando('senhasEquipe', setSenhasEquipeRaw, (doc) => {
      jaTinha = temSenha(doc, nome);
      return jaTinha ? doc : comSenha(doc, nome, registro);
    });
    return r.ok && jaTinha ? { ok: false, temSenha: true } : r;
  }, [salvarMesclando]);

  // Esqueceu a senha: quem administra ZERA, e a pessoa cria outra no próximo
  // toque no nome. Ninguém vê nem escolhe a senha do outro.
  const zerarSenhaDaPessoa = useCallback(async (nome) => {
    const r = await salvarMesclando('senhasEquipe', setSenhasEquipeRaw,
      (doc) => (temSenha(doc, nome) ? comSenha(doc, nome, null) : doc));
    if (r.ok) logAudit('zerou a senha da equipe', nome);
    return r;
  }, [salvarMesclando, logAudit]);

  // A pessoa entrou (senha certa, ou senha criada): guarda o dia, uma vez por
  // dia. Sem internet, não grava — tenta de novo na próxima entrada.
  const marcarUsoDaPessoa = useCallback((nome) => {
    const dia = diaDeUso(desvioRef.current);
    const atual = cacheGet(ridRef.current, 'usoEquipe', dadosRef.current.usoEquipe);
    if (marcarUso(atual, nome, dia) === atual) return;
    salvarMesclando('usoEquipe', setUsoEquipeRaw, (doc) => marcarUso(doc, nome, dia)).catch(() => {});
  }, [salvarMesclando]);

  // ── Nome parado 60 dias de uso sai da equipe (23/11/2026) ─────────────
  // Roda depois que a nuvem respondeu, e de novo a cada 6 horas (o tablet
  // fica aberto dias). Nunca na demonstração nem no modo suporte. Cada passo
  // grava mesclando com o servidor, então dois aparelhos fazendo isso juntos
  // chegam ao mesmo resultado. A regra está em utils/usoEquipe.js.
  const podaDaEquipeRef = useRef({ rid: '', em: 0 });
  const horaConferida = !confirmacao || !!confirmacao.confirmadoEm; // logo depois de entrar (AuthContext)
  useEffect(() => {
    if (!nuvemCarregada || !nuvemDe(rid) || soLeitura || emSuporteRef.current) return undefined;
    if (!horaConferida) return undefined;
    let vivo = true;
    const SEIS_HORAS = 6 * 60 * 60 * 1000;
    const podar = async () => {
      const agora = Date.now();
      if (podaDaEquipeRef.current.rid === rid && agora - podaDaEquipeRef.current.em < SEIS_HORAS) return;
      podaDaEquipeRef.current = { rid, em: agora };
      const pessoas = dadosRef.current.pessoas || [];
      if (!pessoas.length) return;
      // 1) quem ainda não tem data ganha a de hoje: o prazo começa agora (e saem as datas do futuro)
      const r1 = await salvarMesclando('usoEquipe', setUsoEquipeRaw, (doc) => completarUso(doc, pessoas, diaDeUso(desvioRef.current)));
      if (!vivo || !r1.ok) return;
      const parados = new Set(nomesParados(r1.doc, pessoas));
      if (!parados.size) return;
      // 2) sai da equipe; 3) a senha e a data saem junto
      const r2 = await salvarMesclando('pessoas', setPessoasRaw, (lista) => {
        const atual = Array.isArray(lista) ? lista : [];
        const ficam = atual.filter(n => !parados.has(n));
        return ficam.length === atual.length ? lista : ficam;
      });
      if (!vivo || !r2.ok) return;
      const ficam = Array.isArray(r2.doc) ? r2.doc : [];
      await salvarMesclando('senhasEquipe', setSenhasEquipeRaw,
        (doc) => (doc && typeof doc === 'object' ? semOrfas(doc, ficam) : doc));
      await salvarMesclando('usoEquipe', setUsoEquipeRaw, (doc) => podarUso(doc, ficam));
      for (const nome of parados) {
        if (!ficam.includes(nome)) logAudit(`tirou da equipe (${DIAS_SEM_USO} dias de uso sem entrar)`, nome);
      }
    };
    podar().catch(() => {});
    const t = setInterval(() => { podar().catch(() => {}); }, 30 * 60 * 1000);
    return () => { vivo = false; clearInterval(t); };
  }, [nuvemCarregada, horaConferida, rid, soLeitura, salvarMesclando, logAudit]);

  // ── Registros operacionais (tabela 'registros') ────────────

  // ── BAIXA PELA ETIQUETA (M59, 30/09/2026) ───────────────────────────
  // Otimista: a tela mostra na hora; o banco confere e grava tudo junto
  // (lançamento + contador) numa transação. Se ele recusar — outro aparelho
  // levou a última embalagem, conta travada — o lançamento local é DESFEITO e
  // a tela diz o porquê. Nunca fica um "sucesso" que o banco não tem.
  //
  // `sinal` +1 aplica, -1 desfaz, sempre na cozinha DA BAIXA (ver mudarLista).
  const mexerNaBaixaLocal = useCallback((r, b, sinal) => {
    if (!r || !b) return;
    mudarLista(r, b.cozinha, 'etiquetasImpressas', lista => lista.map(e => (e.id === b.etiquetaId ? etiquetaComBaixa(e, b, sinal) : e)));
    if (!b.registro) return;
    const { id } = b.registro;
    mudarLista(r, b.cozinha, b.acao === 'saida' ? 'saidas' : 'desperdicio',
      lista => (sinal > 0 ? [...semEle(id)(lista), b.registro] : semEle(id)(lista)));
    if (ridRef.current === r) acompanharBrutos(sinal > 0 ? linhaDaBaixa(b, r) : { id, restaurante_id: r, deleted: true });
  }, [mudarLista, acompanharBrutos]);

  // o banco recusou: desfaz aqui e devolve o porquê (a fila mostra)
  const recusarBaixa = useCallback((r, b, motivo) => {
    // ⚠️ a pessoa já tinha tocado em Desfazer: a tela já está certa. Desfazer
    // de novo devolveria uma embalagem que ninguém tirou.
    let jaDesfeita = false;
    outboxMudar(r, fila => {
      const i = fila.find(x => x.kind === 'desfazerBaixa' && x.payload?.p_baixa === b?.baixaId);
      jaDesfeita = !!i;
      return i ? fila.filter(x => x !== i) : fila;
    });
    if (jaDesfeita) return '';
    mexerNaBaixaLocal(r, b, -1);
    return MOTIVO_BAIXA_DESFEITA[motivo] || `A baixa não foi aceita: ${motivo}`;
  }, [mexerNaBaixaLocal]);

  /**
   * Dá baixa em `potes` embalagens da etiqueta `etq`.
   * acao: 'saida' (com destino) | 'perda' (com motivo) | 'usada' (só marca).
   * Devolve o que o "Desfazer" precisa, ou null se não pôde.
   */
  const baixarEtiqueta = useCallback(({ etq, acao, potes = 1, quantidade = null, destino = '', responsavel = '', turno = '', motivo = null, produto = null }) => {
    if (soLeituraRef.current || emSuporteRef.current) { avisaBloqueioLeitura(); return null; }
    if (!etq?.id || !['saida', 'perda', 'usada'].includes(acao)) return null;
    const r = ridRef.current;
    const cozinha = moduloRef.current;
    const baixaId = novaBaixaId();
    let registro = null;
    if (acao !== 'usada') {
      const dados = registroDaBaixa({ acao, etq, produto, quantidade, destino, responsavel, turno, dia: hoje(), hora: fmtHora(), baixaId, motivo });
      registro = { ...dados, id: novoIdDeRegistro(), ts: Date.now() };
    }
    const b = { baixaId, etiquetaId: etq.id, nome: etq.nome, potes, acao, registro, cozinha, quando: Date.now() };
    mexerNaBaixaLocal(r, b, +1);
    logAudit(acao === 'usada' ? 'marcou embalagem como usada' : `registrou ${acao === 'saida' ? 'saída' : 'perda'} pela etiqueta`,
      `${etq.nome || ''} · ${codigoLegivel(etq.id)}${potes > 1 ? ` · ${potes} embalagens` : ''}`);
    // ⚠️ entra na fila DEPOIS da etiqueta, se ela também ainda não subiu: a
    // fila sobe em ordem, então o banco já conhece a etiqueta quando a baixa chega
    if (nuvemDe(r)) {
      outboxAdd(r, { kind: 'baixaEtiqueta', op: 'rpc', payload: { local: b, args: {
        p_baixa: baixaId, p_etiqueta: etq.id, p_acao: acao, p_potes: potes,
        p_registro_id: registro?.id || null, p_dados: registro ? semIdTs(registro) : null, p_ts: registro?.ts || null,
      } } });
    }
    return b;
  }, [mexerNaBaixaLocal, logAudit]);

  /** Desfaz uma baixa (o "Desfazer" do aviso; até 24 horas). */
  const desfazerBaixa = useCallback((b) => {
    if (soLeituraRef.current || emSuporteRef.current) { avisaBloqueioLeitura(); return; }
    if (!b?.baixaId) return;
    const r = ridRef.current;
    mexerNaBaixaLocal(r, b, -1);
    logAudit('desfez baixa pela etiqueta', `${b.nome || ''} · ${codigoLegivel(b.etiquetaId)}`);
    // ainda na fila: nunca chegou ao banco, basta tirar de lá
    if (nuvemDe(r) && tirarDaFila(r, i => i.kind === 'baixaEtiqueta' && i.payload?.args?.p_baixa === b.baixaId)) {
      outboxAdd(r, { kind: 'desfazerBaixa', op: 'rpc', payload: { p_baixa: b.baixaId, local: b } });
    }
  }, [mexerNaBaixaLocal, logAudit, tirarDaFila]);

  /**
   * A etiqueta pelo código, direto do banco — para o QR de uma etiqueta que
   * não está na lista aberta (outra cozinha, impressa há muito tempo).
   * Devolve a etiqueta com a `cozinha` dona, ou null.
   */
  const buscarEtiqueta = useCallback(async (id) => {
    const r = nuvemDe(ridRef.current);
    if (!r || !id) return null;
    // o código exato e as variações com letra parecida (O/0, I/L/1): o
    // exato ganha; entre variações, só vale se der UMA etiqueta
    const { data, error } = await supabase.from('etiquetas')
      .select('id, cozinha, status, baixadas, dados, apagada_em').eq('restaurante_id', r)
      .in('id', candidatosDoCodigo(id)).is('apagada_em', null).limit(5);
    if (error || !data?.length) return null;
    const linha = data.find(l => l.id === id) || (data.length === 1 ? data[0] : null);
    return linha ? { ...linhaParaEtiqueta(linha), cozinha: linha.cozinha } : null;
  }, []);

  const addRegistro = useCallback((tipo, registro) => {
    if (soLeituraRef.current) { avisaBloqueioLeitura(); return; } // modo suporte = só leitura
    const r = ridRef.current;
    const cozinha = moduloRef.current;
    const novo = { ...registro, id: novoIdDeRegistro(), ts: Date.now() };
    mudarLista(r, cozinha, LISTA_DO_TIPO[tipo], lista => [...lista, novo]);
    const row = linhaDoRegistro(r, cozinha, tipo, novo);
    acompanharBrutos(row);
    if (nuvemDe(r)) outboxAdd(r, { kind: 'registro', op: 'insert', payload: row });
    logAudit(`registrou ${ROTULO[tipo]}`, RESUMOS[ROTULO[tipo]]?.(novo) || '');
    return novo; // quem oferece "Desfazer" precisa do id
  }, [logAudit, RESUMOS, mudarLista, acompanharBrutos]);

  // ⚠️ O BANCO NUNCA VAI ACEITAR ESTE LANÇAMENTO (tipo de estoque que ele não
  // conhece, coluna que não existe): desfaz aqui e conta o que houve. Foi assim
  // que o Estoque Seco passou semanas gravando só no tablet: a tela dizia
  // "salvo", o banco recusava. Mentir sobre sucesso é pior que dar erro.
  const recusarRegistro = useCallback((r, linha, mensagem) => {
    const { modulo: cozinha, tipo } = lerTipo(linha?.tipo);
    if (!LISTA_DO_TIPO[tipo]) return;
    mudarLista(r, cozinha, LISTA_DO_TIPO[tipo], semEle(linha.id));
    if (ridRef.current === r) acompanharBrutos({ ...linha, deleted: true });
    avisaErroDefinitivo(mensagem);
  }, [mudarLista, acompanharBrutos]);

  const removeRegistro = useCallback((tipo, id) => {
    if (soLeituraRef.current) { avisaBloqueioLeitura(); return; } // modo suporte = só leitura
    const r = ridRef.current;
    const alvo = dadosRef.current[LISTA_DO_TIPO[tipo]].find(x => x.id === id);
    mudarLista(r, moduloRef.current, LISTA_DO_TIPO[tipo], semEle(id));
    acompanharBrutos({ id, restaurante_id: r, deleted: true });
    // ⚠️ AINDA NA FILA: o banco nem tem a linha — basta tirar de lá. Antes o
    // apagar acertava zero linhas sem erro, e o lançamento, ao subir depois,
    // ressuscitava.
    if (nuvemDe(r) && tirarDaFila(r, i => i.kind === 'registro' && i.op === 'insert' && i.payload?.id === id)) {
      outboxAdd(r, { kind: 'registro', op: 'delete', payload: { id } });
    }
    if (alvo) logAudit(`removeu ${ROTULO[tipo]}`, RESUMOS[ROTULO[tipo]]?.(alvo) || '');
  }, [logAudit, RESUMOS, mudarLista, acompanharBrutos, tirarDaFila]);

  const addCompra      = useCallback((x) => addRegistro('compra', x), [addRegistro]);
  const removeCompra   = useCallback((x) => removeRegistro('compra', x), [removeRegistro]);
  const addEntrada     = useCallback((x) => addRegistro('entrada', x), [addRegistro]);
  const removeEntrada  = useCallback((x) => removeRegistro('entrada', x), [removeRegistro]);
  const addSaida       = useCallback((x) => addRegistro('saida', x), [addRegistro]);
  const removeSaida    = useCallback((x) => removeRegistro('saida', x), [removeRegistro]);
  const addApara       = useCallback((x) => addRegistro('apara', x), [addRegistro]);
  const removeApara    = useCallback((x) => removeRegistro('apara', x), [removeRegistro]);
  const addDesperdicio = useCallback((x) => addRegistro('perda', x), [addRegistro]);
  const removeDesperdicio = useCallback((x) => removeRegistro('perda', x), [removeRegistro]);
  const addAjuste      = useCallback((x) => addRegistro('ajuste', x), [addRegistro]);
  const removeAjuste   = useCallback((x) => removeRegistro('ajuste', x), [removeRegistro]);

  // Desfazer: devolve um registro removido exatamente como era (mesmo id/ts)
  const restaurarRegistro = useCallback((tipo, registro) => {
    if (soLeituraRef.current) { avisaBloqueioLeitura(); return; } // modo suporte = só leitura
    if (!LISTA_DO_TIPO[tipo] || !registro) return;
    const r = ridRef.current;
    // o "desfazer" devolve o registro À COZINHA DE ONDE SAIU: sem isso, apagar
    // uma entrada no Estoque Seco e desfazer ressuscitava ela dentro da Cozinha
    // de Produção, inflando o estoque errado.
    const cozinha = moduloRef.current;
    mudarLista(r, cozinha, LISTA_DO_TIPO[tipo], lista => (lista.some(x => x.id === registro.id) ? lista
      : [...lista, registro].sort((a, b) => (a.ts || 0) - (b.ts || 0))));
    const row = linhaDoRegistro(r, cozinha, tipo, registro);
    acompanharBrutos(row);
    if (nuvemDe(r)) {
      // o "apagar" que ainda não subiu sai da fila: tentado depois, apagaria o
      // que o Desfazer acabou de devolver
      tirarDaFila(r, i => i.kind === 'registro' && i.op === 'delete' && i.payload?.id === registro.id);
      outboxAdd(r, { kind: 'registro', op: 'insert', volta: true, payload: row });
    }
    logAudit(`restaurou ${ROTULO[tipo]} (desfazer)`, RESUMOS[ROTULO[tipo]]?.(registro) || '');
  }, [logAudit, RESUMOS, mudarLista, acompanharBrutos, tirarDaFila]);

  // ── Pendências de sincronização (badge offline) ───────────
  // ⚠️ LIDO UM INSTANTE DEPOIS: tudo passa pela fila, até com internet boa, e o
  // selo de "sincronizando" piscaria a cada toque. Só aparece o que demora.
  useEffect(() => {
    let relogio = null;
    const ler = () => {
      clearTimeout(relogio); relogio = null;
      setPendencias(rid ? outboxCount(rid) : 0);
      setMotivoDaEspera((rid && outboxGet(rid).find(i => !i._morto && i._motivo)?._motivo) || '');
      const presos = rid ? outboxMortos(rid) : [];
      setMortos(prev => (prev.length || presos.length ? presos : prev));
    };
    const aoMudar = () => {
      if (aparelhoSemRede()) ler();
      else if (!relogio) relogio = setTimeout(ler, 700);
    };
    ler();
    const onOnline = () => { setOnline(true); ler(); };
    const onOffline = () => { setOnline(false); ler(); };
    window.addEventListener('outbox-mudou', aoMudar);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearTimeout(relogio);
      window.removeEventListener('outbox-mudou', aoMudar);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [rid]);

  // ── O que o banco recusou de vez: tentar de novo / descartar ──
  const retentarMortos = useCallback(() => {
    if (!rid) return;
    outboxMudar(rid, fila => (fila.some(estaMorto) ? fila.map(i => (estaMorto(i) ? ressuscitar(i) : i)) : fila));
    avisa('forcar-sync');
  }, [rid]);
  const descartarMortos = useCallback(() => {
    if (!rid) return;
    const sairam = outboxGet(rid).filter(estaMorto);
    if (!sairam.length) return;
    outboxMudar(rid, fila => fila.filter(i => !estaMorto(i)));
    // o que foi descartado sai da tela: vale o que o servidor tem
    new Set(sairam.filter(ehMudancaDeDoc).map(i => i.payload.chave)).forEach(chave => mostrarDoc(rid, chave));
    setRodadaSync(n => n + 1);
  }, [rid, mostrarDoc]);

  // ── Consumo, para quem não tem tela de saída ───────────────
  //
  // A Cozinha de Finalização não registra prato a prato: o consumo dela nasce da
  // diferença entre o disponível e a sobra contada no fechamento de turno.
  // Convertido para o formato de saída, ele alimenta média diária, previsão de
  // ruptura e sugestão de mín/máx SEM duplicar nenhuma dessas contas — e é o que
  // destrava o auto-mín/máx, que estava desligado lá por falta de `saidas`.
  const saidasParaConsumo = useMemo(
    () => (temRecurso(moduloEfetivo, 'saidas') ? saidas : consumoComoSaidas(ajustes)),
    [moduloEfetivo, saidas, ajustes],
  );

  // ── Estoque (calculado uma vez, partilhado por todos os componentes) ─
  // ⚠️ `recebimentos` PRECISA entrar. A Cozinha de Finalização não tem tela de
  // entrada: tudo o que chega nela vem da Produção, como recebimento. Sem esta
  // lista o estoque dela ficava sempre ZERADO — a bancada recebia 20 porções e
  // a tela mostrava 0, o que também derrubava alertas e mín/máx.
  // `comprasQueEntram` só devolve algo onde a compra É a entrada (Seco), já na
  // unidade de cada item.
  const entradasDoEstoque = useMemo(
    () => [...entradas, ...recebimentos, ...comprasQueEntram(moduloEfetivo, compras, produtos)],
    [entradas, recebimentos, compras, moduloEfetivo, produtos],
  );
  const estoque = useMemo(
    () => calcEstoquePuro({ produtos, entradas: entradasDoEstoque, saidas, ajustes, desperdicio }),
    [produtos, entradasDoEstoque, saidas, ajustes, desperdicio]
  );

  // ── Lotes por validade (2ª etapa da baixa pela etiqueta, 01/10/2026) ─
  // Calculado UMA vez, com as MESMAS entradas do saldo. Antes Validades,
  // Painel e Saídas chamavam calcLotes só com `entradas`: a Finalização
  // (que só recebe) e o Seco (onde a compra é a entrada) nunca viam lote
  // nenhum — a validade do fabricante digitada na compra não gerava alerta.
  // As contagens (Inventário, Fechar Turno) acertam os lotes ao que sobrou.
  const lotes = useMemo(
    () => calcLotes(entradasDoEstoque, saidas, desperdicio, produtos, ajustes),
    [entradasDoEstoque, saidas, desperdicio, produtos, ajustes]
  );

  // ── Para onde a saída pode ir (os botões de destino) ───────────
  // ⚠️ `locais` guarda o destino fixo de toda Finalização que já existiu
  // (mesclarFixos só acrescenta). Uma Finalização ARQUIVADA continuava como
  // botão: o que ia para ela entrava num estoque que ninguém mais abre. E fora
  // da Produção o destino Finalização é beco sem saída (a ponte só lê saída da
  // Produção). A lista completa continua valendo para dar NOME no histórico.
  const destinosDeSaida = useMemo(() => {
    const ativas = new Set(estoques.filter(e => e.tipo === 'finalizacao' && !e.arquivado).map(e => e.id));
    const daProducao = tipoBase(moduloEfetivo) === MODULO_PADRAO;
    return (locais || []).filter(l => l && (tipoBase(l.id) !== 'finalizacao' || (daProducao && ativas.has(l.id))));
  }, [locais, estoques, moduloEfetivo]);

  // Migração única: copia gramatura/coccao de fichas para os produtos correspondentes
  const gramigrRef = useRef(false);
  useEffect(() => {
    if (gramigrRef.current || prefs.gramaturasMigradas) { gramigrRef.current = true; return; }
    if (!podeCatalogoRef.current || emSuporteRef.current) return; // o banco só aceita de quem gerencia itens (M56)
    if (!fichas.length || !produtos.length) return;
    gramigrRef.current = true;
    let mudou = false;
    const next = produtos.map(p => {
      if (p.gramatura) return p;
      const nome = p.nome.toLowerCase().trim();
      const ficha = fichas.find(f => f.materiaPrima.toLowerCase().trim() === nome);
      if (!ficha) return p;
      mudou = true;
      return { ...p, gramatura: ficha.gramatura, coccao: parseFloat(ficha.coccao) || 0 };
    });
    if (mudou) setProdutos(next);
    setPref('gramaturasMigradas', true);
  }, [fichas, produtos, prefs.gramaturasMigradas, setProdutos, setPref]);

  // ⚠️ QUEM ACABOU DE SUBIR DE PLANO PRECISA SABER O QUE FALTA. A conta muda
  // de `etiquetas` para `completo` no painel, longe do cliente: do lado dele o
  // app simplesmente amanhece com telas novas e o estoque todo zerado — o que
  // parece perda de dado, e não é. Os itens estão lá; ninguém disse a
  // quantidade ainda, porque no plano anterior isso não existia.
  //
  // Só marca a virada quando o produto ANTERIOR era conhecido: conta antiga,
  // que nunca gravou `produtoVisto`, apenas registra onde está — senão todo
  // mundo receberia "bem-vindo ao completo" no primeiro deploy.
  //
  // ⚠️ Não roda no modo suporte: quem está vendo é o super-admin, e a marca
  // ficaria gravada nas prefs do CLIENTE por causa de uma visita.
  const upgradeRef = useRef(null); // a conta em que já se decidiu
  useEffect(() => {
    if (!rid || upgradeRef.current === rid || impersonando || sessao?.demo || !nuvemCarregada) return;
    // ⚠️ SÓ DECIDE COM AS PREFS QUE O SERVIDOR MOSTROU. O estado, na primeira
    // passada, ainda é o padrão, sem marca nenhuma — e num aparelho que já tinha
    // a conta guardada a decisão saía dali: gravava `produtoVisto: 'completo'`
    // por cima da marca antiga e engolia o aviso justamente de quem acabou de
    // subir de plano (22/12/2026).
    if (!docsDoServidor(rid).prefs) return;
    upgradeRef.current = rid;
    const marca = marcaDeUpgrade(cacheGet(rid, 'prefs', {}).produtoVisto, produtoAtivo(sessao, null), hoje());
    if (marca) setPrefs(marca);
  }, [rid, sessao, impersonando, nuvemCarregada, prefs, setPrefs, docsDoServidor]);

  // ⚠️ MIGRAÇÃO ÚNICA: as etiquetas avulsas viram itens do catálogo.
  // Eram uma segunda lista para a mesma pergunta — "o que eu etiqueto?" — e a
  // pessoa tinha que adivinhar em qual procurar. O que diferenciava um avulso
  // era a data ser de ABERTURA, e isso hoje é um campo do próprio item.
  //
  // O prazo vai IGUAL em todos os estados de armazenamento, de propósito: a
  // etiqueta avulsa não passava por seletor nenhum (`armazenamento: null`,
  // prazo fixo). Repetir o número é o que garante que a validade impressa saia
  // a MESMA de antes, escolha a pessoa o estado que escolher. Quem quiser
  // separar congelado de resfriado ajusta em Meus itens, uma vez.
  //
  // Não apaga a lista velha: se algo aqui estiver errado, o dado original
  // ainda está no documento `etiquetasAvulsas` para eu conferir. Ela só deixa
  // de ter tela — e a flag em prefs impede que rode duas vezes.
  const avulsasRef = useRef(false);
  useEffect(() => {
    if (avulsasRef.current || prefs.avulsasMigradas) { avulsasRef.current = true; return; }
    if (!podeCatalogoRef.current || emSuporteRef.current) return; // o banco só aceita de quem gerencia itens (M56)
    if (!etiquetasAvulsas.length) return;
    avulsasRef.current = true;

    const estados = armazenamentosAtivos(prefs).map(a => a.id);
    const novos = [];
    for (const e of etiquetasAvulsas) {
      // id ESTÁVEL: se a migração rodar de novo (dois aparelhos, prefs que não
      // sincronizou), o item é o mesmo — não nasce um gêmeo.
      const id = `avulsa_${e.id}`;
      if (produtos.some(p => p.id === id)) continue;
      const dias = Number(e.diasValidade) || 0;
      novos.push(comEspelhoDePrazos({
        id,
        nome: e.nome,
        categoria: 'Abertos',
        unidade: 'unid',
        tipoData: e.tipoData || 'abertura',
        armazenamentoPadrao: estados[0] || 'congelado',
        marca: '', sif: '', medidaPadrao: '', gramatura: 0,
        min: 0, max: 0, estoqueInicial: 0, pesoUnidade: 0,
        ativo: true,
      }, Object.fromEntries(estados.map(k => [k, dias]))));
    }

    if (novos.length) {
      setProdutos([...produtos, ...novos]);
      if (!categorias.includes('Abertos')) setCategorias([...categorias, 'Abertos']);
    }
    setPref('avulsasMigradas', true);
  }, [etiquetasAvulsas, produtos, categorias, prefs, setProdutos, setCategorias, setPref]);

  // Modo automático mín/máx
  // Usa saidas como trigger principal; produtos via ref para não criar loop de re-render.
  // O ref é atualizado em efeito (não durante o render) e o recálculo é debounced para
  // evitar tempestade de writes entre tablets quando uma saída chega via realtime.
  const produtosAutoRef = useRef(null);
  const saidasRef = useRef([]);
  useEffect(() => { produtosAutoRef.current = produtos; }, [produtos]);
  useEffect(() => { saidasRef.current = saidasParaConsumo; }, [saidasParaConsumo]);
  useEffect(() => {
    if (!prefs.autoMinMax) return;
    // ⚠️ M56: o banco só grava o catálogo de quem gerencia itens. O aparelho da
    // cozinha deixa o recálculo para o da gerência (senão a fila acumularia recusas).
    // O suporte da Aurum também não: seria mexer na casa por estar olhando.
    if (!podeCatalogoRef.current || emSuporteRef.current) return;
    // ⚠️ SÓ ONDE AS METAS SÃO DESTA COZINHA (D5, 15/10/2026). A Finalização usa o
    // catálogo da Produção: recalcular ali gravava nas metas da Produção o
    // consumo da bancada, e os dois aparelhos ficavam se desfazendo.
    if (!temRecurso(moduloEfetivo, 'metasDeEstoque')) return;
    const t = setTimeout(() => {
      const prods = produtosAutoRef.current;
      if (!prods) return;
      // `saidasParaConsumo`: na Finalização isto é o consumo apurado no
      // fechamento de turno. Com lista vazia calcSugestoesMinMax devolve {} e
      // nada é gravado — a trava que existia aqui deixou de ser necessária.
      const sug = calcSugestoesMinMax(prods, saidasRef.current, undefined, prefs.diasMin || DIAS_MIN, prefs.diasMax || DIAS_MAX, prefs.minMaxPorDiaSemana);
      let mudou = false;
      const next = prods.map(p => {
        const s = sug[p.id];
        // `Number.isFinite` não é paranoia: com min/max NaN a comparação
        // `p.min !== s.min` é SEMPRE verdadeira (NaN nunca é igual a NaN), então
        // o efeito gravava o catálogo a cada ciclo sem nunca convergir, e o
        // produto com NaN sumia da lista de compras. A raiz está corrigida em
        // calcSugestoesMinMax; isto impede que qualquer nova fonte de NaN
        // chegue ao catálogo de novo.
        if (!s || !Number.isFinite(s.min) || !Number.isFinite(s.max)) return p;
        if (p.min !== s.min || p.max !== s.max) { mudou = true; return { ...p, min: s.min, max: s.max }; }
        return p;
      });
      if (mudou) setProdutos(next);
    }, 1500);
    return () => clearTimeout(t);
  }, [saidasParaConsumo, prefs.autoMinMax, prefs.diasMin, prefs.diasMax, prefs.minMaxPorDiaSemana, setProdutos, moduloEfetivo]);

  // ── O APARELHO ACORDOU (28/09/2026, achado da análise) ────────────
  // O tempo real cai quando o celular ou o computador dorme e, ao voltar, não
  // repõe o que passou — a tela ficava sem as etiquetas e os lançamentos dos
  // outros aparelhos até o app ser reaberto. Agora, voltando depois de mais
  // de 2 minutos fora (ou quando a internet volta), a leitura é refeita. Com
  // o "só o que mudou" (M53/M57) isso custa quase nada.
  // ⚠️ A ADMINISTRAÇÃO ABRIU OU FECHOU (M62, 24/11/2026): o banco passa a
  // entregar — ou a esconder — o que é de dono (os custos, `precos`). A
  // leitura dos documentos é refeita (só o que mudou, como na volta do
  // aparelho). Na demonstração não há banco: nada a reler.
  const releituraDaAdm = !!rid && rid !== 'demo' && !!administracaoAberta;
  useEffect(() => {
    if (!rid || rid === 'demo') return undefined;
    let escondidoEm = 0;
    const aoMudar = () => {
      if (document.visibilityState === 'hidden') { escondidoEm = Date.now(); return; }
      if (escondidoEm && Date.now() - escondidoEm > 2 * 60 * 1000) setRodadaSync(n => n + 1);
      escondidoEm = 0;
    };
    const aoVoltarRede = () => setRodadaSync(n => n + 1);
    document.addEventListener('visibilitychange', aoMudar);
    window.addEventListener('online', aoVoltarRede);
    return () => {
      document.removeEventListener('visibilitychange', aoMudar);
      window.removeEventListener('online', aoVoltarRede);
    };
  }, [rid]);

  // ── Presença (M58): o painel da Aurum vê quem está com o app aberto ──
  // ⚠️ Modo suporte e demonstração NÃO dão sinal: seria a própria Aurum
  // acendendo o "em uso agora" do cliente ao entrar para ajudar.
  const semPresenca = !rid || rid === 'demo' || !!impersonando || !!sessao?.demo || !!sessao?.eSuperAdmin;
  useEffect(() => (semPresenca ? undefined : iniciarPresenca()), [semPresenca, rid]);

  // ── A SUBIDA DA FILA (lib/filaDeEnvio.js) ──────────────────
  // ⚠️ ESTE EFEITO VEM ANTES DO DE SINCRONIZAÇÃO: a leitura do banco começa
  // pedindo uma subida, e os efeitos rodam na ordem em que aparecem aqui.
  useEffect(() => {
    let vivo = true;
    let reler = false;
    // O que não deu certo (mandar a fila, ler o banco) é tentado de novo
    // sozinho, cada vez mais espaçado. Com o APARELHO sem rede não adianta
    // tentar: quem chama de volta é o 'online'.
    const tentativa = criarNovaTentativa({ tentar: () => setRodadaSync(n => n + 1) });
    const falta = new Set();
    const anotar = (oQue, deuCerto) => {
      if (deuCerto) falta.delete(oQue); else falta.add(oQue);
      if (!falta.size) tentativa.deuCerto();
      else if (!aparelhoSemRede()) tentativa.agendar();
    };
    const fila = criarFilaDeEnvio({
      // ⚠️ demonstração e suporte só de leitura não mandam nada
      conta: () => {
        const r = nuvemDe(ridRef.current);
        const dono = sessaoRef.current?.usuarioId;
        return vivo && r && dono && !soLeituraRef.current ? { rid: r, dono } : null;
      },
      semRede: aparelhoSemRede,
      enviar: criarEnvio({
        supabase, subirDocumento, recusarBaixa, recusarRegistro,
        refazerBaixa: (r, b) => mexerNaBaixaLocal(r, b, +1),
        administracaoAberta: () => administracaoRef.current,
        aoConfirmar: (item, { rid: r }) => {
          // ⚠️ a resposta pode chegar depois de outra casa entrar neste aparelho:
          // o lançamento de uma aparecia na lista da outra
          if (ridRef.current !== r) return;
          recentesRef.current.confirmou(item, r);
          if (item.kind === 'auditoria') {
            setAuditoriaRaw(prev => {
              const lista = confirmarAuditoria(prev, item.payload?.local);
              if (lista !== prev) cacheSet(r, 'auditoria', lista);
              return lista;
            });
          }
          // ⚠️ foi duas vezes (a resposta da primeira se perdeu): uma leitura no
          // meio já trouxe a baixa do banco, e a tela a contou outra vez
          if (item._semResposta && /baixa/i.test(item.kind)) reler = true;
        },
      }),
      // ⚠️ desistiu de vez (M50): o lançamento não vai subir sozinho — a Aurum
      // precisa saber, não só o aparelho
      aoDesistir: (item) => relatarErro({ tipo: 'fila', mensagem: `${item.kind}/${item.op}: ${item._ultimoErro}` }),
      aoAvisar: avisaDaFila,
      aoParar: ({ fim, rid: r }) => {
        if (['naoChegou', 'tropecou'].includes(fim) && outboxSoNaMemoria(r)) avisa('fila-cheia');
        // ⚠️ o banco tropeçou em algum item: tenta de novo sozinho. Antes a
        // etiqueta esperava a próxima vez que alguém mexesse no aparelho.
        if (fim !== 'conta') anotar('fila', fim === 'fim' && !temTropeco(outboxGet(r)));
        if (reler) { reler = false; setRodadaSync(n => n + 1); }
      },
    });
    subidaRef.current = { ...fila, leitura: (deuCerto) => anotar('leitura', deuCerto) };
    const oQueEntrou = () => { fila.pedir(); };
    const tudo = () => { fila.pedir({ completa: true }); };
    window.addEventListener('fila-nova', oQueEntrou);
    window.addEventListener('forcar-sync', tudo);
    return () => {
      vivo = false;
      tentativa.parar();
      window.removeEventListener('fila-nova', oQueEntrou);
      window.removeEventListener('forcar-sync', tudo);
    };
  }, [subirDocumento, recusarBaixa, recusarRegistro, mexerNaBaixaLocal]);

  // ── Hidratação (cache → rede) + tempo real ─────────────────
  // O setState síncrono neste efeito é o coração do offline-first: o cache
  // local precisa aparecer no primeiro paint pós-login (antes da rede).
  const telaAbertaRef = useRef('');
  /* eslint-disable react-hooks/set-state-in-effect -- hidratação síncrona do cache é intencional */
  useEffect(() => {
    // ⚠️ RELER NÃO É ABRIR: quando só a rodada mudou (o aparelho acordou, a
    // internet voltou, a Administração abriu), a tela já está certa e fica
    // como está até o banco responder.
    const telaAberta = [rid, moduloEfetivo, baseCatalogo, chaveDestinos].join('|');
    const soReler = telaAbertaRef.current === telaAberta;
    telaAbertaRef.current = telaAberta;
    if (espelhoRef.current.rid !== rid) { // outra conta: nada da anterior vale
      espelhoRef.current = { rid, docs: {} };
      recentesRef.current.esquecer(Infinity);
      setBrutos({ registros: [], docs: {} });
    }
    if (!soReler) {
      // a primeira leitura da nuvem ainda não chegou (a tela mostra "carregando" em vez de "vazio")
      setNuvemCarregada(rid === 'demo');
      // as prefs do cache são as da conta (como ficaram da última vez); sem cache, só a nuvem diz
      setPrefsConhecidas(rid === 'demo' || (!!rid && cacheGet(rid, 'prefs', null) !== null));
    }
    docsDaTelaRef.current = {};
    if (!rid) {
      // sem sessão: volta aos valores padrão
      Object.entries(SET_DOC).forEach(([nome, setRaw]) => setRaw(CAT[nome] ?? {}));
      setPrefsRaw(CAT.prefs);
      Object.values(SET_LISTA).forEach(setRaw => setRaw([]));
      setAuditoriaRaw([]); setRecebimentosRaw([]);
      return;
    }

    // MODO DEMONSTRAÇÃO: semeia os dados de exemplo e PARA aqui — nada de
    // rede, realtime nem fila offline. O rascunho do visitante fica no cache
    // pe::demo::* (apagado no logout pelo AuthContext).
    if (rid === 'demo') {
      // Seed DO MÓDULO ABERTO, e cache pelas MESMAS chaves do app real
      // (k()/kc()). Antes eram chaves cruas — 'produtos', 'compras' — então o
      // Estoque Seco da demo mostrava picanha e filé mignon, e o que o
      // visitante lançava "no Seco" reaparecia na "Produção", porque os três
      // módulos gravavam no mesmo lugar. kc() mantém a Finalização lendo o
      // catálogo da Produção, que é o comportamento correto.
      const seed = gerarDemoSeed(tipoBase(moduloEfetivo));
      // ⚠️ A demo do plano Etiquetas tem CATÁLOGO PRÓPRIO, curto — quatro itens
      // e o estabelecimento completo (ver PRODUTOS_DEMO_ETIQUETAS, onde está o
      // porquê de cada um). Não é o catálogo do plano completo: picanha em
      // PORÇÃO com estoque e lote é tela que esta conta nunca vai ver.
      // As categorias da biblioteca inteira ficam, senão o primeiro cadastro do
      // visitante não tem onde ser classificado.
      const c = soEtiqRef.current
        ? {
            ...seed.catalogos,
            produtos: PRODUTOS_DEMO_ETIQUETAS,
            categorias: [...CATEGORIAS_BIBLIOTECA],
            etiquetasAvulsas: [],
            prefs: { ...seed.catalogos.prefs, ...PREFS_DEMO_ETIQUETAS },
          }
        // o Pro usa a mesma casa de exemplo: sem o endereço, a etiqueta saía
        // sem rodapé e a tela Imprimir pedia para cadastrar (22/12/2026)
        : { ...seed.catalogos, prefs: { ...seed.catalogos.prefs, estabelecimento: PREFS_DEMO_ETIQUETAS.estabelecimento } };
      // O seed de movimentos vale só para a instância RAIZ. Uma instância criada
      // pelo visitante tem que começar VAZIA — herdar as entradas e saídas de
      // exemplo da raiz faria dois estoques distintos mostrarem o mesmo
      // movimento, que é justamente o contrário do que a tela quer ensinar.
      const g = ehIdInstancia(moduloEfetivo) ? {} : seed.registros;
      setProdutosRaw(cacheGet(rid, kc('produtos'), c.produtos));
      setMetasRaw(cacheGet(rid, k('metas'), {}));   // mín/máx desta instância
      setCategoriasRaw(cacheGet(rid, kc('categorias'), c.categorias));
      setPessoasRaw(cacheGet(rid, 'pessoas', c.pessoas)); // equipe é da conta
      // João com a senha 12; Maria cria a dela no 1º toque (ver SENHAS_EQUIPE_DEMO)
      setSenhasEquipeRaw(cacheGet(rid, 'senhasEquipe', SENHAS_EQUIPE_DEMO));
      setUsoEquipeRaw(cacheGet(rid, 'usoEquipe', {}));
      setDestinosRaw(cacheGet(rid, k('destinos'), c.destinos));
      setFichasRaw(cacheGet(rid, kc('fichas'), c.fichas));
      setProducoesRaw(cacheGet(rid, k('producoes'), c.producoes));
      // os destinos fixos (Finalizações vivas) entram como na conta real — a
      // demo da Produção não oferecia mandar para a Finalização
      const LOCD = locaisPadrao(c.locais, estoquesRef.current, moduloEfetivo, []);
      setLocaisRaw(mesclarFixos(cacheGet(rid, k('locais'), LOCD), LOCD));
      setListaManualRaw(cacheGet(rid, k('listaManual'), c.listaManual));
      setEtiquetasAvulsasRaw(cacheGet(rid, k('etiquetasAvulsas'), c.etiquetasAvulsas));
      setEtiquetasImpressasRaw(cacheGet(rid, k('etiquetasImpressas'), []));
      setPrefsRaw(cacheGet(rid, 'prefs', c.prefs)); // prefs é da conta, não do módulo
      setComprasRaw(cacheGet(rid, k('compras'), g.compras || []));
      setEntradasRaw(cacheGet(rid, k('entradas'), g.entradas || []));
      setSaidasRaw(cacheGet(rid, k('saidas'), g.saidas || []));
      setAparasRaw(cacheGet(rid, k('aparas'), g.aparas || []));
      setDesperdicioRaw(cacheGet(rid, k('desperdicio'), g.desperdicio || []));
      setAjustesRaw(cacheGet(rid, k('ajustes'), g.ajustes || []));
      // ⚠️ A PONTE TAMBÉM NA DEMO (01/10/2026): o recebimento é a saída das
      // Produções com destino nesta Finalização, lida do cache delas — antes
      // era uma lista à parte, e o que o visitante mandava não chegava aqui.
      setRecebimentosRaw(tipoBase(moduloEfetivo) === 'finalizacao'
        ? estoquesRef.current
          .filter(e => e.tipo === MODULO_PADRAO)
          .flatMap(e => cacheGet(rid, chaveModulo(e.id, 'saidas'),
            ehIdInstancia(e.id) ? [] : (gerarDemoSeed(MODULO_PADRAO).registros.saidas || [])))
          .filter(r => r && r.destino === moduloEfetivo)
          .sort((a, b) => (a.ts || 0) - (b.ts || 0))
        : []);
      setAuditoriaRaw(cacheGet(rid, 'auditoria', g.auditoria || [])); // auditoria é da conta
      // Documentos da CONTA que o ramo demo também precisa ler do cache, senão
      // o visitante cria um estoque e ele desaparece no recarregar — a queda
      // para a raiz funciona (a proteção está certa), mas parece bug.
      setEstoquesDocRaw(cacheGet(rid, 'estoques', {}));
      setPermissoesRaw(cacheGet(rid, 'permissoes', {}));
      // preços de exemplo: Custos não abre zerado na demonstração (D9)
      setPrecosRaw(cacheGet(rid, 'precos', soEtiqRef.current ? {} : PRECOS_DEMO));

      // A demo não passa pela rede, então não existe "bruto" vindo do servidor —
      // e sem ele o Balanço e os seletores de visão da Administração ficariam
      // vazios justamente onde o visitante explora o app. Aqui os brutos são
      // MONTADOS a partir do cache de cada estoque, no mesmo formato que a
      // hidratação real produz.
      const LISTA_PARA_TIPO = {
        compras: 'compra', entradas: 'entrada', saidas: 'saida',
        aparas: 'apara', desperdicio: 'perda', ajustes: 'ajuste',
      };
      const regsDemo = [];
      const docsDemo = {};
      // pelo REF, não pelo estado: `estoques` é um array novo a cada mudança e
      // colocá-lo nas deps deste efeito já causou laço infinito de render uma
      // vez (o efeito grava estado que muda o array que dispara o efeito).
      estoquesRef.current.forEach(e => {
        // ⚠️ O SEED entra como queda, igual à hidratação do estoque aberto.
        // O seed alimenta o estado por fallback do cacheGet mas NÃO é gravado
        // no cache, e este laço lia só o cache — então a operação mostrava as
        // compras de exemplo e a Administração não mostrava nenhuma. Na demo,
        // que é a tela de venda do app, isso fazia o relatório parecer quebrado.
        const seedE = ehIdInstancia(e.id) ? {} : gerarDemoSeed(tipoBase(e.id)).registros;
        Object.entries(LISTA_PARA_TIPO).forEach(([lista, tipo]) => {
          cacheGet(rid, chaveModulo(e.id, lista), seedE[lista] || []).forEach(reg => {
            const { id, ts, ...dados } = reg;
            regsDemo.push({ id, restaurante_id: rid, ts, tipo: tipoModulo(e.id, tipo), dados, deleted: false });
          });
        });
        // catálogo e metas, nas mesmas chaves que visaoDoEstoque procura
        // ⚠️ A QUEDA É O CATÁLOGO DA DEMO, não o padrão do produto (auditoria
        // de 14/10/2026). Com o padrão, o Relatório da demonstração procurava
        // "empanado" e "picanha" num catálogo que não os tem e mostrava os
        // códigos no lugar dos nomes — na tela de venda. Os destinos (locais
        // e destinos de apara) vêm do mesmo seed, pelo mesmo motivo.
        const seedCat = gerarDemoSeed(tipoBase(catalogoDe(e.id))).catalogos;
        const prodDemo = soEtiqRef.current ? PRODUTOS_DEMO_ETIQUETAS : seedCat.produtos;
        const cCat = chaveModulo(catalogoDe(e.id), 'produtos');
        if (!docsDemo[cCat]) docsDemo[cCat] = cacheGet(rid, cCat, prodDemo);
        const cCatg = chaveModulo(catalogoDe(e.id), 'categorias');
        if (!docsDemo[cCatg]) docsDemo[cCatg] = cacheGet(rid, cCatg, soEtiqRef.current ? [...CATEGORIAS_BIBLIOTECA] : seedCat.categorias);
        const catE = gerarDemoSeed(tipoBase(e.id)).catalogos;
        const LOCE = locaisPadrao(catE.locais, estoquesRef.current, e.id, []);
        docsDemo[chaveModulo(e.id, 'locais')] = mesclarFixos(cacheGet(rid, chaveModulo(e.id, 'locais'), LOCE), LOCE);
        docsDemo[chaveModulo(e.id, 'destinos')] = cacheGet(rid, chaveModulo(e.id, 'destinos'), catE.destinos);
        const cMetas = chaveModulo(e.id, 'metas');
        docsDemo[cMetas] = cacheGet(rid, cMetas, {});
      });
      setBrutos({ registros: regsDemo, docs: docsDemo });
      return;
    }
    let ativo = true;

    // Os documentos que esta tela mostra. `semente`: se a conta ainda não tem,
    // nasce com o padrão (os outros, ausentes, são "ninguém configurou").
    const P = catalogosPadrao(tipoBase(moduloEfetivo), soEtiqRef.current);
    // Os destinos FIXOS vêm do registro de estoques, não do CAT: uma
    // finalização criada hoje precisa virar destino também nas contas que já
    // têm o documento `locais` gravado — é o que `reparar` faz.
    const LOC = locaisPadrao(P.locais, estoquesRef.current, moduloEfetivo, unidadesRef.current);
    const nasceCom = {
      produtos: P.produtos, metas: {}, categorias: P.categorias, pessoas: P.pessoas, destinos: P.destinos, fichas: P.fichas,
      producoes: P.producoes, locais: LOC, listaManual: P.listaManual, etiquetasAvulsas: P.etiquetasAvulsas,
    };
    const docsDaTela = Object.fromEntries(Object.entries(SET_DOC).map(([nome, setRaw]) => [chaveDoDoc(nome), {
      setRaw, padrao: nasceCom[nome] ?? {}, semente: nome in nasceCom,
      reparar: nome === 'locais' ? (d) => mesclarFixos(d, LOC) : null,
    }]));
    docsDaTelaRef.current = docsDaTela;

    // 1) cache instantâneo (funciona offline) — tudo pela chave da cozinha aberta
    if (!soReler) {
      // ⚠️ COM O QUE ESTÁ NA FILA POR CIMA (repetir não muda nada): com a memória
      // cheia o cache não gravou o item novo, e a fila sim — ele sumia da tela
      // até a internet voltar.
      const fila = outboxGet(rid);
      for (const [chave, { setRaw, padrao, reparar }] of Object.entries(docsDaTela)) {
        const doc = comMudancas(cacheGet(rid, chave, padrao), itensDoDoc(fila, chave));
        setRaw(reparar ? reparar(doc) : doc);
      }
      // prefs = restaurante (nuvem) + aparelho (local), mescladas. NÃO é por
      // cozinha: etiqueta, estabelecimento e responsável valem para a conta toda.
      setPrefsRaw({ ...cacheGet(rid, 'prefs', P.prefs), ...cacheGet(rid, '_prefs_device', {}) });
      Object.entries(SET_LISTA).forEach(([key, setRaw]) => setRaw(cacheGet(rid, k(key), [])));
      setRecebimentosRaw(cacheGet(rid, k('recebimentos'), []));
      setAuditoriaRaw(cacheGet(rid, 'auditoria', [])); // auditoria é do restaurante
    }

    // 2) rede (fonte da verdade). ⚠️ Se a leitura FALHAR (rede/RLS), não mexe
    // na tela nem no cache — senão um erro passageiro jogaria os produtos e as
    // fichas do cliente de volta aos valores padrão (e ainda os semearia no
    // banco). Cada leitura devolve se deu certo.
    const lerDocs = async () => {
      const comecou = Date.now();
      // sem a lista antiga de impressas (até 1,5 MB por cozinha): vem à parte
      const { data, error } = await supabase.from('documentos').select('chave, dados, versao')
        .eq('restaurante_id', rid).not('chave', 'like', '%etiquetasImpressas');
      if (!ativo) return false;
      if (error) {
        console.warn('[hidratação] falha ao buscar catálogos — mantendo o cache local (não sobrescreve com padrões):', error.message);
        return false;
      }
      const docs = docsDoServidor(rid);
      // ⚠️ o que mudou DURANTE a leitura (chegou pelo tempo real, este aparelho
      // gravou) é mais novo que ela: só sai o que já se sabia antes
      for (const chave of Object.keys(docs)) if (docs[chave].em < comecou) delete docs[chave];
      for (const d of data || []) receberDoc(rid, d.chave, d.dados, d.versao || 0);
      const daTela = [...Object.keys(docsDaTela), 'prefs'];
      for (const chave of daTela) {
        if (docs[chave]) continue;
        if (chave !== 'precos') { receberDoc(rid, chave, null, 0); continue; } // a conta ainda não tem
        // ⚠️ `precos` PODE SIMPLESMENTE NÃO VIR: a policy da migração 20 não o
        // entrega a quem não vê custos (e, desde a M62, com a Administração
        // fechada). E sai do cache: manter o custo antigo no aparelho seria
        // contornar a trava.
        setPrecosRaw(prev => (Object.keys(prev || {}).length ? {} : prev)); cacheSet(rid, 'precos', {});
      }
      // Compatibilidade: contas antigas têm a matriz dentro de prefs. Lê de lá
      // enquanto a chave nova não existir — sem exigir migração de dados.
      docsDaTela.permissoes.padrao = docs.prefs.dados?.permissoes || {};
      const fila = outboxGet(rid);
      setBrutos(b => ({ ...b, docs: vistasDosDocs(docs, fila) }));
      daTela.forEach(chave => mostrarDoc(rid, chave));
      setPrefsConhecidas(true);

      // O que a conta ainda não tem nasce com o padrão, e o destino fixo que
      // falta num documento antigo é posto lá (senão valeria só neste aparelho).
      // O suporte não escreve na conta do cliente por conta própria.
      if (soLeituraRef.current || emSuporteRef.current) return true;
      const gravar = (chave, dados, versao) => gravarSemFila(rid, chave, dados, versao).catch(() => {});
      for (const [chave, { padrao, semente, reparar }] of Object.entries(docsDaTela)) {
        if (!semente || itensDoDoc(fila, chave, docs[chave].versao).length) continue; // com mudança na fila, ela o cria
        // ⚠️ O CADASTRO SÓ DE QUEM PODE GRAVÁ-LO (M56): para os outros o banco
        // recusa. Fica o padrão na tela; a primeira mudança cria o documento.
        if (/(^|::)(produtos|categorias|fichas)$/.test(chave) && !podeCatalogoRef.current) continue;
        const { dados, versao } = docs[chave];
        if (dados === null) gravar(chave, padrao, 0);
        else if (reparar && reparar(dados) !== dados) gravar(chave, reparar(dados), versao);
      }
      if (docs.prefs.dados === null && !itensDePrefs(fila, docs.prefs.versao).length) gravar('prefs', soRestaurante(CAT.prefs), 0);
      return true;
    };

    // ── ETIQUETAS IMPRESSAS, EM LINHAS (M49) ─────────────────────────
    // Só as desta cozinha e só o recorte que a tela usa (janelaDaLista).
    const lerEtiquetas = async () => {
      const comecou = Date.now();
      const hojeISO = hoje();
      const { impressasDesde, vencidasDesde } = janelaDaLista(hojeISO);
      // ⚠️ SÓ O QUE MUDOU (M57, 28/09/2026) — o desenho da M53. Baixar a
      // janela inteira (120 dias) a cada abertura custava ~0,5 GB por mês
      // por cliente. O aparelho guarda a lista desta cozinha e pede só as
      // linhas mudadas (apagadas inclusive); a conferência pelo NÚMERO de
      // linhas da janela garante que nada ficou para trás. Falhou: baixa tudo.
      const COLS_ETQ = 'id, restaurante_id, status, baixadas, dados, apagada_em, impresso_em, validade, atualizado_em';
      const naJanela = (l) => !l.apagada_em
        && ((l.impresso_em || '') >= impressasDesde || (l.validade || '') >= vencidasDesde);
      const daJanela = (q) => q.eq('restaurante_id', rid).eq('cozinha', moduloEfetivo).is('apagada_em', null)
        .or(`impresso_em.gte.${impressasDesde},validade.gte.${vencidasDesde}`);
      const chaveEtq = `etq:${rid}:${moduloEfetivo}`;
      let linhas = null;
      const guardadas = guardaLocalRef.current ? await lerRegistrosLocais(chaveEtq) : null;
      if (!ativo) return false;
      const desde = pedirDesde(guardadas?.ate);
      if (guardadas && desde) {
        const { data: mudaram, error } = await buscarTodas(() => supabase.from('etiquetas').select(COLS_ETQ)
          .eq('restaurante_id', rid).eq('cozinha', moduloEfetivo).gte('atualizado_em', desde)
          .order('atualizado_em').order('id'));
        if (!ativo) return false;
        if (!error) {
          const juntas = juntarDelta(guardadas.linhas,
            (mudaram || []).map(l => ({ ...l, deleted: !!l.apagada_em })), rid).filter(naJanela);
          const { count, error: eCount } = await daJanela(supabase.from('etiquetas')
            .select('id', { count: 'exact', head: true }));
          if (!ativo) return false;
          if (!eCount && count === juntas.length) {
            linhas = juntas;
            if (mudaram?.length || juntas.length !== guardadas.linhas.length) {
              gravarRegistrosLocais(chaveEtq, juntas, horaMaisNova(mudaram, guardadas.ate));
            }
          }
        }
      }
      if (!linhas) {
        const { data: todas, error } = await buscarTodasPorId(() => daJanela(supabase.from('etiquetas').select(COLS_ETQ)));
        if (!ativo || error) return false;
        linhas = todas || [];
        const ate = horaMaisNova(linhas);
        if (guardaLocalRef.current && ate) gravarRegistrosLocais(chaveEtq, linhas, ate);
      }
      const daNuvem = linhas.map(linhaParaEtiqueta);

      // ⚠️ O DOCUMENTO ANTIGO (antes da M49) só é lido para absorver o que um
      // aparelho com a versão velha do app tenha gravado nele, e só quando
      // mudou desde a última vez que este aparelho o leu.
      const chaveLegado = k('etiquetasImpressas');
      let legado = null;
      let antigas = [];
      const doLegado = (colunas) => supabase.from('documentos').select(colunas)
        .eq('restaurante_id', rid).eq('chave', chaveLegado).maybeSingle();
      const { data: marca } = await doLegado('updated_at');
      if (marca && marca.updated_at !== cacheGet(rid, `_legado::${chaveLegado}`, null)) {
        ({ data: legado } = await doLegado('dados, updated_at'));
        antigas = etiquetasDoDocumentoAntigo(legado?.dados, new Set(daNuvem.map(e => e.id)), hojeISO);
        // ⚠️ SÓ É NOVA A QUE O BANCO NÃO TEM DE JEITO NENHUM. A busca acima
        // traz só as não apagadas da janela: a etiqueta que a conta dona
        // APAGOU continuava no documento antigo, passava por nova e voltava
        // para a lista (e apagar de novo descontava o relatório outra vez).
        const jaNoBanco = new Set();
        for (const lote of emLotes(antigas, 100)) {
          const { data, error } = await supabase.from('etiquetas').select('id')
            .eq('restaurante_id', rid).in('id', lote.map(e => e.id));
          if (error) { legado = null; break; } // confere de novo na próxima abertura
          (data || []).forEach(l => jaNoBanco.add(l.id));
        }
        antigas = legado ? antigas.filter(e => !jaNoBanco.has(e.id)) : [];
      }
      if (!ativo) return false;
      // o documento antigo foi conferido: só volta a ser lido se mudar
      if (legado) cacheSet(rid, `_legado::${chaveLegado}`, legado.updated_at);
      if (antigas.length && !soLeituraRef.current && !emSuporteRef.current) {
        outboxAddVarios(rid, emLotes(antigas.map(e => ({ ...e, cozinha: moduloEfetivo })))
          .map(itens => ({ kind: 'etiquetas', op: 'rpc', payload: { itens } })));
      }
      const fila = outboxGet(rid);
      setEtiquetasImpressasRaw(prev => {
        const lista = juntarEtiquetas({
          daNuvem, antigas, fila, cozinha: moduloEfetivo, naTela: prev, recentes: recentesRef.current, desde: comecou, hojeISO,
        });
        cacheSet(rid, chaveLegado, lista);
        return igual(prev, lista) ? prev : lista;
      });
      return true;
    };

    // ⚠️ EM PÁGINAS DE 1.000 (23/09/2026). O Supabase entrega no MÁXIMO
    // 1.000 linhas por consulta (max_rows do projeto) e esta busca era uma
    // só: uma conta do Pro com mais de 1.000 lançamentos recebia um pedaço
    // qualquer deles — saldo, validades e relatórios calculados com dados
    // faltando, sem erro nenhum na tela. Ordena pelo id para as páginas não
    // se sobreporem. Falhou no meio: vale como falha (o cache fica).
    //
    // ⚠️ SÓ O QUE MUDOU (M53, 28/09/2026). Baixar TUDO a cada abertura e a
    // cada troca de cozinha não escala (um ano de uso = dezenas de páginas,
    // em cada aparelho). O aparelho guarda os lançamentos (IndexedDB) e pede
    // só as linhas mudadas desde a última vez, com folga — apagadas
    // inclusive, para saírem daqui também. As contas de saldo não mudam:
    // continuam vendo TODOS os lançamentos, só que sem baixá-los de novo.
    // Qualquer falha nesse caminho → baixa tudo, como antes.
    const lerRegistros = async () => {
      const comecou = Date.now();
      let regs = null;
      const guardadas = guardaLocalRef.current ? await lerRegistrosLocais(rid) : null;
      if (!ativo) return false;
      const desde = pedirDesde(guardadas?.ate);
      if (guardadas && desde) {
        const { data: mudaram, error } = await buscarTodas(() => supabase.from('registros').select('*')
          .eq('restaurante_id', rid).gte('atualizado_em', desde)
          .order('atualizado_em').order('id'));
        if (!ativo) return false;
        if (!error) {
          const juntas = juntarDelta(guardadas.linhas, mudaram, rid);
          // ⚠️ CONFERÊNCIA BARATA: o banco diz quantos lançamentos vivos a
          // conta tem (só o número). Não bateu com o que o aparelho montou —
          // linha perdida numa leitura antiga, cópia corrompida — baixa tudo.
          const { count, error: eCount } = await supabase.from('registros')
            .select('id', { count: 'exact', head: true }).eq('restaurante_id', rid).eq('deleted', false);
          if (!ativo) return false;
          if (!eCount && count === juntas.length) {
            regs = juntas;
            const ate = horaMaisNova(mudaram, guardadas.ate);
            if (mudaram?.length) gravarRegistrosLocais(rid, regs, ate);
          }
        }
      }
      if (!regs) {
        const { data: todas, error } = await buscarTodasPorId(() => supabase.from('registros').select('*')
          .eq('restaurante_id', rid).eq('deleted', false));
        if (!ativo) return false;
        if (error) {
          // ⚠️ SEM INTERNET, OS RELATÓRIOS TAMBÉM ABREM: com o que o aparelho
          // guardou da última vez, mais a fila. As listas da tela ficam as do cache.
          if (guardadas) {
            const daqui = juntarRegistros({ doServidor: guardadas.linhas, fila: outboxGet(rid), recentes: recentesRef.current, desde: -Infinity, rid });
            setBrutos(b => (b.registros.length ? b : { ...b, registros: daqui }));
          }
          return false;
        }
        regs = todas || [];
        // banco sem a M53 (sem `atualizado_em`): não guarda — pediria tudo de novo de qualquer jeito
        const ate = horaMaisNova(regs);
        if (guardaLocalRef.current && ate) gravarRegistrosLocais(rid, regs, ate);
      }
      // ⚠️ VALE O QUE O BANCO DIZ, mais o que este aparelho ainda não mandou
      // (22/12/2026). Antes o que só existia na tela ficava: a saída apagada em
      // outro aparelho enquanto este dormia continuava no saldo para sempre.
      const fila = outboxGet(rid);
      const vivos = juntarRegistros({ doServidor: regs, fila, recentes: recentesRef.current, desde: comecou, rid });
      // Guarda o BRUTO: a Administração precisa mostrar o relatório de outro
      // estoque sem trocar o que está aberto, e o balanço consolidado precisa de
      // todos. O cliente já baixou tudo — antes isto era descartado.
      setBrutos(b => ({ ...b, registros: vivos }));
      // Agrupa por tipo JÁ separando o módulo: 'seco:entrada' só alimenta o
      // estoque seco. Registro antigo (sem prefixo) cai na produção, que é o
      // comportamento correto para quem já usava o app.
      const porTipo = {};
      vivos.forEach(r => {
        const { modulo: mod, tipo } = lerTipo(r.tipo);
        // PONTE PRODUÇÃO → FINALIZAÇÃO, com N finalizações: a saída da
        // produção com destino "Cozinha de Finalização" é lida aqui como
        // RECEBIMENTO, sem gravar um segundo registro. Fonte única: se a
        // produção corrigir ou apagar a saída, o recebimento acompanha sozinho.
        // A comparação é contra a INSTÂNCIA ABERTA, não contra a constante:
        // se fosse contra 'finalizacao', TODA finalização veria a entrega
        // destinada às outras — a cozinha do Restaurante Y contaria como sua
        // a comida enviada para o X.
        if (tipoBase(moduloEfetivo) === 'finalizacao' && tipoBase(mod) === MODULO_PADRAO && tipo === 'saida') {
          const reg = linhaParaRegistro(r);
          if (reg.destino === moduloEfetivo) (porTipo.recebimento = porTipo.recebimento || []).push(reg);
          return;
        }
        if (!ehTipoGlobal(tipo) && mod !== moduloEfetivo) return; // outro estoque
        (porTipo[tipo] = porTipo[tipo] || []).push(linhaParaRegistro(r));
      });
      const porHora = (a, b) => (a.ts || 0) - (b.ts || 0);
      const aplicaReg = (tipo, setRaw, chave, somarDaqui = (doBanco) => doBanco) => setRaw(prev => {
        const lista = somarDaqui((porTipo[tipo] || []).sort(porHora), prev || []);
        cacheSet(rid, chave, lista);
        return igual(prev, lista) ? prev : lista;
      });
      Object.entries(LISTA_DO_TIPO).forEach(([tipo, key]) => aplicaReg(tipo, SET_LISTA[key], k(key)));
      aplicaReg('recebimento', setRecebimentosRaw, k('recebimentos'));
      // ⚠️ AUDITORIA é o único tipo cujo id DEFINITIVO nasce no banco (a RPC da
      // migração 18 gera o dela), então a linha otimista deste aparelho não
      // casa por id. Dela só fica a que ainda está na fila (ou acabou de
      // subir) e o banco não mostrou — ver utils/auditoria.js.
      const naFila = new Set(fila.filter(i => i.kind === 'auditoria').map(i => i.payload?.local));
      aplicaReg('auditoria', setAuditoriaRaw, 'auditoria', (doBanco, prev) => {
        const ids = new Set(doBanco.map(x => x.id));
        const daqui = prev.filter(x => !ids.has(x.id) && (naFila.has(x.id) || (x.ts || 0) >= comecou - 120_000));
        return [...doBanco, ...conciliarAuditoria(doBanco, daqui)].sort(porHora);
      });
      return true;
    };

    (async () => {
      // ⚠️ o que a versão anterior deixou "parado" por falta de internet (ela
      // contava como recusa) volta para a fila sozinho
      outboxMudar(rid, fila => (fila.some(morreuPorFaltaDeRede) ? fila.map(i => (morreuPorFaltaDeRede(i) ? ressuscitar(i) : i)) : fila));
      // ⚠️ PRIMEIRO SOBE, DEPOIS LÊ: assim a leitura já traz o que este
      // aparelho fez. Fila grande ou servidor lento: não espera muito, porque
      // o que ainda está na fila entra por cima do que for lido.
      await comPrazo(subidaRef.current.pedir({ completa: true }), 10_000);
      if (!ativo) return;
      const inicio = Date.now();
      // as três são independentes: juntas, a tela abre mais rápido
      const leu = await Promise.all([lerDocs, lerEtiquetas, lerRegistros].map(ler => ler().catch(e => {
        relatarErro({ tipo: 'promessa', mensagem: e?.message || 'erro na leitura', onde: e?.stack });
        return false;
      })));
      if (!ativo) return;
      const deuCerto = leu.every(Boolean);
      if (deuCerto) recentesRef.current.esquecer(inicio);
      setNuvemCarregada(true);
      subidaRef.current.leitura(deuCerto);
    })();

    // 3) tempo real (sincroniza entre aparelhos)
    // ⚠️ ETIQUETAS EM LINHAS (M49): chega SÓ a linha nova ou alterada — antes
    // era a lista inteira (até 1,5 MB) a cada etiqueta de outro aparelho.
    // Apagar pela conta dona chega como alteração (apagada_em), porque o aviso
    // de linha apagada do Supabase não respeita a policy de leitura.
    const aplicaEtiquetaRT = (linha) => {
      if (!linha || linha.cozinha !== moduloEfetivo) return;
      recentesRef.current.etiqueta(linha.id);
      setEtiquetasImpressasRaw(prev => {
        const lista = aplicarLinhaNaLista(prev, linha);
        if (lista !== prev) cacheSet(rid, k('etiquetasImpressas'), lista);
        return lista;
      });
    };
    const aplicaRegistroRT = (row) => {
      if (!row) return;
      // (linha apagada de verdade chega só com o id: não diz de quem era)
      if (row.restaurante_id === rid && row.tipo) recentesRef.current.registro(row);
      acompanharBrutos(row); // os relatórios veem o que outro aparelho lançou
      // outro aparelho gravou: só entra se for do MÓDULO que está aberto aqui
      const { modulo: mod, tipo } = lerTipo(row.tipo);

      // PONTE PRODUÇÃO → FINALIZAÇÃO. A saída da produção com destino "Cozinha
      // de Finalização" É o recebimento do outro lado — é dado de OUTRO módulo
      // que precisa entrar aqui. A hidratação já tratava isso; o tempo real
      // não, e caía no filtro de módulo logo abaixo. Resultado: o tablet da
      // finalização só via o que tinha chegado depois de recarregar o app, no
      // meio do serviço, que é exatamente quando ninguém recarrega nada.
      if (tipoBase(moduloEfetivo) === 'finalizacao' && tipoBase(mod) === MODULO_PADRAO && tipo === 'saida') {
        const reg = linhaParaRegistro(row);
        const chaveReceb = k('recebimentos');
        setRecebimentosRaw(prev => {
          const sem = prev.filter(x => x.id !== row.id);
          // Some da lista se foi apagado, se o destino foi corrigido para outro
          // lugar, OU se foi redirecionado para OUTRA finalização — senão esta
          // cozinha contaria uma entrega que é de outra casa.
          const sai = row.deleted || reg.destino !== moduloEfetivo;
          const next = sai ? sem : [...sem, reg].sort((a, b) => (a.ts || 0) - (b.ts || 0));
          cacheSet(rid, chaveReceb, next);
          return next;
        });
        return;
      }

      if (!ehTipoGlobal(tipo) && mod !== moduloEfetivo) return;
      const lista = LISTA_DO_TIPO[tipo];
      if (!lista && tipo !== 'auditoria') return;
      const setRaw = lista ? SET_LISTA[lista] : setAuditoriaRaw;
      const key = lista ? k(lista) : 'auditoria';
      const linha = linhaParaRegistro(row);
      setRaw(prev => {
        let sem = prev.filter(x => x.id !== row.id);
        // mesma armadilha da hidratação: a linha definitiva da auditoria chega
        // com o id do banco e não anula a otimista que este aparelho criou.
        if (tipo === 'auditoria') sem = conciliarAuditoria([linha], sem);
        if (row.deleted) { cacheSet(rid, key, sem); return sem; }
        const next = [...sem, linha].sort((a, b) => (a.ts || 0) - (b.ts || 0));
        cacheSet(rid, key, next);
        return next;
      });
    };
    const aplicaDocRT = (row) => {
      if (!row?.chave || ehChaveImpressas(row.chave)) return;
      // documento grande demais para o tempo real vem sem o conteúdo: relê
      if (row.dados === undefined) { setRodadaSync(n => n + 1); return; }
      // o que este aparelho ainda não subiu continua por cima (mostrarDoc)
      receberDoc(rid, row.chave, row.dados, row.versao || 0);
      mostrarDoc(rid, row.chave);
    };
    let jaEntrou = false;
    const canal = supabase.channel(`rt-${rid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'registros', filter: `restaurante_id=eq.${rid}` },
        p => aplicaRegistroRT(p.new && Object.keys(p.new).length ? p.new : p.old))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'documentos', filter: `restaurante_id=eq.${rid}` },
        p => aplicaDocRT(p.new))
      // só INSERT e UPDATE: DELETE do tempo real não passa pela policy (ver acima)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'etiquetas', filter: `restaurante_id=eq.${rid}` },
        p => aplicaEtiquetaRT(p.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'etiquetas', filter: `restaurante_id=eq.${rid}` },
        p => aplicaEtiquetaRT(p.new))
      // ⚠️ CAIU E VOLTOU SOZINHO (o Wi-Fi piscou, o servidor reiniciou): o tempo
      // real não repõe o que passou nesse meio tempo, e o navegador nem avisa
      // que a internet saiu. Relê (só o que mudou).
      .subscribe((situacao) => {
        if (!ativo || situacao !== 'SUBSCRIBED') return;
        if (jaEntrou) setRodadaSync(n => n + 1);
        jaEntrou = true;
      });

    return () => {
      ativo = false;
      supabase.removeChannel(canal);
    };
    // `moduloEfetivo` nas deps: trocar de estoque re-hidrata tudo daquele
    // estoque. É o EFETIVO, não o do localStorage: um id arquivado precisa
    // hidratar a raiz, não continuar carregando o estoque escondido.
  }, [rid, moduloEfetivo, chaveDestinos, k, kc, baseCatalogo, rodadaSync, releituraDaAdm, acompanharBrutos,
      SET_DOC, SET_LISTA, chaveDoDoc, docsDoServidor, receberDoc, mostrarDoc, gravarSemFila]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // ── Administração de dados ─────────────────────────────────
  // O lançamento que nem subiu (ou que o banco recusou) e vai ser apagado ou
  // trocado de qualquer jeito: sai da fila, para não voltar depois.
  // `trocou`: a cópia restaurada já é o que está no banco, e nada do que esperava
  // na fila sobre estes lançamentos vale mais (nem um "apagar" que falhou).
  const esquecerLancamentosDaFila = useCallback((r, tipos, { trocou = false } = {}) => {
    const sai = (i) => {
      if (subidaRef.current?.noCaminho(i._uid)) return false;
      if (i.kind === 'registro' && i.op === 'insert') return tipos.includes(i.payload?.tipo) && (trocou || !i._semResposta);
      return trocou && ((i.kind === 'registro' && i.op === 'delete')
        || (i.kind === 'clearAll' && (i.payload?.tipos || []).every(t => tipos.includes(t))));
    };
    outboxMudar(r, fila => (fila.some(sai) ? fila.filter(i => !sai(i)) : fila));
  }, []);
  const limparTudo = useCallback(() => {
    if (soLeituraRef.current) { avisaBloqueioLeitura(); return; } // modo suporte = só leitura
    const r = ridRef.current;
    const tipos = tiposDoModulo();
    Object.values(LISTA_DO_TIPO).forEach(key => mudarLista(r, moduloRef.current, key, () => []));
    setBrutos(b => ({ ...b, registros: b.registros.filter(l => !tipos.includes(l.tipo)) }));
    if (nuvemDe(r)) {
      esquecerLancamentosDaFila(r, tipos);
      outboxAdd(r, { kind: 'clearAll', op: 'clearAll', payload: { tipos, ate: Date.now() } });
    }
    logAudit('apagou todos os registros', 'compras, entradas, saídas, aparas, perdas e contagens');
  }, [logAudit, mudarLista, tiposDoModulo, esquecerLancamentosDaFila]);

  // ⚠️ "Restaurar produtos padrão" SAIU (auditoria de 14/10/2026): trocava o
  // catálogo inteiro do cliente pelos exemplos de fábrica, com um toque na
  // Zona de perigo. Não existe situação em que isso ajude quem já cadastrou.
  /**
   * Visão de QUALQUER estoque, sem mexer no que está aberto.
   *
   * É o que permite a Administração ser uma área de verdade: ver o relatório do
   * Estoque Seco enquanto a cozinha continua com a Produção aberta no mesmo
   * aparelho. Antes o cartão chamava setModulo e a área operacional trocava
   * embaixo do usuário — clicar num relatório mudava onde a equipe ia lançar.
   *
   */
  const visoesPorEstoque = useMemo(() => {
    const ids = estoques.map(e => e.id);
    const fatiado = fatiarPorEstoque(brutos.registros, ids, linhaParaRegistro);
    const saida = {};
    ids.forEach(id => {
      saida[id] = visaoDoEstoque({
        id,
        docs: brutos.docs,
        registrosFatiados: fatiado,
        padroes: catalogosPadrao(tipoBase(id), soEtiq),
        // a lista de itens de CADA cozinha (a da unidade, se tiver própria)
        baseCatalogo: baseDoCatalogo(estoques, unidades, id),
        aplicarMetas: comMetas,
      });
    });
    return saida;
    // soEtiq entra nas deps de verdade (nao via ref): isto e derivacao pura de
    // render, e ler ref durante o render devolveria valor defasado.
  }, [estoques, brutos, soEtiq, unidades]);

  // Baixa o arquivo e devolve { faltou }: o que o banco não deixou ler agora.
  const exportarBackup = useCallback(async () => {
    const d = dadosRef.current;
    const { faltou, ...doBanco } = await lerParaACopia({
      rid: ridRef.current, demo: !nuvemDe(ridRef.current), emSuporte: !!emSuporteRef.current, impressasAqui: etiquetasImpressas,
    });
    const dados = {
      versao: 3, exportadoEm: new Date().toISOString(),
      // de que conta é: o endereço só volta na mesma (utils/copiaDeSeguranca.js)
      conta: { id: ridRef.current, nome: sessaoRef.current?.restauranteNome || '' },
      estoque: moduloRef.current, // e de que estoque: a cópia volta nele
      produtos: d.produtos, compras: d.compras, entradas: d.entradas, saidas: d.saidas,
      aparas: d.aparas, desperdicio: d.desperdicio, ajustes: d.ajustes, pessoas: d.pessoas,
      fichas: d.fichas, producoes: d.producoes, locais: d.locais, listaManual: d.listaManual, etiquetasAvulsas: d.etiquetasAvulsas, destinos: d.destinos, categorias: d.categorias, auditoria: d.auditoria, prefs: d.prefs,
      // os custos: só no aparelho de quem pode vê-los
      ...(Object.keys(d.precos || {}).length ? { precos: d.precos } : {}),
      // ⚠️ SÓ PARA LEITURA: as unidades extras (M46) entram na cópia porque os
      // Termos prometem a íntegra dos dados, mas a importação NÃO as recria —
      // unidade e CNPJ passam pela Aurum.
      unidades: d.unidades,
      // idem: "Restaurar" não usa nada daqui (ver lib/copiaCompleta.js)
      soParaLeitura: { ...doBanco, outrasCozinhas: outrasCozinhas(estoques, visoesPorEstoque, moduloRef.current), faltou },
      // ⚠️ AS SENHAS DA EQUIPE NÃO ENTRAM. A cópia sai do aparelho num arquivo
      // que circula (WhatsApp, e-mail); mesmo codificadas, 4 números se
      // descobrem fora do app. Importar a cópia não as traz de volta: o dono
      // cria de novo em Administração.
    };
    const blob = new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    // o dia de cá: depois das 21h o UTC já é amanhã
    a.download = `aurum-backup-${hoje()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    return { faltou };
  }, [estoques, visoesPorEstoque, etiquetasImpressas]);

  // ⚠️ NA NUVEM, PRIMEIRO O BANCO, DEPOIS A TELA (22/12/2026, ver
  // lib/restaurarCopia.js): falhou no meio, vira exceção com a frase para a
  // pessoa, e nada daqui mudou.
  const importarBackup = useCallback(async (dados) => {
    if (soLeituraRef.current) throw new Error('Modo suporte é somente leitura — não é possível importar dados.');
    if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
      throw new Error('Arquivo inválido: não é um backup do Aurum Cozinha.');
    }
    // 1) Valida TODAS as chaves ANTES de aplicar qualquer coisa (evita restauração pela metade).
    const listas = ['produtos', 'categorias', 'pessoas', 'destinos', 'fichas', 'producoes', 'locais', 'listaManual', 'etiquetasAvulsas',
                    'compras', 'entradas', 'saidas', 'aparas', 'desperdicio', 'ajustes', 'auditoria'];
    for (const k of listas) {
      if (dados[k] != null && !Array.isArray(dados[k])) {
        throw new Error('Este arquivo não é uma cópia de segurança válida. Use um arquivo exportado pelo próprio app.');
      }
    }
    if (['prefs', 'precos'].some(k => dados[k] != null && (typeof dados[k] !== 'object' || Array.isArray(dados[k])))) {
      throw new Error('Este arquivo não é uma cópia de segurança válida. Use um arquivo exportado pelo próprio app.');
    }
    // Exige pelo menos uma chave reconhecível para não aceitar um JSON qualquer.
    if (![...listas, 'prefs'].some(k => dados[k] != null)) {
      throw new Error('Arquivo inválido: nenhum dado reconhecido neste backup.');
    }

    // 2) Os lançamentos, no estoque aberto. ⚠️ A CÓPIA SUBSTITUI o que existe:
    // sem apagar o resto, um lançamento que não está nela voltaria "zumbi" na
    // próxima abertura. Cópia sem lista nenhuma de lançamentos não apaga nada.
    // A trilha de auditoria não entra: é imutável no banco e já registra a
    // própria restauração.
    const r = ridRef.current;
    const cozinha = moduloRef.current;
    const tipos = tiposDoModulo();
    const nuvem = nuvemDe(r);
    const daCopia = (key) => (dados[key] || []).filter(x => x && x.id);
    // ⚠️ NO ESTOQUE DE ONDE ELA SAIU (23/12/2026, auditoria). O lançamento tem um
    // código só na conta: a cópia da Produção importada com o Seco aberto
    // MUDAVA os lançamentos de estoque, e a Produção amanhecia sem eles.
    const idsDaCopia = new Set(Object.values(LISTA_DO_TIPO).flatMap(key => daCopia(key).map(x => x.id)));
    const deOutro = dadosRef.current.brutos.registros.find(l => idsDaCopia.has(l.id) && !tipos.includes(l.tipo));
    const estoqueDela = deOutro ? lerTipo(deOutro.tipo).modulo
      : dados.conta?.id === r && typeof dados.estoque === 'string' && dados.estoque !== cozinha ? dados.estoque : null;
    if (estoqueDela) {
      const nome = estoquesRef.current.find(e => e.id === estoqueDela)?.nome;
      throw new Error(`Esta cópia é ${nome ? `do estoque ${nome}` : 'de outro estoque'}. Abra esse estoque e importe a cópia nele. Nada foi mudado.`);
    }
    if (Object.values(LISTA_DO_TIPO).some(key => dados[key] != null)) {
      // ⚠️ tipo com a cozinha embutida: sem isso, a cópia restaurada no Seco
      // virava lançamento da Produção
      const linhas = Object.entries(LISTA_DO_TIPO).flatMap(([tipo, key]) => daCopia(key).map(x => linhaDoRegistro(r, cozinha, tipo, x)));
      if (nuvem) {
        // o que este aparelho ainda não mandou vai antes, senão subiria por cima da cópia
        const fila = await subidaRef.current.pedir({ completa: true });
        if (fila === 'naoChegou') throw new Error(COPIA_SEM_INTERNET);
        if (fila === 'tropecou') throw new Error('O servidor está demorando a responder. Nada foi mudado: tente de novo em alguns minutos.');
        await trocarRegistros({ supabase, rid: r, tipos, linhas });
        esquecerLancamentosDaFila(r, tipos, { trocou: true });
        if (ridRef.current !== r || moduloRef.current !== cozinha) {
          throw new Error('O estoque aberto mudou no meio da restauração. Os lançamentos já voltaram; importe a cópia de novo no estoque certo para trazer os itens.');
        }
      }
      Object.values(LISTA_DO_TIPO).forEach(key => mudarLista(r, cozinha, key, () => daCopia(key)));
      setBrutos(b => ({ ...b, registros: [...b.registros.filter(l => !tipos.includes(l.tipo)), ...linhas] }));
    }
    if (!nuvem && dados.auditoria) { setAuditoriaRaw(dados.auditoria); cacheSet(r, 'auditoria', dados.auditoria); }

    // 3) Os cadastros. ⚠️ `setProdutos`, e não o documento direto: o mínimo e o
    // máximo são DESTE estoque, e iam parar na lista compartilhada com os outros.
    if (dados.produtos) setProdutos(dados.produtos);
    const cat = (nome) => { if (dados[nome]) persistCatalogo(nome, SET_DOC[nome], dados[nome]); };
    ['categorias', 'pessoas', 'destinos', 'fichas', 'producoes', 'locais', 'listaManual', 'etiquetasAvulsas', 'precos'].forEach(cat);
    // quem saiu da equipe com a cópia importada perde a senha junto
    if (dados.pessoas) {
      const podadas = semOrfas(dadosRef.current.senhasEquipe, dados.pessoas);
      if (podadas !== dadosRef.current.senhasEquipe) persistCatalogo('senhasEquipe', setSenhasEquipeRaw, podadas);
      salvarMesclando('usoEquipe', setUsoEquipeRaw, (doc) => podarUso(doc, dados.pessoas)).catch(() => {});
    }
    // ⚠️ prefs entra por LISTA BRANCA, nunca inteiro. Um arquivo de backup
    // é conteúdo que o usuário traz de fora e pode ter sido editado à mão:
    // aplicar o objeto cru deixaria o arquivo escolher qualquer chave que o app
    // venha a guardar em prefs — e prefs é da CONTA INTEIRA, não de um estoque.
    // Só as chaves que o app de fato reconhece passam (utils/copiaDeSeguranca.js).
    // ⚠️ MESCLA, nunca substitui (01/10/2026). Passava pelo persistCatalogo,
    // que TROCA o documento inteiro: um backup com `guia` apagava todas as
    // preferências da conta (etiqueta, QR, mín/máx automático…) e, fora da
    // Produção, ainda gravava numa chave com o nome da cozinha.
    const { patch, enderecoFicou } = prefsDaCopia(dados, r);
    if (Object.keys(patch).length) setPrefs(patch);
    logAudit('restaurou backup', `${(dados.entradas || []).length + (dados.saidas || []).length + (dados.compras || []).length} registros`);
    if (nuvem) setRodadaSync(n => n + 1); // confere com o banco
    return { enderecoFicou };
  }, [persistCatalogo, salvarMesclando, logAudit, setPrefs, setProdutos, tiposDoModulo, mudarLista, esquecerLancamentosDaFila, SET_DOC]);

  // ⚠️ MEMOIZADO, e isto não é micro-otimização — era um desperdício medido.
  // A ordem dos providers é UIProvider > AuthProvider > AppProvider, e o
  // UIContext guarda os TOASTS. Sem este useMemo, cada toast re-renderizava o
  // AppProvider, que criava um objeto NOVO em `value`, e com isso os 34
  // arquivos que chamam useApp() re-renderizavam junto — sem um único dado do
  // app ter mudado. Numa cozinha, toast é o que mais acontece.
  //
  // ⚠️ TODA chave precisa estar nas dependências. Esquecer uma devolve dado
  // velho para a tela, que é pior que o desperdício que isto conserta — por
  // isso a lista é literal e o eslint (react-hooks/exhaustive-deps) confere.
  // Todos os valores aqui já são estado, primitivo ou useCallback/useMemo, o
  // que é o que faz a memoização valer de verdade.
  const valor = useMemo(() => ({
      produtos, setProdutos,
      compras, addCompra, removeCompra,
      entradas, addEntrada, removeEntrada,
      saidas, addSaida, removeSaida,
      aparas, addApara, removeApara,
      desperdicio, addDesperdicio, removeDesperdicio,
      ajustes, addAjuste, removeAjuste,
      pessoas, addPessoa, removePessoa,
      senhasEquipe, usoEquipe, criarSenhaDaPessoa, zerarSenhaDaPessoa, marcarUsoDaPessoa,
      fichas, setFichas,
      producoes, setProducoes,
      locais, setLocais, destinosDeSaida,
      listaManual, setListaManual,
      etiquetasAvulsas, setEtiquetasAvulsas,
      etiquetasImpressas, adicionarEtiquetas, tirarEtiquetaDaLista, etiquetaAindaSubindo, nuvemCarregada,
      baixarEtiqueta, desfazerBaixa, buscarEtiqueta,
      permissoes, setPermissoes,
      precos, setPrecos,
      estoques, estoqueAtual, estoquesDoc, setEstoquesDoc, visoesPorEstoque,
      metas, setMetas, saidasParaConsumo,
      destinos, setDestinos,
      categorias, setCategorias,
      auditoria, logAudit,
      restaurarRegistro,
      prefs, setPref, setPrefs, prefsConhecidas,
      modulo: moduloEfetivo, setModulo, recebimentos,
      estoque, lotes, entradasDoEstoque,
      limparTudo,
      exportarBackup, importarBackup,
      soLeitura,
      // id do restaurante — as telas precisam dele para gravar rascunho local
      // na MESMA convenção de chave do resto do app (pe::<rid>::…)
      rid,
      pendencias, motivoDaEspera, online,
      mortos, retentarMortos, descartarMortos, esvaziarFila,
      registrarImpressoes,
      // sem unidades desde 24/11/2026: lista vazia e a casa da conta (null)
      unidades, unidadeAtual,
      // conta presa a uma unidade (M48) e as cozinhas que ela pode abrir
      unidadeFixa, estoquesPermitidos,
    }), [
    produtos, setProdutos, compras, addCompra, removeCompra, entradas,
    addEntrada, removeEntrada, saidas, addSaida, removeSaida, aparas,
    addApara, removeApara, desperdicio, addDesperdicio, removeDesperdicio, ajustes,
    addAjuste, removeAjuste, pessoas, addPessoa, removePessoa, senhasEquipe, usoEquipe, criarSenhaDaPessoa, zerarSenhaDaPessoa, marcarUsoDaPessoa, fichas,
    setFichas, producoes, setProducoes, locais, setLocais, destinosDeSaida, listaManual,
    setListaManual, etiquetasAvulsas, setEtiquetasAvulsas, etiquetasImpressas, adicionarEtiquetas, tirarEtiquetaDaLista, etiquetaAindaSubindo, nuvemCarregada, permissoes,
    baixarEtiqueta, desfazerBaixa, buscarEtiqueta,
    setPermissoes, precos, setPrecos, estoques, estoqueAtual, estoquesDoc,
    setEstoquesDoc, visoesPorEstoque, metas, setMetas, saidasParaConsumo, destinos,
    setDestinos, categorias, setCategorias, auditoria, logAudit, restaurarRegistro,
    prefs, setPref, setPrefs, prefsConhecidas, moduloEfetivo, setModulo, recebimentos,
    estoque, lotes, entradasDoEstoque, limparTudo, exportarBackup, importarBackup, soLeitura,
    rid, pendencias, motivoDaEspera, online, mortos, retentarMortos, descartarMortos, esvaziarFila,
    registrarImpressoes,
    unidades, unidadeAtual,
    unidadeFixa, estoquesPermitidos,
  ]);

  return (
    <AppContext.Provider value={valor}>
      {children}
    </AppContext.Provider>
  );
}

export const useApp = () => useContext(AppContext);
