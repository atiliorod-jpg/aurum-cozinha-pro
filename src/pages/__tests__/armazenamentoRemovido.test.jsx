// @vitest-environment jsdom
// =====================================================================
//  O ARMAZENAMENTO QUE A CASA REMOVEU, E O ITEM SEM PRAZO (23/12/2026)
//
//  • Remover um armazenamento em uso deixava a etiqueta sair SEM o modo de
//    conservar, e a janela de imprimir mostrava "camara_1".
//  • A lista, a ficha e a prévia diziam "sai sem vencimento" para o sal e a
//    farinha abertos, e o papel saía com 3 dias.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ valor: null }));
vi.mock('../../lib/supabase', () => ({ supabase: new Proxy({}, { get: (_, k) => { throw new Error(`tocou o banco: ${String(k)}`); } }) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => auth.valor }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));

import { AppProvider, useApp } from '../../store/AppContext';
import { UIProvider, useUI } from '../../store/UIContext';
import { OperadorProvider } from '../../store/OperadorContext';
import { CartaoArmazenamentos } from '../../components/config/CartoesConfig';
import EtiquetaPrint from '../../components/EtiquetaPrint';
import Etiquetas from '../Etiquetas';
import Itens from '../etiquetas/Itens';

let app;
const espiar = (v) => { app = v; };
const Sonda = () => { espiar(useApp()); return null; };
function Cartao() {
  const { prefs, setPref } = useApp();
  const { toast, confirm } = useUI();
  return <CartaoArmazenamentos prefs={prefs} setPref={setPref} toast={toast} confirm={confirm} />;
}
const montar = (tela) => render(
  <MemoryRouter><UIProvider><AppProvider><OperadorProvider>
    <Sonda />{tela}<EtiquetaPrint />
  </OperadorProvider></AppProvider></UIProvider></MemoryRouter>);

const DA_CASA = [
  { id: 'congelado', nome: 'Congelado', faixa: '-18°C' },
  { id: 'camara_fria_1', nome: 'Câmara fria 1', faixa: '0 a 4°C' },
];
const metodo = (armazenamento, dias) => ({ id: armazenamento, armazenamento, estado: '', dias, horas: 0, minutos: 0, mostrarHora: true });
const item = (nome, metodos, mais = {}) => ({
  id: nome.toLowerCase(), nome, categoria: 'MOLHOS', unidade: 'kg', ativo: true, tipoData: 'fabricacao',
  armazenamentoPadrao: metodos[0].armazenamento, metodos, prazos: Object.fromEntries(metodos.map(m => [m.armazenamento, m.dias])), ...mais,
});
const guardar = (chave, valor) => localStorage.setItem(`pe::demo::${chave}`, JSON.stringify(valor));

beforeEach(() => {
  localStorage.clear();
  guardar('pessoas', []);
  auth.valor = {
    sessao: { usuarioId: 'demo', restauranteId: 'demo', restauranteNome: 'Casa', cargo: 'diretoria', produto: 'etiquetas', demo: true },
    impersonando: null, temPermissao: () => true, administracaoAberta: true, fecharAdministracao: () => {}, admFechaEm: () => 0,
  };
});
afterEach(cleanup);

describe('remover um armazenamento em uso', () => {
  const remover = () => fireEvent.click(screen.getByRole('button', { name: 'Remover Câmara fria 1' }));

  it('item que só tem prazo nele trava a remoção, e o aviso diz qual', () => {
    guardar('prefs', { armazenamentos: DA_CASA });
    guardar('produtos', [item('Molho', [metodo('camara_fria_1', 5)]), item('Caldo', [metodo('camara_fria_1', 3), metodo('congelado', 30)])]);
    montar(<Cartao />);
    remover();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/1 item só usa "Câmara fria 1": Molho\./)).toBeTruthy();
    expect(app.prefs.armazenamentos.map(a => a.id)).toContain('camara_fria_1');
  });

  it('com outro método em todos os itens (ou o item já removido), pergunta e remove', async () => {
    guardar('prefs', { armazenamentos: DA_CASA });
    guardar('produtos', [
      item('Caldo', [metodo('camara_fria_1', 3), metodo('congelado', 30)]),
      item('Antigo', [metodo('camara_fria_1', 5)], { ativo: false }),
    ]);
    montar(<Cartao />);
    remover();
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remover' })); });
    expect(app.prefs.armazenamentos.map(a => a.id)).not.toContain('camara_fria_1');
  });
});

describe('a etiqueta de um armazenamento que já não existe', () => {
  it('sai com o nome dele, na janela e no papel, e nunca com o código', () => {
    guardar('prefs', { armazenamentos: DA_CASA.slice(0, 1) });
    guardar('produtos', [item('Molho', [metodo('camara_fria_1', 5)])]);
    montar(<Etiquetas />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Imprimir etiqueta de Molho' })[0]);
    const janela = screen.getByRole('dialog');
    expect(janela.textContent).toContain('Camara fria 1 · 5 dias');
    expect(janela.textContent).not.toContain('camara_fria_1');
    expect(janela.querySelector('.etiqueta-label').textContent).toContain('CAMARA FRIA 1');
  });
});

describe('item sem prazo: a tela diz o que o papel faz', () => {
  const papel = (nome) => {
    fireEvent.click(screen.getAllByRole('button', { name: `Imprimir etiqueta de ${nome}` })[0]);
    return screen.getByRole('dialog').querySelector('.etiqueta-label').textContent;
  };
  const sal = item('Sal', [metodo('congelado', 0)], { tipoData: 'abertura' });
  const sopa = item('Sopa', [metodo('congelado', 0)]);

  it('aberto: 3 dias, na lista, na ficha e na prévia', () => {
    guardar('produtos', [sal]);
    const { unmount } = montar(<Itens />);
    expect(screen.getByText(/1 item está sem prazo de validade/).textContent).toContain('sai com 3 dias, a sugestão para produto aberto.');
    fireEvent.click(screen.getByRole('button', { name: /^Sal/ }));
    const ficha = screen.getByRole('dialog');
    expect(ficha.textContent).toContain('Sem prazo, a etiqueta sai com 3 dias, a sugestão para produto aberto.');
    fireEvent.click(within(ficha).getByRole('button', { name: 'Ver etiqueta' }));
    expect(ficha.querySelector('.etiqueta-label').textContent).toContain('VALIDADE');
    expect(ficha.textContent).toContain('Sem prazo: sai com 3 dias');
    unmount();
    montar(<Etiquetas />);
    expect(screen.getAllByText(/sem prazo cadastrado — sai com 3 dias/).length).toBeGreaterThan(0);
    expect(papel('Sal')).toContain('VALIDADE');
  });

  it('manipulado: sem vencimento', () => {
    guardar('produtos', [sopa]);
    const { unmount } = montar(<Itens />);
    expect(screen.getByText(/1 item está sem prazo de validade/).textContent).toContain('sai sem data de vencimento.');
    fireEvent.click(screen.getByRole('button', { name: /^Sopa/ }));
    expect(screen.getByRole('dialog').textContent).toContain('Sem prazo, a etiqueta sai sem data de vencimento.');
    unmount();
    montar(<Etiquetas />);
    expect(papel('Sopa')).not.toContain('VALIDADE');
  });

  it('um de cada: a lista diz as duas coisas', () => {
    guardar('produtos', [sal, sopa]);
    montar(<Itens />);
    expect(screen.getByText(/2 itens estão sem prazo de validade/).textContent)
      .toContain('sai sem data de vencimento; nos de abertura, com 3 dias, a sugestão para produto aberto.');
  });
});
