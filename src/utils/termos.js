// O aceite dos Termos na tela (M69, 24/12/2026). O que o banco sabe da conta
// chega em `aceite` (AuthContext): { versao, aceito_em, senha_inicial, montagem }.

const partes = (v) => String(v || '0').split('.').map(Number);

/** A versão aceita cobre a versão atual? '1.10' vem depois de '1.9'. */
export function aceiteEmDia(aceita, atual) {
  if (!aceita) return false;
  const [a1, a2 = 0] = partes(aceita);
  const [b1, b2 = 0] = partes(atual);
  return a1 > b1 || (a1 === b1 && a2 >= b2);
}

/**
 * Falta aceitar para usar a Administração? Sem resposta do banco (sem internet)
 * não se cobra nada.
 * ⚠️ `montagem`: a Aurum ainda pode estar montando a conta antes de entregar
 * (cláusula 8), e não é ela quem aceita os Termos pelo cliente.
 */
export const faltaAceitar = (aceite, atual) => !!aceite && !aceite.montagem && !aceiteEmDia(aceite.versao, atual);
