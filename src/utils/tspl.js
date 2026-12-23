// =====================================================================
//  TSPL — a etiqueta desenhada na linguagem nativa da impressora
//
//  Por que existe: imprimir pelo diálogo do navegador passa por driver,
//  escala e paginação, e é daí que vieram TODOS os problemas que enfrentamos
//  — folhas em branco, tamanho errado, conteúdo atravessando a serrilha. Em
//  TSPL a gente manda a coordenada exata de cada texto. O que sai no papel é
//  o que está escrito aqui.
//
//  Confirmado na MDK-022: ela aceita TSPL por BLE e imprimiu.
//
//  ⚠️ COORDENADAS EM PONTOS, não em milímetros. A impressora é 203 DPI, que
//  dá 8 pontos por milímetro. Um rolo de 60x50 mm = 480 x 400 pontos. Trocar
//  de rolo muda TUDO aqui, por isso nada é número mágico solto: tudo deriva
//  de `larguraMm`/`alturaMm`.
// =====================================================================

import { comandoBITMAP } from './tsplBitmap';
import { formatarCNPJ } from './documentos';

export const PONTOS_POR_MM = 8; // 203 DPI
const mm = (v) => Math.round(v * PONTOS_POR_MM);

// Largura de caractere das fontes internas do TSPL, em pontos (multiplicador 1).
// É o que permite alinhar à direita sem adivinhar — TSPL não tem alinhamento.
// Exportadas para a PRÉVIA desenhar com a mesma métrica da impressora
// (utils/tsplPreview.js). Uma tabela só para os dois lados — é o que impede a
// prévia de voltar a inventar um tamanho de letra próprio.
export const LARGURA_FONTE = { 1: 8, 2: 12, 3: 16, 4: 24, 5: 32 };
export const ALTURA_FONTE  = { 1: 12, 2: 20, 3: 24, 4: 32, 5: 48 };

// ⚠️ MEDE-SE E CORTA-SE O TEXTO JÁ LIMPO, o que vai mesmo para o papel
// (22/12/2026). O "°" é apagado antes de imprimir, mas contava como letra:
// "REFRIGERADO - DESCONGELANDO 0C a 6C" cabe em 35, e saía "0C a 6.". O
// `limpar` mora aqui dentro para nenhum chamador ter de lembrar dele.
const larguraTexto = (txt, fonte, mul = 1) =>
  limpar(txt).length * (LARGURA_FONTE[fonte] || 12) * mul;

/** Corta o texto para caber na largura disponível, sem estourar a etiqueta. */
export function cortarParaLargura(txt, fonte, mul, pontosDisponiveis) {
  const t = limpar(txt);
  const porChar = (LARGURA_FONTE[fonte] || 12) * mul;
  const cabe = Math.floor(pontosDisponiveis / porChar);
  if (t.length <= cabe) return t;
  return cabe > 1 ? `${t.slice(0, cabe - 1)}.` : t.slice(0, cabe);
}

/**
 * Quebra o texto em até `maxLinhas`, preferindo cortar entre palavras.
 *
 * ⚠️ EXISTE PORQUE A PRÉVIA MENTIA. A tela desenha o nome do produto em DUAS
 * linhas (line-clamp 2) e o TSPL desenhava em UMA, cortando o resto: "BACALHAU
 * DESSALGADO DESFIADO PARA BOLINHO" aparecia inteiro na tela e saía no papel
 * como "BACALHAU DESSALGADO DESFIADO PARA B.". Quem conferia a prévia antes de
 * gastar rolo não tinha como saber.
 *
 * A última linha ainda corta — em algum ponto o papel acaba —, mas só depois
 * de usar o espaço que existe. Palavra única maior que a linha parte no meio:
 * é feio, e ainda assim melhor que sumir com metade do nome.
 */
export function quebrarEmLinhas(txt, fonte, mul, pontosDisponiveis, maxLinhas = 2) {
  const t = limpar(txt);
  if (!t) return [];
  const porChar = (LARGURA_FONTE[fonte] || 12) * mul;
  const cabe = Math.max(1, Math.floor(pontosDisponiveis / porChar));
  const linhas = [];
  let resto = t;
  for (let i = 0; i < maxLinhas; i++) {
    if (resto.length <= cabe) { linhas.push(resto); return linhas; }
    if (i === maxLinhas - 1) { linhas.push(cortarParaLargura(resto, fonte, mul, pontosDisponiveis)); return linhas; }
    let corte = resto.lastIndexOf(' ', cabe);
    if (corte <= 0) corte = cabe; // palavra única gigante: parte no meio
    linhas.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  return linhas;
}

// ⚠️ TUDO VIRA ASCII, e isto veio da PROVA IMPRESSA, não da documentação.
// Mandamos CODEPAGE 1252 no cabeçalho — que é o correto pelo manual do TSPL —
// e a MDK-022 IGNOROU: "MANIPULAÇÃO" saiu "MANIPULA高0", "0°C" saiu "0贊" e
// "João" saiu "Jo鲷". O firmware está numa página de código asiática e não
// aceita a troca. Não dá para consertar mandando outro CODEPAGE; dá para não
// depender dele. Só existe um alfabeto que toda impressora térmica imprime
// igual, e é o ASCII de 7 bits.
//
// A etiqueta perde o acento: "MANIPULACAO", "-18C". Numa etiqueta de cozinha
// isso não atrapalha ninguém, e é muito melhor que ideograma no lugar da
// palavra. A tela continua com acento; só o papel é sem.
const TROCAS = { '°': '', 'º': '', 'ª': '', '·': '-', '–': '-', '—': '-', '“': "'", '”': "'", '’': "'" };
const paraASCII = (txt) => String(txt ?? '')
  .replace(/[°ºª·–—“”’]/g, (ch) => TROCAS[ch])
  // NFD separa a letra do acento; o acento sozinho é então descartado.
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  // O que sobrar fora do ASCII (ideograma ou emoji no nome do produto) vira
  // espaço: um byte alto solto pode travar a leitura da linha inteira.
  .replace(/[^\x20-\x7e]/g, ' ');

// ⚠️ ASPAS DUPLAS QUEBRAM O COMANDO. Em TSPL o texto vai entre aspas, e uma
// aspa no meio do nome do produto ('Filé 1" espessura') encerra a string cedo
// e o resto vira comando inválido — a etiqueta sai truncada ou não sai. Vira
// aspa simples, que imprime igual e não quebra nada.
const limpar = (txt) => paraASCII(txt).replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim();

// ⚠️ DUPLA BATIDA EM TUDO, e isto veio da comparação lado a lado: a mesma
// etiqueta saiu pelo computador e pelo celular, e a do celular ficou visivelmente
// mais fina. O motivo é que pelo computador o navegador RASTERIZA a fonte da
// tela e manda como imagem, com traço cheio; em TSPL quem desenha é a fonte
// interna da impressora, que é magra de fábrica.
// Imprimir o mesmo texto duas vezes, deslocado um ponto (0,12 mm), engrossa o
// traço sem borrar — é o negrito que térmica tem. Custa o dobro de comandos, o
// que numa etiqueta inteira dá menos de meio segundo a mais no Bluetooth.
const texto = (x, y, fonte, mul, conteudo) => {
  const t = limpar(conteudo);
  const cmd = (px) => `TEXT ${px},${y},"${fonte}",0,${mul},${mul},"${t}"`;
  return [cmd(x), cmd(x + 1)];
};

/**
 * Linha de rótulo à esquerda e valor à direita, como na etiqueta da tela.
 *
 * `fonteValor` deixa o valor maior que o rótulo. É como a VALIDADE se destaca:
 * pelo TAMANHO, já que o negrito virou padrão de todo o texto e por isso
 * deixou de diferenciar qualquer coisa.
 */
/**
 * ⚠️ VALOR ENCOSTADO NA DIREITA, e todos no MESMO tamanho.
 *
 * Esta linha já foi de três jeitos e vale registrar por quê, porque as duas
 * exigências parecem brigar e não brigam:
 *   1. valores à direita, validade num corpo maior → a validade começava 72
 *      pontos antes da manipulação; terminavam juntas, mas não ficavam uma
 *      sob a outra.
 *   2. todos começando numa coluna fixa → alinhou, mas deixou um vão morto
 *      na direita da etiqueta e as datas no meio do papel.
 *   3. (aqui) todos à direita, todos do MESMO tamanho → as duas datas têm 18
 *      caracteres, então encostadas na direita ficam alinhadas nas DUAS
 *      pontas. O tamanho igual é o que faz o alinhamento à direita funcionar.
 *
 * `sublinhado` é o destaque que sobrou para a validade depois que ela perdeu o
 * corpo maior: um traço sob a DATA, não sob a linha inteira — traço de ponta a
 * ponta viraria mais um divisor, e a etiqueta já tem dois.
 */
function linhaParDeValores(y, rotulo, valor, larguraUtil, margem, fonte = 2, sublinhado = false) {
  const mul = 1;
  const cmds = [...texto(margem, y, fonte, mul, rotulo)];
  if (valor) {
    const disponivel = larguraUtil - larguraTexto(rotulo, fonte, mul) - mm(1.5);
    const v = cortarParaLargura(valor, fonte, mul, disponivel);
    const larg = larguraTexto(v, fonte, mul);
    const x = Math.max(margem, margem + larguraUtil - larg);
    cmds.push(...texto(x, y, fonte, mul, v));
    if (sublinhado) cmds.push(`BAR ${x},${y + ALTURA_FONTE[fonte] + 2},${larg},2`);
  }
  return cmds;
}

/**
 * O bitmap do nome que vale PARA ESTE NÍVEL de desenho — ou nenhum.
 *
 * ⚠️ UM BITMAP POR NÚMERO DE LINHAS, e isto conserta um estouro medido. A
 * primeira versão recebia UM bitmap pronto, gerado para o nível que a tela
 * escolheu SEM ele. Como a letra da tela pede caixa mais alta, etiqueta cheia
 * com nome longo deixava de caber — e o degrau que resolveria ("nome volta a
 * uma linha") tinha virado enfeite: a altura vinha do bitmap fixo, não de
 * `linhasNome`. Folga de 1,1 mm virava -1,9 mm, corpo por cima do rodapé.
 * Com um bitmap por número de linhas, cada nível desenha o SEU.
 *
 * ⚠️ E SÓ VALE SE O TAMANHO DECLARADO BATER COM OS DADOS. O firmware lê
 * exatamente `bytesPorLinha * altura` bytes depois da vírgula; se vier menos,
 * ele come os comandos seguintes como se fossem pixel e a etiqueta sai
 * quebrada. Altura ausente virava `NaN` nas coordenadas de tudo abaixo.
 * Bitmap inconsistente é ignorado e o nome volta à fonte interna.
 */
const bitmapValido = (b) => !!b
  && Number.isInteger(b.altura) && b.altura > 0
  && Number.isInteger(b.bytesPorLinha) && b.bytesPorLinha > 0
  && typeof b.dados === 'string' && b.dados.length === b.bytesPorLinha * b.altura;

function bitmapDoNivel(opcoes) {
  const mapa = opcoes?.nomeBitmaps;
  if (!mapa) return null;
  const b = mapa[opcoes.linhasNome ?? 1] || mapa[1] || null;
  return bitmapValido(b) ? b : null;
}

/**
 * O texto livre que não cabe nem na letra menor ("porção individual congelada
 * 200 g") perde o MEIO, e não a quantidade do fim: "porcao individu. 200 g".
 */
function encurtarMedida(medida, fonte, pontos) {
  if (larguraTexto(medida, fonte) <= pontos) return medida;
  const [, antes, quanto = ''] = medida.match(/^(.*\S)\s+(\d[\d.,]*\s?[a-z]*\.?)$/i) || [];
  const sobra = pontos - larguraTexto(`-${quanto}`, fonte);
  if (!quanto || sobra < 3 * LARGURA_FONTE[fonte]) return cortarParaLargura(medida, fonte, 1, pontos);
  return `${cortarParaLargura(antes, fonte, 1, sobra)} ${quanto}`;
}

/**
 * A primeira linha: a MEDIDA à direita e quanto sobra para o NOME.
 *
 * ⚠️ A UNIDADE NUNCA SOME (22/12/2026). A medida tinha 26% da linha, fosse qual
 * fosse o tamanho: "0,350 kg" saía "0,350 .". A curta ("1,5 kg", "500 g") segue
 * na divisão de sempre, com 72% para o nome — a etiqueta comum não muda. A
 * comprida leva o que precisa, e o nome fica com o resto; quando ela passa de
 * 40% da linha, diminui de letra antes de tomar mais espaço dele.
 *
 * ⚠️ UMA CONTA SÓ para o papel (montarEtiqueta) e para a caixa do nome em pixel
 * (medidasDoNome). Eram duas cópias: mexer numa faria a prévia mentir.
 */
function dividirPrimeiraLinha(campos, util) {
  const inteira = limpar(campos?.medida);
  if (!inteira) return { medida: '', fonteMedida: 3, espacoNome: util };
  const naFonte3 = larguraTexto(inteira, 3);
  if (naFonte3 <= util * 0.26) return { medida: inteira, fonteMedida: 3, espacoNome: util * 0.72 };
  const fonteMedida = naFonte3 <= util * 0.4 ? 3 : 2;
  const medida = encurtarMedida(inteira, fonteMedida, util * 0.6);
  return { medida, fonteMedida, espacoNome: util - larguraTexto(medida, fonteMedida) - mm(1.5) };
}

/**
 * Comandos TSPL de UMA etiqueta.
 *
 * `campos` é o mesmo objeto que `montarCamposEtiqueta` devolve — a fonte da
 * verdade é uma só, então o que sai no papel bate com o que a tela mostra.
 */
function montarEtiqueta(campos, config, opcoes = {}) {
  const { larguraMm = 60, alturaMm = 50 } = config || {};
  const c = config?.campos || {};
  const copias = Math.max(1, parseInt(opcoes.copias) || 1);

  const L = mm(larguraMm);
  const A = mm(alturaMm);
  const margem = mm(2.5);
  const util = L - margem * 2;

  const linhas = [
    `SIZE ${larguraMm} mm,${alturaMm} mm`,
    // GAP é o espaço entre uma etiqueta e a próxima no rolo. Sem ele a
    // impressora não acha a serrilha e o conteúdo escorrega para a etiqueta
    // seguinte — foi exatamente o defeito do começo, agora pelo outro caminho.
    `GAP ${opcoes.gapMm ?? 2} mm,0 mm`,
    'DIRECTION 1',
    'CLS',
    // Continua sendo o pedido certo, mas NÃO confiamos nele: a MDK-022 ignora
    // e imprime na página asiática dela. Quem garante o texto é o paraASCII.
    'CODEPAGE 1252',
  ];

  let y = mm(2);

  // ── Nome do produto ──────────────────────────────────────────
  // Fonte grande, mas cai um degrau em nome comprido: é melhor um pouco menor
  // e legível do que cortado no meio.
  const nome = (campos.nome || '').toUpperCase();
  const { medida, fonteMedida, espacoNome } = dividirPrimeiraLinha(campos, util);
  // ⚠️ A FONTE SAI DA LARGURA QUE SOBROU, nunca de um limite de letras. Antes
  // era "mais de 18 caracteres, diminui" — e "CORACAO A MODA", com 14, saía
  // cortado em "CORACAO A MO." porque ao lado tinha uma medida comendo espaço.
  // Contar letra ignora o tamanho da letra. Aqui vai da maior para a menor e
  // fica na primeira que couber; cortar é o último recurso.
  const fonteNome = [4, 3, 2].find(f => larguraTexto(nome, f, 1) <= espacoNome) || 2;
  // ⚠️ SEGUNDA LINHA SÓ QUANDO SOBRA PAPEL. Quem decide é `melhorDesenho`, que
  // desenha a etiqueta inteira e confere se o corpo bateu no rodapé — não dá
  // para saber aqui, porque o espaço que sobra depende dos campos de baixo.
  const linhasNome = quebrarEmLinhas(nome, fonteNome, 1, espacoNome, opcoes.linhasNome ?? 1);
  const ENTRELINHA = 2;
  // ⚠️ O NOME PODE VIR PRONTO EM PIXEL (`nomeBitmaps`: a letra do computador,
  // ver utils/tsplBitmap.js) em vez da fonte interna. A LARGURA é a mesma; a
  // ALTURA não — a letra da tela gasta mais vertical no mesmo corpo, e tudo
  // abaixo do nome desce (7 pontos numa linha, medido). O comentário que
  // estava aqui dizia "nada abaixo se desloca", e o teste que o sustentava só
  // passava por usar um bitmap falso com a altura da fonte interna. É seguro
  // porque `alturaNome` lê a altura do próprio bitmap e `melhorDesenho` mede o
  // resultado de verdade.
  const bmpNome = bitmapDoNivel(opcoes);
  if (bmpNome) {
    linhas.push(comandoBITMAP(margem, y, bmpNome));
  } else {
    linhasNome.forEach((ln, i) => {
      linhas.push(...texto(margem, y + i * (ALTURA_FONTE[fonteNome] + ENTRELINHA), fonteNome, 1, ln));
    });
  }
  // A medida acompanha a PRIMEIRA linha do nome — é onde o olho procura.
  if (medida) {
    linhas.push(...texto(margem + util - larguraTexto(medida, fonteMedida), y, fonteMedida, 1, medida));
  }
  // ⚠️ Com bitmap a altura é a DELE, não a da fonte interna: a letra da tela
  // precisa de mais espaço vertical no mesmo corpo (acento sobe, cedilha
  // desce). Ler a altura daqui é o que faz tudo abaixo do nome se acomodar
  // sozinho, e o que permite `melhorDesenho` medir a etiqueta de verdade.
  const alturaNome = bmpNome
    ? bmpNome.altura
    : linhasNome.length * ALTURA_FONTE[fonteNome] + Math.max(0, linhasNome.length - 1) * ENTRELINHA;
  y += alturaNome + mm(1);

  linhas.push(`BAR ${margem},${y},${util},2`);
  y += mm(1.5);

  // ── Armazenamento (nome + faixa de temperatura) ──────────────
  if (c.armazenamento !== false && campos.armazenamentoLabel) {
    const arm = campos.armazenamentoFaixa
      ? `${campos.armazenamentoLabel} ${campos.armazenamentoFaixa}`
      : campos.armazenamentoLabel;
    linhas.push(...texto(margem, y, 2, 1, cortarParaLargura(arm, 2, 1, util)));
    y += ALTURA_FONTE[2] + mm(0.6);
  }

  // ── Datas e dados ────────────────────────────────────────────
  const linha = (rotulo, valor, { sublinhado = false } = {}) => {
    if (!valor) return;
    linhas.push(...linhaParDeValores(y, rotulo, valor, util, margem, 2, sublinhado));
    // ⚠️ Folga a mais quando há sublinhado, senão o traço da validade encosta
    // no rótulo da linha de baixo e vira sujeira.
    y += ALTURA_FONTE[2] + (sublinhado ? mm(1.2) : mm(0.5));
  };

  if (c.valOriginal !== false) linha('VAL. ORIG.:', campos.valOriginalFmt);
  if (c.fabricacao !== false) linha(`${campos.rotuloData}:`, campos.dataFabricacaoFmt);

  // ⚠️ VALIDADE EM LINHA PRÓPRIA, e não é escolha estética.
  // Em fonte grande, "VALIDADE:" + "25/02/2027 - 10:00" dá 432 pontos numa
  // etiqueta com 440 de área útil — não cabe por 4 pontos, e a data saía
  // cortada em "25/02/2027 - 10:." Perder a hora no campo que a equipe mais
  // olha, para ganhar uma linha, é troca ruim. Rótulo pequeno em cima, data
  // grande embaixo: é como a etiqueta profissional faz, e a data cabe inteira.
  // ⚠️ MESMA LINHA DA MANIPULAÇÃO, alinhada à direita, com a data UM TAMANHO
  // MAIOR. Já esteve sozinha embaixo para dar destaque, e no papel ficou pior:
  // a data descolava da coluna e a linha parecia órfã. Ler as duas datas uma
  // sob a outra é o que a equipe faz na geladeira, e comparar só funciona
  // alinhado. O destaque tinha que sair do negrito quando o negrito virou
  // padrão de tudo — então virou tamanho, que é o que se enxerga de longe.
  if (c.validade !== false) linha('VALIDADE:', campos.validadeFmt, { sublinhado: true });
  if (c.marca !== false) linha('MARCA:', campos.marca);
  // ⚠️ SIF E LOTE NA MESMA LINHA. Medido em pontos antes de decidir: com val.
  // original + marca + SIF + lote cada um na sua linha, o corpo passava do
  // rodapé por 0,6 mm e o RESP. imprimia por cima do nome da casa. Juntos
  // sobram 2,4 mm. O rótulo se ajusta ao que existe (`sifLoteRotulo`), então
  // quem preenche só o SIF continua vendo "SIF:" como sempre viu.
  // ⚠️ LOTE CORTADO NÃO SERVE PARA NADA. Juntos numa linha só,
  // "SIF 1234 · L-2026-0912-AB" saía como "SIF 1234 - L-2026-0912-." — e o
  // lote do fabricante existe justamente para responder a um recall: um número
  // truncado não casa com aviso nenhum, então a economia de espaço custava a
  // única função do campo. Quando os dois existem e não cabem juntos, cada um
  // ganha a sua linha — se houver papel, o que `melhorDesenho` decide.
  if (c.sif !== false || c.lote !== false) {
    const temOsDois = campos.sif && campos.lote;
    const rotuloJunto = campos.sifLoteRotulo;
    const larguraDisponivel = util - larguraTexto(rotuloJunto, 2, 1) - mm(1.5);
    const coubeJunto = larguraTexto(campos.sifLoteValor, 2, 1) <= larguraDisponivel;
    if (opcoes.sifLoteSeparado && temOsDois && !coubeJunto) {
      linha('SIF:', campos.sif);
      linha('LOTE:', campos.lote);
    } else {
      linha(rotuloJunto, campos.sifLoteValor);
    }
  }
  if (c.responsavel !== false) linha('RESP.:', campos.responsavel);

  // ── Rodapé: quem produziu ────────────────────────────────────
  // ⚠️ Tem que bater com a prévia da tela. A primeira versão imprimia só o
  // NOME e deixava CNPJ e endereço de fora: a tela mostrava quatro linhas e o
  // papel saía com uma. Fora a diferença incomodar, o endereço de quem
  // manipulou é o que a fiscalização procura quando a etiqueta viaja com o
  // alimento (RDC 216 — identificação do estabelecimento).
  const est = config?.estabelecimento || {};
  // ⚠️ O QR DA BAIXA PELA ETIQUETA (30/09/2026, só no Pro) fica no canto
  // direito do rodapé, com o código de 8 letras embaixo — para digitar quando
  // o QR borrar. O texto do rodapé estreita para caber ao lado: o endereço
  // ganha a segunda linha quando há papel (`melhorDesenho` decide).
  const qr = opcoes.qrBitmap || null;
  const ladoQR = qr ? qr.altura : 0;
  const alturaCodigo = qr && opcoes.codigo ? ALTURA_FONTE[2] + 2 : 0;
  const larguraRodape = qr ? util - ladoQR - mm(1.5) : util;
  const rodape = [];
  if (c.restaurante !== false && campos.restauranteNome) {
    rodape.push(campos.restauranteNome.toUpperCase());
  }
  if (c.estabelecimento !== false) {
    // ⚠️ COM A PONTUAÇÃO (27/09/2026, o dono viu os 14 números corridos): o
    // banco guarda só os dígitos. '12.345.678/0001-90' = 24 caracteres, cabe.
    if (est.cnpj) rodape.push(`CNPJ: ${formatarCNPJ(est.cnpj)}`);
    // ⚠️ O ENDEREÇO CABE ~36 CARACTERES na fonte 2, e "Av. Conselheiro Aguiar,
    // 1234 - Boa Viagem" saía como "Av. Conselheiro Aguiar, 1234 - Boa ." — o
    // bairro sumia. É o endereço de quem manipulou, que a fiscalização procura
    // quando a etiqueta viaja com o alimento (RDC 216). Ganha uma segunda
    // linha quando há papel; quem decide é `melhorDesenho`.
    if (est.endereco) rodape.push(...quebrarEmLinhas(est.endereco, 2, 1, larguraRodape, opcoes.linhasEndereco ?? 1));
    // CEP e cidade juntos: são a mesma informação para quem lê, e uma linha a
    // menos no rodapé é uma linha a mais para o produto.
    const local = [est.cidade, est.cep].filter(Boolean).join('  ');
    if (local) rodape.push(local);
  }
  let topoDoRodape = null;
  if (rodape.length || qr) {
    // ⚠️ FONTE 2, NÃO A 1, e o motivo saiu impresso: com a fonte 1 as quatro
    // linhas do rodapé saíram UMA POR CIMA DA OUTRA, ilegíveis. A altura real
    // da fonte no firmware é bem maior que a da tabela do manual — o mesmo
    // engano que já tinha encavalado a validade. Fonte 2 é a menor cujo
    // tamanho eu conferi no papel, então é ela que manda no cálculo.
    // ⚠️ Um efeito colateral disso: a linha só cabe ~36 caracteres. Por isso o
    // CNPJ ganhou linha própria — junto com o CEP ele estourava e a etiqueta
    // saía com o CNPJ cortado, que é justo o dado que identifica a cozinha.
    const alturaLinha = ALTURA_FONTE[2] + mm(1);
    const base = A - mm(2);                       // o rodapé é ancorado embaixo
    const alturaTexto = rodape.length * alturaLinha;
    const alturaBloco = Math.max(alturaTexto, ladoQR + alturaCodigo);
    let yRodape = base - alturaTexto;
    topoDoRodape = base - alturaBloco - mm(1.2);  // a barra separadora e onde o corpo tem que parar
    linhas.push(`BAR ${margem},${topoDoRodape},${util},2`);
    for (const l of rodape) {
      linhas.push(...texto(margem, yRodape, 2, 1, cortarParaLargura(l, 2, 1, larguraRodape)));
      yRodape += alturaLinha;
    }
    if (qr) {
      const xQR = margem + util - ladoQR;
      const yQR = base - ladoQR - alturaCodigo;
      linhas.push(comandoBITMAP(xQR, yQR, qr));
      if (alturaCodigo) {
        const cod = opcoes.codigo;
        linhas.push(...texto(xQR + Math.max(0, Math.round((ladoQR - larguraTexto(cod, 2, 1)) / 2)), yQR + ladoQR + 2, 2, 1, cod));
      }
    }
  }

  // ⚠️ CÓPIAS SÃO NATIVAS: `PRINT 1,N` manda a impressora repetir. Não é o app
  // que envia N vezes — menos tráfego e sem risco de sair uma a menos se a
  // conexão oscilar no meio.
  linhas.push(`PRINT 1,${copias}`);

  return { texto: linhas.join('\r\n') + '\r\n', fimDoCorpo: y, topoDoRodape };
}

// ── Quanto da etiqueta cabe neste papel ───────────────────────
//
// ⚠️ NÃO DÁ PARA DECIDIR CAMPO A CAMPO. Dar uma segunda linha ao nome, separar
// SIF de LOTE e abrir o endereço em duas linhas são três folgas que competem
// pelo MESMO papel: cada uma cabe sozinha e as três juntas não cabem sempre. E
// o quanto sobra depende de quais campos o restaurante ligou, do tamanho do
// rodapé e até do comprimento do nome — não há conta fechada.
//
// Então em vez de estimar, DESENHA e confere. Os níveis vão do mais generoso
// ao mais apertado, e vale o primeiro que couber. A ordem das concessões é a
// ordem inversa da importância na cozinha: o endereço volta a uma linha antes
// do lote se juntar ao SIF, e o nome só perde a segunda linha por último —
// porque é o nome que a pessoa lê de longe na geladeira.
const NIVEIS_DE_DESENHO = [
  { linhasNome: 2, sifLoteSeparado: true,  linhasEndereco: 2 },
  { linhasNome: 2, sifLoteSeparado: true,  linhasEndereco: 1 },
  { linhasNome: 2, sifLoteSeparado: false, linhasEndereco: 1 },
  { linhasNome: 1, sifLoteSeparado: false, linhasEndereco: 1 },
];

function folgaDe(desenho, config) {
  // Sem rodapé, o limite é a borda de baixo do papel.
  const limite = desenho.topoDoRodape ?? Math.round(((config?.alturaMm ?? 50) - 2) * PONTOS_POR_MM);
  return limite - desenho.fimDoCorpo;
}

/**
 * Onde e de que tamanho o NOME é desenhado, em pontos da impressora.
 *
 * ⚠️ Existe para o canvas conseguir desenhar o nome na caixa EXATA que o
 * gerador reservou. Sem isto o componente teria de reproduzir aqui a escolha
 * de fonte, a largura que a medida rouba e a entrelinha — uma segunda cópia da
 * regra, que é o defeito que este arquivo passou a semana inteira corrigindo.
 *
 * `linhas` vem de `nivelDeDesenho`, que é quem decide uma ou duas.
 */
/**
 * Corpo do nome do produto, em milímetros — a MESMA regra da etiqueta do
 * computador (`EtiquetaLabel`), num lugar só para as duas não divergirem.
 */
export const corpoDoNomeMm = (nome) => (String(nome || '').length > 24 ? 3.2 : 3.9);

// ⚠️ A CAIXA DO NOME EM PIXEL É MAIS ALTA que a da fonte interna, e tem de
// ser. A fonte interna 4 mede 32 pontos e desenha dentro deles; a fonte da
// tela, no corpo que o computador usa (3,9 mm = 31 pontos), gasta 37 pontos de
// TINTA em "PICANHA (PORÇÃO)" — a cedilha desce e o til sobe. Na caixa de 32
// ela era encolhida até 27 pontos, e o nome saía menor que o do computador,
// que é o oposto do pedido. 1,25 é a mesma entrelinha que a etiqueta da tela
// usa. Se essa altura a mais não couber, `melhorDesenho` derruba o nome para
// uma linha, como já faz com o resto.
const ENTRELINHA_NOME = 2;
const alturaLinhaBitmap = (nome) => Math.round(corpoDoNomeMm(nome) * PONTOS_POR_MM * 1.25);

export function medidasDoNome(campos, config, linhasDeNome = 1, paraBitmap = false) {
  const { larguraMm = 60 } = config || {};
  const margem = mm(2.5);
  const util = mm(larguraMm) - margem * 2;
  const nome = (campos?.nome || '').toUpperCase();
  const { espacoNome } = dividirPrimeiraLinha(campos, util);
  const fonte = [4, 3, 2].find(f => larguraTexto(nome, f, 1) <= espacoNome) || 2;
  const usadas = quebrarEmLinhas(nome, fonte, 1, espacoNome, linhasDeNome);
  // ⚠️ QUANTAS LINHAS É `usadas.length` NOS DOIS CASOS, nunca o teto pedido.
  // Reservar o teto (duas) para um nome que cabe em uma jogava 40 pontos fora
  // e empurrava a etiqueta inteira para baixo — "PICANHA (PORÇÃO)" abria uma
  // caixa de 80 pontos para usar 39. E a conta da fonte interna serve de teto
  // seguro para a de pixel: a proporcional cabe MAIS por linha, então nunca
  // vai precisar de mais linhas que a de largura fixa.
  // (Nome só de letra que a impressora não tem, "寿司", some na fonte dela, mas
  // sai em pixel: a caixa dele é de uma linha, e não de nenhuma.)
  const linhas = Math.max(usadas.length, nome.trim() ? 1 : 0);
  const alturaLinha = paraBitmap ? alturaLinhaBitmap(nome) : ALTURA_FONTE[fonte];
  return {
    x: margem,
    y: mm(2),
    largura: Math.floor(espacoNome),
    altura: linhas * alturaLinha + Math.max(0, linhas - 1) * ENTRELINHA_NOME,
    fonte,
    linhas: usadas,
  };
}

/** O desenho mais generoso que ainda cabe — ou o mais apertado, se nenhum couber. */
function melhorDesenho(campos, config, opcoes = {}) {
  let ultimo = null;
  let ultimoNivel = NIVEIS_DE_DESENHO[NIVEIS_DE_DESENHO.length - 1];
  for (const nivel of NIVEIS_DE_DESENHO) {
    ultimo = montarEtiqueta(campos, config, { ...opcoes, ...nivel });
    ultimoNivel = nivel;
    const folga = folgaDe(ultimo, config);
    if (folga >= 0) return { ...ultimo, folga, nivel };
  }
  return { ...ultimo, folga: folgaDe(ultimo, config), nivel: ultimoNivel };
}

/**
 * Que nível de desenho ESTA etiqueta vai receber no papel.
 *
 * ⚠️ EXISTE PARA A PRÉVIA NÃO MENTIR. A tela desenha em HTML e a impressora em
 * TSPL — dois desenhos diferentes do mesmo dado, e é daí que nasceu a classe
 * inteira de "na tela aparece, no papel não". Enquanto os dois existirem, pelo
 * menos as DECISÕES são tomadas num lugar só: a tela pergunta aqui quantas
 * linhas o nome vai ganhar, em vez de supor duas e ser desmentida pelo rolo.
 */
export const nivelDeDesenho = (campos, config, opcoes = {}) =>
  melhorDesenho(campos, config, opcoes).nivel;

/** O que vai para a impressora. */
export function etiquetaTSPL(campos, config, opcoes = {}) {
  return melhorDesenho(campos, config, opcoes).texto;
}

/**
 * Cabe? — e quanto sobra, em milímetros.
 *
 * ⚠️ MEDE O DESENHO DE VERDADE, não uma cópia da conta. O corpo cresce de cima
 * e o rodapé é ancorado embaixo; quando os dois se encontram o texto imprime
 * SOBREPOSTO e nada avisa — apareceu ligando val. original, marca, SIF e lote
 * ao mesmo tempo: o RESP. caía em cima do nome da casa. Refazer a soma aqui
 * daria uma segunda versão da verdade, que envelhece separada da primeira. Por
 * isso passa pelo MESMO `montarEtiqueta` que a impressora recebe.
 */
export function medirEtiqueta(campos, config, opcoes = {}) {
  // ⚠️ MEDE O MESMO DESENHO QUE VAI SAIR, com a mesma escolha de nível — senão
  // a tela avisaria sobre uma etiqueta que a impressora nem receberia.
  const { folga } = melhorDesenho(campos, config, opcoes);
  return { cabe: folga >= 0, folgaMm: Math.round((folga / PONTOS_POR_MM) * 10) / 10 };
}

/**
 * Vários itens numa tacada: cada bloco é uma etiqueta completa.
 *
 * `nomeBitmaps` é POR BLOCO porque cada item tem o seu nome desenhado — um
 * bitmap só serviria para o primeiro. Ausente, o nome sai na fonte interna.
 */
export const loteTSPL = (etiquetas, config) =>
  etiquetas
    .map(({ campos, copias, nomeBitmaps, qrBitmap, codigo }) => etiquetaTSPL(campos, config, { copias, nomeBitmaps, qrBitmap, codigo }))
    .join('');

/**
 * Texto → bytes Windows-1252.
 *
 * Depois do `paraASCII` já não sobra nada acima de 127, então isto é rede de
 * segurança — mas ela precisa existir: `TextEncoder` só faz UTF-8, e em UTF-8
 * um "Ç" que escapasse viraria DOIS bytes, lidos como dois caracteres
 * estranhos. Acima de 255 vira "?", nunca byte inválido: um byte solto pode
 * travar a impressão inteira por causa de um caractere.
 */
export function paraBytesLatin1(txt) {
  const s = String(txt ?? '');
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const cod = s.charCodeAt(i);
    out[i] = cod <= 0xff ? cod : 0x3f; // '?'
  }
  return out;
}
