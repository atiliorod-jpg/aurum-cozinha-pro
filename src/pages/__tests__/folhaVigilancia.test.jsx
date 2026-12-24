// @vitest-environment jsdom
// A FOLHA PARA A VIGILÂNCIA (24/12/2026): uma linha por etiqueta impressa, com os
// textos do papel, sem esconder o que falta, e uma casa por folha.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const banco = vi.hoisted(() => ({ etiquetas: [], descartes: [], falha: false, filtros: [] }));
vi.mock('../../lib/supabase', () => ({ supabase: {
  // 1.000 linhas por resposta, como o de verdade
  from: () => {
    const f = []; let max = 1000;
    const elo = {
      select: () => elo, eq: () => elo, is: () => elo, order: () => elo,
      gt: (c, v) => { f.push(l => l[c] > v); return elo; },
      gte: (c, v) => { banco.filtros.push([c, v]); f.push(l => l[c] >= v); return elo; },
      lte: (c, v) => { banco.filtros.push([c, v]); f.push(l => l[c] <= v); return elo; },
      limit: (n) => { max = Math.min(n, 1000); return elo; },
      then: (ok, nok) => Promise.resolve(banco.falha ? { data: null, error: { message: 'x' } }
        : { data: banco.etiquetas.filter(l => f.every(t => t(l))).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, max), error: null }).then(ok, nok),
    };
    return elo;
  },
  rpc: () => ({ range: async (de, ate) => ({ data: banco.descartes.slice(de, ate + 1), error: null }) }),
} }));
const casa = vi.hoisted(() => ({ app: {}, auth: {} }));
vi.mock('../../store/AppContext', () => ({ useApp: () => casa.app }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => casa.auth }));
vi.mock('../../components/Layout', () => ({ default: ({ title, children }) => <main><h1>{title}</h1>{children}</main> }));

import FolhaVigilancia from '../FolhaVigilancia';
import { linhasDaFolha, periodoDaFolha } from '../../utils/folhaVigilancia';

const etq = (id, dados = {}, cozinha = 'producao') => ({
  id, cozinha, status: 'valida', baixadas: 0, impresso_em: dados.impressoEm || '2026-12-20',
  dados: { nome: 'Molho', armazenamento: 'refrigerado', fabricacao: '2026-12-20', hora: '09:30', validade: '2026-12-23', responsavel: 'Maria', copias: 1, tipoData: 'fabricacao', impressoEm: '2026-12-20', ...dados },
});
const papel = () => [...document.querySelectorAll('table')].map(t => [...t.querySelectorAll('tbody tr')].map(r => [...r.children].map(c => c.textContent)));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 24, 10) });
  Object.assign(banco, { etiquetas: [], descartes: [], falha: false, filtros: [] });
  casa.app = {
    rid: 'r1', prefs: { estabelecimento: { endereco: 'Rua A, 1', cidade: 'Recife - PE' } }, unidades: [], unidadeAtual: null, unidadeFixa: null,
    estoques: [{ id: 'producao', unidade: null }], etiquetasImpressas: [],
  };
  casa.auth = { sessao: { produto: 'etiquetas', restauranteNome: 'Casa Exemplo', cnpj: '11222333000181' }, impersonando: null };
  window.print = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
const abrir = async () => { render(<FolhaVigilancia />); await waitFor(() => expect(screen.queryByText('Carregando…')).toBeNull()); };

describe('as linhas dizem o que está no pote', () => {
  const linha = (dados) => linhasDaFolha([{ id: 'a', ...etq('a').dados, ...dados }])[0];
  it('validade: com a hora do papel, só o dia, ver embalagem, ou um traço', () => {
    expect(linha().validade).toBe('23/12/2026 09:30');
    expect(linha({ validadeHora: '14:00' }).validade).toBe('23/12/2026 14:00');
    expect(linha({ semHora: true })).toMatchObject({ feito: '20/12/2026', validade: '23/12/2026' });
    expect(linha({ validadeSemHora: true }).validade).toBe('23/12/2026');
    expect(linha({ validade: null, valeEmbalagem: true }).validade).toBe('Ver embalagem');
    expect(linha({ validade: null, responsavel: '', lote: '', armazenamento: null })).toMatchObject({ validade: '—', responsavel: '—', lote: '—', conservacao: '—' });
  });
  it('o período tem limite, e fica com os dias mais novos', () => {
    expect(periodoDaFolha({ de: '2026-01-01', ate: '2026-12-24' })).toEqual({ de: '2026-09-24', ate: '2026-12-24', cortou: true });
    expect(periodoDaFolha({ de: '2026-12-01', ate: '2026-12-24' }).cortou).toBe(false);
  });
});

describe('a folha', () => {
  it('mais de mil etiquetas: todas no papel, vinte na tela, com o cabeçalho da casa', async () => {
    banco.etiquetas = Array.from({ length: 1203 }, (_, i) => etq(`e${String(i).padStart(5, '0')}`));
    banco.descartes = [{ id: 'd1', dia: '2026-12-21', hora: '15:00', quando: '2026-12-21T18:00:00Z', item_nome: 'Arroz', quantidade: 2, unidade: 'kg', motivo: 'Queimou', responsavel: 'João' }];
    await abrir();
    const [etiquetas, perdas] = papel();
    expect(etiquetas).toHaveLength(1203);
    expect(etiquetas[0]).toEqual(['Molho', 'Refrigerado', '20/12/2026 09:30', '23/12/2026 09:30', '—', 'Maria', '1']);
    expect(perdas).toEqual([['21/12/2026 15:00', 'Arroz', '2 kg', 'Queimou', 'João']]);
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    expect(document.querySelector('.relatorio-print-cabecalho').textContent).toMatch(/Casa Exemplo.*11\.222\.333\/0001-81.*Rua A, 1/);
    expect(banco.filtros.slice(0, 2)).toEqual([['impresso_em', '2026-11-25'], ['impresso_em', '2026-12-24']]);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir ou salvar em PDF' }));
    expect(window.print).toHaveBeenCalledTimes(1);
  });

  it('duas casas: cada folha leva só as etiquetas e o CNPJ dela', async () => {
    casa.app.unidades = [{ id: 'u2', nome: 'Filial', cnpj: '99888777000166', endereco: 'Rua B, 2', cozinha: 'inst_2' }];
    casa.app.estoques.push({ id: 'inst_2', unidade: 'u2' });
    banco.etiquetas = [etq('a'), etq('b', { nome: 'Caldo' }, 'inst_2')];
    await abrir();
    expect(papel()[0].map(l => l[0])).toEqual(['Molho']);
    await userEvent.click(screen.getByRole('button', { name: 'Filial' }));
    expect(papel()[0].map(l => l[0])).toEqual(['Caldo']);
    expect(document.querySelector('.relatorio-print-cabecalho').textContent).toMatch(/Filial.*99\.888\.777\/0001-66.*Rua B, 2/);
  });

  it('sem internet: diz, não oferece imprimir, e tenta de novo', async () => {
    banco.falha = true;
    await abrir();
    expect(screen.getByText(/Não consegui carregar/)).toBeTruthy();
    expect(papel()).toEqual([]);
    expect(screen.queryByRole('button', { name: /Imprimir/ })).toBeNull();
    banco.falha = false; banco.etiquetas = [etq('a')];
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(papel()[0]).toHaveLength(1));
  });
});
