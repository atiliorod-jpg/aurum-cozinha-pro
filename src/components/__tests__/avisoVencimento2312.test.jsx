// @vitest-environment jsdom
// (23/12/2026) a faixa "Sua assinatura vence…" do cliente. O acesso cai
// na HORA gravada em `assinatura_ate` (statusAssinatura); a faixa conta blocos
// de 24 h para cima, e no próprio dia do vencimento diz "amanhã".
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const palco = vi.hoisted(() => ({ sessao: null }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ sessao: palco.sessao }) }));
import AvisoVencimento from '../AvisoVencimento';
import { statusAssinatura } from '../../utils/assinatura';

afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });
const naHora = (agora, sessao) => {
  vi.useFakeTimers({ now: agora });
  palco.sessao = { restauranteId: 'r1', regime: 'pagante', ...sessao };
  render(<MemoryRouter><AvisoVencimento /></MemoryRouter>);
  const texto = document.body.textContent.split('Pague')[0];
  cleanup();
  return texto;
};
const dia = (d, h, m = 0, s = 0) => new Date(2026, 11, d, h, m, s);

describe('T — a faixa do vencimento', () => {
  it('T1: às 9h do dia 23, com o acesso caindo às 15h do mesmo dia, não pode dizer "amanhã"', () => {
    const texto = naHora(dia(23, 9), { assinaturaAte: dia(23, 15).toISOString() });
    expect(statusAssinatura(palco.sessao, dia(23, 15, 1).getTime()).ok, 'às 15h01 ainda entra').toBe(false);
    expect(texto).toMatch(/vence hoje/);
  });
  it('T2: data gravada pelo painel ("vence dia 23", até 23h59): no dia 23 é hoje, no dia 22 é amanhã', () => {
    const ate = { assinaturaAte: dia(23, 23, 59, 59).toISOString() };
    expect.soft(naHora(dia(23, 9), ate)).toMatch(/vence hoje/);
    expect(naHora(dia(22, 9), ate)).toMatch(/vence amanhã/);
  });
  it('T3: o teste grátis, idem', () => {
    expect(naHora(dia(23, 9), { testeAte: dia(23, 15).toISOString() })).toMatch(/vence hoje/);
  });
});
