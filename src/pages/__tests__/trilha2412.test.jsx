// @vitest-environment jsdom
// O histórico de mudanças diz quando a ação foi feita, mesmo quando ela só
// chegou ao banco horas depois (M70, 24/12/2026).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const app = vi.hoisted(() => ({ auditoria: [] }));
vi.mock('../../store/AppContext', () => ({ useApp: () => app }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
import Auditoria from '../Auditoria';

afterEach(cleanup);

describe('Histórico de mudanças', () => {
  it('a ação feita sem internet mostra a hora em que foi feita; as outras, só a delas', () => {
    app.auditoria = [
      { id: 'a', ts: Date.now() - 1000, usuario: 'Ana', acao: 'fechou o turno', detalhe: 'noite', feito_em: '24/12/2026 10:05' },
      { id: 'b', ts: Date.now(), usuario: 'Bia', acao: 'removeu entrada', detalhe: '2 Frango' },
    ];
    render(<Auditoria />);
    expect(screen.getByText('Feito em 24/12/2026 10:05 e enviado depois.')).toBeTruthy();
    expect(screen.getAllByText(/enviado depois/)).toHaveLength(1);
  });
});
