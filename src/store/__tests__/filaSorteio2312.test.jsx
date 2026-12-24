// @vitest-environment jsdom
// =====================================================================
//  GESTOS SORTEADOS, REDE RUIM E BANCO TROPEÇANDO (23/12/2026, auditoria)
//
//  45 gestos ao acaso por rodada: imprimir, lançar, apagar, desfazer, baixar,
//  mudar prazo, outro aparelho mexendo, internet que cai, resposta que se perde,
//  o banco que erra uma vez, o app que morre e reabre. No fim, o banco e a tela
//  têm de bater com o que foi feito.
//  ⚠️ Falhou? A lista de gestos sai no console, e a mesma semente repete a rodada:
//    SEMENTE_DE=7 SEMENTE_ATE=7 npx vitest run src/store/__tests__/filaSorteio2312
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from '@testing-library/react';
const palco = vi.hoisted(() => ({ servidor: null, auth: null, guardados: null, online: true }));
vi.mock('../../lib/supabase', () => ({ supabase: new Proxy({}, { get: (_a, nome) => palco.servidor.supabase[nome] }) }));
vi.mock('../AuthContext', () => ({ useAuth: () => palco.auth }));
vi.mock('../../lib/presenca', () => ({ iniciarPresenca: () => () => {} }));
vi.mock('../../lib/relatarErro', () => ({ relatarErro: vi.fn() }));
vi.mock('../../lib/registrosLocais', () => ({
  lerRegistrosLocais: async (c) => palco.guardados.get(c) || null,
  gravarRegistrosLocais: async (c, linhas, ate) => { palco.guardados.set(c, JSON.parse(JSON.stringify({ linhas, ate }))); },
  apagarRegistrosLocais: async () => palco.guardados.clear(),
}));
import { criarPalco, RID, item, entrada, etiqueta } from './palcoDaFila';
import { registrarDescarte } from '../../lib/descartes';
import { hoje } from '../../utils/formatters';
import { igual } from '../../utils/diferencaDeDoc';
vi.setConfig({ testTimeout: 240_000 });
const p = criarPalco(palco);
beforeEach(() => p.preparar());
afterEach(() => p.desmontar());

// gerador previsivel
const sorteador = (semente) => { let a = semente >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

async function umaRodada(semente, passos = 45) {
  const sorte = sorteador(semente);
  const um = (l) => l[Math.floor(sorte() * l.length)];
  const s = () => p.servidor();
  const log = [];
  // o que devia existir no fim
  const m = { etiquetas: new Set(), impressoes: new Set(), descartes: new Set(), registros: new Map(), baixas: new Map(), itens: new Map(), pessoas: new Set() };
  for (const x of s().doc('produtos').dados) m.itens.set(x.id, x);
  let n = 0;
  const novoId = (x) => `${x}${semente}_${++n}`;
  let perdeProxima = false;
  s().perder = () => { if (perdeProxima) { perdeProxima = false; return true; } return false; };
  let erraProxima = 0;
  const GRAVA = /^(registros\.(upsert|update)|salvar_documento|enviar_|registrar_auditoria|baixar_etiqueta|desfazer_baixa)/;
  s().recusar = (q) => {
    if (!erraProxima || !GRAVA.test(q.nome)) return null;
    erraProxima -= 1;
    log.push(`   (erro 500 em ${q.nome})`);
    return { message: 'canceling statement due to statement timeout', code: '57014', status: 500 };
  };
  // morte do app: os pedidos no ar nunca respondem
  let morto = false;
  s().segurar = () => (morto ? new Promise(() => {}) : null);
  let ultimasBaixas = [];
  await p.abrir();
  for (let passo = 0; passo < passos; passo++) {
    const r = sorte();
    if (r < 0.16) {
      const e = etiqueta(novoId('e'), { copias: 1 + Math.floor(sorte() * 3) });
      log.push(`imprimir ${e.id} x${e.copias}`);
      await p.fazer(() => { p.app.adicionarEtiquetas([e]); p.app.registrarImpressoes([{ id: `i-${e.id}`, dia: hoje(), copias: e.copias, item: 'Frango' }]); });
      m.etiquetas.add(e.id); m.impressoes.add(`i-${e.id}`);
    } else if (r < 0.24) {
      const id = novoId('d');
      log.push(`descarte ${id}`);
      m.descartes.add(id);
      await act(async () => { registrarDescarte({ rid: RID }, { id, quando: new Date().toISOString(), turno: 'x', item_id: 'frango', item_nome: 'Frango', quantidade: 1, unidade: 'kg', motivo: 'V', responsavel: 'Ana' }).then(x => { if (x?.recusado) { m.descartes.delete(id); log.push(`   (a tela avisou: ${id} nao aceito)`); } }).catch(() => {}); });
    } else if (r < 0.38) {
      const q = 1 + Math.floor(sorte() * 9);
      const novo = await p.fazer(() => p.app.addEntrada(entrada(q)));
      log.push(`entrada ${novo.id} ${q}`);
      m.registros.set(novo.id, { q, vivo: true, novo });
    } else if (r < 0.46) {
      const vivos = p.app.entradas.filter(x => m.registros.has(x.id));
      if (!vivos.length) continue;
      const alvo = um(vivos);
      log.push(`apagar ${alvo.id}`);
      await p.fazer(() => p.app.removeEntrada(alvo.id));
      m.registros.get(alvo.id).vivo = false;
      if (sorte() < 0.35) { log.push(`desfazer apagar ${alvo.id}`); await p.fazer(() => p.app.restaurarRegistro('entrada', alvo)); m.registros.get(alvo.id).vivo = true; }
    } else if (r < 0.54) {
      const livres = p.app.etiquetasImpressas.filter(e => m.etiquetas.has(e.id) && (e.copias || 1) > (e.baixadas || 0));
      if (!livres.length) continue;
      const etq = um(livres);
      const b = await p.fazer(() => p.app.baixarEtiqueta({ etq, acao: 'saida', potes: 1, quantidade: 1, destino: 'x', responsavel: 'Ana', produto: { unidade: 'kg' } }));
      log.push(`baixa ${b.baixaId} de ${etq.id}`);
      m.baixas.set(b.baixaId, { b, viva: true });
      ultimasBaixas.push(b.baixaId);
    } else if (r < 0.60) {
      const vivas = ultimasBaixas.filter(id => m.baixas.get(id).viva);
      if (!vivas.length) continue;
      const id = um(vivas);
      log.push(`desfaz ${id}`);
      await p.fazer(() => p.app.desfazerBaixa(m.baixas.get(id).b));
      m.baixas.get(id).viva = false;
    } else if (r < 0.70) {
      const prazo = 1 + Math.floor(sorte() * 30);
      const t = sorte();
      if (t < 0.4) {
        const x = item(novoId('p'), { nome: `Item ${n}`, validades: { resfriado: prazo } });
        log.push(`item novo ${x.id}`);
        await p.fazer(() => p.app.setProdutos([...p.app.produtos, x]));
        m.itens.set(x.id, x);
      } else if (t < 0.85) {
        const x = um(p.app.produtos);
        log.push(`prazo ${x.id} ${prazo}`);
        await p.fazer(() => p.app.setProdutos(p.app.produtos.map(y => (y.id === x.id ? { ...y, validades: { ...(y.validades || {}), resfriado: prazo } } : y))));
        m.itens.set(x.id, { ...m.itens.get(x.id), validades: { resfriado: prazo } });
      } else if (p.app.produtos.length > 2) {
        const x = um(p.app.produtos.filter(y => y.id !== 'frango'));
        log.push(`item sai ${x.id}`);
        await p.fazer(() => p.app.setProdutos(p.app.produtos.filter(y => y.id !== x.id)));
        m.itens.delete(x.id);
      }
    } else if (r < 0.74) {
      const nome = novoId('Nome');
      log.push(`pessoa ${nome}`);
      await p.fazer(() => p.app.addPessoa(nome));
      m.pessoas.add(nome);
    } else if (r < 0.79) { // OUTRO aparelho
      const t = sorte();
      if (t < 0.5) {
        const id = novoId('o');
        log.push(`OUTRO lanca ${id}`);
        await act(async () => { s().gravarRegistro({ id, restaurante_id: RID, tipo: 'entrada', ts: Date.now(), dados: { data: hoje(), itens: [{ produtoId: 'frango', quantidade: 2 }] } }); });
        m.registros.set(id, { q: 2, vivo: true });
      } else {
        const x = item(novoId('q'), { nome: `Do outro ${n}` });
        log.push(`OUTRO item ${x.id}`);
        await act(async () => { s().gravarDoc('produtos', [...s().doc('produtos').dados, x]); });
        m.itens.set(x.id, x);
      }
    } else if (r < 0.86) {
      const modo = um(['ok', 'semRede', 'wifiSem', 'fora', 'ok']);
      log.push(`rede ${modo}`);
      if (modo === 'semRede') await p.internet(false);
      else if (modo === 'wifiSem') { if (!palco.online) await p.internet(true); s().modo = 'semRede'; }
      else if (modo === 'fora') { if (!palco.online) await p.internet(true); s().modo = 'fora'; }
      else await p.internet(true);
    } else if (r < 0.89) { perdeProxima = true; log.push('perde a proxima resposta'); }
    else if (r < 0.92) { erraProxima = 1; log.push('o banco erra o proximo pedido'); }
    else if (r < 0.96) { // o app morre no meio e abre de novo
      log.push('app morto e reaberto');
      morto = true;
      p.fechar();
      await new Promise(x => setTimeout(x, 2));
      morto = false;
      await p.abrir();
    } else { await p.assentar(25); }
    if (sorte() < 0.5) await p.assentar(8);
  }
  // no fim: tudo volta
  s().perder = null; erraProxima = 0;
  await p.internet(true);
  for (let i = 0; i < 40 && p.fila().length; i++) { await act(async () => { window.dispatchEvent(new Event('forcar-sync')); }); await p.assentar(25); }
  await p.internet(false); await p.internet(true);
  await p.assentar(80);
  const erros = [];
  const conferir = (oQue, tem, quer) => { if (!igual(tem, quer)) erros.push({ oQue, tem, quer }); };
  conferir('fila', p.fila().map(i => [i.kind, i.op, i._ultimoErro]), []);
  const conta = (l) => l.map(x => x.id).sort();
  conferir('etiquetas', conta(s().bd.etiquetas), [...m.etiquetas].sort());
  conferir('impressoes', conta(s().bd.impressoes), [...m.impressoes].sort());
  conferir('descartes', conta(s().bd.descartes), [...m.descartes].sort());
  conferir('entradas no banco', s().vivos('entrada').map(x => x.id).sort(), [...m.registros].filter(([, x]) => x.vivo).map(([id]) => id).sort());
  conferir('entradas na tela', p.app.entradas.map(x => x.id).sort(), [...m.registros].filter(([, x]) => x.vivo).map(([id]) => id).sort());
  conferir('saidas no banco', s().vivos('saida').map(x => x.dados.baixaId).sort(), [...m.baixas].filter(([, x]) => x.viva).map(([id]) => id).sort());
  conferir('saidas na tela', p.app.saidas.map(x => x.baixaId).sort(), [...m.baixas].filter(([, x]) => x.viva).map(([id]) => id).sort());
  const baixadas = {};
  for (const { b, viva } of m.baixas.values()) if (viva) baixadas[b.etiquetaId] = (baixadas[b.etiquetaId] || 0) + b.potes;
  conferir('potes no banco', Object.fromEntries(s().bd.etiquetas.filter(e => e.baixadas).map(e => [e.id, e.baixadas])), baixadas);
  conferir('potes na tela', Object.fromEntries(p.app.etiquetasImpressas.filter(e => e.baixadas).map(e => [e.id, e.baixadas])), baixadas);
  conferir('etiquetas na tela', p.app.etiquetasImpressas.map(x => x.id).sort(), [...m.etiquetas].sort());
  const porId = (l) => Object.fromEntries(l.map(x => [x.id, x.validades?.resfriado ?? null]));
  conferir('itens no banco', porId(s().doc('produtos').dados), porId([...m.itens.values()]));
  conferir('itens na tela', porId(p.app.produtos), porId([...m.itens.values()]));
  const nomes = (l) => l.filter(x => x.startsWith('Nome')).sort();
  conferir('pessoas', nomes(s().doc('pessoas')?.dados || []), [...m.pessoas].sort());
  conferir('pessoas na tela', nomes(p.app.pessoas), [...m.pessoas].sort());
  p.fechar();
  return { erros, log };
}

describe('sorteio com erro passageiro', () => {
  const de = Number(globalThis.process.env.SEMENTE_DE || 1);
  const ate = Number(globalThis.process.env.SEMENTE_ATE || 12);
  for (let semente = de; semente <= ate; semente++) {
    it(`semente ${semente}`, async () => {
      const { erros, log } = await umaRodada(semente);
      if (erros.length) console.log(`SEMENTE ${semente}\n${log.join('\n')}\n${JSON.stringify(erros, null, 1)}`);
      expect(erros).toEqual([]);
    });
  }
});
