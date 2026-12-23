// @vitest-environment jsdom
// =====================================================================
//  A JANELA DE IMPRIMIR E A FOLHA DE BAIXA — auditoria de 22/12/2026,
//  testadas pelo toque. As contas (prazo, hora, TSPL) estão em
//  utils/__tests__/impressao2212.test.js.
//
//  Os contextos e a impressora são trocados por objetos simples; a janela, a
//  prévia e o TSPL que ela manda são os de verdade.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const estado = vi.hoisted(() => ({ app: {}, ui: {}, sessao: {}, enviar: null }));
vi.mock('../../store/AppContext', () => ({ useApp: () => estado.app }));
vi.mock('../../store/UIContext', () => ({ useUI: () => estado.ui }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ sessao: estado.sessao, impersonando: null }) }));
vi.mock('../../store/OperadorContext', () => ({
  useOperador: () => ({ operador: 'Maria', comEquipe: true, trocar: () => {}, expiracoes: 0 }),
  useQuemRegistra: () => ({ nome: 'Maria', falta: false, comEquipe: true }),
  AVISO_FALTA_QUEM: '',
}));
// celular com a impressora já conectada pelo Bluetooth
vi.mock('../../lib/impressoraBLE', () => ({
  caminhosDeImpressao: () => ({ direto: true, dialogo: false, semBluetooth: false }),
  impressoraConectada: () => true,
  reconectarSePuder: async () => true,
  escolherImpressora: async () => {},
  enviarTSPL: (texto) => estado.enviar(texto),
  desconectar: () => {},
  ehIOS: () => false,
}));
// o jsdom não desenha: o nome sai na letra da impressora, como sem canvas
vi.mock('../../lib/nomeEmBitmap', () => ({ bitmapsDoNome: () => null }));

import EtiquetaPrint from '../EtiquetaPrint';
import BaixaEtiqueta from '../BaixaEtiqueta';
import { prazosDoProduto } from '../../utils/armazenamento';
import { metodosDoProduto } from '../../utils/metodos';

const HOJE = '2026-12-22';
// só o relógio de data: os toques do userEvent continuam no tempo de verdade
const marcar = (h, m, dia = 22) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, dia, h, m) });

beforeEach(() => {
  marcar(10, 0);
  estado.enviar = vi.fn(async () => {});
  estado.sessao = { produto: 'etiquetas', restauranteNome: 'Cozinha Exemplo' };
  estado.ui = { etiquetaState: null, etiquetaOpcoes: null, fecharEtiquetas: vi.fn(), toast: vi.fn(), confirm: vi.fn(async () => true) };
  estado.app = {
    prefs: {}, setPrefs: vi.fn(), setPref: vi.fn(), produtos: [], modulo: 'producao', estoqueAtual: null, estoques: [],
    adicionarEtiquetas: vi.fn(), registrarImpressoes: vi.fn(), addEntrada: vi.fn(() => ({ id: 'ent' })), removeEntrada: vi.fn(),
    unidades: [], unidadeAtual: null, unidadeFixa: null, setModulo: vi.fn(),
    destinosDeSaida: [{ id: 'salao', nome: 'Salão' }], baixarEtiqueta: vi.fn(() => ({ baixaId: 'b', acao: 'x' })),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function abrirJanela(itens, app = {}) {
  Object.assign(estado.app, app);
  estado.ui.etiquetaState = itens;
  await act(async () => { render(<EtiquetaPrint />); });
  return userEvent.setup();
}
const botaoImprimir = () => screen.getByRole('button', { name: 'Imprimir na impressora' });
/** A faixa da validade: a caixa onde a pessoa confere a data antes de imprimir. */
const faixa = () => screen.getByText('Validade').closest('div').textContent;
const quantidadeDe = (nome) => screen.getByLabelText(`Quantidade de etiquetas de ${nome}`).value;
/** O nome que saiu em cada envio, na ordem. */
const enviados = () => estado.enviar.mock.calls.map(([t]) => /TEXT 20,16,"\d",0,1,1,"(.*)"/.exec(t)[1]);

describe('a opção, a faixa e o papel dizem o mesmo prazo', () => {
  // como a tela Imprimir abre um item do Estoque Seco: aberto, em temperatura
  // ambiente; o "congelado" do cadastro é a validade da embalagem fechada
  const milho = { id: 'milho', nome: 'Milho verde', unidade: 'unid', ativo: true, valCongelado: 730, valResfriado: 0 };
  const doSeco = () => [{
    produtoId: 'milho', nome: 'Milho verde', tipoData: 'abertura', dataFabricacao: HOJE,
    armazenamento: 'ambiente', metodoId: null, metodos: metodosDoProduto(milho), prazos: prazosDoProduto(milho), quantidade: 1,
  }];

  it('Estoque Seco: abre com 3 dias, e volta a 3 depois de olhar a outra opção', async () => {
    const u = await abrirJanela(doSeco(), { modulo: 'seco', produtos: [milho] });
    const campo = screen.getByLabelText('Método de conservação');
    expect(within(campo).getAllByRole('option').map(o => o.textContent)).toEqual([
      'Temperatura ambiente · até 25°C · 3 dias (sugestão)',
      'Congelado · -18°C · 730 dias',
    ]);
    expect(faixa()).toBe('Validade 25/12/2026 - 10:00');
    expect(screen.getByText(/Sem prazo cadastrado: sai com/)).toBeTruthy();

    await u.selectOptions(campo, 'Congelado · -18°C · 730 dias');
    expect(faixa()).toBe('Validade 21/12/2028 - 10:00');
    expect(screen.queryByText(/Sem prazo cadastrado: sai com/)).toBeNull();
    await u.selectOptions(campo, 'Temperatura ambiente · até 25°C · 3 dias (sugestão)');
    expect(faixa()).toBe('Validade 25/12/2026 - 10:00');

    await u.click(botaoImprimir());
    const [papel] = estado.enviar.mock.calls[0];
    expect(papel).toContain('"TEMPERATURA AMBIENTE ate 25C"');
    expect(papel).toContain('"25/12/2026 - 10:00"');
    expect(papel).not.toContain('2028');
  });

  it('manipulado sem prazo no armazenamento em que abriu: os três dizem que sai sem validade', async () => {
    const molho = { id: 'molho', nome: 'Molho', unidade: 'kg', ativo: true, armazenamentoPadrao: 'refrigerado', prazos: { congelado: 90 } };
    const u = await abrirJanela([{
      produtoId: 'molho', nome: 'Molho', tipoData: 'fabricacao', dataFabricacao: HOJE,
      armazenamento: 'refrigerado', metodoId: null, metodos: metodosDoProduto(molho), prazos: prazosDoProduto(molho), quantidade: 1,
    }], { produtos: [molho] });
    expect(within(screen.getByLabelText('Método de conservação')).getAllByRole('option').map(o => o.textContent)).toEqual([
      'Refrigerado · 0°C a 6°C · sem validade',
      'Congelado · -18°C · 90 dias',
    ]);
    expect(screen.getByText('Sem validade: etiqueta só de identificação.')).toBeTruthy();
    await u.click(botaoImprimir());
    expect(estado.enviar.mock.calls[0][0]).not.toContain('VALIDADE');
  });

  // passa também no código antigo: é a garantia de que o Etiquetas não mudou
  it('item do Etiquetas com um prazo por armazenamento: cada opção com o seu', async () => {
    const picanha = { id: 'pic', nome: 'Picanha', unidade: 'kg', ativo: true, armazenamentoPadrao: 'congelado', prazos: { congelado: 180, refrigerado: 3 } };
    const u = await abrirJanela([{
      produtoId: 'pic', nome: 'Picanha', tipoData: 'fabricacao', dataFabricacao: HOJE,
      armazenamento: 'congelado', metodoId: 'congelado', metodos: metodosDoProduto(picanha), prazos: prazosDoProduto(picanha), quantidade: 1,
    }], { produtos: [picanha] });
    const campo = screen.getByLabelText('Método de conservação');
    expect(faixa()).toBe('Validade 20/06/2027 - 10:00');
    await u.selectOptions(campo, 'Refrigerado · 0°C a 6°C · 3 dias');
    expect(faixa()).toBe('Validade 25/12/2026 - 10:00');
    await u.click(botaoImprimir());
    expect(estado.enviar.mock.calls[0][0]).toContain('"25/12/2026 - 10:00"');
  });
});

describe('a impressora cai no meio do envio', () => {
  const tres = () => [['Caldo', 1], ['Molho', 2], ['Arroz', 3]].map(([nome, quantidade]) =>
    ({ nome, dataFabricacao: HOJE, armazenamento: 'congelado', diasValidade: 3, quantidade }));
  const caiu = () => Promise.reject(Object.assign(new Error('GATT Server is disconnected.'), { name: 'NetworkError' }));

  it('o que saiu fica com zero, e o aviso diz o que falta', async () => {
    const u = await abrirJanela(tres());
    estado.enviar.mockImplementationOnce(async () => {}).mockImplementationOnce(caiu);
    await u.click(botaoImprimir());
    expect((await screen.findByRole('alert')).textContent)
      .toContain('Saiu 1 de 6 etiquetas. O próximo envio leva só o que falta: Molho, Arroz.');
    expect(['Caldo', 'Molho', 'Arroz'].map(quantidadeDe)).toEqual(['0', '2', '3']);
    expect(estado.ui.fecharEtiquetas).not.toHaveBeenCalled();
  });

  it('o próximo toque manda só o resto, e cada papel conta uma vez', async () => {
    const u = await abrirJanela(tres());
    estado.enviar.mockImplementationOnce(async () => {}).mockImplementationOnce(caiu);
    await u.click(botaoImprimir());
    await screen.findByRole('alert');
    await u.click(botaoImprimir());
    expect(enviados()).toEqual(['CALDO', 'MOLHO', 'MOLHO', 'ARROZ']);
    expect(estado.ui.fecharEtiquetas).toHaveBeenCalledTimes(1);
    // no relatório e na lista de etiquetas
    expect(estado.app.registrarImpressoes.mock.calls.flatMap(([l]) => l.map(e => [e.item, e.copias])))
      .toEqual([['Caldo', 1], ['Molho', 2], ['Arroz', 3]]);
    expect(estado.app.adicionarEtiquetas.mock.calls.flatMap(([l]) => l.map(e => e.nome))).toEqual(['Caldo', 'Molho', 'Arroz']);
  });

  it('no Cozinha Pro, a entrada no estoque também entra uma vez só', async () => {
    estado.sessao = { produto: 'completo', restauranteNome: 'Cozinha Exemplo' };
    const produtos = ['caldo', 'molho'].map(id => ({ id, nome: id, unidade: 'kg', ativo: true, prazos: { congelado: 90 } }));
    const u = await abrirJanela(produtos.map(p => ({
      produtoId: p.id, nome: p.nome, dataFabricacao: HOJE, armazenamento: 'congelado', prazos: p.prazos, medida: '2 kg', quantidade: 1,
    })), { produtos });
    estado.enviar.mockImplementationOnce(async () => {}).mockImplementationOnce(caiu);
    await u.click(botaoImprimir());
    await screen.findByRole('alert');
    await u.click(botaoImprimir());
    expect(estado.app.addEntrada.mock.calls.flatMap(([e]) => e.itens.map(i => [i.produtoId, i.quantidade])))
      .toEqual([['caldo', 2], ['molho', 2]]);
  });

  it('se a etiqueta saiu ruim, dá para pôr a quantidade de volta', async () => {
    const u = await abrirJanela(tres());
    estado.enviar.mockImplementationOnce(async () => {}).mockImplementationOnce(caiu);
    await u.click(botaoImprimir());
    await screen.findByRole('alert');
    await u.click(screen.getByRole('button', { name: 'Mais etiquetas de Caldo' }));
    expect(quantidadeDe('Caldo')).toBe('1');
    await u.click(botaoImprimir());
    expect(enviados()).toEqual(['CALDO', 'MOLHO', 'CALDO', 'MOLHO', 'ARROZ']);
    // é papel novo: outro código, para o pote não virar o do primeiro
    const caldos = estado.app.adicionarEtiquetas.mock.calls.flatMap(([l]) => l).filter(e => e.nome === 'Caldo').map(e => e.id);
    expect(new Set(caldos).size).toBe(2);
  });

  it('caiu antes da primeira: nada é zerado, e o aviso não fala em etiqueta que saiu', async () => {
    const u = await abrirJanela(tres());
    estado.enviar.mockImplementationOnce(caiu);
    await u.click(botaoImprimir());
    const aviso = (await screen.findByRole('alert')).textContent;
    expect(aviso).toMatch(/^Perdeu a conexão com a impressora/);
    expect(aviso).not.toMatch(/Sa(iu|íram)/);
    expect(['Caldo', 'Molho', 'Arroz'].map(quantidadeDe)).toEqual(['1', '2', '3']);
    expect(estado.app.registrarImpressoes).not.toHaveBeenCalled();
  });

  it('com muitos itens faltando, o aviso não vira uma lista sem fim', async () => {
    const u = await abrirJanela(Array.from({ length: 9 }, (_, i) =>
      ({ nome: `Item ${i + 1}`, dataFabricacao: HOJE, armazenamento: 'congelado', diasValidade: 3, quantidade: 1 })));
    estado.enviar.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => {}).mockImplementationOnce(caiu);
    await u.click(botaoImprimir());
    expect((await screen.findByRole('alert')).textContent)
      .toContain('Saíram 2 de 9 etiquetas. O próximo envio leva só o que falta: Item 3, Item 4, Item 5, Item 6, Item 7 e mais 2.');
  });
});

describe('a validade desligada na Administração', () => {
  const umItem = () => [{ nome: 'Caldo', tipoData: 'abertura', dataFabricacao: HOJE, armazenamento: 'refrigerado', prazos: {}, quantidade: 1 }];
  const semValidade = { prefs: { etiquetaConfig: { campos: { validade: false } } } };
  const AVISO = 'A validade não sai no papel: desligada na Administração.';

  it('a janela não mostra a data como se ela fosse para o papel: avisa que não vai', async () => {
    const u = await abrirJanela(umItem(), semValidade);
    expect(screen.queryByText('Validade')).toBeNull();
    expect(screen.queryByText(/25\/12\/2026/)).toBeNull();
    expect(screen.getByText(AVISO)).toBeTruthy();
    // a explicação dos 3 dias também falava do papel
    expect(screen.queryByText(/sai com/)).toBeNull();
    await u.click(botaoImprimir());
    expect(estado.enviar.mock.calls[0][0]).not.toMatch(/VALIDADE|25\/12\/2026/);
  });

  it('o resumo do pé, com mais de um item, diz que sai sem vencimento', async () => {
    await abrirJanela([...umItem(), { ...umItem()[0], nome: 'Molho', quantidade: 0 }], semValidade);
    expect(screen.getByText('Sai sem vencimento — só identificação.')).toBeTruthy();
    expect(screen.queryByText(/vence 25/)).toBeNull();
  });

  // passa também no código antigo: com a chave ligada nada mudou
  it('com a chave ligada (o normal), a faixa verde de sempre', async () => {
    await abrirJanela(umItem());
    expect(faixa()).toBe('Validade 25/12/2026 - 10:00');
    expect(screen.queryByText(AVISO)).toBeNull();
  });
});

describe('a folha "Dar baixa" sabe a hora', () => {
  // pista quente das 10:00, 2 h de prazo
  const pote = {
    id: 'potedas12', nome: 'Purê', produtoId: 'pure', medida: '1 kg', copias: 1, cozinha: 'producao',
    fabricacao: HOJE, hora: '10:00', validade: HOJE, validadeHora: '12:00', status: 'valida',
  };
  const pure = { id: 'pure', nome: 'Purê', unidade: 'kg', ativo: true };
  const marcada = (nome) => screen.getByRole('radio', { name: nome }).getAttribute('aria-checked') === 'true';
  const abrirFolha = async () => {
    estado.app.produtos = [pure];
    await act(async () => { render(<BaixaEtiqueta etq={pote} />); });
    return userEvent.setup();
  };

  it('vencido ao meio-dia: às 13:00 a folha abre em Perda, por Vencimento', async () => {
    marcar(13, 0);
    const u = await abrirFolha();
    expect(screen.getByText('Validade 22/12/2026 · venceu às 12:00')).toBeTruthy();
    expect(marcada('Perda')).toBe(true);
    expect(screen.getByRole('button', { name: 'Vencimento' }).getAttribute('aria-pressed')).toBe('true');
    await u.click(screen.getByRole('button', { name: 'Registrar perda' }));
    // o motivo automático é decidido na hora da baixa (registroDaBaixa)
    expect(estado.app.baixarEtiqueta).toHaveBeenCalledWith(expect.objectContaining({ acao: 'perda', motivo: null }));
  });

  it('antes da hora, é um pote normal: saída sem pergunta', async () => {
    marcar(11, 59);
    const u = await abrirFolha();
    expect(screen.getByText('Validade 22/12/2026 · vence hoje às 12:00')).toBeTruthy();
    expect(marcada('Saída')).toBe(true);
    await u.click(screen.getByRole('button', { name: 'Dar saída' }));
    expect(estado.ui.confirm).not.toHaveBeenCalled();
    expect(estado.app.baixarEtiqueta).toHaveBeenCalledTimes(1);
  });

  it('venceu com a folha aberta: a saída pergunta antes', async () => {
    marcar(11, 59);
    const u = await abrirFolha();
    marcar(12, 1);
    estado.ui.confirm.mockResolvedValue(false);
    await u.click(screen.getByRole('button', { name: 'Dar saída' }));
    expect(estado.ui.confirm).toHaveBeenCalledWith(expect.objectContaining({
      titulo: 'Embalagem vencida', mensagem: expect.stringContaining('Purê venceu às 12:00 (22/12/2026).'),
    }));
    expect(estado.app.baixarEtiqueta).not.toHaveBeenCalled();
    expect(marcada('Perda')).toBe(true);
  });

  it('o motivo que a pessoa escolheu vai com ela', async () => {
    marcar(13, 0);
    const u = await abrirFolha();
    await u.click(screen.getByRole('button', { name: 'Avaria' }));
    await u.click(screen.getByRole('button', { name: 'Registrar perda' }));
    expect(estado.app.baixarEtiqueta).toHaveBeenCalledWith(expect.objectContaining({ motivo: 'A' }));
  });
});
