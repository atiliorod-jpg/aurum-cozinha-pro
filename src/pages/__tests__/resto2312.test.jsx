// @vitest-environment jsdom
// =====================================================================
//  O QUE A CONFERÊNCIA DE 23/12/2026 ACHOU NAS TELAS DE ITENS
//
//  O Voltar do Android com janela aberta, a busca digitada no plural, a
//  planilha que abria no armazenamento errado e o "Voltar ao padrão" que
//  apagava os armazenamentos da casa num toque. Telas e contextos de verdade.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, act, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Routes, Route, Link } from 'react-router-dom';
import * as XLSX from 'xlsx';

const auth = vi.hoisted(() => ({ valor: null }));
vi.mock('../../lib/supabase', () => ({ supabase: new Proxy({}, { get: (_, k) => { throw new Error(`tocou o banco: ${String(k)}`); } }) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => auth.valor }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));

import { AppProvider, useApp } from '../../store/AppContext';
import { UIProvider, useUI } from '../../store/UIContext';
import { OperadorProvider } from '../../store/OperadorContext';
import EtiquetaPrint from '../../components/EtiquetaPrint';
import PlanilhaDeItens from '../../components/PlanilhaDeItens';
import { CartaoArmazenamentos, CartaoEstados } from '../../components/config/CartoesConfig';
import Etiquetas from '../Etiquetas';
import Itens from '../etiquetas/Itens';
import { casaBusca } from '../../utils/busca';
import { colunasDoModelo } from '../../utils/planilhaItens';
import { armazenamentosAtivos } from '../../utils/armazenamento';
import { BIBLIOTECA_ETIQUETAS, buscarNaBiblioteca } from '../../data/bibliotecaEtiquetas';

const guardar = (chave, valor) => localStorage.setItem(`pe::demo::${chave}`, JSON.stringify(valor));
const metodo = (armazenamento, dias) => ({ id: armazenamento, armazenamento, estado: '', dias, horas: 0, minutos: 0, mostrarHora: true });
const molho = { id: 'molho', nome: 'Molho', categoria: 'MOLHOS', unidade: 'kg', ativo: true, tipoData: 'fabricacao', armazenamentoPadrao: 'refrigerado', prazos: { refrigerado: 3 } };

let app;
const espiar = (v) => { app = v; };
const Sonda = () => { espiar(useApp()); return null; };
const Cascas = ({ children }) => <UIProvider><AppProvider><OperadorProvider><Sonda />{children}<EtiquetaPrint /></OperadorProvider></AppProvider></UIProvider>;
const montar = (tela) => render(<MemoryRouter><Cascas>{tela}</Cascas></MemoryRouter>);

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  guardar('pessoas', []); guardar('produtos', [molho]);
  auth.valor = {
    sessao: { usuarioId: 'demo', restauranteId: 'demo', restauranteNome: 'Casa', cargo: 'diretoria', produto: 'etiquetas', demo: true },
    impersonando: null, temPermissao: () => true, administracaoAberta: true, fecharAdministracao: () => {}, admFechaEm: () => 0,
  };
});
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });

describe('o Voltar do Android com uma janela aberta', () => {
  const comRotas = () => render(
    <BrowserRouter><Cascas>
      <nav><Link to="/">aba Imprimir</Link><Link to="/itens">aba Meus itens</Link></nav>
      <Routes><Route path="/" element={<Etiquetas />} /><Route path="/itens" element={<Itens />} /></Routes>
    </Cascas></BrowserRouter>);
  const voltar = () => act(async () => { window.history.back(); await new Promise(r => setTimeout(r, 60)); });
  const novoItem = () => {
    fireEvent.click(screen.getByText('aba Meus itens'));
    fireEvent.click(screen.getAllByRole('button', { name: /^Novo item|Criar/ })[0]);
    return within(screen.getByRole('dialog')).getByLabelText('Nome');
  };

  it('ficha preenchida: pergunta antes, e "Continuar" fica com o que foi digitado', async () => {
    comRotas();
    fireEvent.change(novoItem(), { target: { value: 'Molho de tomate da casa' } });
    await voltar();
    expect(screen.getByText('Sair sem salvar?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await waitFor(() => expect(screen.queryByText('Sair sem salvar?')).toBeNull());
    expect(within(screen.getByRole('dialog')).getByLabelText('Nome').value).toBe('Molho de tomate da casa');
    // o segundo Voltar também é da ficha
    await voltar();
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe('/itens');
  });

  it('ficha sem mudança: fecha sem perguntar, e a tela é a mesma', async () => {
    comRotas(); novoItem();
    await voltar();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.pathname).toBe('/itens');
  });

  it('janela de imprimir: fecha, e atrás continua a tela de imprimir', async () => {
    comRotas();
    fireEvent.click(screen.getByText('aba Meus itens'));
    fireEvent.click(screen.getByText('aba Imprimir'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Imprimir etiqueta de Molho' })[0]);
    await waitFor(() => screen.getByRole('dialog'));
    await voltar();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('abrir e fechar vinte vezes não enche o histórico: sobra um passo só', async () => {
    comRotas();
    fireEvent.click(screen.getByText('aba Meus itens'));
    fireEvent.click(screen.getByText('aba Imprimir'));
    const antes = window.history.length;
    for (let i = 0; i < 20; i++) {
      fireEvent.click(screen.getAllByRole('button', { name: 'Imprimir etiqueta de Molho' })[0]);
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fechar' }));
    }
    expect(window.history.length - antes).toBe(1);
    await voltar(); // o passo que sobrou
    expect(window.location.pathname).toBe('/');
    await voltar();
    expect(window.location.pathname).toBe('/itens');
  });
});

describe('a busca digitada', () => {
  it.each([['muçarela', 'Queijo mussarela'], ['tomates', 'Tomate'], ['limões', 'Limão'], ['camarões', 'Camarão limpo'], ['queijos', 'Queijo mussarela'], ['pães', 'Pão francês']])(
    '"%s" acha %s', (digitado, nome) => { expect(casaBusca(digitado, nome)).toBe(true); });

  it('a primeira palavra de cada item pronto, no plural, acha o item', () => {
    const plural = (p) => (p === 'Pão' ? 'Pães' : /ão$/.test(p) ? `${p.slice(0, -2)}ões` : /[aeiou]$/i.test(p) ? `${p}s` : /[aeiou]l$/.test(p) ? `${p.slice(0, -1)}is` : /m$/.test(p) ? `${p.slice(0, -1)}ns` : /[rz]$/.test(p) ? `${p}es` : p);
    const sem = BIBLIOTECA_ETIQUETAS.filter(b => !buscarNaBiblioteca(plural(b.nome.split(' ')[0])).includes(b)).map(b => b.nome);
    expect(sem).toEqual([]);
  });

  it('não vira busca frouxa: "paulo" não traz a Paula, nem "limão" o camarão', () => {
    expect(casaBusca('paulo', 'Paula')).toBe(false);
    expect(casaBusca('limão', 'Camarão limpo')).toBe(false);
    expect(casaBusca('ovo', 'Ova de peixe')).toBe(false);
  });
});

describe('a planilha de itens', () => {
  const arquivo = (linhas) => {
    const cols = colunasDoModelo({ armazenamentos: armazenamentosAtivos({}), comEstoque: false });
    const ws = XLSX.utils.aoa_to_sheet([['MEUS ITENS'], cols.map(c => c.g), cols.map(c => c.t), ...linhas.map(l => cols.map(c => l[c.k] ?? ''))]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Itens');
    return new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], 'meus_itens.xlsx');
  };
  const importar = async (linha) => {
    const { unmount } = montar(<PlanilhaDeItens soEtiq aoFechar={() => {}} />);
    await act(async () => { fireEvent.change(screen.getByLabelText('Arquivo da planilha'), { target: { files: [arquivo([linha])] } }); });
    fireEvent.click(await screen.findByRole('button', { name: 'Importar' }, { timeout: 8000 }));
    await screen.findByText(/Planilha importada/);
    unmount();
    montar(<Etiquetas />);
    fireEvent.click(screen.getAllByRole('button', { name: `Imprimir etiqueta de ${linha.nome}` })[0]);
    return screen.getByRole('dialog').querySelector('.etiqueta-label').textContent;
  };

  it('Congelado 90 trocado por Refrigerado 3: abre no refrigerado, com validade', async () => {
    guardar('produtos', [{ id: 'caldo', nome: 'Caldo', categoria: 'MOLHOS', unidade: 'kg', ativo: true, tipoData: 'fabricacao', armazenamentoPadrao: 'congelado', prazos: { congelado: 90 }, valCongelado: 90, metodos: [metodo('congelado', 90)] }]);
    const papel = await importar({ nome: 'Caldo', categoria: 'MOLHOS', unidade: 'kg', tipoData: 'manipulação', 'prazo:refrigerado': 3 });
    expect(papel).toMatch(/REFRIGERADO/); expect(papel).toMatch(/VALIDADE/);
  }, 20_000);

  it('arroz aberto, sem prazo: sai em temperatura ambiente, não congelado', async () => {
    const papel = await importar({ nome: 'Arroz', categoria: 'SECOS', unidade: 'kg', tipoData: 'abertura' });
    expect(papel).toMatch(/AMBIENTE/); expect(papel).not.toMatch(/CONGELADO/);
  }, 20_000);
});

describe('Administração > Etiqueta: "Voltar ao padrão"', () => {
  function Cartao({ qual: Qual }) {
    const { prefs, setPref } = useApp();
    const { toast, confirm } = useUI();
    return <Qual prefs={prefs} setPref={setPref} toast={toast} confirm={confirm} />;
  }
  const DA_CASA = [
    { id: 'congelado', nome: 'Congelado', faixa: '-22°C', fixo: true }, { id: 'refrigerado', nome: 'Refrigerado', faixa: '1 a 4°C', fixo: true },
    { id: 'camara_fria_1', nome: 'Câmara fria 1', faixa: '0 a 4°C' }, { id: 'camara_fria_2', nome: 'Câmara fria 2', faixa: '0 a 4°C' },
  ];
  const ids = () => app.prefs.armazenamentos.map(a => a.id);
  const tocar = (nome) => act(async () => { fireEvent.click(screen.getByRole('button', { name: nome })); });

  it('item que só tem prazo nos que sairiam: não deixa, e diz qual', async () => {
    guardar('prefs', { armazenamentos: DA_CASA });
    guardar('produtos', [{ ...molho, armazenamentoPadrao: 'camara_fria_1', prazos: {}, metodos: [metodo('camara_fria_1', 5), metodo('camara_fria_2', 5)] }]);
    montar(<Cartao qual={CartaoArmazenamentos} />);
    await tocar('Voltar ao padrão');
    expect(screen.getByText(/1 item só usa "Câmara fria 1" ou "Câmara fria 2": Molho/)).toBeTruthy();
    expect(ids()).toEqual(DA_CASA.map(a => a.id));
  });

  it('pergunta antes, dizendo o que sai; "Cancelar" não muda nada', async () => {
    guardar('prefs', { armazenamentos: DA_CASA });
    montar(<Cartao qual={CartaoArmazenamentos} />);
    await tocar('Voltar ao padrão');
    expect(screen.getByRole('dialog').textContent).toMatch(/Saem da lista: Câmara fria 1, Câmara fria 2\./);
    await tocar('Cancelar');
    expect(ids()).toEqual(DA_CASA.map(a => a.id));
    await tocar('Voltar ao padrão');
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Voltar ao padrão' })); });
    expect(ids()).toEqual(['congelado', 'refrigerado', 'resfriado', 'ambiente']);
  });

  it('os estados também perguntam', async () => {
    guardar('prefs', { estadosConservacao: [{ id: 'buffet', nome: 'Buffet' }] });
    montar(<Cartao qual={CartaoEstados} />);
    await tocar('Voltar ao padrão');
    expect(screen.getByRole('dialog').textContent).toMatch(/Saem da lista: Buffet/);
    expect(app.prefs.estadosConservacao.map(e => e.id)).toEqual(['buffet']);
  });
});
