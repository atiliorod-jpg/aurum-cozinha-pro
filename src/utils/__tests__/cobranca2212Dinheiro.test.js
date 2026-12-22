// O leitor único de dinheiro digitado (auditoria de 21/12/2026: cobranca-6).
// Arquivo separado porque `dinheiro.js` nasceu aqui. O que acontecia antes com
// "480.50" e "1.200" está provado na tela, em src/pages/__tests__.
import { describe, it, expect } from 'vitest';
import { lerDinheiro } from '../dinheiro';
import { fmtPreco } from '../assinatura';

describe('lerDinheiro', () => {
  it.each([
    ['1.234,56', 1234.56], ['1234,56', 1234.56], ['1234.56', 1234.56], ['480.50', 480.5],
    ['99,9', 99.9], ['99,90', 99.9], ['R$ 99,90', 99.9], ['R$\u00a01.234,56', 1234.56], ['r$99,90', 99.9],
    ['1200', 1200], ['1.200', 1200], ['1.234.567,89', 1234567.89], ['  99,90  ', 99.9], ['0,50', 0.5],
  ])('lê %j', (texto, valor) => {
    expect(lerDinheiro(texto)).toEqual({ valor, erro: '' });
  });

  it.each([
    '1,200', '1.2.3', '1,234.56', '1234.567', '0.500', '12,345', '1.23,45', '99 90', '100,', ',50', '15%', '99,90 reais', 'abc', '1e5',
  ])('recusa %j em vez de adivinhar, dizendo como escrever', (texto) => {
    const { valor, erro } = lerDinheiro(texto);
    expect(valor).toBeNull();
    expect(erro).toBe(`Não entendi "${texto}". Escreva assim: 99,90 ou 1.200,00.`);
  });

  it('campo vazio pede o valor daquele campo', () => {
    for (const vazio of ['', '   ', 'R$', null, undefined]) {
      expect(lerDinheiro(vazio, 'o valor recebido')).toEqual({ valor: null, erro: 'Digite o valor recebido.' });
    }
    expect(lerDinheiro('').erro).toBe('Digite o valor.');
  });

  it('zero e negativo não são pagamento', () => {
    for (const t of ['0', '0,00', '-5', '−5,00', '-R$ 5,00', 'R$ -5,00']) {
      expect(lerDinheiro(t)).toEqual({ valor: null, erro: 'O valor tem de ser maior que zero.' });
    }
  });

  it('texto comprido não estoura o aviso na tela', () => {
    expect(lerDinheiro('9'.repeat(400)).erro.length).toBeLessThan(80);
  });

  it('lê de volta o que os campos já trazem preenchido', () => {
    for (const v of [99.9, 1078.92, 20, 0.07, 100000]) expect(lerDinheiro(fmtPreco(v)).valor).toBe(v);
  });
});
