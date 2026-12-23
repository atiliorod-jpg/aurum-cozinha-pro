// @vitest-environment jsdom
// O pedaço do app que não baixou (23/12/2026, auditoria): versão nova publicada
// com o app aberto, e a planilha sem internet.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const palco = vi.hoisted(() => ({ relatar: null, toast: null, xlsx: null, pronta: false }));
vi.mock('../../lib/relatarErro', () => ({ relatarErro: (...a) => palco.relatar(...a) }));
vi.mock('../../store/UIContext', () => ({ useUI: () => ({ toast: palco.toast, confirm: async () => true }) }));
vi.mock('../../store/AppContext', () => ({ useApp: () => ({ produtos: [], setProdutos: () => {}, categorias: [], setCategorias: () => {}, prefs: {}, logAudit: () => {}, modulo: 'producao' }) }));
vi.mock('../../utils/atualizarApp', () => ({ versaoNovaPronta: () => palco.pronta }));
vi.mock('xlsx', () => { if (!palco.xlsx) throw new Error('Failed to fetch dynamically imported module: /assets/xlsx-a1.js'); return palco.xlsx; });

import BarreiraDeErro from '../BarreiraDeErro';
import PlanilhaDeItens from '../PlanilhaDeItens';
import { baixarParte, parteNaoBaixou } from '../../utils/parteDoApp';

const comInternet = (sim) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(sim);
let recarregar;
beforeEach(() => {
  sessionStorage.clear();
  palco.relatar = vi.fn(); palco.toast = vi.fn(); palco.pronta = false; palco.xlsx = null;
  recarregar = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload: recarregar, hash: '', pathname: '/compras' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

const quebrar = (mensagem) => {
  const Tela = () => { throw new TypeError(mensagem); };
  return render(<BarreiraDeErro><Tela /></BarreiraDeErro>);
};
const NAO_VEIO = 'Failed to fetch dynamically imported module: https://app/assets/Compras-a1.js';

describe('a tela cujo arquivo não veio', () => {
  it('com internet: recarrega sozinho UMA vez, sem laço', () => {
    comInternet(true);
    quebrar(NAO_VEIO);
    expect(recarregar).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toMatch(/versão nova/);
    cleanup();
    quebrar(NAO_VEIO); // o arquivo continua faltando depois de recarregar
    expect(recarregar).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Esta tela não foi baixada')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir de novo' }));
    expect(recarregar).toHaveBeenCalledTimes(2);
  });

  it('sem internet: explica, sem recarregar; com a versão nova já no aparelho, recarrega', () => {
    comInternet(false);
    quebrar(NAO_VEIO);
    expect(recarregar).not.toHaveBeenCalled();
    expect(screen.getByText(/Confira a internet/)).toBeTruthy();
    cleanup();
    palco.pronta = true;
    quebrar(NAO_VEIO);
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it('erro de verdade continua sendo erro: não recarrega sozinho e vai para o painel', () => {
    comInternet(true);
    quebrar("Cannot read properties of undefined (reading 'nome')");
    expect(recarregar).not.toHaveBeenCalled();
    expect(screen.getByText('Esta tela travou')).toBeTruthy();
    expect(palco.relatar).toHaveBeenCalled();
  });

  it('reconhece a frase de cada navegador', () => {
    for (const m of [NAO_VEIO, 'error loading dynamically imported module: x', 'Importing a module script failed.', "'text/html' is not a valid JavaScript MIME type."]) expect(parteNaoBaixou(new Error(m))).toBe(true);
    expect(parteNaoBaixou(new Error('Failed to fetch'))).toBe(false);
  });
});

describe('a planilha', () => {
  it('sem internet: baixar e importar dizem em português o que falta', async () => {
    render(<PlanilhaDeItens soEtiq aoFechar={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Baixar planilha' }));
    await waitFor(() => expect(palco.toast).toHaveBeenCalledWith('A planilha precisa de internet na primeira vez. Confira a conexão e tente de novo.', 'erro'));
    palco.toast.mockClear();
    fireEvent.change(screen.getByLabelText('Arquivo da planilha'), { target: { files: [new File(['x'], 'a.xlsx')] } });
    await waitFor(() => expect(palco.toast).toHaveBeenCalledWith(expect.stringMatching(/precisa de internet/), 'erro'));
  });

  it('documento do Word no lugar da planilha: diz o que usar, sem a frase em inglês do leitor', async () => {
    palco.xlsx = { read: () => { throw new Error('Unsupported ZIP file'); }, utils: {} };
    render(<PlanilhaDeItens soEtiq aoFechar={() => {}} />);
    fireEvent.change(screen.getByLabelText('Arquivo da planilha'), { target: { files: [new File(['x'], 'a.docx')] } });
    await waitFor(() => expect(palco.toast).toHaveBeenCalledWith('Não consegui ler este arquivo. Use a planilha baixada aqui, salva em Excel (.xlsx).', 'erro'));
  });

  it('com a versão velha aberta: pede para recarregar', async () => {
    palco.pronta = true;
    await expect(baixarParte(() => Promise.reject(new Error(NAO_VEIO)), 'A planilha')).rejects.toMatchObject({ parte: true, message: expect.stringMatching(/Recarregue a tela/) });
  });
});
