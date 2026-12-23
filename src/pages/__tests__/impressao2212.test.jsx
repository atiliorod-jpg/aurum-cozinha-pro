// @vitest-environment jsdom
// =====================================================================
//  VALIDADES, LEITURA DO QR E HISTÓRICO — auditoria de 22/12/2026, testadas
//  pela tela. As contas estão em utils/__tests__/impressao2212.test.js, e a
//  janela de imprimir em components/__tests__/impressao2212.test.jsx.
// =====================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react';

const estado = vi.hoisted(() => ({ app: {}, sessao: {}, enviar: null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useParams: () => ({}) }));
// o cabeçalho e a barra do app não são o assunto
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
vi.mock('../../components/LeitorQR', () => ({ default: () => null }));
vi.mock('../../store/AppContext', () => ({ useApp: () => estado.app }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ sessao: estado.sessao, impersonando: null }) }));
vi.mock('../../store/OperadorContext', () => ({
  useOperador: () => ({ operador: 'Maria', comEquipe: true, trocar: () => {}, expiracoes: 0 }),
  useQuemRegistra: () => ({ nome: 'Maria', falta: false, comEquipe: true }),
  AVISO_FALTA_QUEM: '',
}));
vi.mock('../../lib/impressoraBLE', () => ({
  caminhosDeImpressao: () => ({ direto: true, dialogo: false, semBluetooth: false }),
  impressoraConectada: () => true,
  reconectarSePuder: async () => true,
  escolherImpressora: async () => {},
  enviarTSPL: (texto) => estado.enviar(texto),
  desconectar: () => {},
  ehIOS: () => false,
}));
vi.mock('../../lib/nomeEmBitmap', () => ({ bitmapsDoNome: () => null }));

import Validades from '../Validades';
import LerEtiquetas from '../LerEtiquetas';
import Historico from '../Historico';
import EtiquetaPrint from '../../components/EtiquetaPrint';
import { UIProvider } from '../../store/UIContext';

const HOJE = '2026-12-22', ONTEM = '2026-12-21';
const quando = (dia, h, m) => new Date(2026, 11, dia, h, m);

beforeEach(() => {
  estado.enviar = vi.fn(async () => {});
  estado.sessao = { produto: 'completo', cargo: 'diretoria', restauranteNome: 'Cozinha Exemplo' };
  const nada = () => {};
  estado.app = {
    prefs: {}, setPrefs: vi.fn(), setPref: vi.fn(), produtos: [], modulo: 'producao', estoqueAtual: null, estoques: [],
    estoque: {}, lotes: {}, etiquetasImpressas: [], online: true, permissoes: null,
    unidades: [], unidadeAtual: null, unidadeFixa: null, setModulo: nada,
    destinosDeSaida: [{ id: 'salao', nome: 'Salão' }], locais: [{ id: 'salao', nome: 'Salão' }],
    compras: [], entradas: [], saidas: [], aparas: [], desperdicio: [], ajustes: [], recebimentos: [],
    removeCompra: nada, removeEntrada: nada, removeSaida: nada, removeApara: nada, removeDesperdicio: nada, removeAjuste: nada,
    restaurarRegistro: nada, buscarEtiqueta: vi.fn(async () => null), desfazerBaixa: nada,
    adicionarEtiquetas: vi.fn(), registrarImpressoes: vi.fn(), addEntrada: vi.fn(),
    baixarEtiqueta: vi.fn(({ acao, etq }) => ({ baixaId: 'b1', etiquetaId: etq.id, acao, potes: 1, quando: Date.now() })),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const abrir = (tela) => act(async () => { render(<UIProvider>{tela}</UIProvider>); });
const tocar = (nome) => act(async () => { fireEvent.click(screen.getByRole('button', { name: nome })); });

const pote = (extra) => ({
  id: 'k3f9x2ab', nome: 'Purê', produtoId: 'pure', medida: '1 kg', copias: 1, status: 'valida',
  fabricacao: HOJE, hora: '10:00', validade: HOJE, validadeHora: '12:00', ...extra,
});

describe('Validades: a tela aberta na bancada anda com o relógio', () => {
  const abrirEm = async (dia, h, m, etiquetas) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: quando(dia, h, m) });
    estado.app.etiquetasImpressas = etiquetas;
    await abrir(<Validades />);
    await tocar(/^Etiquetas \(/);
  };
  const passar = (ms) => act(async () => { vi.advanceTimersByTime(ms); });
  const quantas = () => screen.getByRole('button', { name: /^Etiquetas \(/ }).textContent;

  it('o pote de prazo em horas vence sozinho na tela, na hora dele', async () => {
    await abrirEm(22, 11, 58, [pote()]);
    expect(quantas()).toBe('Etiquetas (1)');
    expect(screen.getByText('vence hoje às 12:00')).toBeTruthy();
    expect(screen.getByText('Válida')).toBeTruthy();

    await passar(60_000); // 11:59
    expect(quantas()).toBe('Etiquetas (1)');
    await passar(60_000); // 12:00
    expect(quantas()).toBe('Etiquetas (0)');
    await tocar('Já vencidos');
    expect(screen.getByText('venceu às 12:00')).toBeTruthy();
    expect(screen.getByText('Vencida')).toBeTruthy();
  });

  it('o prazo que passa da meia-noite: das 22:00, com 4 h, vence às 02:00', async () => {
    await abrirEm(22, 23, 30, [pote({ nome: 'Caldo', validade: '2026-12-23', validadeHora: '02:00' })]);
    expect(screen.getByText('vence amanhã às 02:00')).toBeTruthy();
    await passar(30 * 60_000); // 00:00 do dia 23
    expect(screen.getByText('vence hoje às 02:00')).toBeTruthy();
    await passar(2 * 60 * 60_000); // 02:00
    expect(quantas()).toBe('Etiquetas (0)');
    await tocar('Já vencidos');
    expect(screen.getByText('venceu às 02:00')).toBeTruthy();
  });

  it('a virada do dia também: o prazo em dias vence à meia-noite, sem reabrir a tela', async () => {
    await abrirEm(22, 23, 59, [pote({ validadeHora: undefined })]);
    expect(screen.getByText('vence hoje')).toBeTruthy();
    await passar(60_000);
    expect(quantas()).toBe('Etiquetas (0)'); // antes de qualquer toque
    await tocar('Já vencidos');
    expect(screen.getByText('venceu há 1 dia')).toBeTruthy();
  });

  it('com o app atrás de outro não há relógio rodando, e na volta ele acerta na hora', async () => {
    let visivel = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visivel });
    const mudarPara = (v) => act(async () => { visivel = v; document.dispatchEvent(new Event('visibilitychange')); });
    try {
      await abrirEm(22, 11, 0, [pote()]);
      expect(vi.getTimerCount()).toBe(1); // um relógio só, o do próximo minuto
      await mudarPara('hidden');
      expect(vi.getTimerCount()).toBe(0);
      vi.setSystemTime(quando(22, 13, 0));
      expect(quantas()).toBe('Etiquetas (1)');
      await mudarPara('visible');
      expect(quantas()).toBe('Etiquetas (0)');
      expect(vi.getTimerCount()).toBe(1);
      cleanup();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      delete document.visibilityState;
    }
  });

  it('a fila é pela hora: no mesmo dia, o que vence antes vem primeiro', async () => {
    await abrirEm(22, 9, 0, [
      pote({ id: 'aaaaaaaa', nome: 'Do dia todo', validadeHora: undefined }),
      pote({ id: 'bbbbbbbb', nome: 'Das 18:00', validadeHora: '18:00' }),
      pote({ id: 'cccccccc', nome: 'Das 12:00' }),
    ]);
    expect(screen.getAllByText(/^D(o|as) /).map(e => e.textContent)).toEqual(['Das 12:00', 'Das 18:00', 'Do dia todo']);
  });
});

describe('Ler etiquetas, no modo rápido', () => {
  const lerNoModoSaida = async (h, m) => {
    vi.useFakeTimers({ toFake: ['Date'], now: quando(22, h, m) });
    estado.app.etiquetasImpressas = [pote()];
    estado.app.produtos = [{ id: 'pure', nome: 'Purê', unidade: 'kg', ativo: true }];
    await abrir(<LerEtiquetas />);
    fireEvent.click(screen.getByRole('radio', { name: 'Saída' }));
    fireEvent.change(screen.getByLabelText('Código da etiqueta'), { target: { value: 'K3F9-X2AB' } });
    await tocar('Buscar');
  };

  it('o pote que venceu ao meio-dia não sai direto às 13:00: abre a folha para conferir', async () => {
    await lerNoModoSaida(13, 0);
    expect(estado.app.baixarEtiqueta).not.toHaveBeenCalled();
    expect(screen.getByText('Embalagem vencida: confira antes de dar saída.')).toBeTruthy();
    expect(within(screen.getByRole('dialog', { name: 'Dar baixa' })).getByText('Validade 22/12/2026 · venceu às 12:00')).toBeTruthy();
  });

  // passa também no código antigo: quem está no prazo continua saindo num toque
  it('antes da hora, sai direto', async () => {
    await lerNoModoSaida(11, 0);
    expect(estado.app.baixarEtiqueta).toHaveBeenCalledWith(expect.objectContaining({ acao: 'saida', destino: 'salao' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Histórico: a etiqueta de um lançamento', () => {
  const BOTAO = 'Reimprimir etiquetas deste registro';
  const molho = { id: 'molho', nome: 'Molho', unidade: 'kg', ativo: true, prazos: { congelado: 90, resfriado: 3 } };
  const entrada = (extra) => ({
    id: 'e1', data: HOJE, hora: '10:00', responsavel: 'João', armazenamento: 'resfriado', ts: 2,
    itens: [{ produtoId: 'molho', quantidade: 5, validade: '2026-12-25' }], ...extra,
  });
  // a que saiu quando a entrada foi lançada
  const impressa = (extra) => ({
    id: 'k3f9x2ab', produtoId: 'molho', nome: 'Molho', medida: '1 kg', armazenamento: 'resfriado', tipoData: 'fabricacao',
    fabricacao: HOJE, hora: '10:00', impressoEm: HOJE, impressoEmHora: '10:01', validade: '2026-12-25', responsavel: 'João',
    copias: 1, status: 'valida', ...extra,
  });
  // às 15:00, 5 horas depois do lançamento
  const abrirHistorico = async (app) => {
    vi.useFakeTimers({ toFake: ['Date'], now: quando(22, 15, 0) });
    Object.assign(estado.app, { produtos: [molho], ...app });
    await abrir(<><Historico /><EtiquetaPrint /></>);
  };
  const imprimir = async (botao = screen.getByRole('button', { name: BOTAO })) => {
    await act(async () => { fireEvent.click(botao); });
    await tocar('Imprimir na impressora');
    return estado.enviar.mock.calls.map(([t]) => t);
  };

  it('só os lançamentos de HOJE têm o botão da etiqueta (regra do dono, 24/11/2026)', async () => {
    await abrirHistorico({ entradas: [
      entrada(),
      entrada({ id: 'e2', data: ONTEM, ts: 1, obs: 'de ontem' }),
      entrada({ id: 'p1', producaoId: 'x', ts: 3, obs: 'produção de hoje' }),
      entrada({ id: 'p2', producaoId: 'y', data: ONTEM, ts: 0 }),
    ] });
    expect(screen.getAllByRole('button', { name: 'Remover' })).toHaveLength(4);
    expect(screen.getAllByRole('button', { name: BOTAO })).toHaveLength(2);
    expect(screen.getByText('de ontem').closest('.rounded-xl').querySelector('[aria-label]')).toBeNull();
  });

  it('a etiqueta que faltou sai com a hora do LANÇAMENTO, não a de agora', async () => {
    await abrirHistorico({ entradas: [entrada()] });
    const [papel] = await imprimir();
    expect(papel).toContain('"22/12/2026 - 10:00"');
    expect(papel).toContain('"25/12/2026 - 10:00"');
    expect(papel).not.toContain('15:00');
    expect(papel).toContain('"Joao"');
    // é o primeiro papel deste lote: entra na lista como etiqueta nova
    expect(estado.app.adicionarEtiquetas.mock.calls[0][0]).toMatchObject([{ produtoId: 'molho', hora: '10:00', responsavel: 'João' }]);
    expect(estado.app.registrarImpressoes.mock.calls[0][0]).toMatchObject([{ reimpressao: false, responsavel: 'João' }]);
  });

  it('a etiqueta que já saiu se repete com o MESMO código, marcada como reimpressão', async () => {
    await abrirHistorico({ entradas: [entrada()], etiquetasImpressas: [impressa()] });
    const [papel] = await imprimir();
    expect(papel).toContain('"K3F9-X2AB"');
    expect(papel).toContain('"22/12/2026 - 10:00"');
    expect(papel).toContain('"1 kg"');
    // nenhum pote a mais em Validades, e o relatório separa a reposição
    expect(estado.app.adicionarEtiquetas).not.toHaveBeenCalled();
    expect(estado.app.registrarImpressoes.mock.calls[0][0]).toMatchObject([{ item: 'Molho', copias: 1, reimpressao: true, responsavel: 'João' }]);
    // e o estoque não recebe a entrada outra vez
    expect(estado.app.addEntrada).not.toHaveBeenCalled();
  });

  it('o prazo em horas volta com a hora DELE', async () => {
    await abrirHistorico({
      entradas: [entrada({ itens: [{ produtoId: 'molho', quantidade: 5 }] })],
      etiquetasImpressas: [impressa({ validade: HOJE, validadeHora: '14:00' })],
    });
    const [papel] = await imprimir();
    expect(papel).toContain('"22/12/2026 - 14:00"');
  });

  it('metade congelada e metade resfriada: cada lançamento com a sua etiqueta', async () => {
    const itens = (validade) => [{ produtoId: 'molho', quantidade: 5, validade }];
    await abrirHistorico({
      entradas: [
        entrada({ id: 'gelo', armazenamento: 'congelado', itens: itens('2027-03-22'), obs: 'freezer' }),
        entrada({ id: 'frio', itens: itens('2026-12-25'), obs: 'geladeira' }),
      ],
      etiquetasImpressas: [
        impressa({ id: 'geloaaaa', armazenamento: 'congelado', validade: '2027-03-22' }),
        impressa({ id: 'frioaaaa' }),
      ],
    });
    const [papel] = await imprimir(screen.getByText('geladeira').closest('.rounded-xl').querySelector(`[aria-label="${BOTAO}"]`));
    expect(papel).toContain('"FRIO-AAAA"');
    expect(papel).toContain('RESFRIADO');
    expect(papel).toContain('"25/12/2026 - 10:00"');
  });
});
