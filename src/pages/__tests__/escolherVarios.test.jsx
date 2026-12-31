// @vitest-environment jsdom
// "ESCOLHER VÁRIOS" DOS ITENS PRONTOS (31/12/2026): marca, confere os prazos
// numa janela só e cadastra tudo; o que já existe não duplica.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ valor: null }));
vi.mock('../../lib/supabase', () => ({ supabase: new Proxy({}, { get: (_, k) => { throw new Error(`tocou o banco: ${String(k)}`); } }) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => auth.valor }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));

import { AppProvider, useApp } from '../../store/AppContext';
import { UIProvider } from '../../store/UIContext';
import { OperadorProvider } from '../../store/OperadorContext';
import { BIBLIOTECA_ETIQUETAS } from '../../data/bibliotecaEtiquetas';
import Itens from '../etiquetas/Itens';

let app;
const espiar = (v) => { app = v; };
const Sonda = () => { espiar(useApp()); return null; };
const botao = (name) => screen.getByRole('button', { name });
const daBib = (nome) => BIBLIOTECA_ETIQUETAS.find(i => i.nome === nome);
const abrir = (produtos) => {
  localStorage.setItem('pe::demo::produtos', JSON.stringify(produtos));
  render(<MemoryRouter><UIProvider><AppProvider><OperadorProvider><Sonda /><Itens /></OperadorProvider></AppProvider></UIProvider></MemoryRouter>);
  fireEvent.click(botao('Adicionar prontos'));
  fireEvent.click(botao('Escolher vários'));
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('pe::demo::pessoas', '[]');
  auth.valor = {
    sessao: { usuarioId: 'demo', restauranteId: 'demo', restauranteNome: 'Casa', cargo: 'diretoria', produto: 'etiquetas', demo: true },
    impersonando: null, temPermissao: () => true, administracaoAberta: true, fecharAdministracao: () => {}, admFechaEm: () => 0,
  };
});
afterEach(cleanup);

describe('escolher vários prontos', () => {
  it('nada é cadastrado antes da conferência, e o prazo mudado ali é o que vale', () => {
    abrir([]);
    expect(botao('Conferir').disabled).toBe(true);
    fireEvent.click(botao('Marcar Picanha (porção)'));
    fireEvent.click(botao('Marcar Ganache'));
    expect(botao('Marcar Ganache').getAttribute('aria-pressed')).toBe('true');
    expect(app.produtos).toHaveLength(0);

    fireEvent.click(botao('Conferir 2 itens'));
    const janela = within(screen.getByRole('dialog'));
    const campo = janela.getByLabelText(/^Ganache, .*: dias$/);
    expect(campo.value).toBe(String(daBib('Ganache').prazos.refrigerado));
    fireEvent.change(campo, { target: { value: '3' } });
    fireEvent.click(janela.getByRole('button', { name: 'Adicionar 2 itens' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(app.produtos.map(p => p.nome).sort()).toEqual(['Ganache', 'Picanha (porção)']);
    const g = app.produtos.find(p => p.nome === 'Ganache');
    expect([g.id, g.ativo, g.metodos[0].dias, g.prazos.refrigerado]).toEqual([`bib_${daBib('Ganache').id}`, true, 3, 3]);
    expect(app.categorias).toContain(g.categoria);
  });

  it('fica igual ao cadastrado um por um pela ficha', () => {
    abrir([]);
    const nomes = ['Picanha inteira', 'Ganache', BIBLIOTECA_ETIQUETAS.find(i => i.tipoData === 'abertura' && !i.valeEmbalagem).nome, BIBLIOTECA_ETIQUETAS.find(i => i.valeEmbalagem).nome];
    nomes.forEach(n => fireEvent.click(botao(`Marcar ${n}`)));
    fireEvent.click(botao('Conferir 4 itens'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Adicionar 4 itens' }));
    const juntos = [...app.produtos].sort((a, b) => a.id.localeCompare(b.id));
    cleanup(); localStorage.removeItem('pe::demo::produtos');

    abrir([]);
    fireEvent.click(botao('Cancelar escolha'));
    nomes.forEach(n => {
      if (!screen.queryByRole('button', { name: `${n} — Adicionar` })) fireEvent.click(botao('Adicionar prontos'));
      fireEvent.click(botao(`${n} — Adicionar`));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Adicionar' }));
    });
    expect(juntos).toEqual([...app.produtos].sort((a, b) => a.id.localeCompare(b.id)));
  });

  it('marca o grupo todo sem o que a casa já tem, e o removido volta em vez de duplicar', () => {
    const bovinos = BIBLIOTECA_ETIQUETAS.filter(i => i.categoria === 'BOVINOS');
    const pronto = (i, ativo) => ({ id: `bib_${i.id}`, nome: i.nome, categoria: 'BOVINOS', unidade: 'kg', tipoData: 'fabricacao', prazos: { congelado: 33 }, armazenamentoPadrao: 'congelado', ativo });
    abrir([pronto(bovinos[0], true), pronto(bovinos[1], false)]);
    fireEvent.click(botao('Marcar todos de BOVINOS'));
    fireEvent.click(botao(`Conferir ${bovinos.length - 1} itens`));
    fireEvent.click(botao(`Tirar ${bovinos[2].nome}`));
    fireEvent.click(botao(`Adicionar ${bovinos.length - 2} itens`));
    const ids = app.produtos.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(app.produtos).toHaveLength(bovinos.length - 1);
    expect(app.produtos[0].prazos.congelado).toBe(33); // o que já estava não mudou
    expect(app.produtos[1].ativo).toBe(true);
    expect(ids).not.toContain(`bib_${bovinos[2].id}`);
  });

  it('com prazo mudado, voltar pergunta antes; os itens continuam marcados', async () => {
    abrir([]);
    fireEvent.click(botao('Marcar Ganache'));
    fireEvent.click(botao('Conferir 1 item'));
    fireEvent.change(screen.getByLabelText(/^Ganache, .*: dias$/), { target: { value: '2' } });
    fireEvent.click(botao('Voltar'));
    expect(await screen.findByText('Voltar sem adicionar?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await vi.waitFor(() => expect(screen.queryByText('Voltar sem adicionar?')).toBeNull());
    expect(screen.getByLabelText(/^Ganache, .*: dias$/).value).toBe('2');
    expect(app.produtos).toHaveLength(0);
  });
});
