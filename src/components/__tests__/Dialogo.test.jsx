// @vitest-environment jsdom
// =====================================================================
//  A JANELA PADRÃO (Dialogo) — testada pelo que a pessoa vê e faz, num
//  navegador simulado (Lote 0 da auditoria, 14/10/2026). Antes, o projeto só
//  conseguia testar componente lendo o texto do código.
// =====================================================================
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import Dialogo from '../Dialogo';
import { UIProvider, useUI } from '../../store/UIContext';

afterEach(cleanup);

function Abre() {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setAberto(true)}>Abrir</button>
      {aberto && (
        <Dialogo titulo="Conferir o item" aoFechar={() => setAberto(false)}>
          <button type="button">Salvar</button>
        </Dialogo>
      )}
    </>
  );
}

describe('Dialogo', () => {
  it('tem o nome do título, prende o foco, fecha no Esc e devolve o foco a quem abriu', async () => {
    const u = userEvent.setup();
    render(<Abre />);
    const abrir = screen.getByRole('button', { name: 'Abrir' });
    await u.click(abrir);

    const janela = screen.getByRole('dialog', { name: 'Conferir o item' });
    expect(janela.getAttribute('aria-modal')).toBe('true');
    expect(janela.contains(document.activeElement)).toBe(true);

    await u.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(abrir);
  });

  it('o × fecha', async () => {
    const u = userEvent.setup();
    render(<Abre />);
    await u.click(screen.getByRole('button', { name: 'Abrir' }));
    await u.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// ⚠️ DUAS JANELAS (23/12/2026): a ficha do item com a pergunta "Remover?" por
// cima. As duas escutavam o teclado, e a de baixo ouvia primeiro.
describe('uma pergunta aberta sobre a ficha', () => {
  function Ficha() {
    const [aberta, setAberta] = useState(true);
    const [resposta, setResposta] = useState('');
    const { confirm } = useUI();
    if (!aberta) return <p>ficha fechada</p>;
    return (
      <Dialogo aoFechar={() => setAberta(false)} titulo="Editar item">
        <label>Nome<input defaultValue="" /></label>
        <button type="button" onClick={async () => setResposta((await confirm({ titulo: 'Remover o item?', confirmar: 'Remover', perigo: true })) ? 'removeu' : 'desistiu')}>
          Remover item
        </button>
        <p>{resposta}</p>
      </Dialogo>
    );
  }
  const abrirAPergunta = async () => {
    const u = userEvent.setup();
    render(<UIProvider><Ficha /></UIProvider>);
    await u.type(screen.getByLabelText('Nome'), 'Molho da casa');
    await u.click(screen.getByRole('button', { name: 'Remover item' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
    return u;
  };

  it('o Esc fecha só a pergunta, e a ficha fica com o que foi digitado', async () => {
    const u = await abrirAPergunta();
    await u.keyboard('{Escape}');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByLabelText('Nome').value).toBe('Molho da casa');
    expect(await screen.findByText('desistiu')).toBeTruthy();
    // e a ficha volta a ouvir: o próximo Esc é dela
    await u.keyboard('{Escape}');
    expect(screen.getByText('ficha fechada')).toBeTruthy();
  });

  it('o Tab chega ao botão que confirma e circula só na pergunta', async () => {
    // o navegador simulado não desenha: sem isto, todo botão pareceria escondido
    const visivel = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function pai() { return this.parentNode; });
    const u = await abrirAPergunta();
    const nome = () => document.activeElement.textContent;
    expect(nome()).toBe('Cancelar'); // nasce na saída segura
    await u.tab();
    expect(nome()).toBe('Remover');
    await u.tab();
    expect(nome()).toBe('Cancelar');
    await u.tab({ shift: true });
    expect(nome()).toBe('Remover');
    await u.keyboard('{Enter}');
    expect(await screen.findByText('removeu')).toBeTruthy();
    visivel.mockRestore();
  });
});
