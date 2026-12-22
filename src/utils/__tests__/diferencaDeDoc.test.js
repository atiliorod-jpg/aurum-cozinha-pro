// =====================================================================
//  SÓ O QUE MUDOU NUM DOCUMENTO (auditoria de 21/12/2026, sync-5)
//  A cópia inteira de um aparelho sem internet apagava o que outro tinha
//  cadastrado. Aqui, as regras da diferença — e um sorteio de milhares de
//  documentos, porque é uma conta que só erra no caso que ninguém pensou.
// =====================================================================

import { describe, it, expect } from 'vitest';
import { diferenca, aplicarDiferenca, uniao, igual } from '../diferencaDeDoc';
import { comMudancas, itensDoDoc, ehMudancaDeDoc, opcoesDaDiferenca, esperaAAdministracao } from '../docsNaFila';

const passa = (v) => JSON.parse(JSON.stringify(v)); // o que o localStorage e o banco fazem

describe('diferença: volta exatamente ao documento novo', () => {
  const itens = [
    { id: 'a', nome: 'Frango', prazos: { congelado: 90, refrigerado: 3 }, min: 2 },
    { id: 'b', nome: 'Molho', prazos: { refrigerado: 5 } },
    { id: 'c', nome: 'Queijo' },
  ];

  it('mudar um campo guarda só o campo', () => {
    const depois = itens.map(p => (p.id === 'a' ? { ...p, prazos: { ...p.prazos, refrigerado: 2 } } : p));
    const d = diferenca(itens, depois);
    expect(JSON.stringify(d)).not.toContain('Molho');
    expect(aplicarDiferenca(itens, d)).toEqual(depois);
  });

  it('nada mudou = null (e undefined conta como ausente)', () => {
    expect(diferenca(itens, passa(itens))).toBeNull();
    expect(diferenca([{ id: 'a', x: undefined }], [{ id: 'a' }])).toBeNull();
    expect(diferenca({ a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } })).toBeNull(); // o banco reordena as chaves
  });

  it('entra, sai, muda de ordem e tira campo', () => {
    const depois = [itens[2], { id: 'n', nome: 'Novo' }, { id: 'a', nome: 'Frango' }];
    expect(aplicarDiferenca(itens, diferenca(itens, depois))).toEqual(depois);
  });

  it('nomes: renomear uma categoria fica no mesmo lugar', () => {
    const antes = ['Carnes', 'Molhos', 'Abertos'];
    const depois = ['Carnes', 'Caldas', 'Abertos'];
    expect(aplicarDiferenca(antes, diferenca(antes, depois))).toEqual(depois);
  });

  it('destinos de apara usam `cod`; estoques têm a lista dentro do objeto', () => {
    const d1 = [{ cod: 'STG', label: 'Strogonoff' }, { cod: 'OUT', label: 'Outro' }];
    const d2 = [{ cod: 'STG', label: 'Estrogonofe' }, { cod: 'OUT', label: 'Outro' }];
    const dif = diferenca(d1, d2);
    expect(dif.c).toBe('cod');
    expect(aplicarDiferenca(d1, dif)).toEqual(d2);
    const e1 = { versao: 1, itens: [{ id: 'seco', nome: 'Seco' }] };
    const e2 = { versao: 1, itens: [{ id: 'seco', nome: 'Despensa' }, { id: 'seco#ab12', nome: 'Bar' }] };
    expect(aplicarDiferenca(e1, diferenca(e1, e2))).toEqual(e2);
  });

  it('sem código próprio (ou repetido) vai o valor inteiro', () => {
    const a = [{ x: 1 }, { x: 2 }];
    const b = [{ x: 1 }, { x: 3 }];
    expect(diferenca(a, b)).toEqual({ t: 'v', v: b });
    const rep = [{ id: 'a', n: 1 }, { id: 'a', n: 2 }];
    expect(diferenca(rep, [])).toEqual({ t: 'v', v: [] });
    expect(aplicarDiferenca(rep, diferenca(rep, []))).toEqual([]);
  });

  it('nome de pessoa estranho não quebra o objeto', () => {
    const antes = JSON.parse('{"Ana":{"s":"1","h":"2"}}');
    const depois = JSON.parse('{"Ana":{"s":"1","h":"2"},"__proto__":{"s":"3","h":"4"}}');
    const r = aplicarDiferenca(antes, passa(diferenca(antes, depois, { inteiras: true })));
    expect(Object.keys(r)).toEqual(['Ana', '__proto__']);
    expect(({}).s).toBeUndefined();
  });
});

describe('dois aparelhos mexendo ao mesmo tempo', () => {
  const base = [{ id: 'f', nome: 'Frango resfriado', dias: 3 }, { id: 'm', nome: 'Molho', dias: 5 }];

  it('O DEFEITO: o celular sem internet muda um prazo; o computador cadastra 5 itens e muda outro — fica tudo', () => {
    const noCelular = diferenca(base, base.map(p => (p.id === 'f' ? { ...p, dias: 2 } : p)));
    const noServidor = [base[0], { ...base[1], dias: 4 }, ...['1', '2', '3', '4', '5'].map(n => ({ id: `n${n}`, nome: `Novo ${n}`, dias: 1 }))];
    const fim = aplicarDiferenca(noServidor, noCelular);
    expect(fim).toHaveLength(7);
    expect(fim.find(p => p.id === 'f').dias).toBe(2);
    expect(fim.find(p => p.id === 'm').dias).toBe(4);
  });

  it('item apagado lá não volta por causa de uma edição daqui', () => {
    const d = diferenca(base, base.map(p => (p.id === 'f' ? { ...p, dias: 2 } : p)));
    expect(aplicarDiferenca([base[1]], d)).toEqual([base[1]]);
  });

  it('dois campos do MESMO item, um em cada aparelho: os dois ficam', () => {
    const nome = diferenca(base, base.map(p => (p.id === 'f' ? { ...p, nome: 'Frango' } : p)));
    const la = base.map(p => (p.id === 'f' ? { ...p, dias: 1 } : p));
    expect(aplicarDiferenca(la, nome)[0]).toEqual({ id: 'f', nome: 'Frango', dias: 1 });
  });

  it('custos, metas e senhas: a chave vale inteira, nunca metade de cada', () => {
    const antes = { f: { custo: 10, unidade: 'kg' } };
    const daqui = diferenca(antes, { f: { custo: 12, unidade: 'kg' } }, opcoesDaDiferenca('precos'));
    const la = { f: { custo: 3, unidade: 'unid' } };
    expect(aplicarDiferenca(la, daqui)).toEqual({ f: { custo: 12, unidade: 'kg' } });
    expect(opcoesDaDiferenca('seco#ab12::metas').inteiras).toBe(true);
    expect(opcoesDaDiferenca('produtos').inteiras).toBe(false);
  });

  it('a resposta se perdeu e a fila mandou de novo: nada duplica, e o conserto feito lá fica', () => {
    const d = diferenca(base, [...base, { id: 'n', nome: 'Novo', dias: 1 }]);
    const uma = aplicarDiferenca(base, d);
    expect(aplicarDiferenca(uma, d)).toEqual(uma);
    const corrigidoLa = uma.map(p => (p.id === 'n' ? { ...p, dias: 7 } : p));
    expect(aplicarDiferenca(corrigidoLa, d).find(p => p.id === 'n').dias).toBe(7);
  });
});

describe('sorteio: 3.000 documentos', () => {
  // sorteio com semente fixa: o mesmo em todo lugar
  const sorteador = (semente) => () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };

  it('volta ao documento novo, e aplicar duas vezes dá o mesmo que uma', () => {
    const r = sorteador(20261222);
    const n = (max) => Math.floor(r() * max);
    const valor = () => [n(5), `t${n(4)}`, null, true, [1, n(3)], { p: n(3), q: { z: n(3) } }, [{ id: `s${n(3)}`, w: n(3) }]][n(7)];
    const objeto = (cheio) => Object.fromEntries(['a', 'b', 'c', 'd'].filter(() => r() < cheio).map(k => [k, valor()]));
    const lista = (c) => {
      const ids = ['1', '2', '3', '4', '5', '6'].filter(() => r() < 0.6).sort(() => r() - 0.5);
      return ids.map(i => ({ [c]: i, ...objeto(0.6) }));
    };
    const nomes = () => ['Ana', 'Bia', 'Caio', 'Duda', 'Edu'].filter(() => r() < 0.6).sort(() => r() - 0.5);
    const geradores = [() => lista('id'), () => lista('cod'), nomes, () => objeto(0.7), () => ({ versao: 1, itens: lista('id') }), valor];
    for (let i = 0; i < 3000; i++) {
      const g = geradores[i % geradores.length];
      const antes = g();
      const depois = r() < 0.1 ? geradores[n(geradores.length)]() : g();
      const inteiras = r() < 0.3;
      const d = passa(diferenca(antes, depois, { inteiras }));
      const uma = aplicarDiferenca(antes, d);
      if (!igual(uma, depois)) expect({ antes, depois, d, uma }).toBe('igual ao novo');
      const duas = aplicarDiferenca(uma, d);
      if (!igual(duas, depois)) expect({ antes, depois, d, duas }).toBe('igual aplicando de novo');
    }
  });

  it('não mexe no documento original', () => {
    const antes = [{ id: 'a', p: { x: 1 } }];
    const copia = passa(antes);
    aplicarDiferenca(antes, diferenca(antes, [{ id: 'a', p: { x: 2 } }, { id: 'b' }]));
    expect(antes).toEqual(copia);
  });
});

describe('os documentos na fila', () => {
  const item = (chave, dif, extra = {}) => ({ kind: 'doc', op: 'mesclar', _uid: Math.random().toString(36), payload: { chave, dif, ...extra } });

  it('a tela é o servidor com as mudanças da fila por cima, na ordem', () => {
    const srv = ['Carnes'];
    const f = [item('categorias', diferenca(srv, ['Carnes', 'Molhos'])), item('categorias', diferenca(['Carnes', 'Molhos'], ['Molhos']))];
    expect(comMudancas(srv, f)).toEqual(['Molhos']);
    expect(comMudancas(srv, [])).toBe(srv);
  });

  it('servidor sem o documento: nasce da semente, não com um item só', () => {
    const era = [{ id: 'a' }, { id: 'b' }];
    const f = [item('produtos', diferenca(era, [...era, { id: 'c' }]), { semente: era })];
    expect(comMudancas(null, f).map(p => p.id)).toEqual(['a', 'b', 'c']);
    // e com o documento lá, a semente não conta
    expect(comMudancas([{ id: 'z' }], f).map(p => p.id)).toEqual(['z', 'c']);
  });

  it('cópia inteira de antes desta versão: união, sem apagar nada', () => {
    const velho = { kind: 'doc', op: 'upsert', payload: { chave: 'produtos', dados: [{ id: 'a', dias: 2 }] } };
    expect(comMudancas([{ id: 'a', dias: 3, marca: 'X' }, { id: 'b' }], [velho])).toEqual([{ id: 'a', dias: 2, marca: 'X' }, { id: 'b' }]);
    expect(comMudancas(null, [velho])).toEqual([{ id: 'a', dias: 2 }]);
    expect(uniao(['Ana'], ['Bia', 'Ana'])).toEqual(['Ana', 'Bia']);
    expect(uniao({ versao: 1, itens: [{ id: 'x' }] }, { versao: 1, itens: [{ id: 'y' }] })).toEqual({ versao: 1, itens: [{ id: 'x' }, { id: 'y' }] });
  });

  it('prefs e a lista antiga de impressas têm caminho próprio', () => {
    expect(ehMudancaDeDoc({ kind: 'doc', op: 'upsert', payload: { chave: 'prefs', dados: {} } })).toBe(false);
    expect(ehMudancaDeDoc({ kind: 'doc', op: 'upsert', payload: { chave: 'seco::etiquetasImpressas', dados: [] } })).toBe(false);
    expect(itensDoDoc([item('produtos', null), item('fichas', null)], 'produtos')).toHaveLength(1);
    expect(itensDoDoc(null, 'produtos')).toEqual([]);
  });

  it('custos, estoques e permissões esperam a Administração abrir', () => {
    expect(['precos', 'estoques', 'permissoes'].every(esperaAAdministracao)).toBe(true);
    expect(esperaAAdministracao('produtos')).toBe(false);
  });
});
