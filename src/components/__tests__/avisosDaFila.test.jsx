// @vitest-environment jsdom
// O que o servidor recusou, dito para quem está na frente do aparelho
// (auditoria de 21/12/2026: sync-3).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const app = vi.hoisted(() => ({ mortos: [], retentarMortos: null, descartarMortos: null }));
vi.mock('../../store/AppContext', () => ({ useApp: () => app }));

import { CartaoFilaComErro } from '../config/CartoesConta';
import { UIProvider } from '../../store/UIContext';

afterEach(cleanup);
const desenhar = () => render(<UIProvider><CartaoFilaComErro /></UIProvider>);
const recusados = [
  { _uid: 'a', kind: 'registro', op: 'insert', payload: { tipo: 'seco:entrada', dados: { data: '2026-12-21' } }, _ultimoErro: 'new row violates row-level security policy' },
  { _uid: 'b', kind: 'impressao', op: 'rpc', payload: {}, _enfileiradoEm: new Date(2026, 11, 20, 12).getTime(), _motivo: 'A conta não está liberada para alterações.' },
];

describe('cartão "não sincronizou" da Administração', () => {
  it('diz o que é cada um, de que dia, e o motivo quando é frase para gente', () => {
    app.mortos = recusados;
    desenhar();
    expect(screen.getByRole('heading', { name: '2 lançamentos não sincronizaram' })).toBeTruthy();
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual([
      '• Entrada de 21/12/2026',
      '• Relatório de etiquetas · 20/12/2026: A conta não está liberada para alterações.',
    ]);
    expect(document.body.textContent).not.toMatch(/row-level/);
  });

  it('"Descartar" pergunta antes', async () => {
    app.mortos = recusados;
    app.descartarMortos = vi.fn();
    desenhar();
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(app.descartarMortos).not.toHaveBeenCalled();
    const pergunta = await screen.findByRole('dialog', { name: 'Descartar itens' });
    await userEvent.click([...pergunta.querySelectorAll('button')].find(b => b.textContent === 'Descartar'));
    expect(app.descartarMortos).toHaveBeenCalledTimes(1);
  });
});

describe('a má notícia que chega depois', () => {
  it('baixa desfeita e afins aparecem em qualquer tela', async () => {
    app.mortos = [];
    desenhar();
    await act(async () => { window.dispatchEvent(new CustomEvent('aviso-da-fila', { detail: 'Baixa desfeita: esta embalagem já tinha saído por outro aparelho.' })); });
    expect(screen.getByText(/já tinha saído por outro aparelho/)).toBeTruthy();
  });
});
