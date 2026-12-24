// Tradução dos erros do Supabase na troca de senha (ver atualizarSenha e
// pedirCodigoDaSenha no AuthContext). Fica fora do contexto para dar teste.
//
// ⚠️ A "troca segura de senha" está LIGADA no Supabase: com o login aberto há
// mais de 24 h, a senha só muda com o código de 6 números que chega no e-mail
// da conta. Os códigos de erro abaixo são os do Supabase (auth-js), não texto.

// Frase legível de propósito: se algum dia cair na tela da recuperação de
// senha, ela se explica sozinha.
export const SENHA_PRECISA_CODIGO = 'Para trocar a senha, confirme com o código enviado ao e-mail da conta.';

/** Mensagem em português para o erro da troca, ou null se não há tradução. */
export function erroDaTrocaDeSenha(error) {
  const codigo = error?.code;
  if (codigo === 'reauthentication_needed' || codigo === 'reauth_nonce_missing') return SENHA_PRECISA_CODIGO;
  if (codigo === 'reauthentication_not_valid') return 'Código errado ou vencido. Peça outro.';
  if (codigo === 'current_password_required' || codigo === 'current_password_invalid') return 'A senha atual não confere. Se não lembra dela, saia da conta e toque em "Esqueci minha senha".';
  if (codigo === 'same_password') return 'A nova senha é igual à atual.';
  return null;
}

/** Mensagem em português para o erro ao pedir o código, ou null. */
export function erroDoPedidoDeCodigo(error) {
  if (error?.code === 'over_email_send_rate_limit' || error?.status === 429) {
    return 'Espere um minuto para pedir outro código.';
  }
  return null;
}
