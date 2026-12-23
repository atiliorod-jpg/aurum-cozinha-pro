// =====================================================================
//  UM PEDAÇO DO APP QUE NÃO BAIXOU (23/12/2026, auditoria)
//
//  Cada tela é um arquivo, baixado quando alguém a abre. Dois casos falham, e
//  os dois mostravam "Esta tela travou" ou uma mensagem em inglês:
//   • SAIU VERSÃO NOVA com o app aberto: o arquivo da versão velha não existe
//     mais. Recarregar resolve, e o app faz isso sozinho (BarreiraDeErro).
//   • SEM INTERNET, no que não vem na instalação (planilha, painel da Aurum,
//     leitor de QR do iPhone): só dá para dizer que falta internet.
// =====================================================================
import { versaoNovaPronta } from './atualizarApp';

// Chrome, Firefox e Safari, nesta ordem; o último é o servidor que devolve uma
// página no lugar do arquivo que saiu
const NAO_BAIXOU = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|not a valid JavaScript MIME type/i;
export const parteNaoBaixou = (erro) => NAO_BAIXOU.test(String(erro?.message || erro || ''));

const CHAVE = 'pe::_recarregou';
const ESPERA_MS = 2 * 60 * 1000;

/**
 * Recarregar sozinho resolve? ⚠️ UMA VEZ A CADA 2 MINUTOS, com a marca na aba:
 * se o arquivo continua faltando depois de recarregar, o app ficaria piscando
 * em laço. Sem internet só vale quando a versão nova já está no aparelho.
 */
export function podeRecarregarSozinho(agora = Date.now()) {
  if (navigator.onLine === false && !versaoNovaPronta()) return false;
  try {
    if (agora - (Number(sessionStorage.getItem(CHAVE)) || 0) < ESPERA_MS) return false;
    sessionStorage.setItem(CHAVE, String(agora));
    return true;
  } catch { return false; } // sem onde marcar, não arrisca o laço
}

/** `baixarParte(() => import('xlsx'), 'A planilha')`: a falha vira uma frase para a pessoa. */
export async function baixarParte(importar, nome) {
  try { return await importar(); }
  catch (causa) {
    throw Object.assign(new Error(versaoNovaPronta()
      ? 'O app foi atualizado. Recarregue a tela e tente de novo.'
      : `${nome} precisa de internet na primeira vez. Confira a conexão e tente de novo.`), { causa, parte: true });
  }
}
