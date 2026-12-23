// =====================================================================
//  A CONTA DO SALDO E DOS LOTES COMO ERA ATÉ 21/12/2026
//
//  Cópia de utils/estoque.js e utils/lotes.js de antes de o saldo seguir a data
//  escolhida. ⚠️ Não é código do app, e não é para corrigir: é a régua do
//  teste de equivalência (pro2212.test.js), que prova que nada mudou para quem
//  lança tudo no próprio dia.
// =====================================================================

const ordemTs = (r) => {
  if (r.ts) return r.ts;
  if (typeof r.id === 'string') {
    const v = parseInt(r.id.split('_')[0], 36);
    if (!Number.isNaN(v)) return v;
  }
  return 0;
};

export function calcEstoqueAntigo({ produtos, entradas, saidas, ajustes, desperdicio }) {
  const estoque = {};
  const baseTs = {};

  produtos.forEach(p => {
    estoque[p.id] = parseFloat(p.estoqueInicial) || 0;
    baseTs[p.id] = 0;
  });

  const contagens = [];
  (ajustes || []).forEach(aj => {
    const t = ordemTs(aj);
    if (Array.isArray(aj.itens) && aj.itens.length) {
      aj.itens.forEach(i => contagens.push({ produtoId: i.produtoId, quantidade: i.quantidade, t }));
    } else if (aj.produtoId) {
      contagens.push({ produtoId: aj.produtoId, quantidade: aj.quantidade, t });
    }
  });
  contagens.sort((a, b) => a.t - b.t).forEach(c => {
    if (estoque[c.produtoId] !== undefined) {
      estoque[c.produtoId] = parseFloat(c.quantidade) || 0;
      baseTs[c.produtoId] = c.t;
    }
  });

  entradas.forEach(e => {
    const t = ordemTs(e);
    (e.itens || []).forEach(item => {
      if (estoque[item.produtoId] !== undefined && t > baseTs[item.produtoId]) {
        estoque[item.produtoId] += parseFloat(item.quantidade) || 0;
      }
    });
  });

  saidas.forEach(s => {
    const t = ordemTs(s);
    (s.itens || []).forEach(item => {
      if (estoque[item.produtoId] !== undefined && t > baseTs[item.produtoId]) {
        estoque[item.produtoId] -= parseFloat(item.quantidade) || 0;
      }
    });
  });

  desperdicio.forEach(r => {
    const t = ordemTs(r);
    if (r.origem === 'estoque' && r.produtoId && estoque[r.produtoId] !== undefined && t > baseTs[r.produtoId]) {
      estoque[r.produtoId] -= parseFloat(r.quantidade) || 0;
    }
  });

  return estoque;
}

const num = (v) => parseFloat(v) || 0;
const r3 = (v) => Math.round(v * 1000) / 1000;

function partesDoItem(it) {
  const q = r3(num(it?.quantidade));
  if (Array.isArray(it?.porValidade) && it.porValidade.length) {
    let soma = 0;
    const partes = [];
    for (const p of it.porValidade) {
      const pq = r3(Math.min(num(p?.quantidade), q - soma));
      if (!p?.validade || pq <= 0) continue;
      partes.push({ validade: p.validade, qtd: pq, armazenamento: p.armazenamento });
      soma = r3(soma + pq);
    }
    return { partes, semValidade: r3(Math.max(0, q - soma)) };
  }
  if (it?.validade) return { partes: [{ validade: it.validade, qtd: q }], semValidade: 0 };
  return { partes: [], semValidade: q };
}

function contagensDe(ajustes) {
  const out = [];
  (ajustes || []).forEach(aj => {
    if (!aj) return;
    const ts = ordemTs(aj);
    if (Array.isArray(aj.itens) && aj.itens.length) {
      aj.itens.forEach(i => { if (i?.produtoId) out.push({ ts, produtoId: i.produtoId, qtd: num(i.quantidade) }); });
    } else if (aj.produtoId) {
      out.push({ ts, produtoId: aj.produtoId, qtd: num(aj.quantidade) });
    }
  });
  return out;
}

function tirar(arr, qtd, validade) {
  let q = qtd;
  if (validade) {
    for (const l of arr) {
      if (q <= 0) break;
      if (l.validade !== validade) continue;
      const t = Math.min(l.restante, q);
      l.restante = r3(l.restante - t);
      q = r3(q - t);
    }
  }
  for (const l of arr) {
    if (q <= 0) break;
    const t = Math.min(l.restante, q);
    l.restante = r3(l.restante - t);
    q = r3(q - t);
  }
}

export function calcLotesAntigo(entradas, saidas, desperdicio, produtos = [], ajustes = []) {
  const eventos = [];
  let seq = 0;

  (entradas || []).forEach(e => {
    const ts = ordemTs(e);
    (e.itens || []).forEach(it => {
      partesDoItem(it).partes.forEach(p => eventos.push({
        ts, ordem: 0, seq: seq++, tipo: 'in', produtoId: it.produtoId, qtd: p.qtd, validade: p.validade,
        dataEntrada: e.data, armazenamento: p.armazenamento || it.armazenamento || e.armazenamento,
      }));
    });
  });
  (saidas || []).forEach(s => {
    const ts = ordemTs(s);
    (s.itens || []).forEach(it => {
      const { partes, semValidade } = partesDoItem(it);
      partes.forEach(p => eventos.push({ ts, ordem: 0, seq: seq++, tipo: 'out', produtoId: it.produtoId, qtd: p.qtd, validade: p.validade }));
      if (semValidade > 0) eventos.push({ ts, ordem: 0, seq: seq++, tipo: 'out', produtoId: it.produtoId, qtd: semValidade, validade: null });
    });
  });
  (desperdicio || []).forEach(d => {
    if (d.origem === 'estoque' && d.produtoId) {
      eventos.push({ ts: ordemTs(d), ordem: 0, seq: seq++, tipo: 'out', produtoId: d.produtoId, qtd: num(d.quantidade), validade: d.validade || null });
    }
  });
  contagensDe(ajustes).forEach(c => eventos.push({ ...c, ordem: 1, seq: seq++, tipo: 'conta' }));

  eventos.sort((a, b) => a.ts - b.ts || a.ordem - b.ordem || a.seq - b.seq);

  const lotes = {};
  eventos.forEach(ev => {
    let arr = lotes[ev.produtoId];
    if (ev.tipo === 'in') {
      if (!arr) arr = lotes[ev.produtoId] = [];
      if (!(ev.qtd > 0)) return;
      const novo = {
        validade: ev.validade, restante: ev.qtd, original: ev.qtd,
        dataEntrada: ev.dataEntrada, armazenamento: ev.armazenamento,
      };
      const i = arr.findIndex(l => l.validade.localeCompare(novo.validade) > 0);
      if (i < 0) arr.push(novo); else arr.splice(i, 0, novo);
      return;
    }
    if (!arr || !arr.length) return;
    if (ev.tipo === 'out') {
      tirar(arr, ev.qtd, ev.validade);
    } else {
      const total = r3(arr.reduce((s, l) => s + l.restante, 0));
      if (total > ev.qtd) tirar(arr, r3(total - Math.max(0, ev.qtd)), null);
    }
    lotes[ev.produtoId] = arr.filter(l => l.restante > 0);
  });

  const prodMap = {};
  produtos.forEach(p => { prodMap[p.id] = p; });

  Object.keys(lotes).forEach(k => {
    const threshold = prodMap[k]?.unidade === 'unid' ? 1 : 0.001;
    lotes[k] = lotes[k].filter(l => l.restante >= threshold);
  });
  return lotes;
}
