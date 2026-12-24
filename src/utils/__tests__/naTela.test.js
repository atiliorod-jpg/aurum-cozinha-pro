// =====================================================================
//  O QUE A TELA MOSTRA = o banco + o que este aparelho ainda não mandou
//  (auditoria de 21/12/2026: sync-7)
// =====================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
import { juntarRegistros, criarRecentes, registrosNaFila, linhaDaBaixa } from '../registrosNaTela';
import { juntarEtiquetas, temEstaEtiqueta, semEstaEtiqueta } from '../etiquetasNaTela';
import { etiquetaComBaixa } from '../baixaEtiqueta';
import { comMudancas, itensDoDoc, vistasDosDocs, opcoesDaDiferenca, esperaAAdministracao } from '../docsNaFila';
import { confirmarAuditoria, conciliarAuditoria } from '../auditoria';
import { subirPatches } from '../prefsDaConta';
import { diferenca } from '../diferencaDeDoc';
import { criarNovaTentativa } from '../../lib/filaDeEnvio';
import { trocarRegistros, COPIA_SEM_INTERNET } from '../../lib/restaurarCopia';
import { criarServidor } from '../../store/__tests__/servidorDeMentira';

const linha = (id, tipo = 'entrada', extra = {}) => ({ id, tipo, restaurante_id: 'A', ts: 1, dados: {}, deleted: false, ...extra });
const insere = (l) => ({ kind: 'registro', op: 'insert', payload: l });
const apaga = (id) => ({ kind: 'registro', op: 'delete', payload: { id } });
const ids = (ls) => ls.map(l => l.id).sort();

describe('lançamentos', () => {
  it('o banco manda; por cima, o que a fila ainda vai fazer', () => {
    const doServidor = [linha('a'), linha('b')];
    expect(ids(juntarRegistros({ doServidor, fila: [], rid: 'A' }))).toEqual(['a', 'b']);
    expect(ids(juntarRegistros({ doServidor, fila: [insere(linha('c')), apaga('a')], rid: 'A' }))).toEqual(['b', 'c']);
    // apagou e desfez: volta
    expect(ids(juntarRegistros({ doServidor, fila: [apaga('a'), insere(linha('a'))], rid: 'A' }))).toEqual(['a', 'b']);
  });

  it('"apagar tudo" na fila: some o do banco e o que veio antes; o lançado depois fica, e as outras cozinhas também', () => {
    const fila = [insere(linha('antes')), { kind: 'clearAll', payload: { tipos: ['entrada'] } }, insere(linha('depois'))];
    const doServidor = [linha('a'), linha('doSeco', 'seco:entrada')];
    expect(ids(juntarRegistros({ doServidor, fila, rid: 'A' }))).toEqual(['depois', 'doSeco']);
    expect([...registrosNaFila(fila, 'A').limpos.keys()]).toEqual(['entrada']);
  });

  it('a baixa pela etiqueta na fila conta como lançamento da cozinha DELA; desfeita, não', () => {
    const local = { cozinha: 'seco', acao: 'saida', registro: { id: 'r1', ts: 5, itens: [] } };
    expect(linhaDaBaixa(local, 'A')).toMatchObject({ id: 'r1', tipo: 'seco:saida', dados: { itens: [] } });
    expect(linhaDaBaixa({ acao: 'usada', registro: null }, 'A')).toBeNull();
    const fila = [{ kind: 'baixaEtiqueta', payload: { local } }];
    expect(ids(juntarRegistros({ doServidor: [], fila, rid: 'A' }))).toEqual(['r1']);
    expect(juntarRegistros({ doServidor: [linha('r1')], fila: [...fila, { kind: 'desfazerBaixa', payload: { local } }], rid: 'A' })).toEqual([]);
  });

  it('o que mudou DURANTE a leitura vale mais que ela; o de antes, não', () => {
    let hora = 100;
    const recentes = criarRecentes(() => hora);
    recentes.registro(linha('velho'));               // antes de a leitura começar
    hora = 210;
    recentes.confirmou(insere(linha('novo')), 'A');  // este aparelho mandou
    recentes.registro(linha('sumiu', 'entrada', { deleted: true })); // chegou pelo tempo real
    const lido = [linha('sumiu'), linha('fica')];
    expect(ids(juntarRegistros({ doServidor: lido, recentes, desde: 200, rid: 'A' }))).toEqual(['fica', 'novo']);
    recentes.esquecer(300);
    expect(ids(juntarRegistros({ doServidor: lido, recentes, desde: 200, rid: 'A' }))).toEqual(['fica', 'sumiu']);
  });

  it('o "apagar tudo" confirmado durante a leitura também vale', () => {
    let hora = 210;
    const recentes = criarRecentes(() => hora);
    recentes.confirmou({ kind: 'clearAll', payload: { tipos: ['entrada'] } }, 'A');
    hora = 220;
    recentes.registro(linha('depois'));
    expect(ids(juntarRegistros({ doServidor: [linha('a')], recentes, desde: 200, rid: 'A' }))).toEqual(['depois']);
  });
});

describe('etiquetas', () => {
  const HOJE = '2026-12-22';
  const etq = (id, extra = {}) => ({ id, nome: id, copias: 2, impressoEm: HOJE, validade: HOJE, status: 'valida', baixadas: 0, ...extra });

  it('impressa e baixada sem internet: a nova entra, a baixa continua, e a de outra cozinha não aparece', () => {
    const fila = [
      { kind: 'etiquetas', payload: { itens: [{ ...etq('n1'), cozinha: 'producao' }, { ...etq('n2'), cozinha: 'seco' }] } },
      { kind: 'baixaEtiqueta', payload: { local: { etiquetaId: 'a', potes: 1, acao: 'saida' } } },
      { kind: 'baixaEtiqueta', payload: { local: { etiquetaId: 'n1', potes: 2, acao: 'perda' } } },
      { kind: 'desfazerBaixa', payload: { local: { etiquetaId: 'b', potes: 1, acao: 'usada' } } },
    ];
    const r = juntarEtiquetas({ daNuvem: [etq('a'), etq('b', { baixadas: 1 })], fila, cozinha: 'producao', hojeISO: HOJE });
    expect(Object.fromEntries(r.map(e => [e.id, e.baixadas]))).toEqual({ a: 1, b: 0, n1: 2 });
    expect(r.find(e => e.id === 'n1')).not.toHaveProperty('cozinha');
  });

  it('mudou enquanto a leitura era feita: vale a da tela (ou a falta dela)', () => {
    const recentes = criarRecentes(() => 210);
    recentes.etiqueta('a'); recentes.etiqueta('apagada');
    const r = juntarEtiquetas({
      daNuvem: [etq('a'), etq('apagada')], naTela: [etq('a', { baixadas: 1 })], recentes, desde: 200, cozinha: 'producao', hojeISO: HOJE,
    });
    expect(r.map(e => [e.id, e.baixadas])).toEqual([['a', 1]]);
  });

  it('achar e tirar uma etiqueta da fila (ela e a linha dela no relatório), sem mexer no resto', () => {
    const e = { id: 'x', impressaoId: 'imp-x' };
    const fila = [
      { kind: 'etiquetas', payload: { itens: [{ id: 'x' }, { id: 'y' }] } },
      { kind: 'impressao', payload: { itens: [{ id: 'imp-x' }] } },
      { kind: 'registro', payload: { id: 'x' } },
    ];
    expect(fila.map(i => temEstaEtiqueta(i, e))).toEqual([true, true, false]);
    expect(semEstaEtiqueta(fila, e)).toEqual([{ kind: 'etiquetas', payload: { itens: [{ id: 'y' }] } }, fila[2]]);
    expect(semEstaEtiqueta(fila, { id: 'z' })).toBe(fila);
  });

  it('a baixa muda contador e situação; desfazer volta', () => {
    const uma = etiquetaComBaixa(etq('a'), { potes: 1, acao: 'saida' }, 1);
    expect(uma).toMatchObject({ baixadas: 1, status: 'valida' });
    const todas = etiquetaComBaixa(uma, { potes: 1, acao: 'perda' }, 1);
    expect(todas).toMatchObject({ baixadas: 2, status: 'descartada' });
    expect(etiquetaComBaixa(todas, { potes: 1, acao: 'perda' }, -1)).toMatchObject({ baixadas: 1, status: 'valida' });
  });
});

describe('documentos da conta', () => {
  const muda = (chave, antes, depois, extra = {}) => ({ kind: 'doc', op: 'mesclar', payload: { chave, dif: diferenca(antes, depois, opcoesDaDiferenca(chave)), ...extra } });

  it('conta que ainda não tem o documento: nasce da semente, e não com um item só', () => {
    const antes = ['Carnes', 'Massas'];
    const i = muda('categorias', antes, [...antes, 'Molhos'], { semente: antes });
    expect(comMudancas(null, [i])).toEqual(['Carnes', 'Massas', 'Molhos']);
    expect(comMudancas(['De lá'], [i])).toEqual(['De lá', 'Molhos']);
  });

  it('a cópia inteira do formato antigo vira união: não apaga nada de ninguém', () => {
    const antigo = { kind: 'doc', op: 'upsert', payload: { chave: 'produtos', dados: [{ id: 'a', nome: 'A' }] } };
    expect(comMudancas([{ id: 'b', nome: 'B' }], [antigo]).map(p => p.id).sort()).toEqual(['a', 'b']);
  });

  it('cada documento com as mudanças dele; preferências e a lista antiga de impressas têm outro caminho', () => {
    const fila = [muda('pessoas', ['Ana'], ['Ana', 'Bia']), { kind: 'doc', op: 'upsert', payload: { chave: 'prefs', dados: {} } },
      { kind: 'doc', op: 'upsert', payload: { chave: 'etiquetasImpressas', dados: [] } }];
    expect(itensDoDoc(fila, 'pessoas')).toHaveLength(1);
    expect(vistasDosDocs({ pessoas: { dados: ['Ana'] }, locais: { dados: [] } }, fila)).toEqual({ pessoas: ['Ana', 'Bia'], locais: [] });
  });

  it('só custos, estoques e permissões esperam a Administração', () => {
    expect(['precos', 'estoques', 'permissoes', 'seco::precos'].every(esperaAAdministracao)).toBe(true);
    expect(['produtos', 'pessoas', 'seco::metas', undefined].some(esperaAAdministracao)).toBe(false);
  });

  it('gravou e a resposta se perdeu: na vez seguinte vê que já está lá e não grava de novo', async () => {
    const salvar = vi.fn(async (dados, versao) => ({ data: versao === 7 ? { ok: true, versao: 8 } : { ok: false, conflito: true, dados: { a: 1, b: 2 }, versao: 7 } }));
    const r = await subirPatches({ servidor: { dados: { a: 1 }, versao: 6 }, patches: [{ b: 2 }], salvar, ler: vi.fn() });
    expect(r).toEqual({ ok: true, dados: { a: 1, b: 2 }, versao: 7 });
    expect(salvar).toHaveBeenCalledTimes(1);
    // sem saber o que o servidor tem, LÊ antes; a leitura que falha diz com que status
    expect(await subirPatches({ servidor: null, patches: [{}], salvar, ler: async () => ({ error: { message: 'Failed to fetch' }, status: 0 }) }))
      .toMatchObject({ ok: false, status: 0 });
  });
});

describe('a trilha de ações não aparece duas vezes', () => {
  const local = { id: '1734_ab', ts: 1000, acao: 'fechou o turno', detalhe: '' };
  it('subiu horas depois: a definitiva (com a hora do banco) toma o lugar da daqui', () => {
    const muitoDepois = 1000 + 5 * 3600_000;
    const definitiva = { id: 'ab12cd34', ts: muitoDepois + 500, acao: 'fechou o turno', detalhe: '' };
    // a definitiva já tinha chegado pelo tempo real
    expect(confirmarAuditoria([local, definitiva], local.id, muitoDepois)).toEqual([definitiva]);
    // ainda não chegou: a daqui passa a ter a hora de agora, e casa quando ela vier
    const [minha] = confirmarAuditoria([local], local.id, muitoDepois);
    expect(minha.ts).toBe(muitoDepois);
    expect(conciliarAuditoria([definitiva], [minha])).toEqual([]);
    const lista = [definitiva];
    expect(confirmarAuditoria(lista, 'naoTem')).toBe(lista);
  });
});

describe('o servidor não respondeu: tenta de novo sozinho', () => {
  afterEach(() => vi.useRealTimers());
  it('cada vez mais espaçado, uma vez de cada vez, e recomeça quando dá certo', () => {
    vi.useFakeTimers();
    const tentar = vi.fn();
    const t = criarNovaTentativa({ tentar, esperasMs: [10, 100] });
    t.agendar(); t.agendar();
    vi.advanceTimersByTime(10);
    expect(tentar).toHaveBeenCalledTimes(1);
    t.agendar(); vi.advanceTimersByTime(99); expect(tentar).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1); expect(tentar).toHaveBeenCalledTimes(2);
    t.agendar(); vi.advanceTimersByTime(100); expect(tentar).toHaveBeenCalledTimes(3); // não passa do último
    t.agendar(); t.deuCerto(); vi.advanceTimersByTime(500); expect(tentar).toHaveBeenCalledTimes(3);
    t.agendar(); vi.advanceTimersByTime(10); expect(tentar).toHaveBeenCalledTimes(4);
  });
});

describe('restaurar a cópia no banco (banco-4)', () => {
  const montar = () => {
    const s = criarServidor({ rid: 'A' });
    s.gravarRegistro(linha('velha')); s.gravarRegistro(linha('doSeco', 'seco:entrada'));
    return s;
  };
  const trocar = (s, linhas = [linha('nova')]) => trocarRegistros({ supabase: s.supabase, rid: 'A', tipos: ['entrada'], linhas });

  it('primeiro grava a cópia, depois apaga o resto — só dos tipos pedidos', async () => {
    const s = montar();
    await trocar(s);
    expect(s.pedidos.map(p => p.nome)).toEqual(['hora_do_servidor', 'registros.upsert', 'registros.update']);
    expect(ids(s.vivos())).toEqual(['doSeco', 'nova']);
  });

  it('cópia grande: em lotes, e nenhum lançamento dela é apagado no fim', async () => {
    const s = montar();
    await trocar(s, Array.from({ length: 1200 }, (_, n) => linha(`n${n}`)));
    expect(s.vezes('registros.upsert')).toBe(3);
    expect(s.vivos('entrada')).toHaveLength(1200);
  });

  it('falhou em qualquer ponto antes do fim: nada foi apagado, e a frase diz o que fazer', async () => {
    const s = montar();
    s.modo = 'semRede';
    await expect(trocar(s)).rejects.toThrow(COPIA_SEM_INTERNET);
    s.modo = 'ok';
    s.perder = (p) => p.nome === 'registros.upsert';
    await expect(trocar(s)).rejects.toThrow(/caiu no meio.*Nada foi apagado/);
    s.perder = null;
    s.recusar = (p) => (p.nome === 'registros.update' ? { message: 'x' } : null);
    await expect(trocar(s)).rejects.toThrow(/Importe a cópia de novo para terminar/);
    expect(s.vivos('entrada').map(l => l.id)).toContain('velha');
  });
});
