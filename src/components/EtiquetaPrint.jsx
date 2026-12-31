import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { useUI } from '../store/UIContext';
import { useAuth } from '../store/AuthContext';
import RelogioErrado from './RelogioErrado';
import { useApp } from '../store/AppContext';
import { dadosDaEtiqueta, temUnidadesExtras, bloqueioDaFixa } from '../utils/unidades';
import { formatarCNPJ } from '../utils/documentos';
import { erroEmPortugues } from '../utils/erros';
import ResponsavelSelect from './ResponsavelSelect';
import QuemImprime from './QuemImprime';
import { useOperador } from '../store/OperadorContext';
import { assinaturaDaJanela } from '../utils/senhaEquipe';
import Dialogo from './Dialogo';
import Icon from './Icons';
import { CampoMedida } from './ui/TecladoNumerico';
import Aviso from './Aviso';
import { linkSuporte } from '../utils/suporte';
import { montarCamposEtiqueta, montarPayloadQR, configEtiqueta, gerarLoteId,
         usandoSugestaoDeAbertura, valeAEmbalagem, VER_EMBALAGEM,
         lembrarArmazenamentos, quantoSomaNaContagem, prazoInicialDaEtiqueta, metodoDoItem } from '../utils/etiquetas';
import { metodosDoProduto, normalizarMetodo, rotuloDoMetodo, textoDoPrazo, listarEstados, temPrazo } from '../utils/metodos';
import { armazenamentosAtivos, acharArmazenamento, nomeDoArmazenamento } from '../utils/armazenamento';
import { loteTSPL, medirEtiqueta, nivelDeDesenho } from '../utils/tspl';
import EtiquetaTSPL from './EtiquetaTSPL';
import { bitmapsDoNome } from '../lib/nomeEmBitmap';
import { caminhosDeImpressao, impressoraConectada, escolherImpressora, reconectarSePuder, enviarTSPL, desconectar, ehIOS } from '../lib/impressoraBLE';
import { hoje, fmtHora, fmtData, fmtNum } from '../utils/formatters';
import { bitmapDoQR } from '../utils/tsplBitmap';
import { codigoLegivel } from '../utils/baixaEtiqueta';
import { idDeImpressao } from '../utils/relatorioEtiquetas';
import { etiquetaComArmazenamento, temRecurso } from '../utils/modulos';
import { produtoAtivo, produtoTem } from '../utils/produto';

// Tamanho impresso do QR, calculado a partir do NÚMERO DE MÓDULOS do código.
//
// Térmica de 203 DPI = 8 pontos/mm. Cada módulo do QR precisa de ~4 pontos para
// sair com a borda limpa (abaixo disso o leitor não pega, por mais correto que
// o conteúdo esteja) → cada módulo precisa de ~0,5mm.
//
// ⚠️ A conta usa o total do viewBox, que INCLUI a zona de silêncio (margin:2 de
// cada lado). Dimensionar só pelos módulos do código deixa o QR ~10% menor do
// que o necessário — foi o que fez o código continuar ilegível mesmo depois de
// encurtar o payload.
// 0,5mm dá exatamente 3,99 pontos/módulo (203dpi = 7,99 pontos/mm, não 8) —
// ou seja, em cima do limite, sem folga nenhuma para variação da impressora.
// ⚠️ VOLTOU PARA 0,5 EM 30/09/2026, e dá: o QR virou o endereço do pote
// (versão 3, 29 módulos, contra os 41 da ficha em texto), e com 0,55 ele mais
// o código escrito embaixo comiam o rodapé e escondiam o RESP. da etiqueta
// cheia (medido na tela). 0,5 é o mesmo tamanho que o Bluetooth imprime
// (4 pontos por módulo, 15,5 mm).
const MM_POR_MODULO = 0.5;
const tamanhoQRmm = (modulosTotais, alturaMm) => {
  const ideal = (modulosTotais || 41) * MM_POR_MODULO;
  // não pode passar de metade da etiqueta (senão não sobra espaço pro texto)
  return Math.min(ideal, Math.max(alturaMm * 0.5, 18));
};

// Teto de cópias por item. Cada cópia é um bloco no DOM: digitar um zero a mais
// (100 → 1000) travava o aparelho renderizando mil etiquetas.
// ⚠️ SÃO 50 (regra do dono, 30/12/2026): é para ninguém imprimir um monte sem
// querer. Era 200, e "100" passava digitado ou falado. Quem precisa de mais
// imprime de novo. Vale em todo caminho: digitar, + e −, voz e outras telas.
const MAX_COPIAS = 50;
const limitarCopias = (n) => Math.min(Math.max(0, parseInt(n) || 0), MAX_COPIAS);

// Quantas etiquetas de papel uma lista de itens representa. É a unidade que a
// pessoa conta na bancada — não "itens", que é como o código enxerga.
const contarEtiquetas = (lista) =>
  (lista || []).reduce((soma, it) => soma + limitarCopias(it.quantidade), 0);

// "!" tocável. Texto curto fica no rótulo; o resto vem só se a pessoa pedir —
// parágrafo de apoio embaixo de cada campo empurra o formulário para baixo e
// ninguém lê.

function Dica({ texto }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setAberta(v => !v)}
        aria-label={aberta ? 'Fechar explicação' : 'O que é isto?'} aria-expanded={aberta}
        className="inline-flex items-center justify-center w-11 h-11 -my-3 align-middle">
        <span aria-hidden="true" className="w-5 h-5 rounded-full bg-gray-200 text-gray-700 text-xs font-bold leading-none flex items-center justify-center">!</span>
      </button>
      {aberta && (
        <span className="block font-normal normal-case text-xs text-gray-600 mt-1">{texto}</span>
      )}
    </>
  );
}

// Uma linha "RÓTULO: valor" da etiqueta (formato ficha de pré-preparo)
//
// ⚠️ TAMANHOS EM MILÍMETROS, e um pouco maiores que o óbvio (31/08/2026): a
// mesma etiqueta saiu do computador com letra menor que a do celular, porque
// aqui quem desenha é a fonte da tela e lá é a fonte interna da impressora, que
// tem outra proporção. Subiram ~10%, e SÓ o tamanho: espaçamento, colunas e
// ordem das linhas ficaram como estavam — o formato foi aprovado no papel, e
// mexer nele para "ganhar espaço" desfaria três rodadas de acerto.
// ⚠️ A etiqueta tem altura FIXA com corte no que passar. Subir mais que isso
// começa a empurrar o rodapé para fora — confira no navegador antes.
//
// ⚠️ VALOR ENCOSTADO NA DIREITA, todos no MESMO tamanho — o mesmo desenho do
// TSPL, e o histórico está lá em `utils/tspl.js`. O resumo: valores à direita
// só ficam uma linha sob a outra se todos tiverem o mesmo corpo; foi tentar
// destacar a validade aumentando a letra que quebrou o alinhamento.
//
// `forte` virou SUBLINHADO sob o valor. É o destaque que sobrou para a
// validade depois que ela perdeu o corpo maior, e um traço curto sob a data
// não se confunde com os dois divisores que a etiqueta já tem.
//
// ⚠️ Esta caixa se chama "Como vai sair". Sempre que o desenho do papel mudar,
// muda aqui junto — prévia que não confere é pior que prévia nenhuma.
function Linha({ rotulo, valor, forte = false, corpo = '3mm' }) {
  if (!valor) return null;
  return (
    <div className="flex justify-between" style={{ fontSize: corpo, gap: '2mm', marginBottom: forte ? '0.6mm' : 0 }}>
      <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{rotulo}:</span>
      <span style={{ fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        borderBottom: forte ? '0.35mm solid #000' : undefined, paddingBottom: forte ? '0.3mm' : undefined }}>{valor}</span>
    </div>
  );
}

// Etiqueta simples: uma linha de nome, SIF e LOTE juntos, endereço numa linha.
// É o que o TSPL entrega quando não sobra papel, e serve de queda para quem
// desenhar uma etiqueta sem perguntar o nível.
const NIVEL_PADRAO = { linhasNome: 1, sifLoteSeparado: false, linhasEndereco: 1 };

// Um bloco de etiqueta física (repetido N vezes conforme a quantidade de cópias).
// ⚠️ EXPORTADA para a prévia da ficha do item (Meus itens → "Ver etiqueta"):
// o desenho é um só, e a prévia de lá não pode virar uma terceira versão.
export function EtiquetaLabel({ campos, config, qr, estabelecimento, nivel = NIVEL_PADRAO, destacarRodape = false }) {
  const c = config.campos;
  const comQR = config.incluirQR && qr?.svg;
  const est = estabelecimento || {};
  const qrMm = comQR ? tamanhoQRmm(qr.modulos, config.alturaMm) : 0;
  // ⚠️ SIF e LOTE se separam em duas linhas quando não cabem juntos — a mesma
  // decisão que o TSPL toma, tomada no MESMO lugar (`nivelDeDesenho`). O papel
  // cortava "L-2026-0912-AB" pela metade, e lote pela metade não responde a
  // recall nenhum.
  const sifLoteSeparado = nivel.sifLoteSeparado && campos.sif && campos.lote;

  // ⚠️ ETIQUETA CHEIA ENCOLHIA A LETRA SOZINHA — cortando linha, em silêncio.
  // A etiqueta tem altura FIXA com corte no que passar, e o rodapé é ancorado
  // embaixo: com os seis campos ligados MAIS as quatro linhas de
  // estabelecimento, o miolo passava do espaço e a última linha simplesmente
  // não saía no papel. Ninguém via erro; via uma etiqueta sem o responsável.
  // (Medido no navegador: 59 px além do espaço, quase duas linhas.)
  //
  // ⚠️ Isto NÃO é o caso comum. Val. original vem desligada e marca/SIF costumam
  // ficar vazios — a etiqueta do dia a dia tem quatro linhas e cabe folgada no
  // tamanho maior. Por isso a redução é condicional: quem tem pouca coisa não
  // perde legibilidade por causa de quem tem muita.
  const linhasDeDados = [
    c.valOriginal !== false && campos.valOriginalFmt,
    c.fabricacao !== false && campos.dataFabricacaoFmt,
    c.validade !== false && campos.validadeFmt,
    c.marca !== false && campos.marca,
    (c.sif !== false || c.lote !== false) && campos.sifLoteValor,
    c.responsavel !== false && campos.responsavel,
  ].filter(Boolean).length + (sifLoteSeparado ? 1 : 0);
  const linhasDeRodape = (c.restaurante !== false && campos.restauranteNome ? 1 : 0)
    + (c.estabelecimento === false ? 0 : [est.cnpj, est.endereco, est.cidade || est.cep].filter(Boolean).length);
  // ⚠️ Com o QR (15,5 mm + o código), o rodapé fica alto: a partir de cinco
  // linhas de dados o corpo tem de apertar, senão a última some no papel.
  const apertado = linhasDeDados + linhasDeRodape >= 8 || (comQR && linhasDeDados >= 5);
  // ⚠️ A validade NÃO muda de tamanho — o destaque dela é o sublinhado, por
  // decisão do dono: valores de tamanhos diferentes quebram o alinhamento à
  // direita, e foi isso que a gente já corrigiu uma vez.
  // ⚠️ 2,5 e não 2,6: medido no navegador, 2,6 ainda passava 2 px do espaço
  // no caso cheio — e 2 px é uma linha cortada pela metade no papel.
  const corpo = apertado ? '2.5mm' : '3mm';
  return (
    <div className="etiqueta-label bg-white text-black flex flex-col"
      style={{ width: `${config.larguraMm}mm`, height: `${config.alturaMm}mm`, padding: '1.6mm 2mm', boxSizing: 'border-box', lineHeight: 1.25, fontFamily: 'system-ui, sans-serif' }}>
      {/* Cabeçalho: produto + medida */}
      {/* ⚠️ flexShrink 0 + limite de 2 linhas. A etiqueta tem ALTURA FIXA e o
          print CSS aplica overflow:hidden nela; sem esta trava um nome longo
          ("FILÉ MIGNON PORCIONADO 180G") empurrava o miolo e o RODAPÉ para fora
          do papel — sumia justamente o QR e o lote, numa etiqueta que fica
          colada no pote circulando na frente do cliente do restaurante. */}
      <div className="flex items-start justify-between gap-1 border-b border-black"
        style={{ paddingBottom: '0.8mm', marginBottom: '0.8mm', flexShrink: 0 }}>
        <div style={{
          fontSize: (campos.nome || '').length > 24 ? '3.2mm' : '3.9mm',
          fontWeight: 800, textTransform: 'uppercase',
          // Duas travas somadas de propósito: o line-clamp corta com reticências
          // onde o -webkit-box vale, e o maxHeight garante o corte mesmo onde
          // ele não vale (medi no navegador: o display computou flow-root, e aí
          // o clamp sozinho não corta nada).
          // ⚠️ QUANTAS LINHAS QUEM DECIDE É O TSPL (`nivelDeDesenho`), não esta
          // tela. Aqui eram sempre duas, e no papel era sempre uma: o nome
          // aparecia inteiro na prévia e saía cortado no rolo — quem conferia
          // antes de gastar etiqueta não tinha como saber. Agora as duas pontas
          // perguntam a mesma coisa para a mesma função.
          display: '-webkit-box', WebkitLineClamp: nivel.linhasNome, WebkitBoxOrient: 'vertical',
          maxHeight: nivel.linhasNome > 1 ? '9.5mm' : '4.8mm', overflow: 'hidden', wordBreak: 'break-word',
        }}>{campos.nome}</div>
        {campos.medida && <div style={{ fontSize: '3.4mm', fontWeight: 800, whiteSpace: 'nowrap' }}>{campos.medida}</div>}
      </div>
      {c.armazenamento !== false && campos.armazenamentoLabel && (
        // ⚠️ nowrap + ellipsis obrigatórios. A etiqueta tem ALTURA FIXA com
        // overflow:hidden; uma faixa de temperatura longa quebraria em duas
        // linhas e empurraria o rodapé (estabelecimento, QR e lote) para fora
        // do papel — o mesmo defeito que o nome comprido já causou. O limite
        // de caracteres na tela de Configurações é a outra metade da trava.
        <div style={{
          fontSize: apertado ? '2.7mm' : '3mm', fontWeight: 700,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>
          {campos.armazenamentoLabel}
          {campos.armazenamentoFaixa && (
            <span style={{ fontWeight: 600 }}> · {campos.armazenamentoFaixa}</span>
          )}
        </div>
      )}
      {/* Datas e dados */}
      <div className="flex-1" style={{ minHeight: 0, overflow: 'hidden' }}>
        {/* Os rótulos são os MESMOS que o TSPL imprime — inclusive as abreviações. */}
        {c.valOriginal !== false && <Linha rotulo="VAL. ORIG." valor={campos.valOriginalFmt} corpo={corpo} />}
        {c.fabricacao !== false && <Linha rotulo={campos.rotuloData} valor={campos.dataFabricacaoFmt} corpo={corpo} />}
        {c.validade !== false && <Linha rotulo="VALIDADE" valor={campos.validadeFmt} forte corpo={corpo} />}
        {c.marca !== false && <Linha rotulo="MARCA" valor={campos.marca} corpo={corpo} />}
        {/* ⚠️ SIF e LOTE dividem a linha — ver o porquê em utils/tspl.js.
            A prévia tem que bater com o papel, senão vira duas verdades. */}
        {(c.sif !== false || c.lote !== false) && (sifLoteSeparado ? (
          <>
            <Linha rotulo="SIF" valor={campos.sif} corpo={corpo} />
            <Linha rotulo="LOTE" valor={campos.lote} corpo={corpo} />
          </>
        ) : (
          <Linha rotulo={(campos.sifLoteRotulo || '').replace(':', '')} valor={campos.sifLoteValor} corpo={corpo} />
        ))}
        {c.responsavel !== false && <Linha rotulo="RESP." valor={campos.responsavel} corpo={corpo} />}
      </div>
      {/* Rodapé: estabelecimento + ID + QR */}
      {/* `destacarRodape`: em Administração → A casa a prévia pinta o que
          aqueles campos mudam. Fundo e anel PARA DENTRO — não mexem no tamanho
          de nada, e a medida do que cabe no papel continua a mesma. */}
      <div className={`flex items-end justify-between gap-1 border-t border-black${destacarRodape ? ' bg-amber-100 ring-2 ring-inset ring-amber-400' : ''}`}
        style={{ paddingTop: '0.8mm', marginTop: '0.8mm', flexShrink: 0 }}>
        {/* ⚠️ 2,1 mm saía ilegível no papel — o dono leu a etiqueta impressa e
            apontou o CNPJ e o endereço. Numa térmica, letra menor que ~2,4 mm
            perde o traço: o ponto é grande demais para desenhar a curva. */}
        <div style={{ fontSize: apertado ? '2.2mm' : '2.6mm', lineHeight: 1.35 }} className="min-w-0">
          {c.restaurante !== false && campos.restauranteNome && (
            <div style={{ fontWeight: 800, textTransform: 'uppercase' }}>{campos.restauranteNome}</div>
          )}
          {c.estabelecimento !== false && (
            <>
              {/* ⚠️ AGRUPADO COMO NO PAPEL, e a tela é que estava errada. Aqui
                  era "CNPJ + CEP" numa linha e a cidade sozinha na outra; no
                  TSPL é o CNPJ sozinho e "cidade + CEP" juntos — e lá não tem
                  escolha, porque CNPJ e CEP na mesma linha passam dos ~36
                  caracteres da fonte 2 e cortam justo o número que identifica a
                  cozinha. Quem tinha de ceder era a prévia. */}
              {/* com a pontuação: o banco guarda só os dígitos (27/09/2026) */}
              {est.cnpj && <div>CNPJ: {formatarCNPJ(est.cnpj)}</div>}
              {est.endereco && (
                <div className={nivel.linhasEndereco > 1 ? '' : 'truncate'}>{est.endereco}</div>
              )}
              {(est.cidade || est.cep) && (
                <div>{[est.cidade, est.cep].filter(Boolean).join('  ')}</div>
              )}
            </>
          )}
        </div>
        {comQR && (
          // QR em SVG (vetor), não imagem: a impressora térmica é 1 bit (ponto
          // preto ou branco). Um PNG reduzido para ~20mm chega borrado/cinza,
          // vira meio-tom e o leitor não pega. O SVG é rasterizado direto na
          // resolução da impressora, com borda dura (shape-rendering=crispEdges).
          // ⚠️ O CÓDIGO ESCRITO embaixo (baixa pela etiqueta, 30/09/2026): é
          // o que se digita quando o QR borra ou molha.
          <div style={{ width: `${qrMm}mm`, flexShrink: 0, textAlign: 'center' }}>
            <div aria-hidden="true"
              style={{ width: `${qrMm}mm`, height: `${qrMm}mm` }}
              className="[&>svg]:w-full [&>svg]:h-full [&>svg]:block"
              dangerouslySetInnerHTML={{ __html: qr.svg }} />
            {campos.loteId && (
              <div style={{ fontSize: '2.4mm', fontWeight: 800, lineHeight: 1.1, letterSpacing: '0.15mm' }}>
                {codigoLegivel(campos.loteId)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── A JANELA INTEIRA NA TELA, SEM ROLAR (23/11/2026, pedido do dono) ─────
// "Queria que tudo aparecesse na tela de uma vez, sem ter que rolar." Os
// campos ficaram justos e, se mesmo assim faltar altura (celular mais baixo,
// barra do navegador aberta), a PRÉVIA encolhe só o necessário — até 60% do
// tamanho real. Abaixo disso a etiqueta fica ilegível: aí a janela volta a
// rolar (vários itens de uma entrada, por exemplo).
// ⚠️ A conta não depende do zoom de agora (o que sobra é medido com ele e
// dividido pela altura natural): um ajuste basta, não fica oscilando.
// ⚠️ `zoom`, não `transform`: o zoom muda o espaço que a prévia ocupa; o
// transform só a desenharia menor, deixando o buraco do tamanho original.
// Só a TELA muda: o que vai para o papel é outra área (o portal lá embaixo).
// ⚠️ E CRESCE QUANDO SOBRA ESPAÇO (26/11/2026, pedido do dono: "a prévia da
// etiqueta poderia estar um pouco maior"): até 1,4 vez o tamanho real, sem
// passar da largura da janela. Parava no tamanho real, pequeno em tela grande.
const MENOR_PREVIA = 0.6;
const MAIOR_PREVIA = 1.4;
function usePreviaQueCabe(caixaRef, ativa) {
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const caixa = caixaRef.current;
    const painel = caixa?.closest('[role="dialog"]');
    const fundo = painel?.parentElement;
    if (!ativa || !caixa || !painel || !fundo) return undefined;
    const px = (v) => parseFloat(v) || 0;
    const ajustar = () => {
      const rotulo = caixa.firstElementChild;
      if (!rotulo) return;
      const aplicado = px(rotulo.style.zoom) || 1;
      const cc = getComputedStyle(caixa);
      // medidas com fração (getBoundingClientRect), não arredondadas
      const atual = caixa.getBoundingClientRect().height - px(cc.paddingTop) - px(cc.paddingBottom);
      if (atual <= 0) return;
      const natural = atual / aplicado;
      // o teto: 1,4× ou o que couber na largura da caixa
      const larguraNatural = rotulo.getBoundingClientRect().width / aplicado;
      const larguraLivre = caixa.clientWidth - px(cc.paddingLeft) - px(cc.paddingRight);
      const maximo = larguraNatural > 0
        ? Math.max(MENOR_PREVIA, Math.min(MAIOR_PREVIA, larguraLivre / larguraNatural))
        : 1;
      const cp = getComputedStyle(painel);
      const cf = getComputedStyle(fundo);
      const ocupado = painel.getBoundingClientRect().height + px(cp.marginTop) + px(cp.marginBottom) + px(cf.paddingTop) + px(cf.paddingBottom);
      const sobra = fundo.clientHeight - ocupado;
      // ⚠️ ZONA MORTA (24/11/2026, "a tela ao clicar em reimprimir está
      // tremida"): num celular de densidade 3 o arredondamento de pixel fazia
      // o zoom pular entre 0,79 e 0,80 A CADA QUADRO — a janela tremia.
      // Agora só encolhe se passar da tela (deixando 2 px) e só cresce com
      // mais de 16 px sobrando (deixando 8): no meio, fica como está.
      let novo = aplicado;
      if (sobra < 0) novo = (atual + sobra - 2) / natural;
      else if (sobra > 16 && aplicado < maximo) novo = (atual + sobra - 8) / natural;
      novo = Math.floor(Math.min(maximo, Math.max(MENOR_PREVIA, novo)) * 100) / 100;
      if (Math.abs(novo - aplicado) >= 0.01) setZoom(novo);
    };
    ajustar();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // no quadro seguinte: mudar de tamanho dentro do aviso do ResizeObserver
    // vira o erro "ResizeObserver loop" no console
    let quadro = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(ajustar); });
    ro.observe(painel);
    ro.observe(fundo);
    return () => { cancelAnimationFrame(quadro); ro.disconnect(); };
  }, [caixaRef, ativa]);
  return zoom;
}

const DA_EMBALAGEM = 'validade da embalagem';

export default function EtiquetaPrint() {
  const { etiquetaState, etiquetaOpcoes, fecharEtiquetas, toast } = useUI();
  const { sessao, impersonando } = useAuth();
  const { prefs, setPrefs, produtos, modulo, estoqueAtual, adicionarEtiquetas,
          registrarImpressoes, unidades, unidadeAtual, unidadeFixa, addEntrada, removeEntrada } = useApp();
  // ⚠️ O QUE SAI IMPRESSO NO POTE — nome no topo, CNPJ e endereço no rodapé —
  // é o da UNIDADE da cozinha aberta (M46). Na unidade principal é o de
  // sempre: o nome do estoque (texto antigo) ou o da conta, o CNPJ da CONTA
  // (nunca o da preferência: contas que editaram esse campo quando ele era
  // livre ainda têm um valor guardado) e o endereço de `prefs`. Na unidade
  // extra, tudo vem da linha dela. Um lugar só decide: `dadosDaEtiqueta`.
  const { nome: nomeImpresso, estabelecimento } = useMemo(() => dadosDaEtiqueta({
    unidade: unidadeAtual, estoque: estoqueAtual, nomeConta: sessao?.restauranteNome,
    cnpjConta: sessao?.cnpj, estabelecimentoConta: prefs.estabelecimento,
  }), [unidadeAtual, estoqueAtual, sessao?.restauranteNome, sessao?.cnpj, prefs.estabelecimento]);
  // Com mais de uma casa na conta, a janela diz de qual unidade vai sair
  const variasUnidades = temUnidadesExtras(unidades);
  // ⚠️ CONTA PRESA A UMA UNIDADE (M48): a etiqueta só sai quando o aparelho
  // já sabe qual é a unidade dela — no primeiro segundo (unidades ainda
  // chegando) ou com a unidade arquivada, sairia o CNPJ da principal.
  const bloqueioUnidade = bloqueioDaFixa(unidadeFixa, unidades, unidadeAtual?.id || null);
  // despensa não tem congelado/resfriado: a etiqueta do seco não pergunta isso
  // câmara fria — ou o Estoque Seco depois de aberto (ambiente ou geladeira)
  const comArmazenamento = etiquetaComArmazenamento(modulo);
  // ⚠️ QR SÓ NO PRO (baixa pela etiqueta, M59, 30/09/2026): no plano
  // Etiquetas nenhuma tela lê o código, e ele só ocuparia papel. No Pro vem
  // ligado por padrão (Configurações → Etiquetas desliga).
  // ⚠️ `guardaHistorico` mora AQUI porque o QR depende dele — ver o porquê
  // do nome em `registrarImpressao`, mais abaixo.
  // ⚠️ "SÓ NO PRO" É `estoque`, NÃO `historicoEtiquetas` (achado do dono,
  // 14/10/2026). O histórico vale nos DOIS planos desde 09/09 (a aba
  // Impressas do Etiquetas lê dele), então o QR e o "Dar entrada no estoque"
  // apareciam no plano Etiquetas — que não tem estoque, nem tela que leia o
  // código, nem a chave para desligar o QR (Ajustes esconde a opção).
  const produto = produtoAtivo(sessao, impersonando);
  const guardaHistorico = produtoTem(produto, 'historicoEtiquetas');
  const temEstoque = produtoTem(produto, 'estoque');
  const qrLigado = temEstoque && guardaHistorico && configEtiqueta(prefs).incluirQR !== false;
  const config = useMemo(() => ({ ...configEtiqueta(prefs), incluirQR: qrLigado }), [prefs, qrLigado]);
  // ⚠️ A CHAVE "VENCIMENTO" (Administração → Etiqueta) TIRA A LINHA DO PAPEL
  // (22/12/2026). A janela mostrava a faixa verde com a data do mesmo jeito, e
  // quem confere ali achava que o pote sairia com validade.
  const validadeSai = config.campos.validade !== false;
  // Estados de armazenamento configuráveis (Configurações → Sistema).
  const armazenamentos = armazenamentosAtivos(prefs);
  // Pista fria, Pista quente... — os estados da casa (Lote 11)
  const estados = listarEstados(prefs);
  const nomeDoEstado = (id) => estados.find(e => e.id === id)?.nome || '';
  // ⚠️ IMPRIMIR DÁ ENTRADA, SE A PESSOA QUISER (decisão do dono, 01/10/2026).
  // Imprimir pela tela Etiquetas não lançava nada no estoque: a saída pelo QR
  // depois deixava o saldo negativo e não achava o lote da validade. No Pro,
  // na cozinha que tem Entradas, a janela traz marcado "Dar entrada no
  // estoque". Não aparece quando a impressão já vem de uma entrada/produção
  // (`origemRegistro`), na reimpressão (mesmo código) nem na de teste.
  const podeDarEntrada = temEstoque && guardaHistorico && temRecurso(modulo, 'entradas');
  const elegivelEntrada = (item) => podeDarEntrada && !!item?.produtoId && !item.origemRegistro
    && !item.codigo && !item.reimpressao && !item.teste;

  // Cópia local editável dos itens + hora congelada na abertura do modal
  const [itens, setItens] = useState([]);
  // Cache de QR indexado pelo PRÓPRIO CONTEÚDO (payload), não pela posição do
  // item: assim um QR só é considerado pronto se foi gerado para os dados que
  // estão na tela agora. Indexado por índice, editar a data deixava o QR antigo
  // no lugar (texto novo + QR velho) até o laço assíncrono terminar.
  const [qrs, setQrs] = useState({}); // payload -> dataURL
  const [horaImpressao, setHoraImpressao] = useState('');
  // Responsável ÚNICO da impressão (sai no RESP. de todas as etiquetas).
  // ⚠️ SÓ É ESCOLHIDO NA MÃO COM A EQUIPE VAZIA (13/10/2026). Com a equipe
  // cadastrada, quem assina é quem entrou pelo nome e a senha ("Quem vai
  // imprimir?") — a lista livre deixava qualquer um imprimir no nome de
  // qualquer outro. A regra mora em `assinaturaDaJanela`, logo abaixo.
  const [respManual, setRespManual] = useState('');
  // Impressão direta (BLE + TSPL) — caminho a mais, nunca substituto
  const [enviando, setEnviando] = useState(false);
  const vezDoEnvio = useRef(0); // ver `imprimirDireto`
  // ⚠️ Guarda TOM junto do texto. "Nenhuma impressora escolhida" não é erro
  // vermelho — pode ser só o dono tendo fechado o seletor —, mas precisa
  // aparecer. Antes esse caso era engolido em SILÊNCIO (ver o catch abaixo).
  const [erroBLE, setErroBLE] = useState(null); // { texto, tom } | null
  const avisarBLE = (texto, tom = 'erro') => setErroBLE(texto ? { texto, tom } : null);
  // ⚠️ O contador de progresso JÁ EXISTIA no driver (`aoProgredir`) e nunca era
  // passado por ninguém — um lote de 40 etiquetas ficava em "Enviando…" sem
  // dizer onde estava. Agora o progresso é contado em ETIQUETAS, por item
  // confirmado, que é o que a pessoa vê sair do rolo.
  const [progresso, setProgresso] = useState(null); // { feitos, total } | null
  // ⚠️ Estado de verdade, não leitura direta de `impressoraConectada()` no
  // render: a conexão vive num módulo, fora do React, e mudá-la não repinta
  // nada. O rótulo do botão dependia dessa leitura e só acertava por acaso.
  const [conectada, setConectada] = useState(false);

  // Pergunta "saiu no papel?" do caminho do computador — ver `responderPapel`.
  // Guarda o PEDIDO de etiquetas que a gerou, não um sim/não: fechou e abriu
  // outro, a pergunta some sozinha.
  // (mora aqui em cima porque o nome de quem assina depende dela, logo abaixo)
  const [perguntaPara, setPerguntaPara] = useState(null);
  // respondeu "Não": a janela mostra o que conferir (preso ao mesmo pedido)
  const [naoSaiuPara, setNaoSaiuPara] = useState(null);

  // ── Quem assina (ver utils/senhaEquipe.js) ─────────────────────────
  const { operador, comEquipe, trocar: trocarOperador, expiracoes } = useOperador();
  const assinatura = assinaturaDaJanela({ itens, comEquipe, operador, manual: respManual });
  // ⚠️ O NOME FICA CONGELADO enquanto a etiqueta está saindo: na pergunta
  // "Saiu no papel?" e no envio pelo Bluetooth. A janela de impressão do
  // computador pode ficar aberta mais de 1 minuto — o nome de quem entrou
  // expiraria no meio, e o "Sim" contaria a etiqueta sem assinatura.
  const [congelado, setCongelado] = useState(null); // { pedido, nome }
  const congelaAgora = !!congelado && congelado.pedido === etiquetaState
    && (perguntaPara === etiquetaState || enviando);
  const responsavel = congelaAgora ? congelado.nome : assinatura.nome;
  // com a equipe cadastrada e ninguém escolhido, os botões não imprimem
  const faltaQuemImprime = !congelaAgora && assinatura.falta;

  // ⚠️ 1 MINUTO SEM USO NA TELA IMPRIMIR (pedido do dono, 03/11/2026, visto na
  // Suflex): o nome expira e a janela aberta por ela FECHA — a tela volta para
  // "Quem vai imprimir?". Nunca no meio do envio pelo Bluetooth nem com "Saiu
  // no papel?" aberto: ali o nome está congelado e a etiqueta termina de sair.
  // Aberta por Entradas ou Produção, a janela fica e pede o nome, como antes.
  // ⚠️ Pela EXPIRAÇÃO, não por "ficou sem operador": o "Trocar" daqui de
  // dentro também zera o operador, e fechar a janela nele perderia o que a
  // pessoa digitou.
  const expiracoesRef = useRef(expiracoes);
  useEffect(() => {
    if (expiracoes === expiracoesRef.current) return;
    expiracoesRef.current = expiracoes;
    if (etiquetaState && etiquetaOpcoes?.daTelaImprimir && !congelaAgora) fecharEtiquetas();
  }, [expiracoes, etiquetaState, etiquetaOpcoes, congelaAgora, fecharEtiquetas]);

  // A regra de qual caminho aparece vive em impressoraBLE, com teste.
  const { direto: mostrarDireto, dialogo: mostrarDialogo, semBluetooth } = caminhosDeImpressao();

  // ⚠️ O RECONECTAR SILENCIOSO SAIU DE DENTRO DO CLIQUE, e isto é a correção
  // do defeito que travava a tela. Antes ele rodava dentro de `imprimirDireto`:
  // tocar em imprimir ligava o "Enviando…" e ficava esperando um `gatt.connect()`
  // que, com a impressora desligada, NUNCA volta (a plataforma espera o
  // aparelho aparecer, de propósito) — e o seletor de dispositivos nem chegava
  // a abrir. Só acontecia em celular que JÁ tinha permissão salva, ou seja, a
  // partir da segunda tentativa.
  //
  // Aqui ele roda ao ABRIR o modal: não precisa de gesto do usuário, não
  // bloqueia botão nenhum, e se demorar não atrapalha — quando a pessoa tocar
  // em imprimir, ou já está conectada, ou o seletor abre na hora.
  useEffect(() => {
    if (!mostrarDireto) return undefined;
    let vivo = true;
    reconectarSePuder()
      .then(() => { if (vivo) setConectada(impressoraConectada()); })
      .catch(() => { /* falhar aqui só significa escolher na mão */ });
    return () => { vivo = false; };
  }, [mostrarDireto]);

  // Espelha o estado externo numa cópia local editável — setState síncrono intencional.
  useEffect(() => {
    if (etiquetaState) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- espelho de valor externo (mesmo padrão do CartaoMinMaxAuto)
      setItens(etiquetaState.map(i => {
        const p = i.produtoId ? produtos.find(x => x.id === i.produtoId) : null;
        const resolvido = {
          tipoData: 'fabricacao',
          dataFabricacao: hoje(),
          armazenamento: null,
          diasValidade: null,
          validade: null,
          valOriginal: '',
          medida: '',
          quantidade: 1,
          // marca/SIF vêm do cadastro do produto (Config → Produtos), editáveis por impressão
          marca: p?.marca || '',
          sif: p?.sif || '',
          // ⚠️ NÃO vem do cadastro do item: o lote muda a cada caixa que chega
          // do fornecedor, então ele nasce vazio e é digitado na impressão.
          lote: '',
          _unidade: p?.unidade || '',
          ...i,
        };
        // guarda data/armazenamento originais: se o usuário mudar qualquer um no
        // modal, a validade pré-calculada (do registro real) deixa de valer
        const n = limitarCopias(resolvido.quantidade);
        // ⚠️ SEMEIA os dias com o prazo do cadastro. Antes o campo só tinha
        // `placeholder`, então aparecia VAZIO — e o dono leu isso como "não
        // veio preenchido", que era justamente o contrário do combinado. Aqui
        // é a abertura do modal (efeito), nunca o render.
        // ⚠️ Produto ABERTO sem prazo cadastrado ganha a sugestão de 3 dias em
        // vez de sair sem validade nenhuma — ver diasIniciaisDaEtiqueta.
        // ⚠️ OS MÉTODOS DO ITEM (Lote 11): vêm de quem abriu a janela ou do
        // cadastro. O método escolhido é o pedido; senão, o do armazenamento
        // (e do estado, na reimpressão) — é o que faz a entrada, a produção e
        // a reimpressão abrirem no método certo sem saber que ele existe.
        const metodos = Array.isArray(resolvido.metodos)
          ? resolvido.metodos.map(normalizarMetodo)
          : (p ? metodosDoProduto(p) : []);
        const metodo = resolvido.metodoId !== undefined
          ? metodos.find(m => m.id === resolvido.metodoId) || null
          : metodos.find(m => m.armazenamento === resolvido.armazenamento && m.estado === (resolvido.estado || '')) || null;
        const ini = prazoInicialDaEtiqueta({ ...resolvido, metodos, metodoId: metodo?.id || null });
        const diasIniciais = ini.dias;
        const txt = (n) => (n > 0 ? String(n) : '');
        return {
          ...resolvido,
          quantidade: resolvido.quantidade === '' ? '' : n,
          // pediram mais que o teto (pela voz, por exemplo): a janela diz
          _passouDoTeto: parseInt(resolvido.quantidade) > MAX_COPIAS,
          metodos,
          metodoId: metodo?.id || null,
          // ⚠️ A REIMPRESSÃO diz se o papel original tinha hora (`semHora`) e
          // manda ela: a etiqueta de reposição sai igual, mesmo que o método
          // tenha mudado depois. Fora dela, vale a chave do método.
          mostrarHora: resolvido.semHora != null ? !resolvido.semHora : (metodo ? metodo.mostrarHora : true),
          diasOverride: txt(diasIniciais),
          horasOverride: txt(ini.horas),
          minutosOverride: txt(ini.minutos),
          _diasOriginal: txt(diasIniciais),
          _horasOriginal: txt(ini.horas),
          _minutosOriginal: txt(ini.minutos),
          _metodoOriginal: metodo?.id || null,
          // ⚠️ REIMPRESSÃO MANTÉM O CÓDIGO (30/09/2026): a etiqueta nova
          // substitui a estragada. Com código novo, o sistema contaria uma
          // embalagem a mais — e a velha continuaria "na prateleira".
          _lotes: Array.from({ length: n }, () => i.codigo || gerarLoteId()),
          _dataOriginal: resolvido.dataFabricacao,
          _armazOriginal: resolvido.armazenamento,
        };
      }));
      setHoraImpressao(fmtHora());
      setRespManual(etiquetaState[0]?.responsavel || prefs.responsavel || '');
    } else {
      setItens([]); setQrs({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- produtos só enriquece marca/sif na abertura; não deve reabrir o modal
  }, [etiquetaState]);

  // O pedido que está na tela AGORA: o envio pelo Bluetooth demora, e a pessoa
  // pode fechar a janela e abrir outra antes de ele terminar.
  const pedidoNaTela = useRef(null);
  useEffect(() => { pedidoNaTela.current = etiquetaState; }, [etiquetaState]);

  // Classe no <body> que ativa o CSS de impressão isolada (removida ao fechar)
  useEffect(() => {
    if (!etiquetaState) return;
    document.body.classList.add('imprimindo-etiqueta');
    return () => document.body.classList.remove('imprimindo-etiqueta');
  }, [etiquetaState]);

  // Esc fecha (mesmo padrão dos outros modais)
  useEffect(() => {
    if (!etiquetaState) return;
    const h = (e) => { if (e.key === 'Escape') fecharEtiquetas(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [etiquetaState, fecharEtiquetas]);

  // Campos calculados de cada item (validade reage à data/armazenamento editados).
  const camposDe = (item, loteId = null) => {
    // ⚠️ `diasOverride` GANHA de tudo: é o que a pessoa digitou agora, no modal.
    // Sem ele, item sem prazo cadastrado saía sem data de vencimento e a única
    // saída era largar a impressão e ir até Meus itens — com o pote na mão, no
    // meio do serviço. Também cobre o lote que veio com prazo diferente do
    // padrão, que é caso comum e não justifica mexer no cadastro.
    // ⚠️ DIAS, HORAS E MINUTOS ANDAM JUNTOS (Lote 11): basta um dos três
    // preenchido para valer o que está na tela. Se só os dias contassem, um
    // "2 h" com os dias em branco cairia no prazo do cadastro, e o
    // `prazos[armazenamento]` é o do método SEM estado — a pista quente de
    // 2 h sairia com os 3 dias do resfriado comum.
    const m = metodoDoItem(item);
    // ⚠️ "NÃO VENCE DEPOIS DE ABERTO": sem dias, a validade é a da embalagem. A
    // reimpressão segue o papel original, mesmo que o item tenha mudado depois.
    const daEmbalagem = item.codigo ? !!item.valeEmbalagem : valeAEmbalagem(item);
    const vale = (v) => v != null && v !== '';
    const digitou = vale(item.diasOverride) || vale(item.horasOverride) || vale(item.minutosOverride);
    // ⚠️ SEM NADA NO CAMPO, A MESMA CONTA QUE ABRIU A JANELA (22/12/2026). O
    // prazo do cadastro era calculado em três lugares, e eles discordavam: a
    // opção dizia "730 dias", a faixa "Sem validade". Um lugar só, agora:
    // prazoInicialDaEtiqueta (utils/etiquetas.js).
    const { dias, horas, minutos } = daEmbalagem ? { dias: 0, horas: 0, minutos: 0 } : digitou
      ? {
        dias: parseInt(item.diasOverride) || 0,
        horas: parseInt(item.horasOverride) || 0,
        minutos: parseInt(item.minutosOverride) || 0,
      }
      : prazoInicialDaEtiqueta(item);
    const naoEditado = item._dataOriginal === item.dataFabricacao && item._armazOriginal === item.armazenamento
      && (item._metodoOriginal ?? null) === (item.metodoId ?? null);
    const armaz = acharArmazenamento(prefs, item.armazenamento);
    return montarCamposEtiqueta({
      nome: item.nome,
      dataFabricacao: item.dataFabricacao,
      tipoData: item.tipoData,
      armazenamento: item.armazenamento,
      armazenamentoNome: armaz?.nome || nomeDoArmazenamento([], item.armazenamento),
      armazenamentoFaixa: armaz?.faixa || '',
      // sem método escolhido, o estado gravado na etiqueta original (reimpressão)
      estadoNome: m ? nomeDoEstado(m.estado) : (naoEditado ? item.estadoNome || '' : ''),
      horasValidade: horas,
      minutosValidade: minutos,
      validadeHora: naoEditado ? item.validadeHora || '' : '',
      validadeSemHora: naoEditado && !!item.validadeSemHora,
      valeEmbalagem: daEmbalagem,
      mostrarHora: item.mostrarHora !== false,
      restauranteNome: nomeImpresso,
      responsavel,
      // validade pronta (de registro real) só vale enquanto data/armazenamento não mudarem
      validade: naoEditado ? item.validade : null,
      diasValidade: dias,
      medida: item.medida,
      valOriginal: item.valOriginal || null,
      marca: item.marca,
      sif: item.sif,
      lote: item.lote,
      // ⚠️ A REIMPRESSÃO TRAZ A HORA ORIGINAL. Sem isto a etiqueta de reposição
      // saía com a hora de AGORA — e num item de 3 dias de validade a hora é
      // metade da informação: o pote passaria a alegar algumas horas a mais de
      // vida do que realmente tem. Impressão normal continua com a hora
      // congelada na abertura do modal.
      hora: item.horaOriginal || horaImpressao,
      loteId,
    });
  };

  // Id de lote POR CÓPIA física. Vive DENTRO do item (`_lotes`), criado nos
  // manipuladores de evento — nunca durante o render. Precisa ser estável: se
  // mudasse a cada tecla, o QR seria regerado sem parar e a etiqueta que sai na
  // impressora teria um id diferente do registrado no catálogo.
  const loteDaCopia = (item, copia) => item._lotes?.[copia] || '';

  // Payload do QR de cada item — é também a chave do cache de QR
  const payloadDe = (item, loteId) => (qrLigado && !item.teste ? montarPayloadQR(camposDe(item, loteId)) : '');

  // O QR em BITMAP para o Bluetooth, e o código escrito embaixo dele — um por
  // item (as cópias do Bluetooth saem iguais: `PRINT 1,N`, um código por lote).
  const qrPorItem = useMemo(
    () => itens.map(it => {
      const lote = loteDaCopia(it, 0);
      const pl = payloadDe(it, lote);
      const bitmap = pl ? bitmapDoQR(pl) : null;
      return bitmap ? { bitmap, codigo: codigoLegivel(lote) } : null;
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o conteúdo do QR depende só do código do lote (itens) e do plano
    [itens, qrLigado],
  );
  const opcoesDoQR = (idx) => (qrPorItem[idx] ? { qrBitmap: qrPorItem[idx].bitmap, codigo: qrPorItem[idx].codigo } : {});

  // ⚠️ O NOME COM A LETRA DA TELA, sempre que a impressão for pelo Bluetooth.
  // Pelo Bluetooth quem desenha é a fonte INTERNA da impressora, quadrada e
  // magra; pelo computador é a fonte da tela, rasterizada — e o dono comparou
  // as duas no papel e preferiu a segunda, principalmente no nome do item.
  // Mandar a MESMA letra pelo Bluetooth só é possível mandando PIXEL.
  //
  // ⚠️ VIROU PADRÃO EM 10/09/2026, e o interruptor saiu. Nasceu desligado
  // porque dependia de o firmware da MDK-022 aceitar o comando BITMAP, e isso
  // só se sabia imprimindo. O dono imprimiu, aprovou e pediu para tirar a
  // opção. A QUEDA CONTINUA: sem canvas (navegador estranho, contexto
  // bloqueado), `bitmapsDoNome` devolve null e o nome volta sozinho à fonte
  // interna. Só o botão é que saiu.
  //
  // ⚠️ SÓ NO CAMINHO DO BLUETOOTH. No computador quem imprime é o HTML, que já
  // tem essa letra; gerar bitmap lá seria trabalho jogado fora.
  //
  // ⚠️ DOIS BITMAPS POR ITEM, um para cada número de linhas. Com um só, gerado
  // para o nível que a tela tinha escolhido SEM ele, a escalada perdia o
  // degrau "nome volta a uma linha" e etiqueta cheia com nome longo estourava
  // o rodapé (folga 1,1 mm virava -1,9 mm, medido). Ver `bitmapDoNivel` em
  // utils/tspl.js.
  const usaBitmap = mostrarDireto;
  const bitmapsPorItem = useMemo(
    () => itens.map(it => (usaBitmap
      ? bitmapsDoNome(camposDe(it, loteDaCopia(it, 0)), { ...config, estabelecimento })
      : null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- camposDe/loteDaCopia leem só itens, responsavel e props estáveis (mesmo padrão do efeito de QR acima)
    [usaBitmap, itens, config, estabelecimento, responsavel],
  );

  // ⚠️ UMA CONTA SÓ, PARA AS DUAS PERGUNTAS, e memoizada. "Cabe no papel?" e
  // "quantas linhas o nome ganha?" são a MESMA conta: o nível escolhido é
  // justamente o que coube. E ela é cara — desenha a etiqueta inteira em TSPL,
  // até quatro vezes (uma por nível). Rodar isso solto no corpo do render, uma
  // vez por item e outra por CÓPIA na área de impressão, era refazer o mesmo
  // desenho dezenas de vezes a cada tecla digitada no modal.
  //
  // ⚠️ MEDE COM OS BITMAPS quando eles vão ser usados. Medindo sem, a tela
  // dizia "cabe" sobre uma etiqueta que o papel entregava estourada.
  const desenhos = useMemo(
    () => itens.map((it, idx) => {
      const campos = camposDe(it, loteDaCopia(it, 0));
      const alvo = { ...config, estabelecimento };
      // ⚠️ MEDE COM O QR quando ele vai sair: ele estreita o rodapé e pode
      // empurrar o endereço para a segunda linha
      const op = { ...(bitmapsPorItem[idx] ? { nomeBitmaps: bitmapsPorItem[idx].bitmaps } : {}), ...opcoesDoQR(idx) };
      return { nivel: nivelDeDesenho(campos, alvo, op), cabe: medirEtiqueta(campos, alvo, op).cabe };
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- camposDe/loteDaCopia leem só itens, responsavel e props estáveis (mesmo padrão do efeito de QR acima)
    [itens, config, estabelecimento, responsavel, bitmapsPorItem, qrPorItem],
  );
  const nivelDoItem = (idx) => desenhos[idx]?.nivel ?? NIVEL_PADRAO;

  // A imagem do nome na prévia é a do NÍVEL que o papel vai usar — o mesmo
  // pixel que vai no BITMAP do TSPL, não uma recriação dele.
  const nomeImagem = bitmapsPorItem[0]
    ? (bitmapsPorItem[0].imagens[nivelDoItem(0).linhasNome] || bitmapsPorItem[0].imagens[1])
    : null;

  // O MESMO texto que vai pelo Bluetooth, para a prévia desenhar em vez de
  // adivinhar. Uma etiqueta só (a primeira), sem cópias: o interpretador para
  // no primeiro `PRINT`.
  const tsplDaPrevia = useMemo(
    () => (itens.length
      ? loteTSPL([{ campos: camposDe(itens[0], loteDaCopia(itens[0], 0)), copias: 1,
                    nomeBitmaps: bitmapsPorItem[0]?.bitmaps, ...opcoesDoQR(0) }],
                 { ...config, estabelecimento })
      : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mesmas dependências reais de `desenhos` acima
    [itens, config, estabelecimento, responsavel, bitmapsPorItem, qrPorItem],
  );

  // Gera os QR codes quando ligado (async — toDataURL é Promise).
  // Só gera o que ainda não está em cache: editar um item de um lote não
  // refaz o QR dos outros.
  useEffect(() => {
    if (!config.incluirQR || !itens.length) return;
    let ativo = true;
    (async () => {
      const todos = [];
      itens.forEach((it) => {
        for (let c = 0; c < limitarCopias(it.quantidade); c++) {
          const pl = payloadDe(it, loteDaCopia(it, c));
          if (pl) todos.push(pl);
        }
      });
      const pendentes = [...new Set(todos)].filter(p => !qrs[p]);
      if (!pendentes.length) return;
      const novos = {};
      for (const payload of pendentes) {
        try {
          const svg = await QRCode.toString(payload, {
            type: 'svg',
            // margin em "módulos" — a zona de silêncio faz parte do padrão QR;
            // sem ela a câmera não acha a borda do código. Um módulo dentro do
            // desenho + o papel em branco em volta (o mesmo do Bluetooth).
            margin: 1,
            // 'M' recupera ~15% de dano (vinco, condensação do freezer, borrão)
            // sem inflar demais o número de módulos. Ver montarPayloadQR.
            errorCorrectionLevel: 'M',
          });
          // o viewBox traz os módulos JÁ com a zona de silêncio — é essa conta
          // que define o tamanho físico mínimo para o código sair legível
          const modulos = parseInt((svg.match(/viewBox="0 0 (\d+)/) || [])[1], 10) || 41;
          novos[payload] = { svg, modulos };
        } catch { /* QR falhou — etiqueta sai sem ele */ }
      }
      // acumula no cache (não substitui): os QRs já prontos continuam valendo
      if (ativo) setQrs(prev => ({ ...prev, ...novos }));
    })();
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- camposDe lê só props estáveis + itens/responsavel (já na lista); qrs é lido só como cache
  }, [itens, config.incluirQR, responsavel]);

  // a prévia que encolhe para a janela caber na tela (ver usePreviaQueCabe)
  const previaRef = useRef(null);
  const zoomPrevia = usePreviaQueCabe(previaRef, !!etiquetaState && itens.length > 0);

  if (!etiquetaState) return null;

  // Mantém um id por cópia: crescer a quantidade cria ids novos; diminuir
  // corta os do fim, sem mexer nos que já estavam (o QR deles não muda).
  const comLotes = (it) => {
    const n = limitarCopias(it.quantidade);
    const atuais = it._lotes || [];
    if (atuais.length === n) return it;
    const novos = atuais.slice(0, n);
    while (novos.length < n) novos.push(it.codigo || gerarLoteId());
    return { ...it, _lotes: novos };
  };

  const setItem = (idx, patch) => setItens(prev => prev.map((it, i) => i === idx ? comLotes({ ...it, ...patch }) : it));

  // ── Método de conservação (Lote 11) ──
  // Os métodos do item cujo armazenamento a casa ainda usa. O seletor guarda
  // "m:<método>" ou "a:<armazenamento>" (o item que abriu sem método).
  const metodosLigados = (item) => (item.metodos || []).filter(m => armazenamentos.some(a => a.id === m.armazenamento));
  const valorDe = (metodoId, armazenamento) => (metodoId ? `m:${metodoId}` : `a:${armazenamento || 'congelado'}`);
  // ⚠️ SÓ O QUE FOI CADASTRADO NO ITEM, COM PRAZO (pedido do dono, 03/11/2026,
  // visto na Suflex). "Outro armazenamento" e os métodos sem prazo saíram: o
  // sal cadastrado só em ambiente não mostra congelado nem resfriado, e ninguém
  // toca sem querer numa opção que imprimiria sem validade. Fica sempre a
  // opção em que a janela ABRIU — o Seco abre em ambiente, sem método, com a
  // sugestão de 3 dias —, para dar para voltar a ela.
  const opcoesDeConservacao = (item) => {
    const comPrazo = metodosLigados(item).filter(temPrazo).map(m => `m:${m.id}`);
    const abriu = valorDe(item._metodoOriginal, item._armazOriginal);
    return comPrazo.includes(abriu) ? comPrazo : [abriu, ...comPrazo];
  };
  // reimpressão: o papel novo sai igual ao que estragou — o método não se troca
  const reimpressao = (item) => !!(item.codigo || item.assinaturaOriginal);
  // o texto de cada opção: o nome, a faixa e o PRAZO que vai sair — sem o
  // prazo não dá para comparar congelado x refrigerado na hora de escolher
  const textoDaOpcao = (item, valor) => {
    // a sugestão de 3 dias do produto aberto sem prazo (Seco) também se diz
    const sugerido = (it) => {
      const d = prazoInicialDaEtiqueta(it).dias;
      if (valeAEmbalagem(it)) return DA_EMBALAGEM;
      return d > 0 ? `${d} ${d === 1 ? 'dia' : 'dias'}${usandoSugestaoDeAbertura(it, d) ? ' (sugestão)' : ''}` : 'sem validade';
    };
    const m = valor.startsWith('m:') ? metodosLigados(item).find(x => x.id === valor.slice(2)) : null;
    if (m) {
      const faixa = armazenamentos.find(a => a.id === m.armazenamento)?.faixa;
      const prazo = temPrazo(m) ? textoDoPrazo(m) : sugerido({ ...item, metodoId: m.id, armazenamento: m.armazenamento });
      return `${rotuloDoMetodo(m, armazenamentos, estados)}${faixa ? ` · ${faixa}` : ''} · ${prazo}`;
    }
    const armazenamento = valor.startsWith('a:') ? valor.slice(2) : item.armazenamento;
    const a = acharArmazenamento(prefs, armazenamento);
    return `${a?.nome || nomeDoArmazenamento([], armazenamento)}${a?.faixa ? ` · ${a.faixa}` : ''} · ${sugerido({ ...item, metodoId: null, armazenamento })}`;
  };
  const textoOuVazio = (n) => (n > 0 ? String(n) : '');
  // ⚠️ Trocar o método RESEMEIA dias, horas e minutos com o prazo dele — o
  // mesmo motivo do armazenamento: o número do anterior grudado no campo
  // sairia impresso, com data errada e sem aviso.
  const escolherConservacao = (idx, item, valor) => {
    if (valor.startsWith('m:')) {
      const m = (item.metodos || []).find(x => x.id === valor.slice(2));
      if (!m) return;
      const ini = prazoInicialDaEtiqueta({ ...item, metodoId: m.id });
      setItem(idx, {
        metodoId: m.id, armazenamento: m.armazenamento, mostrarHora: m.mostrarHora,
        diasOverride: textoOuVazio(ini.dias), horasOverride: textoOuVazio(ini.horas), minutosOverride: textoOuVazio(ini.minutos),
      });
      return;
    }
    const armazenamento = valor.slice(2);
    // a mesma conta do texto da opção (textoDaOpcao) e da abertura da janela
    const ini = prazoInicialDaEtiqueta({ ...item, metodoId: null, armazenamento });
    setItem(idx, {
      metodoId: null, armazenamento, mostrarHora: true,
      diasOverride: textoOuVazio(ini.dias), horasOverride: '', minutosOverride: '',
    });
  };
  // Stepper com update funcional: toques rápidos seguidos não podem ler closure velha
  const mudarQtd = (idx, delta) => setItens(prev => prev.map((it, i) =>
    i === idx ? comLotes({
      ...it, quantidade: limitarCopias((parseInt(it.quantidade) || 0) + delta),
      _passouDoTeto: (parseInt(it.quantidade) || 0) + delta > MAX_COPIAS,
    }) : it));
  const totalEtiquetas = itens.reduce((s, i) => s + (parseInt(i.quantidade) || 0), 0);
  // QR ligado: segura o Imprimir até TODOS os QRs dos itens a imprimir ficarem
  // prontos (toDataURL é assíncrono — sem isso a etiqueta podia sair sem QR)
  // Checa pelo CONTEÚDO: se a data/armazenamento acabou de mudar, o QR daquele
  // conteúdo ainda não existe e o Imprimir fica travado até ele ficar pronto —
  // nunca sai etiqueta com texto novo e QR velho.
  const qrPendente = config.incluirQR && itens.some(it => {
    const n = limitarCopias(it.quantidade);
    for (let c = 0; c < n; c++) {
      const pl = payloadDe(it, loteDaCopia(it, c));
      if (pl && !qrs[pl]) return true;
    }
    return false;
  });

  // jeito do Magurō (23/11/2026): campo de 56 px, moldura de 3 px, letra grande
  // 48 px (não 56) desde 23/11/2026: a janela inteira cabe na tela sem rolar
  const inputCls = 'w-full min-h-12 border-2 border-polo-linha focus:border-polo-navy rounded-2xl px-3 text-lg text-polo-navy bg-white';
  const rotuloCls = 'text-xs font-bold uppercase tracking-wide text-polo-tinta';

  // Ao imprimir, cada cópia vira uma ETIQUETA FÍSICA registrada: é o que
  // permite depois contar por leitura de QR e saber o que ainda está na
  // prateleira. Sem isto o id no código seria só enfeite.
  //
  // ⚠️ SÓ NO PLANO COMPLETO. Quem lê esses registros são a contagem por câmera
  // do Inventário e a tela de Validades — as duas fora do plano Etiquetas. Lá
  // isto era uma linha gravada e enviada ao servidor por etiqueta, para tela
  // nenhuma; num dia de cinquenta etiquetas, cinquenta registros para ninguém.
  // O dono confirmou o desligamento em 30/08/2026.
  //
  // ⚠️ Quem faz UPGRADE começa o histórico do dia do upgrade. É consequência
  // aceita: ele nunca teve a tela que usa esse histórico, então não perde nada
  // que já enxergasse.
  // (`guardaHistorico` é calculado lá em cima, junto do QR)

  // ⚠️ RECEBE QUAIS ITENS SAÍRAM DE VERDADE. Antes registrava sempre a lista
  // inteira, e isso só era verdade quando o envio ia até o fim. Se a impressora
  // caísse no meio de um lote, o que já tinha saído no papel NÃO ficava
  // gravado: mandar de novo reimprimia tudo, gastando rolo e colando etiqueta
  // duplicada em pote que já tinha uma. Sem argumento continua registrando
  // tudo — é o caminho do diálogo do navegador, que é atômico.
  // ⚠️ `umCodigoPorCopia` decide se o lote vira N linhas ou UMA — e a regra é
  // simples: só se grava código que EXISTE em papel.
  //
  // O caminho do Bluetooth manda `PRINT 1,N`, que faz a impressora repetir a
  // MESMA etiqueta N vezes — as N saem com o mesmo código. Mas o histórico
  // gravava N códigos diferentes: N-1 deles não existiam em pote nenhum. Um
  // código inventado é pior que código nenhum, porque a tela de Validades e a
  // leitura por câmera tratam cada linha como um pote real.
  //
  // No caminho do diálogo do navegador cada cópia é desenhada separada, com o
  // seu próprio QR — ali os N códigos existem mesmo, e continuam N linhas.
  // Com o QR desligado nem ali há código impresso, e vira uma linha só.
  //
  // ⚠️ Consequência aceita pelo dono (03/09): com uma linha por lote, o
  // histórico conta LOTES e não potes. Três potes iguais aparecem como uma
  // linha — por isso `copias` vai gravado junto, para a tela poder dizer
  // quantos foram sem precisar inventar identidade para cada um.
  // quanto do item entra no estoque com estas etiquetas: cópias × medida
  // (na unidade do item); sem medida que converta, o número digitado
  const entradaDoItem = (item, c = camposDe(item)) => {
    const p = produtos.find(x => x.id === item.produtoId);
    const n = limitarCopias(item.quantidade);
    const por = p ? quantoSomaNaContagem(c.medida, p.unidade) : null;
    const total = por
      ? Math.round(por * n * 1000) / 1000
      : (parseFloat(String(item._qtdEntrada || '').replace(',', '.')) || 0);
    return { porEmbalagem: por, total: total > 0 ? total : 0, unidade: p?.unidade || '' };
  };

  const darEntrada = (lista) => {
    const itensEntrada = lista
      .filter(i => elegivelEntrada(i) && i._darEntrada !== false)
      .map(i => {
        const c = camposDe(i);
        const e = entradaDoItem(i, c);
        if (!(e.total > 0)) return null;
        return {
          produtoId: i.produtoId, quantidade: e.total,
          ...(c.validade ? { validade: c.validade } : {}),
          ...(c.armazenamento ? { armazenamento: c.armazenamento } : {}),
        };
      })
      .filter(Boolean);
    if (!itensEntrada.length) return;
    const novo = addEntrada({
      data: hoje(), hora: fmtHora(), responsavel: responsavel.trim(),
      obs: 'Pela impressão das etiquetas',
      armazenamento: itensEntrada[0].armazenamento || null,
      itens: itensEntrada,
    });
    if (novo?.id) {
      const nomes = itensEntrada.map(x => {
        const p = produtos.find(y => y.id === x.produtoId);
        return `${fmtNum(x.quantidade)} ${p?.unidade || ''} de ${p?.nome || ''}`.trim();
      }).join(', ');
      toast(`Entrada lançada: ${nomes}.`, 'sucesso', { duracao: 6000, acao: { label: 'Desfazer', onClick: () => removeEntrada(novo.id) } });
    }
  };

  const registrarImpressao = (soEstes, umCodigoPorCopia = true, idDe = null) => {
    if (!guardaHistorico) return;
    const hojeISO = hoje();
    const novas = [];
    (soEstes || itens).forEach(item => {
      const n = limitarCopias(item.quantidade);
      if (!n) return;
      // reimpressão com o MESMO código: a linha da etiqueta já existe
      if (item.codigo) return;
      const c = camposDe(item);
      const quantos = umCodigoPorCopia ? n : 1;
      for (let i = 0; i < quantos; i++) {
        const loteId = loteDaCopia(item, i);
        if (!loteId) continue;
        novas.push({
          id: loteId,
          produtoId: item.produtoId || null,
          nome: c.nome,
          medida: c.medida || '',
          validade: c.validade || null,
          fabricacao: c.dataFabricacao || null,
          // ⚠️ GUARDA O ARMAZENAMENTO, e não é enfeite: a reimpressão
          // (/impressas) promete devolver a MESMA etiqueta, e sem isto ela
          // saía sem a linha "CONGELADO · -18°C" que estava no papel original.
          // Vai o id, não o rótulo — o nome e a faixa de temperatura são
          // configuráveis e a etiqueta nova deve sair com o texto de hoje.
          armazenamento: c.armazenamento || null,
          // Lote 11: o estado e o horário da validade, para a reimpressão
          // sair igual. Só quando existem — a linha tem teto de 2 KB (M55).
          ...(c.estadoNome && { estado: metodoDoItem(item)?.estado || item.estado || '', estadoNome: c.estadoNome }),
          ...(item.metodoId && { metodoId: item.metodoId }),
          ...(c.validadeHora && c.validadeHora !== c.hora && { validadeHora: c.validadeHora }),
          ...(!c.mostrarHora && { semHora: true }),
          // a data do fabricante sai sem hora; e o papel que dizia "VER EMBALAGEM"
          ...(c.validadeSemHora && { validadeSemHora: true }),
          ...(c.daEmbalagem && { valeEmbalagem: true }),
          // ⚠️ O QUE FOI DIGITADO NA HORA (auditoria 04/11/2026): o lote do
          // fabricante e a validade original não estão no cadastro. Sem guardar,
          // a reimpressão saía SEM o lote, que é o que liga o pote ao recall.
          // Marca e SIF também, para a reposição sair igual ao papel original.
          ...(c.lote && { lote: c.lote }),
          ...(c.valOriginal && { valOriginal: c.valOriginal }),
          ...(c.marca && { marca: c.marca }),
          ...(c.sif && { sif: c.sif }),
          tipoData: c.tipoData || 'fabricacao',
          // ⚠️ DUAS HORAS DIFERENTES, e confundir as duas estraga as duas
          // telas. `hora` é a que está IMPRESSA no papel (na reimpressão, a da
          // etiqueta original — senão o pote passaria a alegar mais vida do
          // que tem). `impressoEmHora` é quando o rolo andou de verdade, e é
          // isso que o dono quer ver na lista: reimpressão às 21h de uma
          // etiqueta manipulada às 10h tem que aparecer como 21h.
          hora: c.hora || '',
          impressoEmHora: fmtHora(),
          responsavel: c.responsavel || '',
          impressoEm: hojeISO,
          // ⚠️ O MESMO id da linha do relatório (M43/M44): é o que deixa a
          // conta dona apagar a etiqueta dos dois lugares de uma vez.
          impressaoId: idDe?.get(item) || null,
          status: 'valida',
          // quantas etiquetas de papel esta linha representa
          copias: umCodigoPorCopia ? 1 : n,
        });
      }
    });
    if (novas.length) {
      // só as NOVAS vão ao banco, uma linha cada (M49) — a lista inteira não
      // viaja mais a cada etiqueta
      adicionarEtiquetas(novas);
    }
  };

  // ── Caminho 1: diálogo do navegador (sempre existe) ─────────
  // ⚠️ TUDO QUE ACONTECE AO IMPRIMIR PASSA POR AQUI, nos dois caminhos. A
  // memória do armazenamento NÃO podia ir dentro de `registrarImpressao`: ela
  // só roda quando a conta guarda histórico, e o plano Etiquetas não guarda —
  // então a memória nunca funcionaria justo no produto que vai ser vendido.
  const aoImprimir = (soEstes, umCodigoPorCopia = true) => {
    // ⚠️ ETIQUETA DE TESTE (aba Impressora) NÃO REGISTRA NADA: nem relatório,
    // nem aba Impressas, nem o responsável e o armazenamento lembrados. Ela
    // serve para conferir o rolo — contar seria mentir no relatório do dono.
    const lista = (soEstes || itens).filter(i => !i.teste);
    if (!lista.length) return;
    // Um id por item, gerado ANTES das duas gravações: o mesmo vai para a
    // lista de Impressas e para a linha do relatório.
    const idDe = new Map(lista.map(item => [item, idDeImpressao()]));
    registrarImpressao(lista, umCodigoPorCopia, idDe);
    // só o que SAIU no papel entra no estoque (`lista` já é isso)
    darEntrada(lista);
    // ⚠️ CADA IMPRESSÃO VIRA UMA LINHA NO BANCO (M43): é o que alimenta o
    // relatório do dono por dia, semana e mês. Isto SUBSTITUI a chamada ao
    // contador da M42 — `registrar_impressoes` soma no mesmo contador do
    // painel, então as duas juntas contariam cada etiqueta duas vezes.
    //
    // ⚠️ Sem `await` e sem erro na tela: impressão não espera rede. Sem
    // internet o lote vai para a fila offline e sobe quando voltar (ver
    // `registrarImpressoes` no AppContext).
    //
    // ⚠️ O DIA É O DO APARELHO, não o do servidor. O banco conta em UTC: uma
    // etiqueta das 22h em Recife cairia no dia seguinte.
    if (!sessao?.demo) {
      const dia = hoje();
      const hora = fmtHora();
      const eventos = [];
      lista.forEach(item => {
        const copias = limitarCopias(item.quantidade);
        if (!copias) return;
        const c = camposDe(item);
        eventos.push({
          id: idDe.get(item), dia, hora,
          item: c.nome || '', responsavel: c.responsavel || '',
          copias,
          // marcada pela aba Impressas ao pedir a repetição (ver `reimprimir`)
          reimpressao: !!item.reimpressao,
          // a unidade que imprimiu (M46) — separa o relatório por casa
          unidade: unidadeAtual?.id || null,
        });
      });
      registrarImpressoes(eventos);
    }
    // ⚠️ REIMPRESSÃO NÃO TROCA QUEM ESTÁ LEMBRADO. Ela abre com o nome de quem
    // assinou a etiqueta ORIGINAL (o papel de reposição sai igual ao que
    // estragou) — e gravar esse nome aqui fazia as etiquetas NOVAS seguintes
    // saírem assinadas por quem talvez nem esteja no turno. O RESP. é o campo
    // que a fiscalização cobra.
    const soReimpressao = lista.length > 0 && lista.every(i => i.reimpressao);
    // ⚠️ `setPrefs` (plural) para gravar as duas de uma vez. Dois `setPref`
    // seguidos leriam as prefs pelo ref, que só é atualizado no efeito
    // seguinte — o segundo apagaria o primeiro.
    setPrefs({
      ultimoArmazenamento: lembrarArmazenamentos(
        prefs.ultimoArmazenamento, itens, produtos.map(p => p.id),
      ),
      // ⚠️ QUEM ETIQUETA VIRA O PADRÃO DA PRÓXIMA ETIQUETA. Oito telas do app
      // já gravavam isto ao registrar (Entradas, Produção, Saídas...) e a
      // etiqueta era a única que só LIA e nunca escrevia. No plano Etiquetas,
      // onde aquelas telas nem existem, o campo nunca era preenchido por
      // ninguém: a pessoa escolhia o nome a cada pote, o dia inteiro.
      // Só grava quando alguém foi escolhido — imprimir sem responsável não
      // pode apagar quem estava lembrado.
      ...(responsavel.trim() && !soReimpressao ? { responsavel } : {}),
    });
  };

  // ⚠️ FALTA O RESPONSÁVEL? Veio de um erro real: o dono imprimiu um lote,
  // só viu depois que o RESP. saiu em branco e teve que refazer. Trava os DOIS
  // botões, não só o do diálogo — senão a impressão direta, que é a que a
  // cozinha usa, passaria por baixo da regra que o dono ligou.
  // a etiqueta de teste da aba Impressora: não exige quem assina, não pergunta
  // se saiu no papel e não registra nada (ver aoImprimir)
  const soTeste = itens.length > 0 && itens.every(i => i.teste);
  const faltaResponsavel = !soTeste && config.exigirResponsavel === true && !responsavel.trim()
    || faltaQuemImprime;

  // ⚠️ O RESUMO COLADO NO BOTÃO (pedido do dono, 23/09/2026). O botão de
  // imprimir ficou fixo no rodapé da janela — antes ele morava no FIM, e a
  // cada etiqueta a pessoa rolava a tela com a mão suja até achá-lo. Com o
  // botão sempre à vista, o último olhar antes do toque cai aqui: o
  // armazenamento e o vencimento que vão para o pote. Não é um toque a mais.
  const aSair = itens.filter(it => limitarCopias(it.quantidade) > 0);
  const nEtiquetas = totalEtiquetas === 1 ? '1 etiqueta' : `${totalEtiquetas} etiquetas`;
  let resumoDoRodape = null;
  if (aSair.length === 1) {
    const c = camposDe(aSair[0]);
    if (!validadeSai) c.validadeFmt = ''; // o resumo é do que vai para o papel
    resumoDoRodape = {
      partes: [c.armazenamentoLabel, c.validadeFmt ? `vence ${c.validadeFmt}` : null, nEtiquetas].filter(Boolean),
      // item sem vencimento sai só com identificação — vale um olhar a mais
      semVencimento: !c.validadeFmt && !soTeste,
    };
  } else if (aSair.length > 1) {
    resumoDoRodape = { partes: [`${aSair.length} itens`, nEtiquetas], semVencimento: false };
  }

  // ⚠️ "SAIU NO PAPEL?" — SÓ NO CAMINHO DO COMPUTADOR. Defeito achado pelo
  // dono em 10/09/2026: tocar em "Imprimir pelo computador" abre a janela de
  // impressão do navegador, e a etiqueta já era CONTADA ali — mesmo que ele
  // fechasse a janela sem imprimir. Entrou no relatório uma etiqueta que
  // nunca existiu.
  //
  // ⚠️ E NÃO HÁ COMO O APP SABER SOZINHO. O navegador não conta se a pessoa
  // imprimiu ou cancelou: `window.print()` volta igual nos dois casos, e o
  // evento `afterprint` também dispara nos dois. Perguntar é o único jeito
  // certo. O Bluetooth não pergunta nada — lá o app sabe o que a impressora
  // recebeu.
  //
  // ⚠️ PARA NÃO VIRAR UM PASSO A MAIS (preocupação dele): "Sim" conta E
  // FECHA a janela — é o toque em "Fechar" que ele já dava depois de
  // imprimir, agora com resposta. "Não" deixa tudo aberto para tentar de
  // novo. Fechar sem responder não conta: na dúvida, o relatório fica sem a
  // etiqueta, não com uma que não existe.
  //
  // A pergunta fica PRESA ao pedido de etiquetas que a gerou: fechou e abriu
  // outro, ela some sozinha — não há estado para esquecer de limpar.
  // (o `useState` desta pergunta mora antes do `return null` lá em cima — hook
  // depois de retorno antecipado quebra o React ao abrir e fechar o modal)
  const perguntaPapel = !!etiquetaState && perguntaPara === etiquetaState;
  const responderPapel = (saiu) => {
    setPerguntaPara(null);
    // ⚠️ "NÃO" SUMIA SEM DIZER NADA (28/09/2026): a janela voltava ao estado
    // de antes e a pessoa ficava sem saber o que fazer. Agora diz o que
    // conferir e oferece o suporte.
    if (!saiu) { setNaoSaiuPara(etiquetaState); return; }
    // Aqui cada cópia é uma etiqueta desenhada por conta própria: com o QR
    // ligado, cada uma leva o SEU código impresso — então são N linhas. Com o
    // QR desligado não há código no papel, e o lote vira uma linha só.
    aoImprimir(itens, config.incluirQR === true);
    const aoTerminar = etiquetaOpcoes?.aoTerminar;
    fecharEtiquetas();
    aoTerminar?.();
  };

  const imprimir = () => {
    if (bloqueioUnidade || faltaQuemImprime) return;
    setCongelado({ pedido: etiquetaState, nome: responsavel });
    window.print();
    // No Chrome do computador `print()` só volta quando a janela fecha, então
    // a pergunta aparece DEPOIS de a pessoa imprimir ou cancelar.
    // Etiqueta de teste não conta, então não há o que perguntar.
    if (!soTeste) setPerguntaPara(etiquetaState);
  };

  // ── Caminho 2: direto na impressora, em TSPL ────────────────
  // ⚠️ Aqui NÃO passa por driver, escala nem paginação — que é de onde vieram
  // todos os problemas de impressão. O que o app manda é o que sai no papel.
  // Só no Chrome do Android/desktop: o Safari não implementa Web Bluetooth.
  const imprimirDireto = async () => {
    if (bloqueioUnidade || faltaQuemImprime) return;
    setCongelado({ pedido: etiquetaState, nome: responsavel });
    avisarBLE(null); setEnviando(true);
    // ⚠️ UM ITEM POR ENVIO, e não o lote inteiro numa tacada. Antes tudo ia
    // numa chamada só: se a impressora desligasse ou saísse de alcance no meio,
    // não havia como saber o que já tinha saído no papel — o registro só
    // acontecia DEPOIS de todo o envio. A pessoa mandava de novo e reimprimia o
    // lote inteiro: rolo gasto e etiqueta duplicada em pote que já tinha uma.
    // Enviando item a item sabemos exatamente onde parou.
    // ⚠️ As CÓPIAS continuam nativas (`PRINT 1,N`) dentro de cada item: mandar
    // N vezes seria N vezes o tráfego, e o `PRINT` não oscila no meio.
    const aEnviar = itens.filter(it => limitarCopias(it.quantidade) > 0);
    const saiu = [];
    // ⚠️ A VEZ DESTE ENVIO (31/12/2026). Cancelar passa a vez: o envio antigo
    // ainda acorda depois (a escrita dele falha ao desconectar) e não pode
    // trocar o "Envio cancelado" por "Perdeu a conexão", nem seguir para o
    // próximo item, nem mexer na tela de um envio novo.
    const vez = ++vezDoEnvio.current;
    const cancelado = () => vezDoEnvio.current !== vez;
    try {
      if (!impressoraConectada()) {
        // ⚠️ NENHUMA ESPERA ANTES DAQUI. O seletor de dispositivos só abre
        // enquanto vale a "ativação transitória" do toque, que dura uns 5
        // segundos. O reconectar silencioso, que antes vinha nesta linha,
        // gastava esse orçamento — e quando estourava, o Chrome recusava o
        // seletor e a tela acusava bloqueio de permissão que não existia.
        // Agora o reconectar acontece ao abrir o modal (ver o efeito lá em
        // cima) e aqui só sobra o que precisa do gesto.
        await escolherImpressora();
      }
      if (!cancelado()) setConectada(true);
      for (const it of aEnviar) {
        if (cancelado()) throw new Error('cancelado');
        const campos = camposDe(it, loteDaCopia(it, 0));
        // ⚠️ OS BITMAPS DESTE ITEM, não os da prévia: cada nome é um desenho
        // diferente, e reaproveitar o do primeiro mandaria o mesmo nome em
        // todas as etiquetas. Vão os dois tamanhos — quem escolhe é a escalada.
        const bloco = [{ campos, copias: limitarCopias(it.quantidade),
                         nomeBitmaps: bitmapsPorItem[itens.indexOf(it)]?.bitmaps, ...opcoesDoQR(itens.indexOf(it)) }];
        // O estabelecimento não vive em `config`, mas o rodapé do papel precisa
        // dele para ficar igual à prévia da tela.
        await enviarTSPL(loteTSPL(bloco, { ...config, estabelecimento }));
        saiu.push(it);
        setProgresso({ feitos: contarEtiquetas(saiu), total: contarEtiquetas(aEnviar) });
      }
      // `false`: o TSPL manda PRINT 1,N — um código para as N cópias.
      aoImprimir(saiu, false);
      setEnviando(false);
      setProgresso(null);
      // ⚠️ SÓ FECHA A PRÓPRIA JANELA (31/12/2026): sem isto, o fim deste envio
      // fechava a etiqueta seguinte, já aberta por cima.
      if (pedidoNaTela.current !== etiquetaState) return;
      const aoTerminar = etiquetaOpcoes?.aoTerminar;
      fecharEtiquetas();
      aoTerminar?.();
    } catch (e) {
      const foiCancelado = cancelado();
      if (!foiCancelado) {
        setEnviando(false);
        setProgresso(null);
        // A conexão pode ter caído no meio; o rótulo do botão tem de refletir.
        setConectada(impressoraConectada());
      }
      // ⚠️ ISTO ERA UM `return` MUDO, e foi o que apareceu no celular de um
      // amigo: tocou em conectar, não achou impressora nenhuma e a tela não
      // disse NADA — parecia que o botão não funcionava.
      // O Web Bluetooth usa o MESMO `NotFoundError` para "fechei o seletor" e
      // para "a lista veio vazia": não dá para separar os dois. Então o texto
      // serve aos dois casos — constata o que houve e diz o que conferir, sem
      // acusar a pessoa de ter cancelado nem gritar erro em vermelho.
      if (e?.name === 'NotFoundError' && !foiCancelado) {
        avisarBLE('Nenhuma impressora foi escolhida. Se a lista apareceu vazia: ligue a impressora, deixe-a por perto e confira se o Bluetooth e a permissão "Dispositivos por perto" estão liberados para o app.', 'atencao');
        return;
      }
      // ⚠️ GRAVA O QUE JÁ SAIU antes de mostrar o erro. É o que permite mandar
      // só o resto em vez do lote inteiro.
      // ⚠️ E ZERA A QUANTIDADE DO QUE SAIU (22/12/2026). O aviso dizia "mande só
      // o resto", mas o botão mandava tudo de novo: etiqueta repetida em pote
      // que já tinha uma, contada duas vezes no relatório. Quem diz qual é o
      // item é o código da 1ª cópia — ele pode ter sido mexido durante o envio.
      let parcial = '';
      if (saiu.length) {
        aoImprimir(saiu, false);
        const jaSairam = new Set(saiu.map(it => loteDaCopia(it, 0)));
        setItens(prev => prev.map(it => (jaSairam.has(loteDaCopia(it, 0)) ? comLotes({ ...it, quantidade: 0 }) : it)));
        const feitas = contarEtiquetas(saiu);
        const faltam = aEnviar.slice(saiu.length).map(it => it.nome);
        if (faltam.length) {
          parcial = ` ${feitas === 1 ? 'Saiu 1' : `Saíram ${feitas}`} de ${contarEtiquetas(aEnviar)} etiquetas.`
            + ` O próximo envio leva só o que falta: ${faltam.slice(0, 5).join(', ')}${faltam.length > 5 ? ` e mais ${faltam.length - 5}` : ''}.`;
        }
      }
      if (!foiCancelado) avisarBLE(erroEmPortugues(e) + parcial);
      else if (parcial) avisarBLE(`Envio cancelado.${parcial}`, 'atencao');
    }
  };

  // ⚠️ SAÍDA DE EMERGÊNCIA. Com `enviando` ligado o botão de imprimir fica
  // desabilitado, e antes não havia como sair: se algo pendurasse, a tela
  // ficava em "Enviando…" até fechar o app. Agora há sempre um caminho de
  // volta — e ele DESCONECTA, porque é o `disconnect()` que aborta uma
  // conexão pendente (não existe cancelamento próprio no Web Bluetooth).
  const cancelarEnvio = () => {
    vezDoEnvio.current += 1;
    desconectar();
    setEnviando(false);
    setProgresso(null);
    setConectada(false);
    avisarBLE('Envio cancelado. Confira se a impressora está ligada e por perto, e mande de novo.', 'atencao');
  };

  return (
    <>
      {/* Modal on-screen (não imprime — print:hidden) */}
      <Dialogo aoFechar={fecharEtiquetas} titulo="Imprimir etiquetas"
        forma="rolo" largura="imprimir" camada={120} respiro="p5" classeCaixa="space-y-3" faixaCompacta>
        <>
          {/* ⚠️ A UNIDADE ANTES DE TUDO, quando a conta tem mais de uma casa:
              o tablet apontado para a unidade errada imprime o CNPJ errado, e
              isso é problema de fiscalização, não de tela. É a última chance
              de conferir antes de o rolo andar. */}
          {soTeste && (
            <Aviso tom="neutro">Etiqueta de teste: não entra no relatório.</Aviso>
          )}
          {variasUnidades && (
            <div className="border-2 border-polo-navy rounded-xl bg-polo-beige px-3 py-2">
              <p className="text-xs font-bold text-polo-navy uppercase tracking-wide">Imprimindo pela unidade</p>
              <p className="text-sm font-bold text-polo-navy">{nomeImpresso || '—'}</p>
              {estabelecimento.cnpj && (
                <p className="text-xs text-gray-700">CNPJ {formatarCNPJ(estabelecimento.cnpj)}</p>
              )}
            </div>
          )}
          {/* equipe vazia: o seletor de sempre */}
          {assinatura.regra === 'manual' && <ResponsavelSelect value={respManual} onChange={setRespManual} />}
          {/* reimpressão: o papel novo sai igual ao que estragou, sem senha */}
          {assinatura.regra === 'original' && (
            <p className="text-xs text-gray-700 bg-polo-beige rounded-lg px-3 py-2">
              Assinatura da etiqueta original: <strong className="text-polo-navy">{responsavel || '—'}</strong>
            </p>
          )}
          {/* ⚠️ SEM NINGUÉM ESCOLHIDO, A JANELA PERGUNTA. Ela também abre por
              Entradas, Produção e "Mais usados" — sem isto, esses caminhos
              seriam o atalho para imprimir sem passar pelos nomes. */}
          {/* ⚠️ "ASSINA FULANO · TROCAR" MORA DEBAIXO DO NOME DO ITEM (26/11/2026,
              como na proposta do redesign): a linha separada tirava ~50 px da
              prévia no celular. Aqui fica só o "Quem vai imprimir?". */}
          {assinatura.regra === 'operador' && faltaQuemImprime && <QuemImprime dentroDaJanela />}
          {bloqueioUnidade && <Aviso tom="atencao">{bloqueioUnidade}</Aviso>}
          <RelogioErrado />
          {faltaResponsavel && !faltaQuemImprime && (
            <Aviso tom="atencao">Escolha quem assina antes de imprimir.</Aviso>
          )}

          {/* ⚠️ NO COMPUTADOR, A PRÉVIA AO LADO DOS CAMPOS (26/11/2026, pedido do
              dono: "a prévia poderia estar um pouco maior"). Com 720 px de
              altura, embaixo dos campos ela encolhia até o mínimo; ao lado, cresce
              até 1,4× o tamanho real. No celular continua embaixo. */}
          <div className="lg:grid lg:grid-cols-2 lg:gap-5 lg:items-start space-y-3 lg:space-y-0">
          <div className="space-y-3">
            {itens.map((item, idx) => {
              const campos = camposDe(item);
              // sal, açúcar, farinha: a data da embalagem se digita na faixa da validade
              const pedeEmbalagem = validadeSai && !reimpressao(item) && valeAEmbalagem(item);
              return (
                <div key={idx} className="border-[3px] border-polo-navy/10 rounded-2xl p-3 space-y-2">
                  {/* ⚠️ O NOME E A QUANTIDADE NA MESMA LINHA (23/11/2026, para a
                      janela caber na tela). O nome QUEBRA em vez de ser cortado
                      com "…" — o corte foi o que fez o jeito do Magurō separar os
                      dois. − e + de 44 px. */}
                  {/* ⚠️ quando a MAIOR PALAVRA não cabe ao lado dos botões, o nome
                      ganha a linha inteira: com a letra do Android aumentada
                      saía uma letra por linha (31/12/2026). É o que faz o nome
                      não levar `min-w-0`. */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-extrabold text-lg alto:text-2xl text-polo-navy leading-tight break-words max-w-full flex-[1_1_5rem]">{item.nome}</p>
                    <div className="flex items-center gap-1.5 flex-shrink-0 ml-auto">
                      <button type="button" aria-label={`Menos etiquetas de ${item.nome}`}
                        onClick={() => mudarQtd(idx, -1)}
                        className="w-11 h-11 alto:w-14 alto:h-14 rounded-xl bg-white border-2 border-polo-navy text-polo-navy flex items-center justify-center active:scale-95 transition-transform">
                        <Icon name="menos" size={22} strokeWidth={2.5} />
                      </button>
                      <input type="number" min="0" max={MAX_COPIAS} inputMode="numeric" value={item.quantidade}
                        onChange={e => setItem(idx, {
                          quantidade: e.target.value === '' ? '' : limitarCopias(e.target.value),
                          _passouDoTeto: parseInt(e.target.value) > MAX_COPIAS,
                        })}
                        aria-label={`Quantidade de etiquetas de ${item.nome}`}
                        className="w-14 h-11 alto:h-14 text-center border-2 border-polo-linha focus:border-polo-navy rounded-xl text-xl font-black text-polo-navy
                                   [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
                      <button type="button" aria-label={`Mais etiquetas de ${item.nome}`}
                        onClick={() => mudarQtd(idx, +1)}
                        className="w-11 h-11 alto:w-14 alto:h-14 rounded-xl bg-polo-navy text-polo-gold flex items-center justify-center active:scale-95 transition-transform">
                        <Icon name="mais" size={22} strokeWidth={2.5} />
                      </button>
                    </div>
                  </div>
                  {item._passouDoTeto && (
                    <p role="status" className="text-sm font-bold text-amber-900">Máximo de {MAX_COPIAS} por vez.</p>
                  )}
                  {/* quem assina (uma vez, debaixo do primeiro item, na largura
                      toda); o "Trocar" tem 44 px de toque sem engordar a linha */}
                  {idx === 0 && assinatura.regra === 'operador' && !faltaQuemImprime && (
                    <div className="flex items-center gap-1 text-sm text-polo-tinta -mt-1">
                      <p className="min-w-0 truncate">Assina <strong className="text-polo-navy">{responsavel}</strong></p>
                      {!congelaAgora && (
                        <button type="button" onClick={trocarOperador}
                          className="-my-2.5 min-h-11 px-2 inline-flex items-center gap-1 font-bold text-polo-navy underline underline-offset-2 flex-shrink-0">
                          <Icon name="equipe" size={16} />Trocar
                        </button>
                      )}
                    </div>
                  )}
                  {/* ⚠️ O ARMAZENAMENTO SAIU DO MEIO DA GRADE E VIROU o campo
                      principal do item, a pedido do dono: ele imprimiu um lote
                      inteiro como RESFRIADO num item que era CONGELADO, por
                      falta de atenção. Era um seletor pequeno, do mesmo
                      tamanho e cor de outros cinco campos — e é o único deles
                      cuja escolha vai IMPRESSA no pote e decide a validade.
                      Agora ocupa a linha inteira, com moldura navy, fundo bege
                      e a palavra em corpo grande: dá para conferir de relance,
                      sem parar para ler.
                      ⚠️ Destaque, NÃO um toque a mais: a confirmação em dois
                      toques foi tentada e o dono pediu para tirar.
                      ⚠️ SÓ O QUE FOI CADASTRADO (03/11/2026), ver
                      opcoesDeConservacao. Uma opção só, ou a reimpressão, vira
                      texto sem lista: não há o que escolher. */}
                  {comArmazenamento && item.armazenamento !== null && (() => {
                    const opcoes = opcoesDeConservacao(item);
                    const atual = valorDe(item.metodoId, item.armazenamento);
                    // ⚠️ rótulo de UMA linha (23/11/2026): "— sai impresso na
                    // etiqueta" quebrava em duas; a prévia logo abaixo mostra isso
                    const rotulo = metodosLigados(item).length ? 'Método de conservação' : 'Armazenamento';
                    const classeRotulo = 'block text-xs font-bold text-polo-navy uppercase tracking-wide mb-0.5';
                    return (
                      <div className="border-[3px] border-polo-navy rounded-2xl bg-polo-beige px-3 py-1.5">
                        {opcoes.length <= 1 || reimpressao(item) ? (<>
                          <p className={classeRotulo}>{rotulo}</p>
                          {/* ⚠️ com a validade da embalagem, o campo logo abaixo já a
                              pede: repetir aqui custava uma 3ª linha, e a janela rolava */}
                          <p className="text-lg leading-tight font-black text-polo-navy">{textoDaOpcao(item, atual).replace(` · ${DA_EMBALAGEM}`, '')}</p>
                        </>) : (<>
                          <label htmlFor={`ep-armaz-${idx}`} className={classeRotulo}>{rotulo}</label>
                          {/* ⚠️ Trocar RESEMEIA o prazo (ver escolherConservacao). */}
                          <select id={`ep-armaz-${idx}`} value={atual}
                            onChange={e => escolherConservacao(idx, item, e.target.value)}
                            className="w-full bg-white border-[3px] border-polo-navy/40 rounded-xl px-3
                                       text-base sm:text-lg font-bold text-polo-navy min-h-12">
                            {opcoes.map(v => <option key={v} value={v}>{textoDaOpcao(item, v)}</option>)}
                          </select>
                        </>)}
                      </div>
                    );
                  })()}
                  {/* ⚠️ SÓ QUANTIDADE, MEDIDA E LOTE SE PREENCHEM AQUI (pedido do
                      dono, 03/11/2026, visto na Suflex): a data é a da impressão
                      e a validade é a do cadastro do item — "tudo isso de
                      validade já vale o que foi cadastrado". Antes dava para
                      mudar a data e os dias na hora de imprimir, e a etiqueta
                      podia sair com um prazo que ninguém cadastrou. Prazo
                      diferente se muda em Meus itens, uma vez, por quem cuida do
                      cadastro. A reimpressão e o que vem de Entradas e Produção
                      trazem as datas deles.
                      ⚠️ items-end: o "!" da dica deixa o rótulo do lote mais
                      alto que o da medida, e os campos ficavam desalinhados. */}
                  <div className="grid grid-cols-2 gap-2 items-end">
                    {/* ⚠️ A MEDIDA PELO TECLADO GRANDE (23/11/2026, jeito do
                        Magurō): número com o dedo e a unidade em botões, sem o
                        teclado pequeno do celular. Grava o mesmo TEXTO de
                        sempre ("1,5 kg") — ver utils/medida.js. */}
                    <div>
                      <p className={`${rotuloCls} mb-1`}>Medida</p>
                      <CampoMedida nome={item.nome} valor={item.medida} unidadeDoItem={item._unidade} compacto
                        aoMudar={(m) => setItem(idx, { medida: m })} />
                    </div>
                    {/* ⚠️ LOTE DO FABRICANTE, e ele mora AQUI e não no cadastro
                        do item: o número muda a cada caixa que chega do
                        fornecedor. Preso no cadastro, seria o lote da compra
                        passada impresso na carne de hoje — pior que não ter.
                        É o que responde "o lote X foi recolhido" depois que a
                        peça já virou dez porções. */}
                    {config.campos.lote !== false && <div>
                      <div className="mb-1">
                        {/* "LOTE DO FABRICANTE" quebrava em duas linhas ao lado do
                            "!": à vista fica "Lote"; o nome inteiro continua no
                            leitor de tela e na dica */}
                        <label htmlFor={`ep-lote-${idx}`} className={rotuloCls}>
                          Lote<span className="sr-only"> do fabricante</span>
                        </label>
                        <Dica texto="O número do lote impresso na caixa ou no rótulo do fornecedor. Só isso liga este pote ao recall do frigorífico depois de porcionar." />
                      </div>
                      <input id={`ep-lote-${idx}`} type="text" maxLength={20}
                        value={item.lote ?? ''} placeholder="opcional"
                        onChange={e => setItem(idx, { lote: e.target.value })} className={inputCls} />
                    </div>}
                    {/* Só quando a casa liga o campo no modelo da etiqueta */}
                    {config.campos.valOriginal !== false && !pedeEmbalagem && <div>
                      <div className="mb-1">
                        <label htmlFor={`ep-valorig-${idx}`} className={rotuloCls}>
                          Val. original
                        </label>
                        <Dica texto="A data impressa na embalagem do fabricante. Se ela vier antes do prazo da casa, a etiqueta sai com a data do fabricante." />
                      </div>
                      <input id={`ep-valorig-${idx}`} type="date" value={item.valOriginal}
                        onChange={e => setItem(idx, { valOriginal: e.target.value })} className={inputCls} />
                    </div>}
                  </div>
                  {/* ⚠️ A SUGESTÃO SE EXPLICA. Sair com 3 dias em silêncio faria a
                      pessoa achar que o prazo veio do cadastro dela. Aqui ela
                      lê de onde veio e onde se cadastra o prazo certo. */}
                  {validadeSai && usandoSugestaoDeAbertura(item, item.diasOverride) && (
                    <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-2">
                      Sem prazo cadastrado: sai com <strong>3 dias</strong>, o usual para produto aberto.
                    </p>
                  )}
                  {/* ⚠️ O alerta que justifica o campo existir: prazo da casa
                      que ultrapassa a validade do fabricante é erro grave e
                      ninguém confere de cabeça. Desde 03/11/2026 a etiqueta já
                      sai com a data do fabricante (montarCamposEtiqueta). */}
                  {validadeSai && campos.passaDoFornecedor && (
                    <Aviso tom="atencao">
                      A validade do fabricante ({campos.valOriginalFmt}) vem antes do prazo da casa: a etiqueta sai
                      com a data do fabricante.
                    </Aviso>
                  )}
                  {/* ⚠️ EMBALAGEM JÁ VENCIDA: a etiqueta sairia com uma data que
                      passou. O ano digitado pela metade ("0002") não conta. */}
                  {item.valOriginal >= '2000-01-01' && item.valOriginal < hoje() && (
                    <Aviso tom="erro">Esta embalagem venceu em {fmtData(item.valOriginal)}. Não use o produto.</Aviso>
                  )}
                  {/* ⚠️ A ETIQUETA E O ESTOQUE COM DATAS DIFERENTES (30/09/2026):
                      a entrada/produção já registrou uma validade, e trocar o
                      armazenamento ou a data aqui muda só o papel. A baixa pela
                      etiqueta abate o lote da validade dela — sem lote igual,
                      cai no que vence primeiro. Então avisa, e oferece voltar. */}
                  {item.origemRegistro && item.validade && campos.validade && campos.validade !== item.validade && (
                    <Aviso tom="atencao">
                      O estoque registrou vencimento em <strong>{fmtData(item.validade)}</strong>; esta etiqueta{' '}
                      {validadeSai ? 'vai sair' : 'fica registrada'} com <strong>{campos.validadeFmt}</strong>. Para guardar parte em outro armazenamento,
                      registre em duas partes.{' '}
                      <button type="button" className="underline font-semibold min-h-11"
                        onClick={() => setItem(idx, {
                          dataFabricacao: item._dataOriginal, armazenamento: item._armazOriginal, metodoId: item._metodoOriginal,
                          diasOverride: item._diasOriginal, horasOverride: item._horasOriginal, minutosOverride: item._minutosOriginal,
                        })}>
                        Voltar à data do estoque
                      </button>
                    </Aviso>
                  )}
                  {/* ⚠️ "Validade:" e não "Vencimento na etiqueta:" (23/11/2026):
                      assim a data cabe numa linha só no celular — a mesma
                      palavra que sai impressa no papel. */}
                  {/* ⚠️ REDESIGN (25/11/2026): a VALIDADE EM DESTAQUE — faixa verde-
                      clara, letra grande. É o que a pessoa confere antes de
                      imprimir. A palavra continua "Validade", a mesma do papel. */}
                  {/* ⚠️ numa linha no celular e no notebook ("VALIDADE 24/12/2026 - 21:03"),
                      empilhada e maior em tela alta — a janela não pode rolar.
                      Com a chave desligada, o aviso ocupa a MESMA altura (28 px,
                      48 em tela alta): duas linhas de 14 px no celular estreito. */}
                  {pedeEmbalagem ? (
                    <div className="rounded-xl alto:rounded-2xl bg-ok-suave text-ok-tinta px-3 py-1 alto:py-2">
                      <div className="flex items-center gap-2">
                        <label htmlFor={`ep-embal-${idx}`} className="flex-1 min-w-0 text-sm font-semibold leading-tight">Validade da embalagem</label>
                        <input id={`ep-embal-${idx}`} type="date" value={item.valOriginal || ''} aria-describedby={`ep-embal-${idx}-d`}
                          onChange={e => setItem(idx, { valOriginal: e.target.value })}
                          className="min-h-11 w-[9.75rem] flex-shrink-0 border-2 border-polo-linha focus:border-polo-navy rounded-xl px-2 text-base font-bold text-polo-navy bg-white" />
                      </div>
                      {/* só para o leitor de tela: a prévia já mostra o que sai */}
                      <p id={`ep-embal-${idx}-d`} className="sr-only">Em branco, a etiqueta sai com “{VER_EMBALAGEM}”.</p>
                    </div>
                  ) : campos.validadeFmt && !validadeSai ? (
                    <div className="flex items-center gap-2.5 rounded-xl alto:rounded-2xl bg-amber-100 text-amber-900 px-3 py-1 alto:py-2">
                      <span className="hidden alto:block"><Icon name="alerta" size={24} /></span>
                      <p className="flex items-center min-w-0 min-h-7 alto:min-h-12 text-xs alto:text-sm font-semibold leading-[14px] alto:leading-tight">
                        A validade não sai no papel: desligada na Administração.
                      </p>
                    </div>
                  ) : campos.validadeFmt ? (
                    <div className="flex items-center gap-2.5 rounded-xl alto:rounded-2xl bg-ok-suave text-ok-tinta px-3 py-1 alto:py-2">
                      <span className="hidden alto:block"><Icon name="relogio" size={24} /></span>
                      <p className="min-w-0 leading-tight">
                        <span className="text-sm font-semibold mr-1.5 alto:mr-0 alto:block alto:text-xs alto:font-bold alto:uppercase alto:tracking-wide">Validade</span>{' '}
                        <strong className="font-black text-lg whitespace-nowrap alto:font-titulo alto:text-2xl alto:block estreito:text-base">{campos.validadeFmt}</strong>
                        {(item.marca || item.sif || item.lote) && (
                          <span className="block text-xs">{[item.marca, item.sif && `SIF ${item.sif}`, item.lote && `lote ${item.lote}`].filter(Boolean).join(' · ')}</span>
                        )}
                      </p>
                    </div>
                  ) : (
                    <p className="text-sm text-polo-tinta">Sem validade: etiqueta só de identificação.</p>
                  )}
                  {elegivelEntrada(item) && (() => {
                    const e = entradaDoItem(item, campos);
                    const marcado = item._darEntrada !== false;
                    return (
                      <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-1.5">
                        <label className="flex items-start gap-2.5 min-h-11 py-1 cursor-pointer">
                          <input type="checkbox" checked={marcado} className="mt-0.5 w-6 h-6 flex-shrink-0 accent-polo-navy"
                            onChange={ev => setItem(idx, { _darEntrada: ev.target.checked })} />
                          <span className="text-sm text-gray-800">
                            Dar entrada no estoque{e.total > 0 && <>: <strong className="text-polo-navy">{fmtNum(e.total)} {e.unidade}</strong></>}
                            {campos.validade && <span className="text-gray-600"> · vence {fmtData(campos.validade)}</span>}
                            <span className="block text-xs text-gray-600">
                              Desmarque se este item já entrou no estoque (lançado em Entradas ou Produção).
                            </span>
                          </span>
                        </label>
                        {marcado && !e.porEmbalagem && (
                          <label className="block pb-1.5">
                            <span className="block text-xs font-semibold text-gray-600 mb-0.5">
                              Quanto entra no estoque{e.unidade ? ` (em ${e.unidade})` : ''}? A medida não diz.
                            </span>
                            <input type="text" inputMode="decimal" value={item._qtdEntrada ?? ''} placeholder="Ex.: 2,5"
                              onChange={ev => setItem(idx, { _qtdEntrada: ev.target.value })}
                              aria-label={`Quanto entra no estoque${e.unidade ? ` em ${e.unidade}` : ''}`}
                              className={inputCls} />
                          </label>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>

          {/* ⚠️ A PRÉVIA FICA DEPOIS DOS CAMPOS, E A JANELA CABE INTEIRA NA
              TELA (23/11/2026, pedido do dono: "tudo aparecer de uma vez, sem
              ter que rolar"). Subir a prévia para o topo foi tentado e
              desfeito — ele não pediu outra ordem, pediu não rolar. Os campos
              ficaram justos e a prévia encolhe o necessário (usePreviaQueCabe). */}
          {/* ⚠️ PREVIEW em tamanho real. A área que de fato imprime é
              visibility:hidden (index.css), então até aqui a pessoa só descobria
              como a etiqueta ficou DEPOIS de gastar rolo — e o layout é
              configurável (9 campos ligáveis + largura/altura), o que torna o
              erro provavel. É a MESMA marcação da impressa, só que visível. */}
          {/* <figure> com legenda: o leitor de tela anuncia "Como vai sair" */}
          {itens[0] && (
            <figure>
              <figcaption className="text-xs font-semibold text-gray-700 mb-0.5">
                Como vai sair — {config.larguraMm}×{config.alturaMm} mm
              </figcaption>
              {/* ⚠️ ANTES DE GASTAR ROLO. O corpo cresce de cima e o rodapé é
                  ancorado embaixo: com val. original, marca, SIF e lote ligados
                  ao mesmo tempo os dois se encontram, e o RESP. imprime EM CIMA
                  do nome da casa — sem erro, sem aviso, direto no papel. A
                  medida vem do mesmo desenho que vai para a impressora
                  (medirEtiqueta), não de uma segunda conta. */}
              {/* ⚠️ COM `estabelecimento`, senão a conta é de outra etiqueta.
                  A impressão real usa `{ ...config, estabelecimento }` (o
                  rodapé precisa dele) e esta medida usava `config` puro: o
                  rodapé medido tinha só o nome da casa, o impresso tem até
                  três linhas a mais. Media 12,9 mm de folga onde o papel
                  tinha 2,4 — cega por mais do que a folga inteira.
                  ⚠️ E mede TODOS os itens, não só o primeiro: quem estoura é
                  sempre o de nome maior, que pode ser o terceiro da lista. */}
              {desenhos.some(d => !d.cabe) && (
                <Aviso tom="erro" className="mb-2">
                  Não cabe no papel: as linhas de baixo vão sair por cima do rodapé.
                  Em Administração → Etiqueta, desligue um campo (marca ou validade original).
                </Aviso>
              )}
              {/* ⚠️ CADA APARELHO VÊ A PRÉVIA DO SEU PRÓPRIO PAPEL, e é isto
                  que acaba com a família de defeitos "na tela aparece, no papel
                  não". A etiqueta era desenhada duas vezes por códigos
                  diferentes — HTML na tela, TSPL na impressora — e nada garantia
                  que concordassem.

                  No celular quem imprime é o TSPL: a prévia agora LÊ esse mesmo
                  texto e o desenha (EtiquetaTSPL). No computador quem imprime é
                  o diálogo do navegador, e o que sai no papel lá é exatamente o
                  HTML abaixo — ali a prévia já era o próprio artefato impresso,
                  e trocá-la por um SVG seria substituir uma prévia fiel por uma
                  aproximação. Nada do que é IMPRESSO mudou nos dois casos. */}
              <div ref={previaRef} className="bg-gray-100 rounded-xl p-1.5 flex justify-center overflow-x-auto">
                <div className="shadow-md flex-shrink-0" style={zoomPrevia !== 1 ? { zoom: zoomPrevia } : undefined}>
                  {mostrarDireto ? (
                    <EtiquetaTSPL tspl={tsplDaPrevia} nomeImagem={nomeImagem} />
                  ) : (
                    <EtiquetaLabel
                      campos={camposDe(itens[0], loteDaCopia(itens[0], 0))}
                      config={config}
                      qr={qrs[payloadDe(itens[0], loteDaCopia(itens[0], 0))]}
                      estabelecimento={estabelecimento}
                      nivel={nivelDoItem(0)} />
                  )}
                </div>
              </div>
              {itens.length > 1 && (
                <p className="text-xs text-gray-600 mt-1">Mostrando a primeira de {totalEtiquetas}.</p>
              )}
            </figure>
          )}
          </div>

          {/* ⚠️ CADA APARELHO VÊ SÓ O QUE SERVE PARA ELE.
              No celular não existe janela de impressão que valha: o Android
              precisaria de um app de terceiro no meio, e o resultado é pior que
              o Bluetooth direto. Então lá o único botão é o direto.
              No computador é o contrário — a fila com a impressora já funciona
              e é o caminho que a pessoa conhece, então os dois aparecem.
              Sobra um caso: celular SEM Bluetooth no navegador (iPhone, ou o
              app aberto dentro do WhatsApp). Aí o diálogo volta, porque é a
              única saída que resta — mas com uma linha dizendo por quê. */}
          {/* ⚠️ NO IPHONE O CONSELHO É OUTRO, e o texto único que havia aqui
              era falso lá: dizia para abrir no Chrome, mas no iOS todo
              navegador é WebKit por imposição da Apple — o Chrome do iPhone
              não fala Bluetooth também. A pessoa baixava o Chrome, dava no
              mesmo, e ia procurar defeito no aparelho. */}
          {semBluetooth && (
            <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-2">
              {ehIOS()
                ? <>No iPhone e no iPad a impressora não conecta (limite da Apple). Use esta
                    janela, ou um <strong>Android</strong> para sair direto.</>
                : <>Este navegador não conecta na impressora. No <strong>Chrome</strong> a
                    etiqueta sai direto, sem esta janela.</>}
            </p>
          )}

          {/* ⚠️ RODAPÉ FIXO (23/09/2026): os botões ficam sempre à vista no fim
              da tela. `sticky` dentro do fundo que rola — os outros modais não
              mudam. ⚠️ DESDE 23/11/2026 é UMA LINHA nos dois caminhos —
              [Fechar] [Imprimir] —, e o resumo só aparece com mais de um item:
              com um, o método, a validade e a quantidade já estão logo acima,
              e a janela inteira cabe na tela sem rolar (pedido do dono). */}
          <div className="sticky bottom-0 sm:-bottom-4 -mx-5 -mb-5 px-5 pb-3 sm:pb-5 pt-3 bg-white border-t border-gray-200 rounded-b-2xl space-y-2 z-10">
          {resumoDoRodape && itens.length > 1 && (
            <p className={`text-xs font-bold text-center ${resumoDoRodape.semVencimento ? 'text-amber-800' : 'text-polo-navy'}`}>
              {resumoDoRodape.partes.join(' · ')}
              {resumoDoRodape.semVencimento && <span className="block font-semibold">Sai sem vencimento — só identificação.</span>}
            </p>
          )}
          {/* ⚠️ ASSERTIVO, e é o único do arquivo que precisa ser. A pessoa
              acabou de tocar em imprimir; se a impressora recusou, ela tem
              de saber AGORA, não quando o leitor terminar a frase. Era o
              aviso mais silencioso do app: aparecia sem som nenhum e ela
              ficava tocando de novo. */}
          {mostrarDireto && erroBLE && <Aviso tom={erroBLE.tom}>{erroBLE.texto}</Aviso>}

          {naoSaiuPara === etiquetaState && !perguntaPapel && (
            <Aviso tom="atencao">
              Confira se a impressora do Windows está com o papel em 60 × 50 mm e tente de novo.{' '}
              <a href={linkSuporte('Olá! A etiqueta não sai pela impressora do computador.')} target="_blank" rel="noopener noreferrer"
                className="font-bold underline underline-offset-2">Falar com o suporte</a>
            </Aviso>
          )}
          {perguntaPapel ? (
            <div className="border-[3px] border-polo-navy rounded-2xl bg-polo-beige p-3 space-y-3" aria-live="polite">
              {/* Texto do dono (10/09): curto e direto, sem explicação embaixo. */}
              <p className="font-titulo font-extrabold text-lg uppercase tracking-wide text-polo-navy">Etiqueta foi impressa?</p>
              <div className="flex gap-3">
                <button onClick={() => responderPapel(false)}
                  className="flex-1 min-h-14 border-2 border-polo-navy/20 bg-white text-polo-navy font-bold text-lg rounded-2xl">
                  Não
                </button>
                <button onClick={() => responderPapel(true)}
                  className="flex-1 min-h-14 bg-polo-navy text-polo-gold font-black text-lg rounded-2xl">
                  Sim
                </button>
              </div>
            </div>
          ) : (
          <div className="flex gap-3">
            {/* enviando pelo Bluetooth, o da esquerda é a saída de emergência
                (cancelarEnvio desconecta — é o que aborta o envio pendurado) */}
            {enviando ? (
              <button type="button" onClick={cancelarEnvio}
                className="flex-1 min-h-14 alto:min-h-[4.5rem] border-2 border-polo-navy bg-white text-polo-navy font-bold text-base sm:text-lg rounded-2xl leading-tight">
                Cancelar
              </button>
            ) : (
              // redesign (25/11/2026): "Agora não" virou "Cancelar", em contorno
              <button onClick={fecharEtiquetas}
                className="flex-1 min-h-14 alto:min-h-[4.5rem] border-2 border-polo-navy bg-white text-polo-navy font-bold text-base sm:text-lg rounded-2xl leading-tight">
                {mostrarDialogo ? 'Cancelar' : 'Fechar'}
              </button>
            )}
            {mostrarDireto && (
              <button type="button" onClick={imprimirDireto}
                disabled={totalEtiquetas === 0 || enviando || faltaResponsavel || !!bloqueioUnidade}
                className="flex-[1.4] min-h-14 alto:min-h-[4.5rem] px-2 bg-polo-navy text-polo-gold font-black text-base sm:text-lg rounded-2xl leading-tight inline-flex items-center justify-center gap-2
                           disabled:bg-polo-desligado disabled:text-polo-desligado-tinta">
                <Icon name="impressora" size={20} />
                {enviando
                  ? (progresso ? `Enviando… ${progresso.feitos} de ${progresso.total}` : 'Enviando…')
                  : conectada ? 'Imprimir na impressora'
                  : 'Conectar e imprimir'}
              </button>
            )}
            {mostrarDialogo && (
              <button onClick={imprimir} disabled={totalEtiquetas === 0 || qrPendente || faltaResponsavel || !!bloqueioUnidade}
                className="flex-[1.4] min-h-14 alto:min-h-[4.5rem] px-2 bg-polo-navy text-polo-gold font-black text-base sm:text-lg rounded-2xl leading-tight inline-flex items-center justify-center gap-2
                           disabled:bg-polo-desligado disabled:text-polo-desligado-tinta">
                <Icon name="impressora" size={20} />
                {qrPendente
                  ? 'Gerando QR…'
                  : mostrarDireto
                    ? 'Imprimir pelo computador'
                    : `Imprimir ${totalEtiquetas > 0 ? (totalEtiquetas === 1 ? '1 etiqueta' : `${totalEtiquetas} etiquetas`) : ''}`}
              </button>
            )}
          </div>
          )}
          </div>
        </>
      </Dialogo>

      {/* Tamanho físico da página de impressão (vem das prefs — Tailwind não expressa @page).
          ⚠️ Girar via CSS (24/08) foi testado e revertido — o rolo físico
          não respondeu à troca de largura/altura, sinal de que a orientação
          é controlada pela driver da impressora, não pelo Chrome. Ver
          index.css. */}
      <style>{`@media print { @page { size: ${config.larguraMm}mm ${config.alturaMm}mm; margin: 0; } }`}</style>

      {/* ⚠️ PORTAL para o <body>, e isto NÃO é preferência de estilo.
          A área de impressão vivia dentro do #root, e o CSS escondia o resto do
          app com `visibility: hidden`. Só que `visibility` esconde SEM TIRAR DO
          LAYOUT: o app inteiro continuava ocupando a altura dele, e o navegador
          paginava essa altura em folhas do tamanho da etiqueta. Medido no
          navegador: documento de 933 px ÷ etiqueta de 151 px = 7 folhas, uma com
          a etiqueta e SEIS EM BRANCO — e numa tela com lista longa, muito mais.
          Foi exatamente o que saiu na primeira impressão real.

          Com o portal, a etiqueta é filha direta do <body> e o #root pode ser
          `display: none` no print — aí ele sai do layout de verdade e sobra
          só a etiqueta. */}
      {createPortal(
        <div className="etiqueta-print-area" aria-hidden="true">
          {itens.flatMap((item, idx) =>
            Array.from({ length: limitarCopias(item.quantidade) }, (_, c) => {
              const lote = loteDaCopia(item, c);
              return (
                <div key={`${idx}_${c}`} className="etiqueta-pagina"
                  style={{ width: `${config.larguraMm}mm`, height: `${config.alturaMm}mm` }}>
                  <EtiquetaLabel campos={camposDe(item, lote)} config={config}
                    qr={qrs[payloadDe(item, lote)]} estabelecimento={estabelecimento}
                    nivel={nivelDoItem(idx)} />
                </div>
              );
            })
          )}
        </div>,
        document.body
      )}
    </>
  );
}
