// @vitest-environment jsdom
// Fechar a janela no meio do envio pelo Bluetooth e abrir outra etiqueta: o fim
// do primeiro envio fechava a SEGUNDA janela e perdia o que estava nela
// (auditoria da madrugada de 31/12/2026).
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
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

const etiqueta = (nome) => [{ nome, quantidade: 1, dataFabricacao: '2026-12-30', diasValidade: 3 }];
function Botoes({ aoTerminar }) {
  const { abrirEtiquetas, fecharEtiquetas } = useUI();
  return (<>
    <button onClick={() => abrirEtiquetas(etiqueta('Purê'), { aoTerminar })}>abrir purê</button>
    <button onClick={() => abrirEtiquetas(etiqueta('Molho'))}>abrir molho</button>
    <button onClick={fecharEtiquetas}>fechar tudo</button>
  </>);
}
const tocar = (texto) => act(async () => { fireEvent.click(typeof texto === 'string' ? screen.getByText(texto) : screen.getByRole('button', { name: texto })); });

let soltar;
beforeEach(() => {
  estado.enviar = vi.fn(() => new Promise(r => { soltar = r; }));
  estado.app = {
    prefs: {}, setPrefs: vi.fn(), setPref: vi.fn(), produtos: [], modulo: 'producao', etiquetasImpressas: [],
    online: true, permissoes: null, adicionarEtiquetas: vi.fn(), registrarImpressoes: vi.fn(),
  };
});
afterEach(cleanup);

it('o fim do envio antigo conta a etiqueta, mas não fecha a janela nova', async () => {
  const aoTerminar = vi.fn();
  await act(async () => { render(<UIProvider><Botoes aoTerminar={aoTerminar} /><EtiquetaPrint /></UIProvider>); });
  await tocar('abrir purê');
  await tocar(/^Imprimir/);
  expect(estado.enviar).toHaveBeenCalledTimes(1);
  await tocar('fechar tudo');
  await tocar('abrir molho');
  await act(async () => { soltar(); });
  expect(estado.app.registrarImpressoes).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Quantidade de etiquetas de Molho')).toBeTruthy();
  expect(aoTerminar).not.toHaveBeenCalled();
});

it('sem trocar de janela, o fim do envio fecha como sempre', async () => {
  const aoTerminar = vi.fn();
  await act(async () => { render(<UIProvider><Botoes aoTerminar={aoTerminar} /><EtiquetaPrint /></UIProvider>); });
  await tocar('abrir purê');
  await tocar(/^Imprimir/);
  await act(async () => { soltar(); });
  expect(screen.queryByLabelText('Quantidade de etiquetas de Purê')).toBeNull();
  expect(aoTerminar).toHaveBeenCalledTimes(1);
});
