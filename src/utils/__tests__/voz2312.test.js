// A voz não abre a etiqueta de outro item (23/12/2026, auditoria): com um item
// só combinando, "maminha" abria Farinha de trigo e "sal" abria Salmão.
import { describe, it, expect } from 'vitest';
import { acharPorVoz, itemCerto, pontuarItem } from '../voz';
import { mesmaPalavra } from '../busca';
import { acharDescartePorVoz } from '../vozDoDescarte';
import { BIBLIOTECA_ETIQUETAS } from '../../data/bibliotecaEtiquetas';

const abre = (falado, nome) => itemCerto(acharPorVoz([falado], [{ id: 'x', nome }]).achados)?.nome || null;

describe('só parecido, ou só um pedaço da palavra: a pessoa escolhe', () => {
  it.each([
    ['maminha', 'Farinha de trigo'], ['rabada', 'Cenoura ralada'], ['paio', 'Pão de alho'], ['limão', 'Camarão limpo'],
    ['vinagrete', 'Vinagre'], ['cominho', 'Vinho para cozinha'], ['mostarda', 'Noz-moscada'], ['palmito', 'Batata palito'],
    ['pimentão', 'Molho de pimenta'], ['coração de frango', 'Peito de frango (porção)'],
    ['sal', 'Salmão em posta'], ['mel', 'Melancia picada'], ['alho', 'Queijo coalho'],
  ])('"%s" não abre %s, mas ele aparece para escolher', (falado, nome) => {
    expect(abre(falado, nome)).toBeNull();
    expect(acharPorVoz([falado], [{ id: 'x', nome }]).achados).toHaveLength(1);
  });

  it('no desperdício também: "2 quilos de maminha" não registra Farinha', () => {
    const r = acharDescartePorVoz(['2 quilos de maminha'], [{ id: 'x', nome: 'Farinha de trigo' }], ['Vencido']);
    expect([itemCerto(r.achados), r.achados.length, r.quantidade, r.unidade]).toEqual([null, 1, 2, 'kg']);
  });

  it('entre os itens prontos, falar um nunca abre outro que não tem as palavras dele', () => {
    const nomes = BIBLIOTECA_ETIQUETAS.map(i => i.nome);
    const trocados = nomes.flatMap(a => nomes.filter(b => a !== b && pontuarItem(a, b) === 70).map(b => `${a} → ${b}`));
    expect(trocados).toEqual(['Ovos → Ovo de codorna cozido']);
  });
});

describe('o que já abria direto continua abrindo', () => {
  it.each([
    ['picanhas', 'Picanha (porção)'], ['frango desfiada', 'Frango desfiado'], ['três etiquetas de limões', 'Limão'],
    ['pães', 'Pão'], ['pastéis', 'Pastel'], ['muçarela', 'Queijo mussarela'], ['mussarela', 'Queijo muçarela'],
    ['pudins', 'Pudim'], ['filé', 'Filé de frango'], ['molho da casa', 'Molho de tomate da casa'], ['sal', 'Sal grosso'],
  ])('"%s" abre %s', (falado, nome) => { expect(abre(falado, nome)).toBe(nome); });

  it('a mesma palavra: plural e gênero sim, letra trocada não', () => {
    expect(mesmaPalavra('camaroes', 'camarao')).toBe(true);
    expect(mesmaPalavra('cozidas', 'cozido')).toBe(true);
    expect(mesmaPalavra('pimentao', 'pimenta')).toBe(false);
    expect(mesmaPalavra('sal', 'sol')).toBe(false);
    expect(mesmaPalavra('ovo', 'ova')).toBe(false);
  });
});
