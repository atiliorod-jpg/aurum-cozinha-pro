// =====================================================================
//  Painel do super-admin: a fila do dia e a conta do próximo pagamento
//  (auditoria de 21/12/2026: cobranca-4, 10 e 11), mais o que apareceu ao
//  abrir o painel com clientes inventados. A tela inteira está em
//  src/pages/__tests__/cobranca2212.test.jsx e em e2e/painelDaAurum.pw.js.
// =====================================================================

import { describe, it, expect } from 'vitest';
import * as painel from '../painel';
import * as formatos from '../formatters';
import { fmtPreco } from '../assinatura';

const AGORA = new Date(2026, 11, 28, 12).getTime(); // 28/12/2026, meio-dia local
const dias = (n) => new Date(AGORA + n * 86400000).toISOString();
const conta = (extra = {}) => ({
  id: 'r1', nome: 'Cozinha Teste', created_at: dias(-90), assinatura_ate: dias(10),
  produto: 'etiquetas', regime: 'pagante', aparelhos_extras: 0, ...extra,
});
const impressora = (forma, parcelas, valor, extra = {}) => ({
  id: 'i1', forma, parcelas, valor_parcela: valor, parcelas_pagas: 0, saldo_cobrado_em: null, removida_em: null, ...extra,
});
const tipos = (contas) => painel.filaDoPainel(contas, AGORA).map(i => i.tipo);

describe('cortesia na fila do dia (cobranca-10)', () => {
  // o piloto em cortesia até o dia 31 que paga no dia 28
  const piloto = conta({ regime: 'cortesia', cortesia_ate: dias(3), assinatura_ate: null });

  it('o aviso de pagamento e o Pix do aparelho entram: há alguém esperando resposta', () => {
    expect(tipos([{ ...piloto, aviso_pagamento_em: dias(0), aparelhos: [{ id: 'a1', pedido_em: dias(-1) }] }])).toEqual(['aviso', 'aparelho']);
    expect(tipos([{ ...piloto, regime: 'parceiro', cortesia_ate: null, aviso_pagamento_em: dias(0) }])).toEqual(['aviso']);
  });

  it('a cobrança continua de fora: teste acabando, contrato em atraso e assinatura vencida', () => {
    expect(tipos([
      { ...piloto, id: '1', teste_ate: dias(1) },
      { ...piloto, id: '2', assinatura_ate: dias(-3), parcela_contrato: 99.9 },
      { ...piloto, id: '3', assinatura_ate: dias(-40) },
    ])).toEqual([]);
    // o aparelho conectado, sem pedido, também não é assunto do dia
    expect(tipos([{ ...piloto, aparelhos: [{ id: 'a1', situacao: 'ativo', pedido_em: null }] }])).toEqual([]);
  });

  it('a cortesia que acabou volta à régua normal', () => {
    expect(tipos([{ ...piloto, cortesia_ate: dias(-1), assinatura_ate: dias(-40) }])).toEqual(['vencido']);
  });
});

describe('o que o aviso "Já paguei" quer dizer (cobranca-4)', () => {
  const comAviso = (texto) => conta({ aviso_pagamento_em: dias(0), aviso_pagamento_plano: texto });

  it('plano que existe: o nome e o valor dele', () => {
    expect(painel.avisoDaConta(comAviso('mensal'))).toEqual({ aParte: false, texto: 'mensal', valor: 99.9 });
    expect(painel.avisoDaConta(comAviso('anual'))).toEqual({ aParte: false, texto: 'anual', valor: 1078.92 });
  });

  it('cobrança à parte, ou texto que ninguém conhece: o texto como veio, sem valor de plano', () => {
    expect(painel.avisoDaConta(comAviso('cobrança à parte'))).toEqual({ aParte: true, texto: 'cobrança à parte', valor: null });
    expect(painel.avisoDaConta(comAviso('trimestral'))).toEqual({ aParte: true, texto: 'trimestral', valor: null });
    // nem a impressora em pagamento faz dele uma mensalidade
    expect(painel.avisoDaConta(comAviso('cobrança à parte'), { impressoras: [impressora('mensal', 12, 60)] }).valor).toBeNull();
  });

  it('aviso antigo, sem o plano escrito, continua sendo o mensal', () => {
    for (const vazio of [null, undefined, '']) expect(painel.avisoDaConta(comAviso(vazio))).toMatchObject({ aParte: false, texto: 'mensal' });
  });

  it('o registro de pagamento não herda nada do aviso de cobrança à parte', () => {
    expect(painel.cobrancaDaConta(comAviso('anual')).plano.id).toBe('anual');
    expect(painel.cobrancaDaConta(comAviso('cobrança à parte')).plano.id).toBe('mensal');
  });
});

describe('o próximo pagamento da conta (cobranca-1 e 11)', () => {
  const resumo = ({ plano, valor, incluiEncargo, incluiImpressora }) => [plano.label, plano.dias, valor, incluiEncargo, incluiImpressora];

  it('com contrato: sempre 30 dias, parcela do contrato + parcela da impressora, seja qual for a forma dela', () => {
    const r = conta({ parcela_contrato: '99.90' }); // o banco manda numeric como texto
    for (const [forma, parcelas, valor, total] of [['mensal', 12, 60, 159.9], ['semestral', 2, 290, 389.9], ['anual', 1, 560, 659.9]]) {
      expect(resumo(painel.cobrancaDaConta(r, { impressoras: [impressora(forma, parcelas, valor)] })))
        .toEqual(['Parcela do contrato', 30, total, false, true]);
    }
  });

  it('com contrato, nem o aviso nem o botão trazem outro plano; desconto e aparelhos não mexem na parcela', () => {
    const r = conta({ parcela_contrato: 149.9, aviso_pagamento_plano: 'anual', desconto_tipo: 'percentual', desconto_valor: 20, aparelhos_extras: 2 });
    expect(resumo(painel.cobrancaDaConta(r))).toEqual(['Parcela do contrato', 30, 149.9, false, false]);
    expect(resumo(painel.cobrancaDaConta(r, { planoId: 'anual' }))).toEqual(['Parcela do contrato', 30, 149.9, false, false]);
    expect(painel.planosDaConta(r).map(p => p.label)).toEqual(['Parcela do contrato']);
    // o histórico continua gravando 'mensal', como a tela do cliente avisa
    expect(painel.planosDaConta(r)[0].id).toBe('mensal');
  });

  it('sem contrato: o botão manda; sem botão, o plano da impressora, depois o do aviso, depois o mensal', () => {
    const imp = [impressora('semestral', 2, 290)];
    expect(resumo(painel.cobrancaDaConta(conta(), { planoId: 'anual' }))).toEqual(['Anual', 365, 1078.92, false, false]);
    expect(resumo(painel.cobrancaDaConta(conta({ aviso_pagamento_plano: 'mensal' }), { impressoras: imp }))).toEqual(['Semestral', 180, 859.43, false, true]);
    expect(resumo(painel.cobrancaDaConta(conta({ aviso_pagamento_plano: 'semestral' })))).toEqual(['Semestral', 180, 569.43, false, false]);
    expect(resumo(painel.cobrancaDaConta(conta()))).toEqual(['Mensal', 30, 99.9, false, false]);
    expect(painel.planosDaConta(conta()).map(p => p.id)).toEqual(['mensal', 'semestral', 'anual']);
    for (const semParcela of [null, 0, '', '0.00']) expect(painel.planosDaConta(conta({ parcela_contrato: semParcela }))).toHaveLength(3);
  });

  it('juros e impressora entram quando existem, e saem quando a pessoa desmarca', () => {
    const contas = { encargo: { valor: '2.30' }, impressoras: [impressora('mensal', 12, 60)] };
    expect(resumo(painel.cobrancaDaConta(conta(), contas))).toEqual(['Mensal', 30, 162.2, true, true]);
    expect(resumo(painel.cobrancaDaConta(conta(), { ...contas, incluiEncargo: false }))).toEqual(['Mensal', 30, 159.9, false, true]);
    expect(resumo(painel.cobrancaDaConta(conta(), { ...contas, incluiImpressora: false }))).toEqual(['Mensal', 30, 102.2, true, false]);
    // impressora quitada não volta para a conta
    expect(resumo(painel.cobrancaDaConta(conta(), { impressoras: [impressora('mensal', 12, 60, { parcelas_pagas: 12 })] }))).toEqual(['Mensal', 30, 99.9, false, false]);
  });

  it('sem contrato, valem os aparelhos a mais e o desconto combinado', () => {
    expect(painel.cobrancaDaConta(conta({ aparelhos_extras: 2 })).valor).toBe(139.9);
    expect(painel.cobrancaDaConta(conta({ desconto_tipo: 'valor', desconto_valor: '30.00' })).valor).toBe(69.9);
    // conta antiga, sem as colunas novas: o preço do plano, sem quebrar
    expect(painel.cobrancaDaConta({ id: 'x', nome: 'Antiga', produto: 'etiquetas' }).valor).toBe(99.9);
  });
});

describe('cadastro novo, que ninguém liberou ainda', () => {
  const novo = (extra = {}) => conta({ id: 'n1', nome: 'Padaria Nova', created_at: dias(-1), assinatura_ate: null, ...extra });

  it('entra na fila logo depois de quem pagou, e tem número próprio no placar', () => {
    const contas = [
      conta({ id: 'v', assinatura_ate: dias(-9) }), novo(),
      conta({ id: 'p', aviso_pagamento_em: dias(0), aparelhos: [{ id: 'a1', pedido_em: dias(0) }] }),
    ];
    expect(tipos(contas)).toEqual(['aviso', 'aparelho', 'novo', 'vencido']);
    const n = painel.numerosDoPainel(contas, AGORA);
    expect(n).toMatchObject({ total: 3, pagantes: 1, aguardando: 1, vencidos: 1 });
    // o placar inteiro soma o total: nenhuma conta fica sem lugar
    expect(painel.SITUACOES.reduce((s, [k]) => s + n[k], 0)).toBe(n.total);
  });

  it('o filtro mostra só ele, e toda situação do placar tem filtro', () => {
    expect(painel.passaNoFiltro(novo(), 'aguardando', AGORA)).toBe(true);
    expect(painel.passaNoFiltro(conta(), 'aguardando', AGORA)).toBe(false);
    for (const [k] of painel.SITUACOES) expect(painel.passaNoFiltro(novo(), k, AGORA), k).toBe(k === 'aguardando');
  });

  it('já avisou que pagou: uma linha só, a do aviso', () => {
    expect(tipos([novo({ aviso_pagamento_em: dias(0) })])).toEqual(['aviso']);
  });

  it('parado há mais de 30 dias sai da fila, e continua no placar', () => {
    const antigo = novo({ created_at: dias(-31) });
    expect(tipos([antigo])).toEqual([]);
    expect(painel.numerosDoPainel([antigo], AGORA).aguardando).toBe(1);
    expect(tipos([novo({ created_at: dias(-29) })])).toEqual(['novo']);
  });

  it('quem já teve teste ou assinatura não volta a ser cadastro novo', () => {
    expect(tipos([novo({ teste_ate: dias(-0.5) })])).toEqual(['vencido']);
    expect(tipos([novo({ teste_ate: dias(9) })])).toEqual([]);
  });
});

describe('os recados: quem falou por último', () => {
  const fala = (de, d, texto = 'x') => ({ de, texto, em: dias(d) });
  const recado = (extra) => ({ id: 'f1', restaurante_id: 'r1', restaurante_nome: 'Casa', tipo: 'bug', status: 'novo', created_at: dias(-9), dados: { onde: '', aconteceu: 'Não imprime' }, resposta: null, mensagens: [], ...extra });

  it('recado novo espera a Aurum; respondido espera o cliente; a resposta dele volta para a Aurum', () => {
    const respondido = { resposta: 'Troque a bobina', status: 'visto', mensagens: [fala('aurum', -5)] };
    expect(painel.abaDoFeedback(recado())).toBe('abertos');
    expect(painel.abaDoFeedback(recado(respondido))).toBe('respondidos');
    // é assim que `continuar_feedback` grava: 'novo' de novo, e `resposta` cheia
    const voltou = recado({ ...respondido, status: 'novo', mensagens: [fala('aurum', -5), fala('cliente', -2, 'Continua')] });
    expect(painel.abaDoFeedback(voltou)).toBe('abertos');
    expect(painel.abaDoFeedback(recado({ ...respondido, status: 'resolvido' }))).toBe('resolvidos');
    // reaberto pela Aurum
    expect(painel.abaDoFeedback(recado({ ...respondido, status: 'novo' }))).toBe('abertos');
    // resposta de antes de existir a conversa
    expect(painel.abaDoFeedback(recado({ resposta: 'Ok', status: 'visto', mensagens: null }))).toBe('respondidos');
  });

  it('a fila só traz os que esperam a Aurum, na ordem de quem espera há mais tempo', () => {
    const fila = painel.filaDoPainel([], AGORA, [
      recado({ id: 'antigo, mas respondido', status: 'visto', resposta: 'Ok', mensagens: [fala('aurum', -8)] }),
      recado({ id: 'voltou ontem', resposta: 'Ok', mensagens: [fala('aurum', -8), fala('cliente', -1)] }),
      recado({ id: 'de 3 dias', created_at: dias(-3) }),
    ]);
    expect(fila.map(i => i.feedback.id)).toEqual(['de 3 dias', 'voltou ontem']);
  });

  it('a linha da fila traz o que o cliente escreveu, nos três formulários', () => {
    const linha = (extra) => { const { rotulo, texto } = painel.resumoDoFeedback(recado(extra)); return [rotulo, texto]; };
    expect(linha({})).toEqual(['Problema', 'Não imprime']);
    expect(linha({ dados: { onde: 'Na tela de imprimir', aconteceu: '' } })).toEqual(['Problema', 'Na tela de imprimir']);
    expect(linha({ tipo: 'pedido', dados: { pedido: 'Trocar o CNPJ', casaHoje: 'Casa', plano: 'etiquetas' } })).toEqual(['Pedido', 'Trocar o CNPJ']);
    expect(linha({ tipo: 'sugestao', dados: { ideia: 'Fonte maior', porque: 'enxergo pouco' } })).toEqual(['Sugestão', 'Fonte maior']);
    expect(linha({ mensagens: [fala('cliente', -3, 'primeira'), fala('aurum', -2, 'nossa'), fala('cliente', -1, 'a última\n  dele')] })).toEqual(['Problema', 'a última dele']);
    expect(linha({ tipo: 'outro', dados: null })).toEqual(['Recado', '']);
    const longo = linha({ dados: { aconteceu: 'palavra '.repeat(40) } })[1];
    expect(longo.length).toBeLessThanOrEqual(70);
    expect(longo.endsWith('…')).toBe(true);
  });
});

describe('data do banco no campo, e preço na tela', () => {
  it('o fim do dia daqui não vira o dia seguinte', () => {
    // é assim que o painel grava "vence dia 25": 23:59:59 no relógio daqui
    const fimDoDia = new Date(2027, 0, 25, 23, 59, 59);
    expect(formatos.diaDoBanco(fimDoDia.toISOString())).toBe('2027-01-25');
    expect(formatos.diaDoBanco('2027-01-25')).toBe('2027-01-25');
    for (const vazio of [null, undefined, '', 'não é data']) expect(formatos.diaDoBanco(vazio)).toBe('');
  });

  it('o preço sai com o ponto do milhar', () => {
    expect([99.9, 1078.92, 20, 0, null, 48050].map(fmtPreco)).toEqual(['99,90', '1.078,92', '20,00', '0,00', '0,00', '48.050,00']);
  });
});

describe('"O que fizemos aqui", em português', () => {
  const linha = (l) => { const { titulo, linhas } = painel.linhaDoRegistro(l); return [titulo, ...linhas.map(x => `${x.campo}: ${x.de === null ? '' : `${x.de} → `}${x.para}`)]; };
  const meioDia = (d) => new Date(2026, 10, d, 12, 5).toISOString();

  it('data, sim/não, plano e dinheiro como se lê, não como o banco guarda', () => {
    expect(linha({ tabela: 'restaurantes', acao: 'UPDATE', mudancas: {
      assinatura_ate: { de: meioDia(25), para: new Date(2026, 11, 25, 23, 59, 59).toISOString() },
      bloqueado: { de: false, para: true }, produto: { de: 'etiquetas', para: 'completo' }, regime: { de: 'pagante', para: 'cortesia' },
      parcela_contrato: { de: null, para: 1099.9 }, desconto_ate: { de: '2026-12-31', para: null }, aviso_pagamento_em: { de: meioDia(3), para: null },
    } })).toEqual([
      'Mudou: conta', 'assinatura até: 25/11/2026 → 25/12/2026', 'suspensa: não → sim', 'plano: Aurum Etiquetas → Aurum Cozinha Pro',
      'cobrança: Pagante → Cortesia', 'parcela do contrato: R$ 1.099,90', 'desconto até: 31/12/2026 → —', 'aviso de pagamento: 03/11/2026 12:05 → —',
    ]);
  });

  it('cobrança, encargo, inclusão e exclusão; o documento do cliente nunca é mostrado', () => {
    expect(linha({ tabela: 'cobrancas_avulsas', acao: 'INSERT', mudancas: { 'cobrança à parte': { de: null, para: 'Bobina — R$ 189.50' } } }))
      .toEqual(['Lançou: cobrança à parte', 'cobrança à parte: Bobina — R$ 189.50']);
    expect(linha({ tabela: 'encargos', acao: 'UPDATE', mudancas: { encargo: { de: 'pendente', para: 'pago' } } })).toEqual(['Mudou: juros de atraso', 'juros: pendente → pago']);
    expect(linha({ tabela: 'impressoras_vendidas', acao: 'INSERT', mudancas: { chave: null } })).toEqual(['Lançou: impressora']);
    expect(linha({ tabela: 'feedback', acao: 'DELETE', mudancas: { chave: 'bug' } })).toEqual(['Apagou: mensagem']);
    expect(linha({ tabela: 'documentos', acao: 'UPDATE', mudancas: { dados: { de: [{ nome: 'Frango' }], para: [] }, versao: { de: 6, para: 7 }, atualizado_em: { de: meioDia(1), para: meioDia(2) } } }))
      .toEqual(['Mudou: dados do cliente', 'conteúdo: trocado', 'versão: 6 → 7']);
    // coluna nova, que esta lista ainda não conhece: aparece com o nome do banco, e não some
    expect(linha({ tabela: 'tabela_nova', acao: 'UPDATE', mudancas: { coluna: { de: 1, para: 2 } } })).toEqual(['Mudou: tabela_nova', 'coluna: 1 → 2']);
    expect(linha(null)).toEqual(['Mexeu em: registro']);
  });
});
