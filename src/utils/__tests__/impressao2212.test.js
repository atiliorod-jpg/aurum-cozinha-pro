// =====================================================================
//  A ETIQUETA IMPRESSA — auditoria de 22/12/2026: as contas.
//
//  O prazo com que a etiqueta sai, a hora em que ela vence e o que cabe no
//  papel. As telas que usam estas contas estão nos arquivos de mesmo nome em
//  components/ (janela de imprimir, folha de baixa) e pages/ (Validades,
//  leitura do QR, Histórico).
// =====================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
// o módulo inteiro, e não nome por nome: assim cada teste reprova sozinho no
// código antigo, em vez de o arquivo todo cair por um nome que não existia
import * as E from '../etiquetas';
import * as B from '../baixaEtiqueta';
import { ARMAZENAMENTOS_PADRAO, prazosDoProduto, comEspelhoDePrazos } from '../armazenamento';
import { metodosDoProduto, metodoInicial } from '../metodos';
import { produtoParaEtiqueta } from '../modulos';
import { etiquetaTSPL, medidasDoNome, medirEtiqueta, cortarParaLargura, LARGURA_FONTE } from '../tspl';
import { SECO_BASE } from '../../data/seco';
import { BIBLIOTECA_ETIQUETAS } from '../../data/bibliotecaEtiquetas';

const HOJE = '2026-12-22';

/** O item que a tela Imprimir manda para a janela (Etiquetas.jsx, imprimirProduto). */
const itemDaTela = (modulo, original, memoria = {}) => {
  const p = produtoParaEtiqueta(modulo, original);
  const metodos = metodosDoProduto(p);
  const m = metodoInicial(p, memoria, ARMAZENAMENTOS_PADRAO, metodos);
  return {
    produtoId: p.id, nome: p.nome, tipoData: p.tipoData || 'fabricacao', dataFabricacao: HOJE,
    armazenamento: m ? m.armazenamento : E.armazenamentoInicial(p, memoria, ARMAZENAMENTOS_PADRAO, prazosDoProduto(p)),
    metodoId: m ? m.id : null, metodos,
    prazos: prazosDoProduto(p),
  };
};

/** O papel que sai desse item, com o prazo com que a janela abre. */
const papel = (item) => {
  const ini = E.prazoInicialDaEtiqueta(item);
  const a = ARMAZENAMENTOS_PADRAO.find(x => x.id === item.armazenamento);
  return E.montarCamposEtiqueta({
    nome: item.nome, tipoData: item.tipoData, dataFabricacao: item.dataFabricacao, hora: '10:00',
    armazenamento: item.armazenamento, armazenamentoNome: a?.nome, armazenamentoFaixa: a?.faixa,
    diasValidade: ini.dias, horasValidade: ini.horas, minutosValidade: ini.minutos,
  });
};

describe('o prazo com que a etiqueta sai é o do armazenamento dela', () => {
  // ⚠️ No Estoque Seco, `valCongelado` é a validade da embalagem FECHADA. A
  // lata de milho aberta saía "TEMPERATURA AMBIENTE" valendo 730 dias.
  it('Estoque Seco: TODO item de exemplo, aberto hoje, vence em 3 dias', () => {
    expect(SECO_BASE.length).toBeGreaterThan(5);
    const saiu = SECO_BASE.map(p => {
      const item = itemDaTela('seco', p);
      const c = papel(item);
      return [p.nome, c.rotuloData, c.armazenamentoLabel, c.validadeFmt, E.usandoSugestaoDeAbertura(item, 3)];
    });
    expect(saiu).toEqual(SECO_BASE.map(p =>
      [p.nome, 'ABERTURA', 'TEMPERATURA AMBIENTE', '25/12/2026 - 10:00', true]));
  });

  it('Estoque Seco: o prazo que a casa deu ao aberto, no lugar dele, é o que vale', () => {
    const sal = { id: 's', nome: 'Sal', valCongelado: 730, valResfriado: 0, prazos: { congelado: 730, ambiente: 60 } };
    const item = itemDaTela('seco', sal);
    expect(item.armazenamento).toBe('ambiente');
    expect(papel(item).validadeFmt).toBe('20/02/2027 - 10:00');
    expect(E.usandoSugestaoDeAbertura(item, 60)).toBe(false);
  });

  it('sem prazo NESTE armazenamento: 3 dias para o aberto, nenhum para o manipulado', () => {
    const so = { prazos: { congelado: 90, resfriado: 0 } };
    for (const armazenamento of ['refrigerado', 'resfriado', 'ambiente']) {
      expect(E.diasIniciaisDaEtiqueta({ ...so, armazenamento, tipoData: 'abertura' })).toBe(3);
      expect(E.diasIniciaisDaEtiqueta({ ...so, armazenamento, tipoData: 'fabricacao' })).toBe(0);
    }
    expect(E.diasIniciaisDaEtiqueta({ ...so, armazenamento: 'congelado', tipoData: 'abertura' })).toBe(90);
  });

  it('os dois campos antigos valem cada um para o seu armazenamento', () => {
    const antigo = { diasCongelado: 90, diasResfriado: 5, tipoData: 'fabricacao' };
    expect(E.diasIniciaisDaEtiqueta({ ...antigo, armazenamento: 'congelado' })).toBe(90);
    expect(E.diasIniciaisDaEtiqueta({ ...antigo, armazenamento: 'resfriado' })).toBe(5);
    expect(E.diasIniciaisDaEtiqueta({ ...antigo, armazenamento: 'ambiente' })).toBe(0);
  });

  it('etiqueta SEM armazenamento continua no prazo único do item', () => {
    expect(E.diasIniciaisDaEtiqueta({ armazenamento: null, prazos: { congelado: 30 } })).toBe(30);
    expect(E.diasIniciaisDaEtiqueta({ armazenamento: null, diasCongelado: 45 })).toBe(45);
    expect(E.diasIniciaisDaEtiqueta({ armazenamento: null, prazos: {}, tipoData: 'abertura' })).toBe(3);
    expect(E.diasIniciaisDaEtiqueta({ armazenamento: null, prazos: {} })).toBe(0);
  });
});

// ⚠️ ESTES PASSAM TAMBÉM NO CÓDIGO ANTIGO, de propósito: são a garantia de que
// a correção de cima não mexeu em quem já estava certo.
describe('os itens do Aurum Etiquetas continuam com o prazo que tinham', () => {
  // a conta de antes de 22/12/2026, como ela era
  const contaAntiga = (item) => {
    const doCadastro = item.diasValidade != null ? item.diasValidade
      : (item.prazos?.[item.armazenamento] ?? item.prazos?.congelado ?? item.diasCongelado ?? 0);
    if (Number(doCadastro) > 0) return Number(doCadastro);
    return item.tipoData === 'abertura' ? 3 : 0;
  };
  // como a ficha grava um item da biblioteca (Itens.jsx, salvar)
  const daFicha = (b) => {
    const comPrazo = Object.keys(b.prazos).filter(k => Number(b.prazos[k]) > 0);
    return comEspelhoDePrazos({
      id: b.id, nome: b.nome, tipoData: b.tipoData,
      armazenamentoPadrao: comPrazo.length === 1 ? comPrazo[0] : b.armazenamentoSugerido,
    }, b.prazos);
  };

  it('os itens prontos da biblioteca, na abertura e em cada armazenamento com prazo', () => {
    expect(BIBLIOTECA_ETIQUETAS.length).toBeGreaterThan(200);
    const mudou = [];
    for (const b of BIBLIOTECA_ETIQUETAS) {
      const p = daFicha(b);
      const abre = itemDaTela('producao', p);
      const casos = [abre, ...Object.keys(b.prazos).filter(k => b.prazos[k] > 0)
        .map(armazenamento => ({ ...abre, metodoId: null, armazenamento }))];
      for (const item of casos) {
        const { dias, horas, minutos } = E.prazoInicialDaEtiqueta(item);
        if (dias !== contaAntiga(item) || horas || minutos) mudou.push(`${b.nome} em ${item.armazenamento}: ${dias}`);
      }
    }
    expect(mudou).toEqual([]);
  });

  it('item por item: prazos por armazenamento, só os campos antigos, e métodos', () => {
    const abre = (p, memoria) => {
      const item = itemDaTela('producao', { id: 'x', nome: 'X', ...p }, memoria);
      const c = papel(item);
      return [item.armazenamento, E.prazoInicialDaEtiqueta(item).dias, c.validadeFmt];
    };
    // o formato de hoje
    const picanha = { prazos: { congelado: 180, refrigerado: 3 }, armazenamentoPadrao: 'congelado' };
    expect(abre(picanha)).toEqual(['congelado', 180, '20/06/2027 - 10:00']);
    expect(abre(picanha, { x: 'refrigerado' })).toEqual(['refrigerado', 3, '25/12/2026 - 10:00']);
    // item ANTIGO, que nunca passou pela ficha nova: só valCongelado/valResfriado
    expect(abre({ valCongelado: 90, valResfriado: 0 })).toEqual(['congelado', 90, '22/03/2027 - 10:00']);
    expect(abre({ valCongelado: 0, valResfriado: 5 })).toEqual(['resfriado', 5, '27/12/2026 - 10:00']);
    expect(abre({ valCongelado: 90, valResfriado: 5 }, { x: 'resfriado' })).toEqual(['resfriado', 5, '27/12/2026 - 10:00']);
    // sem prazo nenhum: o aberto sugere 3, o manipulado sai sem validade
    expect(abre({ tipoData: 'abertura', armazenamentoPadrao: 'refrigerado' })).toEqual(['refrigerado', 3, '25/12/2026 - 10:00']);
    expect(abre({ armazenamentoPadrao: 'refrigerado' })).toEqual(['refrigerado', 0, '']);
    // métodos (Lote 11): o prazo é o do método, com horas e tudo
    const comMetodos = {
      armazenamentoPadrao: 'resfriado', prazos: { resfriado: 3, ambiente: 0 },
      metodos: [
        { id: 'a', armazenamento: 'resfriado', dias: 3 },
        { id: 'b', armazenamento: 'resfriado', estado: 'pista_fria', dias: 7 },
        { id: 'c', armazenamento: 'ambiente', estado: 'pista_quente', horas: 2 },
      ],
    };
    expect(abre(comMetodos)).toEqual(['resfriado', 3, '25/12/2026 - 10:00']);
    expect(abre(comMetodos, { x: 'b' })).toEqual(['resfriado', 7, '29/12/2026 - 10:00']);
    expect(abre(comMetodos, { x: 'c' })).toEqual(['ambiente', 0, '22/12/2026 - 12:00']);
  });
});

describe('venceu AGORA: a data e a hora, a mesma resposta em todo lugar', () => {
  afterEach(() => vi.useRealTimers());

  // o pote da pista quente, das 10:00, com 2 h: vence às 12:00
  const pote = { id: 'pote-12h', nome: 'Purê', validade: HOJE, validadeHora: '12:00', copias: 1, produtoId: 'p', medida: '1 kg' };

  it('o prazo em horas vence na hora dele, e o texto diz qual', () => {
    expect(B.validadeDaEmbalagem(pote, HOJE, '11:59')).toEqual({ vencida: false, dias: 0, texto: 'vence hoje às 12:00' });
    expect(B.validadeDaEmbalagem(pote, HOJE, '12:00')).toEqual({ vencida: true, dias: 0, texto: 'venceu às 12:00' });
    expect(E.statusEtiqueta(pote, HOJE, '11:59')).toBe('valida');
    expect(E.statusEtiqueta(pote, HOJE, '12:00')).toBe('vencida');
  });

  // ⚠️ `agora` era opcional e nenhuma tela passava: sem ele, o pote das 12:00
  // ficava válido até a meia-noite.
  it('quem não diz a hora pergunta ao relógio', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 13, 0) });
    expect(E.statusEtiqueta(pote, HOJE)).toBe('vencida');
    vi.setSystemTime(new Date(2026, 11, 22, 11, 0));
    expect(E.statusEtiqueta(pote, HOJE)).toBe('valida');
  });

  it('o prazo que passa da meia-noite: das 22:00, com 4 h, vence às 02:00 do outro dia', () => {
    const c = E.montarCamposEtiqueta({ nome: 'Caldo', dataFabricacao: HOJE, hora: '22:00', horasValidade: 4 });
    const virada = { id: 'v', nome: 'Caldo', validade: c.validade, validadeHora: c.validadeHora, copias: 1, produtoId: 'p', medida: '1 L' };
    expect(virada).toMatchObject({ validade: '2026-12-23', validadeHora: '02:00' });
    const passa = [[HOJE, '22:01'], [HOJE, '23:59'], ['2026-12-23', '00:00'], ['2026-12-23', '01:59'], ['2026-12-23', '02:00'], ['2026-12-24', '01:00']];
    expect(passa.map(([dia, hora]) => B.validadeDaEmbalagem(virada, dia, hora).texto)).toEqual([
      'vence amanhã às 02:00', 'vence amanhã às 02:00', 'vence hoje às 02:00', 'vence hoje às 02:00', 'venceu às 02:00', 'venceu há 1 dia',
    ]);
    expect(passa.map(([dia, hora]) => E.statusEtiqueta(virada, dia, hora)))
      .toEqual(['valida', 'valida', 'valida', 'valida', 'vencida', 'vencida']);
    expect(passa.map(([dia, hora]) => B.motivoParaPerguntar(virada, 'saida', { modulo: 'producao', produto: { unidade: 'L' }, hojeISO: dia, agora: hora })))
      .toEqual([null, null, null, null, 'vencida', 'vencida']);
  });

  it('o prazo em DIAS continua valendo até o fim do dia dele', () => {
    const emDias = { validade: HOJE, copias: 1 };
    expect(B.validadeDaEmbalagem(emDias, HOJE, '23:59')).toEqual({ vencida: false, dias: 0, texto: 'vence hoje' });
    expect(B.validadeDaEmbalagem(emDias, '2026-12-23', '00:00')).toEqual({ vencida: true, dias: -1, texto: 'venceu há 1 dia' });
    expect(B.validadeDaEmbalagem({ ...emDias, validade: '2026-12-23' }, HOJE, '10:00').texto).toBe('vence em 1 dia');
    expect(B.validadeDaEmbalagem({ validade: null }, HOJE, '10:00')).toEqual({ vencida: false, dias: null, texto: 'sem validade' });
    expect(E.statusEtiqueta({ validade: null, validadeHora: '08:00' }, HOJE, '10:00')).toBe('valida');
    // a encerrada não volta a ser "vencida"
    expect(E.statusEtiqueta({ ...pote, status: 'consumida' }, HOJE, '15:00')).toBe('consumida');
  });

  it('modo rápido do QR: a saída do pote vencido pergunta, a perda e o "usada" não', () => {
    const olha = (acao, agora) => B.motivoParaPerguntar(pote, acao, { modulo: 'producao', produto: { unidade: 'kg' }, hojeISO: HOJE, agora });
    expect(olha('saida', '11:59')).toBeNull();
    expect(olha('saida', '12:30')).toBe('vencida');
    expect(olha('perda', '12:30')).toBeNull();
  });

  it('o motivo gravado na perda é o da hora da baixa, a não ser que a pessoa escolha', () => {
    const motivo = (hora, escolhido) => {
      const r = B.registroDaBaixa({ acao: 'perda', etq: pote, produto: { unidade: 'kg' }, quantidade: 1, dia: HOJE, hora, motivo: escolhido });
      return [r.motivo, r.motivoOutro];
    };
    expect(motivo('11:59')).toEqual(['O', 'Baixa pela etiqueta']);
    expect(motivo('12:00')).toEqual(['V', '']);
    expect(motivo('15:00', 'A')).toEqual(['A', '']);
    expect(motivo('15:00', 'O')).toEqual(['O', 'Baixa pela etiqueta']);
  });
});

describe('TSPL: a medida e a faixa de temperatura saem inteiras', () => {
  const CFG = { ...E.configEtiqueta({}), estabelecimento: {} };
  const etiqueta = (campos) => ({ ...E.montarCamposEtiqueta({ nome: 'Filé porcionado', dataFabricacao: HOJE, hora: '10:00', diasValidade: 3 }), ...campos });
  // cada texto sai duas vezes, um ponto ao lado (o negrito da térmica)
  const textos = (tspl) => tspl.split('\r\n')
    .map(l => /^TEXT (\d+),(\d+),"(\d)",0,1,1,"(.*)"$/.exec(l)).filter(Boolean).filter((_, i) => i % 2 === 0)
    .map(([, x, y, fonte, txt]) => ({ x: Number(x), y: Number(y), fonte: Number(fonte), txt }));
  const fim = (t) => t.x + t.txt.length * LARGURA_FONTE[t.fonte];
  const DIREITA = 460; // margem 20 + área útil 440

  it.each([
    // [digitada, no papel, fonte] — "0,350 kg" saía "0,350 .", "porção 200g" saía "porcao."
    ['1,5 kg', '1,5 kg', 3],
    ['500 g', '500 g', 3],
    ['0,350 kg', '0,350 kg', 3],
    ['12,25 kg', '12,25 kg', 3],
    ['1.250 kg', '1.250 kg', 3],
    ['2 litros', '2 litros', 3],
    ['porção 200g', 'porcao 200g', 3],
    ['porção da casa', 'porcao da casa', 2],
    ['1 pote de 2 litros', '1 pote de 2 litros', 2],
    ['bandeja com 12 unids', 'bandeja com 12 unids', 2],
    // não cabe nem na letra menor: perde o meio, e a quantidade fica
    ['porção individual congelada 200 g', 'porcao individu. 200 g', 2],
    ['balde grande de sobremesa 12,500 kg', 'balde grand. 12,500 kg', 2],
  ])('medida %s', (medida, noPapel, fonte) => {
    const c = etiqueta({ medida });
    const linha1 = textos(etiquetaTSPL(c, CFG)).filter(t => t.y === 16);
    const m = linha1.at(-1);
    expect(m).toMatchObject({ txt: noPapel, fonte });
    expect(fim(m)).toBe(DIREITA);
    // o nome não passa por cima dela, nem na letra da impressora nem em pixel
    expect(fim(linha1[0])).toBeLessThanOrEqual(m.x);
    for (const linhas of [1, 2]) {
      const caixa = medidasDoNome(c, CFG, linhas, true);
      expect(caixa.x + caixa.largura).toBeLessThanOrEqual(m.x);
    }
  });

  it('a caixa do nome em pixel é a que o papel usa, seja qual for a medida', () => {
    for (const medida of ['', '1,5 kg', '0,350 kg', 'porção 200g', 'bandeja com 12 unids']) {
      for (const nome of ['Sal', 'Coração à moda', 'Filé porcionado', 'Bacalhau dessalgado desfiado para bolinho']) {
        const c = etiqueta({ nome, medida });
        const noPapel = textos(etiquetaTSPL(c, CFG)).filter(t => t.x === 20 && t.y < 60 && t.y >= 16)
          .filter(t => !t.txt.includes(':'));
        const caixa = medidasDoNome(c, CFG, noPapel.length);
        expect({ medida, fonte: caixa.fonte, linhas: caixa.linhas })
          .toEqual({ medida, fonte: noPapel[0].fonte, linhas: noPapel.map(t => t.txt) });
      }
    }
    // letra que a impressora não tem sai só em pixel: a caixa dela não pode sumir
    expect(medidasDoNome({ nome: '寿司' }, CFG, 2, true)).toMatchObject({ largura: 440, altura: 39 });
  });

  // ⚠️ O "°" não vai para o papel, mas contava como letra.
  it('o que não é impresso não ocupa lugar: faixa, endereço e alinhamento', () => {
    const t = textos(etiquetaTSPL(
      etiqueta({ armazenamentoLabel: 'REFRIGERADO · DESCONGELANDO', armazenamentoFaixa: '0°C a 6°C', responsavel: 'Turno nº 2' }),
      { ...CFG, estabelecimento: { endereco: 'Avenida Conselheiro Aguiar nº 1234 AB' } },
    ));
    const linhas = t.map(x => x.txt);
    expect(linhas).toContain('REFRIGERADO - DESCONGELANDO 0C a 6C');
    expect(linhas).toContain('Avenida Conselheiro Aguiar n 1234 AB');
    expect(fim(t.find(x => x.txt === 'Turno n 2'))).toBe(DIREITA);
    expect(cortarParaLargura('0°C a 6°C', 2, 1, 7 * 12)).toBe('0C a 6C');
  });

  it('a medida comprida não tira nada do papel: a etiqueta cheia ainda cabe', () => {
    const cheia = etiqueta({
      marca: 'Marca do Mar', sif: 'SIF 1234', lote: 'L-2026-0912', sifLoteRotulo: 'SIF / LOTE:', sifLoteValor: 'SIF 1234 · L-2026-0912',
      armazenamentoLabel: 'RESFRIADO', armazenamentoFaixa: '6°C a 10°C', responsavel: 'Maria', restauranteNome: 'Cozinha Exemplo',
    });
    const cfg = { ...CFG, estabelecimento: { cnpj: '12345678000190', endereco: 'Rua das Laranjeiras, 45', cidade: 'Gravata/PE', cep: '55640-000' } };
    const curta = medirEtiqueta({ ...cheia, medida: '1,5 kg' }, cfg);
    for (const medida of ['0,350 kg', 'porção 200g', 'bandeja com 12 unids', 'porção individual congelada 200 g']) {
      expect({ medida, cabe: medirEtiqueta({ ...cheia, medida }, cfg).cabe }).toEqual({ medida, cabe: curta.cabe });
    }
  });
});

// ⚠️ PASSA TAMBÉM NO CÓDIGO ANTIGO, de propósito: os textos abaixo saíram dele.
// O dono aprovou esta etiqueta no papel; a correção da medida comprida e da
// faixa não pode mexer na comum nem um ponto.
describe('a etiqueta comum sai IGUAL à de antes, comando por comando', () => {
  const cfg = { ...E.configEtiqueta({}), estabelecimento: { cnpj: '12345678000190', endereco: 'Rua das Laranjeiras, 45', cidade: 'Gravata/PE', cep: '55640-000' } };
  const comandos = (txt) => `${txt.trim().split('\n').map(l => l.trim()).join('\r\n')}\r\n`;
  // cada TEXT sai duas vezes, um ponto ao lado; aqui vai uma
  const dobrar = (txt) => txt.trim().split('\n').map(l => l.trim())
    .flatMap(l => (l.startsWith('TEXT') ? [l, l.replace(/^TEXT (\d+)/, (_, x) => `TEXT ${Number(x) + 1}`)] : [l])).join('\n');

  it('nome curto, medida curta', () => {
    const c = E.montarCamposEtiqueta({
      nome: 'Picanha', medida: '1,5 kg', dataFabricacao: HOJE, hora: '10:00', diasValidade: 90,
      armazenamento: 'congelado', armazenamentoNome: 'Congelado', armazenamentoFaixa: '-18°C',
      restauranteNome: 'Cozinha Exemplo', responsavel: 'Maria',
    });
    expect(etiquetaTSPL(c, cfg)).toBe(comandos(dobrar(`
      SIZE 60 mm,50 mm
      GAP 2 mm,0 mm
      DIRECTION 1
      CLS
      CODEPAGE 1252
      TEXT 20,16,"4",0,1,1,"PICANHA"
      TEXT 364,16,"3",0,1,1,"1,5 kg"
      BAR 20,56,440,2
      TEXT 20,68,"2",0,1,1,"CONGELADO -18C"
      TEXT 20,93,"2",0,1,1,"MANIPULACAO:"
      TEXT 244,93,"2",0,1,1,"22/12/2026 - 10:00"
      TEXT 20,117,"2",0,1,1,"VALIDADE:"
      TEXT 244,117,"2",0,1,1,"22/03/2027 - 10:00"
      BAR 244,139,216,2
      TEXT 20,147,"2",0,1,1,"RESP.:"
      TEXT 400,147,"2",0,1,1,"Maria"
      BAR 20,262,440,2
      TEXT 20,272,"2",0,1,1,"COZINHA EXEMPLO"
      TEXT 20,300,"2",0,1,1,"CNPJ: 12.345.678/0001-90"
      TEXT 20,328,"2",0,1,1,"Rua das Laranjeiras, 45"
      TEXT 20,356,"2",0,1,1,"Gravata/PE  55640-000"
      PRINT 1,1
    `)));
    expect(medidasDoNome(c, cfg, 2, true)).toEqual({ x: 20, y: 16, largura: 316, altura: 39, fonte: 4, linhas: ['PICANHA'] });
  });

  it('nome em duas linhas, com marca, SIF e lote', () => {
    const c = E.montarCamposEtiqueta({
      nome: 'Bacalhau dessalgado desfiado para bolinho', medida: '500 g', dataFabricacao: HOJE, hora: '10:00', diasValidade: 3,
      armazenamento: 'resfriado', armazenamentoNome: 'Resfriado', armazenamentoFaixa: '0°C a 4°C',
      restauranteNome: 'Cozinha Exemplo', responsavel: 'Maria',
      marca: 'Marca do Mar', sif: 'SIF 1234', lote: 'L-2026-0912', valOriginal: '2027-12-01',
    });
    expect(etiquetaTSPL(c, cfg)).toBe(comandos(dobrar(`
      SIZE 60 mm,50 mm
      GAP 2 mm,0 mm
      DIRECTION 1
      CLS
      CODEPAGE 1252
      TEXT 20,16,"2",0,1,1,"BACALHAU DESSALGADO"
      TEXT 20,38,"2",0,1,1,"DESFIADO PARA BOLINHO"
      TEXT 380,16,"3",0,1,1,"500 g"
      BAR 20,66,440,2
      TEXT 20,78,"2",0,1,1,"RESFRIADO 0C a 4C"
      TEXT 20,103,"2",0,1,1,"MANIPULACAO:"
      TEXT 244,103,"2",0,1,1,"22/12/2026 - 10:00"
      TEXT 20,127,"2",0,1,1,"VALIDADE:"
      TEXT 244,127,"2",0,1,1,"25/12/2026 - 10:00"
      BAR 244,149,216,2
      TEXT 20,157,"2",0,1,1,"MARCA:"
      TEXT 316,157,"2",0,1,1,"Marca do Mar"
      TEXT 20,181,"2",0,1,1,"SIF / LOTE:"
      TEXT 196,181,"2",0,1,1,"SIF 1234 - L-2026-0912"
      TEXT 20,205,"2",0,1,1,"RESP.:"
      TEXT 400,205,"2",0,1,1,"Maria"
      BAR 20,262,440,2
      TEXT 20,272,"2",0,1,1,"COZINHA EXEMPLO"
      TEXT 20,300,"2",0,1,1,"CNPJ: 12.345.678/0001-90"
      TEXT 20,328,"2",0,1,1,"Rua das Laranjeiras, 45"
      TEXT 20,356,"2",0,1,1,"Gravata/PE  55640-000"
      PRINT 1,1
    `)));
  });

  it('sem medida, a linha inteira é do nome', () => {
    const c = E.montarCamposEtiqueta({
      nome: 'Sal', tipoData: 'abertura', dataFabricacao: HOJE, hora: '10:00', diasValidade: 3,
      armazenamento: 'ambiente', armazenamentoNome: 'Temperatura ambiente', armazenamentoFaixa: 'até 25°C',
      restauranteNome: 'Cozinha Exemplo', responsavel: 'Maria',
    });
    const t = etiquetaTSPL(c, cfg);
    expect(t).toContain('TEXT 20,16,"4",0,1,1,"SAL"\r\nTEXT 21,16,"4",0,1,1,"SAL"\r\nBAR 20,56,440,2');
    expect(t).toContain('TEXT 20,68,"2",0,1,1,"TEMPERATURA AMBIENTE ate 25C"');
    expect(medidasDoNome(c, cfg, 1, true)).toEqual({ x: 20, y: 16, largura: 440, altura: 39, fonte: 4, linhas: ['SAL'] });
  });
});

describe('a etiqueta que já saiu para um lançamento', () => {
  const registro = { id: 'ent-1', data: HOJE, hora: '10:00', armazenamento: 'congelado' };
  const item = { produtoId: 'molho' };
  const etq = (id, extra = {}) => ({
    id, produtoId: 'molho', nome: 'Molho', fabricacao: HOJE, hora: '10:00', impressoEmHora: '10:01', armazenamento: 'congelado', ...extra,
  });
  const acha = (impressas, r = registro, i = item) => E.etiquetaDoRegistro(r, i, impressas)?.id ?? null;

  it('é a do mesmo item, dia, armazenamento e minuto', () => {
    expect(acha([etq('a')])).toBe('a');
    // a virada do minuto entre gravar e imprimir
    expect(acha([etq('a', { hora: '10:01' })])).toBe('a');
    expect(acha([etq('a', { produtoId: 'arroz' })])).toBeNull();
    expect(acha([etq('a', { fabricacao: '2026-12-21' })])).toBeNull();
    expect(acha([etq('a', { hora: '14:30', impressoEmHora: '14:31' })])).toBeNull();
    // dividido em dois, na mesma hora: cada metade tem a sua
    expect(acha([etq('gelado'), etq('frio', { armazenamento: 'resfriado' })], { ...registro, armazenamento: 'resfriado' })).toBe('frio');
    expect(acha([etq('gelado')], { ...registro, armazenamento: 'resfriado' })).toBeNull();
  });

  it('entrada dada pela janela de imprimir: vale a hora em que o rolo andou', () => {
    // fabricado às 08:00, impresso (e lançado) às 10:00
    expect(acha([etq('a', { hora: '08:00', impressoEmHora: '10:00' })])).toBe('a');
  });

  it('entre as cópias, a que ainda está na prateleira', () => {
    expect(acha([etq('usada', { status: 'consumida' }), etq('viva')])).toBe('viva');
    expect(acha([etq('usada', { status: 'consumida' })])).toBe('usada');
  });

  it('dado antigo ou incompleto não casa à toa', () => {
    expect(acha([])).toBeNull();
    expect(acha(undefined)).toBeNull();
    expect(acha([etq('a', { hora: undefined, impressoEmHora: undefined })])).toBeNull();
    expect(acha([etq('a')], { ...registro, hora: undefined })).toBeNull();
    // avulsa sem item do estoque não é a de um item sem id
    expect(acha([etq('a', { produtoId: null })], registro, { produtoId: undefined })).toBeNull();
    // a cozinha que não pergunta armazenamento: vazio e ausente são a mesma coisa
    expect(acha([etq('a', { armazenamento: null })], { ...registro, armazenamento: '' })).toBe('a');
  });
});
