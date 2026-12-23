// Conciliação da trilha de auditoria entre a linha OTIMISTA (montada no
// aparelho para a tela responder na hora) e a DEFINITIVA (gravada pela RPC
// registrar_auditoria, migração 18).
//
// O problema: os dois ids são gerados em lugares diferentes — o local é
// `Date.now()_random`, o do banco é `encode(gen_random_bytes(8),'hex')`. O merge
// da hidratação e o do tempo real deduplicam POR ID, então nunca casavam e a
// tela mostrava cada ação duas vezes. Pior, o resultado era gravado no cache:
// a duplicata sobrevivia ao recarregar.
//
// Por que casar por CONTEÚDO e não trocar o id na resposta da RPC: a linha
// otimista também chega ao banco pelo replay do outbox (bem depois, às vezes
// depois de recarregar o app, quando quem gravou já nem está mais em memória),
// e o cache de quem já usava o app está cheio de duplicatas antigas. Casar por
// conteúdo conserta os três casos com um caminho só.

import { plural } from './formatters';

/**
 * Quanto o banco guarda do detalhe (migração 18); o resto ele corta sem avisar.
 * ⚠️ QUEM ESCREVE NA TRILHA TEM DE CABER AQUI (22/12/2026): o casamento abaixo é
 * pelo texto inteiro, e a ação de detalhe comprido aparecia duas vezes na tela.
 */
export const CABE_NO_DETALHE = 400;

/**
 * Os itens de um lançamento numa frase da trilha. `resto` é quanto a frase já
 * ocupa. A lista inteira, se couber; senão, "2 Frango, 3 Arroz e mais 28 itens".
 */
export function listaNaTrilha(partes, resto = 0) {
  const cabe = CABE_NO_DETALHE - resto;
  for (let n = partes.length; n > 0; n--) {
    const fora = partes.length - n;
    const texto = partes.slice(0, n).join(', ') + (fora ? ` e mais ${plural(fora, 'item', 'itens')}` : '');
    if (texto.length <= cabe) return texto;
  }
  return partes.length ? plural(partes.length, 'item', 'itens') : '';
}

const JANELA_MS = 120000; // 2 min: cobre relógio do tablet fora de hora sem colapsar ações repetidas legítimas

const mesmoTexto = (a, b) => String(a || '') === String(b || '');

/**
 * Remove das linhas LOCAIS aquelas que já chegaram do servidor.
 *
 * O casamento é 1 para 1 (cada linha do servidor consome no máximo uma local),
 * então duas ações idênticas de verdade continuam aparecendo duas vezes.
 *
 * @param {Array} servidor linhas vindas do banco
 * @param {Array} locais   linhas que só existem neste aparelho
 * @returns {Array} as locais que realmente ainda não subiram
 */
export function conciliarAuditoria(servidor, locais, janelaMs = JANELA_MS) {
  const doServidor = Array.isArray(servidor) ? servidor : [];
  const doAparelho = Array.isArray(locais) ? locais : [];
  if (!doServidor.length || !doAparelho.length) return doAparelho;

  const usados = new Set();
  return doAparelho.filter(l => {
    const i = doServidor.findIndex((s, idx) =>
      !usados.has(idx)
      && mesmoTexto(s.acao, l?.acao)
      && mesmoTexto(s.detalhe, l?.detalhe)
      && Math.abs((s.ts || 0) - (l?.ts || 0)) <= janelaMs);
    if (i < 0) return true;   // ainda não subiu: mantém na tela
    usados.add(i);
    return false;             // já veio do banco: a definitiva é a que fica
  });
}

/**
 * O banco gravou agora a ação que este aparelho guardou como `idLocal`.
 *
 * ⚠️ A definitiva leva a hora do BANCO, que é a da subida: feita sem internet
 * às 10h e enviada às 15h, ela nunca casava com a daqui (mais de 2 minutos de
 * diferença) e a tela mostrava a ação duas vezes até alguém sair da conta. Se
 * a definitiva já chegou pelo tempo real, a daqui sai; se não, passa a ter a
 * hora de agora e casa quando ela chegar.
 */
export function confirmarAuditoria(lista, idLocal, agora = Date.now()) {
  const minha = (lista || []).find(l => l?.id === idLocal);
  if (!minha) return lista;
  const outras = lista.filter(l => l !== minha);
  // o código do banco é só letra e número; o deste aparelho tem "_" no meio
  const definitivas = outras.filter(l => !String(l?.id).includes('_'));
  return [...outras, ...conciliarAuditoria(definitivas, [{ ...minha, ts: agora }])].sort((a, b) => (a.ts || 0) - (b.ts || 0));
}
