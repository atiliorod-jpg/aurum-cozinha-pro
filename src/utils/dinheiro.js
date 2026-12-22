// =====================================================================
//  Dinheiro digitado: um leitor só para todo campo de valor (22/12/2026)
//
//  ⚠️ POR QUE EXISTE. No painel, cada campo lia o ponto de um jeito: num ele
//  era a vírgula, nos outros era apagado como separador de milhar. "480.50"
//  numa cobrança à parte chegava ao cliente como R$ 48.050,00, e "1.200" num
//  pagamento virava R$ 1,20.
//
//  A vírgula é sempre o centavo. O ponto é milhar quando separa grupos de três
//  ("1.200", "1.234,56") e é centavo quando sobram uma ou duas casas
//  ("480.50"), porque há teclado de aparelho que só oferece o ponto.
//
//  ⚠️ NA DÚVIDA, RECUSA. "1,200" é mil e duzentos para uns e um e vinte para
//  outros, e o que for lido aqui vai direto para o Pix do cliente.
// =====================================================================

const COM_VIRGULA = /^\d+(,\d{1,2})?$/;                    // 1200 · 99,9 · 1234,56
const COM_PONTO = /^\d+\.\d{1,2}$/;                        // 480.50
const COM_MILHAR = /^[1-9]\d{0,2}(\.\d{3})+(,\d{1,2})?$/;  // 1.200 · 1.234,56

/**
 * Lê um campo de valor e devolve { valor, erro }. Com erro, `valor` é null e a
 * frase é para mostrar à pessoa; `oQue` completa o "Digite…" do campo vazio.
 */
export function lerDinheiro(texto, oQue = 'o valor') {
  const recusar = (erro) => ({ valor: null, erro });
  const t = String(texto ?? '').trim().replace(/^R\$\s*/i, '');
  if (!t) return recusar(`Digite ${oQue}.`);
  if (/^[-−–]/.test(t)) return recusar('O valor tem de ser maior que zero.');

  let valor = NaN;
  if (COM_PONTO.test(t)) valor = Number(t);
  else if (COM_VIRGULA.test(t) || COM_MILHAR.test(t)) valor = Number(t.replace(/\./g, '').replace(',', '.'));

  if (!Number.isFinite(valor)) return recusar(`Não entendi "${t.slice(0, 20)}". Escreva assim: 99,90 ou 1.200,00.`);
  if (valor <= 0) return recusar('O valor tem de ser maior que zero.');
  return { valor, erro: '' };
}
