// O PALCO dos testes da fila: o app de verdade (AppProvider) com o servidor de mentira (23/12/2026)
import { vi, expect } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';
import { AppProvider, useApp } from '../AppContext';
import { criarServidor } from './servidorDeMentira';
import { outboxGet } from '../../lib/cache';
import { hoje } from '../../utils/formatters';

export const RID = 'casa-a';
export const DONA = { usuarioId: 'u1', nome: 'Maria', cargo: 'cozinha', cargoDaConta: 'diretoria', restauranteId: RID, restauranteNome: 'Casa A', produto: 'completo' };
export const item = (id, extra = {}) => ({ id, nome: id, categoria: 'Carnes', unidade: 'kg', min: 0, max: 0, ativo: true, ...extra });
export const etiqueta = (id, extra = {}) => ({ id, nome: 'Frango', produtoId: 'frango', copias: 1, impressoEm: hoje(), validade: hoje(), medida: '1 kg', ...extra });
export const entrada = (quantidade = 1) => ({ data: hoje(), itens: [{ produtoId: 'frango', quantidade }] });

export function criarPalco(palco) {
  const p = { app: null, avisos: [], aberto: null };
  const espiar = (v) => { p.app = v; };
  const Sonda = () => { espiar(useApp()); return null; };
  const Tela = () => <AppProvider><Sonda /></AppProvider>;
  p.servidor = () => palco.servidor;
  p.fila = (rid = RID) => outboxGet(rid);
  p.internet = async (tem) => {
    palco.online = tem;
    palco.servidor.modo = tem ? 'ok' : 'semRede';
    await act(async () => { window.dispatchEvent(new Event(tem ? 'online' : 'offline')); });
  };
  p.abrir = async (esperar = true) => {
    p.aberto = render(<Tela />);
    if (esperar) await waitFor(() => expect(p.app.nuvemCarregada).toBe(true), { timeout: 15000 });
  };
  p.redesenhar = async () => { await act(async () => { p.aberto.rerender(<Tela />); }); };
  p.fechar = () => { p.aberto.unmount(); p.app = null; };
  p.assentar = async (ms = 30) => { await act(async () => { await new Promise(r => setTimeout(r, ms)); }); };
  p.fazer = async (gesto) => { let r; await act(async () => { r = await gesto(); }); return r; };
  p.semFila = (rid = RID) => waitFor(() => expect(p.fila(rid)).toEqual([]), { timeout: 8000 });
  const anotar = (e) => p.avisos.push([e.type, e.detail]);
  const NOMES = ['aviso-da-fila', 'registro-recusado', 'escrita-bloqueada', 'fila-cheia'];
  p.preparar = (auth = { sessao: DONA, impersonando: null, administracaoAberta: false }) => {
    localStorage.clear();
    palco.servidor = criarServidor({ rid: RID });
    palco.guardados = new Map();
    palco.online = true;
    palco.auth = auth;
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => palco.online });
    vi.stubGlobal('fetch', async () => { if (palco.servidor.modo !== 'ok') throw new TypeError('Failed to fetch'); return new Response(''); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    p.avisos = [];
    for (const nome of NOMES) window.addEventListener(nome, anotar);
    palco.servidor.gravarDoc('produtos', [item('frango', { nome: 'Frango' }), item('carne', { nome: 'Carne' })]);
    palco.servidor.gravarDoc('prefs', { guia: true, gramaturasMigradas: true, produtoVisto: 'completo' });
  };
  p.desmontar = () => {
    cleanup();
    for (const nome of NOMES) window.removeEventListener(nome, anotar);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  };
  return p;
}
