// O cliente à parte que confere a senha do login (22/12/2026, auditoria:
// acesso-2). O que importa: ele não guarda nada no aparelho, não renova
// sozinho, não lê o endereço e não divide a chave com o cliente do app.
import { describe, it, expect, vi } from 'vitest';

const criados = vi.hoisted(() => []);
vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url, _chave, opcoes) => {
    const c = { opcoes, auth: { signOut: vi.fn(async () => ({ error: null })), dispose: vi.fn(async () => {}) } };
    criados.push(c);
    return c;
  },
}));

import { supabase, clienteAvulso, soltarAvulso } from '../supabase';

describe('cliente avulso', () => {
  it('vive só na memória e nunca usa a chave de outro cliente', () => {
    const a = clienteAvulso();
    const b = clienteAvulso();
    for (const c of [a, b]) {
      expect(c.opcoes.auth).toMatchObject({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
      expect(c.opcoes.auth.storageKey).toBeTruthy();
    }
    expect(a.opcoes.auth.storageKey).not.toBe(b.opcoes.auth.storageKey);
    // o do app usa a chave padrão, e continua guardando a sessão
    expect(supabase.opcoes.auth).toEqual({ persistSession: true, autoRefreshToken: true, detectSessionInUrl: true });
  });

  it('ao soltar, encerra só a sessão DELE no servidor; falha de rede não estoura', async () => {
    const c = clienteAvulso();
    await soltarAvulso(c);
    expect(c.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(c.auth.dispose).toHaveBeenCalled();

    const semRede = clienteAvulso();
    semRede.auth.signOut = vi.fn(async () => { throw new Error('sem rede'); });
    semRede.auth.dispose = undefined; // versão antiga da biblioteca
    await expect(soltarAvulso(semRede)).resolves.toBeUndefined();
    await expect(soltarAvulso(null)).resolves.toBeUndefined();
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });
});
