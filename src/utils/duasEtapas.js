// =====================================================================
//  O CÓDIGO DO PAINEL DA AURUM VALE 12 HORAS (M68, 23/12/2026)
//
//  A sessão com as duas etapas não vencia nunca: um celular perdido com o
//  painel aberto dava acesso a todos os clientes, para sempre. O banco
//  (`sou_super_admin()`) e a função `restaurante` recusam o código de mais de
//  12 horas; a tela pede o novo UMA HORA ANTES, para ninguém ver o painel vazio.
//
//  ⚠️ PELA HORA DO TOKEN, NÃO PELA DO APARELHO. O token traz quando foi feito
//  (`iat`) e quando o código foi digitado (`amr`), os dois no relógio do
//  servidor. Com a hora do aparelho, um celular adiantado pediria o código sem
//  parar. O token se renova a cada hora no máximo: por isso a folga é de 1 hora.
// =====================================================================

export const HORAS_DO_CODIGO = 12;
const HORAS_NA_TELA = HORAS_DO_CODIGO - 1;

/** O que está escrito no token (sem conferir a assinatura: isso é do servidor). */
function lerToken(token) {
  try {
    const meio = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(meio)) || {};
  } catch { return {}; }
}

/** O login passou pelas duas etapas, mas o código já é velho? */
export function codigoVenceu(token) {
  const { iat, amr } = lerToken(token);
  const codigos = (Array.isArray(amr) ? amr : [])
    .filter(m => m?.method === 'totp').map(m => Number(m.timestamp) || 0);
  if (!codigos.length) return true;
  return Number(iat) - Math.max(...codigos) >= HORAS_NA_TELA * 3600;
}
