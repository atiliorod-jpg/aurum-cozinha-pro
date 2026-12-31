import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../store/AuthContext';
import { useUI } from '../store/UIContext';
import { supabase } from '../lib/supabase';
import { buscarTodas } from '../lib/paginar';
import ErrosDosAparelhos from '../components/ErrosDosAparelhos';
import ContasApagadas from '../components/ContasApagadas';
import { statusRestaurante, diasAte, produtoDe, precoPlano, planoPorId, rotuloRegime, fmtPreco, mensalComAparelhos, mensalCombinado, ADICIONAL_APARELHO, aparelhosInclusos, descontoDaLinha, descontoAtivo, rotuloDesconto, IMPRESSORA_PARCELADA, TOLERANCIA_CONTRATO_DIAS, impressoraEmPagamento, saldoDaImpressora, formaTravada, vencimentoDaParcela, mesesComDesconto } from '../utils/assinatura';
import { quandoFoiVisto } from '../lib/aparelhos';
import { calcularEncargo } from '../utils/encargos';
import {
  filaDoPainel, numerosDoPainel, passaNoFiltro, situacaoPresenca, contasEmUso, planosDaConta, cobrancaDaConta, avisoDaConta, mesDaConta,
  SITUACOES, abaDoFeedback, resumoDoFeedback, linhaDoRegistro, acessoDepoisDe, somarDias, faltaDoAparelho, dividaDaConta,
} from '../utils/painel';
import { lerDinheiro } from '../utils/dinheiro';
import { temCaixaDeEntrada } from '../utils/contas';
import { formatarCNPJ, formatarTelefone, UFS } from '../utils/documentos';
import Icon from '../components/Icons';
import { plural, fmtDataDoBanco, diaDoBanco, hoje } from '../utils/formatters';
import { textoDaFalhaDeRede, ehFalhaDeRede, textoDoErro } from '../utils/conexao';
import { eContaDaAurum } from '../lib/superAdmin';


// dia sozinho (coluna `date`) sem voltar um dia no Brasil — ver fmtDataDoBanco
const dataBR = fmtDataDoBanco;
// com hora — usado no aviso de pagamento (o dono quer ver quando o cliente avisou)
const dataBRHora = (v) => v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

// ⚠️ SEMPRE COM CENTAVOS (22/12/2026): é o número que se confere no extrato.
// Arredondado, R$ 99,50 e R$ 99,90 apareciam os dois como "R$ 100", e o valor
// digitado errado passava pela confirmação sem ninguém ver.
const brlAdmin = (v) => `R$ ${fmtPreco(v)}`;

// Badge de situação comercial do restaurante (mesma régua do app do cliente)
// ⚠️ "VENCIDO" NÃO É O RESTO (22/12/2026): a conta de cortesia e o cadastro que
// ninguém liberou ainda caíam aqui e apareciam vencidos, em vermelho.
function BadgeStatus({ st }) {
  if (st.tipo === 'cortesia') return null; // o selo do regime, ao lado, já diz
  const cfg = st.tipo === 'assinatura' ? ['Ativo', 'bg-green-100 text-green-700']
    : st.tipo === 'atraso' ? [`Atraso (${st.diasAtraso}d)`, 'bg-orange-100 text-orange-800']
    : st.tipo === 'teste' ? [`Teste (${st.diasRestantes}d)`, 'bg-amber-100 text-amber-700']
    : st.tipo === 'bloqueado' ? ['Suspenso', 'bg-red-100 text-red-700']
    : st.tipo === 'aguardando' ? ['Falta liberar', 'bg-amber-100 text-amber-900']
    : ['Vencido', 'bg-red-100 text-red-700'];
  return <span className={`text-xs font-bold px-2 py-1 rounded-full flex-shrink-0 ${cfg[1]}`}>{cfg[0]}</span>;
}

const COR_DA_SITUACAO = {
  pagantes: 'text-green-700', teste: 'text-amber-700', aguardando: 'text-amber-900',
  vencidos: 'text-red-700', bloqueados: 'text-gray-700', cortesia: 'text-polo-navy',
};

// Qual PRODUTO esta conta contratou. Fica ao lado do status porque as duas
// perguntas são diferentes: o status diz se está pagando, este diz pelo quê.
function BadgeProduto({ produto }) {
  const eEtiquetas = produto === 'etiquetas';
  return (
    <span className={`text-xs font-bold px-2 py-1 rounded-full flex-shrink-0
      ${eEtiquetas ? 'bg-polo-beige text-polo-navy' : 'bg-gray-100 text-gray-700'}`}>
      {eEtiquetas ? 'Etiquetas' : 'Cozinha Pro'}
    </span>
  );
}

// Sem acento, sem pontuação, minúsculo — dos DOIS lados da comparação. Sem
// isto "Jaboatao" não acha "Jaboatão" e o CNPJ digitado sem pontos não acha o
// que está gravado com pontos.
const normalizar = (t) => String(t || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-zA-Z0-9]/g, '')
  .toLowerCase();

// Nome do documento em português de gente. A chave vem como 'seco::produtos'
// e ninguém no suporte deveria precisar decorar isso para socorrer um cliente.
const NOMES_DOC = {
  produtos: 'catálogo de produtos', categorias: 'categorias', pessoas: 'equipe',
  fichas: 'fichas técnicas', producoes: 'receitas', locais: 'destinos de saída',
  destinos: 'destinos', listaManual: 'lista de compras',
  etiquetasAvulsas: 'etiquetas avulsas', permissoes: 'permissões',
  precos: 'preços', estoques: 'estoques', metas: 'mínimos e máximos',
  prefs: 'configurações',
  // troca de e-mail da conta dona — registrada à mão pela função `restaurante`
  'auth.users': 'conta de acesso',
  // lançamento, baixa e dispensa de encargo de atraso (M45)
  encargos: 'encargo de atraso',
};
const nomeDoc = (chave) => {
  const partes = String(chave || '').split('::');
  const base = partes[1] || partes[0];
  const onde = partes.length > 1 ? ` (${partes[0]})` : '';
  return `${NOMES_DOC[base] || base}${onde}`;
};
// Data e hora, ou um travessão quando nunca aconteceu. `dataHoraBR` devolve
// '—' só quando a conversão ESTOURA; null vira "Invalid Date" e ia para a tela.
const dataHoraOuNunca = (iso) => iso ? dataHoraBR(iso) : 'nunca';

// ⚠️ FORA DO COMPONENTE de propósito: o lint do React barra `Date.now()`
// chamado durante o render, e com razão — resultado que muda a cada desenho
// faz a tela discordar de si mesma. Aqui elas só rodam em clique ou dentro de
// um `useMemo` com dependência declarada.
// ⚠️ FIM DO DIA (24/12/2026): "10 dias" de teste acabavam às 15h do 10º, no
// meio do serviço. O banco arredonda igual (M71).
const daquiADias = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(23, 59, 59, 0); return d.toISOString(); };
// Aparelhos a mais PAGOS da conta (M64, 24/11/2026): R$ 20 cada, por mês.
// (Substituiu as unidades extras da M46: "outro CNPJ" saiu do app.)
const extrasDe = (r) => Math.max(0, Number(r?.aparelhos_extras) || 0);
// "versão 1.4, em 24/12/2026" — e se a senha que a Aurum criou ainda vale (M69)
const textoDoAceite = (a) => (!a ? '—'
  : (a.versao ? `versão ${a.versao}, em ${dataBR(a.aceito_em)}` : 'ainda não aceitos')
    + (a.senha_inicial ? ' · ainda com a senha inicial' : ''));
// Desconto combinado que vale hoje (M54), ou null
const descontoDe = (r) => descontoAtivo(descontoDaLinha(r));
const aindaVale = (iso, agora = Date.now()) => !!iso && new Date(iso).getTime() > agora;

// ── Ler o banco de novo antes de gravar (23/12/2026) ────────────────
const mesmoInstante = (a, b) => (a ? new Date(a).getTime() : 0) === (b ? new Date(b).getTime() : 0);
const FOTO_DA_CONTA = 'aviso_pagamento_em, aviso_pagamento_plano, aviso_pagamento_nome, assinatura_ate, aparelhos_extras, bloqueado';
const fotoDaConta = (r) => ({ aviso_pagamento_em: r.aviso_pagamento_em, assinatura_ate: r.assinatura_ate, aparelhos_extras: extrasDe(r) });
// Quantas vezes o cliente falou neste recado: se aumentou, ele escreveu de novo
const falasDoCliente = (fb) => (Array.isArray(fb?.mensagens) ? fb.mensagens.filter(m => m?.de !== 'aurum').length : 0);

const COLUNAS_DO_PAINEL = 'id, nome, created_at, assinatura_ate, max_usuarios, bloqueado, aviso_pagamento_em, aviso_pagamento_plano, aviso_pagamento_nome, produto, cnpj, whatsapp, cidade, uf, teste_ate, produto_teste, produto_teste_ate, regime, cortesia_ate, parcela_contrato, contrato_dia, desconto_tipo, desconto_valor, desconto_ate, aparelhos_extras';
// Como o histórico chama o que não é plano (o banco grava a palavra curta)
const NOMES_DO_PAGAMENTO = { avulsa: 'cobrança à parte', impressora: 'impressora', aparelho: 'aparelho a mais' };
const listaE = (itens) => (itens.length < 2 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`);
const agrupar = (linhas) => {
  const por = {};
  (linhas || []).forEach(l => { (por[l.restaurante_id] ||= []).push(l); });
  return por;
};

/**
 * As contas e tudo o que entra no valor de cada uma, lido de uma vez.
 *
 * ⚠️ O QUE FALHOU VAI EM `faltou`, COM NOME (23/12/2026). Os erros eram jogados
 * fora: sem a lista de impressoras, a fila pedia R$ 99,90 de quem pagou
 * R$ 159,90, e o pagamento registrado assim deixava a parcela sem baixa.
 *
 * ⚠️ NÃO EXISTE MAIS "tenta com menos colunas" (era para banco sem migração).
 * Uma falha de rede na 1ª leitura caía nesse caminho, e toda conta aparecia
 * como Cozinha Pro de R$ 399, sem cortesia, sem contrato e sem desconto.
 */
async function lerContas() {
  const { data: rests, error } = await supabase.from('restaurantes').select(COLUNAS_DO_PAINEL).order('created_at', { ascending: false });
  if (error || !rests) return { erro: error || { message: 'sem resposta' } };
  const [enc, avs, imps, aps, sups] = await Promise.all([
    supabase.rpc('encargos_pendentes_admin'),    // juros lançados e não pagos (M45)
    supabase.rpc('cobrancas_avulsas_admin'),     // cobranças à parte abertas (M54)
    supabase.rpc('impressoras_admin'),           // impressoras em parcelas (M60)
    supabase.rpc('aparelhos_admin'),             // aparelhos conectados (M64)
    // quem autorizou o suporte, e até quando (M69). ⚠️ Antes o painel lia os
    // ajustes inteiros de todas as casas só para achar essa data.
    supabase.rpc('suportes_abertos'),
  ]);
  const faltou = [];
  const util = (resposta, nome, montar) => {
    if (resposta.error || !resposta.data) { faltou.push(nome); return null; }
    return montar(resposta.data);
  };
  return {
    rests, faltou,
    encargos: util(enc, 'os juros de atraso', d => Object.fromEntries(d.map(e => [e.restaurante_id, e]))),
    avulsas: util(avs, 'as cobranças à parte', agrupar),
    impressoras: util(imps, 'as impressoras', agrupar),
    aparelhos: util(aps, 'os aparelhos', agrupar),
    suportes: util(sups, 'as autorizações de suporte', d => Object.fromEntries(d.map(x => [x.restaurante_id, x]))),
  };
}
// Sem estas listas o valor a conferir sai errado: não dá para registrar.
const ENTRAM_NO_VALOR = ['os juros de atraso', 'as impressoras'];
// Lidos só ao abrir o painel: a releitura de cada minuto não mexe neles.
const SO_AO_ABRIR = ['os logins', 'as notas internas', 'os aceites dos Termos'];

const dataHoraBR = (iso) => {
  try { return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  catch { return '—'; }
};

export default function Admin() {
  const { sessao, verComoRestaurante, entrarDemo } = useAuth();
  const { toast, confirm } = useUI();
  const [renomeando, setRenomeando] = useState(null); // { id, valor } | null
  const [busca, setBusca] = useState('');
  const [respondendo, setRespondendo] = useState(null); // { id, texto } | null
  const [editandoCadastro, setEditandoCadastro] = useState(null); // { id, cnpj, whatsapp, cidade, uf } | null
  // Histórico de UM restaurante por vez: carregar de todos de uma vez seria
  // centenas de linhas para uma tela que se olha uma vez por mês.
  const [historico, setHistorico] = useState(null); // { id, itens, carregando, erro } | null
  // Uso da conta, também um por vez: é uma consulta por restaurante e ninguém
  // olha o uso de trinta clientes ao mesmo tempo.
  const [uso, setUso] = useState(null); // { id, dados, carregando, erro } | null
  const [log, setLog] = useState(null); // { id, itens, carregando, erro } | null
  const [enviandoSenha, setEnviandoSenha] = useState('');
  // Abrir conta de cliente pelo painel. `null` = formulário fechado.
  const [situacao, setSituacao] = useState('todos'); // todos|pagantes|teste|vencidos|bloqueados|cortesia|etiquetas|completo
  const [vencCustom, setVencCustom] = useState({}); // { [rid]: 'aaaa-mm-dd' } — data exata do vencimento
  const [cobrando, setCobrando] = useState(null);   // { id, valor, dias, plano, incluiEncargo, incluiImpressora, obs } | null
  const [regimeEdit, setRegimeEdit] = useState(null); // { id, regime, motivo, ate } | null
  const [pagamentos, setPagamentos] = useState(null); // { id, itens, carregando, erro } | null
  const [novaConta, setNovaConta] = useState(null);
  const [criandoConta, setCriandoConta] = useState(false);
  // { nomeRestaurante, email, senha } — a conta recém-aberta, mostrada UMA vez
  const [contaCriada, setContaCriada] = useState(null);
  // Trocar o e-mail da conta dona: { id, email, repetir } — uma conta por vez
  const [trocaEmail, setTrocaEmail] = useState(null);
  const [salvandoEmail, setSalvandoEmail] = useState(false);
  // Encargos de atraso lançados e ainda não pagos (M45): { [restauranteId]: encargo }
  const [encargos, setEncargos] = useState({});
  const [parcelaEdit, setParcelaEdit] = useState(null); // { id, valor }
  // Dias digitados à mão para teste e empréstimo: { [restauranteId]: { teste, emprestimo } }
  const [diasLivres, setDiasLivres] = useState({});
  // Desconto combinado e cobrança à parte (M54)
  const [avulsas, setAvulsas] = useState({});           // { [restauranteId]: [cobrança pendente] }
  const [descontoForm, setDescontoForm] = useState(null); // { restId, tipo, valor, ate, motivo }
  const [gravando, setGravando] = useState(''); // qual lançamento espera o banco: pagamento|parcela|avulsa|impressora|desconto
  const [avulsaForm, setAvulsaForm] = useState(null);     // { restId, descricao, valor }
  // Impressora parcelada (M60): { [restauranteId]: [linha] }, o formulário de
  // venda e a correção de parcelas de UMA impressora por vez
  const [impressoras, setImpressoras] = useState({});
  const [impForm, setImpForm] = useState(null);          // { restId, forma, parcelas, valor, inicio, unidade, obs }
  const [impCorrige, setImpCorrige] = useState(null);    // { id, pagas }
  const [apagadas, setApagadas] = useState(0);           // conta apagada agora: a lista delas relê
  // Presença (M58): { [restauranteId]: { agora, quem, ultimo } } e o filtro "em uso agora"
  const [presenca, setPresenca] = useState({});
  const [soEmUso, setSoEmUso] = useState(false);
  // ⚠️ UM restaurante aberto por vez. Com dezenas de clientes, todos abertos
  // viram uma parede de rolagem e o painel deixa de ser consultável.
  const [aberto, setAberto] = useState('');
  const [abaFb, setAbaFb] = useState('abertos'); // abertos | respondidos | resolvidos
  const navigate = useNavigate();
  const [restaurantes, setRestaurantes] = useState([]);
  const [carregando,   setCarregando]   = useState(true);
  const [erro,         setErro]         = useState(null);
  const [faltou,       setFaltou]       = useState([]); // o que não carregou, com nome
  const [diasCustom,   setDiasCustom]   = useState({}); // rid -> string
  const [notasLocal,   setNotasLocal]   = useState({}); // rid -> string
  // Por que o desconto, por que a cortesia: notas da Aurum, que o cliente não
  // recebe (M69). rid -> { desconto, regime }
  const [motivos,      setMotivos]      = useState({});
  const [aceites,      setAceites]      = useState({}); // rid -> { versao, aceito_em, nome, origem, senha_inicial }
  const [feedbacks,    setFeedbacks]    = useState([]);
  // Erro do feedback é SEPARADO do erro dos restaurantes: são duas consultas
  // independentes, e juntar os dois fazia a falha de uma sumir com a outra.
  const [erroFeedback, setErroFeedback] = useState(null);
  const [carregandoFeedback, setCarregandoFeedback] = useState(true);

  // Consulta PRÓPRIA. Antes ela morava no fim de carregar(), depois de um
  // `return` que dispara quando a lista de restaurantes falha — então qualquer
  // problema em restaurantes levava o feedback junto, sem relação nenhuma
  // entre as duas coisas. E o `error` da RPC era descartado: falha virava
  // lista vazia, sem toast, sem log, indistinguível de "não há feedback".
  const carregarFeedback = useCallback(async () => {
    setCarregandoFeedback(true);
    setErroFeedback(null);
    const { data, error } = await supabase.rpc('feedback_todos');
    if (error) {
      setErroFeedback(error.message || 'Falha ao carregar o feedback');
      setFeedbacks([]);
    } else {
      setFeedbacks(data || []);
    }
    setCarregandoFeedback(false);
  }, []);

  // ⚠️ Consulta PRÓPRIA e leve, refeita a cada minuto enquanto o painel está
  // na tela — a lista de clientes não precisa ser recarregada para o
  // sinalzinho mudar. Sem a M58 (ou com erro), o mapa fica como estava.
  const atualizarRef = useRef(null); // releitura silenciosa das contas (abaixo)
  const emCurso = useRef(false);     // algum lançamento esperando o banco (umaPorVez)
  const carregarPresenca = useCallback(async () => {
    const { data, error } = await supabase.rpc('presenca_dos_restaurantes');
    if (error || !data) return;
    setPresenca(Object.fromEntries(data.map(l => [l.restaurante_id, l])));
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- busca ao abrir (o mesmo padrão de carregar())
    carregarPresenca();
    const reler = () => { if (document.visibilityState === 'visible') { carregarPresenca(); atualizarRef.current?.(); } };
    const relogio = setInterval(reler, 60 * 1000);
    document.addEventListener('visibilitychange', reler);
    return () => { clearInterval(relogio); document.removeEventListener('visibilitychange', reler); };
  }, [carregarPresenca]);

  // Põe na tela o que foi lido. O que não veio fica como estava.
  const mostrarContas = useCallback((lido, perfis = null) => {
    if (lido.encargos) setEncargos(lido.encargos);
    if (lido.avulsas) setAvulsas(lido.avulsas);
    if (lido.impressoras) setImpressoras(lido.impressoras);
    setRestaurantes(prev => lido.rests.map(r => {
      const antes = prev.find(x => x.id === r.id);
      const suporte = lido.suportes?.[r.id];
      return {
        ...r,
        usuarios: perfis ? perfis.filter(p => p.restaurante_id === r.id) : antes?.usuarios || [],
        ...(lido.suportes ? {
          suporteAtivo: !!suporte,
          suporteAte: suporte ? new Date(suporte.ate).getTime() : null,
          podeMexer: !!suporte?.pode_mexer,
        } : { suporteAtivo: antes?.suporteAtivo, suporteAte: antes?.suporteAte, podeMexer: antes?.podeMexer }),
        aparelhos: lido.aparelhos ? lido.aparelhos[r.id] || [] : antes?.aparelhos || [],
      };
    }));
  }, []);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const lido = await lerContas();
    if (lido.erro) {
      setErro(ehFalhaDeRede(lido.erro) ? await textoDaFalhaDeRede() : lido.erro.message || 'sem acesso');
      setCarregando(false);
      return;
    }
    const nao = [...lido.faltou];
    // ⚠️ UMA CONSULTA SÓ (M57, 28/09/2026). Antes era uma por cliente, em fila
    // (o "N+1"): com 50 clientes, 50 idas ao banco antes de a lista aparecer.
    // Em páginas, porque o banco entrega no máximo 1.000 linhas por vez.
    const [logins, notas, termos] = await Promise.all([
      buscarTodas(() => supabase.rpc('usuarios_de_todos_restaurantes')),
      // Notas internas: tabela admin_notas (migração 10) — o cliente não lê.
      supabase.rpc('notas_admin_todas'),
      supabase.rpc('aceites_admin'), // quem aceitou os Termos, e qual versão (M69)
    ]);
    if (logins.error || !logins.data) nao.push('os logins');
    mostrarContas(lido, logins.error ? null : logins.data || []);
    // ⚠️ Sem as notas, o campo fica como estava e o "Salvar" recusa: com ele em
    // branco, a nota nova apagava a antiga, que ninguém tinha visto.
    if (notas.error || !notas.data) nao.push('as notas internas');
    else {
      const por = Object.fromEntries(notas.data.map(n => [n.restaurante_id, n]));
      setNotasLocal(Object.fromEntries(lido.rests.map(r => [r.id, por[r.id]?.notas || ''])));
      setMotivos(Object.fromEntries(notas.data.map(n => [n.restaurante_id, { desconto: n.desconto_motivo || '', regime: n.regime_motivo || '' }])));
    }
    if (termos.error || !termos.data) nao.push('os aceites dos Termos');
    else setAceites(Object.fromEntries(termos.data.map(a => [a.restaurante_id, a])));
    setErro(null);
    setFaltou(nao);
    setCarregando(false);
  }, [mostrarContas]);

  // ⚠️ O PAINEL SE ATUALIZA SOZINHO (23/12/2026). Ele mostrava a fila de quando
  // foi aberto: quem avisava o pagamento às 14h não aparecia para quem tinha o
  // painel na tela desde a manhã. A cada minuto, e na volta à tela, relê as
  // contas e as mensagens SEM apagar a lista nem o que está sendo digitado.
  // ⚠️ Se algo foi gravado enquanto lia, o que veio é de antes: joga fora, e a
  // próxima volta acerta. Se a leitura falhar, fica o que está na tela.
  const naTela = useRef({});
  useEffect(() => { naTela.current = { restaurantes, encargos, avulsas, impressoras, feedbacks }; });
  const atualizar = async () => {
    if (carregando || emCurso.current) return;
    const antes = naTela.current;
    const [lido, fbs] = await Promise.all([lerContas(), supabase.rpc('feedback_todos')]);
    const mexeram = Object.keys(antes).some(k => naTela.current[k] !== antes[k]);
    if (emCurso.current || mexeram) return;
    if (!lido.erro) {
      mostrarContas(lido);
      setErro(null);
      setFaltou(prev => [...lido.faltou, ...prev.filter(x => SO_AO_ABRIR.includes(x))]);
    }
    if (!fbs.error && fbs.data) { setFeedbacks(fbs.data); setErroFeedback(null); }
  };
  useEffect(() => { atualizarRef.current = atualizar; });

  useEffect(() => {
    if (!sessao?.eSuperAdmin) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount com flag de loading (padrão legítimo)
    carregar();
    carregarFeedback(); // independente: uma falhar não pode apagar a outra
  }, [sessao, carregar, carregarFeedback]);

  // ⚠️ UM TOQUE, UM LANÇAMENTO (22/12/2026). O formulário fica na tela até o
  // banco responder, e o segundo toque criava outra cobrança para o cliente. A
  // ref barra na hora; o estado desliga o botão e diz que está gravando.
  // ⚠️ Sempre DEPOIS do confirm(): presa na pergunta, a trava não soltaria.
  const umaPorVez = async (qual, gravar) => {
    if (emCurso.current) return undefined;
    emCurso.current = true;
    setGravando(qual);
    try { return await gravar(); } finally { emCurso.current = false; setGravando(''); }
  };

  // ⚠️ A TELA É UMA FOTO, E O DINHEIRO NÃO (23/12/2026). O mesmo Pix registrado
  // no celular de manhã era registrado de novo, à noite, no computador que ficou
  // aberto: dois pagamentos no histórico, 60 dias e duas parcelas da impressora.
  // Antes de gravar, relê a conta e compara com o que a pessoa VIU (`visto`: a
  // foto de quando o formulário abriu). Mudou, não grava: mostra como está.
  const contaMudou = async (r, visto, campos, frase = 'Confira o cartão e os Pagamentos antes de tentar de novo.') => {
    const { data, error } = await supabase.from('restaurantes').select(FOTO_DA_CONTA).eq('id', r.id);
    const agora = data?.[0];
    if (error || !agora) {
      toast(`Não consegui conferir a conta, e nada foi gravado. ${error && ehFalhaDeRede(error) ? await textoDaFalhaDeRede() : error?.message || ''}`.trim(), 'erro');
      return true;
    }
    const mudou = campos.some(c => (c === 'aparelhos_extras' ? extrasDe(agora) !== extrasDe(visto) : !mesmoInstante(agora[c], visto[c])));
    if (!mudou) return false;
    setRestaurantes(prev => prev.map(x => (x.id === r.id ? { ...x, ...agora } : x)));
    toast(`${r.nome}: a conta mudou depois que você abriu esta tela, e nada foi gravado agora. ${frase}`, 'aviso', { duracao: 9000 });
    return true;
  };

  // ── Ações comerciais ────────────────────────────────────────────
  // ⚠️ SÓ PARA CORTESIA (22/12/2026). `ativar_assinatura` soma os dias e apaga
  // o aviso, e mais nada: não grava o pagamento, não avança a parcela da
  // impressora, não baixa os juros. Os botões com preço passavam por aqui, e no
  // mês seguinte o Pix do cliente cobrava de novo o que ele já tinha pago.
  // ⚠️ Pagar ou ganhar dias NÃO tira a suspensão: ela só sai em "Reativar". As
  // perguntas prometiam acesso a quem continuava na tela de conta suspensa.
  const avisoDeSuspensa = (r) => (r.bloqueado ? '\n\nA conta está SUSPENSA e continua assim. Para ela voltar a usar, reative depois.' : '');
  const liberarDias = async (r, dias) => {
    const { ate } = acessoDepoisDe(r, dias, { pagou: false });
    const ok = await confirm({
      titulo: 'Liberar dias de cortesia',
      mensagem: `Liberar ${plural(dias, 'dia', 'dias')} para "${r.nome}"?\n\nA assinatura vai até ${dataBR(ate)}, sem perder os dias que ele já tem.\n\nNenhum pagamento é registrado. Se o cliente pagou, use "Registrar pagamento".`
        + (r.aviso_pagamento_em ? '\n\nEle avisou que pagou, e esse aviso sai da fila.' : '')
        + avisoDeSuspensa(r),
      confirmar: `Liberar ${plural(dias, 'dia', 'dias')}`,
    });
    if (!ok) return;
    await umaPorVez('dias', async () => {
      const { data, error } = await supabase.rpc('ativar_assinatura', { p_restaurante: r.id, p_dias: dias });
      if (error) { toast('Erro ao liberar: ' + error.message, 'erro'); return; }
      // ativar_assinatura (migração 13) também limpa o aviso de pagamento
      setRestaurantes(prev => prev.map(x => x.id === r.id ? { ...x, assinatura_ate: data, aviso_pagamento_em: null, aviso_pagamento_plano: null } : x));
      toast(r.bloqueado ? `${r.nome}: assinatura até ${dataBR(data)}. A conta continua suspensa.` : `${r.nome}: acesso liberado até ${dataBR(data)}.`, r.bloqueado ? 'aviso' : 'sucesso');
    });
  };

  // ⚠️ DEFINE A DATA EXATA, e é o que faltava. `ativar_assinatura` só sabe
  // SOMAR dias a partir do vencimento atual: perfeito para renovar, incapaz de
  // CORRIGIR. Dia lançado a mais por engano, acordo de data cheia ("vence todo
  // dia 10"), cancelamento que precisa antecipar o fim — nada disso tinha
  // caminho, e o dono acabava mexendo no banco à mão.
  // Aceita data no passado (encerra) e vazio (tira a assinatura).
  const definirVencimento = async (r, valor) => {
    // `datetime-local` vazio = tirar a assinatura; senão, fim do dia escolhido,
    // porque "vence dia 10" significa que o dia 10 ainda vale.
    const ate = valor ? new Date(`${valor}T23:59:59`).toISOString() : null;
    const ok = await confirm({
      titulo: ate ? 'Alterar o vencimento' : 'Tirar a assinatura',
      mensagem: ate
        ? `A assinatura de "${r.nome}" passa a valer até ${dataBR(ate)}.

Isto SUBSTITUI a data atual (${r.assinatura_ate ? dataBR(r.assinatura_ate) : 'sem data'}) — não soma dias.${Number(r.parcela_contrato) > 0 ? `\n\nE a parcela do contrato passa a vencer todo dia ${Number(valor.slice(8))}.` : ''}`
        : `"${r.nome}" fica SEM data de assinatura.

Se não houver teste nem cortesia em dia, a conta perde o acesso na hora.`,
      confirmar: ate ? 'Alterar' : 'Tirar assinatura',
      perigo: !ate,
    });
    if (!ok) return;
    const { data, error } = await supabase.rpc('definir_assinatura', { p_restaurante: r.id, p_ate: ate });
    if (error) { toast('Erro ao alterar: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? { ...x, assinatura_ate: data, contrato_dia: Number(x.parcela_contrato) > 0 && valor ? Number(valor.slice(8)) : null } : x));
    // ⚠️ apaga o digitado, não grava '' (22/12/2026): vazio, o campo escondia a
    // data nova, e "Gravar data" de novo perguntava se era para TIRAR a assinatura
    setVencCustom(p => { const n = { ...p }; delete n[r.id]; return n; });
    toast(data ? `${r.nome}: vence em ${dataBR(data)}.` : `${r.nome}: assinatura removida.`, data ? 'sucesso' : 'aviso');
  };

  // ⚠️ O CLIENTE PODE TER ESCRITO DE NOVO (23/12/2026). Com o painel aberto, a
  // resposta ao recado antigo (ou o "resolvido") tirava da lista a mensagem nova
  // sem ninguém ter lido. Relê antes de gravar; se ele falou mais, mostra e para.
  const clienteEscreveu = async (fb, falas) => {
    const { data, error } = await supabase.rpc('feedback_todos');
    if (error || !data) {
      toast(`Não consegui conferir a conversa, e nada foi gravado. ${ehFalhaDeRede(error) ? await textoDaFalhaDeRede() : error?.message || ''}`.trim(), 'erro');
      return true;
    }
    if (falasDoCliente(data.find(x => x.id === fb.id)) <= falas) return false;
    setFeedbacks(data);
    setRespondendo(v => (v?.id === fb.id ? { ...v, falas: falasDoCliente(data.find(x => x.id === fb.id)) } : v));
    toast('O cliente escreveu de novo. Leia antes de responder.', 'aviso', { duracao: 8000 });
    return true;
  };
  const marcarFeedback = (fb, status) => umaPorVez('mensagem', async () => {
    if (status === 'resolvido' && await clienteEscreveu(fb, falasDoCliente(fb))) return;
    const { error } = await supabase.rpc('marcar_feedback', { p_id: fb.id, p_status: status });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setFeedbacks(prev => prev.map(x => x.id === fb.id ? { ...x, status } : x));
  });

  // ⚠️ UM TOQUE FAZ AS TRÊS COISAS: grava o pagamento, soma os dias e limpa o
  // aviso. Antes eram dois botões separados (liberar dias / dispensar aviso) e
  // o registro do dinheiro simplesmente não existia — a informação de que houve
  // pagamento morria no momento em que o aviso era apagado.
  // Valor sugerido: a PARCELA DO CONTRATO quando há (fixa por 12 meses — cl. 5ª
  // § 3º), senão o preço do plano; mais os juros pendentes e a parcela da
  // impressora (M60). É o número do QR do cliente, o que tem que bater no
  // extrato. A conta mora em utils/painel.js, com teste.
  const contasDe = (r) => ({ encargo: encargos[r.id], impressoras: impressoras[r.id] });
  const cobrancaDe = (r, opcoes) => cobrancaDaConta(r, { ...contasDe(r), ...opcoes });
  const avisoDe = (r) => avisoDaConta(r, contasDe(r));

  // `planoId` vem dos botões de "Ativar plano pago". Sem ele, vale o plano da
  // impressora em pagamento ou o do aviso.
  const abrirCobranca = (r, planoId) => {
    const c = cobrancaDe(r, { planoId });
    setCobrando(v => ({
      id: r.id,
      // Valor e dias já vêm do plano que o cliente disse ter pago: é o número
      // que tem que bater no extrato, e digitar de novo só cria divergência.
      valor: fmtPreco(c.valor),
      dias: String(c.plano.dias),
      plano: c.plano.id,
      incluiEncargo: c.incluiEncargo,
      incluiImpressora: c.incluiImpressora,
      obs: v?.id === r.id ? v.obs : '',
      // o dia do aviso é o do Pix: é ele que diz se houve atraso
      pagoEm: v?.id === r.id ? v.pagoEm : (r.aviso_pagamento_em && !avisoDe(r).aParte ? diaDoBanco(r.aviso_pagamento_em) : hoje()),
      visto: fotoDaConta(r),      // a conta como estava ao abrir (ver contaMudou)
      sugerido: fmtPreco(c.valor),
    }));
    // ⚠️ O formulário abre bem ACIMA de "Ativar plano pago": sem rolar até ele,
    // quem tocou no preço acha que nada aconteceu. O foco vai para o bloco e
    // não para o campo, senão o teclado do celular sobe por cima do formulário.
    requestAnimationFrame(() => {
      const bloco = document.getElementById(`pagamento-${r.id}`);
      bloco?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      bloco?.focus({ preventScroll: true });
    });
  };

  // Trocou o plano ou marcou uma das caixas: o valor acompanha. Os dias só
  // mudam com o plano — nas caixas, fica o que a pessoa digitou.
  const mudarCobranca = (r, mudou) => setCobrando(v => {
    const c = cobrancaDe(r, { planoId: v.plano, incluiEncargo: v.incluiEncargo, incluiImpressora: v.incluiImpressora, ...mudou });
    return {
      ...v, plano: c.plano.id, valor: fmtPreco(c.valor), sugerido: fmtPreco(c.valor), dias: mudou.planoId ? String(c.plano.dias) : v.dias,
      incluiEncargo: c.incluiEncargo, incluiImpressora: c.incluiImpressora,
    };
  });

  // O preço mudou com o formulário aberto (aparelho a mais, desconto, parcela):
  // o valor sugerido acompanha. O que a pessoa digitou fica como está.
  // ⚠️ E A IMPRESSORA TAMBÉM (24/12/2026): a parcela saía do plano, e o registro
  // guardava os R$ 60 dela sem dar baixa em parcela nenhuma.
  const recalcularCobranca = (r, contas = {}) => setCobrando(v => {
    if (v?.id !== r.id) return v;
    const c = cobrancaDe(r, { ...contas, planoId: v.plano, incluiEncargo: v.incluiEncargo, incluiImpressora: v.incluiImpressora });
    const valor = fmtPreco(c.valor);
    return { ...v, sugerido: valor, incluiImpressora: c.incluiImpressora, visto: { ...v.visto, aparelhos_extras: extrasDe(r) }, ...(v.valor === v.sugerido ? { valor } : {}) };
  });

  const registrarPagamento = async (r) => {
    const c = cobrando;
    if (!c) return;
    const falta = faltou.filter(x => ENTRAM_NO_VALOR.includes(x));
    if (falta.length) {
      toast(`Não carreguei ${falta.join(' e ')}, e o valor pode estar incompleto. Toque em "Tentar de novo", no alto da tela, antes de registrar.`, 'aviso', { duracao: 8000 });
      return;
    }
    const { valor, erro: valorErrado } = lerDinheiro(c.valor, 'o valor recebido');
    if (valorErrado) { toast(valorErrado, 'aviso'); return; }
    const dias = parseInt(c.dias, 10) || 0;
    if (!c.pagoEm) { toast('Diga a data do Pix.', 'aviso'); return; }
    if (c.pagoEm > hoje()) { toast('A data do Pix está no futuro. Confira.', 'aviso'); return; }
    // ⚠️ A DATA QUE O BANCO VAI GRAVAR, ANTES DE GRAVAR (24/12/2026, regras R3 e
    // R4). A parcela do contrato mantém o dia combinado, e quem paga no teste
    // não perde os dias que faltavam: "mais 30 dias" já não dizia qual era.
    const contrato = Number(r.parcela_contrato) > 0 && (r.regime || 'pagante') === 'pagante';
    const depois = dias > 0 ? acessoDepoisDe(r, dias) : null;
    // depois de registrar, a parcela deixa de estar atrasada e os juros dela
    // não podem mais ser lançados
    const semJuros = contrato && depois && !encargos[r.id] ? calcularEncargo(r.parcela_contrato, r.assinatura_ate, new Date(`${c.pagoEm}T12:00:00`).getTime()) : null;
    // a parcela seguinte também já venceu: a data nova está no passado
    const jaVenceu = contrato && depois && depois.ate < hoje();
    // só as impressoras que vieram NESTE Pix avançam
    const parcelas = c.incluiImpressora ? cobrancaDe(r, { planoId: c.plano, incluiImpressora: true }).parcelas : [];
    // ⚠️ OS APARELHOS A MAIS (M64) JÁ ESTÃO NO VALOR — é a conta do QR do
    // cliente. O número deles vai junto só para o histórico dizer quantos.
    // (Os campos de contas a mais saíram com as contas da equipe, 24/11/2026.)
    const extras = extrasDe(r);
    const valorExtras = 0;
    const ok = await confirm({
      titulo: 'Registrar pagamento',
      mensagem: `${r.nome}\n\nRecebido: ${brlAdmin(valor + valorExtras)}`
        + (c.pagoEm !== hoje() ? `\nData do Pix: ${dataBR(c.pagoEm)}.` : '')
        + (parcelas.length ? '\nInclui a parcela da impressora.' : '')
        + (!depois ? '\nSem alterar a data de acesso.'
          : jaVenceu ? `\nA parcela de ${dataBR(depois.ate)} já venceu e continua em aberto: sem ela, o acesso acaba em ${dataBR(somarDias(depois.ate, TOLERANCIA_CONTRATO_DIAS))}.`
          : contrato && dias % 30 === 0 ? `\nA próxima parcela vence em ${dataBR(depois.ate)}.`
          : `\n${r.bloqueado ? 'Assinatura' : 'Acesso'} até ${dataBR(depois.ate)} (mais ${plural(dias, 'dia', 'dias')}).`)
        + (depois?.puladas.length ? `\n\nEste pagamento cobre ${plural(dias / 30, 'parcela', 'parcelas')}. ${depois.puladas.length > 1 ? 'Continuam em aberto as' : 'Continua em aberto a'} de ${listaE(depois.puladas.map(dataBR))}: se ele vai pagar, lance como cobrança à parte.` : '')
        + (semJuros ? `\n\nA parcela está com ${plural(semJuros.dias, 'dia', 'dias')} de atraso, e os juros de ${brlAdmin(semJuros.total)} não foram lançados. Depois de registrar não dá mais: para cobrar na próxima, cancele e lance antes, em Contrato.` : '')
        // o registro apaga o aviso, qualquer que ele seja: é um campo só
        + (r.aviso_pagamento_em && avisoDe(r).aParte ? `\n\nO aviso deste cliente é de "${avisoDe(r).texto}", e ele sai da fila. A cobrança à parte continua aberta.` : '')
        + avisoDeSuspensa(r)
        + '\n\nIsto fica registrado no histórico financeiro da conta.',
      confirmar: 'Registrar',
    });
    if (!ok) return;
    const mudou = await umaPorVez('pagamento', async () => {
      if (await contaMudou(r, c.visto, ['aviso_pagamento_em', 'assinatura_ate'], 'O pagamento já pode ter sido registrado: confira em Pagamentos.')) { setCobrando(null); return true; }
      const { data, error } = await supabase.rpc('registrar_pagamento', {
        p_restaurante: r.id, p_valor: valor, p_dias: dias, p_plano: c.plano,
        p_meio: 'pix', p_contas_extras: extras, p_valor_extras: valorExtras,
        p_observacao: c.obs || null,
        // o dia em que o Pix caiu: o de sábado, registrado na segunda, é de sábado
        p_pago_em: c.pagoEm,
      });
      if (error) {
        // ⚠️ SEM RESPOSTA NÃO É "NÃO GRAVOU": pode ter gravado e a volta se
        // perdido. O histórico é quem sabe, e abre sozinho.
        const semResposta = ehFalhaDeRede(error);
        toast('Erro ao registrar: ' + (semResposta ? 'o banco não respondeu. Confira em Pagamentos se entrou, antes de tentar de novo.' : error.message), 'erro', { duracao: semResposta ? 9000 : 4000 });
        if (semResposta) carregarPagamentos(r);
        return undefined;
      }
      setRestaurantes(prev => prev.map(x => x.id === r.id
        ? { ...x, assinatura_ate: data, contrato_dia: depois ? depois.dia : x.contrato_dia, aviso_pagamento_em: null, aviso_pagamento_plano: null, aviso_pagamento_nome: null }
        : x));
      // Encargo de atraso (M45): dado como pago junto, SÓ se a caixa dizia que
      // este pagamento o incluía. Quem pagou só a parcela continua devendo.
      if (encargos[r.id] && c.incluiEncargo) {
        const { error: eEnc } = await supabase.rpc('quitar_encargo', { p_restaurante: r.id });
        if (eEnc) toast('Pagamento registrado, mas o encargo não foi baixado: ' + eEnc.message, 'aviso');
        else setEncargos(prev => { const n = { ...prev }; delete n[r.id]; return n; });
      }
      // Impressora parcelada (M60): avança uma parcela das que vieram no Pix, SÓ
      // se a caixa dizia que este pagamento a incluía. ⚠️ Com a lista (M71): sem
      // ela, a impressora combinada para março avançava no Pix de dezembro.
      if (parcelas.length) {
        const { error: eImp } = await supabase.rpc('pagar_parcela_impressora', { p_restaurante: r.id, p_ids: parcelas });
        if (eImp) toast('Pagamento registrado, mas a parcela da impressora não avançou: ' + eImp.message + ' Corrija na seção Impressoras.', 'aviso', { duracao: 8000 });
        else setImpressoras(prev => ({ ...prev, [r.id]: (prev[r.id] || []).map(i => (parcelas.includes(i.id) ? { ...i, parcelas_pagas: i.parcelas_pagas + 1 } : i)) }));
      }
      setCobrando(null);
      if (pagamentos?.id === r.id) carregarPagamentos(r);
      toast(`${r.nome}: ${brlAdmin(valor + valorExtras)} registrado${jaVenceu ? `. A parcela de ${dataBR(data)} continua em aberto` : dias > 0 ? `, ${r.bloqueado ? 'assinatura' : 'acesso'} até ${dataBR(data)}` : ''}.`
        + (r.bloqueado ? ' A conta continua suspensa: reative para liberar.' : ''), r.bloqueado ? 'aviso' : 'sucesso', r.bloqueado ? { duracao: 8000 } : undefined);
      return undefined;
    });
    if (mudou) await atualizar();
  };

  // ── Contrato parcelado e encargos de atraso (M45) ─────────────
  // ⚠️ MARCAR O CONTRATO É O QUE LIGA TUDO: 10 dias de tolerância antes de
  // cortar o acesso (cl. 7ª) e o encargo calculado sobre a parcela (cl. 6ª).
  // Quem assina pelo app, sem contrato, fica como sempre: vence e perde o acesso.
  const salvarParcela = async (r, valorTexto) => {
    const { valor: v, erro: valorErrado } = valorTexto === null ? { valor: null } : lerDinheiro(valorTexto, 'o valor da parcela');
    if (valorErrado) { toast(valorErrado, 'aviso'); return; }
    // ⚠️ Encerrar com juros pendentes deixaria a cobrança no QR do cliente sem
    // contrato por trás. Primeiro baixa ou dispensa; depois encerra.
    if (v === null && encargos[r.id]) {
      toast('Há juros lançados para este cliente. Marque como pagos ou dispense antes de encerrar o contrato.', 'aviso');
      return;
    }
    // ⚠️ Com contrato, a parcela SUBSTITUI o preço da tabela no QR — inclusive
    // os aparelhos a mais (M64). Se ela não os inclui, a confirmação diz, para
    // o adicional não sumir da cobrança sem ninguém ver.
    const extras = extrasDe(r);
    const avisoAparelhos = v !== null && extras > 0
      ? `\n\nA conta paga ${plural(extras, 'aparelho', 'aparelhos')} a mais: com eles, o mês fica em R$ ${fmtPreco(mensalComAparelhos(r.produto, extras))}. A parcela é o que o cliente paga — confira se ela inclui os aparelhos.`
      : '';
    // o dia do vencimento: o que já vale, ou o do 1º pagamento (M71)
    const dia = r.contrato_dia || (aindaVale(r.assinatura_ate) ? Number(diaDoBanco(r.assinatura_ate).slice(8)) : null);
    // no teste, quem paga antes não perde os dias: o contrato começa no fim dele
    const fimDoTeste = aindaVale(r.teste_ate) ? Number(diaDoBanco(r.teste_ate).slice(8)) : null;
    const ok = await confirm({
      titulo: v === null ? 'Encerrar contrato' : (r.parcela_contrato ? 'Alterar parcela do contrato' : 'Registrar contrato parcelado'),
      mensagem: v === null
        ? `Encerrar o contrato de "${r.nome}"?\n\nEle deixa de ter os 10 dias de tolerância e os juros de atraso. Faça isso quando o contrato terminar ou for rescindido.`
        : `"${r.nome}" — parcela de R$ ${fmtPreco(v)} por mês, ${dia ? `todo dia ${dia}` : fimDoTeste ? `todo dia ${fimDoTeste}, quando o teste acaba, ou no dia do 1º pagamento, se for depois` : 'no dia em que ele fizer o 1º pagamento'}. Para combinar outro dia, use "Vencimento exato".\n\nCom isso: 10 dias de tolerância antes de suspender o acesso (cláusula 7ª) e juros de atraso calculados sobre esta parcela (cláusula 6ª).${avisoAparelhos}`,
      confirmar: v === null ? 'Encerrar' : 'Salvar',
      perigo: v === null,
    });
    if (!ok) return;
    await umaPorVez('parcela', async () => {
      const { error } = await supabase.rpc('definir_parcela_contrato', { p_restaurante: r.id, p_valor: v });
      if (error) { toast('Não salvou: ' + error.message, 'erro'); return; }
      setRestaurantes(prev => prev.map(x => (x.id === r.id ? { ...x, parcela_contrato: v, contrato_dia: v === null ? null : dia } : x)));
      recalcularCobranca({ ...r, parcela_contrato: v });
      setParcelaEdit(null);
      toast(v === null ? 'Contrato encerrado.' : `Contrato registrado: parcela de R$ ${fmtPreco(v)}.`, 'sucesso');
    });
  };

  const lancarEncargo = async (r, previa) => {
    const ok = await confirm({
      titulo: 'Cobrar juros de atraso',
      mensagem: `${r.nome} — ${plural(previa.dias, 'dia', 'dias')} de atraso\n\nMulta de 2%: R$ ${fmtPreco(previa.multa)}\nJuros de 1% ao mês: R$ ${fmtPreco(previa.juros)}\nTotal: R$ ${fmtPreco(previa.total)}\n\nO valor entra UMA vez no QR Code de pagamento deste cliente, somado à parcela, até o próximo pagamento registrado.`,
      confirmar: 'Cobrar',
    });
    if (!ok) return;
    const { data, error } = await supabase.rpc('lancar_encargo', { p_restaurante: r.id });
    if (error) { toast('Não lançou: ' + error.message, 'erro'); return; }
    setEncargos(prev => ({ ...prev, [r.id]: data }));
    toast(`Juros de R$ ${fmtPreco(data?.valor)} lançados no QR Code de ${r.nome}.`, 'sucesso');
  };

  const baixarEncargo = async (r, como) => {
    const quitar = como === 'pago';
    const valor = fmtPreco(encargos[r.id]?.valor);
    const ok = await confirm({
      titulo: quitar ? 'Juros pagos' : 'Dispensar juros',
      mensagem: quitar
        ? `Os juros de R$ ${valor} de "${r.nome}" foram pagos?`
        : `Perdoar os juros de R$ ${valor} de "${r.nome}"? Eles saem do QR Code do cliente.`,
      confirmar: quitar ? 'Foram pagos' : 'Dispensar',
      perigo: !quitar,
    });
    if (!ok) return;
    const { error } = await supabase.rpc(quitar ? 'quitar_encargo' : 'dispensar_encargo', { p_restaurante: r.id });
    if (error) { toast('Não baixou: ' + error.message, 'erro'); return; }
    setEncargos(prev => { const n = { ...prev }; delete n[r.id]; return n; });
    toast(quitar ? 'Juros marcados como pagos.' : 'Juros dispensados.', 'sucesso');
  };

  // ⚠️ CONTRATO PARCELADO: no QR quem manda é a parcela do contrato, não o
  // preço da tabela — e ela não muda sozinha. Dar uma vaga paga de aparelho
  // (M64) sem subir a parcela deixa o aparelho a mais sem cobrança. Por isso
  // o painel OFERECE o ajuste, e quem decide é a Aurum: o adicional pode ter
  // ficado fora do contrato. (Era o mesmo cuidado com as unidades da M46.)
  const oferecerAjusteParcela = async (r, delta, porque, condicao = `o aparelho a mais ${delta > 0 ? 'entra no' : 'estava no'} contrato`) => {
    const atual = Number(r.parcela_contrato) || 0;
    if (!atual || !delta) return;
    const novaParcela = Math.round((atual + delta) * 100) / 100;
    if (!(novaParcela > 0)) {
      toast(`A parcela do contrato continua R$ ${fmtPreco(atual)}. Se ela muda, corrija em Contrato.`, 'aviso', { duracao: 8000 });
      return;
    }
    const ok = await confirm({
      titulo: 'Parcela do contrato',
      mensagem: `Esta conta tem contrato parcelado de R$ ${fmtPreco(atual)}.

Atualizar a parcela para R$ ${fmtPreco(novaParcela)}, ${porque}? Faça isso se ${condicao}.`,
      confirmar: 'Atualizar parcela',
    });
    if (!ok) return;
    const { error: eP } = await supabase.rpc('definir_parcela_contrato', { p_restaurante: r.id, p_valor: novaParcela });
    if (eP) { toast('A parcela não foi atualizada: ' + eP.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => (x.id === r.id ? { ...x, parcela_contrato: novaParcela } : x)));
    recalcularCobranca({ ...r, parcela_contrato: novaParcela });
    toast(`Parcela atualizada para R$ ${fmtPreco(novaParcela)}.`, 'sucesso');
  };

  // ── Aparelhos conectados (M64, 24/11/2026) ──────────────────────
  // O Etiquetas inclui 3; o 4º aparelho mostra o Pix de R$ 20 e espera.
  // "Confirmar Pix" dá a vaga paga (aparelhos_extras + 1), põe o aparelho
  // para dentro e grava o pagamento no histórico — tudo no banco, numa
  // função só (confirmar_aparelho_extra).
  const trocarAparelhos = (rid, mudar) => setRestaurantes(prev => prev.map(x => (x.id === rid ? mudar(x) : x)));
  // ⚠️ O MÊS É O DO PIX DO CLIENTE (23/12/2026): com desconto ou contrato, a
  // pergunta anunciava o preço da tabela, que ninguém ia cobrar dele.
  const frasDoMes = (r, extras, produto = r.produto) => (Number(r.parcela_contrato) > 0
    ? `Esta conta paga a parcela do contrato (R$ ${fmtPreco(r.parcela_contrato)}/mês), que não muda sozinha: a seguir eu pergunto se ela muda.`
    : `O mês fica em R$ ${fmtPreco(mesDaConta({ ...r, produto, aparelhos_extras: extras }))} a partir da próxima cobrança.`);
  const confirmarAparelho = async (r, a) => {
    const extras = extrasDe(r) + 1;
    // o aviso do plano não guarda o valor: com o aparelho somado, o painel
    // passaria a sugerir R$ 20 a mais do que ele pagou
    const aviso = r.aviso_pagamento_em ? avisoDe(r) : null;
    const ok = await confirm({
      titulo: 'Confirmar o Pix do aparelho a mais',
      mensagem: `${r.nome} — ${a.nome || 'aparelho'}${a.pagador ? `, Pix de ${a.pagador}` : ''}.

Conferiu os R$ ${fmtPreco(ADICIONAL_APARELHO)} no extrato? O aparelho entra sozinho, o pagamento vai para o histórico, e a conta passa a pagar ${plural(extras, 'aparelho', 'aparelhos')} a mais. ${frasDoMes(r, extras)}${aviso && !aviso.aParte && !(Number(r.parcela_contrato) > 0)
        ? `\n\nEle também avisou a mensalidade, de ${brlAdmin(aviso.valor)}. Registre esse pagamento ANTES: depois de confirmar o aparelho, o valor sugerido sobe.` : ''}`,
      confirmar: 'Confirmar',
    });
    if (!ok) return;
    const feito = await umaPorVez('aparelho', async () => {
      if (await contaMudou(r, r, ['aparelhos_extras'], 'O aparelho já pode ter sido confirmado.')) return 'mudou';
      let { data, error } = await supabase.rpc('confirmar_aparelho_extra', { p_restaurante: r.id, p_aparelho: a.id, p_valor: ADICIONAL_APARELHO });
      // ⚠️ A RESPOSTA PODE TER SE PERDIDO NA VOLTA: se a conta já está com o
      // aparelho a mais, entrou, e a oferta dos meses que faltam tem de vir.
      if (error && ehFalhaDeRede(error)) {
        const { data: lida } = await supabase.from('restaurantes').select(FOTO_DA_CONTA).eq('id', r.id);
        if (lida?.[0] && extrasDe(lida[0]) === extras) { data = extras; error = null; }
      }
      if (error) { toast('Não confirmou: ' + (ehFalhaDeRede(error) ? 'o banco não respondeu. Espere um minuto e veja se o aparelho entrou.' : error.message), 'erro'); return 'mudou'; }
      trocarAparelhos(r.id, x => ({
        ...x, aparelhos_extras: Number(data) || extras,
        aparelhos: (x.aparelhos || []).map(y => (y.id === a.id ? { ...y, situacao: 'ativo', pedido_em: null, pagador: null } : y)),
      }));
      recalcularCobranca({ ...r, aparelhos_extras: Number(data) || extras });
      toast(`Confirmado: ${a.nome || 'o aparelho'} entra, e ${r.nome} paga ${plural(extras, 'aparelho', 'aparelhos')} a mais.`, 'sucesso');
      return 'sim';
    });
    if (feito === 'mudou') await atualizar();
    if (feito === 'sim') {
      await oferecerAjusteParcela(r, ADICIONAL_APARELHO, 'somando o aparelho a mais');
      await oferecerMesesDoAparelho(r, true);
    }
  };
  // ⚠️ APARELHO NO MEIO DE UM PLANO JÁ PAGO (24/12/2026, regra R2). O Pix que
  // libera é o 1º mês; no mensal o resto vem na próxima cobrança. Quem pagou o
  // ano só ia pagar o 2º mês no ano seguinte: onze meses que ninguém cobrava.
  // O painel faz a conta e OFERECE; quem decide é a Aurum.
  const oferecerMesesDoAparelho = async (r, primeiroPago) => {
    if (!faltaDoAparelho(r, [], { primeiroPago })) return;
    const { data, error } = await supabase.rpc('pagamentos_do_restaurante', { p_restaurante: r.id });
    if (error) {
      toast(`Não li os pagamentos de ${r.nome}. O plano vale até ${dataBR(r.assinatura_ate)}: veja se falta cobrar o aparelho até lá.`, 'aviso', { duracao: 9000 });
      return;
    }
    const falta = faltaDoAparelho(r, data, { primeiroPago });
    if (!falta) return;
    const motivos = [falta.desconto ? `os ${Math.round(falta.desconto * 100)}% do plano dele` : '', falta.valor < Math.round(falta.cheio * (1 - falta.desconto) * 100) / 100 ? 'o desconto combinado' : ''].filter(Boolean);
    const ok = await confirm({
      titulo: 'Cobrar o aparelho até o fim do plano?',
      mensagem: `O plano de "${r.nome}" vale até ${dataBR(r.assinatura_ate)}, e até lá nenhum Pix inclui este aparelho.\n\n${plural(falta.meses, 'mês', 'meses')} × ${brlAdmin(ADICIONAL_APARELHO)}${motivos.length ? `, com ${listaE(motivos)}` : ''}: ${brlAdmin(falta.valor)}.\n\nLançar como cobrança à parte? O cliente vê na hora, com o Pix.`,
      confirmar: 'Lançar', cancelar: 'Agora não',
    });
    if (!ok) return;
    const descricao = `Aparelho a mais: ${plural(falta.meses, 'mês', 'meses')}, até ${dataBR(r.assinatura_ate)}`;
    // não gravou: a conta feita fica no formulário, para tentar de novo
    if (await gravarAvulsa(r, descricao, falta.valor) === false) setAvulsaForm({ restId: r.id, descricao, valor: fmtPreco(falta.valor) });
  };
  const dispensarAparelho = async (r, a) => {
    const ok = await confirm({
      titulo: 'Dispensar o aviso',
      mensagem: `O Pix do aparelho a mais de ${r.nome} não caiu? O aviso sai daqui, e o aparelho continua esperando.`,
      confirmar: 'Dispensar',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('dispensar_pedido_de_aparelho', { p_aparelho: a.id });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    trocarAparelhos(r.id, x => ({ ...x, aparelhos: (x.aparelhos || []).map(y => (y.id === a.id ? { ...y, pedido_em: null, pagador: null } : y)) }));
    toast('Aviso dispensado.', 'sucesso');
  };
  const desconectarAparelho = async (r, a) => {
    const ok = await confirm({
      titulo: 'Desconectar aparelho',
      mensagem: `Tirar ${a.nome || 'este aparelho'} da conta de ${r.nome}? Ele volta para a tela de entrada, e a vaga fica livre.`,
      confirmar: 'Desconectar', perigo: true,
    });
    if (!ok) return;
    const { error } = await supabase.rpc('remover_aparelho', { p_id: a.id });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    trocarAparelhos(r.id, x => ({ ...x, aparelhos: (x.aparelhos || []).filter(y => y.id !== a.id) }));
    toast('Aparelho desconectado.', 'sucesso');
  };
  // Ajuste à mão: o cliente deixou de usar o aparelho a mais, ou cortesia.
  // ⚠️ Baixar não derruba ninguém: vale para os próximos que entrarem.
  const mudarExtras = async (r, n) => {
    if (n < 0 || n > 50) return;
    const ok = await confirm({
      titulo: 'Aparelhos a mais pagos',
      mensagem: `${r.nome}: ${plural(n, 'aparelho', 'aparelhos')} a mais. ${frasDoMes(r, n)}${n < extrasDe(r) ? '\n\nQuem já está conectado continua; a vaga some quando um aparelho sair.' : ''}`,
      confirmar: 'Salvar',
    });
    if (!ok) return;
    const feito = await umaPorVez('aparelho', async () => {
      const { error } = await supabase.rpc('definir_aparelhos_extras', { p_restaurante: r.id, p_extras: n });
      if (error) { toast('Erro: ' + error.message, 'erro'); return false; }
      trocarAparelhos(r.id, x => ({ ...x, aparelhos_extras: n }));
      recalcularCobranca({ ...r, aparelhos_extras: n });
      toast(`${r.nome}: ${plural(n, 'aparelho', 'aparelhos')} a mais.`, 'sucesso');
      return true;
    });
    if (feito) {
      await oferecerAjusteParcela(r, (n - extrasDe(r)) * ADICIONAL_APARELHO, n > extrasDe(r) ? 'somando o aparelho a mais' : 'tirando o aparelho a mais');
      if (n > extrasDe(r)) await oferecerMesesDoAparelho(r, false);
    }
  };

  // ── Desconto combinado e cobrança à parte (M54) ─────────────────
  const relerAvulsas = async (r) => {
    const { data: avs, error } = await supabase.rpc('cobrancas_avulsas_admin');
    if (error || !avs) setFaltou(prev => [...new Set([...prev, 'as cobranças à parte'])]);
    else setAvulsas(prev => ({ ...prev, [r.id]: avs.filter(a => a.restaurante_id === r.id) }));
  };
  const gravarAvulsa = (r, descricao, valor) => umaPorVez('avulsa', async () => {
    const { data, error } = await supabase.rpc('lancar_cobranca_avulsa', { p_restaurante: r.id, p_descricao: descricao, p_valor: valor });
    if (error || !data) {
      if (ehFalhaDeRede(error)) {
        await relerAvulsas(r);
        toast('O banco não respondeu. Veja se a cobrança apareceu na lista antes de lançar de novo.', 'erro', { duracao: 9000 });
      } else toast('Não lançou: ' + (error?.message || 'sem resposta'), 'erro');
      return false;
    }
    setAvulsas(prev => ({ ...prev, [r.id]: [...(prev[r.id] || []), data] }));
    toast('Cobrança à parte lançada: o cliente vê em Planos e pagamento, com o Pix.', 'sucesso');
    return true;
  });
  const lancarAvulsa = async (r) => {
    const f = avulsaForm;
    const descricao = (f?.descricao || '').trim();
    if (!descricao) { toast('Descreva a cobrança: o cliente lê esse texto.', 'aviso'); return; }
    const { valor, erro: valorErrado } = lerDinheiro(f.valor, 'o valor da cobrança');
    if (valorErrado) { toast(valorErrado, 'aviso'); return; }
    // ⚠️ PERGUNTA ANTES (22/12/2026): vai direto para a tela do cliente, com o
    // Pix pronto. Aqui o valor aparece por extenso antes de sair.
    const ok = await confirm({
      titulo: 'Lançar cobrança à parte',
      mensagem: `${r.nome}\n\n${descricao}\nValor: ${brlAdmin(valor)}\n\nO cliente vê na hora, com o Pix deste valor.`,
      confirmar: 'Lançar',
    });
    if (!ok) return;
    if (await gravarAvulsa(r, descricao, valor)) setAvulsaForm(null);
  };

  // O Pix avisado não caiu (M71): o aviso sai da fila, e a cobrança (ou a
  // parcela da impressora) volta a aparecer em aberto para o cliente.
  const pixNaoCaiu = async (r, id, texto, por) => {
    const ok = await confirm({
      titulo: 'O Pix não caiu?',
      mensagem: `${r.nome}${por ? ` (${por})` : ''} avisou que pagou: ${texto}.\n\nO aviso sai da fila, e a cobrança volta a aparecer em aberto para ele.`,
      confirmar: 'Não caiu',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('limpar_aviso_a_parte', { p_id: id });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    const semAviso = (lista) => ({ ...lista, [r.id]: (lista[r.id] || []).map(x => (x.id === id ? { ...x, avisado_em: null, avisado_por: null } : x)) });
    setAvulsas(semAviso);
    setImpressoras(semAviso);
    toast('Aviso dispensado.', 'sucesso');
  };

  // ⚠️ O "recebi" da cobrança à parte não apaga o aviso no banco (só o registro
  // da mensalidade apaga), e ele ficava na fila depois de resolvido. Confere
  // antes se ainda é o MESMO aviso: o painel não se atualiza sozinho, e o
  // cliente pode ter pago o plano e avisado de novo nesse meio-tempo.
  const encerrarAvisoAParte = async (r) => {
    const { data } = await supabase.from('restaurantes')
      .select('aviso_pagamento_em, aviso_pagamento_plano, aviso_pagamento_nome').eq('id', r.id);
    let aviso = data?.[0];
    if (!aviso) return; // sem resposta: o aviso fica, e o "dispensar" resolve
    if (aviso.aviso_pagamento_em === r.aviso_pagamento_em) {
      const { error } = await supabase.rpc('limpar_aviso_pagamento', { p_restaurante: r.id });
      if (error) return;
      aviso = { aviso_pagamento_em: null, aviso_pagamento_plano: null, aviso_pagamento_nome: null };
    }
    setRestaurantes(prev => prev.map(x => (x.id === r.id ? { ...x, ...aviso } : x)));
  };

  const baixarAvulsa = async (r, a, pago) => {
    if (!pago && a.avisado_em) { toast(`${a.avisado_por || 'O cliente'} avisou o Pix desta cobrança. Toque em "recebi" ou "não caiu" antes.`, 'aviso', { duracao: 8000 }); return; }
    const ok = await confirm({
      titulo: pago ? 'Cobrança recebida' : 'Dispensar cobrança',
      // ⚠️ O saldo da impressora tirou as parcelas do Pix: dispensar a cobrança
      // não as traz de volta, e a impressora ficava sem ninguém cobrar.
      mensagem: `${a.descricao} — R$ ${fmtPreco(a.valor)}\n\n${pago ? 'Marcar como paga?' : 'O cliente deixa de ver esta cobrança.'}${!pago && /^Saldo da impressora/i.test(a.descricao || '')
        ? '\n\nAs parcelas da impressora NÃO voltam para o Pix. Se ele vai continuar pagando, venda a impressora de novo com as parcelas que faltam.' : ''}`,
      confirmar: pago ? 'Recebi' : 'Dispensar', perigo: !pago,
    });
    if (!ok) return;
    const { error } = await supabase.rpc('baixar_cobranca_avulsa', { p_id: a.id, p_pago: pago });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setAvulsas(prev => ({ ...prev, [r.id]: (prev[r.id] || []).filter(x => x.id !== a.id) }));
    toast(pago ? 'Cobrança marcada como paga: está em Pagamentos.' : 'Cobrança dispensada.', 'sucesso');
    if (pago && pagamentos?.id === r.id) carregarPagamentos(r);
    // com outra cobrança à parte ainda aberta, o aviso pode ser dela: fica
    const temOutra = (avulsas[r.id] || []).some(x => x.id !== a.id);
    if (pago && !temOutra && r.aviso_pagamento_em && avisoDe(r).aParte) await encerrarAvisoAParte(r);
  };

  // ── Impressora parcelada (M60) ──────────────────────────────────────
  const ROTULO_FORMA_IMP = { mensal: 'mensal', semestral: 'semestral', anual: 'anual' };
  const daForma = (f) => ({ forma: f, parcelas: String(IMPRESSORA_PARCELADA[f].parcelas), valor: fmtPreco(IMPRESSORA_PARCELADA[f].valor) });
  // ⚠️ PIX PRÓPRIO JÁ VEM MARCADO quando o plano não vai pedir a parcela tão
  // cedo (24/12/2026, regra R11): quem pagou o ano só veria a 1ª parcela no ano
  // seguinte, e a cortesia, que não paga plano, nunca. Com contrato há Pix todo mês.
  const planoNaoPedeLogo = (r) => (r.regime || 'pagante') !== 'pagante'
    || (!(Number(r.parcela_contrato) > 0) && aindaVale(r.assinatura_ate) && diasAte(r.assinatura_ate) > 45);
  // A lista nova na tela E no formulário de pagamento que estiver aberto.
  const guardarImpressoras = (r, mudar) => {
    setImpressoras(prev => ({ ...prev, [r.id]: mudar(prev[r.id] || []) }));
    recalcularCobranca(r, { impressoras: mudar(impressoras[r.id] || []) });
  };
  // ⚠️ PIX AVISADO SE RESOLVE ANTES (24/12/2026). Cobrar o saldo, remover ou
  // trocar a cobrança apagava da fila o Pix que o cliente já tinha feito, e ele
  // era cobrado de novo. O banco recusa também.
  const temPixAvisado = (r, i, doPlano = true) => {
    if (i.pix_proprio && i.avisado_em && impressoraEmPagamento(i)) {
      toast(`${i.avisado_por || 'O cliente'} avisou o Pix da parcela ${i.parcelas_pagas + 1}. Toque em "recebi a parcela" ou "não caiu" antes.`, 'aviso', { duracao: 8000 });
      return true;
    }
    if (doPlano && r.aviso_pagamento_em && !avisoDe(r).aParte) {
      toast(`Ele avisou o pagamento do plano, de ${brlAdmin(avisoDe(r).valor)}. Registre ou dispense esse aviso antes: a mudança altera o valor esperado.`, 'aviso', { duracao: 8000 });
      return true;
    }
    return false;
  };
  const abrirVendaImpressora = (r) => {
    const proprio = planoNaoPedeLogo(r);
    setImpForm({ restId: r.id, ...daForma((!proprio && formaTravada(impressoras[r.id])) || 'mensal'), proprio, inicio: '', unidade: '', obs: '' });
  };
  // junto do plano, a forma tem de ser a da impressora que ele já está pagando
  const marcarPixProprio = (r, proprio) => setImpForm(v => {
    const travada = !proprio && formaTravada(impressoras[r.id]);
    return { ...v, proprio, ...(travada && travada !== v.forma ? daForma(travada) : {}) };
  });
  const venderImpressora = async (r) => {
    const f = impForm;
    const parcelas = parseInt(f?.parcelas, 10);
    if (!(parcelas >= 1 && parcelas <= 24)) { toast('Confira as parcelas (1 a 24).', 'aviso'); return; }
    const { valor, erro: valorErrado } = lerDinheiro(f.valor, 'o valor da parcela');
    if (valorErrado) { toast(valorErrado, 'aviso'); return; }
    // ⚠️ DIZ QUANDO O DINHEIRO ENTRA (23/12/2026): a parcela vai junto do plano.
    // Quem pagou o ano adiantado só vê o próximo Pix quando ele acabar, e a
    // Aurum contava com R$ 60 por mês que ninguém ia pedir.
    const contrato = Number(r.parcela_contrato) > 0;
    const inicio = f.inicio || hoje();
    const pagoAte = aindaVale(r.assinatura_ate) ? r.assinatura_ate : null;
    const nasDatas = `A 1ª parcela vence em ${dataBR(inicio)}${parcelas > 1 ? ` e as outras ${{ mensal: 'de mês em mês', semestral: 'de 6 em 6 meses', anual: 'de ano em ano' }[f.forma]}` : ''}`;
    const quandoEntra = f.proprio ? `${nasDatas}, cada uma com o Pix dela, em Planos e pagamento. O plano dele não muda.`
      : contrato && f.forma !== 'mensal' ? `${nasDatas}, na parcela do contrato mais perto dessa data.`
      : (parcelas === 1 ? 'A parcela entra no próximo pagamento do cliente' : `Uma parcela entra em cada um dos próximos ${parcelas} pagamentos do cliente`)
        + (f.inicio > hoje() ? `, a partir de ${dataBR(f.inicio)}` : '')
        + (pagoAte ? `. O plano dele está pago até ${dataBR(pagoAte)}` : '') + '.'
        + (planoNaoPedeLogo(r) ? ' Para receber antes, marque "Pix próprio".' : '');
    const travaPlano = contrato || f.proprio ? '' : `\n\nEnquanto a impressora estiver sendo paga, o plano dele fica no ${ROTULO_FORMA_IMP[f.forma]}.`;
    const ok = await confirm({
      titulo: 'Vender impressora',
      mensagem: `${r.nome}\n\n${parcelas} × R$ ${fmtPreco(valor)} (${ROTULO_FORMA_IMP[f.forma]}) = R$ ${fmtPreco(parcelas * valor)}.\n\n${quandoEntra}${travaPlano}`,
      confirmar: 'Vender',
    });
    if (!ok) return;
    await umaPorVez('impressora', async () => {
      const { data, error } = await supabase.rpc('adicionar_impressora', {
        p_restaurante: r.id, p_forma: f.forma, p_parcelas: parcelas, p_valor_parcela: valor,
        p_inicio: inicio, p_unidade: f.unidade || null, p_observacao: f.obs || null, p_pix_proprio: !!f.proprio,
      });
      if (error || !data) { toast('Não lançou: ' + (error?.message || 'sem resposta'), 'erro'); return; }
      guardarImpressoras(r, l => [...l, data]);
      setImpForm(null);
      toast(f.proprio ? `Impressora lançada: a 1ª parcela aparece para o cliente ${inicio > hoje() ? `em ${dataBR(inicio)}` : 'agora'}, com o Pix dela.`
        : f.inicio > hoje() ? `Impressora lançada: a parcela entra no Pix a partir de ${dataBR(f.inicio)}.` : 'Impressora lançada: a parcela entra no próximo Pix do cliente.', 'sucesso');
    });
  };
  const trocarImpressora = (r, data) => guardarImpressoras(r, l => l.map(x => (x.id === data.id ? data : x)));
  const receberParcelaImpressora = async (r, i) => {
    const numero = i.parcelas_pagas + 1;
    const ok = await confirm({
      titulo: 'Parcela da impressora recebida',
      mensagem: `${r.nome}\n\nParcela ${numero} de ${i.parcelas}: ${brlAdmin(i.valor_parcela)}.${i.avisado_em && diaDoBanco(i.avisado_em) !== hoje() ? ` Pix de ${dataBR(i.avisado_em)}.` : ''}\n\nEla vai para o histórico de pagamentos${numero === i.parcelas ? ', e a impressora fica quitada: é do cliente' : ''}. A data de acesso não muda.`,
      confirmar: 'Recebi',
    });
    if (!ok) return;
    await umaPorVez('impressora', async () => {
      const { data, error } = await supabase.rpc('receber_parcela_impressora', { p_id: i.id, p_numero: numero });
      if (error || !data) {
        // a parcela pode já ter entrado (resposta perdida, ou outro aparelho): relê
        const { data: novas } = await supabase.rpc('impressoras_admin');
        if (novas) guardarImpressoras(r, () => novas.filter(x => x.restaurante_id === r.id));
        carregarPagamentos(r);
        toast('Não registrou: ' + (ehFalhaDeRede(error) ? 'o banco não respondeu. Confira em Pagamentos se entrou, antes de tentar de novo.' : error?.message || 'sem resposta'), 'erro', { duracao: 8000 });
        return;
      }
      trocarImpressora(r, data);
      if (pagamentos?.id === r.id) carregarPagamentos(r);
      toast(`Parcela ${numero} de ${i.parcelas} registrada.`, 'sucesso');
    });
  };
  const mudarPixProprio = async (r, i) => {
    const proprio = !i.pix_proprio;
    if (temPixAvisado(r, i)) return;
    const solta = !(Number(r.parcela_contrato) > 0) && !formaTravada((impressoras[r.id] || []).filter(x => x.id !== i.id));
    const ok = await confirm({
      titulo: proprio ? 'Dar Pix próprio à parcela' : 'Pôr a parcela junto do plano',
      mensagem: proprio
        ? `${r.nome}\n\nA parcela sai do Pix do plano e ganha o dela, com vencimento em ${dataBR(vencimentoDaParcela(i))}.${solta ? ` O plano dele deixa de ficar preso no ${ROTULO_FORMA_IMP[i.forma]}.` : ''}`
        : `${r.nome}\n\nA parcela volta para o Pix do plano${Number(r.parcela_contrato) > 0 ? '' : `, que fica no ${ROTULO_FORMA_IMP[i.forma]} até ela ser quitada`}.${aindaVale(r.assinatura_ate) ? ` O próximo é em ${dataBR(r.assinatura_ate)}.` : ''}`,
      confirmar: proprio ? 'Dar Pix próprio' : 'Pôr no plano',
    });
    if (!ok) return;
    const { data, error } = await supabase.rpc('definir_pix_proprio', { p_id: i.id, p_sim: proprio });
    if (error || !data) { toast('Não mudou: ' + (error?.message || 'sem resposta'), 'erro'); return; }
    trocarImpressora(r, data);
    toast(proprio ? 'A parcela agora tem Pix próprio.' : 'A parcela voltou para o Pix do plano.', 'sucesso');
  };
  const cobrarSaldoImpressora = async (r, i) => {
    if (temPixAvisado(r, i)) return;
    const saldo = saldoDaImpressora(i);
    const ok = await confirm({
      titulo: 'Cobrar o saldo da impressora',
      mensagem: `${r.nome}\n\nFalta pagar ${plural(i.parcelas - i.parcelas_pagas, 'parcela', 'parcelas')} de R$ ${fmtPreco(i.valor_parcela)}: R$ ${fmtPreco(saldo)}.\n\nO saldo vira uma cobrança à parte no Pix do cliente, e a parcela deixa de entrar no plano. Use quando ele cancelar antes de quitar (conforme o contrato).`,
      confirmar: 'Cobrar o saldo', perigo: true,
    });
    if (!ok) return;
    const { error } = await supabase.rpc('cobrar_saldo_impressora', { p_id: i.id });
    if (error) { toast('Não cobrou: ' + error.message, 'erro'); return; }
    guardarImpressoras(r, l => l.map(x => (x.id === i.id ? { ...x, saldo_cobrado_em: new Date().toISOString() } : x)));
    // a cobrança à parte nova aparece na lista do cartão
    await relerAvulsas(r);
    toast(`Saldo de R$ ${fmtPreco(saldo)} lançado como cobrança à parte.`, 'sucesso');
  };
  const corrigirParcelasImpressora = async (r, i) => {
    if (temPixAvisado(r, i, false)) return;
    const pagas = parseInt(impCorrige?.pagas, 10);
    if (!(pagas >= 0 && pagas <= i.parcelas)) { toast(`Digite de 0 a ${i.parcelas}.`, 'aviso'); return; }
    const { data, error } = await supabase.rpc('corrigir_parcelas_impressora', { p_id: i.id, p_pagas: pagas });
    if (error || !data) { toast('Não corrigiu: ' + (error?.message || 'sem resposta'), 'erro'); return; }
    trocarImpressora(r, data);
    setImpCorrige(null);
    toast('Parcelas corrigidas.', 'sucesso');
  };
  const removerImpressora = async (r, i) => {
    if (temPixAvisado(r, i, impressoraEmPagamento(i))) return;
    const ok = await confirm({
      titulo: 'Remover impressora',
      mensagem: `Tirar a impressora de "${r.nome}"? Use só para lançamento feito por engano: a parcela sai do Pix do cliente.`,
      confirmar: 'Remover', perigo: true,
    });
    if (!ok) return;
    const { error } = await supabase.rpc('remover_impressora', { p_id: i.id });
    if (error) { toast('Não removeu: ' + error.message, 'erro'); return; }
    guardarImpressoras(r, l => l.filter(x => x.id !== i.id));
    toast('Impressora removida.', 'sucesso');
  };

  const salvarDesconto = async (r, remover = false) => {
    const f = descontoForm;
    let valor = null;
    if (!remover) {
      const percentual = f.tipo === 'percentual';
      const lido = lerDinheiro(percentual ? String(f.valor).replace('%', '') : f.valor, 'o valor do desconto');
      if (lido.erro) { toast(lido.erro, 'aviso'); return; }
      valor = lido.valor;
      if (percentual && valor > 90) { toast('O desconto em percentual vai até 90%.', 'aviso'); return; }
      // o motivo guardado não veio: salvar agora apagaria (como nas notas)
      if (faltou.includes('as notas internas')) { toast('O motivo guardado não carregou. Toque em "Tentar de novo", no alto da tela, antes de salvar o desconto.', 'aviso', { duracao: 8000 }); return; }
      // ⚠️ PERGUNTA ANTES (22/12/2026), já com o mês calculado: "30.00" lido
      // como R$ 3.000 zerava todos os planos na tela do cliente.
      const novo = { tipo: f.tipo, valor, ate: f.ate || null };
      const ok = await confirm({
        titulo: 'Salvar desconto',
        mensagem: `${r.nome}\n\nDesconto de ${rotuloDesconto(novo)}${f.ate ? ` até ${dataBR(f.ate)}` : ', sem data para acabar'}.\n\n`
          + (Number(r.parcela_contrato) > 0
            ? `Esta conta paga a parcela do contrato (${brlAdmin(r.parcela_contrato)}), e o desconto não muda esse valor.`
            : `O mês fica em ${brlAdmin(mensalCombinado(r.produto, extrasDe(r), novo))} (preço cheio: ${brlAdmin(mensalComAparelhos(r.produto, extrasDe(r)))}), e o cliente vê na hora.`),
        confirmar: 'Salvar',
      });
      if (!ok) return;
    }
    await umaPorVez('desconto', async () => {
      const { data, error } = await supabase.rpc('definir_desconto', {
        p_restaurante: r.id, p_tipo: remover ? null : f.tipo, p_valor: valor,
        p_ate: remover ? null : (f.ate || null), p_motivo: remover ? null : (f.motivo || null),
      });
      if (error || !data) { toast('Não salvou: ' + (error?.message || 'sem resposta'), 'erro'); return; }
      setRestaurantes(prev => prev.map(x => (x.id === r.id ? { ...x,
        desconto_tipo: data.desconto_tipo, desconto_valor: data.desconto_valor,
        desconto_ate: data.desconto_ate } : x)));
      setMotivos(prev => ({ ...prev, [r.id]: { ...prev[r.id], desconto: remover ? '' : (f.motivo || '').trim() } }));
      recalcularCobranca({ ...r, ...data });
      setDescontoForm(null);
      toast(remover ? 'Desconto removido.' : 'Desconto salvo: o cliente já vê os preços com ele.', 'sucesso');
    });
  };

  const carregarPagamentos = async (r) => {
    setPagamentos({ id: r.id, itens: [], carregando: true, erro: '' });
    const { data, error } = await supabase.rpc('pagamentos_do_restaurante', { p_restaurante: r.id });
    setPagamentos({ id: r.id, itens: data || [], carregando: false, erro: textoDoErro(error) });
  };
  const alternarPagamentos = (r) =>
    pagamentos?.id === r.id ? setPagamentos(null) : carregarPagamentos(r);

  // ⚠️ O MOTIVO É OBRIGATÓRIO fora de 'pagante' — a função no banco também
  // exige. Cortesia sem motivo escrito é a conta que, seis meses depois,
  // ninguém lembra por que não paga e ninguém tem coragem de voltar a cobrar.
  const salvarRegime = async (r) => {
    const e = regimeEdit;
    if (!e) return;
    if (e.regime !== 'pagante' && !e.motivo.trim()) { toast('Escreva o motivo.', 'aviso'); return; }
    const { error } = await supabase.rpc('definir_regime', {
      p_restaurante: r.id, p_regime: e.regime,
      p_motivo: e.motivo || null,
      p_ate: e.ate ? new Date(`${e.ate}T23:59:59`).toISOString() : null,
    });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? {
      ...x, regime: e.regime,
      cortesia_ate: e.regime === 'pagante' || !e.ate ? null : new Date(`${e.ate}T23:59:59`).toISOString(),
    } : x));
    setMotivos(prev => ({ ...prev, [r.id]: { ...prev[r.id], regime: e.regime === 'pagante' ? '' : e.motivo.trim() } }));
    setRegimeEdit(null);
    toast(e.regime === 'pagante' ? 'Voltou a ser conta paga.' : `Agora é conta de ${e.regime}.`, 'sucesso');
  };

  const dispensarAviso = (r) => umaPorVez('aviso', async () => {
    if (await contaMudou(r, r, ['aviso_pagamento_em'], 'Veja o aviso que está valendo.')) return;
    const { error } = await supabase.rpc('limpar_aviso_pagamento', { p_restaurante: r.id });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? { ...x, aviso_pagamento_em: null, aviso_pagamento_plano: null } : x));
    toast('Aviso dispensado.', 'sucesso');
  });

  // Upgrade/downgrade comercial. É a troca de UMA coluna: nada é copiado,
  // movido ou apagado, porque o plano Etiquetas grava nas mesmas chaves que o
  // app completo lê. O texto do confirm diz isso ao dono na hora de decidir —
  // "downgrade apaga os dados?" é a primeira dúvida que aparece.
  // ⚠️ O TESTE AGORA É DADO, NÃO GANHO (M41). Antes qualquer cadastro entrava
  // sozinho por 14 dias; hoje é esta data que abre a porta. `null` fecha.
  const darTeste = async (r, dias) => {
    const ate = dias === null ? null : daquiADias(dias);
    // ⚠️ UM TOQUE ERRADO ENCURTAVA O TESTE sem aviso (28/09/2026): 7 dias num
    // cliente com teste até o fim do mês substituía o prazo na hora.
    if (ate && r.teste_ate && new Date(ate) < new Date(r.teste_ate)) {
      const ok = await confirm({
        titulo: 'Encurtar o teste?',
        mensagem: `"${r.nome}" tem teste até ${dataBR(r.teste_ate)}. Com ${plural(dias, 'dia', 'dias')}, passa a acabar em ${dataBR(ate)}.`,
        confirmar: 'Encurtar', perigo: true,
      });
      if (!ok) return;
    }
    const { data, error } = await supabase.rpc('definir_teste', { p_restaurante: r.id, p_ate: ate });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? { ...x, teste_ate: ate && (data || ate) } : x));
    toast(ate ? `${r.nome}: teste liberado por ${plural(dias, 'dia', 'dias')}, até ${dataBR(ate)}.` : `${r.nome}: teste zerado.`, 'sucesso');
  };

  // ⚠️ DIAS À ESCOLHA (pedido do dono, 15/09/2026): o painel só oferecia 7, 14
  // e 30, e cada venda combina um prazo — "10 dias até a impressora chegar",
  // "45 dias de piloto". O teto de 365 barra o zero a mais digitado sem querer.
  const lerDias = (r, campo) => {
    const n = parseInt(diasLivres[r.id]?.[campo], 10);
    if (!(n >= 1 && n <= 365)) { toast('Digite de 1 a 365 dias.', 'aviso'); return null; }
    setDiasLivres(v => ({ ...v, [r.id]: { ...v[r.id], [campo]: '' } }));
    return n;
  };

  // ⚠️ "ZERAR" TIRA A DATA DO TESTE, e o efeito depende do resto da conta —
  // por isso a confirmação diz qual é. ⚠️ Quem responde é a MESMA régua do app
  // (23/12/2026): a cortesia que já acabou contava como acesso, e a pergunta
  // dizia "continua com acesso" para quem ia ficar de fora.
  const zerarTeste = async (r) => {
    const semOutraCobertura = !statusRestaurante({ ...r, teste_ate: null }, Date.now()).ok;
    const ok = await confirm({
      titulo: 'Zerar teste grátis',
      mensagem: `Zerar o teste de "${r.nome}"?\n\nO teste acaba agora.`
        + (semOutraCobertura
          ? ' Como a conta não tem assinatura em dia nem cortesia valendo, o cliente perde o acesso na hora.'
          : ' A conta continua com acesso pela assinatura ou cortesia que já tem.')
        + '\n\nDá para liberar um teste novo depois, com os dias que quiser.',
      confirmar: 'Zerar teste',
      perigo: semOutraCobertura,
    });
    if (ok) darTeste(r, null);
  };

  // ⚠️ EMPRESTAR UM PLANO, sem mexer no que a conta PAGA. O `produto` continua
  // sendo a base da cobrança; o emprestado é só o que ela vê. Quando a data
  // passa, o app volta sozinho — e o que ela lançou no plano emprestado fica
  // guardado, porque os dois produtos gravam nas mesmas chaves.
  const emprestarPlano = async (r, produto, dias) => {
    const ate = produto === null ? null : daquiADias(dias);
    const { error } = await supabase.rpc('definir_produto_teste', {
      p_restaurante: r.id, p_produto: produto, p_ate: ate,
    });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id
      ? { ...x, produto_teste: produto, produto_teste_ate: ate } : x));
    toast(produto
      ? `${r.nome} vai ver o ${produtoDe(produto).label} por ${plural(dias, 'dia', 'dias')}.`
      : `${r.nome}: empréstimo encerrado — voltou para o plano dela.`, 'sucesso');
  };

  const mudarProduto = async (r, novo) => {
    const atual = r.produto || 'completo';
    if (novo === atual) return;
    const paraEtiquetas = novo === 'etiquetas';
    // o valor do mês muda junto (com os aparelhos a mais pagos, M64)
    const extras = extrasDe(r);
    const mes = frasDoMes(r, extras, novo) + (extras ? ` A conta tem ${plural(extras, 'aparelho', 'aparelhos')} a mais.` : '');
    const ok = await confirm({
      titulo: paraEtiquetas ? 'Mudar para Aurum Etiquetas' : 'Mudar para Aurum Cozinha Pro',
      mensagem: paraEtiquetas
        ? `"${r.nome}" passa a ver só as telas de etiqueta. ${mes}\n\nNENHUM dado é apagado: o estoque, as compras e o histórico continuam no banco e reaparecem inteiros se você voltar para o plano completo.`
        : `"${r.nome}" passa a ver o app inteiro. ${mes}\n\nOs itens e as etiquetas que ele já cadastrou continuam onde estão — aparecem na Cozinha de Produção.`,
      confirmar: paraEtiquetas ? 'Mudar para Etiquetas' : 'Mudar para Cozinha Pro',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('definir_produto', { p_restaurante: r.id, p_produto: novo });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? { ...x, produto: novo } : x));
    recalcularCobranca({ ...r, produto: novo });
    toast(`"${r.nome}" agora é ${paraEtiquetas ? 'Aurum Etiquetas' : 'Aurum Cozinha Pro'}.`, 'sucesso');
    await oferecerAjusteParcela(r, mensalComAparelhos(novo, extras) - mensalComAparelhos(atual, extras), 'pela diferença de preço entre os planos', 'o contrato muda junto com o plano');
  };

  // ⚠️ RENOMEAR É COISA DA AURUM, não do cliente. O nome sai IMPRESSO no
  // rodapé de toda etiqueta e identifica o estabelecimento no contrato e na
  // cobrança — cliente trocando sozinho gera confusão, inclusive suporte
  // procurando alguém que "sumiu" porque virou outro nome. O cliente PEDE pela
  // aba de feedback (tipo 'pedido'); quem muda é aqui.
  //
  // ⚠️ Passa por RPC (M29) porque `restaurantes` não tem policy de escrita, de
  // propósito: a mesma linha guarda produto, assinatura e bloqueio. Liberar
  // UPDATE "só do nome" deixaria o cliente trocar o próprio plano.
  const salvarNome = async (r) => {
    const novo = (renomeando?.valor || '').trim();
    if (!novo || novo === r.nome) { setRenomeando(null); return; }
    const { data, error } = await supabase.rpc('definir_nome_restaurante', { p_restaurante: r.id, p_nome: novo });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? { ...x, nome: data || novo } : x));
    setRenomeando(null);
    toast(`Agora se chama "${data || novo}".`, 'sucesso');
  };

  // ⚠️ A VENDA ACONTECE NO WHATSAPP, e o cadastro na tela de entrada assume o
  // contrário: que o cliente se cadastra sozinho. Fechar negócio e responder
  // "agora entra no site e preenche" é perder a pessoa na porta. Aqui a conta
  // sai pronta, com plano e dias de teste já no lugar.
  //
  // ⚠️ NINGUÉM ESCOLHE SENHA AQUI, mas desde 10/09/2026 a Aurum VÊ a sorteada:
  // o dono monta a conta, entra, deixa pronta e entrega; o cliente troca em
  // Administração → Trocar minha senha. Sem e-mail — o porquê, e o que se
  // perdeu com isso, estão no cabeçalho de supabase/functions/restaurante.
  // Fala com a edge function `restaurante`. A função relê no banco quem está
  // chamando e não confia em nada daqui — tela não é trava.
  const chamarRestaurante = async (corpo) => {
    const { data: sess } = await supabase.auth.getSession();
    const jwt = sess?.session?.access_token;
    if (!jwt) return { erro: 'Sua sessão expirou. Entre de novo.' };
    try {
      const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/restaurante`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      });
      const dados = await r.json().catch(() => ({}));
      if (!r.ok) return { erro: dados?.erro || 'Não consegui falar com o servidor.' };
      return dados;
    } catch {
      // internet ou servidor fora do ar? o app confere (utils/conexao.js)
      return { erro: await textoDaFalhaDeRede() };
    }
  };

  // ⚠️ TROCAR O E-MAIL DA CONTA DONA, a pedido do cliente. O login e a
  // recuperação de senha leem o e-mail da conta de acesso na hora, então mudam
  // junto sem mais nada — ver o cabeçalho da ação 'email' na função
  // `restaurante`, onde moram as travas de verdade.
  //
  // ⚠️ DIGITADO DUAS VEZES, porque não sai link de confirmação: um e-mail
  // errado aqui só apareceria no dia em que o dono precisasse recuperar a
  // senha — e aí ele não teria como.
  const trocarEmail = async (r, u) => {
    const novo = (trocaEmail?.email || '').trim().toLowerCase();
    const rep = (trocaEmail?.repetir || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(novo)) { toast('E-mail inválido.', 'aviso'); return; }
    if (novo !== rep) { toast('Os dois e-mails não são iguais.', 'aviso'); return; }
    const ok = await confirm({
      titulo: 'Trocar o e-mail da conta',
      mensagem: `De: ${u.email}
Para: ${novo}

O login e a recuperação de senha passam a usar o e-mail novo. A senha continua a mesma, e nenhum e-mail é enviado.`,
      confirmar: 'Trocar e-mail',
    });
    if (!ok) return;
    setSalvandoEmail(true);
    const resp = await chamarRestaurante({ acao: 'email', usuarioId: u.id, email: novo });
    setSalvandoEmail(false);
    if (resp?.erro) { toast(resp.erro, 'erro'); return; }
    const final = resp.email || novo;
    setTrocaEmail(null);
    setRestaurantes(prev => prev.map(x => (x.id !== r.id ? x : {
      ...x, usuarios: (x.usuarios || []).map(y => (y.id === u.id ? { ...y, email: final } : y)),
    })));
    toast(`E-mail de "${r.nome}" trocado para ${final}.`, 'sucesso', { duracao: 8000 });
  };

  // ⚠️ APAGAR DE VERDADE, e é isto que os Termos prometem em até 4 dias úteis
  // (cláusula 15). Três redes antes do estrago:
  //   1. baixa uma cópia dos dados ANTES — é a prova de que a conta existiu, e
  //      a única coisa que resta se o pedido tiver vindo errado;
  //   2. exige digitar o nome do restaurante, conferido NO BANCO (M38), não
  //      aqui — errou uma letra, não apaga;
  //   3. a exclusão deixa uma lápide em `admin_exclusoes`, sem chave
  //      estrangeira, para sobreviver ao restaurante que descreve.
  const apagarRestaurante = async (r) => {
    // ⚠️ A DÍVIDA APARECE ANTES (24/12/2026, regra R7): apagada a conta, a
    // cobrança em aberto e o saldo da impressora sumiam junto, sem ninguém ver.
    const semVer = faltou.filter(x => [...ENTRAM_NO_VALOR, 'as cobranças à parte'].includes(x));
    if (semVer.length) {
      toast(`Não carreguei ${listaE(semVer)}, e não dá para saber o que ele deve. Toque em "Tentar de novo", no alto da tela, antes de apagar.`, 'aviso', { duracao: 9000 });
      return;
    }
    const divida = dividaDaConta({ ...contasDe(r), avulsas: avulsas[r.id], conta: r });
    const digitado = window.prompt(
      `APAGAR DEFINITIVAMENTE "${r.nome}"?\n\n`
      + (divida.total > 0 ? `ATENÇÃO: falta receber ${brlAdmin(divida.total)} (${divida.linhas.map(l => `${l.texto}: ${brlAdmin(l.valor)}`).join('; ')}).\n\n` : '')
      + 'Some tudo: itens, lançamentos, etiquetas, histórico, feedback, o login '
      + 'e os aparelhos. Não tem desfazer.\n\n'
      + 'Fica só o financeiro (datas e valores), em "Contas apagadas".\n\n'
      + 'Uma cópia dos dados será baixada antes.\n\n'
      + 'Para confirmar, digite o nome do restaurante:',
    );
    if (digitado === null) return;
    if (digitado.trim() !== r.nome.trim()) {
      toast('O nome não confere. Nada foi apagado.', 'aviso');
      return;
    }

    // A cópia primeiro. Se não der para baixar, não apaga: sair sem cópia é o
    // único erro desta tela que não tem conserto.
    const copiaOk = await baixarCopiaDoCliente(r, digitado);
    if (!copiaOk) { toast('Não consegui baixar a cópia. Nada foi apagado.', 'erro'); return; }

    const resp = await chamarRestaurante({ acao: 'apagar', id: r.id, confirmacao: digitado });
    if (resp?.erro) { toast(resp.erro, 'erro'); return; }

    setRestaurantes(prev => prev.filter(x => x.id !== r.id));
    setAberto('');
    setApagadas(n => n + 1);
    const sobra = resp.sobraram?.length
      ? ` ${plural(resp.sobraram.length, 'login não saiu', 'logins não saíram')}: me avise.`
      : '';
    toast(`"${r.nome}" apagado. ${plural(resp.usuariosApagados || 0, 'login removido', 'logins removidos')}.${sobra}`,
      sobra ? 'aviso' : 'sucesso', { duracao: 9000 });
  };

  // Baixa TUDO que o banco tem daquele restaurante, num arquivo só.
  // ⚠️ Sem a autorização de suporte, de propósito: quem pediu para sair não vai
  // autorizar nada. O banco confere o nome digitado, abre a leitura por 15
  // minutos e grava a cópia no histórico do cliente e no nosso (M69).
  const baixarCopiaDoCliente = async (r, digitado) => {
    try {
      const { error: recusa } = await supabase.rpc('abrir_copia_para_apagar', { p_restaurante: r.id, p_confirmacao: digitado });
      if (recusa) throw recusa;
      // ⚠️ EM PÁGINAS: sem isto a cópia parava nos 1.000 primeiros lançamentos
      // (limite do Supabase) — e é a cópia que se guarda ANTES DE APAGAR a
      // conta. Meia cópia não pode passar por inteira: erro em qualquer página
      // cai no catch e o painel avisa.
      const [docs, regs] = await Promise.all([
        buscarTodas(() => supabase.from('documentos').select('chave, dados').eq('restaurante_id', r.id).order('chave')),
        buscarTodas(() => supabase.from('registros').select('*').eq('restaurante_id', r.id).order('id')),
      ]);
      if (docs.error || regs.error) throw docs.error || regs.error;
      const pacote = {
        aviso: 'Cópia gerada pela Aurum antes de apagar a conta. Guarde este arquivo.',
        restaurante: r, geradoEm: new Date().toISOString(),
        aceiteDosTermos: aceites[r.id] || null,
        documentos: docs.data || [], registros: regs.data || [],
      };
      const blob = new Blob([JSON.stringify(pacote, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aurum-copia-${normalizar(r.nome) || r.id}-${hoje()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      return true;
    } catch { return false; }
    finally { supabase.rpc('sair_do_suporte', { p_restaurante: r.id }).then(() => {}, () => {}); }
  };

  const abrirConta = async () => {
    const f = novaConta;
    if (!f) return;
    const { data: sess } = await supabase.auth.getSession();
    const jwt = sess?.session?.access_token;
    if (!jwt) { toast('Sua sessão expirou. Entre de novo.', 'erro'); return; }

    setCriandoConta(true);
    // Quem abre a conta é a função do servidor: ela relê no banco quem
    // está chamando e não confia em nada daqui. Tela não é trava.
    let resp;
    try {
      const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/restaurante`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(f),
      });
      resp = await r.json().catch(() => ({}));
      if (!r.ok) resp = { erro: resp?.erro || 'Não consegui falar com o servidor.' };
    } catch {
      resp = { erro: await textoDaFalhaDeRede() };
    }
    if (resp?.erro) { setCriandoConta(false); toast(resp.erro, 'erro'); return; }

    setCriandoConta(false);
    setNovaConta(null);
    // ⚠️ A SENHA APARECE AQUI, UMA VEZ, e nenhum e-mail sai (pedido do dono,
    // 10/09/2026): ele entra na conta, deixa pronta e entrega; o cliente troca
    // a senha depois, em Administração. Ela não é guardada em lugar nenhum —
    // fechou o cartão sem anotar, o caminho é o "nova senha" do restaurante.
    if (resp?.senha) {
      setContaCriada({ nomeRestaurante: f.nomeRestaurante, email: f.email, senha: resp.senha });
    } else {
      // Função antiga ainda publicada (não devolve senha): cai no link, como era.
      const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}`;
      const { error: eLink } = await supabase.auth.resetPasswordForEmail(f.email, { redirectTo });
      toast(eLink
        ? `"${f.nomeRestaurante}" criado, mas o link de senha não saiu (${eLink.message}). Reenvie por "nova senha".`
        : `"${f.nomeRestaurante}" criado. O link de senha foi para ${f.email}.`,
        eLink ? 'aviso' : 'sucesso', { duracao: 9000 });
    }
    await carregar();
  };

  const copiarAcesso = async () => {
    if (!contaCriada) return;
    const texto = [
      `Aurum — acesso de ${contaCriada.nomeRestaurante}`,
      `Endereço: ${window.location.origin}${import.meta.env.BASE_URL}`,
      `E-mail: ${contaCriada.email}`,
      `Senha: ${contaCriada.senha}`,
      'No primeiro acesso, o app pede para você criar a sua senha.',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(texto);
      toast('Acesso copiado.', 'sucesso');
    } catch {
      toast('Não consegui copiar — selecione a senha e copie à mão.', 'aviso');
    }
  };

  // ⚠️ O PAINEL RESPONDIA "o que há com ESTE cliente" e nada de "o que eu
  // preciso fazer HOJE". O aviso de pagamento ficava dentro do cartão de cada
  // restaurante, e o cartão começa fechado — para saber quem avisou era abrir
  // um por um. Com dez clientes já é ruim; com trinta ninguém faz.
  //
  // ⚠️ NÃO PRECISOU DE MIGRAÇÃO: as três colunas do aviso já vinham na consulta
  // que o painel faz desde a M13. Era só ninguém estar olhando para elas juntas.
  const fila = useMemo(
    // eslint-disable-next-line react-hooks/purity -- a fila é do AGORA; recalcular a cada render é o desejado
    () => filaDoPainel(restaurantes, Date.now(), feedbacks, { avulsas, impressoras }), [restaurantes, feedbacks, avulsas, impressoras]);

  // ⚠️ RECEITA ESTIMADA, e a palavra importa: sai do preço do plano de cada
  // conta ativa, não de pagamento registrado — porque pagamento registrado não
  // existe ainda (nada guarda que houve pagamento; ver a auditoria, seção H).
  // Chamar isto de "receita" sem o "estimada" seria dar um número de balanço a
  // partir de um chute educado.
  const numeros = useMemo(
    // eslint-disable-next-line react-hooks/purity -- idem: teste que venceu sai da conta sozinho
    () => numerosDoPainel(restaurantes, Date.now()), [restaurantes]);

  // Leva ao restaurante do aviso: abre o cartão e rola até ele. Sem o scroll,
  // com a lista longa o cartão abre fora da tela e parece que nada aconteceu.
  // ⚠️ `lista` ('avulsas' ou 'impressoras'): o Pix avisado é de lá, e quem
  // resolve é o "recebi" dela. Sem a lista, vai ao topo do cartão, onde está o aviso.
  const irAoRestaurante = (id, lista = '') => {
    setSituacao('todos');   // senão o filtro ativo pode estar escondendo justo ele
    setSoEmUso(false);
    setBusca('');
    setAberto(id);
    // No quadro seguinte: o cartão precisa existir aberto antes de rolar.
    requestAnimationFrame(() => {
      const alvo = (lista && document.getElementById(`${lista}-${id}`)) || document.getElementById(`rest-${id}`);
      alvo?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  // Feedback não tem cartão próprio para abrir — mora todo na seção de
  // feedback. A fila leva até lá, com a aba certa já aberta.
  const irAoFeedback = () => {
    setAbaFb('abertos');
    requestAnimationFrame(() => {
      document.getElementById('bloco-feedback')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  // ⚠️ `useMemo` e não filtro solto no JSX: a lista roda a cada tecla digitada
  // e cada linha faz normalize/replace em quatro campos.
  const visiveis = useMemo(() => {
    // eslint-disable-next-line react-hooks/purity -- o filtro "vencidos" depende da hora
    const agora = Date.now();
    const t = normalizar(busca);
    // ⚠️ Situação e busca se SOMAM: "vencidos" + "jaboatao" é pergunta legítima.
    return restaurantes.filter(r => passaNoFiltro(r, situacao, agora)
      && (!soEmUso || (Number(presenca[r.id]?.agora) || 0) > 0)
      && (!t
      || normalizar(r.nome).includes(t)
      || normalizar(r.cidade).includes(t)
      || normalizar(r.uf).includes(t)
      || normalizar(r.cnpj).includes(t)));
  }, [restaurantes, busca, situacao, soEmUso, presenca]);

  // ⚠️ O CANAL ERA DE MÃO ÚNICA: o cliente escrevia, a gente lia e marcava
  // "resolvido", e ele nunca ficava sabendo de nada. Do lado dele o botão
  // Ajuda parecia um buraco — escreveu, sumiu. A resposta volta pelo mesmo
  // lugar e ele vê um aviso quando chega.
  const responder = (fb) => {
    const txt = (respondendo?.texto || '').trim();
    if (!txt) { toast('Escreva a resposta.', 'aviso'); return undefined; }
    return umaPorVez('mensagem', async () => {
      if (await clienteEscreveu(fb, respondendo.falas ?? falasDoCliente(fb))) return;
      const { error } = await supabase.rpc('responder_feedback', { p_id: fb.id, p_resposta: txt });
      if (error) { toast('Erro: ' + error.message, 'erro'); return; }
      setRespondendo(null);
      toast('Resposta enviada ao cliente.', 'sucesso');
      carregarFeedback();
    });
  };

  // ⚠️ CAMPO EM BRANCO NÃO APAGA. A função no banco trata null como "não
  // mexer" — corrigir só a cidade não pode limpar o CNPJ de quem já tinha.
  const salvarCadastro = async (r) => {
    const c = editandoCadastro;
    if (!c) return;
    const { error } = await supabase.rpc('definir_cadastro_restaurante', {
      p_restaurante: r.id,
      p_cnpj: c.cnpj || null, p_whatsapp: c.whatsapp || null,
      p_cidade: c.cidade || null, p_uf: c.uf || null,
    });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? {
      ...x,
      cnpj: (c.cnpj || '').replace(/[^0-9]/g, '') || x.cnpj,
      whatsapp: (c.whatsapp || '').trim() || x.whatsapp,
      cidade: (c.cidade || '').trim() || x.cidade,
      uf: (c.uf || '').trim().toUpperCase() || x.uf,
    } : x));
    setEditandoCadastro(null);
    toast('Cadastro atualizado.', 'sucesso');
  };

  // ⚠️ MARCA DE ONDE VEIO. Sair da demonstração chama o mesmo logout de sempre,
  // que zera a sessão em memória — mas a sessão do Supabase continua viva. Sem
  // esta marca, quem entrou pelo painel caía na tela de login com a conta ainda
  // logada por baixo: um beco. Com ela, o Layout recarrega a página ao sair e o
  // app volta sozinho para o painel.
  const verDemo = (produto) => {
    try { sessionStorage.setItem('aurum_demo_do_painel', '1'); } catch { /* sem storage */ }
    entrarDemo(produto);
    navigate('/');
  };

  // O banco confere a autorização de novo e grava a entrada antes de abrir
  const [entrando, setEntrando] = useState('');
  const entrarNaCasa = async (r) => {
    setEntrando(r.id);
    const recusa = await verComoRestaurante(r.id, r.nome, r.produto);
    setEntrando('');
    if (recusa) { toast(`Não entrou: ${recusa}`, 'erro', { duracao: 8000 }); atualizarRef.current?.(); return; }
    navigate('/');
  };

  const carregarHistorico = async (r) => {
    setHistorico({ id: r.id, itens: [], carregando: true, erro: '' });
    const { data, error } = await supabase.rpc('historico_restaurante', { p_restaurante: r.id });
    setHistorico({ id: r.id, itens: data || [], carregando: false, erro: textoDoErro(error) });
  };
  const alternarHistorico = (r) =>
    historico?.id === r.id ? setHistorico(null) : carregarHistorico(r);

  // ⚠️ NÚMEROS, NUNCA CONTEÚDO (M36). Serve para saber se a conta está viva
  // antes de ligar oferecendo renovação, e para separar "não usa" de "não
  // conseguiu usar" — que pedem conversas opostas. Ver o que o cliente tem
  // dentro continua sendo o modo suporte, que ele autoriza e fica na trilha.
  const carregarUso = async (r) => {
    setUso({ id: r.id, dados: null, carregando: true, erro: '' });
    const { data, error } = await supabase.rpc('uso_do_restaurante', { p_restaurante: r.id });
    setUso({ id: r.id, dados: Array.isArray(data) ? data[0] : data, carregando: false, erro: textoDoErro(error) });
  };
  const alternarUso = (r) => uso?.id === r.id ? setUso(null) : carregarUso(r);

  // ⚠️ O QUE A AURUM FEZ NESTA CONTA (M39). A trilha da M25 registra a entrada
  // em modo suporte; isto registra o resto — liberar dias, trocar plano,
  // renomear, corrigir CNPJ, apagar feedback, restaurar documento. Sem isso,
  // "vocês mexeram no meu cadastro" não tinha resposta, nem para o cliente nem
  // para nós mesmos seis meses depois.
  const carregarLog = async (r) => {
    setLog({ id: r.id, itens: [], carregando: true, erro: '' });
    const { data, error } = await supabase.rpc('log_admin', { p_restaurante: r.id, p_limite: 50 });
    setLog({ id: r.id, itens: data || [], carregando: false, erro: textoDoErro(error) });
  };
  const alternarLog = (r) => log?.id === r.id ? setLog(null) : carregarLog(r);

  // ⚠️ MANDA O LINK, NÃO DEFINE A SENHA. Digitar uma senha para o cliente
  // significaria eu conhecer a senha dele — e depois ditar por telefone, que é
  // onde ela vaza. O link vai para a caixa DELE e só ele escolhe a nova.
  //
  // É a saída para o caso que a M35 criou de propósito: recuperar exige e-mail
  // + CNPJ, e quem não tem o CNPJ à mão fica preso. Aqui o dono já foi
  // identificado por outro caminho (falou com a gente), então basta o botão.
  const mandarLinkSenha = async (r, u) => {
    const ok = await confirm({
      titulo: 'Enviar link de nova senha',
      mensagem: `Vai um e-mail para ${u.email} com o link para escolher uma senha nova.

A senha atual continua valendo até ele usar o link. Você não vê nem escolhe a senha.`,
      confirmar: 'Enviar link',
    });
    if (!ok) return;
    setEnviandoSenha(u.id);
    const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}`;
    const { error } = await supabase.auth.resetPasswordForEmail(u.email, { redirectTo });
    setEnviandoSenha('');
    if (error) { toast('Não saiu: ' + error.message, 'erro'); return; }
    toast(`Link enviado para ${u.email}.`, 'sucesso');
  };

  // ⚠️ CONFIRMAÇÃO COM O NOME DO DOCUMENTO E A DATA. Restaurar é sobrescrever
  // o que o cliente tem AGORA; a versão atual vai para o histórico antes (a
  // função no banco garante isso), mas quem clica precisa saber o que está
  // trocando por quê. "Tem certeza?" sozinho não informa nada.
  // ⚠️ É MEXER NA CONTA DELE: pede a autorização de "Ver e editar" (M69), e o
  // cliente vê a devolução no histórico. Quem barra é o banco.
  const restaurar = async (r, h) => {
    const ok = await confirm({
      titulo: 'Devolver esta versão?',
      mensagem: `${r.nome}: ${nomeDoc(h.chave)} volta ao que era em ${dataHoraBR(h.criado_em)}.

O que está lá agora é guardado antes, então dá para desfazer. Os aparelhos do cliente recarregam sozinhos.`,
      confirmar: 'Restaurar',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('restaurar_documento', { p_hist: h.id });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    toast('Versão restaurada. O cliente já recebe ao abrir o app.', 'sucesso', { duracao: 6000 });
    carregarHistorico(r); // a versão que estava lá virou mais uma linha do histórico
  };

  // ⚠️ PERGUNTA ANTES, sempre. Apagar leva a conversa junto e não tem volta —
  // e o botão fica ao lado de "marcar resolvido", que é inofensivo. Um toque
  // errado no tablet não pode custar o histórico de um cliente.
  const apagarFeedback = async (fb) => {
    const ok = await confirm({
      titulo: 'Apagar este feedback?',
      mensagem: `De "${fb.restaurante_nome || '—'}". A conversa some junto e não dá para recuperar.\n\nSe é só para tirar da frente, use Marcar resolvido.`,
      perigo: true, confirmar: 'Apagar',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('apagar_feedback', { p_id: fb.id });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setFeedbacks(prev => prev.filter(f => f.id !== fb.id));
    toast('Feedback apagado.', 'sucesso');
  };

  const alternarBloqueio = async (r) => {
    const bloquear = !r.bloqueado;
    const ok = await confirm({
      titulo: bloquear ? 'Suspender conta' : 'Reativar conta',
      mensagem: bloquear
        ? `Suspender o acesso de "${r.nome}"? Ninguém do restaurante consegue entrar até você reativar. Nenhum dado é apagado.`
        : `Reativar o acesso de "${r.nome}"?`,
      perigo: bloquear,
      confirmar: bloquear ? 'Suspender' : 'Reativar',
    });
    if (!ok) return;
    const { error } = await supabase.rpc('definir_bloqueio', { p_restaurante: r.id, p_bloqueado: bloquear });
    if (error) { toast('Erro: ' + error.message, 'erro'); return; }
    setRestaurantes(prev => prev.map(x => x.id === r.id ? { ...x, bloqueado: bloquear } : x));
    toast(bloquear ? `"${r.nome}" suspenso.` : `"${r.nome}" reativado.`, 'sucesso');
  };

  const salvarNotas = async (r) => {
    if (faltou.includes('as notas internas')) { toast('As notas não carregaram: salvar agora apagaria a que está guardada. Toque em "Tentar de novo", no alto da tela.', 'aviso', { duracao: 8000 }); return; }
    const { error } = await supabase.rpc('salvar_notas_admin', { p_restaurante: r.id, p_notas: notasLocal[r.id] || '' });
    if (error) { toast('Erro ao salvar notas: ' + error.message, 'erro'); return; }
    toast('Notas salvas (só você vê).', 'sucesso');
  };

  if (!sessao?.eSuperAdmin) {
    return (
      <Layout title="Admin" area="admin">
        <div className="bg-white rounded-xl p-8 text-center">
          <span className="inline-flex mb-2 text-red-700" aria-hidden="true"><Icon name="cadeado" size={28} /></span>
          <p className="text-sm font-semibold text-gray-700">Acesso restrito</p>
          <p className="text-xs text-gray-600 mt-1">Esta página é exclusiva para administradores.</p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout title="Admin — Visão geral" area="admin">
      <div className="space-y-4">
        {/* Cabeçalho */}
        <div className="bg-polo-navy rounded-xl p-4 text-polo-gold">
          <p className="font-bold text-sm">Painel super-admin</p>
          {/* (O aviso "ative as duas etapas" saiu em 22/12/2026: desde a M51 só
              se chega aqui com elas.) */}
          <p className="text-xs text-white/80 mt-0.5 break-words">Logado como {sessao.email}</p>
        </div>

        {/* ⚠️ O QUE NÃO CARREGOU, COM NOME (23/12/2026): a tela seguia sem dizer
            nada, e o valor a conferir saía sem a parcela da impressora. */}
        {!carregando && (erro || faltou.length > 0) && (
          <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-2">
            <p className="text-sm font-bold text-red-700">{erro ? 'Não consegui carregar as contas' : `Não carregou: ${faltou.join(', ')}`}</p>
            <p className="text-xs text-red-700">
              {erro || (faltou.some(x => ENTRAM_NO_VALOR.includes(x)) ? 'Os valores a conferir podem estar incompletos.' : 'O resto do painel está certo.')}
            </p>
            <button onClick={() => { carregar(); if (erro) carregarFeedback(); }} className="text-xs font-bold text-red-700 border border-red-300 rounded-lg px-3 min-h-11 bg-white">Tentar de novo</button>
          </div>
        )}

        {/* ══ A FILA DO DIA ══════════════════════════════════════════
            ⚠️ VEM ANTES DE TUDO, e some sozinha quando está vazia. É a única
            parte do painel que responde "o que eu preciso fazer agora": o
            resto responde "o que há com este cliente", e para isso é preciso
            já saber em qual cliente olhar. */}
        {!carregando && fila.length > 0 && (
          <div className="bg-white border-2 border-polo-gold rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-polo-gold/15 border-b border-polo-gold/30">
              <p className="text-sm font-bold text-polo-navy">
                {fila.length === 1 ? '1 coisa para hoje' : `${fila.length} coisas para hoje`}
              </p>
            </div>
            <div className="divide-y divide-gray-100">
              {fila.map(({ r, tipo, quando, feedback, aparelho, cobranca }) => {
                const aviso = tipo === 'aviso' ? cobranca || avisoDe(r) : null;
                const quem = cobranca ? cobranca.quem : r.aviso_pagamento_nome;
                return (
                  <button key={`${tipo}-${feedback?.id || aparelho?.id || cobranca?.id || r.id}`}
                    onClick={() => (tipo === 'feedback' ? irAoFeedback() : irAoRestaurante(r.id, cobranca?.de || (aviso?.aParte ? 'avulsas' : '')))}
                    className="w-full text-left px-4 py-2.5 flex items-center justify-between gap-3
                               active:bg-gray-50">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-polo-navy truncate">{r.nome}</span>
                      <span className="block text-xs text-gray-600">
                        {aviso && <>
                          Avisou pagamento — {aviso.texto}
                          {quem ? ` por ${quem}` : ''}
                          {' · '}{dataBRHora(cobranca ? quando : r.aviso_pagamento_em)}
                        </>}
                        {/* ⚠️ Mostra o COMEÇO DA MENSAGEM, não só "tem feedback".
                            Ler a primeira linha aqui é o que deixa decidir se
                            responde agora ou depois, sem abrir nada. */}
                        {tipo === 'feedback' && <>
                          {resumoDoFeedback(feedback).rotulo} — {resumoDoFeedback(feedback).texto || 'sem texto'}
                        </>}
                        {tipo === 'novo' && <>Cadastro novo, falta liberar · {dataBRHora(r.created_at)}</>}
                        {tipo === 'aparelho' && <>
                          Pagou o aparelho a mais{aparelho?.pagador ? ` — ${aparelho.pagador}` : ''}
                          {' · '}{dataBRHora(aparelho?.pedido_em)}
                        </>}
                        {tipo === 'teste' && <>Teste acabando: {plural(statusRestaurante(r).diasRestantes, 'dia', 'dias')}</>}
                        {tipo === 'vencido' && <>Sem acesso desde {dataBR(new Date(quando).toISOString())}</>}
                        {tipo === 'atraso' && <>
                          Contrato em atraso há {plural(statusRestaurante(r).diasAtraso, 'dia', 'dias')}
                          {encargos[r.id] ? ' — juros já lançados' : ' — cobrar juros'}
                        </>}
                      </span>
                    </span>
                    {/* O valor já calculado poupa a conta de cabeça na hora de
                        conferir o Pix — é o número que tem que bater no extrato.
                        ⚠️ A MESMA conta do "Registrar pagamento" e do QR do
                        cliente (parcela do contrato, aparelhos, juros): aqui era
                        só o preço da tabela, e com contrato não batia. Aviso de
                        cobrança à parte não tem valor de plano: quem diz quanto
                        era é a lista aonde o toque leva. */}
                    {aviso && !aviso.aParte && (
                      <span className="text-xs font-bold text-polo-navy flex-shrink-0 tabular-nums">{brlAdmin(aviso.valor)}</span>
                    )}
                    {tipo === 'aparelho' && (
                      <span className="text-xs font-bold text-polo-navy flex-shrink-0 tabular-nums">{brlAdmin(ADICIONAL_APARELHO)}</span>
                    )}
                    <span aria-hidden="true" className="text-gray-400 text-lg leading-none flex-shrink-0">›</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ══ OS ERROS DOS APARELHOS (M50) ═══════════════════════════════
            Tela que trava no cliente chega aqui sozinha — antes só o aparelho
            dele sabia. Fechado por padrão: a fila do dia vem antes. */}
        {!carregando && <ErrosDosAparelhos restaurantes={restaurantes} />}

        {/* ══ OS NÚMEROS ═════════════════════════════════════════════ */}
        {!carregando && restaurantes.length > 0 && (
          <div className="bg-white border border-gray-100 rounded-xl px-4 py-3">
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-y-2 gap-x-3">
              {SITUACOES.map(([k, rotulo]) => (
                <button key={k} onClick={() => setSituacao(situacao === k ? 'todos' : k)} aria-pressed={situacao === k}
                  className={`text-left rounded-lg px-2 py-1 -mx-2 ${situacao === k ? 'bg-polo-beige' : ''}`}>
                  <span className={`block text-xl font-bold tabular-nums ${COR_DA_SITUACAO[k]}`}>{numeros[k]}</span>
                  <span className="block text-xs text-gray-600">{rotulo}</span>
                </button>
              ))}
            </div>
            {/* ⚠️ "ESTIMADA" NÃO É MODÉSTIA. Este número sai do PREÇO do plano de
                cada conta ativa, não de pagamento registrado — nada no sistema
                guarda que houve pagamento (ver a seção H da auditoria). Chamar
                de "receita" seria dar número de balanço a partir de estimativa. */}
            <p className="text-xs text-gray-600 mt-2.5 pt-2.5 border-t border-gray-100">
              Receita mensal <strong>estimada</strong>: <strong className="text-polo-navy">{brlAdmin(numeros.mrr)}</strong>
              <span className="text-gray-500"> — pelo plano das contas ativas, não por pagamento registrado.</span>
            </p>
          </div>
        )}

        {/* ⚠️ VER O APP COMO O CLIENTE VÊ, sem ter cozinha própria. Esta conta
            não escolhe mais estoque ao entrar — o painel é a tela dela — mas
            quem vende e quem dá suporte precisa abrir o app de vez em quando
            para conferir como está a entrada. A demonstração serve: dados de
            exemplo, nada é salvo, e o "Sair da demo" traz de volta para cá.
            Modo suporte é outra coisa: aquele abre a conta REAL de um cliente,
            e depende de ele autorizar. */}
        <div className="bg-white border border-gray-100 rounded-xl p-4">
          <p className="text-sm font-bold text-polo-navy">Ver o app como o cliente vê</p>
          <p className="text-xs text-gray-600 mt-0.5 mb-2.5">
            Abre a demonstração com dados de exemplo. Nada é salvo e você volta para o painel ao sair.
          </p>
          <div className="flex flex-wrap gap-2">
            {[['etiquetas', 'Aurum Etiquetas'], ['completo', 'Cozinha Pro (em teste)']].map(([id, l]) => (
              <button key={id} onClick={() => verDemo(id)}
                className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-3 min-h-11">
                {l}
              </button>
            ))}
          </div>
        </div>

        {/* Feedback dos clientes (bug/sugestão)
            SEMPRE renderizado. Antes era `feedbacks.length > 0 && ...`: lista
            vazia e RPC quebrada produziam a MESMA tela (o bloco sumia inteiro),
            então não havia como distinguir "ninguém mandou nada" de "a consulta
            falhou". Agora cada situação tem o seu texto. */}
        {(() => {
          const naAba = (id) => feedbacks.filter(f => abaDoFeedback(f) === id);
          const abertos = naAba('abertos').length;
          // `open` também quando só há resolvidos: senão o bloco aparece fechado
          // e parece vazio para quem já respondeu tudo.
          return (
            <details id="bloco-feedback" className="bg-white border border-gray-100 rounded-xl overflow-hidden" open={abertos > 0 || !!erroFeedback}>
              <summary className="cursor-pointer px-4 py-3 flex items-center justify-between">
                <span className="text-sm font-bold text-polo-navy">Feedback dos clientes</span>
                {erroFeedback
                  ? <span className="text-xs font-bold text-white bg-red-600 rounded-full px-2 py-0.5">erro</span>
                  : abertos > 0
                    ? <span className="text-xs font-bold text-white bg-red-600 rounded-full px-2 py-0.5">{plural(abertos, 'novo', 'novos')}</span>
                    : <span className="text-xs font-semibold text-gray-600">{feedbacks.length || 'nenhum'}</span>}
              </summary>

              {carregandoFeedback && (
                <p className="px-4 py-3 text-xs text-gray-600 animate-pulse">Carregando feedback…</p>
              )}

              {!carregandoFeedback && erroFeedback && (
                <div className="px-4 py-3 bg-red-50 border-t border-red-100">
                  <p className="text-xs font-bold text-red-700">Não consegui carregar o feedback</p>
                  <p className="text-xs text-red-600 mt-0.5">{erroFeedback}</p>
                  <p className="text-xs text-red-600 mt-1">
                    Se a mensagem falar em função inexistente, falta rodar a migração 15 no Supabase.
                  </p>
                  <button onClick={carregarFeedback}
                    className="mt-2 text-xs font-bold text-red-700 border border-red-200 rounded-lg px-2.5 min-h-11">
                    Tentar de novo
                  </button>
                </div>
              )}

              {!carregandoFeedback && !erroFeedback && feedbacks.length === 0 && (
                <p className="px-4 py-3 text-xs text-gray-500 border-t border-gray-50">
                  Nenhum cliente enviou feedback ainda. O botão fica no topo do app deles.
                </p>
              )}

              {/* ⚠️ TRÊS SITUAÇÕES, TRÊS ABAS. A lista corrida misturava o que
                  ainda precisa de resposta com o que já foi resolvido meses
                  atrás — e o que precisa de atenção some no meio. "Respondidos"
                  é a fila de espera: já falamos, o cliente ainda não encerrou. */}
              <div className="flex gap-1.5 px-4 py-2 border-t border-gray-50">
                {[['abertos', 'Precisam de resposta'], ['respondidos', 'Aguardando o cliente'], ['resolvidos', 'Resolvidos']]
                  .map(([id, l]) => (
                    <button key={id} onClick={() => setAbaFb(id)} aria-pressed={abaFb === id}
                      className={`flex-1 text-xs font-semibold min-h-11 rounded-lg
                        ${abaFb === id ? 'bg-polo-navy text-polo-gold' : 'text-gray-600 bg-gray-50'}`}>
                      {l} ({naAba(id).length})
                    </button>
                  ))}
              </div>

              <div className="divide-y divide-gray-50">
                {naAba(abaFb).map(fb => {
                  const d = fb.dados || {};
                  const linhas = fb.tipo === 'bug'
                    ? [['Onde', d.onde], ['Esperava', d.esperava], ['Aconteceu', d.aconteceu], ['Repetir', d.repetir]]
                    : fb.tipo === 'pedido'
                      ? [['Pedido', d.pedido], ['Hoje é', d.de], ['Deve ficar', d.para], ['Motivo', d.motivo],
                         ['Plano', d.plano]]
                      : [['Quer', d.ideia], ['Por quê', d.porque]];
                  return (
                    <div key={fb.id} className={`px-4 py-3 ${fb.status === 'resolvido' ? 'opacity-50' : ''}`}>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-xs font-bold">
                          {resumoDoFeedback(fb).rotulo}
                        </span>
                        <span className="text-xs text-gray-600">{dataBR(fb.created_at)}</span>
                      </div>
                      <p className="text-xs text-gray-600 mb-1.5">
                        {fb.restaurante_nome || '—'} · {fb.usuario_nome || '?'}{fb.contexto ? ` · ${fb.contexto}` : ''}
                      </p>
                      <div className="text-xs text-gray-700 space-y-0.5">
                        {linhas.filter(([, v]) => v && v.trim()).map(([k, v]) => (
                          <p key={k}><span className="font-semibold text-gray-500">{k}:</span> {v}</p>
                        ))}
                      </div>
                      {/* ⚠️ A CONVERSA INTEIRA, não só a última resposta. O
                          cliente agora responde de volta; mostrar apenas o que
                          a Aurum escreveu esconderia justamente o que ele disse
                          depois — e a decisão de reabrir ou encerrar depende
                          disso. */}
                      {Array.isArray(fb.mensagens) && fb.mensagens.length > 0 && (
                        <div className="mt-2 space-y-1.5">
                          {fb.mensagens.map((m, i) => (
                            <div key={i} className={`rounded-lg px-2.5 py-2 ${m.de === 'aurum' ? 'bg-polo-beige' : 'bg-gray-100'}`}>
                              <p className="text-xs font-bold text-polo-navy">
                                {m.de === 'aurum' ? 'Aurum' : 'Cliente'}
                                {m.de === 'aurum' && i === fb.mensagens.length - 1 && (
                                  /* Saber se o cliente LEU muda o que fazer: sem
                                     leitura, cobrar pelo WhatsApp; com leitura,
                                     o silêncio é resposta. */
                                  <span className="ml-1 font-semibold text-gray-600">
                                    {fb.resposta_lida ? '· lida' : '· não lida'}
                                  </span>
                                )}
                              </p>
                              <p className="text-xs text-gray-700 whitespace-pre-wrap mt-0.5">{m.texto}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {respondendo?.id === fb.id ? (
                        <div className="mt-2 space-y-2">
                          <textarea rows={3} autoFocus value={respondendo.texto} maxLength={4000}
                            aria-label="Resposta ao cliente"
                            onChange={e => setRespondendo(v => ({ ...v, id: fb.id, texto: e.target.value }))}
                            placeholder="O cliente lê isto dentro do app, em Ajuda → Conversa."
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-xs text-gray-900" />
                          <div className="flex gap-2">
                            <button onClick={() => responder(fb)} disabled={!!gravando}
                              className="text-xs font-bold bg-polo-navy text-polo-gold rounded-lg px-3 min-h-11 disabled:opacity-50">Enviar resposta</button>
                            <button onClick={() => setRespondendo(null)}
                              className="min-h-11 text-xs text-gray-600 px-2">Cancelar</button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2 mt-2">
                          {/* ⚠️ PEDIDO DE PLANOS E PAGAMENTO (27/09/2026): vem com
                              os dados prontos. ("Criar esta unidade" saiu com as
                              unidades em 24/11/2026: cada CNPJ é uma conta.) */}
                          {fb.status !== 'resolvido' && d.tipoPedido === 'impressora' && fb.restaurante_id && (
                            <button onClick={() => {
                              const r = restaurantes.find(x => x.id === fb.restaurante_id);
                              if (!r) { toast('Cliente não encontrado na lista.', 'erro'); return; }
                              irAoRestaurante(r.id);
                              abrirVendaImpressora(r, IMPRESSORA_PARCELADA[d.forma] ? d.forma : 'mensal');
                            }}
                              className="text-xs font-bold bg-polo-navy text-polo-gold rounded-lg px-2.5 min-h-11">
                              Vender a impressora
                            </button>
                          )}
                          {fb.status !== 'resolvido' && d.tipoPedido === 'contas' && fb.restaurante_id && (
                            <button onClick={() => irAoRestaurante(fb.restaurante_id)}
                              className="text-xs font-bold bg-polo-navy text-polo-gold rounded-lg px-2.5 min-h-11">
                              Abrir o cliente
                            </button>
                          )}
                          <button onClick={() => setRespondendo({ id: fb.id, texto: '', falas: falasDoCliente(fb) })}
                            className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 min-h-11">
                            {Array.isArray(fb.mensagens) && fb.mensagens.length ? 'Responder de novo' : 'Responder'}
                          </button>
                          {fb.status !== 'resolvido' && (
                            <button onClick={() => marcarFeedback(fb, 'resolvido')}
                              className="text-xs font-bold text-green-700 border border-green-200 rounded-lg px-2.5 min-h-11">Marcar resolvido</button>
                          )}
                          {fb.status === 'resolvido' && (
                            <button onClick={() => marcarFeedback(fb, 'novo')}
                              className="text-xs font-semibold text-gray-500 border border-gray-200 rounded-lg px-2.5 min-h-11">Reabrir</button>
                          )}
                          <button onClick={() => apagarFeedback(fb)}
                            className="text-xs font-semibold text-red-700 border border-red-200 rounded-lg px-2.5 min-h-11">Apagar</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </details>
          );
        })()}

        {carregando && (
          <div className="bg-white rounded-xl p-8 text-center">
            <p className="text-xs text-gray-600 animate-pulse">Carregando restaurantes…</p>
          </div>
        )}

        {!carregando && !erro && (
          <>
            <div className="flex items-center justify-between px-1">
              <p className="text-xs font-bold text-polo-navy uppercase tracking-wide">
                Restaurantes ({visiveis.length === restaurantes.length
                  ? restaurantes.length
                  : `${visiveis.length} de ${restaurantes.length}`})
              </p>
              <span className="text-xs text-gray-600">
                {restaurantes.filter(r => r.suporteAtivo).length} com suporte ativo
              </span>
            </div>

            {/* ⚠️ Busca por NOME, CIDADE e CNPJ, não só por nome: o nome é
                justamente o que o cliente escreve errado e pede para corrigir —
                procurar por "Jaboatão" ou pelo CNPJ do boleto acha de qualquer
                jeito. Sem acento e sem pontuação nos dois lados, senão
                "Jaboatao" não encontra "Jaboatão". */}
            <input type="text" value={busca} onChange={e => setBusca(e.target.value)}
              placeholder="Buscar por nome, cidade ou CNPJ…" aria-label="Buscar restaurante"
              className="w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-sm" />

            {/* ⚠️ Filtro de PRODUTO em fichas, separado dos números acima: são
                perguntas diferentes. Os números respondem "quantos pagam"; isto
                responde "quem comprou o quê" — e as duas se somam. */}
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide">
              {[['todos', 'Todos'], ['etiquetas', 'Etiquetas'], ['completo', 'Cozinha Pro']].map(([v, l]) => (
                <button key={v} onClick={() => setSituacao(v)} aria-pressed={situacao === v}
                  className={`whitespace-nowrap text-xs font-bold px-3 min-h-11 rounded-full flex-shrink-0 border
                    ${situacao === v ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-gray-600 border-gray-200'}`}>
                  {l}
                </button>
              ))}
              {/* Presença (M58): quantas contas têm alguém com o app aberto. O
                  número é o do banco, atualizado a cada minuto. */}
              <button onClick={() => setSoEmUso(v => !v)} aria-pressed={soEmUso}
                className={`whitespace-nowrap text-xs font-bold px-3 min-h-11 rounded-full flex-shrink-0 border inline-flex items-center gap-1.5
                  ${soEmUso ? 'bg-green-700 text-white border-green-700' : 'bg-white text-gray-600 border-gray-200'}`}>
                <span aria-hidden="true" className={`w-2 h-2 rounded-full ${contasEmUso(presenca) > 0 ? (soEmUso ? 'bg-white' : 'bg-green-500') : 'bg-gray-300'}`} />
                Em uso agora ({contasEmUso(presenca)})
              </button>
              {/* Some quando não há filtro de situação — botão que não faz nada
                  é pior que botão ausente. */}
              {!['todos', 'etiquetas', 'completo'].includes(situacao) && (
                <button onClick={() => setSituacao('todos')}
                  className="whitespace-nowrap text-xs font-bold px-3 min-h-11 rounded-full flex-shrink-0
                             bg-polo-beige text-polo-navy border border-polo-gold">
                  {SITUACOES.find(([k]) => k === situacao)?.[1]} <Icon name="fechar" size={12} className="inline" />
                </button>
              )}
            </div>

            {/* ── Abrir conta de cliente ────────────────────────────── */}
            {contaCriada && (
              <div className="bg-white rounded-xl p-3 space-y-2 border-2 border-polo-gold" role="status">
                <p className="text-xs font-bold text-polo-navy">Conta aberta: {contaCriada.nomeRestaurante}</p>
                <div className="bg-polo-beige rounded-lg p-2.5 space-y-1">
                  <p className="text-sm">
                    <span className="text-xs text-gray-600">E-mail </span>
                    <span className="font-semibold break-all">{contaCriada.email}</span>
                  </p>
                  <p className="text-sm">
                    <span className="text-xs text-gray-600">Senha </span>
                    <span className="font-mono font-bold text-base tracking-wide select-all">{contaCriada.senha}</span>
                  </p>
                </div>
                <p className="text-xs text-gray-600">
                  Copie ou anote AGORA: esta senha não aparece de novo. Falta liberar o teste no cartão
                  da conta. Na entrega, peça ao dono para trocar a senha em Administração → Conta → Trocar minha senha.
                </p>
                <div className="flex gap-2">
                  <button onClick={copiarAcesso}
                    className="flex-1 min-h-11 bg-polo-navy text-polo-gold font-bold text-xs py-2.5 rounded-lg">
                    Copiar acesso
                  </button>
                  <button onClick={() => setContaCriada(null)}
                    className="flex-1 min-h-11 border border-gray-200 text-gray-600 font-semibold text-xs py-2.5 rounded-lg">
                    Já anotei
                  </button>
                </div>
              </div>
            )}
            {/* ⚠️ OUTRO CNPJ É OUTRA CONTA (24/11/2026, pedido do dono). Até
                aqui havia o botão de unidade para um cliente (M46); saiu do app. */}
            {!novaConta && (
              <button onClick={() => setNovaConta({
                nomeRestaurante: '', nomeDono: '', email: '',
                produto: 'etiquetas', cnpj: '', whatsapp: '', cidade: '', uf: 'PE',
              })}
                className="w-full border-2 border-dashed border-polo-navy/30 text-polo-navy font-bold text-xs rounded-xl py-2.5 min-h-11">
                + Abrir conta de cliente
              </button>
            )}
            {novaConta && (
              <div className="bg-white rounded-xl p-3 space-y-2 border border-polo-gold/50">
                <p className="text-xs font-bold text-polo-navy">Abrir conta de cliente</p>
                <p className="text-xs text-gray-600">
                  A conta nasce SEM acesso — libere o teste no cartão dela depois de criar.
                  A senha é sorteada e aparece aqui uma vez; nenhum e-mail é enviado.
                  O dono troca a senha dele depois, em Administração.
                </p>

                {[['nomeRestaurante', 'Nome do restaurante'], ['nomeDono', 'Nome do responsável'], ['email', 'E-mail do responsável']].map(([k, l]) => (
                  <input key={k} type={k === 'email' ? 'email' : 'text'} value={novaConta[k]}
                    onChange={e => setNovaConta(v => ({ ...v, [k]: e.target.value }))}
                    placeholder={l} aria-label={l}
                    className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                ))}

                <div className="flex gap-2">
                  {['etiquetas', 'completo'].map(pr => (
                    <button key={pr} onClick={() => setNovaConta(v => ({ ...v, produto: pr }))}
                      aria-pressed={novaConta.produto === pr}
                      className={`flex-1 min-h-11 text-xs font-bold py-2 rounded-lg border-2
                        ${novaConta.produto === pr ? 'border-polo-gold bg-polo-beige text-polo-navy' : 'border-gray-200 text-gray-600'}`}>
                      {pr === 'etiquetas' ? 'Etiquetas' : 'Cozinha Pro'}
                    </button>
                  ))}
                </div>

                {/* ⚠️ CNPJ opcional, mas é o que trava o teste repetido e o que
                    sai impresso na etiqueta — vale insistir na hora. */}
                <input type="text" inputMode="numeric" value={novaConta.cnpj}
                  onChange={e => setNovaConta(v => ({ ...v, cnpj: formatarCNPJ(e.target.value) }))}
                  placeholder="CNPJ (recomendado)" aria-label="CNPJ"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <input type="tel" inputMode="numeric" value={novaConta.whatsapp}
                  onChange={e => setNovaConta(v => ({ ...v, whatsapp: formatarTelefone(e.target.value) }))}
                  placeholder="WhatsApp com DDD" aria-label="WhatsApp"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <div className="flex gap-2">
                  <input type="text" value={novaConta.cidade}
                    onChange={e => setNovaConta(v => ({ ...v, cidade: e.target.value }))}
                    placeholder="Cidade" aria-label="Cidade"
                    className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                  <select value={novaConta.uf} aria-label="UF"
                    onChange={e => setNovaConta(v => ({ ...v, uf: e.target.value }))}
                    className="w-20 border border-gray-200 rounded-lg px-2 py-2 text-sm bg-white">
                    {UFS.map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>

                <div className="flex gap-2 pt-1">
                  <button onClick={() => setNovaConta(null)} disabled={criandoConta}
                    className="flex-1 min-h-11 border border-gray-200 text-gray-600 font-semibold text-xs py-2.5 rounded-lg">
                    Cancelar
                  </button>
                  <button onClick={abrirConta} disabled={criandoConta}
                    className="flex-1 min-h-11 bg-polo-navy text-polo-gold font-bold text-xs py-2.5 rounded-lg disabled:opacity-60">
                    {criandoConta ? 'Abrindo…' : 'Abrir conta'}
                  </button>
                </div>
              </div>
            )}

            {visiveis.length === 0 && (
              <div className="bg-white rounded-xl p-8 text-center">
                <p className="text-sm text-gray-600">
                  {busca.trim()
                    ? `Nada encontrado para “${busca.trim()}”.`
                    : soEmUso
                      ? 'Ninguém com o app aberto agora.'
                    : situacao !== 'todos'
                      ? 'Nenhum restaurante nesta situação.'
                      : 'Nenhum restaurante encontrado.'}
                </p>
              </div>
            )}

            {visiveis.map(r => {
              // eslint-disable-next-line react-hooks/purity -- situação depende da hora atual; recalcular por render é o desejado
              const agora = Date.now();
              const st = statusRestaurante(r, agora);
              const restanteH = r.suporteAte ? Math.ceil((r.suporteAte - agora) / 3600000) : 0;
              // aparelhos conectados (M64): os que estão dentro, o limite e os pagos
              const inclusos = aparelhosInclusos(r.produto);
              const extras = extrasDe(r);
              const conectados = (r.aparelhos || []).filter(a => a.situacao === 'ativo').length;
              const pixDeAparelho = (r.aparelhos || []).some(a => a.pedido_em);
              const pres = situacaoPresenca(presenca[r.id], agora);
              return (
                <div key={r.id} id={`rest-${r.id}`} className={`bg-white border rounded-xl overflow-hidden
                  ${r.bloqueado ? 'border-red-300' : r.suporteAtivo ? 'border-green-300' : 'border-gray-100'}`}>
                  {/* Header: nome + status comercial */}
                  {/* ⚠️ NO CELULAR, UM EMBAIXO DO OUTRO (22/12/2026). Lado a lado, os
                      selos não encolhem e o nome encolhia até sumir: a lista virava
                      "Etiquetas · Vencido" sem dizer de quem. */}
                  <div className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2
                    ${r.bloqueado ? 'bg-red-50' : r.suporteAtivo ? 'bg-green-50' : 'bg-gray-50'}`}>
                    <div className="min-w-0">
                      {renomeando?.id === r.id ? (
                        <div className="flex items-center gap-1.5">
                          <input value={renomeando.valor} maxLength={60} autoFocus
                            aria-label="Nome do estabelecimento"
                            onChange={e => setRenomeando({ id: r.id, valor: e.target.value })}
                            onKeyDown={e => { if (e.key === 'Enter') salvarNome(r); if (e.key === 'Escape') setRenomeando(null); }}
                            className="min-w-0 flex-1 border border-gray-300 rounded px-2 py-1 text-sm text-gray-900" />
                          <button onClick={() => salvarNome(r)}
                            className="text-xs font-bold bg-polo-navy text-polo-gold rounded px-2 min-h-11 flex-shrink-0">Salvar</button>
                          <button onClick={() => setRenomeando(null)}
                            className="min-h-11 text-xs text-gray-600 px-1 flex-shrink-0">Cancelar</button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 min-w-0">
                          {/* ⚠️ Verde = alguém com o app aberto AGORA. Apagado é
                              cinza, não vermelho: vermelho neste painel já quer
                              dizer conta suspensa ou vencida. */}
                          <span role="img" aria-label={pres.online ? 'Em uso agora' : 'Ninguém usando agora'}
                            title={pres.online ? `Em uso agora: ${pres.quem.join(', ')}` : pres.texto}
                            className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${pres.online ? 'bg-green-500 ring-2 ring-green-200' : 'bg-gray-300'}`} />
                          <p className="font-semibold text-sm text-gray-900 min-w-0 break-words sm:truncate">{r.nome}</p>
                          <button onClick={() => setRenomeando({ id: r.id, valor: r.nome })}
                            aria-label={`Renomear ${r.nome}`} title="Renomear"
                            className="text-xs text-gray-600 underline underline-offset-2 px-1.5 min-h-11 -my-3 flex-shrink-0">
                            editar
                          </button>
                        </div>
                      )}
                      <p className="text-xs text-gray-600 mt-0.5">
                        Criado em {dataBR(r.created_at)} ·{' '}
                        {pres.online
                          ? <strong className="text-green-700">{pres.texto}{pres.quem.length > 0 ? ` (${pres.quem.join(', ')})` : ''}</strong>
                          : pres.texto}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:flex-shrink-0">
                      {/* ⚠️ O SELO DE CORTESIA VEM PRIMEIRO. Sem ele, a conta que
                          a Aurum decidiu não cobrar fica visualmente idêntica a
                          um cliente pagante — e é assim que alguém acaba
                          cobrando quem não devia, ou contando como receita quem
                          não paga. O motivo aparece no cartão aberto. */}
                      {rotuloRegime(r.regime) && (
                        <span className="text-xs font-bold px-2 py-1 rounded-full flex-shrink-0 bg-polo-beige text-polo-navy border border-polo-gold">
                          {rotuloRegime(r.regime)}
                        </span>
                      )}
                      {/* o Pix do aparelho a mais esperando a Aurum (M64) */}
                      {pixDeAparelho && (
                        <span className="text-xs font-bold px-2 py-1 rounded-full flex-shrink-0 bg-amber-100 text-amber-900">
                          Pix de aparelho
                        </span>
                      )}
                      {extras > 0 && (
                        <span className="text-xs font-bold px-2 py-1 rounded-full flex-shrink-0 bg-polo-beige text-polo-navy">
                          +{extras} aparelho{extras > 1 ? 's' : ''}
                        </span>
                      )}
                      <BadgeProduto produto={r.produto} />
                      <BadgeStatus st={st} />
                      {/* ⚠️ RECOLHIDO POR PADRÃO. Cada cartão tem cadastro,
                          histórico, produto, assinatura, notas e suporte —
                          com dezenas de clientes, tudo aberto vira uma parede
                          de rolagem e o painel deixa de ser consultável. O que
                          fica sempre à vista é o que se procura: nome, plano e
                          situação. */}
                      <button onClick={() => setAberto(aberto === r.id ? '' : r.id)}
                        aria-expanded={aberto === r.id}
                        aria-label={`${aberto === r.id ? 'Fechar' : 'Abrir'} ${r.nome}`}
                        className="text-xs font-bold text-polo-navy border border-gray-300 rounded-lg px-3 min-h-11 ml-auto sm:ml-1 bg-white">
                        {aberto === r.id ? 'fechar' : 'abrir'}
                      </button>
                    </div>
                  </div>

                  {aberto === r.id && (<>
                  {/* Aviso de pagamento (o cliente tocou "Já paguei") */}
                  {r.aviso_pagamento_em && (
                    <div className="px-4 py-2 bg-polo-gold/15 border-b border-polo-gold/30 flex items-center justify-between gap-2">
                      <p className="text-xs text-polo-navy font-semibold">
                        Avisou pagamento — <strong>{avisoDe(r).texto}</strong>
                        {r.aviso_pagamento_nome ? <> por <strong>{r.aviso_pagamento_nome}</strong></> : null}
                        {' '}em {dataBRHora(r.aviso_pagamento_em)}
                      </p>
                      <button onClick={() => dispensarAviso(r)}
                        className="min-h-11 text-xs font-semibold text-gray-500 underline underline-offset-2 flex-shrink-0">dispensar</button>
                    </div>
                  )}

                  {/* Visão comercial */}
                  <div className="px-4 py-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-gray-600 border-b border-gray-50">
                    <span>Teste até: <strong>{r.teste_ate ? dataBR(r.teste_ate) : '— não liberado'}</strong></span>
                    <span>Assinatura até: <strong>{dataBR(r.assinatura_ate)}</strong></span>
                    <span>Aparelhos: <strong>{inclusos == null ? `${conectados}, sem limite` : `${conectados}/${inclusos + extras}`}</strong></span>
                    <span>Suporte: <strong>{r.suporteAtivo ? `ativo ~${restanteH}h${r.podeMexer ? ' (editar)' : ' (ver)'}` : '—'}</strong></span>
                    <span className="col-span-2">Termos: <strong>{textoDoAceite(aceites[r.id])}</strong></span>
                    {motivos[r.id]?.regime && (
                      <span className="col-span-2 text-polo-navy">
                        {rotuloRegime(r.regime)}: {motivos[r.id].regime}
                        {r.cortesia_ate ? ` — até ${dataBR(r.cortesia_ate)}` : ' — sem prazo'}
                      </span>
                    )}
                    {r.produto_teste && aindaVale(r.produto_teste_ate, agora) && (
                      <span className="col-span-2 text-polo-navy">
                        Vendo o {produtoDe(r.produto_teste).label} até {dataBR(r.produto_teste_ate)}
                        {' '}(paga {produtoDe(r.produto).label})
                      </span>
                    )}
                  </div>

                  {/* ══ APARELHOS CONECTADOS (M64, 24/11/2026) ═══════════
                      No lugar das unidades (M46), que saíram do app. O
                      Etiquetas inclui 3; cada aparelho a mais custa R$ 20 por
                      mês, pago nesta conta. O 4º espera o Pix: "Confirmar Pix"
                      dá a vaga paga e ele entra sozinho. */}
                  <div className="px-4 py-2.5 border-b border-gray-50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Aparelhos</p>
                      <p className="text-xs text-gray-600 text-right">
                        {inclusos == null ? 'sem limite (Cozinha Pro)' : `${conectados} de ${inclusos + extras} conectados`}
                      </p>
                    </div>
                    {inclusos != null && (
                      <p className="text-xs text-gray-600">
                        Inclui {inclusos}. A mais, pagos: <strong>{extras}</strong>
                        {extras > 0 && <> × R$ {fmtPreco(ADICIONAL_APARELHO)} = <strong>R$ {fmtPreco(extras * ADICIONAL_APARELHO)}/mês</strong></>}
                        {extras > 0 && Number(r.parcela_contrato) > 0 ? ` (contrato: parcela de R$ ${fmtPreco(r.parcela_contrato)})` : ''}.
                      </p>
                    )}
                    <ul className="space-y-1">
                      {(r.aparelhos || []).map(a => (
                        <li key={a.id} className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 ${a.pedido_em ? 'bg-polo-gold/15 border border-polo-gold/40' : 'bg-gray-50'}`}>
                          <span className="min-w-0 text-xs text-gray-700">
                            <strong className="text-polo-navy">{a.nome || 'Aparelho'}</strong>
                            {a.situacao === 'aguardando' ? ' · esperando vaga' : ` · visto ${quandoFoiVisto(a.visto_em)}`}
                            {a.pedido_em && <> · <strong>avisou o Pix</strong>{a.pagador ? ` (${a.pagador})` : ''} em {dataBRHora(a.pedido_em)}</>}
                          </span>
                          <span className="flex items-center gap-2 flex-shrink-0">
                            {a.pedido_em ? (<>
                              <button onClick={() => confirmarAparelho(r, a)} disabled={!!gravando}
                                className="text-xs font-bold text-polo-gold bg-polo-navy rounded-lg px-2.5 min-h-11 disabled:opacity-50">Confirmar Pix</button>
                              <button onClick={() => dispensarAparelho(r, a)}
                                className="text-xs font-semibold text-gray-600 underline underline-offset-2 min-h-11">dispensar</button>
                            </>) : (
                              <button onClick={() => desconectarAparelho(r, a)}
                                className="text-xs font-semibold text-red-700 underline underline-offset-2 min-h-11">desconectar</button>
                            )}
                          </span>
                        </li>
                      ))}
                      {!(r.aparelhos || []).length && <li className="text-xs text-gray-600">Nenhum aparelho conectado.</li>}
                    </ul>
                    {inclusos != null && (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-gray-600">Aparelhos a mais pagos:</span>
                        <button onClick={() => mudarExtras(r, extras - 1)} disabled={extras <= 0 || !!gravando}
                          aria-label={`Tirar um aparelho a mais: ${r.nome}`}
                          className="min-w-11 min-h-11 rounded-lg border border-gray-300 text-polo-navy font-bold disabled:opacity-40">−</button>
                        <strong className="text-sm text-polo-navy tabular-nums w-6 text-center">{extras}</strong>
                        <button onClick={() => mudarExtras(r, extras + 1)} disabled={!!gravando}
                          aria-label={`Pôr um aparelho a mais: ${r.nome}`}
                          className="min-w-11 min-h-11 rounded-lg border border-gray-300 text-polo-navy font-bold">+</button>
                      </div>
                    )}
                  </div>

                  {/* ══ DESCONTO E COBRANÇA À PARTE (M54) ═══════════════
                      O desconto aparece para o cliente (preço cheio riscado) no
                      mensal, semestral e anual, e o Pix sai com ele. A cobrança
                      à parte (ex.: algo combinado fora do plano)
                      aparece em Planos e pagamento, com Pix próprio. */}
                  <div className="px-4 py-2.5 border-b border-gray-50 space-y-2">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Desconto e cobrança à parte</p>
                    {descontoForm?.restId === r.id ? (
                      <div className="bg-polo-beige border border-polo-gold/40 rounded-lg p-2.5 space-y-2">
                        <div className="flex gap-2">
                          {[['valor', 'Em reais (por mês)'], ['percentual', 'Em percentual']].map(([t, l]) => (
                            <button key={t} onClick={() => setDescontoForm(v => ({ ...v, tipo: t }))} aria-pressed={descontoForm.tipo === t}
                              className={`flex-1 text-xs font-bold py-2 rounded-lg border-2 min-h-11 ${descontoForm.tipo === t ? 'border-polo-navy bg-white text-polo-navy' : 'border-gray-200 text-gray-600 bg-white'}`}>
                              {l}
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <input type="text" inputMode="decimal" value={descontoForm.valor}
                            placeholder={descontoForm.tipo === 'percentual' ? '% (ex.: 15)' : 'R$ por mês (ex.: 30,00)'}
                            aria-label="Valor do desconto" onChange={e => setDescontoForm(v => ({ ...v, valor: e.target.value }))}
                            className="flex-1 min-w-0 border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          <input type="date" value={descontoForm.ate} aria-label="Desconto vale até (opcional)"
                            onChange={e => setDescontoForm(v => ({ ...v, ate: e.target.value }))}
                            className="w-36 border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                        </div>
                        <p className="text-xs text-gray-600">Sem data, vale até você tirar. Contrato parcelado não usa o desconto: a parcela já é o valor combinado.</p>
                        <input type="text" value={descontoForm.motivo} maxLength={200} placeholder="Motivo (só a Aurum vê)" aria-label="Motivo do desconto"
                          onChange={e => setDescontoForm(v => ({ ...v, motivo: e.target.value }))}
                          className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                        <div className="flex gap-2">
                          <button onClick={() => setDescontoForm(null)} className="flex-1 text-xs font-semibold text-gray-600 border border-gray-200 rounded py-2 bg-white min-h-11">Cancelar</button>
                          <button onClick={() => salvarDesconto(r)} disabled={!!gravando} className="flex-1 text-xs font-bold text-polo-gold bg-polo-navy rounded py-2 min-h-11 disabled:opacity-50">
                            {gravando === 'desconto' ? 'Salvando…' : 'Salvar desconto'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs text-gray-700 min-w-0">
                          {descontoDe(r)
                            ? <>Desconto: <strong>{rotuloDesconto(descontoDe(r))}</strong>{r.desconto_ate ? ` até ${dataBR(r.desconto_ate)}` : ' sem prazo'}
                                {' '}· mês de R$ {fmtPreco(mensalComAparelhos(r.produto, extrasDe(r)))} por <strong>R$ {fmtPreco(precoPlano(planoPorId('mensal'), r.produto, extrasDe(r), descontoDe(r)))}</strong>
                                {motivos[r.id]?.desconto ? ` · ${motivos[r.id].desconto}` : ''}</>
                            : r.desconto_tipo ? 'Desconto vencido (não vale mais).' : 'Sem desconto.'}
                        </p>
                        <span className="flex items-center gap-2 flex-shrink-0">
                          <button onClick={() => setDescontoForm({
                            restId: r.id, tipo: r.desconto_tipo || 'percentual',
                            valor: r.desconto_valor ? fmtPreco(r.desconto_valor) : '', ate: r.desconto_ate || '', motivo: motivos[r.id]?.desconto || '',
                          })} className="text-xs font-semibold text-polo-navy underline underline-offset-2 min-h-11">
                            {r.desconto_tipo ? 'mudar' : 'dar desconto'}
                          </button>
                          {r.desconto_tipo && (
                            <button onClick={async () => {
                              if (await confirm({ titulo: 'Tirar o desconto', mensagem: `"${r.nome}" volta a ver o preço cheio.`, confirmar: 'Tirar', perigo: true })) salvarDesconto(r, true);
                            }}
                              className="text-xs font-semibold text-red-700 underline underline-offset-2 min-h-11">tirar</button>
                          )}
                        </span>
                      </div>
                    )}

                    {/* o aviso de cobrança à parte, na fila do dia, traz para cá
                        (scroll-mt: o cabeçalho é fixo e cobriria a primeira) */}
                    {(avulsas[r.id] || []).length > 0 && (
                      <div id={`avulsas-${r.id}`} className="scroll-mt-24 space-y-2">
                        {avulsas[r.id].map(a => (
                          <div key={a.id} className={`flex flex-wrap items-center justify-between gap-x-2 border rounded-lg px-2.5 py-1.5 ${a.avisado_em ? 'bg-polo-gold/15 border-polo-gold/40' : 'bg-amber-50 border-amber-200'}`}>
                            <span className="min-w-0 text-xs text-amber-900">
                              À parte: <strong>{a.descricao}</strong> · R$ {fmtPreco(a.valor)} · desde {dataBR(a.lancado_em)}
                              {a.avisado_em && <> · <strong>avisou o Pix</strong>{a.avisado_por ? ` (${a.avisado_por})` : ''} em {dataBRHora(a.avisado_em)}</>}
                            </span>
                            <span className="flex flex-wrap items-center gap-x-3 flex-shrink-0">
                              <button onClick={() => baixarAvulsa(r, a, true)} className="text-xs font-bold text-green-700 underline underline-offset-2 min-h-11 min-w-11">recebi</button>
                              {a.avisado_em && (
                                <button onClick={() => pixNaoCaiu(r, a.id, `${a.descricao}, ${brlAdmin(a.valor)}`, a.avisado_por)} className="text-xs font-semibold text-polo-navy underline underline-offset-2 min-h-11">não caiu</button>
                              )}
                              <button onClick={() => baixarAvulsa(r, a, false)} className="text-xs font-semibold text-gray-600 underline underline-offset-2 min-h-11">dispensar</button>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {avulsaForm?.restId === r.id ? (
                      <div className="bg-polo-beige border border-polo-gold/40 rounded-lg p-2.5 space-y-2">
                        <input type="text" value={avulsaForm.descricao} maxLength={200} placeholder="Descrição (o cliente vê)" aria-label="Descrição da cobrança à parte"
                          onChange={e => setAvulsaForm(v => ({ ...v, descricao: e.target.value }))}
                          className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                        <input type="text" inputMode="decimal" value={avulsaForm.valor} placeholder="Valor (R$)" aria-label="Valor da cobrança à parte"
                          onChange={e => setAvulsaForm(v => ({ ...v, valor: e.target.value }))}
                          className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                        <div className="flex gap-2">
                          <button onClick={() => setAvulsaForm(null)} className="flex-1 text-xs font-semibold text-gray-600 border border-gray-200 rounded py-2 bg-white min-h-11">Cancelar</button>
                          <button onClick={() => lancarAvulsa(r)} disabled={!!gravando} className="flex-1 text-xs font-bold text-polo-gold bg-polo-navy rounded py-2 min-h-11 disabled:opacity-50">
                            {gravando === 'avulsa' ? 'Lançando…' : 'Lançar cobrança'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button onClick={() => setAvulsaForm({ restId: r.id, descricao: '', valor: '' })}
                        className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-3 py-1.5 min-h-11">
                        + Cobrança à parte
                      </button>
                    )}
                  </div>

                  {/* ⚠️ IMPRESSORA PARCELADA (M60): vendida no 1º ano, no mesmo Pix
                      do plano. "Cobrar o saldo" é para quem cancela antes de
                      quitar; "remover" é só para lançamento feito por engano. */}
                  <div id={`impressoras-${r.id}`} className="scroll-mt-24 px-4 py-2.5 border-b border-gray-50 space-y-2">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Impressoras</p>
                    {(impressoras[r.id] || []).length === 0 && impForm?.restId !== r.id && (
                      <p className="text-xs text-gray-600">Nenhuma impressora vendida.</p>
                    )}
                    {(impressoras[r.id] || []).map(i => (
                      <div key={i.id} className="bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1.5 space-y-1">
                        <p className="text-xs text-gray-700">
                          <strong className="text-polo-navy">{i.parcelas} × R$ {fmtPreco(i.valor_parcela)}</strong> ({ROTULO_FORMA_IMP[i.forma]})
                          {' '}· {i.inicio > hoje() ? 'a partir de' : 'desde'} {dataBR(i.inicio)}
                          {' '}· {impressoraEmPagamento(i)
                            ? <>pagas {i.parcelas_pagas} de {i.parcelas} · falta <strong>R$ {fmtPreco(saldoDaImpressora(i))}</strong></>
                            : i.saldo_cobrado_em ? `saldo cobrado à parte em ${dataBR(i.saldo_cobrado_em)}`
                            : 'quitada: é do cliente'}
                          {i.observacao ? ` · ${i.observacao}` : ''}
                        </p>
                        {i.pix_proprio && impressoraEmPagamento(i) && (
                          <p className="text-xs text-polo-navy">
                            Pix próprio: a parcela {i.parcelas_pagas + 1} vence em <strong>{dataBR(vencimentoDaParcela(i))}</strong>
                            {i.avisado_em && <> · <strong>avisou o Pix</strong>{i.avisado_por ? ` (${i.avisado_por})` : ''} em {dataBRHora(i.avisado_em)}</>}
                          </p>
                        )}
                        {impCorrige?.id === i.id ? (
                          <div className="flex items-center gap-2">
                            <input type="number" min="0" max={i.parcelas} value={impCorrige.pagas} aria-label="Parcelas pagas"
                              onChange={e => setImpCorrige(v => ({ ...v, pagas: e.target.value }))}
                              className="w-20 border border-gray-300 rounded px-2 py-1.5 text-sm bg-white min-h-11" />
                            <span className="text-xs text-gray-600">de {i.parcelas} pagas</span>
                            <button onClick={() => corrigirParcelasImpressora(r, i)} className="text-xs font-bold text-polo-gold bg-polo-navy rounded px-3 py-1.5 min-h-11">Salvar</button>
                            <button onClick={() => setImpCorrige(null)} className="text-xs font-semibold text-gray-600 underline underline-offset-2 min-h-11">cancelar</button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-3">
                            {i.pix_proprio && impressoraEmPagamento(i) && (
                              <button onClick={() => receberParcelaImpressora(r, i)} disabled={!!gravando} className="text-xs font-bold text-green-700 underline underline-offset-2 min-h-11 disabled:opacity-50">recebi a parcela</button>
                            )}
                            {i.pix_proprio && i.avisado_em && impressoraEmPagamento(i) && (
                              <button onClick={() => pixNaoCaiu(r, i.id, `parcela da impressora, ${brlAdmin(i.valor_parcela)}`, i.avisado_por)} className="text-xs font-semibold text-polo-navy underline underline-offset-2 min-h-11">não caiu</button>
                            )}
                            {impressoraEmPagamento(i) && (
                              <button onClick={() => mudarPixProprio(r, i)} className="text-xs font-semibold text-polo-navy underline underline-offset-2 min-h-11">{i.pix_proprio ? 'pôr junto do plano' : 'dar Pix próprio'}</button>
                            )}
                            {impressoraEmPagamento(i) && (
                              <button onClick={() => cobrarSaldoImpressora(r, i)} className="text-xs font-semibold text-red-700 underline underline-offset-2 min-h-11">cobrar o saldo</button>
                            )}
                            {!i.saldo_cobrado_em && (
                              <button onClick={() => setImpCorrige({ id: i.id, pagas: String(i.parcelas_pagas) })} className="text-xs font-semibold text-polo-navy underline underline-offset-2 min-h-11">corrigir parcelas</button>
                            )}
                            <button onClick={() => removerImpressora(r, i)} className="text-xs font-semibold text-gray-600 underline underline-offset-2 min-h-11">remover</button>
                          </div>
                        )}
                      </div>
                    ))}
                    {impForm?.restId === r.id ? (
                      <div className="bg-polo-beige border border-polo-gold/40 rounded-lg p-2.5 space-y-2">
                        <div className="flex gap-2">
                          {Object.keys(IMPRESSORA_PARCELADA).map(f => {
                            const travada = impForm.proprio ? null : formaTravada(impressoras[r.id]);
                            return (
                              <button key={f} disabled={!!travada && travada !== f}
                                onClick={() => setImpForm(v => ({ ...v, ...daForma(f) }))}
                                aria-pressed={impForm.forma === f}
                                className={`flex-1 text-xs font-bold py-1.5 rounded border min-h-11 disabled:opacity-40
                                  ${impForm.forma === f ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-gray-600 border-gray-200'}`}>
                                {ROTULO_FORMA_IMP[f]}: {IMPRESSORA_PARCELADA[f].parcelas} × {fmtPreco(IMPRESSORA_PARCELADA[f].valor)}
                              </button>
                            );
                          })}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs text-gray-600">Parcelas
                            <input type="number" min="1" max="24" value={impForm.parcelas} aria-label="Número de parcelas da impressora"
                              onChange={e => setImpForm(v => ({ ...v, parcelas: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          </label>
                          <label className="text-xs text-gray-600">Valor da parcela (R$)
                            <input type="text" inputMode="decimal" value={impForm.valor} aria-label="Valor da parcela da impressora"
                              onChange={e => setImpForm(v => ({ ...v, valor: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          </label>
                        </div>
                        <label className="flex items-start gap-2 text-xs text-gray-700 min-h-11 py-1.5">
                          <input type="checkbox" checked={!!impForm.proprio} className="mt-0.5"
                            onChange={e => marcarPixProprio(r, e.target.checked)} />
                          <span>
                            <strong>Pix próprio</strong>: a parcela não espera o próximo pagamento do plano.
                            {planoNaoPedeLogo(r) ? ((r.regime || 'pagante') !== 'pagante' ? ' Esta conta não paga plano.' : ` O dele está pago até ${dataBR(r.assinatura_ate)}.`) : ''}
                          </span>
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs text-gray-600">Cobrar a partir de (opcional)
                            <input type="date" value={impForm.inicio} aria-label="Início do pagamento da impressora"
                              onChange={e => setImpForm(v => ({ ...v, inicio: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          </label>
                        </div>
                        <input type="text" value={impForm.obs} maxLength={200} placeholder="Observação (modelo, número de série; só a Aurum vê)" aria-label="Observação da impressora"
                          onChange={e => setImpForm(v => ({ ...v, obs: e.target.value }))}
                          className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                        <div className="flex gap-2">
                          <button onClick={() => setImpForm(null)} className="flex-1 text-xs font-semibold text-gray-600 border border-gray-200 rounded py-2 bg-white min-h-11">Cancelar</button>
                          <button onClick={() => venderImpressora(r)} disabled={!!gravando} className="flex-1 text-xs font-bold text-polo-gold bg-polo-navy rounded py-2 min-h-11 disabled:opacity-50">
                            {gravando === 'impressora' ? 'Lançando…' : 'Vender impressora'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button onClick={() => abrirVendaImpressora(r)}
                        className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-3 py-1.5 min-h-11">
                        + Vender impressora
                      </button>
                    )}
                  </div>

                  {/* ⚠️ TESTE E EMPRÉSTIMO — as duas coisas que só a Aurum dá.
                      Ficam juntas porque respondem a mesma pergunta na hora da
                      venda: "deixo essa pessoa experimentar o quê, e até
                      quando?". Separadas de "Ativar plano pago", que é pagamento. */}
                  <div className="px-4 py-2.5 border-b border-gray-50 space-y-2">
                    <div>
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">
                        Teste grátis
                      </p>
                      <p className="text-xs text-gray-600 mb-1.5">
                        {!r.teste_ate ? 'Sem teste liberado.'
                          : aindaVale(r.teste_ate, agora) ? `Em teste até ${dataBR(r.teste_ate)}.`
                          : `O teste acabou em ${dataBR(r.teste_ate)}.`}
                        {' '}Liberar conta a partir de hoje e substitui o prazo atual.
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[7, 14, 30].map(d => (
                          <button key={d} onClick={() => darTeste(r, d)}
                            className="text-xs font-semibold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 py-1.5 min-h-11">
                            {d} dias
                          </button>
                        ))}
                        <span className="flex items-center gap-1">
                          <input type="number" min="1" max="365" inputMode="numeric" placeholder="dias"
                            value={diasLivres[r.id]?.teste ?? ''}
                            onChange={e => setDiasLivres(v => ({ ...v, [r.id]: { ...v[r.id], teste: e.target.value } }))}
                            aria-label={`Quantos dias de teste para ${r.nome}`}
                            className="w-16 border border-gray-300 rounded-lg px-2 py-1.5 text-xs min-h-11" />
                          <button onClick={() => { const n = lerDias(r, 'teste'); if (n) darTeste(r, n); }}
                            className="text-xs font-bold text-white bg-polo-navy rounded-lg px-2.5 py-1.5 min-h-11">
                            Liberar
                          </button>
                        </span>
                        {r.teste_ate && (
                          <button onClick={() => zerarTeste(r)}
                            className="text-xs font-semibold text-red-700 border border-red-200 rounded-lg px-2.5 py-1.5 min-h-11">
                            Zerar teste
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">
                        Emprestar o outro plano
                      </p>
                      <p className="text-xs text-gray-600 mb-1.5">
                        Ela continua pagando o {produtoDe(r.produto).label}. Quando a data passa,
                        volta sozinha — e o que ela lançou no plano emprestado fica guardado.
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[7, 14, 30].map(d => (
                          <button key={d}
                            onClick={() => emprestarPlano(r, r.produto === 'etiquetas' ? 'completo' : 'etiquetas', d)}
                            className="text-xs font-semibold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 py-1.5 min-h-11">
                            {produtoDe(r.produto === 'etiquetas' ? 'completo' : 'etiquetas').label} · {d} dias
                          </button>
                        ))}
                        <span className="flex items-center gap-1">
                          <input type="number" min="1" max="365" inputMode="numeric" placeholder="dias"
                            value={diasLivres[r.id]?.emprestimo ?? ''}
                            onChange={e => setDiasLivres(v => ({ ...v, [r.id]: { ...v[r.id], emprestimo: e.target.value } }))}
                            aria-label={`Quantos dias de empréstimo de plano para ${r.nome}`}
                            className="w-16 border border-gray-300 rounded-lg px-2 py-1.5 text-xs min-h-11" />
                          <button onClick={() => {
                            const n = lerDias(r, 'emprestimo');
                            if (n) emprestarPlano(r, r.produto === 'etiquetas' ? 'completo' : 'etiquetas', n);
                          }}
                            className="text-xs font-bold text-white bg-polo-navy rounded-lg px-2.5 py-1.5 min-h-11">
                            Emprestar
                          </button>
                        </span>
                        {r.produto_teste && (
                          <button onClick={() => emprestarPlano(r, null, 0)}
                            className="text-xs font-semibold text-red-700 border border-red-200 rounded-lg px-2.5 py-1.5 min-h-11">
                            encerrar
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* O LOGIN DA CASA (23/11/2026, jeito do Magurō): uma conta de
                      acesso por cliente, aberta nos aparelhos dele (bloco
                      Aparelhos, acima). Contas de equipe antigas ainda podem
                      aparecer aqui, marcadas como "conta antiga". */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Login</p>
                    {r.usuarios.length === 0 ? (
                      <p className="text-xs text-gray-600 italic">Sem login</p>
                    ) : (
                      <div className="space-y-1">
                        {r.usuarios.map(u => (
                          <div key={u.id} className="space-y-1.5">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between text-xs gap-x-2">
                            <span className="text-gray-700 min-w-0 break-words">{u.nome || '(sem nome)'}{u.email ? <span className="text-gray-600"> · {u.email}</span> : null}</span>
                            <span className="flex items-center gap-3 flex-shrink-0">
                              {/* ⚠️ SÓ A CONTA DONA, e nunca a da Aurum — a
                                  função recusa as duas de novo; aqui só não
                                  mostra um botão que daria erro. */}
                              {u.cargo === 'diretoria' && u.email && !eContaDaAurum(u.id) && trocaEmail?.id !== u.id && (
                                <button onClick={() => setTrocaEmail({ id: u.id, email: '', repetir: '' })}
                                  className="text-xs font-semibold text-polo-navy underline underline-offset-2 min-h-11">
                                  trocar e-mail
                                </button>
                              )}
                              {/* ⚠️ SÓ PARA QUEM TEM CAIXA DE ENTRADA. As contas
                                  antigas de equipe são `maria.polobeer@contas.aurum.app`,
                                  endereço interno que não recebe nada — o botão ali
                                  seria um e-mail para o vazio. */}
                              {temCaixaDeEntrada(u.email) && (
                                <button onClick={() => mandarLinkSenha(r, u)} disabled={enviandoSenha === u.id}
                                  className="text-xs font-semibold text-polo-navy underline underline-offset-2 min-h-11 disabled:opacity-50">
                                  {enviandoSenha === u.id ? 'enviando…' : 'nova senha'}
                                </button>
                              )}
                              <span className="text-xs text-gray-600 bg-gray-50 px-2 py-0.5 rounded-full">{u.cargo === 'diretoria' ? 'login da casa' : 'conta antiga'}</span>
                            </span>
                          </div>
                          {trocaEmail?.id === u.id && (
                            <div className="bg-polo-beige rounded-lg p-2.5 space-y-2">
                              <p className="text-xs text-gray-700">
                                O cliente passa a entrar e a recuperar a senha pelo e-mail novo. A senha não muda.
                              </p>
                              <input type="email" value={trocaEmail.email} autoComplete="off"
                                onChange={e => setTrocaEmail(v => ({ ...v, email: e.target.value }))}
                                placeholder="E-mail novo" aria-label="E-mail novo"
                                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white" />
                              <input type="email" value={trocaEmail.repetir} autoComplete="off"
                                onChange={e => setTrocaEmail(v => ({ ...v, repetir: e.target.value }))}
                                placeholder="Repita o e-mail novo" aria-label="Repita o e-mail novo"
                                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white" />
                              <div className="flex gap-2">
                                <button onClick={() => setTrocaEmail(null)} disabled={salvandoEmail}
                                  className="flex-1 border border-gray-200 bg-white text-gray-600 font-semibold text-xs py-2.5 rounded-lg">
                                  Cancelar
                                </button>
                                <button onClick={() => trocarEmail(r, u)} disabled={salvandoEmail}
                                  className="flex-1 bg-polo-navy text-polo-gold font-bold text-xs py-2.5 rounded-lg disabled:opacity-60">
                                  {salvandoEmail ? 'Trocando…' : 'Trocar e-mail'}
                                </button>
                              </div>
                            </div>
                          )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* ══ CONTRATO ANUAL (M45) ═════════════════════
                      ⚠️ SEÇÃO PRÓPRIA, com título e explicação, a pedido do
                      dono (11/09/2026): a primeira versão era uma linha cinza
                      "Sem contrato parcelado · marcar contrato" espremida entre
                      os botões de pagamento, e ele não entendeu o que "marcar"
                      fazia. Aqui cada estado diz o que é e o que muda.
                      A parcela fica gravada na conta porque o contrato a
                      congela por 12 meses. A prévia dos juros é do navegador;
                      o valor que vale é o que o banco calcula ao lançar. */}
                  {(() => {
                    const enc = encargos[r.id];
                    const temContrato = !!r.parcela_contrato;
                    const cortesia = (r.regime || 'pagante') !== 'pagante';
                    const previa = temContrato && !cortesia
                      ? calcularEncargo(r.parcela_contrato, r.assinatura_ate) : null;
                    const emDia = !!r.assinatura_ate && new Date(r.assinatura_ate).getTime() > agora;
                    const linhaValor = (rotulo, valor, forte = false) => (<>
                      <dt className={forte ? 'font-bold' : ''}>{rotulo}</dt>
                      <dd className={`text-right tabular-nums ${forte ? 'font-bold' : ''}`}>R$ {fmtPreco(valor)}</dd>
                    </>);
                    return (
                      <div className="px-4 py-2.5 border-b border-gray-50 space-y-2">
                        <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Contrato anual parcelado</p>

                        {parcelaEdit?.id === r.id ? (
                          <div className="bg-polo-beige border border-polo-gold/40 rounded-lg p-2.5 space-y-2">
                            <label htmlFor={`parc-${r.id}`} className="block text-xs font-bold text-polo-navy">
                              Valor da parcela mensal (R$)
                            </label>
                            <input id={`parc-${r.id}`} type="text" inputMode="decimal" value={parcelaEdit.valor}
                              onChange={e => setParcelaEdit(v => ({ ...v, valor: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-2 text-sm bg-white" />
                            <p className="text-xs text-gray-600">
                              O mesmo valor escrito no contrato. Ele fica fixo durante os 12 meses, mesmo que o
                              preço do plano mude.
                            </p>
                            <div className="flex gap-2">
                              <button onClick={() => setParcelaEdit(null)}
                                className="flex-1 text-xs font-semibold text-gray-600 border border-gray-200 rounded-lg py-2 bg-white min-h-11">
                                Cancelar
                              </button>
                              <button onClick={() => salvarParcela(r, parcelaEdit.valor)} disabled={!!gravando}
                                className="flex-1 text-xs font-bold text-polo-gold bg-polo-navy rounded-lg py-2 min-h-11 disabled:opacity-50">
                                {gravando === 'parcela' ? 'Salvando…' : 'Salvar contrato'}
                              </button>
                            </div>
                          </div>
                        ) : !temContrato ? (<>
                          {/* ⚠️ SÓ O PARCELADO SE REGISTRA AQUI. O contrato tem duas
                              formas de pagamento; no À VISTA os 12 meses já estão
                              pagos e basta registrar o pagamento anual. Registrar
                              um cliente à vista daria a ele, no fim do ano,
                              tolerância e juros sobre uma parcela que não existe. */}
                          <p className="text-xs text-gray-600">
                            Use quando o cliente assinar o contrato anual <strong>pagando por mês</strong>: ele ganha{' '}
                            <strong>10 dias de tolerância</strong> antes de o acesso ser suspenso, e os{' '}
                            <strong>juros de atraso</strong> passam a ser calculados sobre a parcela.
                          </p>
                          <p className="text-xs text-gray-600">
                            Contrato pago <strong>à vista</strong> não precisa disto: basta registrar o pagamento
                            do plano anual em Financeiro.
                          </p>
                          <button onClick={() => setParcelaEdit({ id: r.id, valor: fmtPreco(mensalComAparelhos(r.produto, extrasDe(r))) })}
                            className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-3 py-1.5 min-h-11">
                            Registrar contrato parcelado
                          </button>
                        </>) : (<>
                          <div>
                            <p className="text-sm font-bold text-polo-navy">
                              Contrato ativo — R$ {fmtPreco(r.parcela_contrato)}/mês{r.contrato_dia ? `, todo dia ${r.contrato_dia}` : ''}
                            </p>
                            <p className="text-xs text-gray-600">
                              {cortesia ? 'Conta em cortesia: sem juros de atraso enquanto durar.'
                                : emDia ? `Em dia — a próxima parcela vence em ${dataBR(r.assinatura_ate)}.`
                                : st.tipo === 'atraso' ? `Em atraso — o acesso será suspenso em ${dataBR(st.suspendeEm)} se não pagar.`
                                : st.tipo === 'teste' ? `Em teste até ${dataBR(r.teste_ate)}. A 1ª parcela é depois disso.`
                                : st.tipo === 'bloqueado' ? 'A conta está suspensa.'
                                : !r.assinatura_ate ? 'Nenhuma parcela registrada ainda.'
                                : 'Em atraso há mais de 10 dias — o acesso está suspenso.'}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <button onClick={() => setParcelaEdit({ id: r.id, valor: fmtPreco(r.parcela_contrato) })}
                              className="flex-1 text-xs font-semibold text-polo-navy border border-polo-navy/30 rounded-lg py-1.5 min-h-11">
                              Alterar parcela
                            </button>
                            <button onClick={() => salvarParcela(r, null)}
                              className="flex-1 text-xs font-semibold text-red-700 border border-red-200 rounded-lg py-1.5 min-h-11">
                              Encerrar contrato
                            </button>
                          </div>
                        </>)}

                        {temContrato && enc && (
                          <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 space-y-1.5">
                            <p className="text-xs font-bold text-amber-900">Juros lançados — aguardando pagamento</p>
                            <dl className="grid grid-cols-[1fr_auto] gap-x-3 text-xs text-amber-900">
                              {linhaValor('Multa (2%)', enc.multa)}
                              {linhaValor(`Juros (${plural(enc.dias_atraso, 'dia', 'dias')})`, enc.juros)}
                              {linhaValor('Total no QR Code do cliente', enc.valor, true)}
                            </dl>
                            <p className="text-xs text-amber-800">Lançado em {dataBR(enc.lancado_em)}.</p>
                            <div className="flex gap-2">
                              <button onClick={() => baixarEncargo(r, 'pago')}
                                className="flex-1 text-xs font-bold text-white bg-green-700 rounded-lg py-1.5 min-h-11">Já pagou</button>
                              <button onClick={() => baixarEncargo(r, 'dispensar')}
                                className="flex-1 text-xs font-semibold text-gray-700 border border-gray-300 rounded-lg py-1.5 bg-white min-h-11">Dispensar</button>
                            </div>
                          </div>
                        )}

                        {temContrato && !enc && previa && (
                          <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 space-y-1.5">
                            <p className="text-xs font-bold text-red-900">Juros de atraso — {plural(previa.dias, 'dia', 'dias')}</p>
                            <dl className="grid grid-cols-[1fr_auto] gap-x-3 text-xs text-red-900">
                              {linhaValor('Multa (2%)', previa.multa)}
                              {linhaValor('Juros (1% ao mês, por dia)', previa.juros)}
                              {linhaValor('Total', previa.total, true)}
                            </dl>
                            <button onClick={() => lancarEncargo(r, previa)}
                              className="w-full text-xs font-bold text-white bg-red-700 rounded-lg py-2 min-h-11">
                              Cobrar R$ {fmtPreco(previa.total)} na próxima parcela
                            </button>
                            <p className="text-xs text-red-800">
                              O valor entra uma vez no QR Code deste cliente e fica fixo até ele pagar.
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* ══ FINANCEIRO ═════════════════════════════
                      ⚠️ ANTES ISTO ERAM DOIS BOTÕES SOLTOS — "liberar 30 dias"
                      e "dispensar aviso" — e o dinheiro não era registrado em
                      lugar nenhum: a informação de que houve pagamento morria
                      no instante em que o aviso era apagado. Agora um toque
                      grava o pagamento, soma os dias e limpa o aviso (M37). */}
                  <div className="px-4 py-2.5 border-b border-gray-50 space-y-2">
                    <div className="flex flex-wrap gap-2">
                      {cobrando?.id !== r.id && (
                        <button onClick={() => abrirCobranca(r)}
                          className="text-xs font-bold text-white bg-green-700 rounded-lg px-2.5 min-h-11">
                          Registrar pagamento
                        </button>
                      )}
                      <button onClick={() => alternarPagamentos(r)}
                        className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 min-h-11">
                        {pagamentos?.id === r.id ? 'Fechar pagamentos' : 'Pagamentos'}
                      </button>
                      {regimeEdit?.id !== r.id && (
                        <button onClick={() => setRegimeEdit({
                          id: r.id, regime: r.regime || 'pagante',
                          motivo: motivos[r.id]?.regime || '',
                          ate: diaDoBanco(r.cortesia_ate),
                        })}
                          className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 min-h-11">
                          {rotuloRegime(r.regime) ? 'Mudar regime' : 'Tornar cortesia'}
                        </button>
                      )}
                    </div>

                    {/* Registrar pagamento */}
                    {cobrando?.id === r.id && (
                      <div id={`pagamento-${r.id}`} tabIndex={-1} role="group" aria-label={`Registrar pagamento de ${r.nome}`}
                        className="bg-green-50 border border-green-200 rounded-lg p-2.5 space-y-2 outline-none">
                        <p className="text-xs font-bold text-green-900">Registrar pagamento</p>
                        {/* ⚠️ O aviso é de outra coisa (22/12/2026): registrar aqui
                            daria 30 dias por um Pix que não era da mensalidade. */}
                        {r.aviso_pagamento_em && avisoDe(r).aParte && (
                          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                            O aviso deste cliente é de <strong>{avisoDe(r).texto}</strong>, não da mensalidade. Se foi esse o Pix,
                            não registre aqui: toque em &ldquo;recebi&rdquo;, em Desconto e cobrança à parte.
                          </p>
                        )}
                        <div className="flex gap-2">
                          {planosDaConta(r).map(pl => (
                            <button key={pl.id}
                              onClick={() => mudarCobranca(r, { planoId: pl.id })}
                              aria-pressed={cobrando.plano === pl.id}
                              className={`flex-1 text-xs font-bold min-h-11 rounded border
                                ${cobrando.plano === pl.id ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-gray-600 border-gray-200'}`}>
                              {pl.label}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label htmlFor={`pg-valor-${r.id}`} className="block text-xs text-gray-600 mb-0.5">Valor recebido (R$)</label>
                            <input id={`pg-valor-${r.id}`} type="text" inputMode="decimal" value={cobrando.valor}
                              onChange={e => setCobrando(v => ({ ...v, valor: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          </div>
                          <div>
                            <label htmlFor={`pg-dias-${r.id}`} className="block text-xs text-gray-600 mb-0.5">Libera quantos dias</label>
                            <input id={`pg-dias-${r.id}`} type="number" min="0" max="400" value={cobrando.dias}
                              onChange={e => setCobrando(v => ({ ...v, dias: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          </div>
                          <div>
                            <label htmlFor={`pg-quando-${r.id}`} className="block text-xs text-gray-600 mb-0.5">Data do Pix</label>
                            <input id={`pg-quando-${r.id}`} type="date" max={hoje()} value={cobrando.pagoEm}
                              onChange={e => setCobrando(v => ({ ...v, pagoEm: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          </div>
                        </div>
                        {/* o desconto com data vale mês a mês (R1): diz em quantos */}
                        {(() => {
                          const { plano, quando } = cobrancaDe(r, { planoId: cobrando.plano });
                          const d = !(Number(r.parcela_contrato) > 0) && descontoAtivo(descontoDaLinha(r), quando);
                          const n = d ? mesesComDesconto(d, plano.meses, quando) : 0;
                          return n > 0 && n < plano.meses && (
                            <p className="text-xs text-gray-600">
                              O desconto de {rotuloDesconto(d)} acaba em {dataBR(d.ate)}: vale em {n} dos {plano.meses} meses.
                            </p>
                          );
                        })()}
                        {/* com contrato o valor é a parcela, que não muda sozinha */}
                        {extrasDe(r) > 0 && !(Number(r.parcela_contrato) > 0) && (
                          <p className="text-xs text-gray-600">
                            O valor já inclui {plural(extrasDe(r), 'aparelho', 'aparelhos')} a mais (R$ {fmtPreco(ADICIONAL_APARELHO)} cada, por mês).
                          </p>
                        )}
                        {encargos[r.id] && (
                          <label className="flex items-start gap-2 text-xs text-gray-700">
                            <input type="checkbox" checked={!!cobrando.incluiEncargo} className="mt-0.5"
                              onChange={e => mudarCobranca(r, { incluiEncargo: e.target.checked })} />
                            <span>
                              Este pagamento inclui os juros de atraso de R$ {fmtPreco(encargos[r.id].valor)}.
                              Ao registrar, os juros são dados como pagos.
                            </span>
                          </label>
                        )}
                        {/* a mesma lista que o valor soma e que o registro avança */}
                        {cobrancaDe(r, { planoId: cobrando.plano }).impressora.total > 0 && (
                          <label className="flex items-start gap-2 text-xs text-gray-700">
                            <input type="checkbox" checked={!!cobrando.incluiImpressora} className="mt-0.5"
                              onChange={e => mudarCobranca(r, { incluiImpressora: e.target.checked })} />
                            <span>
                              Este pagamento inclui a parcela da impressora: R$ {fmtPreco(cobrancaDe(r, { planoId: cobrando.plano }).impressora.total)}
                              {' '}({cobrancaDe(r, { planoId: cobrando.plano }).impressora.linhas.map(l => `${l.numero} de ${l.de}`).join(', ')}).
                              Ao registrar, a parcela avança.
                            </span>
                          </label>
                        )}
                        <input type="text" value={cobrando.obs} placeholder="Observação (opcional)"
                          aria-label="Observação do pagamento"
                          onChange={e => setCobrando(v => ({ ...v, obs: e.target.value }))}
                          className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                        <div className="flex gap-2">
                          <button onClick={() => setCobrando(null)}
                            className="flex-1 text-xs font-semibold text-gray-600 border border-gray-200 rounded min-h-11 bg-white">Cancelar</button>
                          <button onClick={() => registrarPagamento(r)} disabled={!!gravando}
                            className="flex-1 text-xs font-bold text-white bg-green-700 rounded min-h-11 disabled:opacity-50">
                            {gravando === 'pagamento' ? 'Registrando…' : 'Registrar'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Regime da conta */}
                    {regimeEdit?.id === r.id && (
                      <div className="bg-polo-beige border border-polo-gold/40 rounded-lg p-2.5 space-y-2">
                        <p className="text-xs font-bold text-polo-navy">Regime da conta</p>
                        <div className="flex gap-2">
                          {[['pagante', 'Paga'], ['cortesia', 'Cortesia'], ['parceiro', 'Parceiro']].map(([v, l]) => (
                            <button key={v} onClick={() => setRegimeEdit(x => ({ ...x, regime: v }))}
                              aria-pressed={regimeEdit.regime === v}
                              className={`flex-1 text-xs font-bold min-h-11 rounded border
                                ${regimeEdit.regime === v ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-gray-600 border-gray-200'}`}>
                              {l}
                            </button>
                          ))}
                        </div>
                        {regimeEdit.regime !== 'pagante' && (<>
                          <input type="text" value={regimeEdit.motivo}
                            placeholder="Por que não paga? (obrigatório)" aria-label="Motivo da cortesia"
                            onChange={e => setRegimeEdit(x => ({ ...x, motivo: e.target.value }))}
                            className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          <div>
                            <label htmlFor={`rg-ate-${r.id}`} className="block text-xs text-gray-600 mb-0.5">
                              Até quando (deixe vazio para sem prazo)
                            </label>
                            <input id={`rg-ate-${r.id}`} type="date" value={regimeEdit.ate}
                              onChange={e => setRegimeEdit(x => ({ ...x, ate: e.target.value }))}
                              className="w-full border border-gray-200 rounded px-2 py-1.5 text-sm bg-white" />
                          </div>
                          <p className="text-xs text-gray-600">
                            Conta de cortesia sai da fila de cobrança e não entra na receita.
                          </p>
                        </>)}
                        <div className="flex gap-2">
                          <button onClick={() => setRegimeEdit(null)}
                            className="flex-1 text-xs font-semibold text-gray-600 border border-gray-200 rounded min-h-11 bg-white">Cancelar</button>
                          <button onClick={() => salvarRegime(r)}
                            className="flex-1 text-xs font-bold text-polo-gold bg-polo-navy rounded min-h-11">Salvar</button>
                        </div>
                      </div>
                    )}

                    {/* Histórico de pagamentos */}
                    {pagamentos?.id === r.id && (
                      <div>
                        {pagamentos.carregando && <p className="text-xs text-gray-600 animate-pulse">Carregando…</p>}
                        {pagamentos.erro && (
                          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">{pagamentos.erro}</p>
                        )}
                        {!pagamentos.carregando && !pagamentos.erro && pagamentos.itens.length === 0 && (
                          <p className="text-xs text-gray-600">
                            Nenhum pagamento registrado ainda. O primeiro aparece aqui assim que você registrar.
                          </p>
                        )}
                        <div className="max-h-52 overflow-y-auto divide-y divide-gray-50">
                          {pagamentos.itens.map(pg => (
                            <div key={pg.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                              <span className="min-w-0">
                                <span className="block text-gray-700">{dataBR(pg.pago_em)} · {NOMES_DO_PAGAMENTO[pg.plano] || pg.plano || '—'}</span>
                                {(pg.observacao || pg.contas_extras > 0) && (
                                  <span className="block text-gray-500 truncate">
                                    {pg.contas_extras > 0 ? `${plural(pg.contas_extras, 'aparelho', 'aparelhos')} a mais · ` : ''}{pg.observacao || ''}
                                  </span>
                                )}
                              </span>
                              <span className="font-bold text-polo-navy flex-shrink-0 tabular-nums">
                                {brlAdmin(Number(pg.valor) + Number(pg.valor_extras || 0))}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ⚠️ USO DA CONTA — o painel mostrava o que a Aurum vendeu e
                      nada do que o cliente faz. Na hora de renovar ou de
                      socorrer, "entrou quando?" e "chegou a cadastrar item?"
                      separam duas conversas opostas: quem não usa e quem não
                      CONSEGUIU usar. Números só, nunca conteúdo (M36). */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <button onClick={() => alternarUso(r)}
                      className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 min-h-11">
                      {uso?.id === r.id ? 'Fechar uso' : 'Uso da conta'}
                    </button>
                    {/* ⚠️ Ao lado do uso de propósito: as duas respondem "o que
                        andou acontecendo nesta conta" — uma pelo lado do
                        cliente, outra pelo nosso. */}
                    <button onClick={() => alternarLog(r)}
                      className="ml-2 text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 min-h-11">
                      {log?.id === r.id ? 'Fechar registro' : 'O que fizemos aqui'}
                    </button>
                    {log?.id === r.id && (
                      <div className="mt-2">
                        {log.carregando && <p className="text-xs text-gray-600 animate-pulse">Carregando…</p>}
                        {log.erro && (
                          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">{log.erro}</p>
                        )}
                        {!log.carregando && !log.erro && log.itens.length === 0 && (
                          <p className="text-xs text-gray-600">
                            Nada registrado ainda. A partir de agora, tudo que a Aurum mexer
                            nesta conta aparece aqui.
                          </p>
                        )}
                        <div className="max-h-64 overflow-y-auto divide-y divide-gray-50">
                          {log.itens.map(l => ({ ...l, ...linhaDoRegistro(l) })).map(l => (
                            <div key={l.id} className="py-1.5">
                              <p className="text-xs text-gray-700">
                                <strong>{l.titulo}</strong>
                                <span className="text-gray-500"> · {dataHoraBR(l.criado_em)} · {l.feito_por}</span>
                              </p>
                              {/* Uma linha por campo que mudou, em vez do JSON cru:
                                  quem lê isto está com o cliente no telefone. */}
                              {l.linhas.map(({ campo, de, para }) => (
                                <p key={campo} className="text-xs text-gray-600 pl-2 break-words">
                                  {campo}: {de !== null && <><span className="line-through">{de}</span>{' → '}</>}<strong>{para}</strong>
                                </p>
                              ))}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {uso?.id === r.id && (
                      <div className="mt-2">
                        {uso.carregando && <p className="text-xs text-gray-600 animate-pulse">Carregando…</p>}
                        {uso.erro && (
                          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
                            {uso.erro}
                          </p>
                        )}
                        {!uso.carregando && !uso.erro && uso.dados && (
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-gray-600">
                            <span>Último acesso: <strong>{dataHoraOuNunca(uso.dados.ultimo_acesso)}</strong></span>
                            <span>Última gravação: <strong>{dataHoraOuNunca(uso.dados.ultima_gravacao)}</strong></span>
                            <span>Itens cadastrados: <strong>{uso.dados.itens ?? 0}</strong></span>
                            <span>Etiquetas impressas: <strong>{uso.dados.etiquetas ?? 0}</strong></span>
                            <span>Lançamentos: <strong>{uso.dados.registros ?? 0}</strong></span>
                            <span>Logins ativos: <strong>{uso.dados.usuarios_ativos ?? 0}/{uso.dados.usuarios ?? 0}</strong></span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Dados e restauração — a rede de segurança contra perda
                      de cadastro. O banco guarda as versões sozinho (M31); aqui
                      é só onde se devolve. */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <button onClick={() => alternarHistorico(r)}
                      className="text-xs font-bold text-polo-navy border border-polo-navy/30 rounded-lg px-2.5 min-h-11">
                      {historico?.id === r.id ? 'Fechar histórico' : 'Histórico e restaurar'}
                    </button>
                    {historico?.id === r.id && (
                      <div className="mt-2">
                        {historico.carregando && <p className="text-xs text-gray-600 animate-pulse">Carregando…</p>}
                        {historico.erro && (
                          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
                            {historico.erro}
                          </p>
                        )}
                        {!historico.carregando && !historico.erro && historico.itens.length === 0 && (
                          <p className="text-xs text-gray-600">
                            Ainda não há versões guardadas. A primeira aparece quando o cliente
                            alterar algo do cadastro ou das configurações.
                          </p>
                        )}
                        {historico.itens.length > 0 && !r.podeMexer && (
                          <p className="text-xs text-gray-600 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                            Para devolver uma versão, peça que o cliente autorize &ldquo;Ver e editar&rdquo; em Administração → Conta → Suporte remoto.
                          </p>
                        )}
                        <div className="max-h-64 overflow-y-auto divide-y divide-gray-50">
                          {historico.itens.map(h => (
                            <div key={h.id} className="flex items-center justify-between gap-2 py-1.5">
                              <div className="min-w-0">
                                <p className="text-xs text-gray-800 truncate">{nomeDoc(h.chave)}</p>
                                <p className="text-xs text-gray-600">
                                  {dataHoraBR(h.criado_em)}
                                  {h.itens != null ? ` · ${plural(h.itens, 'item', 'itens')}` : ''}
                                </p>
                              </div>
                              <button onClick={() => restaurar(r, h)} disabled={!r.podeMexer}
                                className="text-xs font-bold text-polo-navy border border-gray-300 rounded-lg px-2 min-h-11 flex-shrink-0 disabled:opacity-40">
                                Restaurar
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Cadastro — CNPJ, WhatsApp, cidade. O WhatsApp é por onde
                      a Aurum fala com o cliente e o CNPJ identifica a conta na
                      cobrança: errar a digitação deixava a conta incontactável
                      sem conserto nenhum. */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Cadastro</p>
                      {editandoCadastro?.id !== r.id && (
                        <button onClick={() => setEditandoCadastro({
                          id: r.id, cnpj: r.cnpj || '', whatsapp: r.whatsapp || '',
                          cidade: r.cidade || '', uf: r.uf || '',
                        })} className="text-xs text-gray-600 border border-gray-300 rounded px-1.5 min-h-11">
                          editar
                        </button>
                      )}
                    </div>
                    {editandoCadastro?.id === r.id ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          {[['cnpj', 'CNPJ', '00.000.000/0001-00'], ['whatsapp', 'WhatsApp', '(81) 99999-9999']].map(([k, l, ph]) => (
                            <label key={k} className="block">
                              <span className="text-xs text-gray-600">{l}</span>
                              <input value={editandoCadastro[k]} placeholder={ph}
                                onChange={e => setEditandoCadastro(c => ({ ...c, [k]: e.target.value }))}
                                className="w-full border border-gray-300 rounded px-2 py-1 text-xs text-gray-900" />
                            </label>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <label className="block flex-1 min-w-0">
                            <span className="text-xs text-gray-600">Cidade</span>
                            <input value={editandoCadastro.cidade}
                              onChange={e => setEditandoCadastro(c => ({ ...c, cidade: e.target.value }))}
                              className="w-full border border-gray-300 rounded px-2 py-1 text-xs text-gray-900" />
                          </label>
                          <label className="block" style={{ flex: '0 0 4rem' }}>
                            <span className="text-xs text-gray-600">UF</span>
                            <input value={editandoCadastro.uf} maxLength={2}
                              onChange={e => setEditandoCadastro(c => ({ ...c, uf: e.target.value.toUpperCase() }))}
                              className="w-full border border-gray-300 rounded px-2 py-1 text-xs text-gray-900" />
                          </label>
                        </div>
                        <div className="flex gap-2">
                          <button onClick={() => salvarCadastro(r)}
                            className="text-xs font-bold bg-polo-navy text-polo-gold rounded px-3 min-h-11">Salvar</button>
                          <button onClick={() => setEditandoCadastro(null)}
                            className="min-h-11 text-xs text-gray-600 px-2">Cancelar</button>
                        </div>
                        <p className="text-xs text-gray-500">Campo em branco não apaga o que já está gravado.</p>
                      </div>
                    ) : (
                      <p className="text-xs text-gray-700">
                        {[r.cnpj && `CNPJ ${r.cnpj}`, r.whatsapp, [r.cidade, r.uf].filter(Boolean).join(' - ')]
                          .filter(Boolean).join(' · ') || <span className="text-gray-500">sem dados de cadastro</span>}
                      </p>
                    )}
                  </div>

                  {/* Produto contratado (upgrade/downgrade comercial) */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Produto contratado</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {['etiquetas', 'completo'].map(id => {
                        const sel = (r.produto || 'completo') === id;
                        return (
                          <button key={id} onClick={() => mudarProduto(r, id)} disabled={sel}
                            className={`text-xs font-bold rounded-lg px-2.5 min-h-11 border
                              ${sel ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'text-polo-navy border-gray-300'}`}>
                            {produtoDe(id).label} · R$ {fmtPreco(produtoDe(id).precoMes)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* ⚠️ ATIVAR PLANO PAGO É REGISTRAR O PAGAMENTO (22/12/2026).
                      Estes botões só somavam dias: o histórico ficava sem o
                      pagamento, e a parcela da impressora e os juros, já pagos,
                      voltavam no Pix do mês seguinte. Agora abrem o formulário
                      do Financeiro com o plano, o valor e os dias. Dia de graça
                      é a linha de baixo. */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Ativar plano pago</p>
                    <div className="flex flex-wrap items-center gap-1.5 mb-2">
                      {/* ⚠️ O preço mostrado é o DESTE restaurante. Com dois produtos,
                          "Semestral" sozinho não diz se o Pix esperado é R$1.458 ou
                          R$2.700 — e é aqui que o dono confere o que caiu na conta. */}
                      {planosDaConta(r).map(p => (
                        <button key={p.id} onClick={() => abrirCobranca(r, p.id)}
                          className="text-xs font-bold text-polo-gold bg-polo-navy rounded-lg px-2.5 min-h-11">
                          {p.label} (+{p.dias}d) · {brlAdmin(cobrancaDe(r, { planoId: p.id }).valor)}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Cortesia (dias avulsos)</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[7, 14, 30, 90].map(d => (
                        <button key={d} onClick={() => liberarDias(r, d)} disabled={!!gravando}
                          className="text-xs font-bold text-polo-navy border border-polo-navy rounded-lg px-2.5 min-h-11 disabled:opacity-50">
                          +{d}d
                        </button>
                      ))}
                      <input aria-label="dias" type="number" min="1" max="400" inputMode="numeric" placeholder="dias"
                        value={diasCustom[r.id] || ''}
                        onChange={e => setDiasCustom(p => ({ ...p, [r.id]: e.target.value }))}
                        className="w-16 border border-gray-200 rounded-lg px-2 text-xs min-h-11" />
                      <button onClick={() => {
                          const d = parseInt(diasCustom[r.id]);
                          if (!d || d < 1 || d > 400) { toast('Digite entre 1 e 400 dias.', 'aviso'); return; }
                          liberarDias(r, d);
                        }}
                        className="text-xs font-bold bg-polo-navy text-polo-gold rounded-lg px-2.5 min-h-11">
                        Liberar
                      </button>
                    </div>

                    {/* ⚠️ SUBSTITUI, não soma — e o rótulo diz isso, porque os
                        dois controles ficam um embaixo do outro e a diferença
                        entre "+30d" e "vence em" é exatamente onde se erra.
                        Deixar vazio e salvar TIRA a assinatura. */}
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mt-3 mb-1.5">
                      Vencimento exato (substitui a data)
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input type="date"
                        aria-label={`Data de vencimento de ${r.nome}`}
                        value={vencCustom[r.id] ?? diaDoBanco(r.assinatura_ate)}
                        onChange={e => setVencCustom(p => ({ ...p, [r.id]: e.target.value }))}
                        className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs" />
                      <button onClick={() => definirVencimento(r, vencCustom[r.id] ?? diaDoBanco(r.assinatura_ate))}
                        className="text-xs font-bold bg-polo-navy text-polo-gold rounded-lg px-2.5 min-h-11">
                        Gravar data
                      </button>
                      <button onClick={() => definirVencimento(r, '')}
                        className="text-xs font-bold text-red-700 border border-red-300 rounded-lg px-2.5 min-h-11">
                        Tirar assinatura
                      </button>
                    </div>
                  </div>

                  {/* Suspender / reativar. ⚠️ O "limite de usuários" (vagas de
                      contas da equipe) saiu em 24/11/2026: login da casa, e o
                      que se conta agora são os APARELHOS (bloco acima). */}
                  <div className="px-4 py-2.5 border-b border-gray-50 flex items-center justify-end gap-2">
                    <button onClick={() => alternarBloqueio(r)}
                      className={`text-xs font-bold rounded-lg px-2.5 min-h-11 ${r.bloqueado ? 'bg-green-600 text-white' : 'bg-red-100 text-red-700'}`}>
                      {r.bloqueado ? 'Reativar conta' : 'Suspender conta'}
                    </button>
                  </div>

                  {/* ⚠️ ZONA DE PERIGO, no fim do cartão e visualmente separada
                      do resto. Os Termos prometem exclusão definitiva em até 4
                      dias úteis (cláusula 15) e não havia ferramenta nenhuma —
                      a saída era escrever DELETE à mão no banco. A trava real
                      é o nome digitado, conferido no BANCO (M38); a cópia é
                      baixada antes, porque sair sem cópia é o único erro desta
                      tela que não tem conserto. */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <details>
                      <summary className="text-xs font-bold text-red-700 cursor-pointer min-h-11 content-center">
                        Apagar esta conta
                      </summary>
                      <div className="mt-2 bg-red-50 border border-red-200 rounded-lg p-2.5 space-y-2">
                        <p className="text-xs text-red-800">
                          Some tudo: itens, lançamentos, etiquetas, histórico, feedback, o login e
                          os aparelhos. Fica só o financeiro, em &ldquo;Contas apagadas&rdquo;. Uma cópia é
                          baixada antes, e você precisa digitar o nome do restaurante para confirmar.
                        </p>
                        <button onClick={() => apagarRestaurante(r)}
                          className="text-xs font-bold text-white bg-red-700 rounded-lg px-3 py-2 min-h-11">
                          Apagar &ldquo;{r.nome}&rdquo; definitivamente
                        </button>
                      </div>
                    </details>
                  </div>

                  {/* Notas internas (invisíveis ao cliente) */}
                  <div className="px-4 py-2.5 border-b border-gray-50">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Notas internas (só você vê)</p>
                    <div className="flex gap-1.5">
                      <input aria-label="Ex: VIP · WhatsApp (81) 9" type="text" value={notasLocal[r.id] ?? ''} placeholder="Ex: VIP · WhatsApp (81) 9…"
                        onChange={e => setNotasLocal(p => ({ ...p, [r.id]: e.target.value }))}
                        className="flex-1 border border-gray-200 rounded-lg px-2 py-1.5 text-xs" />
                      <button onClick={() => salvarNotas(r)}
                        className="min-h-11 text-xs font-semibold text-gray-600 border border-gray-200 rounded-lg px-2.5">Salvar</button>
                    </div>
                  </div>

                  {/* Acesso de suporte */}
                  <div className="px-4 py-3">
                    {r.suporteAtivo ? (
                      <button
                        onClick={() => entrarNaCasa(r)} disabled={entrando === r.id}
                        className={`w-full disabled:opacity-60 font-bold text-xs min-h-11 rounded-lg ${r.podeMexer ? 'bg-red-600 text-white' : 'bg-polo-navy text-polo-gold'}`}>
                        {entrando === r.id ? 'Abrindo…' : r.podeMexer ? 'Entrar como este restaurante (pode EDITAR)' : 'Ver como este restaurante (somente leitura)'}
                      </button>
                    ) : (
                      <p className="text-xs text-gray-600 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                        Para ver os dados deste restaurante, peça que ele autorize o suporte em Administração → Conta → Suporte remoto.
                      </p>
                    )}
                  </div>
                  </>)}
                </div>
              );
            })}
            <ContasApagadas rodada={apagadas} />
          </>
        )}
      </div>
    </Layout>
  );
}
