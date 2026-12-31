// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';

const casa = vi.hoisted(() => ({ app: {}, auth: {} }));
vi.mock('../../store/AppContext', () => ({ useApp: () => casa.app }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => casa.auth }));
import RelogioErrado from '../RelogioErrado';

const DIA = 24 * 3600_000;
beforeEach(() => {
  casa.app = { prefs: { estabelecimento: { cidade: '' } }, unidadeAtual: null };
  casa.auth = { confirmacao: { confirmadoEm: Date.now(), desvioMs: 2 * DIA, semInternet: false } };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('o aviso de relógio errado', () => {
  it('diz as duas horas e onde acertar', () => {
    render(<RelogioErrado />);
    expect(screen.getByRole('status').textContent).toMatch(/A data deste aparelho está errada.*Aqui: \d\d\/\d\d\/\d{4}, \d\d:\d\d\. Certo: \d\d\/\d\d\/\d{4}, \d\d:\d\d\./);
  });
  it('sem internet a medição é velha: pergunta, e não diz qual é a hora certa', () => {
    casa.auth.confirmacao.semInternet = true;
    render(<RelogioErrado />);
    expect(screen.getByRole('status').textContent).toMatch(/Confira a data deste aparelho/);
    expect(screen.getByRole('status').textContent).not.toMatch(/Certo:/);
  });
  it('sem medição (demonstração, primeira abertura) não aparece', () => {
    casa.auth.confirmacao = { confirmadoEm: null, desvioMs: 0, semInternet: false };
    const { container, rerender } = render(<RelogioErrado />);
    expect(container.innerHTML).toBe('');
    casa.auth.confirmacao = undefined; rerender(<RelogioErrado />);
    expect(container.innerHTML).toBe('');
  });
  it('certo não deixa relógio rodando; errado anda sozinho', () => {
    vi.useFakeTimers();
    casa.auth.confirmacao.desvioMs = 3 * DIA;
    render(<RelogioErrado />);
    const antes = screen.getByRole('status').textContent;
    expect(vi.getTimerCount()).toBe(1);
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(screen.getByRole('status').textContent).not.toBe(antes);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});
