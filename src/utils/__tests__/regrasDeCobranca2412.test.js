// REGRAS DE COBRANÇA (24/12/2026, Pacote 3 da auditoria). Os números são os que
// o cliente paga; os exemplos de data são os MESMOS das provas da migração 71,
// porque quem grava é o banco e o que o painel anuncia sai daqui.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import {
  planoPorId, precoPlano, economiaPlano, precoMensalEquivalente, mesesComDesconto, somarMeses,
  parcelaDasImpressoras, parcelasComPixProprio, vencimentoDaParcela, formaTravada, TOLERANCIA_CONTRATO_DIAS,
} from '../assinatura';
import {
  acessoDepoisDe, proximoDiaDoContrato, faltaDoAparelho, filaDoPainel, cobrancaDaConta, dividaDaConta, resumoDoFinanceiro,
  DIAS_VENCIDO_NA_FILA, passaNoFiltro,
} from '../painel';

const em = (iso, h = 10) => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d, h).getTime(); };
const fimDe = (iso) => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d, 23, 59, 59).toISOString(); };
const sql = readFileSync('src/lib/migration71_regras_de_cobranca.sql', 'utf8');

describe('R1 — o desconto com data vale mês a mês', () => {
  const trinta = { tipo: 'valor', valor: 30, ate: '2026-12-31' };
  const preco = (id, desconto, dia) => precoPlano(planoPorId(id), 'etiquetas', 0, desconto, em(dia));

  it('R$ 30 a menos até 31/12, pago em 21/12: um mês de desconto, e não o ano inteiro', () => {
    expect(mesesComDesconto(trinta, 12, em('2026-12-21'))).toBe(1);
    expect(preco('anual', trinta, '2026-12-21')).toBe(1051.92);   // (69,90 + 11 × 99,90) − 10%
    expect(preco('semestral', trinta, '2026-12-21')).toBe(540.93); // (69,90 + 5 × 99,90) − 5%
    expect(preco('mensal', trinta, '2026-12-21')).toBe(69.9);
  });
  it('o mês que começa até o último dia do desconto conta; o que começa no dia seguinte, não', () => {
    expect(mesesComDesconto({ ...trinta, ate: '2027-02-21' }, 12, em('2026-12-21'))).toBe(3); // 21/12, 21/01 e 21/02
    expect(mesesComDesconto({ ...trinta, ate: '2027-02-20' }, 12, em('2026-12-21'))).toBe(2);
    expect(mesesComDesconto({ ...trinta, ate: '2026-12-21' }, 12, em('2026-12-21', 23))).toBe(1); // vale o dia todo
    expect(mesesComDesconto(trinta, 12, em('2027-01-01'))).toBe(0);
  });
  it('pago no dia 31: o mês de fevereiro começa no dia 28', () => {
    expect(somarMeses('2027-01-31', 1)).toBe('2027-02-28');
    expect(somarMeses('2027-11-30', 3)).toBe('2028-02-29');
    expect(mesesComDesconto({ ...trinta, ate: '2027-02-28' }, 6, em('2027-01-31'))).toBe(2);
  });
  it('sem data para acabar, vale em todos os meses, como sempre', () => {
    const semFim = { tipo: 'percentual', valor: 10, ate: null };
    expect(mesesComDesconto(semFim, 12)).toBe(12);
    expect(preco('anual', semFim, '2026-12-21')).toBe(971.03); // 89,91 × 12 − 10%
    expect(preco('anual', null, '2026-12-21')).toBe(1078.92);
  });
  it('a economia e o valor por mês saem do mesmo preço', () => {
    const anual = planoPorId('anual');
    expect(economiaPlano(anual, 'etiquetas', 0, trinta, em('2026-12-21'))).toBe(116.88); // 10% de 1.168,80
    expect(precoMensalEquivalente(anual, 'etiquetas', 0, trinta, em('2026-12-21'))).toBe(87.66);
  });
  it('avisou no dia 21 e o painel só confere em janeiro: o valor é o do dia do aviso', () => {
    const c = { produto: 'etiquetas', desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: '2020-01-31', aviso_pagamento_em: new Date(2020, 0, 21, 10).toISOString(), aviso_pagamento_plano: 'anual' };
    expect(cobrancaDaConta(c).valor).toBe(1051.92);
  });
});

describe('R3 — o contrato parcelado mantém o dia combinado', () => {
  const contrato = (extra) => ({ regime: 'pagante', parcela_contrato: 99.9, contrato_dia: 10, assinatura_ate: fimDe('2027-01-10'), ...extra });
  const ate = (r, dias, dia, opcoes) => acessoDepoisDe(r, dias, { agora: em(dia), ...opcoes });

  it('os dias do contrato, com os exemplos das provas da migração', () => {
    const exemplos = [['2026-12-10', 10, '2027-01-10'], ['2027-01-31', 31, '2027-02-28'], ['2027-02-28', 31, '2027-03-31'],
      ['2027-01-17', 10, '2027-02-10'], ['2027-02-04', 28, '2027-02-28'], ['2028-01-30', 30, '2028-02-29']];
    for (const [de, dia, esperado] of exemplos) {
      expect(proximoDiaDoContrato(de, dia), `${de}, dia ${dia}`).toBe(esperado);
      expect(sql, 'o mesmo exemplo na migração').toContain(`_proximo_dia_do_contrato('${de}', ${dia}) <> '${esperado}'`);
    }
  });
  it('paga adiantado, no dia ou com atraso: o vencimento seguinte é sempre o dia 10', () => {
    for (const dia of ['2027-01-05', '2027-01-10', '2027-01-19']) {
      expect(ate(contrato(), 30, dia), dia).toMatchObject({ ate: '2027-02-10', puladas: [] });
    }
  });
  it('contrato do dia 31: 28 em fevereiro, e volta para 31 em março', () => {
    const r = contrato({ contrato_dia: 31, assinatura_ate: fimDe('2027-01-31') });
    expect(ate(r, 30, '2027-01-31').ate).toBe('2027-02-28');
    expect(ate({ ...r, assinatura_ate: fimDe('2027-02-28') }, 30, '2027-02-28').ate).toBe('2027-03-31');
  });
  it('duas parcelas num Pix só (60 dias) são dois meses', () => {
    expect(ate(contrato(), 60, '2027-01-10').ate).toBe('2027-03-10');
  });
  it('meses sem pagar, e pagou UMA: volta a ter acesso, e o painel sabe o que continua em aberto', () => {
    expect(ate(contrato(), 30, '2027-04-25')).toMatchObject({ ate: '2027-05-10', puladas: ['2027-02-10', '2027-03-10', '2027-04-10'] });
    // ainda dentro dos 10 dias: não pula nada, a de abril está vencida e com acesso
    expect(ate(contrato(), 30, '2027-02-20')).toMatchObject({ ate: '2027-02-10', puladas: [] });
  });
  it('dia de graça: soma de hoje em quem venceu, e nunca dá menos por liberar mais', () => {
    const graca = (dias, dia, r = contrato()) => ate(r, dias, dia, { pagou: false });
    expect(graca(30, '2027-02-20')).toMatchObject({ ate: '2027-03-22', dia: 10 });
    expect(graca(90, '2027-04-09').ate).toBe('2027-07-08'); // dava 10/04: um dia
    for (const hoje of ['2027-01-15', '2027-02-09', '2027-02-10', '2027-04-09']) {
      const datas = [7, 14, 30, 90].map(n => graca(n, hoje).ate);
      expect([...datas].sort()).toEqual(datas);
    }
    // em dia, no dia combinado: conta em meses
    expect(graca(30, '2027-01-05').ate).toBe('2027-02-10');
  });
  it('a parcela paga depois da graça vale pelo menos meio mês, e volta ao dia combinado', () => {
    expect(ate(contrato({ assinatura_ate: fimDe('2027-05-09') }), 30, '2027-05-05').ate).toBe('2027-06-10'); // e não 10/05
    expect(ate(contrato({ assinatura_ate: fimDe('2027-01-17') }), 30, '2027-01-15').ate).toBe('2027-02-10');
  });
  it('o 1º pagamento do contrato define o dia', () => {
    expect(ate(contrato({ contrato_dia: null, assinatura_ate: null }), 30, '2027-01-17')).toMatchObject({ ate: '2027-02-17', dia: 17 });
  });
  it('a tolerância é a mesma no banco', () => {
    expect(sql).toContain(`while p_pagou and v + ${TOLERANCIA_CONTRATO_DIAS} < v_hoje`);
  });
});

describe('R4 — quem paga no teste não perde os dias que faltavam', () => {
  const ate = (r, dias = 30, opcoes) => acessoDepoisDe({ regime: 'pagante', ...r }, dias, { agora: em('2027-01-07'), ...opcoes }).ate;
  it('teste até 10/01, pagou em 07/01: 30 dias a partir do dia 10', () => {
    expect(ate({ teste_ate: fimDe('2027-01-10') })).toBe('2027-02-09');
    expect(ate({ teste_ate: fimDe('2027-01-02') }), 'teste que já acabou não conta').toBe('2027-02-06');
  });
  it('a cortesia com data também conta, e a assinatura em dia continua somando', () => {
    expect(ate({ regime: 'cortesia', cortesia_ate: fimDe('2027-01-12') }, 7, { pagou: false })).toBe('2027-01-19');
    expect(ate({ assinatura_ate: fimDe('2027-01-20'), teste_ate: fimDe('2027-01-10') })).toBe('2027-02-19');
    expect(ate({ assinatura_ate: fimDe('2026-11-01') }), 'vencida: a partir de hoje').toBe('2027-02-06');
  });
});

describe('R2 — aparelho a mais no meio de um plano já pago', () => {
  const agora = em('2026-12-24');
  const r = { regime: 'pagante', assinatura_ate: fimDe('2027-12-24') };
  const pagou = (plano, dias, pago_em = '2026-12-24') => ({ plano, dias, pago_em });

  it('faltam 11 meses: R$ 220, ou R$ 198 no anual', () => {
    expect(faltaDoAparelho(r, [], { agora })).toMatchObject({ meses: 11, desconto: 0, valor: 220 });
    expect(faltaDoAparelho(r, [pagou('anual', 365)], { agora })).toMatchObject({ meses: 11, desconto: 0.1, valor: 198 });
  });
  it('o desconto combinado entra mês a mês, como no Pix do plano', () => {
    const com = (extra) => faltaDoAparelho({ ...r, produto: 'etiquetas', ...extra }, [], { agora })?.valor;
    expect(com({ desconto_tipo: 'percentual', desconto_valor: 10 })).toBe(198);
    // 10% até 28/02: vale nos meses de janeiro e fevereiro
    expect(com({ desconto_tipo: 'percentual', desconto_valor: 10, desconto_ate: '2027-02-28' })).toBe(216);
    // R$ 30 a menos no mês já saiu do plano: o aparelho continua R$ 20
    expect(com({ desconto_tipo: 'valor', desconto_valor: 30 })).toBe(220);
  });
  it('o desconto é o do ÚLTIMO plano pago, e o Pix do aparelho não é plano', () => {
    const historico = [pagou('mensal', 30, '2026-06-01'), pagou('aparelho', 0, '2026-12-24'), pagou('semestral', 180, '2026-12-01')];
    expect(faltaDoAparelho({ ...r, assinatura_ate: fimDe('2027-06-22') }, historico, { agora })).toMatchObject({ meses: 5, desconto: 0.05, valor: 95 });
  });
  it('no mensal, no contrato e na cortesia não há o que cobrar à parte', () => {
    expect(faltaDoAparelho({ ...r, assinatura_ate: fimDe('2027-01-20') }, [], { agora })).toBeNull();
    expect(faltaDoAparelho({ ...r, parcela_contrato: 99.9 }, [], { agora })).toBeNull();
    expect(faltaDoAparelho({ ...r, regime: 'cortesia' }, [], { agora })).toBeNull();
    expect(faltaDoAparelho({ regime: 'pagante', assinatura_ate: null }, [], { agora })).toBeNull();
  });
  it('vaga posta à mão, sem o Pix do 1º mês: entram os doze', () => {
    expect(faltaDoAparelho(r, [], { agora, primeiroPago: false }).meses).toBe(12);
  });
});

describe('R10 e R11 — quando a parcela da impressora vence', () => {
  const imp = (extra = {}) => ({ id: 'i1', forma: 'semestral', parcelas: 2, valor_parcela: 290, parcelas_pagas: 0, inicio: '2026-12-24', ...extra });

  it('contrato: a parcela do semestral não vem em dois meses seguidos', () => {
    const contrato = { parcela_contrato: 99.9, produto: 'etiquetas' };
    const total = (i, dia) => parcelaDasImpressoras([i], em(dia), { contrato: true }).total;
    expect(total(imp(), '2026-12-24')).toBe(290);
    expect(total(imp({ parcelas_pagas: 1 }), '2027-01-24'), 'um mês depois').toBe(0);
    expect(total(imp({ parcelas_pagas: 1 }), '2027-06-08')).toBe(0);
    expect(total(imp({ parcelas_pagas: 1 }), '2027-06-09'), '15 dias antes de vencer').toBe(290);
    // o mensal continua em toda parcela, e sem contrato nada mudou
    expect(total(imp({ forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 1 }), '2026-12-25')).toBe(60);
    expect(parcelaDasImpressoras([imp({ parcelas_pagas: 1 })], em('2027-01-24')).total).toBe(290);
    expect(cobrancaDaConta(contrato, { impressoras: [imp({ parcelas_pagas: 1, inicio: new Date().toISOString().slice(0, 10) })] }))
      .toMatchObject({ valor: 99.9, incluiImpressora: false, parcelas: [] });
  });
  it('Pix próprio: fora do plano, na data dela, e sem travar a forma de pagamento', () => {
    const lista = [imp({ pix_proprio: true, forma: 'anual', parcelas: 1, valor_parcela: 560 })];
    expect(parcelaDasImpressoras(lista, em('2026-12-24'))).toEqual({ forma: null, linhas: [], total: 0 });
    expect(formaTravada(lista)).toBeNull();
    expect(cobrancaDaConta({ produto: 'etiquetas' }, { impressoras: lista }).valor).toBe(99.9);
    expect(parcelasComPixProprio(lista, em('2026-12-24'))).toEqual([{ id: 'i1', valor: 560, numero: 1, de: 1, vence: '2026-12-24', avisadoEm: null }]);
  });
  it('Pix próprio: a 1ª só a partir da data combinada; as outras, 15 dias antes', () => {
    const quantas = (extra, dia) => parcelasComPixProprio([imp({ pix_proprio: true, ...extra })], em(dia)).length;
    expect(quantas({ inicio: '2027-03-10' }, '2027-03-09')).toBe(0);
    expect(quantas({ inicio: '2027-03-10' }, '2027-03-10')).toBe(1);
    expect(quantas({ parcelas_pagas: 1 }, '2027-06-08')).toBe(0);
    expect(quantas({ parcelas_pagas: 1 }, '2027-06-09')).toBe(1);
    expect(quantas({ parcelas_pagas: 2 }, '2027-12-24'), 'quitada').toBe(0);
    expect(quantas({ saldo_cobrado_em: '2027-01-01' }, '2026-12-24'), 'saldo já cobrado').toBe(0);
    expect(vencimentoDaParcela(imp({ parcelas_pagas: 1 }))).toBe('2027-06-24');
  });
  it('só avança a impressora que veio no Pix', () => {
    const lista = [imp({ id: 'agora', forma: 'mensal', parcelas: 12, valor_parcela: 60 }), imp({ id: 'propria', pix_proprio: true }), imp({ id: 'marco', forma: 'mensal', inicio: '2099-03-01' })]
      .map(i => ({ ...i, inicio: i.id === 'marco' ? i.inicio : '2026-01-01' }));
    expect(cobrancaDaConta({ produto: 'etiquetas' }, { impressoras: lista }).parcelas).toEqual(['agora']);
    expect(cobrancaDaConta({ produto: 'etiquetas' }, { impressoras: lista, incluiImpressora: false }).parcelas).toEqual([]);
  });
});

describe('R8 e R13 — a fila do dia', () => {
  const agora = em('2026-12-24');
  const conta = (extra) => ({ id: 'r1', nome: 'Casa', regime: 'pagante', created_at: '2026-01-01', assinatura_ate: fimDe('2027-02-01'), ...extra });

  it('mensalidade, visita e impressora pagas no mesmo dia: três linhas, cada uma com o seu valor', () => {
    const r = conta({ aviso_pagamento_em: new Date(em('2026-12-24', 9)).toISOString(), aviso_pagamento_plano: 'mensal' });
    const fila = filaDoPainel([r], agora, [], {
      avulsas: { r1: [{ id: 'a1', descricao: 'Visita', valor: 80, avisado_em: new Date(em('2026-12-24', 8)).toISOString(), avisado_por: 'Ana' }, { id: 'a2', descricao: 'Sem aviso', valor: 10 }] },
      impressoras: { r1: [{ id: 'i1', forma: 'anual', parcelas: 1, valor_parcela: 560, parcelas_pagas: 0, pix_proprio: true, avisado_em: new Date(em('2026-12-24', 7)).toISOString() }] },
    });
    expect(fila.map(x => [x.tipo, x.cobranca?.de || '', x.cobranca?.valor || 0])).toEqual([['aviso', 'impressoras', 560], ['aviso', 'avulsas', 80], ['aviso', '', 0]]);
    expect(fila[0].cobranca.texto).toBe('impressora, parcela 1 de 1');
  });
  it('o aviso vale também na conta de cortesia', () => {
    const fila = filaDoPainel([conta({ regime: 'cortesia', assinatura_ate: null })], agora, [], { avulsas: { r1: [{ id: 'a1', descricao: 'Visita', valor: 80, avisado_em: '2026-12-24' }] } });
    expect(fila).toHaveLength(1);
  });
  it('conta vencida sai da fila depois de 30 dias, e continua no placar', () => {
    const vencidaHa = (dias) => conta({ assinatura_ate: new Date(agora - dias * 86400000).toISOString() });
    expect(filaDoPainel([vencidaHa(DIAS_VENCIDO_NA_FILA - 1)], agora)).toHaveLength(1);
    expect(filaDoPainel([vencidaHa(DIAS_VENCIDO_NA_FILA + 1)], agora)).toHaveLength(0);
    expect(passaNoFiltro(vencidaHa(200), 'vencidos', agora)).toBe(true);
  });
});

describe('R7 — a conta apagada guarda o financeiro', () => {
  const imp = { forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 4 };
  it('antes de apagar, soma o que falta receber', () => {
    expect(dividaDaConta({ encargo: { valor: 2.5 }, avulsas: [{ descricao: 'Visita', valor: 80 }], impressoras: [imp, { ...imp, parcelas_pagas: 12 }] }))
      .toEqual({ total: 562.5, linhas: [{ texto: 'Visita', valor: 80 }, { texto: 'saldo da impressora', valor: 480 }, { texto: 'juros de atraso', valor: 2.5 }] });
    expect(dividaDaConta({})).toEqual({ total: 0, linhas: [] });
  });
  it('depois, lê do que ficou guardado: o recebido e o que ficou devendo', () => {
    const guardado = {
      pagamentos: [{ valor: 99.9, valor_extras: 0 }, { valor: 0, valor_extras: 20 }],
      cobrancas: [{ descricao: 'Visita', valor: 80, quitado_em: '2026-12-01' }, { descricao: 'Rolo', valor: 40 }],
      impressoras: [imp], encargos: [{ valor: 3 }, { valor: 9, dispensado_em: '2026-12-01' }],
    };
    expect(resumoDoFinanceiro(guardado)).toMatchObject({ quantos: 2, recebido: 119.9, deve: 523 });
    expect(resumoDoFinanceiro(null)).toMatchObject({ quantos: 0, recebido: 0, deve: 0 });
  });
  it('contrato com parcelas vencidas: conta até o dia em que a conta foi apagada', () => {
    const f = { assinatura_ate: fimDe('2027-01-10'), parcela_contrato: 99.9, contrato_dia: 10 };
    expect(resumoDoFinanceiro(f, '2027-04-25T12:00:00Z')).toMatchObject({ deve: 399.6, divida: { linhas: [{ texto: '4 parcelas do contrato, desde 10/01/2027' }] } });
    expect(resumoDoFinanceiro(f, '2027-01-10T12:00:00Z').deve).toBe(0); // vence hoje: não está vencida
    expect(resumoDoFinanceiro({ ...f, regime: 'cortesia' }, '2027-04-25T12:00:00Z').deve).toBe(0);
  });
});
