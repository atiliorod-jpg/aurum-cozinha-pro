// A planilha de itens (23/12/2026, auditoria): a coluna do armazenamento que a
// casa criou, e onde abre o item que veio com mais de um prazo.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { colunasDoModelo, linhaDoItem, lerPlanilhaDeItens, mesclarItens } from '../planilhaItens';
import { metodoInicial, metodosDoProduto } from '../metodos';

const DA_CASA = [{ id: 'congelado', nome: 'Congelado' }, { id: 'refrigerado', nome: 'Refrigerado' }, { id: 'ambiente', nome: 'Temperatura ambiente' }];

/** Baixa, abre no Excel, muda e importa — com o leitor de verdade. */
const idaEVolta = (produtos, armazenamentos, mudar = (p) => p, opcoes = {}) => {
  const cols = colunasDoModelo({ armazenamentos, comEstoque: true });
  const ws = XLSX.utils.aoa_to_sheet([['MEUS ITENS'], cols.map(c => c.g), cols.map(c => c.t), ...produtos.map(p => linhaDoItem(mudar(p), cols))]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Itens');
  const lido = XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), { type: 'array' });
  const { itens } = lerPlanilhaDeItens(XLSX.utils.sheet_to_json(lido.Sheets.Itens, { header: 1, blankrows: false }), { armazenamentos });
  return mesclarItens(opcoes.semCatalogo ? [] : produtos, itens, opcoes).produtos[0];
};

describe('a coluna do armazenamento criado na casa', () => {
  it.each(['Estoque seco', 'Câmara de cozidos', 'Câmara da unidade 2', 'Marca própria', 'Peso controlado', 'Prazo curto', 'Balcão (quente)'])(
    '"%s": o prazo entra nele, e unidade, marca e estoque ficam como estavam', (nome) => {
      const armaz = [...DA_CASA, { id: 'novo', nome }];
      const antes = { id: 'x', nome: 'Farofa', categoria: 'SECOS', unidade: 'kg', ativo: true, tipoData: 'fabricacao', controlaEstoque: true, estoqueInicial: 2, pesoUnidade: 7, marca: 'Yoki', entradaCozida: false, armazenamentoPadrao: 'novo', prazos: { novo: 30 } };
      const d = idaEVolta([antes], armaz, p => ({ ...p, prazos: { novo: 60 } }));
      expect(d.prazos.novo).toBe(60);
      expect(d).toMatchObject({ unidade: 'kg', marca: 'Yoki', estoqueInicial: 2, pesoUnidade: 7, controlaEstoque: true, entradaCozida: false });
    });

  it('o cabeçalho antigo e o escrito à mão continuam valendo', () => {
    const { itens } = lerPlanilhaDeItens([['Nome', 'Validade congelado (dias)', 'Refrigerado'], ['Molho', 90, 3]], { armazenamentos: DA_CASA });
    expect(itens[0].prazosLidos).toEqual({ congelado: 90, refrigerado: 3 });
  });
});

describe('onde o item abre na hora de imprimir', () => {
  const novo = (prazos, opcoes) => idaEVolta([{ nome: 'Molho', categoria: 'MOLHOS', unidade: 'kg', prazos }], DA_CASA, p => p, { semCatalogo: true, ...opcoes });
  const abreEm = (p) => metodoInicial(p, {}, DA_CASA, metodosDoProduto(p));

  it.each([
    [{ refrigerado: 3, ambiente: 1 }, 'refrigerado', 3],
    [{ congelado: 90, refrigerado: 3 }, 'congelado', 90],
    [{ ambiente: 1 }, 'ambiente', 1],
  ])('item novo com %o: abre em %s, com prazo', (prazos, onde, dias) => {
    const p = novo(prazos);
    expect(p.armazenamentoPadrao).toBe(onde);
    expect(abreEm(p)).toMatchObject({ armazenamento: onde, dias });
  });

  it('sem prazo nenhum: o padrão da casa', () => {
    expect(novo({}).armazenamentoPadrao).toBe('congelado');
    expect(novo({}, { armazenamentoPadrao: 'ambiente', abertoPorPadrao: true }).armazenamentoPadrao).toBe('ambiente');
  });

  it('item sem prazo que ganhou um pela planilha passa a abrir nele', () => {
    const semMetodo = { id: 'a', nome: 'Molho', categoria: 'M', unidade: 'kg', ativo: true, armazenamentoPadrao: 'congelado', prazos: {} };
    const comMetodo = { ...semMetodo, metodos: [{ id: 'm1', armazenamento: 'congelado', dias: 0 }] };
    for (const p of [semMetodo, comMetodo]) {
      const d = idaEVolta([p], DA_CASA, x => ({ ...x, prazos: { refrigerado: 3 } }));
      expect(d.armazenamentoPadrao).toBe('refrigerado');
      expect(metodosDoProduto(d)[0]).toMatchObject({ armazenamento: 'refrigerado', dias: 3 });
      expect(abreEm(d)).toMatchObject({ armazenamento: 'refrigerado', dias: 3 });
    }
  });

  it('item que já tinha prazo não muda de lugar', () => {
    const p = { id: 'a', nome: 'Molho', categoria: 'M', unidade: 'kg', ativo: true, armazenamentoPadrao: 'congelado', prazos: { congelado: 90 } };
    expect(idaEVolta([p], DA_CASA, x => ({ ...x, prazos: { congelado: 90, refrigerado: 3 } })).armazenamentoPadrao).toBe('congelado');
  });
});
