import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(url, key, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

let avulsos = 0;
/**
 * Um cliente À PARTE, que vive só na memória: serve para conferir a senha do
 * login sem mexer na sessão deste aparelho (ver confirmarSenhaDoLogin).
 *
 * ⚠️ POR QUE NÃO O DE SEMPRE (22/12/2026, auditoria: acesso-2): entrar com
 * senha no cliente do app TROCA a sessão do aparelho. O banco reconhece o
 * aparelho pela sessão, então via um aparelho novo e deixava o antigo ocupando
 * vaga por 30 dias — a casa com 3 aparelhos recebia a cobrança de um 4º que
 * não existe. Quem usa este tem de soltar no fim (soltarAvulso).
 */
export const clienteAvulso = () => createClient(url, key, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    // chave própria: dois clientes na mesma chave disputariam a mesma sessão
    storageKey: `aurum-avulso-${++avulsos}`,
  },
});

/** Encerra a sessão do cliente avulso no servidor e o descarta. Nunca lança. */
export async function soltarAvulso(cliente) {
  if (!cliente) return;
  try { await cliente.auth.signOut({ scope: 'local' }); } catch { /* sem internet: a sessão morre sozinha */ }
  try { await cliente.auth.dispose?.(); } catch { /* versão sem o método */ }
}
