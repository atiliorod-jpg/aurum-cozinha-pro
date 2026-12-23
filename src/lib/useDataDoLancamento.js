import { useState } from 'react';
import { hoje } from '../utils/formatters';

/**
 * A data de um formulário de lançamento: HOJE, até alguém escolher outra.
 *
 * ⚠️ O APARELHO PASSA A NOITE COM A TELA ABERTA (22/12/2026). Valia a data do
 * dia em que a tela abriu, e de manhã o lançamento saía com a de ontem. Era só o
 * dia errado no relatório; agora que o saldo segue a data (utils/estoque.js), a
 * saída de hoje iria para antes da contagem de hoje e não abateria nada.
 *
 * Campo apagado continua apagado: quem digita a data passa por ele vazio.
 *
 * `contando`: a contagem já começou, e o dia dela não muda no meio. O jantar
 * contado às 23h55 e fechado à 0h10 é do dia que acabou.
 */
export function useDataDoLancamento(contando = false) {
  const [escolhida, setEscolhida] = useState(null);
  const [comecou, setComecou] = useState(null);
  if (contando !== !!comecou) setComecou(contando ? hoje() : null);
  const sugerida = comecou ?? hoje();
  return [escolhida ?? sugerida, (dia) => setEscolhida(dia === sugerida ? null : dia)];
}
