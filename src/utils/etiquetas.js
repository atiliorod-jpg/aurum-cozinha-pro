// Montagem dos campos da etiqueta profissional de validade (padrão Aurum).
// Serve todas as origens: entrada real, produção, reimpressão do histórico,
// impressão sob demanda do catálogo e etiquetas avulsas (itens fora do estoque).

import { addDias } from './datas';
import { fmtData, fmtHora, hoje } from './formatters';
import { prazoDe, prazosDoProduto } from './armazenamento';
import { validadeDoPrazo, temPrazo } from './metodos';

// Configuração padrão da etiqueta (sobrescrita por prefs.etiquetaConfig, em Config → Sistema)
// ⚠️ TAMANHO ÚNICO, 60 x 50 mm, e isto é decisão de produto, não limitação.
// O sistema é vendido junto com a impressora (Tomate MDK-022) e o rolo 60x50,
// que é o mais comum de etiqueta de validade no mercado brasileiro. Deixar o
// tamanho aberto criava uma classe inteira de problema que só aparece no
// papel: app dizendo 60x50, driver dizendo outra coisa, e a etiqueta saindo
// deslocada sem nenhuma mensagem de erro. Ninguém na cozinha tem como
// diagnosticar isso. Um número só, dos dois lados, e o defeito deixa de existir.
//
// ⚠️ O GERADOR TSPL CONTINUA PARAMETRIZADO de propósito (tem teste com 40x30):
// travar é escolha da interface, não do desenho. No dia em que entrar outro
// modelo de impressora, muda aqui e o resto acompanha.
export const LARGURA_ETIQUETA_MM = 60;
export const ALTURA_ETIQUETA_MM = 50;

export const ETIQUETA_CONFIG_PADRAO = {
  larguraMm: LARGURA_ETIQUETA_MM,
  alturaMm: ALTURA_ETIQUETA_MM,
  // ⚠️ LIGADO desde 30/09/2026 (baixa pela etiqueta, M59) — mas SÓ O PRO
  // imprime QR: quem decide é `qrNaEtiqueta`, que olha o plano. No plano
  // Etiquetas não há tela que leia o código, e ele só ocuparia papel.
  incluirQR: true,
  campos: {
    restaurante: true, validade: true, fabricacao: true, armazenamento: true,
    responsavel: true, marca: true, sif: true, estabelecimento: true,
    // ⚠️ LOTE DO FABRICANTE — o número impresso na caixa que veio do
    // fornecedor, NÃO o id interno do QR (esse é `loteId`, outra coisa). É o
    // que liga o pote na câmara ao recall do frigorífico: sem ele, "lote X foi
    // recolhido" não tem como ser respondido depois de porcionar.
    // Nasce ligado, mas só sai no papel quando alguém preenche.
    lote: true,
    // ⚠️ DESLIGADO por padrão. É a validade impressa na embalagem do
    // fabricante — não muda o vencimento da etiqueta, e mais um campo para a
    // equipe preencher a cada impressão. Quem precisa de rastreio de lote liga
    // em Configurações e ganha junto o alerta de validade estourada.
    valOriginal: false,
  },
  // ⚠️ DESLIGADO por padrão, e ligável pelo dono. Veio de um erro real dele:
  // imprimiu um lote inteiro, só viu depois que o RESP. saiu em branco e teve
  // que refazer — rolo gasto e trabalho repetido. Onde a etiqueta é documento
  // sanitário, o responsável não é opcional; onde é só identificação, exigir
  // atrapalharia. Por isso é escolha da casa, não regra nossa.
  exigirResponsavel: false,
};

// Junta a config salva nas prefs com os padrões (tolerante a chaves faltando)
export const configEtiqueta = (prefs) => ({
  ...ETIQUETA_CONFIG_PADRAO,
  ...(prefs?.etiquetaConfig || {}),
  // ⚠️ O TAMANHO VEM DEPOIS do que está salvo, e é de propósito: contas que
  // chegaram a salvar outra medida quando o campo existia voltam para 60x50
  // sozinhas. Se ficasse antes, o valor antigo continuaria mandando e a pessoa
  // não teria mais onde mexer para consertar.
  larguraMm: LARGURA_ETIQUETA_MM,
  alturaMm: ALTURA_ETIQUETA_MM,
  campos: { ...ETIQUETA_CONFIG_PADRAO.campos, ...(prefs?.etiquetaConfig?.campos || {}) },
});

/** O que sai na linha VALIDADE quando vale a da embalagem e ninguém a digitou. */
export const VER_EMBALAGEM = 'VER EMBALAGEM';

/**
 * Monta os campos prontos para renderizar numa etiqueta.
 *
 * - `validade` pronta (vinda de um registro real) tem prioridade;
 *   senão é calculada por `diasValidade` (avulsas) ou pelos prazos do
 *   produto conforme o armazenamento (congelado/resfriado).
 * - `tipoData` muda o rótulo da data: 'fabricacao' → "MANIPULAÇÃO",
 *   'abertura' → "ABERTURA" (itens tipo "Leite aberto").
 * - `hora` (HH:MM) é a hora da impressão — aparece junto das datas de
 *   manipulação/validade, como nas etiquetas profissionais.
 * - `horasValidade`/`minutosValidade` (Lote 11): o prazo do método também
 *   em horas. Aí a validade é a conta de verdade (14:30 + 2 h = 16:30), e a
 *   hora sai mesmo com `mostrarHora` desligado.
 */
export function montarCamposEtiqueta({
  nome,
  dataFabricacao,
  tipoData = 'fabricacao',
  armazenamento = null,
  restauranteNome = '',
  responsavel = '',
  validade = null,
  diasValidade = null,
  produto = null,
  medida = '',
  valOriginal = null,
  marca = '',
  sif = '',
  lote = '',
  hora = '',
  loteId = null,
  // ⚠️ Nome e faixa do estado de armazenamento entram COMO PARÂMETRO, já
  // resolvidos pelo chamador a partir de prefs (ver utils/armazenamento.js).
  // Passar `prefs` para dentro deste util acoplaria uma função pura ao estado
  // do app e tiraria dela o que a torna testável. Quando não vêm, o
  // comportamento antigo (congelado/resfriado) continua valendo — é o que
  // mantém funcionando qualquer chamada vinda de cache ou rascunho velho.
  armazenamentoNome = '',
  armazenamentoFaixa = '',
  // ── Lote 11: métodos de conservação (ver utils/metodos.js) ──
  estadoNome = '',
  horasValidade = 0,
  minutosValidade = 0,
  // a validade pronta (reimpressão) com a hora DELA, quando era outra
  validadeHora = '',
  // reimpressão da que saiu só com o dia (a data do fabricante não tem hora)
  validadeSemHora = false,
  mostrarHora = true,
  // "Não vence depois de aberto" (ver valeAEmbalagem): sem prazo próprio, a
  // validade é a da embalagem
  valeEmbalagem = false,
}) {
  const horasV = Number(horasValidade) || 0, minutosV = Number(minutosValidade) || 0;
  let dias = parseFloat(diasValidade) || 0;
  if (!dias && !horasV && !minutosV && produto && armazenamento) {
    dias = prazoDe(produto, armazenamento);
  }
  // Só dias: a conta de sempre, e a validade repete a hora da manipulação.
  const calculada = horasV || minutosV
    ? validadeDoPrazo(dataFabricacao, hora, { dias, horas: horasV, minutos: minutosV })
    : { validade: dias > 0 && dataFabricacao ? addDias(dataFabricacao, dias) : null, validadeHora: hora };
  const validadeCalc = validade || calculada.validade;
  const horaDaValidade = validade ? (validadeHora || hora) : calculada.validadeHora;
  // ⚠️ Prazo em horas mostra a hora SEMPRE: "vence 14/10" de um molho que dura
  // 2 h não diz quando jogar fora. A chave só esconde a hora do prazo em dias.
  const exibirHora = mostrarHora !== false || horasV > 0 || minutosV > 0
    || (!!validadeHora && validadeHora !== hora);
  // ⚠️ O ERRO QUE ESTE CAMPO EXISTE PARA PEGAR: porcionar um produto cuja
  // embalagem vence antes do prazo da casa faz a etiqueta imprimir uma validade
  // MAIOR que a do fabricante. Grave e invisível — ninguém confere de cabeça.
  // Comparação de strings ISO (AAAA-MM-DD), que é o formato dos dois lados.
  const passaDoFornecedor = !!(valOriginal && validadeCalc && validadeCalc > valOriginal);
  // ⚠️ E A ETIQUETA SAI COM A DATA DO FABRICANTE (decisão do dono, 03/11/2026).
  // A validade não se muda mais na hora de imprimir, então o antigo "reduza os
  // dias" ficou impossível. Vale a menor das duas — e sem hora: o fabricante
  // dá o dia, e inventar uma hora seria pior que não pôr.
  // ⚠️ "NÃO VENCE DEPOIS DE ABERTO": sem prazo da casa, vale a data da
  // embalagem. Sem ela digitada, o papel DIZ onde olhar — nunca uma data
  // inventada, e nunca uma etiqueta muda sobre a validade.
  // (na reimpressão a validade vem pronta: é a mesma data da embalagem)
  const daEmbalagem = valeEmbalagem && (!validadeCalc || validadeCalc === valOriginal);
  const validadeFinal = passaDoFornecedor || daEmbalagem ? (valOriginal || null) : validadeCalc;
  const horaFinal = passaDoFornecedor || daEmbalagem || validadeSemHora ? '' : horaDaValidade;
  const comHora = (dataFmt, h = hora) => dataFmt && h && exibirHora ? `${dataFmt} - ${h}` : dataFmt;

  return {
    nome: nome || produto?.nome || '',
    tipoData,
    rotuloData: tipoData === 'abertura' ? 'ABERTURA' : 'MANIPULAÇÃO',
    dataFabricacao: dataFabricacao || null,
    dataFabricacaoFmt: dataFabricacao ? comHora(fmtData(dataFabricacao)) : '',
    validade: validadeFinal,
    validadeFmt: validadeFinal ? comHora(fmtData(validadeFinal), horaFinal) : daEmbalagem ? VER_EMBALAGEM : '',
    validadeHora: validadeFinal && exibirHora ? (horaFinal || '') : '',
    daEmbalagem,
    // a data saiu sem hora, numa etiqueta que mostra hora
    validadeSemHora: !!validadeFinal && !!hora && exibirHora && !horaFinal,
    mostrarHora: exibirHora,
    valOriginal: valOriginal || null,
    // a mesma data já está na linha VALIDADE: não sai duas vezes
    valOriginalFmt: valOriginal && !daEmbalagem ? fmtData(valOriginal) : '',
    passaDoFornecedor,
    armazenamento,
    // Nome resolvido pelo chamador; sem ele, o par fixo de sempre.
    // O estado da casa vem junto: "RESFRIADO · PISTA FRIA".
    armazenamentoLabel: [
      armazenamentoNome ? armazenamentoNome.toUpperCase()
        : armazenamento === 'congelado' ? 'CONGELADO'
        : armazenamento === 'resfriado' ? 'RESFRIADO'
        : '',
      (estadoNome || '').toUpperCase(),
    ].filter(Boolean).join(' · '),
    estadoNome: estadoNome || '',
    // Faixa de temperatura ("-18°C a -12°C") — sai ao lado do nome na etiqueta.
    // Vazia quando o restaurante não preencheu: a linha continua válida só com
    // o nome, e imprimir uma faixa inventada seria pior que não imprimir.
    armazenamentoFaixa: armazenamentoFaixa || '',
    medida: medida || '',
    marca: marca || '',
    sif: sif || '',
    lote: lote || '',
    // ⚠️ SIF E LOTE DIVIDEM UMA LINHA na etiqueta, e não é economia à toa: com
    // val. original + marca + SIF + lote em linhas próprias o corpo passava por
    // cima do rodapé por 0,6 mm — o RESP. imprimia em cima do nome da casa.
    // São os dois números do fornecedor e andam juntos na prática. Sozinho,
    // cada um ocupa a linha inteira, com o rótulo só dele.
    sifLoteRotulo: sif && lote ? 'SIF / LOTE:' : sif ? 'SIF:' : lote ? 'LOTE:' : '',
    sifLoteValor: [sif, lote].filter(Boolean).join(' · '),
    restauranteNome: restauranteNome || '',
    responsavel: responsavel || '',
    hora: hora || '',
    loteId: loteId || null,
  };
}

// ── Ciclo de vida da etiqueta impressa ────────────────────────
// Enquanto a etiqueta não é contada nem descartada ela está VÁLIDA; passou da
// data, VENCIDA; contada numa conferência, ainda em uso; consumida/descartada,
// encerrada. É isso que permite responder "este pote ainda está na prateleira?".
export const STATUS_ETIQUETA = {
  valida: { label: 'Válida', cor: 'text-green-700 bg-green-100' },
  vencida: { label: 'Vencida', cor: 'text-red-700 bg-red-100' },
  consumida: { label: 'Consumida', cor: 'text-gray-600 bg-gray-100' },
  descartada: { label: 'Descartada', cor: 'text-orange-700 bg-orange-100' },
};

/**
 * A etiqueta venceu AGORA? O jeito único de responder: Validades, a folha de
 * baixa, a leitura do QR e o motivo da perda perguntam aqui.
 * ⚠️ `agora` (HH:MM) só conta para etiqueta com `validadeHora` — a de prazo
 * em horas (Lote 11): a pista quente de 2 h vence às 16:30, não à meia-noite,
 * e a de 22:00 + 4 h vence às 02:00 do outro dia. A de prazo em dias continua
 * vencendo na virada do dia, como sempre.
 * ⚠️ QUEM ESQUECE O `agora` USA O RELÓGIO (22/12/2026). Ele era opcional e
 * NENHUMA tela passava: o pote vencido ao meio-dia ficava "vence hoje" até a
 * meia-noite e saía pelo QR sem aviso.
 */
export function venceuAgora(etq, hojeISO = hoje(), agora = fmtHora()) {
  if (!etq?.validade) return false;
  if (etq.validade !== hojeISO) return etq.validade < hojeISO;
  return !!agora && !!etq.validadeHora && etq.validadeHora <= agora;
}

/** Status efetivo: o vencimento é derivado da data, não precisa ser gravado. */
export function statusEtiqueta(etq, hojeISO, agora) {
  if (!etq) return 'valida';
  if (etq.status === 'consumida' || etq.status === 'descartada') return etq.status;
  return venceuAgora(etq, hojeISO, agora) ? 'vencida' : 'valida';
}

/**
 * Etiquetas velhas não podem crescer para sempre no catálogo. Mantém as que
 * ainda importam: tudo que não foi encerrado, mais o histórico recente.
 */
export const MAX_ETIQUETAS_GUARDADAS = 4000;

export function podarEtiquetas(lista = [], hojeISO, diasHistorico = 120) {
  const menos = (dias) => new Date(new Date(hojeISO).getTime() - dias * 86400000).toISOString().slice(0, 10);
  const limiteHistorico = menos(diasHistorico);
  const limiteVencida = menos(30);

  const mantidas = lista.filter(e => {
    const st = statusEtiqueta(e, hojeISO);
    // ainda pode estar na prateleira → fica
    if (st === 'valida') return true;
    // vencida NÃO fica para sempre: 30 dias depois do vencimento aquele pote
    // certamente já saiu. Sem este corte nada era podado de verdade — o
    // catálogo crescia sem limite e acabaria estourando a cota do localStorage.
    if (st === 'vencida') return (e.validade || '') >= limiteVencida;
    // encerrada (consumida/descartada) → só o histórico recente
    return (e.impressoEm || '') >= limiteHistorico;
  });

  // Rede de segurança: mesmo com as regras acima, um volume anormal não pode
  // inchar o documento. Mantém as mais recentes.
  if (mantidas.length <= MAX_ETIQUETAS_GUARDADAS) return mantidas;
  return [...mantidas]
    .sort((a, b) => (b.impressoEm || '').localeCompare(a.impressoEm || ''))
    .slice(0, MAX_ETIQUETAS_GUARDADAS);
}

/**
 * MAIS USADOS — o atalho do topo da tela Etiquetar (23/09/2026, pedido do dono).
 *
 * A cozinha etiqueta quase sempre os mesmos 10 a 15 itens, espalhados numa
 * lista de 60 a 200. Aqui: os itens ATIVOS mais etiquetados nos últimos
 * `dias` (contando o papel: `copias`), até `max`. Entre os escolhidos, ordem
 * ALFABÉTICA — se a ordem seguisse a contagem, os blocos trocariam de lugar
 * ao longo do dia e a mão erraria o item. Com menos de `minimo`, nada: um
 * atalho de um item só não poupa toque nenhum.
 */
export function maisUsados(impressas, produtosAtivos, hojeISO, { dias = 14, max = 8, minimo = 2 } = {}) {
  if (!hojeISO) return [];
  const desde = new Date(new Date(hojeISO).getTime() - (dias - 1) * 86400000).toISOString().slice(0, 10);
  const ativos = new Map((produtosAtivos || []).filter(p => p && p.id && p.ativo !== false).map(p => [p.id, p]));
  const conta = new Map();
  for (const e of impressas || []) {
    if (!e || !ativos.has(e.produtoId)) continue;
    const dia = e.impressoEm || '';
    if (dia < desde || dia > hojeISO) continue;
    conta.set(e.produtoId, (conta.get(e.produtoId) || 0) + (Number(e.copias) || 1));
  }
  const porNome = (a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR', { sensitivity: 'base' });
  const escolhidos = [...conta.entries()]
    .sort((a, b) => b[1] - a[1] || porNome(ativos.get(a[0]), ativos.get(b[0])))
    .slice(0, max)
    .map(([id]) => ativos.get(id));
  return escolhidos.length < minimo ? [] : escolhidos.sort(porNome);
}

/**
 * Quanto a casa imprimiu — hoje, nos últimos 7 dias e no mês do calendário.
 *
 * ⚠️ CONTA ETIQUETAS DE PAPEL, NÃO LINHAS. Uma linha pode valer N etiquetas: o
 * envio por Bluetooth manda `PRINT 1,N` e as N cópias saem com o MESMO código,
 * então viram uma linha com `copias: N` (decisão de 03/09 — só se grava código
 * que existe em papel). Somar linhas contaria três potes iguais como um.
 *
 * ⚠️ "Mês" é o do CALENDÁRIO, não 30 dias: é assim que se compara um mês com o
 * outro. A semana são os últimos 7 dias, que é a pergunta operacional.
 *
 * ⚠️ O número do mês pode ficar CURTO em conta antiga, porque
 * `podarEtiquetas` descarta vencida com mais de 30 dias e encerrada com mais de
 * 120. No mês corrente isso não morde — e é por isso que não existe "este ano"
 * aqui: seria um número errado com cara de certo.
 *
 * Função PURA para ter teste (este projeto não tem jsdom: o que precisa de
 * verificação sai do componente).
 */
export function totaisImpressos(lista = [], hojeISO) {
  const menos = (dias) => new Date(new Date(hojeISO).getTime() - dias * 86400000).toISOString().slice(0, 10);
  const somar = (de) => (lista || [])
    .filter(e => (e?.impressoEm || '') >= de && (e?.impressoEm || '') <= hojeISO)
    .reduce((s, e) => s + (parseInt(e.copias) || 1), 0);
  return {
    hoje: somar(hojeISO),
    semana: somar(menos(6)),              // hoje + os 6 anteriores
    mes: somar(`${hojeISO.slice(0, 7)}-01`),
  };
}

// ⚠️ O TAMANHO DO QR DECIDE SE ELE ESCANEIA. Térmica de 203 DPI: cada
// módulo precisa de ~4 pontos para sair com borda limpa. O endereço do pote
// (42 caracteres alfanuméricos) dá a versão 3 — 29 módulos, ~15 mm. O texto
// antigo, uma ficha de ~100 caracteres, dava a versão 6 (41 módulos, ~22 mm).
export const QR_MAX_CARACTERES = 42;

/**
 * ID curto e único da ETIQUETA FÍSICA (o lote daquele pote).
 * Cada cópia impressa ganha o seu — é o que permite contar apontando a câmera
 * e saber exatamente qual pote foi contado, não só "quantos".
 *
 * ⚠️ Duas etiquetas com o mesmo id fariam a leitura contar o pote errado, então
 * o id NÃO pode depender só de sorte. A primeira versão usava 4 do relógio + 2
 * aleatórios e colidia de verdade: 400 ids geraram só 371 distintos (2 chars
 * base36 = 1296 combinações; o paradoxo do aniversário come isso rapidinho).
 * A correção foi relógio + CONTADOR + aleatório — mas o contador dava a volta
 * em 1296, e um lote grande impresso de uma vez ultrapassa isso DENTRO DO MESMO
 * MILISSEGUNDO: a partir daí a unicidade voltava a depender dos 2 chars
 * aleatórios. Medido: ~1 colisão a cada 2.000 ids, e era isso que fazia o teste
 * "ids de lote não repetem" falhar de forma intermitente (~1 em 6 execuções) —
 * um teste piscando que denunciava um defeito real, não um teste ruim.
 *
 * Agora os mesmos 8 caracteres são repartidos como t(3) + contador(3) + rand(2):
 *   • contador 46.656 → cobre qualquer impressão real sem dar a volta
 *   • relógio 3 chars → janela de ~46s, que só precisa desempatar as voltas
 *     do contador (agora rarissímas)
 *   • aleatório 2 chars → continua separando APARELHOS diferentes, inalterado
 * Medido depois: 0 colisões em 100.000 ids, inclusive 20.000 seguidos.
 * O tamanho não muda, então o orçamento apertado do QR fica intacto.
 *
 * ⚠️ O CONTADOR CONTINUA DE ONDE PAROU (24/09/2026, M49). Com as etiquetas
 * guardadas como linhas PARA SEMPRE, o id tem de ser único no histórico
 * inteiro da conta, não só na lista do mês. O contador voltava a 0 a cada
 * abertura do app: a 1ª etiqueta de cada abertura só se diferenciava pelo
 * relógio (46 s) e pelo sorteio — ~1 repetição por ano por cliente, e a
 * etiqueta repetida não entrava no banco. Agora ele fica guardado no aparelho
 * (e começa num ponto sorteado, para dois aparelhos não andarem juntos): o
 * mesmo contador só volta depois de 46.656 etiquetas daquele aparelho.
 */
const CHAVE_SEQ_LOTE = 'pe::_seqLote'; // do aparelho (2 partes): sobrevive ao "Sair"
let seqLote = (() => {
  try {
    const n = Number(localStorage.getItem(CHAVE_SEQ_LOTE));
    if (Number.isInteger(n) && n > 0) return n % 46656;
  } catch { /* sem storage (teste, aba privada) */ }
  return Math.floor(Math.random() * 46656);
})();
export const gerarLoteId = () => {
  const t = Date.now().toString(36).slice(-3);
  const c = (seqLote = (seqLote + 1) % 46656).toString(36).padStart(3, '0');
  try { localStorage.setItem(CHAVE_SEQ_LOTE, String(seqLote)); } catch { /* sem storage */ }
  const r = Math.random().toString(36).slice(2, 4).padEnd(2, '0');
  return `${t}${c}${r}`.toLowerCase();
};

// ── O QR da etiqueta (30/09/2026, baixa pela etiqueta — M59) ─────
//
// ⚠️ O QR VIROU ENDEREÇO. Era uma ficha em texto ("Prod: ... Val: ... L: id")
// que a câmera do celular só MOSTRAVA — ninguém fazia nada com ela, e o
// código ficava grande (versão 6, ~22 mm). Agora é o endereço do pote no app:
// a câmera comum de qualquer celular (iPhone inclusive) abre a etiqueta com os
// botões de baixa. O texto que importa continua IMPRESSO na etiqueta.
//
// ⚠️ EM MAIÚSCULAS DE PROPÓSITO. Com só A-Z, 0-9 e ":/." o QR usa o modo
// alfanumérico, que gasta ~5,5 bits por letra em vez de 8: 42 caracteres cabem
// na versão 3 (29 módulos) com correção M. Endereço e domínio não ligam para
// maiúscula; o código do pote é lido de volta em minúsculas.
export const ENDERECO_DA_ETIQUETA = 'https://app.aurumcozinha.com.br/q/';

/** Conteúdo do QR: o endereço do pote, ou vazio se não há código. */
export function montarPayloadQR(campos) {
  const id = String(campos?.loteId || '').trim().toLowerCase();
  if (!/^[a-z0-9]{4,12}$/.test(id)) return '';
  return `${ENDERECO_DA_ETIQUETA}${id}`.toUpperCase();
}

/**
 * Lê de volta o código do pote de um QR escaneado ou digitado.
 * Aceita o endereço novo (qualquer caixa, com ou sem https://), o código puro
 * de 8 letras (digitado da etiqueta) e o QR antigo em texto ("L: id").
 */
export function lerLoteIdDoQR(texto) {
  const t = String(texto || '').trim();
  if (!t) return null;
  const url = t.match(/^(?:https?:\/\/)?app\.aurumcozinha\.com\.br\/q\/([a-z0-9]{4,12})\/?$/i);
  if (url) return url[1].toLowerCase();
  const antigo = t.match(/^L:\s*([a-z0-9]{4,12})$/im);
  if (antigo) return antigo[1].toLowerCase();
  // digitado: só o código, com ou sem espaços/hífen no meio
  const puro = t.replace(/[\s-]/g, '');
  if (/^[a-z0-9]{8}$/i.test(puro)) return puro.toLowerCase();
  return null;
}

// ── Medida impressa na etiqueta ───────────────────────────────
// ⚠️ `medidaPadrao` é TEXTO LIVRE ("1 kg", "500 mL", "150 g") e `gramatura` é
// o numérico em gramas do app completo. Existiam os dois com regras
// diferentes: o cadastro do plano Etiquetas só aceitava gramas, enquanto a
// tela de impressão aceitava "1 kg" — então havia medida que a impressão
// mostrava e o cadastro não conseguia gerar. Aqui os dois viram um só.
export const medidaDoProduto = (p) =>
  (p?.medidaPadrao || '').trim() || (p?.gramatura > 0 ? `${p.gramatura} g` : '');

// "150 g" -> 150 · "1 kg" -> 1000 · "500 mL" -> 0 (não é peso, não vira grama)
export const gramasDeMedida = (txt) => {
  const m = String(txt || '').trim().toLowerCase().replace(',', '.').match(/^([\d.]+)\s*(kg|g)?$/);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return 0;
  return m[2] === 'kg' ? Math.round(n * 1000) : Math.round(n);
};

// ── Quanto UM pote soma na contagem por QR (Inventário) ────────
//
// ⚠️ A MEDIDA DA ETIQUETA TEM UNIDADE (28/09/2026, achado da análise): o passo
// era só o número de "150 g" — um filé porcionado cadastrado em kg somava 150
// kg por pote escaneado, e a contagem vira a nova base do estoque. Agora a
// medida é convertida para a unidade do PRODUTO; unidade que não converte
// (litro num item em kg, "1 maço" num item em kg) devolve null e a tela pede
// para digitar.
const FATOR = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000] };
export function quantoSomaNaContagem(medida, unidadeProduto) {
  const un = String(unidadeProduto || '').trim().toLowerCase();
  if (un === 'unid' || un === 'un' || un === 'unidade') {
    // ⚠️ "4 un" NA MEDIDA = 4 UNIDADES NA EMBALAGEM (01/10/2026). Contava 1
    // sempre: a bandeja com 12 embalagens de 4 hambúrgueres saía como 12. Só
    // vale com a palavra de contagem escrita — "150 g" num item contado em
    // unidade é o peso de UMA unidade, e um número solto continua valendo 1.
    const c = String(medida || '').trim().toLowerCase()
      .match(/^(\d{1,4})\s*(un|und|unid|unids|unidade|unidades|p[çc]|pcs|pçs|pe[çc]a|pe[çc]as)\.?$/);
    const n = c ? parseInt(c[1], 10) : 0;
    return n >= 1 ? n : 1;
  }
  const m = String(medida || '').trim().toLowerCase().replace(',', '.').match(/^([\d.]+)\s*([a-zç]*)/);
  const n = m ? parseFloat(m[1]) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const deMedida = m[2] || '';
  // sem unidade na medida ("2"): vale a do produto, como sempre foi
  if (!deMedida || deMedida === un) return n;
  const a = FATOR[deMedida];
  const b = FATOR[un];
  if (!a || !b || a[0] !== b[0]) return null; // não converte (massa × volume, maço…)
  return Math.round((n * a[1] / b[1]) * 1000) / 1000;
}

// ── Prazo digitado na hora de imprimir ────────────────────────
//
// ⚠️ O CAMPO NÃO TINHA TETO, e isso saía impresso em papel colado no pote.
// Digitando 18000 a etiqueta vencia em 12/12/2075, sem um aviso sequer. O dedo
// que erra e digita 1800 no lugar de 180 é o caso real, e ninguém confere uma
// data de cinco anos à frente porque ninguém espera que ela exista.
//
// ⚠️ E O AVISO NÃO INVENTA NÚMERO SANITÁRIO. A régua é o prazo que a PRÓPRIA
// CASA cadastrou para aquele item naquele armazenamento: pular de 180 para
// 1800 é dez vezes o que o responsável técnico validou. Chutar aqui um "máximo
// saudável" seria a Aurum assinando prazo de alimento, que não é o nosso
// papel — quem valida processo é o estabelecimento.
export const DIAS_VALIDADE_MAX = 365;

/** Corta o que a pessoa digitou no teto. Devolve texto, como o input espera. */
export function limitarDias(valor) {
  const txt = String(valor ?? '');
  if (txt === '') return '';
  const n = parseInt(txt, 10);
  if (!Number.isFinite(n)) return '';
  if (n < 0) return '0';
  return String(Math.min(n, DIAS_VALIDADE_MAX));
}

/** Horas (0–23) e minutos (0–59) do prazo: mesmo jeito do limitarDias. */
export function limitarAte(valor, max) {
  const txt = String(valor ?? '');
  if (txt === '') return '';
  const n = parseInt(txt, 10);
  if (!Number.isFinite(n)) return '';
  return String(Math.min(Math.max(n, 0), max));
}

/**
 * Aviso quando o prazo digitado destoa do cadastrado. `null` = está tudo bem.
 * Três vezes o cadastrado é o corte: cobre o erro de digitação (um zero a
 * mais) sem incomodar quem legitimamente estende um lote.
 */
export function avisoDePrazo(digitado, doCadastro) {
  const n = parseInt(digitado, 10);
  const base = parseInt(doCadastro, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= DIAS_VALIDADE_MAX) return `${DIAS_VALIDADE_MAX} dias é o máximo. Confira o prazo.`;
  if (!Number.isFinite(base) || base <= 0) return null;
  if (n > base * 3) return `Bem acima do prazo cadastrado (${base} dias). Confira.`;
  return null;
}

// ── Produto aberto sem prazo cadastrado ───────────────────────
//
// ⚠️ SUGESTÃO, NÃO REGRA DA AURUM. Quando a embalagem foi só ABERTA (não
// manipulada) e ninguém cadastrou prazo, o item saía sem validade nenhuma — e
// "leite aberto" sem data é exatamente a etiqueta que não serve para nada.
//
// O número 3 é o limite usual para produto aberto sob refrigeração, e é o que
// as referências técnicas usam quando o fabricante NÃO informa. A ordem certa
// continua sendo a do rótulo: quem tem a informação do fabricante digita por
// cima, e é isso que a tela pede. Por isso é sugestão preenchida e visível,
// nunca um valor imposto em silêncio.
//
// ⚠️ Só vale para `tipoData: 'abertura'`. Alimento MANIPULADO depende do
// processo daquela cozinha — ali chutar três dias seria inventar prazo.
export const DIAS_SUGERIDOS_ABERTURA = 3;

/**
 * O prazo, em dias, que o CADASTRO dá para esta etiqueta. 0 = nenhum.
 *
 * ⚠️ COM ARMAZENAMENTO, SÓ O PRAZO DELE (22/12/2026). Sem prazo próprio, isto
 * caía no prazo do CONGELADO — que no Estoque Seco é a validade da embalagem
 * FECHADA: a lata de milho aberta saía "TEMPERATURA AMBIENTE" valendo 730 dias,
 * sem aviso e sem como mudar na janela. O congelado só vale quando a etiqueta
 * não tem armazenamento nenhum (cozinha que não pergunta isso).
 */
export function diasDoCadastro(item) {
  if (item?.diasValidade != null) return Number(item.diasValidade) || 0;
  const a = item?.armazenamento;
  if (!a) return Number(item?.prazos?.congelado ?? item?.diasCongelado) || 0;
  // os dois campos do formato antigo (tela antiga, rascunho em cache)
  const antigo = a === 'congelado' ? item.diasCongelado : a === 'resfriado' ? item.diasResfriado : 0;
  return Number(item.prazos?.[a] ?? antigo) || 0;
}

/**
 * Como sai a etiqueta de um item sem prazo cadastrado. ⚠️ A mesma frase na
 * lista, na ficha e na prévia (23/12/2026): elas diziam "sem vencimento" até
 * para o produto aberto, que sai com os 3 dias sugeridos.
 */
export const saidaSemPrazo = (tipoData, valeEmbalagem = false) => (tipoData !== 'abertura'
  ? 'sem data de vencimento'
  : valeEmbalagem ? 'com a validade da embalagem'
    : `com ${DIAS_SUGERIDOS_ABERTURA} dias, a sugestão para produto aberto`);

// ── "Não vence depois de aberto" (24/12/2026) ─────────────────
//
// ⚠️ SAL, AÇÚCAR, FARINHA E TEMPERO SECO NÃO PASSAM A VENCER POR TEREM SIDO
// ABERTOS: a validade continua sendo a do fabricante. Eles saíam com os 3 dias
// sugeridos, e uma etiqueta que ninguém leva a sério ensina a ignorar todas.
// ⚠️ A ETIQUETA CONTINUA COM VALIDADE: a RDC 216 (item 4.8.6) pede o prazo do
// ingrediente aberto. Sai a data da embalagem, digitada na hora de imprimir;
// em branco, sai "VER EMBALAGEM".
// ⚠️ É MARCA DO ITEM (`valeEmbalagem`), escolhida na ficha, e só vale sem prazo:
// a embalagem que diz "após aberto, consumir em 30 dias" manda, e a casa digita.
const sugestaoDeAbertura = (item) =>
  (item?.tipoData === 'abertura' && !item?.valeEmbalagem ? DIAS_SUGERIDOS_ABERTURA : 0);

/** Prazo de partida do item na hora de imprimir. 0 = não temos o que sugerir. */
export function diasIniciaisDaEtiqueta(item) {
  const doCadastro = diasDoCadastro(item);
  return doCadastro > 0 ? doCadastro : sugestaoDeAbertura(item);
}

/** O método escolhido na janela de impressão (Lote 11), ou null. */
export const metodoDoItem = (item) =>
  (item?.metodoId && (item.metodos || []).find(m => m.id === item.metodoId)) || null;

/**
 * Dias, horas e minutos com que a janela abre. Com um método escolhido, é o
 * prazo DELE — ⚠️ e não o `prazos[armazenamento]`, que guarda só o método sem
 * estado: "Resfriado · Pista fria" abriria com o prazo do resfriado comum.
 * Método sem prazo nenhum segue a regra da abertura (3 dias sugeridos).
 */
export function prazoInicialDaEtiqueta(item) {
  const m = item?.diasValidade == null ? metodoDoItem(item) : null;
  if (!m) return { dias: diasIniciaisDaEtiqueta(item), horas: 0, minutos: 0 };
  if (temPrazo(m)) return { dias: m.dias, horas: m.horas, minutos: m.minutos };
  return { dias: sugestaoDeAbertura(item), horas: 0, minutos: 0 };
}

/** Esta etiqueta sai com a validade da embalagem? (item marcado, sem prazo no método) */
export function valeAEmbalagem(item) {
  if (item?.tipoData !== 'abertura' || !item?.valeEmbalagem) return false;
  const m = item?.diasValidade == null ? metodoDoItem(item) : null;
  return m ? !temPrazo(m) : !(diasDoCadastro(item) > 0);
}

/** A sugestão está sendo usada? É o que faz a explicação aparecer na tela. */
export const usandoSugestaoDeAbertura = (item, diasNoCampo) => {
  const m = metodoDoItem(item);
  return item?.tipoData === 'abertura' && !item?.valeEmbalagem
    && Number(diasNoCampo) === DIAS_SUGERIDOS_ABERTURA
    && !(Number(item?.diasValidade) > 0)
    && (m ? !temPrazo(m) : !(diasDoCadastro(item) > 0));
};


// ── O armazenamento que a pessoa usou da última vez ───────────
//
// ⚠️ A DOR QUE ISTO RESOLVE, contada pelo dono: ele estava etiquetando filé
// para RESFRIADO e, a cada item, o modal abria em CONGELADO — o padrão do
// cadastro. Trocar o seletor uma vez é nada; trocar a cada pote, no meio do
// serviço, é o atrito que faz a pessoa largar o app e voltar para a caneta.
//
// ⚠️ POR ITEM E SÓ NESTE APARELHO. Não mexe no cadastro de propósito: uma
// impressão avulsa não pode redefinir para a casa inteira o lugar onde o filé
// mora — quem faz isso é o responsável, em Meus itens, uma vez. E fica no
// aparelho porque é hábito de quem está imprimindo, não regra do restaurante:
// a cozinha e o estoque seco usam estados diferentes no mesmo item.
//
// ⚠️ GRAVA NA IMPRESSÃO, nunca ao trocar o seletor. Abrir o modal, olhar o
// congelado e desistir não é um hábito — é uma olhada.

/** Guarda o estado usado em cada item. `idsValidos` poda item já apagado. */
export function lembrarArmazenamentos(memoria, itens, idsValidos = null) {
  const novo = { ...(memoria || {}) };
  for (const it of itens || []) {
    // o MÉTODO, quando há um (ver metodoInicial); senão o armazenamento
    if (it?.produtoId && (it?.metodoId || it?.armazenamento)) novo[it.produtoId] = it.metodoId || it.armazenamento;
  }
  if (Array.isArray(idsValidos)) {
    const vivos = new Set(idsValidos);
    for (const id of Object.keys(novo)) if (!vivos.has(id)) delete novo[id];
  }
  return novo;
}

/**
 * Com que estado o modal abre para este item.
 *
 * ⚠️ A memória só vale se o estado AINDA EXISTE e se o item tem prazo nele.
 * Sem essa checagem, desligar "resfriado" nas configurações deixaria itens
 * abrindo num estado que sumiu da lista — e a etiqueta sairia sem validade,
 * calada. O cadastro é sempre o plano B.
 */
export function armazenamentoInicial(produto, memoria, estadosAtivos, prazos = null) {
  const ids = (estadosAtivos || []).map(a => a?.id ?? a);
  const lembrado = memoria?.[produto?.id];
  const temPrazo = (id) => !prazos || Number(prazos[id]) > 0;
  if (lembrado && ids.includes(lembrado) && temPrazo(lembrado)) return lembrado;
  return produto?.armazenamentoPadrao || ids[0] || 'congelado';
}

// ── Reimpressão ───────────────────────────────────────────────

/**
 * O que a janela de imprimir recebe para REPETIR uma etiqueta que já saiu
 * (telas Reimprimir e Histórico). `e` é a linha da etiqueta impressa; `p`, o
 * item do cadastro, se ainda existir.
 */
export const itemDaReimpressao = (e, p = null) => ({
  produtoId: e.produtoId || null,
  nome: e.nome,
  // ⚠️ AS DATAS VÊM DO REGISTRO, não do cadastro. `validade` pronta tem
  // prioridade dentro de `montarCamposEtiqueta`, então o prazo do produto
  // não é consultado e a etiqueta nova sai com a data da antiga.
  dataFabricacao: e.fabricacao || null,
  validade: e.validade || null,
  // ⚠️ TUDO QUE DECIDE O TEXTO VEM DO REGISTRO, não do cadastro. O item
  // pode ter sido apagado ou ter mudado de prazo desde a impressão; a
  // etiqueta de reposição tem de sair igual à que estragou. O produto só
  // é consultado para o que o registro NÃO guarda.
  tipoData: e.tipoData || p?.tipoData || 'fabricacao',
  armazenamento: e.armazenamento || null,
  // Hora do papel original, não a de agora — ver o porquê em EtiquetaPrint.
  horaOriginal: e.hora || '',
  // Lote 11: o estado (Pista fria...), a hora da validade quando o prazo
  // era em horas e se o papel saiu sem hora — para sair igual de novo
  estado: e.estado || '',
  estadoNome: e.estadoNome || '',
  validadeHora: e.validadeHora || '',
  validadeSemHora: !!e.validadeSemHora,
  semHora: !!e.semHora,
  // o papel dizia "VER EMBALAGEM"
  valeEmbalagem: !!e.valeEmbalagem,
  prazos: p ? prazosDoProduto(p) : {},
  medida: e.medida || (p ? medidaDoProduto(p) : ''),
  // o lote do fabricante e a validade original do papel que estragou
  // (guardados desde 04/11/2026); marca e SIF, se o registro tem
  lote: e.lote || '',
  valOriginal: e.valOriginal || '',
  ...(e.marca && { marca: e.marca }),
  ...(e.sif && { sif: e.sif }),
  responsavel: e.responsavel || '',
  quantidade: 1,
  // ⚠️ Marca para o relatório (M43) contar à parte. Reimpressão demais é
  // sinal de etiqueta estragando no pote, e o dono só enxerga isso se ela
  // não se misturar com a produção do dia.
  reimpressao: true,
  // ⚠️ O MESMO CÓDIGO da etiqueta estragada (baixa pela etiqueta, M59):
  // a nova a substitui, e a embalagem continua sendo UMA
  codigo: e.id,
});

/**
 * A etiqueta JÁ IMPRESSA de um item do lançamento (entrada ou produção), ou
 * null — para o Histórico repetir o código em vez de criar outro pote.
 *
 * ⚠️ A etiqueta não guarda o id do lançamento: quem liga os dois é o item, o
 * dia, o armazenamento e a HORA. Entradas e Produção gravam e abrem a janela no
 * mesmo minuto (a hora impressa); o "Dar entrada" da janela lança quando o rolo
 * anda (a hora da impressão). Um minuto de folga cobre a virada do relógio.
 * ⚠️ O ARMAZENAMENTO TEM DE BATER: metade congelada e metade resfriada são dois
 * lançamentos do mesmo item no mesmo minuto, cada um com a sua validade.
 */
export function etiquetaDoRegistro(registro, item, impressas) {
  const minuto = (h) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(h || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  const quando = minuto(registro?.hora);
  const longe = (h) => {
    const d = Math.abs(minuto(h) - quando);
    return Number.isFinite(d) ? d : Infinity;
  };
  const distancia = (e) => Math.min(longe(e.hora), longe(e.impressoEmHora));
  const encerrada = (e) => Number(e.status === 'consumida' || e.status === 'descartada');
  const [dele] = (impressas || [])
    .filter(e => e?.id && !!e.produtoId && e.produtoId === item?.produtoId
      && e.fabricacao === registro?.data
      && (e.armazenamento || null) === (registro?.armazenamento || null)
      && distancia(e) <= 1)
    // a de hora mais perto; entre as cópias, a que ainda está na prateleira
    .sort((a, b) => distancia(a) - distancia(b) || longe(a.hora) - longe(b.hora) || encerrada(a) - encerrada(b));
  return dele || null;
}
