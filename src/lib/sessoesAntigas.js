// =====================================================================
//  O LOGIN DO BANCO ANTIGO (31/12/2026)
//
//  O Supabase guarda o login do aparelho numa chave com o nome do projeto
//  (`sb-<projeto>-auth-token`). Quando o banco mudou para São Paulo, o nome
//  mudou, e o login do projeto antigo ficou esquecido no aparelho: não serve
//  para mais nada, mas é uma chave de entrada guardada à toa.
//
//  ⚠️ Só apaga o que é de OUTRO projeto. A chave atual (e as irmãs dela,
//  `-user` e `-code-verifier`) nunca entra: apagá-la é tirar a cozinha da conta.
// =====================================================================

const EH_LOGIN = /^sb-[a-z0-9]+-auth-token(-user|-code-verifier)?$/;

export function limparSessoesDeOutroBanco(chaveAtual, guarda = globalThis.localStorage) {
  // sem saber qual é a atual, não arrisca
  if (!chaveAtual || !EH_LOGIN.test(chaveAtual)) return 0;
  try {
    const velhas = Object.keys(guarda)
      .filter(k => EH_LOGIN.test(k) && k.replace(/-(user|code-verifier)$/, '') !== chaveAtual);
    velhas.forEach(k => guarda.removeItem(k));
    return velhas.length;
  } catch { return 0; }
}
