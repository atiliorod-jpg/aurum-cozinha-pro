import { describe, it, expect } from 'vitest';
import { BIBLIOTECA_ETIQUETAS } from '../bibliotecaEtiquetas';

// RDC 216/2004 da Anvisa, item 4.8.17: alimento preparado e conservado sob
// refrigeração vale no máximo 5 dias. O produto aberto (tipoData 'abertura')
// segue o fabricante e fica de fora.
describe('prazos sugeridos da biblioteca', () => {
  it('nenhum item preparado passa de 5 dias na geladeira', () => {
    const acima = BIBLIOTECA_ETIQUETAS
      .filter(i => i.tipoData !== 'abertura' && ((i.prazos?.refrigerado || 0) > 5 || (i.prazos?.resfriado || 0) > 5))
      .map(i => i.nome);
    expect(acima).toEqual([]);
  });
});
