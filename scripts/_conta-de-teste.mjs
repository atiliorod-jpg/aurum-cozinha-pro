// Cria uma conta de TESTE já confirmada e entra com ela — SEM mandar e-mail.
// Devolve o mesmo formato do `auth.signUp` ({ data: { user, session }, error }),
// para os pentests trocarem uma chamada pela outra sem mexer no resto.
//
// ⚠️ POR QUE NÃO `signUp` (auditoria 10/12/2026). Desde 31/08 a confirmação de
// e-mail está ligada: `signUp` não devolve sessão, o login falha calado
// ("Email not confirmed") e o resto do teste roda como ANÔNIMO — seis pentests
// ficaram meses vermelhos pelo motivo errado, sem testar nada. E cada `signUp`
// MANDA um e-mail de confirmação pelo Resend para um endereço .invalid:
// devolução que estraga a reputação do remetente e gasta a cota de 30
// e-mails/hora do projeto — a MESMA da recuperação de senha dos clientes.
// A API de administração cria a conta já confirmada e não manda nada.
//
// ⚠️ A chave de serviço só existe no .env.local desta máquina; nunca no app.
import { createClient } from '@supabase/supabase-js';

export function clienteDeServico(env) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error('\n❌ Falta SUPABASE_SERVICE_ROLE_KEY no .env.local (cria a conta de teste já confirmada).\n');
    process.exit(1);
  }
  return createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function criarContaDeTeste(cliente, svc, email, senha) {
  if (!/^pentest\./.test(email)) {
    // o pentest-limpar só apaga o que começa com "pentest." — conta fora disso
    // ficaria para sempre no banco de produção
    throw new Error(`conta de teste precisa começar com "pentest.": ${email}`);
  }
  const { data: criada, error: eCria } = await svc.auth.admin.createUser({
    email, password: senha, email_confirm: true,
  });
  if (eCria) return { data: { user: null, session: null }, error: eCria };
  const { data, error } = await cliente.auth.signInWithPassword({ email, password: senha });
  if (error) return { data: { user: criada.user, session: null }, error };
  return { data, error: null };
}

// Conta nova nasce SEM liberar (M55: o teste grátis começa quando a Aurum
// libera). Sem isto o banco recusa TODA gravação e as recusas que o pentest
// espera passam pelo motivo errado.
export async function liberarCasaDeTeste(svc, rid, dias = 1) {
  const { error } = await svc.from('restaurantes')
    .update({ teste_ate: new Date(Date.now() + dias * 86_400_000).toISOString() }).eq('id', rid);
  if (error) throw new Error(`não consegui liberar a casa de teste: ${error.message}`);
}

// Desde a M62 a conta dona é "cozinha" para o banco até abrir a
// Administração NAQUELA sessão. Cria a senha (vale porque o login acabou de
// ser feito) e abre. Devolve true se abriu.
export async function abrirAdministracaoDeTeste(cliente, senha = '135790') {
  const { error } = await cliente.rpc('definir_senha_administracao', { p_nova: senha });
  if (error) throw new Error(`não consegui criar a senha da Administração: ${error.message}`);
  const { data } = await cliente.rpc('abrir_administracao', { p_senha: senha });
  return data?.ok === true;
}
