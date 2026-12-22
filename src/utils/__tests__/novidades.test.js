// A lista de Novidades é lida pelo cliente meses depois (22/12/2026): a de
// julho ainda prometia o anual com 20% de desconto, e ele já era 10%.
import { describe, it, expect } from 'vitest';
import { APP_VERSAO, NOVIDADES } from '../../data/novidades';

describe('Novidades do app', () => {
  it('a versão do aviso é a do primeiro item da lista', () => {
    expect(NOVIDADES[0].versao).toBe(APP_VERSAO);
  });

  it('⚠️ nenhum preço nem desconto escrito aqui: eles mudam, e o texto fica', () => {
    const textos = NOVIDADES.flatMap(n => [n.titulo, ...n.itens]);
    expect(textos.filter(t => /%|R\$/.test(t))).toEqual([]);
  });
});
