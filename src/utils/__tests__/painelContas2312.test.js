// AS CONTAS DO PAINEL, SEM TELA (auditoria de 23/12/2026): o valor que a Aurum
// confere no extrato é o do Pix que o cliente pagou, na hora em que ele pagou.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  cobrancaDaConta, avisoDaConta, filaDoPainel, numerosDoPainel, passaNoFiltro, SITUACOES, abaDoFeedback,
} from '../painel';
import {
  PLANOS, precoPlano, descontoDaLinha, descontoAtivo, parcelaDasImpressoras, fmtPreco, diasDeAtraso, statusRestaurante,
} from '../assinatura';
import { lerDinheiro } from '../dinheiro';
import { montarPixBRCode } from '../pix';
import { diaDoBanco, fmtDataDoBanco } from '../formatters';

const DIA = 86400000;
const emDias = (n, agora = Date.now()) => new Date(agora + n * DIA).toISOString();
const dia = (n) => { const d = new Date(Date.now() + n * DIA); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const conta = (extra = {}) => ({
  id: 'r1', nome: 'Cozinha Teste', created_at: emDias(-100), assinatura_ate: emDias(5),
  produto: 'etiquetas', regime: 'pagante', aparelhos_extras: 0, ...extra,
});
const impressora = (extra = {}) => ({
  id: 'i1', restaurante_id: 'r1', forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 0,
  inicio: '2026-12-01', saldo_cobrado_em: null, removida_em: null, criada_em: emDias(-10), ...extra,
});

// A conta do Pix do cliente, copiada linha a linha de src/pages/Pagamento.jsx (125 a 134)
const pixDoCliente = (r, { encargo, impressoras, escolhido = 'mensal', agora = Date.now() }) => {
  const imp = parcelaDasImpressoras(impressoras);
  const parcela = Number(r.parcela_contrato) || 0;
  const planoId = imp.forma || escolhido;
  const plano = parcela ? { id: 'mensal', meses: 1, desconto: 0 } : (PLANOS.find(p => p.id === planoId) || PLANOS[0]);
  const desconto = descontoAtivo(descontoDaLinha(r), agora);
  const sistema = parcela || precoPlano(plano, r.produto, r.aparelhos_extras, desconto, agora);
  return { valor: Math.round((sistema + imp.total + (Number(encargo?.valor) || 0)) * 100) / 100, plano: plano.id };
};

afterEach(() => vi.unstubAllEnvs());

describe('CONFERIDO: o valor do painel é o do Pix do cliente', () => {
  it('em todas as combinações de produto, contrato, impressora, desconto, encargo, aparelhos e plano', () => {
    const produtos = ['etiquetas', 'completo', undefined];
    const contratos = [null, 99.9, 149.9, 119.9, 333.33];
    const impressorasDe = [
      [], [impressora()], [impressora({ forma: 'semestral', parcelas: 2, valor_parcela: 290 })], [impressora({ forma: 'anual', parcelas: 1, valor_parcela: 560 })],
      [impressora(), impressora({ id: 'i2', valor_parcela: 57.33 })], [impressora({ parcelas_pagas: 12 })], [impressora({ saldo_cobrado_em: emDias(-1) })],
    ];
    const descontos = [
      {}, { desconto_tipo: 'percentual', desconto_valor: 15 }, { desconto_tipo: 'percentual', desconto_valor: 33.33 }, { desconto_tipo: 'percentual', desconto_valor: 90 },
      { desconto_tipo: 'valor', desconto_valor: 30 }, { desconto_tipo: 'valor', desconto_valor: 0.01 }, { desconto_tipo: 'valor', desconto_valor: 5000 },
      { desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: dia(0) }, { desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: dia(-1) }, { desconto_tipo: 'percentual', desconto_valor: 10, desconto_ate: dia(40) },
    ];
    const encargosDe = [null, { valor: 2.03 }, { valor: '3.41' }, { valor: 117.99 }];
    const regimes = ['pagante', 'cortesia', 'parceiro'];
    let n = 0; const diferentes = [];
    for (const produto of produtos) for (const parcela_contrato of contratos) for (const impressoras of impressorasDe)
      for (const desc of descontos) for (const encargo of encargosDe) for (const extras of [0, 1, 7]) for (const regime of regimes)
        for (const escolhido of ['mensal', 'semestral', 'anual']) {
          const r = conta({ produto, parcela_contrato, aparelhos_extras: extras, regime, ...desc });
          const pix = pixDoCliente(r, { encargo, impressoras, escolhido });
          // o "Já paguei" grava o plano que a tela mostrou
          const avisado = { ...r, aviso_pagamento_em: emDias(0), aviso_pagamento_plano: pix.plano };
          const painel = avisoDaConta(avisado, { encargo, impressoras });
          const c = cobrancaDaConta(avisado, { encargo, impressoras });
          n++;
          if (painel.valor !== pix.valor || c.valor !== pix.valor || c.plano.id !== pix.plano) diferentes.push({ pix, painel, desc, encargo, extras });
          // e o texto do campo volta a ser o mesmo número, e o Pix leva o mesmo número
          if (lerDinheiro(fmtPreco(c.valor)).valor !== c.valor && c.valor > 0) diferentes.push({ texto: fmtPreco(c.valor), valor: c.valor });
        }
    expect(n).toBeGreaterThan(20000);
    expect(diferentes).toEqual([]);
  });

  it('o texto com ponto do milhar volta a ser o mesmo número, de um centavo a R$ 20.000,00', () => {
    const errados = [];
    for (let c = 1; c <= 2_000_000; c += 7) { const v = c / 100; if (lerDinheiro(fmtPreco(v)).valor !== v) errados.push([v, fmtPreco(v)]); }
    expect(errados).toEqual([]);
  });

  it('o Pix leva o valor com ponto e duas casas, nunca o texto da tela', () => {
    for (const v of [1078.92, 1638.92, 569.43, 99.9, 12345.6, 0.1 + 0.2]) {
      const code = montarPixBRCode({ chave: 'chave-de-teste', nome: 'Teste', cidade: 'Recife', valor: v, txid: 'ANUAL' });
      const campo = v.toFixed(2);
      expect(code).toContain(`54${String(campo.length).padStart(2, '0')}${campo}`);
    }
  });

  it('cada conta está em um lugar só do placar, e o filtro mostra as que ele contou', () => {
    const datas = [null, emDias(-400), emDias(-10.5), emDias(-9.5), emDias(-0.01), emDias(0.01), emDias(30)];
    const lista = [];
    for (const assinatura_ate of datas) for (const teste_ate of [null, emDias(-3), emDias(1), emDias(9)]) for (const regime of ['pagante', 'cortesia', 'parceiro', undefined])
      for (const cortesia_ate of [null, emDias(-1), emDias(5)]) for (const bloqueado of [false, true]) for (const parcela_contrato of [null, 99.9, 0])
        lista.push(conta({ id: `r${lista.length}`, assinatura_ate, teste_ate, regime, cortesia_ate, bloqueado, parcela_contrato }));
    const agora = Date.now();
    const n = numerosDoPainel(lista, agora);
    for (const [chave] of SITUACOES) expect(lista.filter(r => passaNoFiltro(r, chave, agora)).length, chave).toBe(n[chave]);
    expect(SITUACOES.reduce((s, [k]) => s + n[k], 0)).toBe(n.total);
  });

  it('29/02, fim de mês e meia-noite: o dia do banco é o dia de Recife', () => {
    // ⚠️ o servidor do GitHub roda em UTC: o fuso daqui é o do painel
    vi.stubEnv('TZ', 'America/Recife');
    // 28/02/2028 23:59:59 em Recife é 29/02 02:59:59 em UTC
    expect(diaDoBanco('2028-02-29T02:59:59.000Z')).toBe('2028-02-28');
    expect(fmtDataDoBanco('2028-02-29T02:59:59.000Z')).toBe('28/02/2028');
    expect(diaDoBanco('2028-03-01T02:59:59.000Z')).toBe('2028-02-29');
    expect(fmtDataDoBanco('2028-02-29')).toBe('29/02/2028');
    expect(diaDoBanco('2027-01-01T02:59:59.000Z')).toBe('2026-12-31');
    // atraso contado em dias de calendário de Recife
    const venc = '2026-12-31T23:30:00-03:00';
    expect(diasDeAtraso(venc, new Date('2026-12-31T23:59:00-03:00').getTime())).toBe(0);
    expect(diasDeAtraso(venc, new Date('2027-01-01T00:01:00-03:00').getTime())).toBe(1);
    expect(diasDeAtraso('2028-02-28T10:00:00-03:00', new Date('2028-03-01T09:00:00-03:00').getTime())).toBe(2);
    // desconto até o dia D vale até 23:59 do dia D em Recife
    const d = { tipo: 'valor', valor: 30, ate: '2026-12-31' };
    expect(descontoAtivo(d, new Date('2026-12-31T23:59:00-03:00').getTime())).toBeTruthy();
    expect(descontoAtivo(d, new Date('2027-01-01T00:01:00-03:00').getTime())).toBe(null);
  });
});

describe('o desconto acabou entre o "Já paguei" e a conferência', () => {
  it('o painel pede R$ 99,90 de quem viu e pagou R$ 69,90', () => {
    // desconto até ontem; o cliente pagou e avisou ontem à noite; a Aurum olha hoje
    const agora = Date.now();
    const r = conta({ desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: dia(-1), aviso_pagamento_em: emDias(-1), aviso_pagamento_plano: 'mensal' });
    const pago = pixDoCliente(r, { agora: agora - DIA }).valor;
    expect(pago).toBe(69.9);
    expect(avisoDaConta(r).valor).toBe(pago);
  });
  it('no anual a diferença é de R$ 324,00', () => {
    const r = conta({ desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: dia(-1), aviso_pagamento_em: emDias(-1), aviso_pagamento_plano: 'anual' });
    const pago = pixDoCliente(r, { agora: Date.now() - DIA, escolhido: 'anual' }).valor;
    expect(avisoDaConta(r).valor).toBe(pago);
  });
});

describe('impressora vendida (ou juros lançados) depois do "Já paguei"', () => {
  it('a impressora vendida hoje entra no Pix que o cliente fez ontem', () => {
    const r = conta({ aviso_pagamento_em: emDias(-1), aviso_pagamento_plano: 'mensal' });
    const c = cobrancaDaConta(r, { impressoras: [impressora({ criada_em: emDias(0) })] });
    expect({ valor: c.valor, comImpressora: c.incluiImpressora }).toEqual({ valor: 99.9, comImpressora: false });
  });
  it('quem avisou o anual aparece como mensal', () => {
    const r = conta({ aviso_pagamento_em: emDias(-1), aviso_pagamento_plano: 'anual' });
    const a = avisoDaConta(r, { impressoras: [impressora({ criada_em: emDias(0) })] });
    expect(a.texto).toBe('anual');
  });
  it('os juros lançados hoje entram na parcela paga ontem', () => {
    const r = conta({ parcela_contrato: 99.9, assinatura_ate: emDias(-3), aviso_pagamento_em: emDias(-1), aviso_pagamento_plano: 'mensal' });
    expect(avisoDaConta(r, { encargo: { valor: 2.1, lancado_em: emDias(0) } }).valor).toBe(99.9);
  });
});

describe('quem avisou que pagou ainda aparece como devedor na mesma fila', () => {
  const avisou = { aviso_pagamento_em: emDias(-0.1), aviso_pagamento_plano: 'mensal' };
  it('vencido', () => {
    expect(filaDoPainel([conta({ assinatura_ate: emDias(-2), ...avisou })]).map(i => i.tipo)).toEqual(['aviso']);
  });
  it('contrato em atraso ("cobrar juros")', () => {
    expect(filaDoPainel([conta({ assinatura_ate: emDias(-2), parcela_contrato: 99.9, ...avisou })]).map(i => i.tipo)).toEqual(['aviso']);
  });
  it('teste acabando', () => {
    expect(filaDoPainel([conta({ assinatura_ate: null, teste_ate: emDias(1), ...avisou })]).map(i => i.tipo)).toEqual(['aviso']);
  });
});

describe('a receita estimada de quem tem contrato', () => {
  it('sai do preço da tabela, não da parcela que o cliente paga', () => {
    expect(numerosDoPainel([conta({ parcela_contrato: 149.9 })]).mrr).toBe(149.9);
  });
  it('e desconta o desconto que não vale para a parcela', () => {
    expect(numerosDoPainel([conta({ parcela_contrato: 149.9, desconto_tipo: 'percentual', desconto_valor: 50 })]).mrr).toBe(149.9);
  });
});

describe('DIVERSOS', () => {
  it('teste vencido de quem nunca assinou: a fila diz o dia em que o teste acabou', () => {
    const teste_ate = emDias(-3);
    const [i] = filaDoPainel([conta({ assinatura_ate: null, teste_ate })]);
    expect(i).toMatchObject({ tipo: 'vencido', quando: new Date(teste_ate).getTime() });
  });
  it('impressora com cobrança marcada para daqui a um mês não entra no Pix de hoje', () => {
    const c = cobrancaDaConta(conta(), { impressoras: [impressora({ inicio: dia(30) })] });
    expect(c).toMatchObject({ valor: 99.9, incluiImpressora: false });
    expect(cobrancaDaConta(conta(), { impressoras: [impressora({ inicio: dia(0) })] }).valor).toBe(159.9);
  });
  it('estado da conta com aviso e situação', () => {
    expect(statusRestaurante(conta({ assinatura_ate: emDias(-3) })).tipo).toBe('vencido');
    expect(abaDoFeedback({ status: 'resolvido', mensagens: [{ de: 'cliente' }] })).toBe('resolvidos');
  });
});
