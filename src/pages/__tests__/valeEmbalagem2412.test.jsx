// @vitest-environment jsdom
// "NÃO VENCE DEPOIS DE ABERTO" E A PERGUNTA ANTES DE TIRAR UMA DATA DA ETIQUETA
// (24/12/2026): a regra, a janela de imprimir, a reimpressão, a ficha e a planilha.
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
import { CartaoEtiquetas } from '../../components/config/CartoesConfig';
import EtiquetaPrint from '../../components/EtiquetaPrint';
import Etiquetas from '../Etiquetas';
import Itens from '../etiquetas/Itens';
import { montarCamposEtiqueta, itemDaReimpressao, valeAEmbalagem, prazoInicialDaEtiqueta, usandoSugestaoDeAbertura } from '../../utils/etiquetas';
import { colunasDoModelo, linhaDoItem, lerPlanilhaDeItens, mesclarItens } from '../../utils/planilhaItens';
import { BIBLIOTECA_ETIQUETAS } from '../../data/bibliotecaEtiquetas';

let app;
const espiar = (v) => { app = v; };
const Sonda = () => { espiar(useApp()); return null; };
function Cartao() {
  const { prefs, setPref } = useApp();
  const { toast } = useUI();
  return <CartaoEtiquetas prefs={prefs} setPref={setPref} toast={toast} />;
}
const montar = (tela) => render(
  <MemoryRouter><UIProvider><AppProvider><OperadorProvider>
    <Sonda />{tela}<EtiquetaPrint />
  </OperadorProvider></AppProvider></UIProvider></MemoryRouter>);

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

const br = (iso) => iso.split('-').reverse().join('/');
const daqui = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); };
const sal = (mais = {}) => item('Sal', [metodo('ambiente', 0)], { tipoData: 'abertura', valeEmbalagem: true, ...mais });
const abrir = (nome) => {
  fireEvent.click(screen.getAllByRole('button', { name: `Imprimir etiqueta de ${nome}` })[0]);
  return screen.getByRole('dialog');
};
const papel = () => screen.getByRole('dialog').querySelector('.etiqueta-label').textContent;

describe('"Não vence depois de aberto": a regra', () => {
  it('só para item de abertura, marcado e sem prazo no método escolhido', () => {
    expect(valeAEmbalagem(sal())).toBe(true);
    expect(valeAEmbalagem(sal({ valeEmbalagem: false }))).toBe(false);
    expect(valeAEmbalagem(sal({ tipoData: 'fabricacao' }))).toBe(false);
    expect(prazoInicialDaEtiqueta(sal()).dias).toBe(0);
    expect(prazoInicialDaEtiqueta(sal({ valeEmbalagem: false })).dias).toBe(3);
    expect(usandoSugestaoDeAbertura(sal(), 3)).toBe(false);
    // a embalagem que diz "após aberto, 30 dias" manda
    const comPrazo = sal({ metodos: [metodo('ambiente', 30)], metodoId: 'ambiente' });
    expect([valeAEmbalagem(comPrazo), prazoInicialDaEtiqueta(comPrazo).dias]).toEqual([false, 30]);
  });
  it('os itens prontos: seco marcado, e nenhum que estraga depois de aberto', () => {
    const marcados = BIBLIOTECA_ETIQUETAS.filter(i => i.valeEmbalagem);
    expect(marcados.length).toBeGreaterThan(20);
    expect(marcados.every(i => i.tipoData === 'abertura' && !Object.keys(i.prazos).length && i.armazenamentoSugerido === 'ambiente')).toBe(true);
    expect(marcados.filter(i => /leite|creme|queijo|molho|iogurte|requeij/i.test(i.nome))).toEqual([]);
  });
});

describe('na janela de imprimir', () => {
  beforeEach(() => guardar('produtos', [sal()]));
  it('em branco sai "VER EMBALAGEM"; digitada, sai a data dela, sem hora e uma vez só', () => {
    montar(<Etiquetas />);
    const janela = abrir('Sal');
    expect(papel()).toContain('VER EMBALAGEM');
    const data = daqui(200);
    fireEvent.change(within(janela).getByLabelText('Validade da embalagem'), { target: { value: data } });
    expect(papel()).not.toContain('VER EMBALAGEM');
    expect(papel().split(br(data))).toHaveLength(2);
    expect(papel()).not.toContain(`${br(data)} - `);
  });
  it('embalagem vencida: avisa para não usar', () => {
    montar(<Etiquetas />);
    const janela = abrir('Sal');
    fireEvent.change(within(janela).getByLabelText('Validade da embalagem'), { target: { value: daqui(-1) } });
    expect(janela.textContent).toContain(`Esta embalagem venceu em ${br(daqui(-1))}. Não use o produto.`);
  });
  it('com prazo no método, o campo não aparece e a conta é a de sempre', () => {
    guardar('produtos', [sal({ metodos: [metodo('ambiente', 30)], prazos: { ambiente: 30 } })]);
    montar(<Etiquetas />);
    const janela = abrir('Sal');
    expect(within(janela).queryByLabelText('Validade da embalagem')).toBeNull();
    expect(papel()).toContain(br(daqui(30)));
  });
});

describe('a reimpressão sai igual ao papel', () => {
  const refazer = (extra) => {
    const primeira = montarCamposEtiqueta({ nome: 'Sal', dataFabricacao: '2026-12-24', hora: '10:00', tipoData: 'abertura', valeEmbalagem: true, ...extra });
    const e = { id: 'k3f9x2ab', nome: 'Sal', fabricacao: primeira.dataFabricacao, hora: '10:00', tipoData: 'abertura', validade: primeira.validade,
      validadeSemHora: primeira.validadeSemHora, valeEmbalagem: primeira.daEmbalagem, valOriginal: primeira.valOriginal };
    const r = itemDaReimpressao(e);
    const segunda = montarCamposEtiqueta({ ...r, hora: r.horaOriginal, diasValidade: 0 });
    return [primeira, segunda].map(c => [c.validadeFmt, c.valOriginalFmt, c.dataFabricacaoFmt]);
  };
  it.each([['em branco', {}, 'VER EMBALAGEM'], ['com a data', { valOriginal: '2027-08-01' }, '01/08/2027']])('%s', (_, extra, validade) => {
    const [a, b] = refazer(extra);
    expect(a).toEqual([validade, '', '24/12/2026 - 10:00']);
    expect(b).toEqual(a);
  });
});

describe('na ficha do item', () => {
  const salvar = () => act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Salvar/ })); });
  it('ligar tira os campos de prazo e zera o que havia; desligar traz de volta', async () => {
    guardar('produtos', [item('Sal', [metodo('ambiente', 5)], { tipoData: 'abertura' })]);
    montar(<Itens />);
    fireEvent.click(screen.getByRole('button', { name: /^Sal/ }));
    const ficha = screen.getByRole('dialog');
    const chave = within(ficha).getByRole('switch', { name: 'Não vence depois de aberto' });
    const campos = () => within(ficha).queryAllByLabelText(/^Dias/).length;
    expect(campos()).toBe(1);
    fireEvent.click(chave);
    expect(campos()).toBe(0);
    expect(ficha.textContent).toContain('Em branco, a etiqueta diz "VER EMBALAGEM".');
    fireEvent.click(chave);
    expect(campos()).toBe(1);
    fireEvent.click(chave);
    await salvar();
    const gravado = app.produtos.find(p => p.nome === 'Sal');
    expect(gravado.valeEmbalagem).toBe(true);
    expect(gravado.metodos[0].dias).toBe(0);
    expect(valeAEmbalagem(gravado)).toBe(true);
  });
  it('item manipulado não tem a chave', () => {
    guardar('produtos', [item('Sopa', [metodo('congelado', 0)])]);
    montar(<Itens />);
    fireEvent.click(screen.getByRole('button', { name: /^Sopa/ }));
    expect(screen.queryByRole('switch', { name: 'Não vence depois de aberto' })).toBeNull();
  });
});

describe('na planilha', () => {
  const armazenamentos = [{ id: 'ambiente', nome: 'Temperatura ambiente' }];
  it('baixar e subir de volta não muda a marca; em branco, fica como estava', () => {
    const colunas = colunasDoModelo({ armazenamentos });
    const cab = colunas.map(c => c.t);
    const catalogo = [sal(), item('Sopa', [metodo('ambiente', 1)])];
    const linhas = catalogo.map(p => linhaDoItem(p, colunas));
    const col = colunas.findIndex(c => c.k === 'valeEmbalagem');
    expect(linhas.map(l => l[col])).toEqual(['sim', '']);
    const voltar = (rows) => mesclarItens(catalogo, lerPlanilhaDeItens([cab, ...rows], { armazenamentos }).itens).produtos;
    expect(voltar(linhas).map(p => !!p.valeEmbalagem)).toEqual([true, false]);
    const semMarca = linhas[0].slice(); semMarca[col] = '';
    expect(voltar([semMarca])[0].valeEmbalagem).toBe(true);
    const nao = linhas[0].slice(); nao[col] = 'não';
    expect(voltar([nao])[0].valeEmbalagem).toBe(false);
  });
});

describe('tirar uma data da etiqueta pergunta antes', () => {
  const chave = (nome) => screen.getByRole('switch', { name: nome });
  const responder = (nome) => act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: nome })); });
  it.each([['Vencimento', 'validade'], ['Data de manipulação/abertura', 'fabricacao']])('%s: "Manter" não mexe, "Tirar" desliga, e ligar não pergunta', async (nome, campo) => {
    montar(<Cartao />);
    const ligado = () => app.prefs.etiquetaConfig?.campos?.[campo] !== false;
    await act(async () => { fireEvent.click(chave(nome)); });
    expect(screen.getByRole('dialog').textContent).toContain('RDC 216');
    await responder('Manter');
    expect(ligado()).toBe(true);
    await act(async () => { fireEvent.click(chave(nome)); });
    await responder('Tirar');
    expect(ligado()).toBe(false);
    await act(async () => { fireEvent.click(chave(nome)); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ligado()).toBe(true);
  });
  it('os outros campos desligam direto', async () => {
    montar(<Cartao />);
    await act(async () => { fireEvent.click(chave('SIF')); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(app.prefs.etiquetaConfig.campos.sif).toBe(false);
  });
});
