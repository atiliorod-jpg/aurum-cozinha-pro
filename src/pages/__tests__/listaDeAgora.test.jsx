// @vitest-environment jsdom
// =====================================================================
//  A LISTA DE AGORA, E NÃO A DE QUANDO A PERGUNTA ABRIU (23/12/2026)
//
//  Toda remoção pergunta antes. Enquanto a pergunta está na tela, outro
//  aparelho da casa pode cadastrar alguma coisa, e ela chega aqui na hora. As
//  telas gravavam a lista que tinham quando a pergunta abriu, sem o que acabou
//  de chegar: o item do outro aparelho saía da casa inteira, em silêncio.
//
//  As telas são as de verdade, no AppProvider de verdade (na demonstração).
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as XLSX from 'xlsx';

const auth = vi.hoisted(() => ({ valor: null }));
vi.mock('../../lib/supabase', () => ({ supabase: new Proxy({}, { get: (_, k) => { throw new Error(`tocou o banco: ${String(k)}`); } }) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => auth.valor }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));

import { AppProvider, useApp } from '../../store/AppContext';
import { UIProvider, useUI } from '../../store/UIContext';
import { OperadorProvider } from '../../store/OperadorContext';
import { listarArmazenamentos } from '../../utils/armazenamento';
import { listarEstados } from '../../utils/metodos';
import { salvarEstoque } from '../../utils/instancias';
import { CartaoArmazenamentos, CartaoEstados } from '../../components/config/CartoesConfig';
import { CartaoDestinosSaida, CartaoDestinosApara, CartaoReceitas } from '../../components/config/CartoesEstoque';
import OrganizarGrupos from '../../components/OrganizarGrupos';
import PlanilhaDeItens from '../../components/PlanilhaDeItens';
import Estoques from '../Estoques';
import Itens from '../etiquetas/Itens';

let app;
const espiar = (v) => { app = v; };
function Tela({ nome }) {
  const a = useApp();
  const { toast, confirm } = useUI();
  espiar(a);
  const conserva = { prefs: a.prefs, setPref: a.setPref, toast, confirm };
  switch (nome) {
    case 'itens': return <Itens />;
    case 'planilha': return <PlanilhaDeItens soEtiq aoFechar={() => {}} />;
    case 'grupos': return <OrganizarGrupos produtos={a.produtos} setProdutos={a.setProdutos} categorias={a.categorias} setCategorias={a.setCategorias} aoFechar={() => {}} />;
    case 'saidas': return <CartaoDestinosSaida />;
    case 'aparas': return <CartaoDestinosApara />;
    case 'receitas': return <CartaoReceitas />;
    case 'cozinhas': return <Estoques />;
    case 'armazenamentos': return <CartaoArmazenamentos {...conserva} />;
    default: return <CartaoEstados {...conserva} />;
  }
}

const montar = (nome, produto = 'completo') => {
  auth.valor = {
    sessao: { usuarioId: 'demo', restauranteId: 'demo', restauranteNome: 'Casa', cargo: 'diretoria', produto, demo: true },
    impersonando: null, temPermissao: () => true, administracaoAberta: true, fecharAdministracao: () => {}, admFechaEm: () => 0,
  };
  return render(<MemoryRouter><UIProvider><AppProvider><OperadorProvider><Tela nome={nome} /></OperadorProvider></AppProvider></UIProvider></MemoryRouter>);
};
/** Outro aparelho gravou: a mudança chega aqui com a pergunta aberta. */
const doOutroAparelho = (f) => act(async () => { f(); });
const responder = (nome) => act(async () => {
  fireEvent.click(within(screen.getAllByRole('dialog').at(-1)).getByRole('button', { name: nome }));
});
const item = (id, nome, mais = {}) => ({ id, nome, ativo: true, unidade: 'kg', categoria: 'MOLHOS', prazos: { refrigerado: 5 }, ...mais });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('pe::demo::pessoas', '[]');
});
afterEach(cleanup);

describe('remover, com outro aparelho gravando enquanto a pergunta está aberta', () => {
  it('um item', async () => {
    localStorage.setItem('pe::demo::produtos', JSON.stringify([item('a', 'Alho')]));
    montar('itens', 'etiquetas');
    fireEvent.click(screen.getByRole('button', { name: /^Alho/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Remover/ }));
    await doOutroAparelho(() => app.setProdutos([...app.produtos, item('b', 'Bacon')]));
    await responder('Remover');
    expect(app.produtos.map(p => [p.id, p.ativo])).toEqual([['a', false], ['b', true]]);
  });

  it('um grupo', async () => {
    localStorage.setItem('pe::demo::produtos', JSON.stringify([item('a', 'Alho', { grupos: ['MOLHOS', 'JANTAR'] })]));
    localStorage.setItem('pe::demo::categorias', JSON.stringify(['MOLHOS', 'JANTAR']));
    montar('grupos', 'etiquetas');
    fireEvent.click(screen.getByRole('button', { name: /Remover.*JANTAR/ }));
    await doOutroAparelho(() => { app.setProdutos([...app.produtos, item('b', 'Bacon')]); app.setCategorias([...app.categorias, 'CEIA']); });
    await responder('Remover');
    expect(app.produtos.map(p => p.id)).toEqual(['a', 'b']);
    expect(app.produtos[0].grupos).toEqual(['MOLHOS']);
    expect(app.categorias).toEqual(['MOLHOS', 'CEIA']);
  });

  it('um grupo que, nesse meio-tempo, virou o único de um item: o grupo fica, com o aviso', async () => {
    localStorage.setItem('pe::demo::produtos', JSON.stringify([item('a', 'Alho', { grupos: ['MOLHOS', 'JANTAR'] })]));
    localStorage.setItem('pe::demo::categorias', JSON.stringify(['MOLHOS', 'JANTAR']));
    montar('grupos', 'etiquetas');
    fireEvent.click(screen.getByRole('button', { name: /Remover.*JANTAR/ }));
    await doOutroAparelho(() => app.setProdutos([...app.produtos, item('b', 'Bacon', { categoria: 'JANTAR' })]));
    await responder('Remover');
    expect(app.categorias).toEqual(['MOLHOS', 'JANTAR']);
    expect(app.produtos.map(p => p.id)).toEqual(['a', 'b']);
    expect(app.produtos[0].grupos).toEqual(['MOLHOS', 'JANTAR']);
    expect(screen.getByText(/1 item só está no grupo "JANTAR"/)).toBeTruthy();
  });

  it.each([
    ['um destino de saída', 'saidas', () => app.locais.map(l => l.nome), () => app.setLocais([...app.locais, { id: 'novo', nome: 'Novo' }]), 'Novo'],
    ['um destino de apara', 'aparas', () => app.destinos.map(d => d.label), () => app.setDestinos([...app.destinos, { cod: 'NOV', label: 'Novo' }]), 'Novo'],
    ['um armazenamento', 'armazenamentos', () => listarArmazenamentos(app.prefs).map(a => a.nome),
      () => app.setPref('armazenamentos', [...listarArmazenamentos(app.prefs), { id: 'novo', nome: 'Novo', faixa: '' }]), 'Novo'],
    ['um estado de conservação', 'estados', () => listarEstados(app.prefs).map(e => e.nome),
      () => app.setPref('estadosConservacao', [...listarEstados(app.prefs), { id: 'novo', nome: 'Novo' }]), 'Novo'],
  ])('%s', async (_, tela, nomes, gravar, novo) => {
    montar(tela);
    const antes = nomes();
    const botao = screen.getAllByRole('button', { name: /^Remover / })[0];
    const alvo = botao.getAttribute('aria-label').replace('Remover ', '');
    expect(antes).toContain(alvo);
    fireEvent.click(botao);
    await doOutroAparelho(gravar);
    await responder('Remover');
    expect(nomes()).toEqual([...antes.filter(n => n !== alvo), novo]);
  });

  it('uma receita de produção', async () => {
    localStorage.setItem('pe::demo::producoes', JSON.stringify([{ id: 'r1', nome: 'Molho branco', ingredientes: [] }]));
    montar('receitas');
    fireEvent.click(screen.getByRole('button', { name: /Excluir/ }));
    await doOutroAparelho(() => app.setProducoes([...app.producoes, { id: 'r2', nome: 'Caldo', ingredientes: [] }]));
    await responder('Excluir');
    expect(app.producoes.map(r => r.nome)).toEqual(['Caldo']);
  });

  it('arquivar uma cozinha', async () => {
    let doc = salvarEstoque(null, { id: 'producao#abcd', tipo: 'producao', nome: 'Bar', criadoEm: 1 });
    localStorage.setItem('pe::demo::estoques', JSON.stringify(doc));
    montar('cozinhas');
    fireEvent.click(screen.getAllByRole('button', { name: /^Arquivar/ })[0]);
    await doOutroAparelho(() => app.setEstoquesDoc(salvarEstoque(app.estoquesDoc, { id: 'producao#efgh', tipo: 'producao', nome: 'Terraço', criadoEm: 2 })));
    await responder('Arquivar');
    doc = app.estoquesDoc;
    expect(doc.itens.map(e => [e.nome, !!e.arquivado])).toEqual([['Bar', true], ['Terraço', false]]);
  });
});

describe('importar a planilha', () => {
  it('soma com o item que chegou enquanto a pergunta estava aberta', async () => {
    localStorage.setItem('pe::demo::produtos', JSON.stringify([item('a', 'Alho')]));
    localStorage.setItem('pe::demo::categorias', JSON.stringify(['MOLHOS']));
    montar('planilha', 'etiquetas');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Nome *', 'Grupo *'], ['Cebola', 'HORTI']]), 'Itens');
    const arquivo = new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], 'itens.xlsx');
    fireEvent.change(screen.getByLabelText('Arquivo da planilha'), { target: { files: [arquivo] } });
    await screen.findByRole('dialog', { name: 'Importar planilha' });
    await doOutroAparelho(() => { app.setProdutos([...app.produtos, item('b', 'Bacon')]); app.setCategorias([...app.categorias, 'CEIA']); });
    await responder('Importar');
    expect(app.produtos.map(p => p.nome)).toEqual(['Alho', 'Bacon', 'Cebola']);
    expect(app.categorias).toEqual(['MOLHOS', 'CEIA', 'HORTI']);
  });
});

// ⚠️ O MESMO PRONTO, DUAS VEZES, COM NOMES DA CASA: são dois itens
describe('adicionar o mesmo item pronto de novo', () => {
  const adicionar = async (nome, { chamar = nome, dias } = {}) => {
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar prontos' }));
    fireEvent.change(screen.getByLabelText('Buscar item'), { target: { value: nome } });
    fireEvent.click(screen.getByRole('button', { name: `${nome} — Adicionar` }));
    const ficha = screen.getByRole('dialog');
    fireEvent.change(within(ficha).getByLabelText('Nome'), { target: { value: chamar } });
    fireEvent.change(within(ficha).getAllByLabelText('Dias')[0], { target: { value: dias } });
    await act(async () => { fireEvent.click(within(ficha).getByRole('button', { name: 'Adicionar' })); });
  };
  const ativos = () => app.produtos.filter(p => p.ativo !== false).map(p => [p.nome, p.metodos[0].dias]);
  beforeEach(() => localStorage.setItem('pe::demo::produtos', '[]'));

  it('com outro nome: ficam os dois, cada um com o prazo dele', async () => {
    montar('itens', 'etiquetas');
    await adicionar('Molho de tomate da casa', { chamar: 'Molho da pizza', dias: '5' });
    await adicionar('Molho de tomate da casa', { chamar: 'Molho do bar', dias: '3' });
    expect(ativos()).toEqual([['Molho da pizza', 5], ['Molho do bar', 3]]);
    expect(new Set(app.produtos.map(p => p.id)).size).toBe(2);
  });

  it('depois de removido: volta o mesmo item, sem gêmeo escondido', async () => {
    montar('itens', 'etiquetas');
    await adicionar('Molho de tomate da casa', { dias: '5' });
    const { id } = app.produtos[0];
    await act(async () => { app.setProdutos(app.produtos.map(p => ({ ...p, ativo: false }))); });
    await adicionar('Molho de tomate da casa', { dias: '4' });
    expect(app.produtos.map(p => p.id)).toEqual([id]);
    expect(ativos()).toEqual([['Molho de tomate da casa', 4]]);
  });
});
