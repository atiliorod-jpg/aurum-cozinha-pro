// @vitest-environment jsdom
// A lista de sugestões de item e de fornecedor (23/12/2026): ficava aberta em
// cima do campo seguinte para quem passava pelo teclado.
import { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AutocompleteInput from '../AutocompleteInput';

function Tela() {
  const [item, setItem] = useState('');
  return (
    <>
      <AutocompleteInput rotulo="Item" value={item} onChange={setItem} sugestoes={['Açaí', 'Extrato de tomate', 'Tomate', 'Óleo de soja']} />
      <input aria-label="Quantidade" />
    </>
  );
}
const lista = () => screen.queryAllByRole('option').map(o => o.textContent);
afterEach(cleanup);

describe('a lista de sugestões', () => {
  it('⚠️ passar para o próximo campo pelo teclado fecha a lista, de uma vez', async () => {
    const u = userEvent.setup();
    render(<Tela />);
    await u.type(screen.getByLabelText('Item'), 'tom ');
    expect(lista()).toEqual(['Tomate', 'Extrato de tomate']);
    await u.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('Quantidade'));
    expect(lista()).toEqual([]);
  });

  it('acha sem acento, e o toque escolhe', async () => {
    const u = userEvent.setup();
    render(<Tela />);
    await u.type(screen.getByLabelText('Item'), 'acai');
    await u.click(screen.getByRole('button', { name: 'Açaí' }));
    expect(screen.getByLabelText('Item').value).toBe('Açaí');
    expect(lista()).toEqual([]);
  });

  it('com as setas e o Enter; e nada a sugerir quando já está escrito igual', async () => {
    const u = userEvent.setup();
    render(<Tela />);
    await u.type(screen.getByLabelText('Item'), 'oleo{ArrowDown}{Enter}');
    expect(screen.getByLabelText('Item').value).toBe('Óleo de soja');
    await u.type(screen.getByLabelText('Item'), 'x{Backspace}');
    expect(lista()).toEqual([]);
  });
});
