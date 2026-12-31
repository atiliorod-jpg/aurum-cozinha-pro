// @vitest-environment jsdom
// OS AVISOS DA FICHA DO ITEM (31/12/2026): preparo com mais de 5 dias na
// geladeira e nome que já está na lista. Os dois avisam e nenhum trava.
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
import Itens from '../etiquetas/Itens';
import { passaDoTetoDaGeladeira } from '../../utils/metodos';

let app;
const espiar = (v) => { app = v; };
const Sonda = () => { espiar(useApp()); return null; };

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('pe::demo::pessoas', '[]');
  auth.valor = {
    sessao: { usuarioId: 'demo', restauranteId: 'demo', restauranteNome: 'Casa', cargo: 'diretoria', produto: 'etiquetas', demo: true },
    impersonando: null, temPermissao: () => true, administracaoAberta: true, fecharAdministracao: () => {}, admFechaEm: () => 0,
  };
  render(<MemoryRouter><UIProvider><AppProvider><OperadorProvider><Sonda /><Itens /></OperadorProvider></AppProvider></UIProvider></MemoryRouter>);
});
afterEach(cleanup);

const ficha = () => within(screen.getByRole('dialog'));
const novo = () => { fireEvent.click(screen.getByRole('button', { name: /Novo item/ })); return ficha(); };
const escrever = (rotulo, valor) => fireEvent.change(ficha().getByLabelText(rotulo), { target: { value: valor } });
const LIMITE = /no máximo 5 dias na geladeira/;

describe('o teto de 5 dias', () => {
  it('vale para preparo refrigerado ou resfriado; aberto e congelado ficam de fora', () => {
    const m = (armazenamento, dias, horas = 0) => ({ armazenamento, dias, horas });
    expect(passaDoTetoDaGeladeira(m('refrigerado', 5), 'fabricacao')).toBe(false);
    expect(passaDoTetoDaGeladeira(m('refrigerado', '6'), 'fabricacao')).toBe(true);
    expect(passaDoTetoDaGeladeira(m('resfriado', 5, 1), 'fabricacao')).toBe(true);
    expect(passaDoTetoDaGeladeira(m('congelado', 90), 'fabricacao')).toBe(false);
    expect(passaDoTetoDaGeladeira(m('refrigerado', 30), 'abertura')).toBe(false);
    expect(passaDoTetoDaGeladeira(undefined, 'fabricacao')).toBe(false);
  });

  it('a ficha avisa e deixa salvar', () => {
    novo();
    escrever('Nome', 'Geleia da casa');
    escrever('Armazenamento', 'refrigerado');
    escrever('Dias', '5');
    expect(ficha().queryByText(LIMITE)).toBeNull();
    escrever('Dias', '10');
    expect(ficha().getByText(LIMITE)).toBeTruthy();
    fireEvent.click(ficha().getByRole('radio', { name: /Abertura/ }));
    expect(ficha().queryByText(LIMITE)).toBeNull();
    fireEvent.click(ficha().getByRole('radio', { name: /Manipulação/ }));
    fireEvent.click(ficha().getByRole('button', { name: 'Adicionar' }));
    expect(app.produtos.find(p => p.nome === 'Geleia da casa').metodos[0].dias).toBe(10);
  });
});

describe('nome repetido', () => {
  it('avisa sem olhar acento e maiúscula, some quando muda, e não reclama do próprio item', () => {
    const nome = app.produtos.find(p => p.ativo !== false).nome;
    novo();
    escrever('Nome', ` ${nome.toUpperCase()} `);
    expect(ficha().getByText(/Você já tem/).textContent).toContain(nome);
    escrever('Nome', `${nome} do bar`);
    expect(ficha().queryByText(/Você já tem/)).toBeNull();
    fireEvent.click(ficha().getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })[0]);
    expect(ficha().queryByText(/Você já tem/)).toBeNull();
  });
});
