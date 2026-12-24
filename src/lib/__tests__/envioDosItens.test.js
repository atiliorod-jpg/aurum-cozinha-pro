// =====================================================================
//  O QUE CADA RESPOSTA DO BANCO QUER DIZER, tipo por tipo
//  (auditoria de 21/12/2026: sync-3, sync-4 e sync-8)
// =====================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { criarEnvio } from '../envioDosItens';
import { criarFilaDeEnvio } from '../filaDeEnvio';
import { registrarDescarte, alterarMeuDescarte } from '../descartes';
import { outboxAdd, outboxGet, outboxMortos } from '../cache';
import { MAX_TENTATIVAS_OUTBOX } from '../../utils/outbox';
import { criarServidor } from '../../store/__tests__/servidorDeMentira';

vi.mock('../supabase', () => ({ supabase: {} }));

let s, desfeito, enviar, recusa;
const CONTA = { rid: 'casa-a', dono: 'u1' };
beforeEach(() => {
  const guardado = {};
  vi.stubGlobal('localStorage', {
    getItem: (k) => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = String(v); }, removeItem: (k) => { delete guardado[k]; },
  });
  vi.stubGlobal('window', new EventTarget());
  s = criarServidor({ rid: 'casa-a' });
  desfeito = [];
  recusa = 'Sem permissão';
  enviar = criarEnvio({
    supabase: s.supabase,
    administracaoAberta: () => s.admAberta,
    subirDocumento: async () => ({ fim: 'falhou', error: { message: recusa, code: 'P0001' } }),
    recusarBaixa: (_r, _b, motivo) => { desfeito.push(motivo); return `desfeita: ${motivo}`; },
    refazerBaixa: () => desfeito.push('refeita'),
    recusarRegistro: (_r, linha) => desfeito.push(linha.id),
  });
});
const agoraMesmo = (item) => ({ _uid: 'x', _enfileiradoEm: Date.now(), ...item });
const deOntem = (item) => ({ _uid: 'x', _enfileiradoEm: Date.now() - 86_400_000, ...item });

describe('o banco diz o que não gravou e por quê (M70)', () => {
  const etiquetas = { kind: 'etiquetas', op: 'rpc', payload: { itens: [{ id: 'aaaa1111', cozinha: 'producao' }] } };
  const descarte = { kind: 'descarte', op: 'rpc', payload: { itens: [{ id: 'd1' }] } };

  it('o que já estava lá não é recusa', async () => {
    for (const item of [etiquetas, descarte, { kind: 'impressao', op: 'rpc', payload: { itens: [{ id: 'i1' }] } }]) {
      expect(await enviar(agoraMesmo(item), CONTA)).toMatchObject({ fim: 'ok' });
      expect(await enviar(deOntem(item), CONTA)).toMatchObject({ fim: 'ok' });
    }
    expect([s.bd.etiquetas, s.bd.descartes, s.bd.impressoes].map(l => l.length)).toEqual([1, 1, 1]);
  });

  it('conta sem liberação espera, com o motivo; data errada não passa nunca e para na hora', async () => {
    s.liberada = false;
    expect(await enviar(agoraMesmo(etiquetas), CONTA)).toMatchObject({ fim: 'espera', error: { message: expect.stringMatching(/sem liberação/) } });
    s.liberada = true;
    s.recusarLinha = () => 'data';
    expect(await enviar(deOntem(etiquetas), CONTA)).toMatchObject({ fim: 'falhou', definitivo: true, error: { message: expect.stringMatching(/Confira a data/) } });
    expect(await enviar(deOntem(descarte), CONTA)).toMatchObject({ fim: 'falhou', definitivo: true });
    expect(await enviar(agoraMesmo(descarte), CONTA)).toMatchObject({ fim: 'recusado' }); // a pessoa ainda está na tela
  });

  it('gravou uma parte do lote: só as linhas recusadas continuam na fila, e com o motivo', async () => {
    const fila = criarFilaDeEnvio({ conta: () => CONTA, enviar });
    s.recusarLinha = (l) => (l.id === 'velha' ? 'data' : null);
    outboxAdd('casa-a', { kind: 'impressao', op: 'rpc', payload: { itens: [{ id: 'a' }, { id: 'velha' }, { id: 'b' }] } });
    await fila.pedir({ completa: true });
    expect(s.bd.impressoes.map(i => i.id)).toEqual(['a', 'b']);
    expect(outboxMortos('casa-a')).toMatchObject([{ _tentativas: 1, _motivo: expect.stringMatching(/Confira a data/), payload: { itens: [{ id: 'velha' }] } }]);
  });

  it('⚠️ sem liberação não gasta tentativa: renovou, sobe tudo sozinho', async () => {
    const fila = criarFilaDeEnvio({ conta: () => CONTA, enviar });
    s.liberada = false;
    outboxAdd('casa-a', etiquetas);
    outboxAdd('casa-a', { kind: 'registro', op: 'delete', payload: { id: 'r1' } });
    // o lançamento o banco recusa pela regra da tabela, sem dizer por quê: o app pergunta
    s.recusar = (p) => (p.nome === 'registros.update' && !s.liberada ? { message: 'new row violates row-level security policy for table "registros"', code: '42501', status: 403 } : null);
    for (let n = 0; n < MAX_TENTATIVAS_OUTBOX + 2; n++) await fila.pedir({ completa: true });
    expect(outboxGet('casa-a').map(i => [i._tentativas, i._morto, /sem liberação/.test(i._motivo)])).toEqual([[undefined, undefined, true], [undefined, undefined, true]]);
    s.liberada = true;
    await fila.pedir();
    expect(outboxGet('casa-a')).toEqual([]);
    expect(s.bd.etiquetas).toHaveLength(1);
  });

  it('a trilha leva o código do aparelho e há quanto tempo a ação foi feita', async () => {
    await enviar({ kind: 'auditoria', op: 'rpc', payload: { acao: 'fechou', local: '1766_ab' }, _enfileiradoEm: Date.now() - 7_200_000 }, CONTA);
    expect(s.pedidos.at(-1).args).toMatchObject({ p_codigo: '1766_ab', p_ha_segundos: 7200 });
  });
});

describe('baixa pela etiqueta', () => {
  const baixa = { kind: 'baixaEtiqueta', op: 'rpc', payload: { local: { baixaId: 'b1' }, args: { p_baixa: 'b1', p_etiqueta: 'naoTem', p_acao: 'usada', p_potes: 1 } } };

  it('o banco ainda não conhece a etiqueta: espera, não desfaz', async () => {
    expect(await enviar(agoraMesmo(baixa), CONTA)).toMatchObject({ fim: 'falhou' });
    expect(desfeito).toEqual([]);
  });

  it('a embalagem já tinha saído: desfaz e conta o porquê', async () => {
    s.gravarEtiqueta({ id: 'naoTem', copias: 1 });
    s.bd.etiquetas[0].baixadas = 1;
    expect(await enviar(deOntem(baixa), CONTA)).toMatchObject({ fim: 'recusado', aviso: 'desfeita: ja_baixada' });
  });

  it('desfazer depois de 24 h: a baixa volta para a tela, com o caminho', async () => {
    s.supabase.rpc = async () => ({ data: { ok: false, motivo: 'antiga' }, error: null, status: 200 });
    const r = await enviar(deOntem({ kind: 'desfazerBaixa', op: 'rpc', payload: { p_baixa: 'b1', local: {} } }), CONTA);
    expect(r).toMatchObject({ fim: 'recusado', aviso: expect.stringMatching(/Histórico/) });
    expect(desfeito).toEqual(['refeita']);
  });
});

describe('o resto', () => {
  it('lançamento que nunca vai passar: desfaz se a pessoa ainda está ali; o de ontem fica para ela decidir', async () => {
    s.recusar = () => ({ message: 'violates check constraint "x"' });
    const linha = { kind: 'registro', op: 'insert', payload: { id: 'r1', tipo: 'seco:entrada' } };
    expect(await enviar(agoraMesmo(linha), CONTA)).toMatchObject({ fim: 'recusado' });
    expect(desfeito).toEqual(['r1']);
    expect(await enviar(deOntem(linha), CONTA)).toMatchObject({ fim: 'falhou' });
    expect(desfeito).toEqual(['r1']);
  });

  it('custos com a Administração fechada esperam; os itens recusados contam como falha', async () => {
    const doc = (chave) => ({ kind: 'doc', op: 'mesclar', payload: { chave, dif: {} } });
    expect(await enviar(agoraMesmo(doc('precos')), CONTA)).toMatchObject({ fim: 'espera' });
    expect(await enviar(agoraMesmo(doc('produtos')), CONTA)).toMatchObject({ fim: 'falhou' });
    s.admAberta = true;
    expect(await enviar(agoraMesmo(doc('precos')), CONTA)).toMatchObject({ fim: 'falhou' });
  });

  it('ajuste da casa e equipe: a recusa "Abra a Administração" espera na fila; outra recusa é falha', async () => {
    const mudancas = [
      { kind: 'prefs', op: 'mesclar', payload: { patch: { etiquetaConfig: {} } } },
      { kind: 'doc', op: 'mesclar', payload: { chave: 'pessoas', dif: {} } },
      { kind: 'doc', op: 'mesclar', payload: { chave: 'senhasEquipe', dif: {} } },
    ];
    recusa = 'Abra a Administração para mudar os ajustes da casa.';
    for (const m of mudancas) expect(await enviar(deOntem(m), CONTA)).toMatchObject({ fim: 'espera' });
    s.admAberta = true;
    for (const m of mudancas) expect(await enviar(deOntem(m), CONTA)).toMatchObject({ fim: 'falhou' });
    s.admAberta = false;
    recusa = 'Sem permissão';
    for (const m of mudancas) expect(await enviar(deOntem(m), CONTA)).toMatchObject({ fim: 'falhou' });
  });

  it('a lista de impressas do formato antigo vira linhas, na cozinha dela', async () => {
    const r = await enviar(deOntem({ kind: 'doc', op: 'upsert', payload: { chave: 'seco::etiquetasImpressas', dados: [{ id: 'velha111' }, null] } }), CONTA);
    expect(r).toMatchObject({ fim: 'ok' });
    expect(s.bd.etiquetas.map(e => [e.id, e.cozinha])).toEqual([['velha111', 'seco']]);
  });

  it('tipo que esta versão não conhece fica na fila; outra pessoa no Supabase, nem sai', async () => {
    expect(await enviar(agoraMesmo({ kind: 'coisaNova', op: 'x' }), CONTA)).toMatchObject({ fim: 'falhou' });
    s.usuario = 'outra';
    expect(await enviar(agoraMesmo({ kind: 'registro', op: 'insert', payload: { id: 'r' } }), CONTA)).toMatchObject({ fim: 'naoChegou', naoSaiu: true });
    expect(s.pedidos).toEqual([]);
  });
});

describe('a tela do desperdício espera a resposta', () => {
  const linha = { id: 'd1', quando: new Date().toISOString(), item_nome: 'Arroz', quantidade: 1, unidade: 'kg', motivo: 'Vencido' };
  let fila, avisos, online;
  beforeEach(() => {
    avisos = []; online = true;
    fila = criarFilaDeEnvio({ conta: () => CONTA, enviar, semRede: () => !online, aoAvisar: (t) => avisos.push(t) });
    window.addEventListener('fila-nova', () => fila.pedir());
  });

  it('com internet: enviado; o banco não aceitou: a tela sabe, e nada fica na fila', async () => {
    expect(await registrarDescarte(CONTA, linha)).toEqual({ enviado: true });
    expect(s.bd.descartes).toHaveLength(1);
    s.recusarLinha = () => 'data';
    expect(await registrarDescarte(CONTA, { ...linha, id: 'd2' })).toEqual({ enviado: false, recusado: true, motivo: expect.stringMatching(/Confira a data/) });
    expect(outboxGet('casa-a')).toEqual([]);
    expect(avisos).toEqual([]); // a tela já disse: sem aviso repetido
  });

  it('conta sem liberação: fica guardado neste aparelho, e a tela diz por quê', async () => {
    s.liberada = false;
    expect(await registrarDescarte(CONTA, linha)).toEqual({ enviado: false, motivo: expect.stringMatching(/sem liberação/) });
    expect(outboxGet('casa-a')).toHaveLength(1);
  });

  it('sem internet: guardado, com a alteração DEPOIS do registro; na volta sobem os dois, em ordem', async () => {
    online = false;
    expect(await registrarDescarte(CONTA, linha)).toEqual({ enviado: false });
    expect(await alterarMeuDescarte(CONTA, { ...linha, quantidade: 3, feito_em: '2026-12-24T10:05:00.000Z' })).toEqual({ enviado: false });
    expect(outboxGet('casa-a').map(i => `${i.kind}/${i.op}`)).toEqual(['descarte/rpc', 'descarte/alterar']);
    online = true;
    await fila.pedir({ completa: true });
    expect(outboxGet('casa-a')).toEqual([]);
    expect(s.bd.descartes).toMatchObject([{ id: 'd1', quantidade: 3 }]);
    expect(s.pedidos.at(-1).args.p_feito_em).toBe('2026-12-24T10:05:00.000Z'); // vale a hora em que ela alterou
  });

  it('alterar fora do prazo: com a pessoa ali, erro na janela; horas depois, um aviso e pronto', async () => {
    s.recusar = (p) => (p.nome === 'alterar_meu_descarte' ? { message: 'Passou o tempo de alterar este registro.', code: 'P0001' } : null);
    await expect(alterarMeuDescarte(CONTA, linha)).rejects.toThrow('Passou o tempo de alterar');
    outboxAdd('casa-a', { kind: 'descarte', op: 'alterar', payload: { ...linha } });
    await fila.pedir({ completa: true });
    await vi.waitFor(() => expect(avisos).toHaveLength(1));
    expect(avisos[0]).toMatch(/desperdício de Arroz não foi aceita\. Passou o tempo/);
    expect(outboxGet('casa-a')).toEqual([]);
  });

  it('o registro ainda está preso na fila: a alteração espera por ele, não some', async () => {
    s.recusar = (p) => (p.nome === 'enviar_descartes' ? { message: 'x', status: 403 } : null);
    outboxAdd('casa-a', { kind: 'descarte', op: 'rpc', payload: { itens: [linha] }, _tentativas: 1 });
    outboxAdd('casa-a', { kind: 'descarte', op: 'alterar', payload: { ...linha } });
    await fila.pedir({ completa: true });
    expect(outboxGet('casa-a')).toHaveLength(2);
    expect(avisos).toEqual([]);
  });

  it('o motivo da recusa fica guardado para a Administração mostrar — só quando é frase para gente', async () => {
    s.recusar = () => ({ message: 'A conta não está liberada para alterações.', code: 'P0001' });
    outboxAdd('casa-a', { kind: 'impressao', op: 'rpc', payload: { itens: [{ id: 'i' }] } });
    for (let n = 0; n < MAX_TENTATIVAS_OUTBOX; n++) await fila.pedir({ completa: true });
    expect(outboxMortos('casa-a')[0]._motivo).toBe('A conta não está liberada para alterações.');
    s.recusar = () => ({ message: 'new row violates row-level security policy for table "registros"', code: '42501', status: 403 });
    outboxAdd('casa-a', { kind: 'registro', op: 'delete', payload: { id: 'r' } });
    await fila.pedir({ completa: true });
    expect(outboxGet('casa-a')[1]._ultimoErro).toMatch(/row-level/);
    expect(outboxGet('casa-a')[1]._motivo).toBeUndefined();
  });
});
