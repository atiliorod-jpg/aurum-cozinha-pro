// =====================================================================
//  DESPERDÍCIO: O QUE A AUDITORIA DE 22/12/2026 ACHOU — as regras
//
//  A fala sem o "um" ("quilo e meio") e com a vírgula falada; o dia de
//  trabalho (a casa fecha de madrugada); a hora no fuso de Recife; como apagar
//  só o que está na tela; o item de um registro corrigido; e as datas do
//  futuro no uso da equipe. As telas: src/pages/__tests__,
//  src/components/__tests__ e src/store/__tests__ (desperdicio2212).
// =====================================================================
import { describe, it, expect, vi, afterEach } from 'vitest';
import { entenderFalaDoDescarte, acharDescartePorVoz } from '../vozDoDescarte';
import {
  MOTIVOS_PADRAO, MAX_DIAS_DO_PERIODO, turnoDe, turnosDaCasa, relogioDeRecife, diaDeTrabalho, dosDiasDeTrabalho,
  problemaDoPeriodo, planoDeApagar, nomeDeHoje, itemDaCorrecao, somarPorItem, somarPorGrupo, itensForaDaLista,
} from '../desperdicio';
import {
  DIAS_SEM_USO, diaDeUso, marcarUso, completarUso, lerUso, ultimoUso, diasSemEntrar, diasParaSair, nomesParados,
} from '../usoEquipe';
import { itemCerto } from '../voz';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const ITENS = ['Bolinho de costela', 'Frango', 'Frango desfiado', 'Arroz', 'Molho 4 queijos', 'Pão de queijo', 'Salmão',
  'Carne moída', 'Picanha', 'Coca zero', 'Comida por quilo'].map((nome, i) => ({ id: `i${i}`, nome }));
const fala = (texto, itens = ITENS) => {
  const r = entenderFalaDoDescarte(texto, itens, MOTIVOS_PADRAO);
  return [r.termo, r.quantidade, r.unidade, r.motivo];
};

describe('a voz: o quilo sem o "um" na frente', () => {
  it('"quilo e meio" é 1,5 kg, e não 500 g', () => {
    expect(fala('quilo e meio de arroz')).toEqual(['arroz', 1.5, 'kg', '']);
    expect(fala('arroz quilo e meio')).toEqual(['arroz', 1.5, 'kg', '']);
    expect(fala('kilo e meio de frango vencido')).toEqual(['frango', 1.5, 'kg', 'Vencido']);
    expect(fala('litro e meio de molho 4 queijos')).toEqual(['molho 4 queijos', 1.5, 'kg', '']);
  });

  it('"quilo e duzentos" e "quilo e 200" são 1,2 kg', () => {
    expect(fala('quilo e duzentos de carne moída')).toEqual(['carne moida', 1.2, 'kg', '']);
    expect(fala('quilo e 200 de carne moída')).toEqual(['carne moida', 1.2, 'kg', '']);
    expect(fala('quilo e duzentos gramas de carne moída')).toEqual(['carne moida', 1.2, 'kg', '']);
    expect(fala('picanha quilo e oitocentos estragou')).toEqual(['picanha', 1.8, 'kg', 'Estragado']);
  });

  it('"quilo de arroz" é 1 kg; com outro número dito, vale o número', () => {
    expect(fala('quilo de arroz')).toEqual(['arroz', 1, 'kg', '']);
    expect(fala('joguei fora quilo de salmão vencido')).toEqual(['salmao', 1, 'kg', 'Vencido']);
    expect(fala('lasanha quilo e meio', [])).toEqual(['lasanha', 1.5, 'kg', '']);
  });

  it('"uma dúzia e meia" são 18, e não 12', () => {
    expect(fala('uma dúzia e meia de pão de queijo')).toEqual(['pao de queijo', 18, 'unid', '']);
  });

  it('"e um pouco" não é 1 grama; e o que não dá para ler fica para a pessoa, não vira 1 kg', () => {
    expect(fala('um quilo e um pouco de arroz')).toEqual(['arroz', 1, 'kg', '']);
    expect(fala('quilo e um pouco de arroz')).toEqual(['arroz', 1, 'kg', '']);
    expect(fala('um quilo e um grama de arroz')).toEqual(['arroz', 1.001, 'kg', '']);
    expect(fala('½ quilo de arroz')).toEqual(['arroz', null, null, '']);
    expect(fala('quarto de quilo de arroz')).toEqual(['arroz', null, null, '']);
    expect(fala('arroz por quilo')).toEqual(['arroz', null, null, '']);
  });
});

describe('a voz: a vírgula falada', () => {
  it('entre dois números ela é o decimal: "um vírgula cinco" é 1,5, e não 5', () => {
    expect(fala('um vírgula cinco quilos de arroz')).toEqual(['arroz', 1.5, 'kg', '']);
    expect(fala('1 vírgula 2 quilos de salmão')).toEqual(['salmao', 1.2, 'kg', '']);
    expect(fala('um vírgula dois quilos de salmão')).toEqual(['salmao', 1.2, 'kg', '']);
    expect(fala('dois vírgula cinco quilos de frango vencido')).toEqual(['frango', 2.5, 'kg', 'Vencido']);
    expect(fala('salmão um vírgula vinte e cinco quilos')).toEqual(['salmao', 1.25, 'kg', '']);
    expect(fala('arroz um vírgula cinco')).toEqual(['arroz', 1.5, null, '']);
  });

  it('as casas são o que foi dito: "zero cinco" é ,05 e "dois cinco zero" é ,250', () => {
    expect(fala('um vírgula zero cinco quilos de arroz')).toEqual(['arroz', 1.05, 'kg', '']);
    expect(fala('um vírgula dois cinco zero quilos de arroz')).toEqual(['arroz', 1.25, 'kg', '']);
    expect(fala('zero vírgula cinco quilos de arroz')).toEqual(['arroz', 0.5, 'kg', '']);
    expect(fala('zero vírgula duzentos e cinquenta quilos de arroz')).toEqual(['arroz', 0.25, 'kg', '']);
  });

  it('"ponto" no lugar da vírgula vale igual', () => {
    expect(fala('um ponto cinco quilos de arroz')).toEqual(['arroz', 1.5, 'kg', '']);
  });
});

// estes já davam certo: a correção não pode estragar nenhum
describe('a voz: o que já funcionava continua igual', () => {
  it('meio quilo, 2 quilos, um quilo e meio, dois quilos e meio', () => {
    expect(fala('meio quilo de arroz')).toEqual(['arroz', 0.5, 'kg', '']);
    expect(fala('2 quilos de arroz')).toEqual(['arroz', 2, 'kg', '']);
    expect(fala('um quilo e meio de arroz')).toEqual(['arroz', 1.5, 'kg', '']);
    expect(fala('dois quilos e meio de arroz')).toEqual(['arroz', 2.5, 'kg', '']);
    expect(fala('dois e meio quilos de arroz')).toEqual(['arroz', 2.5, 'kg', '']);
    expect(fala('arroz 1,5 kg')).toEqual(['arroz', 1.5, 'kg', '']);
  });

  it('item com número ou "quilo" no nome: o nome não vira quantidade', () => {
    expect(fala('molho 4 queijos')).toEqual(['molho 4 queijos', null, null, '']);
    expect(fala('molho 4 queijos 2 quilos')).toEqual(['molho 4 queijos', 2, 'kg', '']);
    expect(fala('coca zero 2 unidades')).toEqual(['coca zero', 2, 'unid', '']);
    for (const [dito, quanto] of [['comida por quilo', null], ['comida por quilo 2 quilos', 2]]) {
      const r = acharDescartePorVoz([dito], ITENS, MOTIVOS_PADRAO);
      expect([itemCerto(r.achados)?.nome, r.quantidade]).toEqual(['Comida por quilo', quanto]);
    }
    const pacote = [...ITENS, { id: 'p', nome: 'Arroz 5 kg' }];
    expect(fala('arroz 5 kg', pacote)).toEqual(['arroz 5 kg', null, null, '']);
    // a embalagem de 1 litro: o "litro" é do nome, dito em qualquer ordem
    expect(fala('litro de leite vencido', [{ id: 'l', nome: 'Litro de leite' }])).toEqual(['litro de leite', null, null, 'Vencido']);
    expect(fala('litro de leite vencido', [{ id: 'l', nome: 'Leite litro' }])).toEqual(['leite', null, null, 'Vencido']);
  });

  it('frase solta com vírgula escrita não vira decimal', () => {
    const r = acharDescartePorVoz(['frango, 2 quilos, vencido'], ITENS, MOTIVOS_PADRAO);
    expect([itemCerto(r.achados)?.nome, r.quantidade, r.unidade, r.motivo]).toEqual(['Frango', 2, 'kg', 'Vencido']);
  });
});

describe('a hora do registro é a de Recife, como a que o banco grava', () => {
  const FUSO = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // o aparelho com o fuso errado
  const noFuso = (fuso, faca) => { vi.stubEnv('TZ', fuso); try { return faca(); } finally { vi.stubEnv('TZ', FUSO); } };
  const MEIO_DIA_E_MEIA = '2026-12-20T15:30:00Z'; // 12:30 em Recife

  it('⚠️ aparelho com outro fuso: 12:30 em Recife é Manhã (o banco grava 12:30)', () => {
    // em Lisboa o relógio marca 15:30, e em Tóquio 00:30: davam Manhã e Noite
    for (const fuso of ['UTC', 'Asia/Tokyo', 'America/New_York']) {
      expect([fuso, noFuso(fuso, () => turnoDe(new Date(MEIO_DIA_E_MEIA)))]).toEqual([fuso, 'Manhã']);
      expect([fuso, noFuso(fuso, () => turnoDe('2026-12-20T19:30:00Z'))]).toEqual([fuso, 'Noite']); // 16:30
      expect([fuso, noFuso(fuso, () => turnoDe('2026-12-21T05:30:00Z'))]).toEqual([fuso, 'Noite']); // 02:30
    }
  });

  it('o dia e a hora viram à meia-noite de Recife', () => {
    expect(relogioDeRecife('2026-12-21T02:59:00Z')).toEqual({ dia: '2026-12-20', hora: '23:59' });
    expect(relogioDeRecife('2026-12-21T03:05:00Z')).toEqual({ dia: '2026-12-21', hora: '00:05' });
    expect(relogioDeRecife(new Date('2027-01-01T02:00:00Z'))).toEqual({ dia: '2026-12-31', hora: '23:00' });
  });

  it('aparelho que não conhece o fuso de Recife: vale a hora dele', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function semFuso() { throw new RangeError('Invalid time zone'); });
    const d = new Date(2026, 11, 20, 13, 5); // 13:05 no relógio do aparelho
    expect(relogioDeRecife(d)).toEqual({ dia: '2026-12-20', hora: '13:05' });
    expect(turnoDe(d)).toBe('Manhã');
  });
});

describe('o dia de trabalho: de 00:00 até o primeiro turno ainda é o dia anterior', () => {
  const turnos = turnosDaCasa({});
  const reg = (dia, hora) => ({ dia, hora });

  it('o fechamento das 00:40 é da noite que começou no dia anterior', () => {
    expect(diaDeTrabalho(reg('2026-12-21', '00:40'), turnos)).toBe('2026-12-20');
    expect(diaDeTrabalho(reg('2026-12-21', '04:59'), turnos)).toBe('2026-12-20');
    expect(diaDeTrabalho(reg('2026-12-21', '05:00'), turnos)).toBe('2026-12-21');
    expect(diaDeTrabalho(reg('2026-12-21', '23:59'), turnos)).toBe('2026-12-21');
    // na virada do mês e do ano também
    expect(diaDeTrabalho(reg('2027-01-01', '01:10'), turnos)).toBe('2026-12-31');
  });

  it('o começo do dia é o do primeiro turno DA CASA, em qualquer ordem', () => {
    const cedo = [{ nome: 'Tarde', inicio: '14:00' }, { nome: 'Pães', inicio: '03:00' }];
    expect(diaDeTrabalho(reg('2026-12-21', '03:30'), cedo)).toBe('2026-12-21');
    expect(diaDeTrabalho(reg('2026-12-21', '02:30'), cedo)).toBe('2026-12-20');
    expect(diaDeTrabalho(reg('2026-12-21', '00:10'), [{ nome: 'Único', inicio: '00:00' }])).toBe('2026-12-21');
  });

  it('registro sem hora (ou torta) fica no dia dele', () => {
    expect(diaDeTrabalho({ dia: '2026-12-21' }, turnos)).toBe('2026-12-21');
    expect(diaDeTrabalho({ dia: '2026-12-21', hora: 'x' }, turnos)).toBe('2026-12-21');
  });

  it('o período fica com a madrugada seguinte e sem a do primeiro dia', () => {
    const regs = [reg('2026-12-20', '00:30'), reg('2026-12-20', '20:00'), reg('2026-12-21', '00:40'), reg('2026-12-21', '08:00')];
    expect(dosDiasDeTrabalho(regs, { de: '2026-12-20', ate: '2026-12-20' }, turnos)).toEqual([regs[1], regs[2]]);
    expect(dosDiasDeTrabalho(regs, { de: '2026-12-19', ate: '2026-12-21' }, turnos)).toEqual(regs);
    expect(dosDiasDeTrabalho(null, { de: '2026-12-20', ate: '2026-12-20' }, turnos)).toEqual([]);
  });
});

describe('o período que o banco aceita', () => {
  it('até 400 dias; datas trocadas, sem data ou com ano de 5 dígitos não vão ao banco', () => {
    expect(MAX_DIAS_DO_PERIODO).toBe(400);
    expect(problemaDoPeriodo('2026-12-20', '2026-12-20')).toBe('');
    expect(problemaDoPeriodo('2025-11-16', '2026-12-21')).toBe('');            // 400 dias
    expect(problemaDoPeriodo('2025-11-15', '2026-12-21')).toMatch(/inválido/); // 401
    expect(problemaDoPeriodo('2026-12-21', '2026-12-20')).toMatch(/inválido/);
    expect(problemaDoPeriodo('0002-12-20', '2026-12-20')).toMatch(/inválido/); // digitando o ano
    expect(problemaDoPeriodo('12026-12-20', '2026-12-20')).toMatch(/inválido/);
    expect(problemaDoPeriodo('12026-12-20', '12026-12-21')).toMatch(/inválido/);
    expect(problemaDoPeriodo('', '2026-12-20')).toBe('Escolha as duas datas.');
    expect(problemaDoPeriodo('2026-12-20', '')).toBe('Escolha as duas datas.');
  });
});

describe('apagar só o que está na tela', () => {
  let n = 0;
  const reg = (dia, hora = '12:00') => ({ id: `d${(n += 1)}`, dia, hora });
  const hoje = '2026-12-22';

  it('as pontas saem uma a uma; o meio, por dias inteiros', () => {
    const primeiro = reg('2026-12-10'); // a madrugada deste dia é da noite anterior: não está na tela
    const meio = [reg('2026-12-11', '01:00'), reg('2026-12-12'), reg('2026-12-13')];
    const madrugada = reg('2026-12-14', '00:40'); // só ela entra: o resto do dia 14 não está na tela
    const naTela = [primeiro, ...meio, madrugada];
    expect(planoDeApagar(naTela, meio, { de: '2026-12-10', ate: '2026-12-13', hoje }))
      .toEqual({ faixas: [{ de: '2026-12-11', ate: '2026-12-13' }], umPorUm: [primeiro, madrugada] });
  });

  it('⚠️ o dia que tem no banco um registro fora da tela nunca sai inteiro', () => {
    const [a, b, c, d] = [reg('2026-12-11'), reg('2026-12-12'), reg('2026-12-13'), reg('2026-12-14')];
    const chegouDepois = reg('2026-12-12', '21:00');
    expect(planoDeApagar([a, b, c, d], [a, b, chegouDepois, c, d], { de: '2026-12-10', ate: '2026-12-14', hoje }))
      .toEqual({ faixas: [{ de: '2026-12-11', ate: '2026-12-11' }, { de: '2026-12-13', ate: '2026-12-14' }], umPorUm: [b] });
  });

  it('⚠️ dia sem nada na tela não entra em chamada nenhuma', () => {
    const [a, b] = [reg('2026-12-11'), reg('2026-12-14')];
    expect(planoDeApagar([a, b], [a, b], { de: '2026-12-10', ate: '2026-12-14', hoje }))
      .toEqual({ faixas: [{ de: '2026-12-11', ate: '2026-12-11' }, { de: '2026-12-14', ate: '2026-12-14' }], umPorUm: [] });
  });

  it('⚠️ hoje sai um a um: a cozinha pode estar registrando agora', () => {
    const [a, b, c] = [reg('2026-12-20'), reg('2026-12-21'), reg(hoje)];
    expect(planoDeApagar([a, b, c], [a, b, c], { de: '2026-12-19', ate: hoje, hoje }))
      .toEqual({ faixas: [{ de: '2026-12-20', ate: '2026-12-21' }], umPorUm: [c] });
  });

  it('um dia só: tudo um a um; e nada na tela, nada a apagar', () => {
    const [a, b] = [reg('2026-12-20'), reg('2026-12-21', '00:40')];
    expect(planoDeApagar([a, b], [], { de: '2026-12-20', ate: '2026-12-20', hoje })).toEqual({ faixas: [], umPorUm: [a, b] });
    expect(planoDeApagar([], [reg('2026-12-12')], { de: '2026-12-10', ate: '2026-12-14', hoje })).toEqual({ faixas: [], umPorUm: [] });
  });
});

describe('o item de um registro corrigido', () => {
  const itens = [
    { id: 'shari', nome: 'Shari', ativo: true, grupos: ['ARROZ'] },
    { id: 'velho', nome: 'Salmao', ativo: false, grupos: ['PEIXES'] },
    { id: 'salmao', nome: 'Salmão', ativo: true, grupos: ['PEIXES'] },
    { id: 'parado', nome: 'Pão italiano', ativo: false, grupos: ['PÃES'] },
  ];
  // registrado quando o item ainda se chamava "Arroz de sushi"
  const registro = { item_id: 'shari', item_nome: 'Arroz de sushi', quantidade: 2, unidade: 'kg', motivo: 'Vencido' };

  it('abre com o nome de hoje; sem cadastro, com o que foi registrado', () => {
    expect(nomeDeHoje(registro, itens)).toBe('Shari');
    expect(nomeDeHoje({ item_id: 'sumiu', item_nome: 'Lula' }, itens)).toBe('Lula');
    expect(nomeDeHoje({ item_id: null, item_nome: 'Lasanha' }, itens)).toBe('Lasanha');
  });

  it('nome sem mudar: continua o mesmo item, e soma junto com ele', () => {
    const novo = itemDaCorrecao(registro, 'Shari', itens);
    expect(novo).toEqual({ item_id: 'shari', item_nome: 'Shari' });
    const depois = [{ ...registro, ...novo, quantidade: 3 }];
    expect(somarPorGrupo(depois, itens)[0].grupo).toBe('ARROZ');
    expect(itensForaDaLista(depois, itens)).toEqual([]);
    expect(somarPorItem([registro, ...depois], itens)).toHaveLength(1);
    // escreveu de volta o nome antigo: é o mesmo item
    expect(itemDaCorrecao(registro, 'arroz de sushi', itens)).toEqual({ item_id: 'shari', item_nome: 'Shari' });
    // com outro item de nome igual, continua no dele, mesmo desativado
    expect(itemDaCorrecao({ ...registro, item_id: 'velho', item_nome: 'Salmao' }, 'Salmao', itens)).toEqual({ item_id: 'velho', item_nome: 'Salmao' });
  });

  it('item que saiu do cadastro: não perde o que tinha, e dá para acertar o acento; cadastrado de novo, liga no novo', () => {
    expect(itemDaCorrecao({ item_id: 'sumiu', item_nome: 'Lula' }, 'Lula', itens)).toEqual({ item_id: 'sumiu', item_nome: 'Lula' });
    expect(itemDaCorrecao({ item_id: 'sumiu', item_nome: 'File de peixe' }, 'Filé de peixe', itens)).toEqual({ item_id: 'sumiu', item_nome: 'Filé de peixe' });
    expect(itemDaCorrecao({ item_id: 'sumiu', item_nome: 'Salmão' }, 'Salmão', itens)).toEqual({ item_id: 'salmao', item_nome: 'Salmão' });
  });

  it('nome trocado: procura sem acento, entre todos; com dois iguais, o ativo', () => {
    expect(itemDaCorrecao(registro, '  salmao ', itens)).toEqual({ item_id: 'salmao', item_nome: 'Salmão' });
    expect(itemDaCorrecao(registro, 'PAO ITALIANO', itens)).toEqual({ item_id: 'parado', item_nome: 'Pão italiano' });
    expect(itemDaCorrecao(registro, 'Lasanha', itens)).toEqual({ item_id: null, item_nome: 'Lasanha' });
    // o digitado fora da lista ganha o vínculo quando o item já existe
    expect(itemDaCorrecao({ item_id: null, item_nome: 'salmao' }, 'salmao', itens)).toEqual({ item_id: 'salmao', item_nome: 'Salmão' });
  });
});

describe('o uso da equipe: um aparelho adiantado não prende ninguém na lista', () => {
  // dia n a partir de 01/12/2026 (a regra dos 60 dias já valia)
  const dia = (n) => new Date(Date.UTC(2026, 11, 1) + n * 86_400_000).toISOString().slice(0, 10);
  const FUTURO = '2028-03-01';
  // a cozinha usando o app nos dias de..ate, com João
  const usarDias = (doc, de, ate) => {
    let d = doc;
    for (let i = de; i <= ate; i++) d = marcarUso(d, 'João', dia(i));
    return d;
  };

  it('⚠️ quem parou depois do aparelho adiantado também sai com 60 dias de uso', () => {
    let doc = usarDias({}, 0, 9);
    doc = marcarUso(doc, 'João', FUTURO);     // um login num aparelho em 2028
    doc = marcarUso(doc, 'Maria', dia(10));   // o último dia dela, de verdade
    expect(ultimoUso(doc, 'Maria')).toBe(dia(10));
    doc = usarDias(doc, 11, 10 + DIAS_SEM_USO);
    expect(nomesParados(doc, ['Maria', 'João'])).toEqual(['Maria']);
  });

  it('⚠️ quem tinha a data do futuro ganha HOJE: continua na lista, com o prazo inteiro', () => {
    let doc = usarDias({}, 0, 70);
    doc = marcarUso(doc, 'Maria', FUTURO);    // Maria só entrou pelo aparelho adiantado
    const limpo = completarUso(doc, ['Maria', 'João'], dia(71)); // o app abriu num aparelho certo
    expect(lerUso(limpo).dias).not.toContain(FUTURO);
    expect(ultimoUso(limpo, 'Maria')).toBe(dia(71));
    expect(ultimoUso(limpo, 'João')).toBe(dia(70));              // a data certa não muda
    expect(diasSemEntrar(limpo, 'Maria')).toBe(0);
    expect(diasParaSair(limpo, 'Maria')).toBe(DIAS_SEM_USO);
    expect(nomesParados(limpo, ['Maria', 'João'])).toEqual([]);
  });

  it('documento já contaminado inteiro (a conta começou no aparelho adiantado) também se limpa', () => {
    const doc = { dias: [FUTURO, '2028-02-29'], nomes: { Maria: FUTURO, João: '2028-02-29' } };
    expect(completarUso(doc, ['Maria', 'João'], dia(20))).toEqual({ dias: [], nomes: { Maria: dia(20), João: dia(20) } });
    expect(marcarUso(doc, 'João', dia(20))).toEqual({ dias: [dia(20)], nomes: { Maria: dia(20), João: dia(20) } });
  });

  it('amanhã não é futuro (a folga do fuso), e sem data errada nada é gravado', () => {
    const doc = { dias: [dia(21), dia(20)], nomes: { Maria: dia(21), João: dia(21) } };
    expect(completarUso(doc, ['Maria', 'João'], dia(20))).toBe(doc);
    expect(marcarUso(doc, 'João', dia(20))).toBe(doc);
  });

  it('⚠️ aparelho que voltou para 2010 não limpa o documento: o errado é ele', () => {
    const doc = usarDias({}, 0, 70);
    expect(completarUso(doc, ['João'], '2010-01-01')).toBe(doc);
    expect(lerUso(marcarUso(doc, 'Maria', '2010-01-01')).dias).toEqual(lerUso(doc).dias);
  });

  it('o dia do uso sai da hora corrigida pelo desvio medido no servidor', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2028, 2, 1, 12, 0)); // o aparelho diz março de 2028
    const certo = new Date(2026, 11, 22, 12, 0);
    expect(diaDeUso(certo.getTime() - Date.now())).toBe('2026-12-22');
    expect(diaDeUso()).toBe('2028-03-01'); // sem medida, só resta o aparelho
  });
});
