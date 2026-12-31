// A voz com o jeito de falar da cozinha (31/12/2026): dúzia, número grande,
// número que é do nome do item, "dois e meio", e o nome de cada lugar.
import { describe, it, expect } from 'vitest';
import { acharPorVoz, entenderFala, itemCerto } from '../voz';
import { acharDescartePorVoz } from '../vozDoDescarte';
import { casaBusca } from '../busca';
import { buscarNaBiblioteca } from '../../data/bibliotecaEtiquetas';

const ITENS = ['Coxinha', 'Farofa', 'Hambúrguer 150 g', 'Hambúrguer 90 g', 'Queijo coalho', 'Cream cheese', 'Arroz cozido', 'Mandioca descascada', 'Molho 4 queijos']
  .map((nome, i) => ({ id: `i${i}`, nome }));
const abre = (fala) => { const r = acharPorVoz([fala], ITENS); return [itemCerto(r.achados)?.nome || null, r.quantidade]; };

describe('quantas etiquetas', () => {
  it.each([
    ['meia dúzia de coxinha', 'Coxinha', 6], ['queijo coalho uma dúzia', 'Queijo coalho', 12], ['duas dúzias de coxinha', 'Coxinha', 24],
    ['uma dúzia e meia de coxinha', 'Coxinha', 18], ['meia dúzia de etiquetas de coxinha', 'Coxinha', 6],
    ['sessenta etiquetas de farofa', 'Farofa', 60], ['farofa cento e vinte', 'Farofa', 120], ['farofa vinte e cinco', 'Farofa', 25],
  ])('"%s" → %s, %i', (fala, nome, quantas) => { expect(abre(fala)).toEqual([nome, quantas]); });

  it.each([
    ['hambúrguer de cento e cinquenta', null], ['hambúrguer de 150', null], ['hambúrguer 150 gramas', null],
    ['hambúrguer 150 gramas dez etiquetas', 10], ['três hambúrguer de 150', 3], ['hambúrguer de cento e cinquenta duas etiquetas', 2],
  ])('⚠️ o número do nome não é quantidade: "%s"', (fala, quantas) => { expect(abre(fala)).toEqual(['Hambúrguer 150 g', quantas]); });

  it('o que já valia continua: quatro queijos, três etiquetas, sem número', () => {
    expect(entenderFala('três etiquetas de farofa', ITENS)).toMatchObject({ termo: 'farofa', quantidade: 3 });
    expect(entenderFala('farofa', ITENS).quantidade).toBeNull();
    expect(abre('molho 4 queijos')).toEqual(['Molho 4 queijos', null]);
  });
});

it('no desperdício, "dois e meio" sem falar quilo é 2,5', () => {
  const q = (fala) => acharDescartePorVoz([fala], ITENS, ['Vencido']).quantidade;
  expect([q('arroz cozido dois e meio vencido'), q('arroz cozido um e meio'), q('dois e meio quilos de farofa'), q('coxinha duas')]).toEqual([2.5, 1.5, 2.5, 2]);
});

describe('não achou inteiro: pergunta pelo que tem uma palavra igual, sem abrir', () => {
  it('"crime cheese" oferece o Cream cheese', () => {
    const r = acharPorVoz(['crime cheese'], ITENS);
    expect([itemCerto(r.achados), r.achados.map(a => a.produto.nome)]).toEqual([null, ['Cream cheese']]);
  });
  it('o jeito de preparar não conta: "peixe cozido" não oferece Arroz cozido', () => {
    expect(acharPorVoz(['peixe cozido'], ITENS).achados).toEqual([]);
  });
});

describe('o mesmo alimento com o nome de cada lugar', () => {
  it('a busca digitada acha', () => {
    expect(['macaxeira', 'aipim', 'macaxeiras'].map(t => casaBusca(t, 'Mandioca descascada'))).toEqual([true, true, true]);
    expect([casaBusca('jerimum', 'Abóbora'), casaBusca('estrogonofe', 'Tiras para strogonoff'), casaBusca('macaxeira', 'Batata')]).toEqual([true, true, false]);
  });
  it('e a voz abre', () => { expect(abre('macaxeira três etiquetas')).toEqual(['Mandioca descascada', 3]); });
  it('entre os itens prontos, ninguém de Pernambuco fica sem achar', () => {
    const sem = ['macaxeira', 'jerimum', 'inhame', 'coentro', 'charque', 'carne de sol', 'queijo coalho', 'queijo manteiga', 'manteiga de garrafa',
      'cuscuz', 'baião', 'feijão verde', 'goma', 'leite de coco', 'dendê'].filter(t => !buscarNaBiblioteca(t).length);
    expect(sem).toEqual([]);
  });
});
