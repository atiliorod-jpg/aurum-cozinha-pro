// @vitest-environment jsdom
// Apagar uma etiqueta impressa tira do banco PRIMEIRO e só depois da lista
// (31/12/2026): com o servidor fechado respondendo vazio, o app dizia "Etiqueta
// apagada", e ela continuava contada no relatório, sem botão para tirar.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { hoje } from '../../utils/formatters';

const m = vi.hoisted(() => ({ resposta: { data: true, error: null }, tirou: [], avisos: [], pedidos: [] }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: async (nome, args) => { m.pedidos.push([nome, args]); return m.resposta; } } }));
vi.mock('../../store/AppContext', () => ({ useApp: () => ({
  etiquetasImpressas: [{ id: 'e1', nome: 'Frango', copias: 2, impressoEm: hoje(), impressoEmHora: '09:00', impressaoId: 'i1' }],
  produtos: [], rid: 'r1', nuvemCarregada: true, tirarEtiquetaDaLista: (e) => m.tirou.push(e.id), etiquetaAindaSubindo: () => false,
}) }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ sessao: { restauranteId: 'r1', cargo: 'diretoria' } }) }));
vi.mock('../../store/UIContext', () => ({ useUI: () => ({ toast: (t, tipo) => m.avisos.push([tipo, t]), confirm: async () => true, abrirEtiquetas: () => {} }) }));
const { ListaDeImpressas } = await import('../etiquetas/Impressas');

beforeEach(() => { m.tirou = []; m.avisos = []; m.pedidos = []; });
afterEach(cleanup);
const apagar = async (resposta) => {
  m.resposta = resposta;
  render(<ListaDeImpressas />);
  fireEvent.click(screen.getByLabelText('Apagar etiqueta de Frango'));
  await waitFor(() => expect(m.avisos).toHaveLength(1));
  return m.avisos[0];
};

describe('apagar etiqueta impressa', () => {
  it('⚠️ servidor que responde vazio, uma página ou não responde: a etiqueta FICA na lista', async () => {
    for (const message of ['', '<html>Service Unavailable</html>', 'TypeError: Failed to fetch']) {
      const [tipo, texto] = await apagar({ data: null, error: { message } });
      expect([tipo, texto], message).toEqual(['erro', 'Precisa de internet para apagar: a etiqueta também sai do relatório.']);
      expect(m.tirou, message).toEqual([]);
      cleanup(); m.avisos = [];
    }
  });
  it('recusa do banco aparece com o motivo, e a etiqueta fica', async () => {
    expect(await apagar({ data: null, error: { message: 'Só a conta dona apaga.' } })).toEqual(['erro', 'Não apaguei: Só a conta dona apaga.']);
    expect(m.tirou).toEqual([]);
  });
  it('deu certo: sai do banco e da lista', async () => {
    expect((await apagar({ data: true, error: null }))[0]).toBe('sucesso');
    expect(m.pedidos[0]).toMatchObject(['apagar_impressao', { p_id: 'i1' }]);
    expect(m.tirou).toEqual(['e1']);
  });
});
