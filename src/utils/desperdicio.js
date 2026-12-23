// =====================================================================
//  REGISTRO DE DESPERDÍCIO — regras puras (24/11/2026, pedido do dono)
//
//  O checklist de desperdício do Magurō (maguro-estoque/src/desperdicio),
//  dentro do Aurum Etiquetas, usando a MESMA base: os itens de Meus itens, a
//  equipe com a senha de 2 números e a Administração com a senha.
//  ⚠️ NÃO MEXE EM ESTOQUE: é o registro do que foi jogado fora — o mesmo
//  desenho do Magurō. Sem tela, sem banco: testado em
//  __tests__/desperdicio.test.js.
// =====================================================================
import { normalizarBusca } from './busca';
import { addDias, diasAte } from './datas';
import { fmtNum, fmtData, isoLocal } from './formatters';
import { gruposDoProduto } from './grupos';
import { normalizarUnidade } from './itens';

// ⚠️ GRAMAS (24/11/2026, pedido do dono, M66): o banco aceita kg, g e unid.
// ⚠️ MAS A JANELA SÓ TEM kg E unid (mesmo dia, pergunta do dono: "a grama
// ainda tem utilidade?"). Com o teclado da balança, os números tocados JÁ SÃO
// os gramas (1-0 = 0,010 kg = 10 g) — um botão "g" seria só mais um jeito de
// errar. O app mostra o peso no tamanho certo sozinho (fmtPeso): "10 g",
// "1,5 kg". O "g" continua valendo para os registros já feitos e para a voz
// ("10 gramas"), que a janela converte para kg.
export const UNIDADES_DESCARTE = ['kg', 'g', 'unid'];
export const UNIDADES_NA_JANELA = ['kg', 'unid'];

// os motivos que o Magurō usa; a casa muda na Administração → Desperdício
export const MOTIVOS_PADRAO = ['Vencido', 'Estragado', 'Queimado', 'Sobra de produção', 'Caiu no chão',
  'Fora do padrão', 'Devolução do cliente', 'Erro no pedido'];
export const MAX_MOTIVO = 40;

// ⚠️ MANHÃ E NOITE (decisão do dono, 24/11/2026, como no Magurō). O horário
// de cada um se ajusta na Administração → Desperdício.
export const TURNOS_PADRAO = [{ nome: 'Manhã', inicio: '05:00' }, { nome: 'Noite', inicio: '16:00' }];

const arred = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
// as somas em kg guardam 6 casas: 2,5 g são 0,0025 kg, e 3 casas perdiam isso
const arredKg = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
// o texto que compara nomes: sem acento, minúsculo, espaços juntos
// ⚠️ no Magurō isto era `/s+/` (sem a barra): trocava a LETRA "s" por espaço
const chaveDoNome = (s) => normalizarBusca(String(s ?? '').trim()).replace(/\s+/g, ' ');
const horaValida = (h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(h || ''));

/** Os motivos da casa (botões rápidos): os da Administração, ou os de sempre. */
export function motivosDaCasa(prefs) {
  const lista = Array.isArray(prefs?.motivosDescarte) ? prefs.motivosDescarte : null;
  if (!lista) return MOTIVOS_PADRAO;
  const vistos = new Set();
  return lista.map(m => String(m ?? '').trim().slice(0, MAX_MOTIVO))
    .filter(m => m && !vistos.has(chaveDoNome(m)) && vistos.add(chaveDoNome(m)));
}

/** Os turnos da casa, em ordem de início; inválido volta para o de sempre. */
export function turnosDaCasa(prefs) {
  const lista = Array.isArray(prefs?.turnosDescarte) ? prefs.turnosDescarte : null;
  const validos = (lista || [])
    .map(t => ({ nome: String(t?.nome ?? '').trim().slice(0, 20), inicio: String(t?.inicio ?? '') }))
    .filter(t => t.nome && horaValida(t.inicio));
  return (validos.length ? validos : TURNOS_PADRAO).slice().sort((a, b) => a.inicio.localeCompare(b.inicio));
}

const emOrdem = (turnos) => (turnos && turnos.length ? turnos : TURNOS_PADRAO).slice().sort((a, b) => a.inicio.localeCompare(b.inicio));

/**
 * O dia ('AAAA-MM-DD') e a hora ('HH:MM') EM RECIFE, como o banco grava o
 * registro. ⚠️ NÃO É O QUE O RELÓGIO DO APARELHO MOSTRA (22/12/2026): com o fuso
 * errado, o turno saía de uma hora e o banco gravava outra ("13:30 · Noite").
 * Aparelho que não conhece o fuso de Recife: vale a hora dele.
 */
export function relogioDeRecife(data) {
  const d = new Date(data);
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Recife', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(d).map(x => [x.type, x.value]));
    return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
  } catch {
    return { dia: isoLocal(d), hora: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
  }
}

/**
 * O turno de uma hora. ⚠️ ANTES DO PRIMEIRO TURNO DO DIA AINDA É O ÚLTIMO:
 * o descarte das 2 da manhã é do fechamento da noite, não da manhã.
 */
export function turnoDe(data, turnos = TURNOS_PADRAO) {
  const { hora } = relogioDeRecife(data);
  const ordem = emOrdem(turnos);
  let r = ordem[ordem.length - 1].nome;
  for (const t of ordem) if (hora >= t.inicio) r = t.nome;
  return r;
}

/**
 * O DIA DE TRABALHO de um registro, pela mesma régua do turnoDe: de 00:00 até o
 * primeiro turno da casa ainda é o dia ANTERIOR. ⚠️ 22/12/2026: o relatório
 * filtrava pelo calendário, e o fechamento das 00:40 de domingo saía da noite de
 * sábado e entrava na de domingo. A data que a tela mostra continua a de verdade.
 */
export function diaDeTrabalho({ dia, hora }, turnos = TURNOS_PADRAO) {
  return dia && horaValida(hora) && hora < emOrdem(turnos)[0].inicio ? addDias(dia, -1) : dia;
}

/** Só os registros dos dias de trabalho de `de` até `ate`. */
export const dosDiasDeTrabalho = (registros, { de, ate }, turnos = TURNOS_PADRAO) => (registros || []).filter(r => {
  const dia = diaDeTrabalho(r, turnos);
  return dia >= de && dia <= ate;
});

// o banco recusa período maior que este, para ler e para apagar (M65)
export const MAX_DIAS_DO_PERIODO = 400;

/** O que há de errado com o período escolhido ('' = nada). */
export function problemaDoPeriodo(de, ate) {
  if (!de || !ate) return 'Escolha as duas datas.';
  // o campo de data aceita ano de 5 dígitos, digitado por engano
  const dias = de.length === 10 && ate.length === 10 ? diasAte(ate, de) : -1;
  return dias >= 0 && dias <= MAX_DIAS_DO_PERIODO ? '' : `Período inválido (até ${MAX_DIAS_DO_PERIODO} dias).`;
}

/**
 * COMO APAGAR SÓ O QUE ESTÁ NA TELA. O banco apaga um período pelo CALENDÁRIO, e
 * a tela mostra dias de TRABALHO: do primeiro dia falta a madrugada (é da noite
 * anterior), e do dia seguinte ao último só entra a madrugada. Então o banco
 * apaga por dia inteiro só o meio do período; as pontas saem uma a uma.
 * ⚠️ HOJE também sai um a um: a cozinha pode estar registrando agora. E o dia em
 * que o banco tem algum registro fora da tela (`noBanco`: chegou depois, de um
 * aparelho que estava sem internet) nunca é apagado inteiro. No dia sem nada na
 * tela, ninguém mexe.
 * Devolve { faixas: [{ de, ate }], umPorUm: [registro] }.
 */
export function planoDeApagar(naTela, noBanco, { de, ate, hoje }) {
  const ids = new Set(naTela.map(r => r.id));
  const comOutros = new Set((noBanco || []).filter(r => !ids.has(r.id)).map(r => r.dia));
  const inteiros = new Set(naTela.map(r => r.dia).filter(d => d > de && d <= ate && d < hoje && !comOutros.has(d)));
  const faixas = [];
  for (const dia of [...inteiros].sort()) {
    const ultima = faixas[faixas.length - 1];
    if (ultima && addDias(ultima.ate, 1) === dia) ultima.ate = dia; // dias seguidos vão numa chamada só
    else faixas.push({ de: dia, ate: dia });
  }
  return { faixas, umPorUm: naTela.filter(r => !inteiros.has(r.dia)) };
}

/** A unidade de costume do item no descarte: unid, ou peso (kg) para todo o resto. */
export const unidadeDoItem = (p) => (normalizarUnidade(p?.unidade) === 'unid' ? 'unid' : 'kg');

/** Peso ou unidade? g e kg são peso (somam juntos); unid é à parte. */
export const tipoDaUnidade = (unidade) => (unidade === 'unid' ? 'unid' : 'kg');

/** A quantidade para as somas: g vira kg; unid fica como está. */
export const paraSomar = (quantidade, unidade) => (unidade === 'g' ? Number(quantidade) / 1000 : Number(quantidade)) || 0;

/** Um peso (em kg) no tamanho certo: abaixo de 1 kg em gramas ("250 g"), senão "1,5 kg". */
export const fmtPeso = (kg) => (Number(kg) > 0 && Number(kg) < 1 ? `${fmtNum(Number(kg) * 1000, 1)} g` : `${fmtNum(kg, 3)} kg`);

/** Uma quantidade registrada: "3 unid"; peso (kg ou g) no tamanho certo — "10 g", "1,5 kg". */
export const fmtQtd = (n, unidade) => (unidade === 'unid' ? `${fmtNum(n, 3)} unid` : fmtPeso(paraSomar(n, unidade)));

/** Uma soma do relatório: peso (`tipo` 'kg', em kg) ou unidades. */
export const fmtSoma = (total, tipo) => (tipo === 'unid' ? fmtQtd(total, 'unid') : fmtPeso(total));

/** Confere o registro antes de mandar (o banco confere de novo). */
export function conferirDescarte({ itemNome, quantidade, unidade, motivo }) {
  if (!String(itemNome || '').trim()) throw new Error('Falta o item.');
  if (!(arred(quantidade) > 0)) throw new Error('A quantidade precisa ser maior que zero.');
  if (arred(quantidade) > 100000) throw new Error('Quantidade grande demais.');
  if (!UNIDADES_DESCARTE.includes(unidade)) throw new Error('Unidade inválida.');
  if (!String(motivo || '').trim()) throw new Error('Falta o motivo do descarte.');
  return true;
}

/**
 * SOMA OS ITENS IGUAIS: "Salmão", "salmao " e "SALMÃO" são o mesmo item —
 * cadastrado ou digitado em "Item fora da lista". Item cadastrado que mudou
 * de nome usa o nome de HOJE (`itensAtuais`), então registros antigos e novos
 * somam juntos. Peso (kg e g, em kg) e unid nunca se somam.
 * Devolve [{ item, unidade: 'kg' | 'unid', total, vezes, foraDaLista, motivos: [{ motivo, total }] }], maior primeiro.
 */
export function somarPorItem(registros, itensAtuais = []) {
  const nomeAtual = new Map((itensAtuais || []).map(i => [i.id, i.nome]));
  const cadastrados = new Set((itensAtuais || []).map(i => chaveDoNome(i.nome)));
  const grupos = new Map();
  for (const r of registros || []) {
    const nome = String((r.item_id && nomeAtual.get(r.item_id)) || r.item_nome || '').trim();
    const tipo = tipoDaUnidade(r.unidade);
    const q = paraSomar(r.quantidade, r.unidade);
    const chave = `${chaveDoNome(nome)}|${tipo}`;
    let g = grupos.get(chave);
    if (!g) { g = { item: nome, cadastrado: false, unidade: tipo, total: 0, vezes: 0, porMotivo: new Map() }; grupos.set(chave, g); }
    // o nome do cadastro ganha do que foi digitado à mão ("Salmão", não "salmao")
    if (!g.cadastrado && r.item_id && nomeAtual.has(r.item_id)) { g.item = nome; g.cadastrado = true; }
    g.total = arredKg(g.total + q);
    g.vezes += 1;
    const m = String(r.motivo || '').trim();
    g.porMotivo.set(m, arredKg((g.porMotivo.get(m) || 0) + q));
  }
  return [...grupos.values()]
    .map(g => ({
      item: g.item, unidade: g.unidade, total: g.total, vezes: g.vezes,
      foraDaLista: !cadastrados.has(chaveDoNome(g.item)),
      motivos: [...g.porMotivo.entries()].map(([motivo, total]) => ({ motivo, total })).sort((a, b) => b.total - a.total),
    }))
    .sort((a, b) => (a.unidade === b.unidade ? 0 : a.unidade === 'kg' ? -1 : 1) || b.total - a.total || a.item.localeCompare(b.item, 'pt-BR'));
}

/** Soma por motivo (só peso, em kg — o que dá para comparar). */
export function somarPorMotivo(registros) {
  const m = new Map();
  for (const r of registros || []) {
    if (tipoDaUnidade(r.unidade) !== 'kg') continue;
    const k = String(r.motivo || '').trim();
    m.set(k, arredKg((m.get(k) || 0) + paraSomar(r.quantidade, r.unidade)));
  }
  return [...m.entries()].map(([motivo, total]) => ({ motivo, total })).sort((a, b) => b.total - a.total);
}

/** Totais do período: peso (em kg, com os gramas), unidades e quantos registros. */
export function totais(registros) {
  const l = registros || [];
  return {
    kg: arredKg(l.filter(r => tipoDaUnidade(r.unidade) === 'kg').reduce((s, r) => s + paraSomar(r.quantidade, r.unidade), 0)),
    unid: arred(l.filter(r => tipoDaUnidade(r.unidade) === 'unid').reduce((s, r) => s + Number(r.quantidade), 0)),
    registros: l.length,
  };
}

/**
 * Soma por GRUPO. O grupo é o PRINCIPAL do item cadastrado (o de hoje); item
 * digitado fora da lista acha o grupo pelo nome, se houver um item igual;
 * senão fica em "Sem grupo". Peso (em kg) e unid separados.
 */
export function somarPorGrupo(registros, itensAtuais = []) {
  const porId = new Map((itensAtuais || []).map(i => [i.id, i]));
  const porNome = new Map((itensAtuais || []).map(i => [chaveDoNome(i.nome), i]));
  const grupos = new Map();
  for (const r of registros || []) {
    const item = (r.item_id && porId.get(r.item_id)) || porNome.get(chaveDoNome(r.item_nome));
    const grupo = String(gruposDoProduto(item)[0] || '').trim() || 'Sem grupo';
    const tipo = tipoDaUnidade(r.unidade);
    const chave = `${chaveDoNome(grupo)}|${tipo}`;
    const g = grupos.get(chave) || { grupo, unidade: tipo, total: 0, vezes: 0 };
    g.total = arredKg(g.total + paraSomar(r.quantidade, r.unidade));
    g.vezes += 1;
    grupos.set(chave, g);
  }
  return [...grupos.values()].sort((a, b) => (a.unidade === b.unidade ? 0 : a.unidade === 'kg' ? -1 : 1) || b.total - a.total);
}

/**
 * Soma de quem registrou ou de cada turno: peso (em kg, com os gramas) e
 * unidades à parte, e quantas vezes.
 */
function somarPor(registros, chaveDe) {
  const m = new Map();
  for (const r of registros || []) {
    const [chave, nome] = chaveDe(r);
    const g = m.get(chave) || { nome, kg: 0, unid: 0, vezes: 0 };
    if (tipoDaUnidade(r.unidade) === 'unid') g.unid = arred(g.unid + Number(r.quantidade));
    else g.kg = arredKg(g.kg + paraSomar(r.quantidade, r.unidade));
    g.vezes += 1;
    m.set(chave, g);
  }
  return [...m.values()];
}

/**
 * POR TURNO (24/11/2026, pedido do dono: Manhã × Noite). Na ordem dos turnos
 * da casa; o turno que saiu da lista vem depois, e o registro sem turno em
 * "Sem turno". Devolve [{ turno, kg, unid, vezes }].
 */
export function somarPorTurno(registros, turnos = TURNOS_PADRAO) {
  const ordem = (turnos || []).map(t => chaveDoNome(t.nome));
  const pos = (nome) => { const i = ordem.indexOf(chaveDoNome(nome)); return i < 0 ? ordem.length : i; };
  return somarPor(registros, (r) => {
    const nome = String(r.turno || '').trim() || 'Sem turno';
    return [chaveDoNome(nome), nome];
  })
    .map(({ nome, ...resto }) => ({ turno: nome, ...resto }))
    .sort((a, b) => pos(a.turno) - pos(b.turno) || a.turno.localeCompare(b.turno, 'pt-BR'));
}

/**
 * POR PESSOA (24/11/2026, pedido do dono): quem registrou, quem mais descartou
 * (em peso) primeiro. Devolve [{ pessoa, kg, unid, vezes }].
 */
export function somarPorPessoa(registros) {
  return somarPor(registros, (r) => {
    const nome = String(r.responsavel || '').trim() || 'Sem responsável';
    return [chaveDoNome(nome), nome];
  })
    .map(({ nome, ...resto }) => ({ pessoa: nome, ...resto }))
    .sort((a, b) => b.kg - a.kg || b.unid - a.unid || a.pessoa.localeCompare(b.pessoa, 'pt-BR'));
}

/** "1,5 kg + 3 unid", "250 g", "3 unid". */
export function fmtPesoEUnid(kg, unid) {
  if (kg > 0 && unid > 0) return `${fmtPeso(kg)} + ${fmtQtd(unid, 'unid')}`;
  return unid > 0 ? fmtQtd(unid, 'unid') : fmtPeso(kg);
}

/** O registro é de um item que não está na lista hoje? */
export function registroForaDaLista(registro, itensAtuais = []) {
  if (registro.item_id && (itensAtuais || []).some(i => i.id === registro.item_id)) return false;
  const n = chaveDoNome(registro.item_nome);
  return !(itensAtuais || []).some(i => chaveDoNome(i.nome) === n);
}

/** O nome do item HOJE (quem mudou de nome em Meus itens), ou o que foi registrado. */
export const nomeDeHoje = (registro, itensAtuais = []) =>
  (registro.item_id && (itensAtuais || []).find(i => i.id === registro.item_id)?.nome) || registro.item_nome;

/**
 * O item de um registro corrigido: { item_id, item_nome }. ⚠️ O VÍNCULO FICA
 * (22/12/2026): corrigir só a quantidade de um item que tinha mudado de nome o
 * desligava do cadastro — ele somava à parte, em "Sem grupo", e o relatório
 * mandava cadastrar de novo. Nome trocado de verdade: procura entre TODOS os
 * itens, sem acento; com dois iguais, o ativo.
 */
export function itemDaCorrecao(registro, nome, itensAtuais = []) {
  const itens = itensAtuais || [];
  const digitado = String(nome || '').trim();
  const chave = chaveDoNome(digitado);
  const doRegistro = registro.item_id ? itens.find(i => i.id === registro.item_id) : null;
  const iguais = itens.filter(i => chaveDoNome(i.nome) === chave);
  const item = iguais.find(i => i === doRegistro) || iguais.find(i => i.ativo) || iguais[0];
  if (item) return { item_id: item.id, item_nome: item.nome };
  // o nome que está no registro: continua sendo o mesmo item. Se ele já saiu do
  // cadastro, vale o que foi escrito (dá para acertar o acento)
  if (registro.item_id && chave === chaveDoNome(registro.item_nome)) {
    return { item_id: registro.item_id, item_nome: doRegistro?.nome || digitado };
  }
  return { item_id: null, item_nome: digitado };
}

/** Os itens registrados fora da lista, somados — para a Administração cadastrar. */
export const itensForaDaLista = (registros, itensAtuais = []) => somarPorItem(registros, itensAtuais).filter(g => g.foraDaLista);

/** "Frango · 1,5 kg · Vencido" — como a pessoa registrou, antes da correção. */
export const resumoRegistro = (o) => (o ? `${o.item_nome} · ${fmtQtd(o.quantidade, o.unidade)} · ${o.motivo}` : '');

/**
 * O que mudou depois de registrado (M66): "Alterado na hora" (quem registrou,
 * logo depois, no mesmo aparelho) e/ou "Corrigido" (a Administração).
 * Vazio quando ficou como foi registrado.
 */
export function mudancaDoRegistro(r) {
  if (r?.alterado_em && r?.editado_em) return 'Alterado na hora e corrigido';
  if (r?.alterado_em) return 'Alterado na hora';
  return r?.editado_em ? 'Corrigido' : '';
}

/**
 * As abas da planilha (xlsx): soma por item, por grupo, por turno, por pessoa,
 * por motivo e um por um. ⚠️ AS SOMAS SÃO NÚMERO EM kg (gramas convertidos)
 * ou em unid, com a unidade ao lado — dá para somar no Excel. No "Um por um"
 * fica a quantidade como foi registrada e, ao lado, o peso em kg.
 * `turnos`: os da casa, para a ordem da aba "Por turno".
 */
export function planilhaDoDesperdicio(registros, itensAtuais, periodo, turnos = TURNOS_PADRAO) {
  const titulo = periodo.de === periodo.ate ? fmtData(periodo.de) : `${fmtData(periodo.de)} a ${fmtData(periodo.ate)}`;
  const mudou = (r) => {
    const m = mudancaDoRegistro(r);
    return m && r.original ? `${m} (antes: ${resumoRegistro(r.original)})` : m;
  };
  return [
    ['Soma por item', [['Desperdício', titulo], [],
      ['Item', 'Total', 'Unidade', 'Vezes', 'Motivos'],
      ...somarPorItem(registros, itensAtuais).map(g => [g.item, g.total, g.unidade, g.vezes,
        g.motivos.map(m => `${m.motivo} (${fmtSoma(m.total, g.unidade)})`).join(', ')])]],
    ['Por grupo', [['Grupo', 'Total', 'Unidade', 'Vezes'],
      ...somarPorGrupo(registros, itensAtuais).map(g => [g.grupo, g.total, g.unidade, g.vezes])]],
    ['Por turno', [['Turno', 'Peso (kg)', 'Unidades', 'Vezes'],
      ...somarPorTurno(registros, turnos).map(t => [t.turno, t.kg, t.unid, t.vezes])]],
    ['Por pessoa', [['Pessoa', 'Peso (kg)', 'Unidades', 'Vezes'],
      ...somarPorPessoa(registros).map(p => [p.pessoa, p.kg, p.unid, p.vezes])]],
    ['Por motivo', [['Motivo', 'Total (kg)'], ...somarPorMotivo(registros).map(m => [m.motivo, m.total])]],
    ['Um por um', [['Data', 'Hora', 'Turno', 'Item', 'Quantidade', 'Unidade', 'Peso (kg)', 'Motivo', 'Responsável', 'Mudou depois'],
      ...(registros || []).map(r => [fmtData(r.dia), r.hora, r.turno, r.item_nome, Number(r.quantidade), r.unidade,
        tipoDaUnidade(r.unidade) === 'kg' ? arredKg(paraSomar(r.quantidade, r.unidade)) : '',
        r.motivo, r.responsavel, mudou(r)])]],
  ];
}
