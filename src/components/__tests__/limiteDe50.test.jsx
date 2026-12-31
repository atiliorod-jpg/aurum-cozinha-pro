// @vitest-environment jsdom
// ⚠️ O LIMITE DE 50 ETIQUETAS (regra do dono, 30/12/2026): é para ninguém
// imprimir um monte sem querer. O teto era 200, e "100" passava.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';

const estado = vi.hoisted(() => ({ app: {}, enviar: null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useParams: () => ({}) }));
vi.mock('../../store/AppContext', () => ({ useApp: () => estado.app }));
vi.mock('../../store/AuthContext', () => ({
  useAuth: () => ({ sessao: { produto: 'etiquetas', cargo: 'diretoria', restauranteNome: 'Cozinha Exemplo' }, impersonando: null }),
}));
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

import EtiquetaPrint from '../EtiquetaPrint';
import { UIProvider, useUI } from '../../store/UIContext';

function Abrir({ quantidade }) {
  const { abrirEtiquetas } = useUI();
  return <button onClick={() => abrirEtiquetas([{ nome: 'Purê', quantidade, dataFabricacao: '2026-12-30', diasValidade: 3 }])}>abrir</button>;
}
const abrirCom = async (quantidade) => {
  await act(async () => { render(<UIProvider><Abrir quantidade={quantidade} /><EtiquetaPrint /></UIProvider>); });
  await act(async () => { fireEvent.click(screen.getByText('abrir')); });
};
const campo = () => screen.getByLabelText('Quantidade de etiquetas de Purê');
const digitar = (v) => act(async () => { fireEvent.change(campo(), { target: { value: v } }); });
const tocar = (nome) => act(async () => { fireEvent.click(screen.getByLabelText(nome)); });
const AVISO = 'Máximo de 50 por vez.';

beforeEach(() => {
  estado.enviar = vi.fn(async () => {});
  estado.app = {
    prefs: {}, setPrefs: vi.fn(), setPref: vi.fn(), produtos: [], modulo: 'producao', etiquetasImpressas: [],
    online: true, permissoes: null, adicionarEtiquetas: vi.fn(), registrarImpressoes: vi.fn(),
  };
});
afterEach(cleanup);

describe('no máximo 50 etiquetas por vez', () => {
  it('pedido maior (voz, outra tela) abre em 50 e a janela diz', async () => {
    await abrirCom(100);
    expect(campo().value).toBe('50');
    expect(screen.getByText(AVISO)).toBeTruthy();
  });
  it('digitado: 100 vira 50, com o aviso; corrigir tira o aviso', async () => {
    await abrirCom(1);
    expect(screen.queryByText(AVISO)).toBeNull();
    await digitar('100');
    expect(campo().value).toBe('50');
    expect(screen.getByText(AVISO)).toBeTruthy();
    await digitar('12');
    expect(campo().value).toBe('12');
    expect(screen.queryByText(AVISO)).toBeNull();
  });
  it('50 exatas passam sem aviso, e o + não vai a 51', async () => {
    await abrirCom(50);
    expect(screen.queryByText(AVISO)).toBeNull();
    await tocar('Mais etiquetas de Purê');
    expect(campo().value).toBe('50');
    expect(screen.getByText(AVISO)).toBeTruthy();
    await tocar('Menos etiquetas de Purê');
    expect(campo().value).toBe('49');
    expect(screen.queryByText(AVISO)).toBeNull();
  });
});
