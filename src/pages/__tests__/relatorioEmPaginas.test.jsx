// @vitest-environment jsdom
// =====================================================================
//  O RELATÓRIO DE ETIQUETAS × O LIMITE DE 1.000 LINHAS (23/12/2026)
//
//  O banco soma por dia, item e pessoa; o Supabase entrega no máximo 1.000
//  linhas por resposta e não avisa. A tela pede dois meses numa chamada, em
//  ordem de dia: numa casa movimentada sumiam justamente os dias mais novos,
//  e o relatório dizia que a produção tinha caído.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const LIMITE = 1000;
const banco = vi.hoisted(() => ({ linhas: [], erroNaPagina: 0, pedidos: [], ordens: [] }));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    // como a função do banco e o Supabase: no máximo 1.000 linhas por resposta
    rpc: (nome, p) => {
      let de = 0; let ate = Infinity;
      const colunas = [];
      const resposta = () => {
        banco.pedidos.push([nome, p, de]);
        banco.ordens.push(colunas.join(','));
        if (banco.erroNaPagina && banco.pedidos.length === banco.erroNaPagina) {
          return { data: null, error: { message: 'canceling statement due to statement timeout' } };
        }
        const todas = banco.linhas.filter(l => l.dia >= p.p_de && l.dia <= p.p_ate);
        return { data: todas.slice(de, Math.min(ate + 1, de + LIMITE)), error: null };
      };
      const q = {
        order(c) { colunas.push(c); return q; },
        range(a, b) { de = a; ate = b; return q; },
        then: (ok, ruim) => Promise.resolve().then(resposta).then(ok, ruim),
      };
      return q;
    },
  },
}));
vi.mock('../../store/AuthContext', () => ({
  useAuth: () => ({ sessao: { restauranteNome: 'Casa', cargo: 'diretoria', produto: 'etiquetas' }, impersonando: null }),
}));
vi.mock('../../store/UIContext', () => ({ useUI: () => ({ toast: vi.fn() }) }));
vi.mock('../../store/AppContext', () => ({
  useApp: () => ({ rid: 'r1', online: true, unidades: [], unidadeFixa: null, produtos: [], etiquetasImpressas: [] }),
}));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));

import RelatorioEtiquetas from '../RelatorioEtiquetas';
import { somarDias } from '../../utils/relatorioEtiquetas';

const HOJE = '2026-12-22';
// 15 itens × 2 pessoas por dia, 3 etiquetas cada
const casaMovimentada = (desde) => {
  const linhas = [];
  for (let dia = desde; dia <= HOJE; dia = somarDias(dia, 1)) {
    for (let i = 0; i < 15; i++) for (const responsavel of ['João', 'Maria']) {
      linhas.push({ dia, item: `Item ${String(i).padStart(2, '0')}`, responsavel, reimpressao: false, unidade_id: null, etiquetas: 3, impressoes: 1 });
    }
  }
  return linhas;
};
const numeroDo = (rotulo) => screen.getByText(rotulo).previousSibling.textContent;
const abrir = async () => {
  render(<MemoryRouter><RelatorioEtiquetas /></MemoryRouter>);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 12, 0, 0) });
  Object.assign(banco, { linhas: [], erroNaPagina: 0, pedidos: [], ordens: [] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('relatório de etiquetas de uma casa movimentada', () => {
  it('conta todas as etiquetas, até as de hoje', async () => {
    banco.linhas = casaMovimentada('2026-11-01');
    expect(banco.linhas.length).toBeGreaterThan(LIMITE); // sem isto o teste não prova nada
    await abrir();
    await screen.findByText('Etiquetas impressas');
    expect(numeroDo('Etiquetas impressas')).toBe(String(22 * 15 * 2 * 3));
    // o mesmo trecho de novembro: 22 dias contra 22 dias, nem subiu nem caiu
    expect(screen.getByText(/igual ao período anterior/)).toBeTruthy();
    const hoje = screen.getByText('ter 22/12').parentElement;
    expect(hoje.textContent).toBe('ter 22/1290');
  });

  it('pede as páginas numa ordem que não repete nem pula linha', async () => {
    banco.linhas = casaMovimentada('2026-11-01');
    await abrir();
    await screen.findByText('Etiquetas impressas');
    expect(banco.pedidos.map(p => p[2])).toEqual([0, 1000]);
    // as cinco colunas do agrupamento da função: juntas, não se repetem
    expect(new Set(banco.ordens)).toEqual(new Set(['dia,item,responsavel,reimpressao,unidade_id']));
  });

  it('se uma página falha, diz que não carregou, em vez de mostrar metade', async () => {
    banco.linhas = casaMovimentada('2026-11-01');
    banco.erroNaPagina = 2;
    await abrir();
    expect(await screen.findByText(/Não consegui carregar o relatório/)).toBeTruthy();
    expect(screen.queryByText('Etiquetas impressas')).toBeNull();
  });
});
