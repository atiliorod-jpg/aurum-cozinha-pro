// @vitest-environment jsdom
// =====================================================================
//  O RELATÓRIO DE DESPERDÍCIO NA TELA (auditoria de 22/12/2026)
//
//  A tela de verdade sobre um banco de mentira que imita as funções da M65:
//  filtra pelo CALENDÁRIO de Recife, recusa mais de 400 dias, devolve
//  no máximo 20.000 registros por chamada e 1.000 linhas por resposta. Aqui: o
//  dia de trabalho, apagar só o que está na tela, a resposta presa ao período
//  e o item que mudou de nome. As regras puras estão em
//  src/utils/__tests__/desperdicio2212.test.js.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const banco = vi.hoisted(() => ({
  linhas: [],
  chamadas: [],
  segurar: null, // (fn, args) => promessa: a resposta só sai quando o teste deixar
  falhar: null,  // (fn, args) => mensagem do erro
}));
vi.mock('../../lib/supabase', () => {
  const MAX_POR_RESPOSTA = 1000;
  // comparação direta: são milhares de linhas a cada página, e o localeCompare levava 4 s
  const maisNovo = (x, y) => (x.quando < y.quando ? 1 : x.quando > y.quando ? -1 : 0);
  const executar = (fn, a, [de, ate]) => {
    if (fn === 'apagar_descartes') {
      const antes = banco.linhas.length;
      banco.linhas = banco.linhas.filter(l => !a.p_ids.includes(l.id));
      return { data: antes - banco.linhas.length, error: null };
    }
    if (fn === 'descartes_do_periodo') {
      const dias = (Date.parse(a.p_ate) - Date.parse(a.p_de)) / 86_400_000;
      if (!(dias >= 0 && dias <= 400)) return { data: null, error: { message: 'Período inválido (até 400 dias).' } };
      const todas = banco.linhas.filter(l => l.dia >= a.p_de && l.dia <= a.p_ate).sort(maisNovo).slice(0, 20000);
      return { data: todas.slice(de, Math.min(ate + 1, de + MAX_POR_RESPOSTA)).map(l => ({ ...l })), error: null };
    }
    const l = banco.linhas.find(x => x.id === a.p_id);
    if (fn === 'apagar_descarte') { banco.linhas = banco.linhas.filter(x => x !== l); return { data: !!l, error: null }; }
    if (fn === 'corrigir_descarte') {
      Object.assign(l, { item_id: a.p_item_id, item_nome: a.p_item_nome, quantidade: a.p_quantidade, unidade: a.p_unidade, motivo: a.p_motivo, editado_em: 'sim' });
      return { data: true, error: null };
    }
    return { data: null, error: { message: `função desconhecida: ${fn}` } };
  };
  const rpc = (fn, args) => {
    let faixa = [0, MAX_POR_RESPOSTA - 1];
    const responder = async () => {
      banco.chamadas.push({ fn, args });
      await banco.segurar?.(fn, args);
      const erro = banco.falhar?.(fn, args);
      return erro ? { data: null, error: { message: erro } } : executar(fn, args, faixa);
    };
    const consulta = {
      range: (de, ate) => { faixa = [de, ate]; return consulta; },
      then: (ok, nok) => responder().then(ok, nok),
    };
    return consulta;
  };
  return { supabase: { rpc } };
});

const casa = vi.hoisted(() => ({}));
vi.mock('../../store/AppContext', () => ({ useApp: () => ({ produtos: casa.produtos, prefs: casa.prefs }) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => casa.auth }));
vi.mock('../../store/UIContext', () => ({ useUI: () => ({ toast: casa.toast, confirm: casa.confirm }) }));
vi.mock('../../components/Layout', () => ({ default: ({ titulo, children }) => <main><h1>{titulo}</h1>{children}</main> }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('xlsx', () => ({
  utils: {
    book_new: () => ({ abas: {} }),
    aoa_to_sheet: (linhas) => linhas,
    book_append_sheet: (wb, aba, nome) => { wb.abas[nome] = aba; },
  },
  writeFile: (wb, arquivo) => casa.planilha(wb.abas, arquivo),
}));

import RelatorioDesperdicio from '../RelatorioDesperdicio';
import { listarDescartes } from '../../lib/descartes';
import { periodoDeAntes } from '../../utils/desperdicio';

// máquina ocupada não é defeito: aqui se mede o comportamento, não a pressa
vi.setConfig({ testTimeout: 30_000 });

// o relógio do aparelho, em hora de Recife (UTC-3, sem horário de verão)
const emRecife = (dia, hora) => new Date(`${dia}T${hora}:00-03:00`);
const agora = (dia, hora) => vi.setSystemTime(emRecife(dia, hora));

let conta = 0;
/** Um registro no banco, com o dia e a hora que ele calcula. */
function registrar(dia, hora, item_nome, mais = {}) {
  const l = {
    id: `d${(conta += 1)}`, quando: emRecife(dia, hora).toISOString(), dia, hora,
    turno: hora >= '05:00' && hora < '16:00' ? 'Manhã' : 'Noite',
    item_id: null, item_nome, quantidade: 1, unidade: 'kg', motivo: 'Vencido', responsavel: 'Maria',
    editado_em: null, alterado_em: null, original: null, ...mais,
  };
  banco.linhas.push(l);
  return l;
}
const noBanco = () => banco.linhas.map(l => l.item_nome).sort();

const botao = (nome) => screen.getByRole('button', { name: nome });
const linhas = () => [...[...document.querySelectorAll('main ul')].at(-1).querySelectorAll('li')];
/** Os itens da lista "Um por um", na ordem da tela. */
const naTela = () => linhas().map(li => li.querySelector('p')?.textContent.split(' · ')[0]).filter(Boolean);
const mostra = (itens) => waitFor(() => expect(naTela()).toEqual(itens));
const numeroDe = (rotulo) => screen.getByText(rotulo).nextSibling.textContent;
const datas = () => [screen.getByLabelText('De').value, screen.getByLabelText('até').value];

/** Abre o relatório já no "Um por um". */
async function abrir() {
  const u = userEvent.setup();
  render(<RelatorioDesperdicio />);
  await u.click(botao('Um por um'));
  return u;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  agora('2026-12-22', '12:00');
  localStorage.clear();
  Object.assign(banco, { linhas: [], chamadas: [], segurar: null, falhar: null });
  Object.assign(casa, {
    produtos: [], prefs: {},
    auth: { sessao: { usuarioId: 'u1', produto: 'etiquetas' }, impersonando: null, confirmacao: { confirmadoEm: 1, desvioMs: 0 } },
    toast: vi.fn(), confirm: vi.fn(async () => true), planilha: vi.fn(),
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('o dia de trabalho', () => {
  // a noite de domingo (20/12) fechou às 00:30 de segunda
  const noiteDeDomingo = () => {
    registrar('2026-12-19', '20:00', 'Lula');
    registrar('2026-12-20', '00:20', 'Picanha', { quantidade: 4 });  // fechamento de sábado
    registrar('2026-12-20', '10:00', 'Arroz');
    registrar('2026-12-20', '21:00', 'Frango', { quantidade: 2 });
    registrar('2026-12-21', '00:30', 'Salmão', { quantidade: 0.5 }); // fechamento de domingo
  };

  it('⚠️ às 00:40 o "Hoje" ainda é a noite em curso, inteira', async () => {
    noiteDeDomingo();
    agora('2026-12-21', '00:40');
    const u = await abrir();
    await mostra(['Salmão', 'Frango', 'Arroz']);
    expect(datas()).toEqual(['2026-12-20', '2026-12-20']);
    expect(numeroDe('Total descartado')).toBe('3,5 kg');
    expect(numeroDe('Registros')).toBe('3');
    // o que se registrou depois da meia-noite também já aparece para cadastrar
    expect(screen.getByRole('region', { name: 'Registrados fora da lista' }).textContent).toContain('Salmão');
    // o "Ontem" é o sábado, com o fechamento dele
    await u.click(botao('Ontem'));
    await mostra(['Picanha', 'Lula']);
    expect(datas()).toEqual(['2026-12-19', '2026-12-19']);
  });

  it('no dia seguinte a noite continua inteira, e a data de cada linha é a de verdade', async () => {
    noiteDeDomingo();
    registrar('2026-12-21', '09:00', 'Couve');
    agora('2026-12-21', '10:00');
    const u = await abrir();
    await mostra(['Couve']);
    await u.click(botao('Ontem'));
    await mostra(['Salmão', 'Frango', 'Arroz']);
    expect(linhas()[0].textContent).toContain('21/12/2026 00:30 · Noite de 20/12 · Vencido · Maria');
    expect(linhas()[1].textContent).toContain('20/12/2026 21:00 · Noite · Vencido');
    // por turno: a Noite soma o fechamento dela
    await u.click(botao('Por turno'));
    expect(linhas().map(l => l.textContent)).toEqual(['Manhã · 1×1 kg', 'Noite · 2×2,5 kg']);
  });

  it('a planilha sai com os mesmos registros e com o nome do período', async () => {
    noiteDeDomingo();
    agora('2026-12-21', '00:40');
    const u = await abrir();
    await mostra(['Salmão', 'Frango', 'Arroz']);
    await u.click(botao('Baixar planilha'));
    await waitFor(() => expect(casa.planilha).toHaveBeenCalled());
    const [abas, arquivo] = casa.planilha.mock.calls[0];
    expect(arquivo).toBe('desperdicio_2026-12-20_a_2026-12-20.xlsx');
    expect(abas['Um por um'].slice(1).map(l => l.slice(0, 5))).toEqual([
      ['21/12/2026', '00:30', 'Noite', '20/12/2026', 'Salmão'], ['20/12/2026', '21:00', 'Noite', '20/12/2026', 'Frango'],
      ['20/12/2026', '10:00', 'Manhã', '20/12/2026', 'Arroz'],
    ]);
    expect(abas['Por turno'].slice(1)).toEqual([['Manhã', 1, 0, 1], ['Noite', 2.5, 0, 2]]);
  });

  it('na virada do mês, "Este mês" às 00:40 do dia 1º ainda é o mês que está fechando', async () => {
    registrar('2026-12-01', '00:30', 'Do mês passado');
    registrar('2026-12-15', '12:00', 'Do mês');
    registrar('2027-01-01', '00:30', 'Réveillon');
    agora('2027-01-01', '00:40');
    const u = await abrir();
    await u.click(botao('Este mês'));
    await mostra(['Réveillon', 'Do mês']);
    expect(datas()).toEqual(['2026-12-01', '2026-12-31']);
  });

  it('casa que abre às 3h: o dia dela começa no turno dela', async () => {
    casa.prefs = { turnosDescarte: [{ nome: 'Pães', inicio: '03:00' }, { nome: 'Tarde', inicio: '13:00' }] };
    registrar('2026-12-22', '02:00', 'Fechamento');
    registrar('2026-12-22', '03:30', 'Massa');
    agora('2026-12-22', '04:00');
    const u = await abrir();
    await mostra(['Massa']);
    await u.click(botao('Ontem'));
    await mostra(['Fechamento']);
  });

  it('⚠️ aparelho com o relógio em 2028, ou com outro fuso: o "Hoje" é o do servidor', async () => {
    registrar('2026-12-22', '11:00', 'Arroz');
    vi.setSystemTime(emRecife('2028-03-01', '12:00'));
    casa.auth.confirmacao.desvioMs = emRecife('2026-12-22', '12:00') - emRecife('2028-03-01', '12:00');
    await abrir();
    await mostra(['Arroz']);
    expect(datas()).toEqual(['2026-12-22', '2026-12-22']);
    cleanup();
    // 22h de Recife em Tóquio já são 10h do dia seguinte
    casa.auth.confirmacao.desvioMs = 0;
    const FUSO = Intl.DateTimeFormat().resolvedOptions().timeZone;
    vi.stubEnv('TZ', 'Asia/Tokyo');
    try {
      agora('2026-12-22', '22:00');
      await abrir();
      await mostra(['Arroz']);
      expect(datas()).toEqual(['2026-12-22', '2026-12-22']);
    } finally { vi.stubEnv('TZ', FUSO); }
  });
});

describe('"Apagar todos deste período" apaga só o que está na tela', () => {
  const seteDias = () => {
    registrar('2026-12-16', '00:30', 'Fechamento do dia 15'); // não é destes 7 dias
    registrar('2026-12-16', '12:00', 'A');
    registrar('2026-12-17', '12:00', 'B');
    registrar('2026-12-18', '00:40', 'C');
    registrar('2026-12-18', '12:00', 'D');
    registrar('2026-12-21', '20:00', 'E');
    registrar('2026-12-22', '00:40', 'F');
    registrar('2026-12-22', '09:00', 'G');
  };

  it('⚠️ 7 dias: fica no banco o fechamento que não está na tela', async () => {
    seteDias();
    const u = await abrir();
    await u.click(botao('7 dias'));
    await mostra(['G', 'F', 'E', 'D', 'C', 'B', 'A']);
    await u.click(botao('Apagar todos deste período'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalledWith('7 registros apagados.', 'sucesso'));
    expect(casa.confirm.mock.calls[0][0].mensagem).toContain('Os 7 registros de 16/12/2026 a 22/12/2026 somem de vez');
    expect(noBanco()).toEqual(['Fechamento do dia 15']);
    await waitFor(() => expect(screen.getByText('Nenhum descarte neste período.')).toBeTruthy());
  });

  it('⚠️ ontem: sai a noite inteira, com a madrugada; o dia de hoje e o fechamento de anteontem ficam', async () => {
    registrar('2026-12-21', '00:20', 'Fechamento de anteontem');
    registrar('2026-12-21', '20:00', 'Frango');
    registrar('2026-12-22', '00:40', 'Salmão');
    registrar('2026-12-22', '09:00', 'De hoje');
    const u = await abrir();
    await u.click(botao('Ontem'));
    await mostra(['Salmão', 'Frango']);
    await u.click(botao('Apagar todos deste período'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalledWith('2 registros apagados.', 'sucesso'));
    expect(casa.confirm.mock.calls[0][0].mensagem).toContain('Os 2 registros de 21/12/2026, com a madrugada seguinte, somem de vez');
    expect(noBanco()).toEqual(['De hoje', 'Fechamento de anteontem']);
  });

  it('⚠️ o que chegou depois de a tela abrir (aparelho que estava sem internet) não sai junto', async () => {
    for (const [dia, nome] of [['2026-12-16', 'A'], ['2026-12-17', 'B'], ['2026-12-18', 'C'], ['2026-12-21', 'D']]) registrar(dia, '12:00', nome);
    registrar('2026-12-22', '09:00', 'E');
    const u = await abrir();
    await u.click(botao('7 dias'));
    await mostra(['E', 'D', 'C', 'B', 'A']);
    registrar('2026-12-17', '21:00', 'Chegou depois');       // num dia do meio
    registrar('2026-12-19', '21:00', 'Chegou num dia vazio');
    registrar('2026-12-22', '11:59', 'Chegou agora');        // hoje
    await u.click(botao('Apagar todos deste período'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalled());
    expect(noBanco()).toEqual(['Chegou agora', 'Chegou depois', 'Chegou num dia vazio']);
    expect(casa.toast).toHaveBeenCalledWith('5 registros apagados.', 'sucesso');
    // e a tela se recarrega com o que ficou
    await mostra(['Chegou agora', 'Chegou num dia vazio', 'Chegou depois']);
  });

  it('enquanto apaga, o botão diz e não aceita outro toque', async () => {
    registrar('2026-12-22', '09:00', 'A');
    registrar('2026-12-22', '10:00', 'B');
    const u = await abrir();
    await mostra(['B', 'A']);
    let soltar;
    const espera = new Promise(r => { soltar = r; });
    banco.segurar = (fn) => (fn.startsWith('apagar_') ? espera : null);
    await u.click(botao('Apagar todos deste período'));
    expect((await screen.findByRole('button', { name: 'Apagando…' })).disabled).toBe(true);
    soltar();
    await waitFor(() => expect(casa.toast).toHaveBeenCalledWith('2 registros apagados.', 'sucesso'));
    expect(noBanco()).toEqual([]);
  });

  it('⚠️ se uma parte falha, diz quantos saíram e recarrega', async () => {
    // vão de 500 em 500: a internet cai na segunda parte
    for (let i = 0; i < 502; i++) registrar('2026-12-22', `09:${String(i % 60).padStart(2, '0')}`, 'Arroz');
    let vez = 0;
    banco.falhar = (fn) => (fn === 'apagar_descartes' && (vez += 1) === 2 ? 'TypeError: Failed to fetch' : '');
    const u = await abrir();
    await waitFor(() => expect(botao('Apagar todos deste período').disabled).toBe(false));
    await u.click(botao('Apagar todos deste período'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalled());
    expect(casa.toast.mock.calls[0].slice(0, 2)).toEqual(['Apagados: 500 de 502. Sem internet para apagar.', 'erro']);
    expect(noBanco()).toEqual(['Arroz', 'Arroz']);
    await mostra(['Arroz', 'Arroz']);
    expect(botao('Apagar todos deste período').disabled).toBe(false); // dá para tentar de novo
  });

  it('⚠️ mudou de ideia: nada sai; um registro só, a frase é no singular', async () => {
    registrar('2026-12-22', '09:00', 'Arroz');
    casa.confirm = vi.fn(async () => false);
    const u = await abrir();
    await mostra(['Arroz']);
    await u.click(botao('Apagar todos deste período'));
    await waitFor(() => expect(casa.confirm).toHaveBeenCalled());
    expect(casa.confirm.mock.calls[0][0].mensagem).toContain('O registro de 22/12/2026 some de vez');
    expect(noBanco()).toEqual(['Arroz']);
    expect(casa.toast).not.toHaveBeenCalled();
  });

  it('na demonstração também: só o que está na tela', async () => {
    casa.auth.sessao = { demo: true, produto: 'etiquetas' };
    const [antes, daNoite, deHoje] = [registrar('2026-12-21', '00:20', 'Antes'), registrar('2026-12-22', '00:40', 'Da noite'), registrar('2026-12-22', '09:00', 'De hoje')];
    localStorage.setItem('pe::demo::descartes', JSON.stringify([deHoje, daNoite, antes]));
    const u = await abrir();
    await mostra(['De hoje']);
    await u.click(botao('Ontem'));
    await mostra(['Da noite']);
    await u.click(botao('Apagar todos deste período'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalledWith('1 registro apagado.', 'sucesso'));
    expect(JSON.parse(localStorage.getItem('pe::demo::descartes')).map(l => l.item_nome)).toEqual(['De hoje', 'Antes']);
    expect(banco.chamadas).toEqual([]);
  });
});

describe('a resposta fica presa ao período que a pediu', () => {
  it('⚠️ enquanto o período novo carrega, nada do anterior aparece e não dá para imprimir, baixar nem apagar', async () => {
    registrar('2026-12-10', '12:00', 'Do mês');
    registrar('2026-12-22', '09:00', 'De hoje');
    const u = await abrir();
    await mostra(['De hoje']);
    await u.click(botao('Este mês'));
    await mostra(['De hoje', 'Do mês']);
    for (const b of ['Imprimir', 'Baixar planilha', 'Apagar todos deste período']) expect([b, botao(b).disabled]).toEqual([b, false]);

    let soltar;
    const espera = new Promise(r => { soltar = r; });
    banco.segurar = (fn) => (fn === 'descartes_do_periodo' ? espera : null);
    await u.click(botao('Hoje'));
    expect(naTela()).toEqual([]);
    expect(screen.getByText('Carregando…')).toBeTruthy();
    expect(numeroDe('Registros')).toBe('…');
    for (const b of ['Imprimir', 'Baixar planilha', 'Apagar todos deste período']) expect([b, botao(b).disabled]).toEqual([b, true]);

    soltar();
    await mostra(['De hoje']);
    for (const b of ['Imprimir', 'Baixar planilha', 'Apagar todos deste período']) expect([b, botao(b).disabled]).toEqual([b, false]);
  });

  it('⚠️ recarregando o mesmo período (apagou um), a lista fica, mas nada é impresso, baixado nem apagado antes de ela chegar', async () => {
    registrar('2026-12-22', '09:00', 'A');
    registrar('2026-12-22', '10:00', 'B');
    const u = await abrir();
    await mostra(['B', 'A']);
    let soltar;
    const espera = new Promise(r => { soltar = r; });
    banco.segurar = (fn) => (fn === 'descartes_do_periodo' ? espera : null);
    await u.click(botao('Apagar o registro de B'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalledWith('Registro apagado.', 'sucesso'));
    for (const b of ['Imprimir', 'Baixar planilha', 'Apagar todos deste período']) expect([b, botao(b).disabled]).toEqual([b, true]);
    expect(screen.queryByText('Carregando…')).toBeNull();
    soltar();
    await mostra(['A']);
    for (const b of ['Imprimir', 'Baixar planilha', 'Apagar todos deste período']) expect([b, botao(b).disabled]).toEqual([b, false]);
  });

  it('a resposta atrasada do período anterior não entra no lugar da nova', async () => {
    registrar('2026-12-10', '12:00', 'Do mês');
    registrar('2026-12-22', '09:00', 'De hoje');
    const u = await abrir();
    await mostra(['De hoje']);
    let soltar;
    const espera = new Promise(r => { soltar = r; });
    banco.segurar = (fn, a) => (a.p_de === '2026-12-01' ? espera : null);
    await u.click(botao('Este mês'));
    await u.click(botao('Hoje'));
    await mostra(['De hoje']);
    soltar();
    await new Promise(r => { setTimeout(r, 20); });
    expect(naTela()).toEqual(['De hoje']);
  });

  it('sem internet no período novo: o aviso, e nenhum registro do anterior', async () => {
    registrar('2026-12-22', '09:00', 'De hoje');
    const u = await abrir();
    await mostra(['De hoje']);
    banco.falhar = () => 'TypeError: Failed to fetch';
    await u.click(botao('Ontem'));
    await waitFor(() => expect(screen.getByText('Sem internet para ver os registros.')).toBeTruthy());
    expect(naTela()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Apagar todos deste período' })).toBeNull();
    expect(botao('Baixar planilha').disabled).toBe(true);
  });
});

describe('a leitura do período', () => {
  it('⚠️ mais de 1.000 registros: vêm todos, em páginas (o Supabase corta em 1.000 por resposta)', async () => {
    for (let i = 0; i < 1250; i++) registrar(`2026-12-${String(1 + (i % 20)).padStart(2, '0')}`, `12:${String(i % 60).padStart(2, '0')}`, 'Arroz');
    const u = userEvent.setup();
    render(<RelatorioDesperdicio />);
    await u.click(botao('Este mês'));
    await waitFor(() => expect(numeroDe('Registros')).toBe('1250'));
    expect(numeroDe('Total descartado')).toBe('1250 kg');
    await u.click(botao('Apagar todos deste período'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalledWith('1250 registros apagados.', 'sucesso'));
    expect(noBanco()).toEqual([]);
  });

  it('exatamente 400 dias, o máximo: o dia a mais da madrugada não passa do limite do banco', async () => {
    registrar('2025-11-17', '12:00', 'O mais velho');
    registrar('2026-12-22', '00:40', 'Da última noite');
    const u = await abrir();
    fireEvent.change(screen.getByLabelText('De'), { target: { value: '2025-11-16' } });
    fireEvent.change(screen.getByLabelText('até'), { target: { value: '2026-12-21' } });
    await mostra(['Da última noite', 'O mais velho']);
    expect(screen.queryByText(/Período inválido/)).toBeNull();
    // um dia a mais já não: a tela diz, e nem pergunta ao banco
    const antes = banco.chamadas.length;
    fireEvent.change(screen.getByLabelText('De'), { target: { value: '2025-11-15' } });
    await waitFor(() => expect(screen.getByText('Período inválido (até 400 dias).')).toBeTruthy());
    expect(naTela()).toEqual([]);
    expect(banco.chamadas.length).toBe(antes);
    await u.click(botao('Hoje'));
    await waitFor(() => expect(screen.queryByText(/Período inválido/)).toBeNull());
  });

  it('mais de 20.000 registros (o teto de cada chamada): continua do dia em que ela parou', async () => {
    const DIAS = 21;
    for (let d = 1; d <= DIAS; d++) {
      for (let i = 0; i < 1000; i++) registrar(`2026-12-${String(d).padStart(2, '0')}`, `${String(8 + (i % 10)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, 'Arroz');
    }
    const todos = await listarDescartes({ demo: false }, '2026-12-01', '2026-12-22');
    expect(todos).toHaveLength(DIAS * 1000);
    expect(new Set(todos.map(l => l.id)).size).toBe(DIAS * 1000);
    expect(todos.every((l, i) => !i || l.quando <= todos[i - 1].quando)).toBe(true);
  });

  it('modo suporte: pede sempre os registros da conta atendida, e não mexe em nada', async () => {
    registrar('2026-12-22', '09:00', 'Arroz');
    casa.auth.impersonando = { restauranteId: 'r9', produto: 'etiquetas' };
    await abrir();
    await mostra(['Arroz']);
    expect(banco.chamadas.map(c => c.args.p_restaurante)).toEqual(banco.chamadas.map(() => 'r9'));
    expect(screen.queryByRole('button', { name: 'Apagar todos deste período' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Corrigir o registro/ })).toBeNull();
  });
});

describe('corrigir um registro de item que mudou de nome', () => {
  beforeEach(() => {
    casa.produtos = [
      { id: 'shari', nome: 'Shari', ativo: true, grupos: ['ARROZ'] },
      { id: 'salmao', nome: 'Salmão', ativo: true, grupos: ['PEIXES'] },
      { id: 'parado', nome: 'Pão italiano', ativo: false, grupos: ['PÃES'] },
    ];
    // registrado quando o item ainda se chamava "Arroz de sushi"
    registrar('2026-12-22', '09:00', 'Arroz de sushi', { item_id: 'shari' });
  });
  const corrigir = async (u) => {
    await u.click(await screen.findByRole('button', { name: 'Corrigir o registro de Arroz de sushi' }));
    return within(screen.getByRole('dialog')).getByLabelText('Item');
  };

  it('⚠️ abre com o nome de hoje, e salvar não desliga o registro do item', async () => {
    const u = await abrir();
    expect((await corrigir(u)).value).toBe('Shari');
    await u.click(botao('Salvar correção'));
    await waitFor(() => expect(casa.toast).toHaveBeenCalledWith('Registro corrigido.', 'sucesso'));
    expect(banco.linhas[0]).toMatchObject({ item_id: 'shari', item_nome: 'Shari', quantidade: 1 });
    // continua no grupo dele, e o relatório não manda cadastrar de novo
    await u.click(botao('Por grupo'));
    await waitFor(() => expect(linhas()[0].textContent).toContain('ARROZ'));
    expect(screen.queryByText('Registrados fora da lista')).toBeNull();
  });

  it('⚠️ trocar o item: acha sem acento, e também o que está desativado', async () => {
    const u = await abrir();
    let campo = await corrigir(u);
    await u.clear(campo);
    await u.type(campo, 'salmao');
    await u.click(botao('Salvar correção'));
    await waitFor(() => expect(banco.linhas[0]).toMatchObject({ item_id: 'salmao', item_nome: 'Salmão' }));
    await u.click(await screen.findByRole('button', { name: 'Corrigir o registro de Salmão' }));
    campo = within(screen.getByRole('dialog')).getByLabelText('Item');
    await u.clear(campo);
    await u.type(campo, 'pao italiano');
    await u.click(botao('Salvar correção'));
    await waitFor(() => expect(banco.linhas[0]).toMatchObject({ item_id: 'parado', item_nome: 'Pão italiano' }));
  });
});

describe('comparar e somar o que é por unidade (31/12/2026)', () => {
  it('o período de antes tem os mesmos dias, logo antes', () => {
    expect(periodoDeAntes('2026-12-22', '2026-12-22', 'hoje')).toEqual({ de: '2026-12-21', ate: '2026-12-21', nome: 'ontem' });
    expect(periodoDeAntes('2026-12-16', '2026-12-22', '7')).toEqual({ de: '2026-12-09', ate: '2026-12-15', nome: 'nos 7 dias antes' });
    expect(periodoDeAntes('2026-12-01', '2026-12-22', 'mes')).toEqual({ de: '2026-11-01', ate: '2026-11-22', nome: 'mesmos dias do mês passado' });
    // 31 de março contra fevereiro, e janeiro contra dezembro do outro ano
    expect(periodoDeAntes('2026-03-01', '2026-03-31', 'mes')).toMatchObject({ de: '2026-02-01', ate: '2026-02-28' });
    expect(periodoDeAntes('2027-01-01', '2027-01-05', 'mes')).toMatchObject({ de: '2026-12-01', ate: '2026-12-05' });
    expect(periodoDeAntes('2026-12-10', '2026-12-10').nome).toBe('no dia anterior');
  });

  it('o cartão do total mostra o período de antes, sem misturar os dois', async () => {
    registrar('2026-12-22', '10:00', 'Arroz', { quantidade: 2 });
    registrar('2026-12-14', '10:00', 'Frango', { quantidade: 5 });
    registrar('2026-12-14', '11:00', 'Pão', { quantidade: 3, unidade: 'unid' });
    const u = await abrir();
    await mostra(['Arroz']);
    const cartao = () => screen.getByText('Total descartado').parentElement.textContent;
    expect(cartao()).not.toContain('ontem'); // nada ontem: a linha não aparece
    await u.click(botao('7 dias'));
    await waitFor(() => expect(cartao()).toContain('nos 7 dias antes: 5 kg + 3 unid'));
    expect(numeroDe('Total descartado')).toBe('2 kg');
    expect(naTela()).toEqual(['Arroz']);
  });

  it('só descarte por unidade: "Por motivo" mostra o motivo, em vez da lista em branco', async () => {
    registrar('2026-12-22', '10:00', 'Pão', { quantidade: 6, unidade: 'unid', motivo: 'Queimado' });
    const u = await abrir();
    await mostra(['Pão']);
    await u.click(botao('Por motivo'));
    expect(linhas()).toHaveLength(1);
    expect(linhas()[0].textContent).toContain('Queimado');
    expect(linhas()[0].textContent).toContain('6 unid');
    expect(numeroDe('Motivo mais comum')).toBe('Queimado');
  });
});
