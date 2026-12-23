// @vitest-environment jsdom
// =====================================================================
//  REGISTRAR UM DESCARTE COM O APARELHO NA HORA ERRADA (auditoria de
//  22/12/2026)
//
//  O banco grava o dia e a hora em Recife, e nunca depois de agora; o turno vai
//  do aparelho. Com o relógio ou o fuso errado, o registro saía "15:30 · Noite".
//  Agora a janela inteira usa a hora conferida com o servidor, no fuso do banco.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const casa = vi.hoisted(() => ({}));
vi.mock('../../store/AppContext', () => ({ useApp: () => ({ prefs: casa.prefs, rid: 'r1', setPref: vi.fn() }) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => casa.auth }));
vi.mock('../../store/UIContext', () => ({ useUI: () => ({ toast: vi.fn() }) }));
vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/filaDeEnvio', () => ({ esperarEnvio: async () => ({ fim: 'ok' }) }));

import JanelaDescarte from '../JanelaDescarte';
import { CartaoTurnosDescarte } from '../config/CartoesDesperdicio';
import { outboxGet } from '../../lib/cache';

// máquina ocupada não é defeito: aqui se mede o comportamento, não a pressa
vi.setConfig({ testTimeout: 30_000 });

const FUSO = Intl.DateTimeFormat().resolvedOptions().timeZone;
const emRecife = (dia, hora) => new Date(`${dia}T${hora}:00-03:00`);
const ARROZ = { id: 'a', nome: 'Arroz', quantidade: 2, unidade: 'kg', motivo: 'Vencido' };

/** O aparelho marca `aparelho`; no servidor são `servidor` (e o app já mediu a diferença). */
function relogios(aparelho, servidor) {
  vi.setSystemTime(aparelho);
  casa.auth.confirmacao = { confirmadoEm: servidor.getTime(), desvioMs: servidor - aparelho };
}
const mostrado = () => [screen.getByText(/^\d\d\/\d\d\/\d{4} · \d\d:\d\d$/).textContent, screen.getByText('Turno').nextSibling.textContent];
async function registrar() {
  await userEvent.setup().click(screen.getByRole('button', { name: /Registrar descarte/ }));
  await waitFor(() => expect(casa.aoRegistrar).toHaveBeenCalled());
  return casa.aoRegistrar.mock.calls[0][0];
}
const abrir = (mais = {}) => render(
  <JanelaDescarte inicial={ARROZ} responsavel="Maria" aoFechar={() => {}} aoRegistrar={casa.aoRegistrar} {...mais} />,
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  localStorage.clear();
  casa.prefs = {};
  casa.aoRegistrar = vi.fn();
  casa.auth = { sessao: { usuarioId: 'u1' }, confirmacao: { confirmadoEm: 1, desvioMs: 0 } };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.stubEnv('TZ', FUSO); });

describe('a hora do registro é a do servidor, em Recife', () => {
  it('⚠️ aparelho 3 horas adiantado: 15:30 é Manhã, na tela e no que vai para o banco', async () => {
    relogios(emRecife('2026-12-22', '18:30'), emRecife('2026-12-22', '15:30'));
    abrir();
    expect(mostrado()).toEqual(['22/12/2026 · 15:30', 'Manhã']);
    const linha = await registrar();
    expect([linha.turno, linha.quando]).toEqual(['Manhã', emRecife('2026-12-22', '15:30').toISOString()]);
    expect(outboxGet('r1').map(o => o.payload.itens[0].turno)).toEqual(['Manhã']);
  });

  it('⚠️ aparelho 7 horas atrasado: o descarte das 17:00 não vira o das 10:00', async () => {
    relogios(emRecife('2026-12-22', '10:00'), emRecife('2026-12-22', '17:00'));
    abrir();
    expect(mostrado()).toEqual(['22/12/2026 · 17:00', 'Noite']);
    const linha = await registrar();
    expect([linha.turno, linha.quando]).toEqual(['Noite', emRecife('2026-12-22', '17:00').toISOString()]);
  });

  it('⚠️ aparelho com o fuso de outro país: a tela mostra a hora que o banco grava', async () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    vi.setSystemTime(emRecife('2026-12-22', '12:30')); // em Tóquio, 00:30 do dia 23
    abrir();
    expect(mostrado()).toEqual(['22/12/2026 · 12:30', 'Manhã']);
    expect((await registrar()).turno).toBe('Manhã');
  });

  it('alterar mostra a hora em que foi registrado, também em Recife', () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    vi.setSystemTime(emRecife('2026-12-22', '16:05'));
    abrir({ alterando: { id: 'd1', quando: emRecife('2026-12-22', '15:58').toISOString(), turno: 'Manhã', responsavel: 'João' } });
    expect(mostrado()).toEqual(['22/12/2026 · 15:58', 'Manhã']);
  });

  it('na demonstração, o dia e a hora guardados são os mesmos da tela', async () => {
    casa.auth.sessao = { demo: true };
    vi.stubEnv('TZ', 'Asia/Tokyo');
    vi.setSystemTime(emRecife('2026-12-22', '23:10')); // em Tóquio, 11:10 do dia 23
    abrir();
    await registrar();
    expect(JSON.parse(localStorage.getItem('pe::demo::descartes'))[0]).toMatchObject({ dia: '2026-12-22', hora: '23:10', turno: 'Noite' });
  });

  it('sem a medida do servidor, vale o aparelho (como sempre foi)', async () => {
    delete casa.auth.confirmacao;
    vi.setSystemTime(emRecife('2026-12-22', '20:15'));
    abrir();
    expect(mostrado()).toEqual(['22/12/2026 · 20:15', 'Noite']);
    expect(await registrar()).toMatchObject({ turno: 'Noite', quando: emRecife('2026-12-22', '20:15').toISOString() });
  });
});

describe('o cartão dos turnos diz de que dia é a madrugada', () => {
  const texto = (turnosDescarte) => {
    cleanup();
    render(<CartaoTurnosDescarte prefs={{ turnosDescarte }} setPref={vi.fn()} toast={vi.fn()} />);
    return screen.getByText(/O relatório separa o desperdício de cada um/).textContent;
  };
  it('com o horário do primeiro turno da casa; quem abre à meia-noite não tem madrugada', () => {
    expect(texto(undefined)).toContain('Da meia-noite às 05:00, conta no dia anterior.');
    expect(texto([{ nome: 'Tarde', inicio: '13:00' }, { nome: 'Pães', inicio: '03:00' }])).toContain('Da meia-noite às 03:00,');
    expect(texto([{ nome: 'Único', inicio: '00:00' }])).not.toContain('dia anterior');
  });
});
