// =====================================================================
//  OS DIAS ANTERIORES DA DEMONSTRAÇÃO (31/12/2026)
//
//  O relatório de desperdício e a folha da vigilância abriam VAZIOS para quem
//  visitava, enquanto o de etiquetas já trazia dias de exemplo. São as duas
//  telas que o dono do restaurante mais quer ver antes de contratar.
//  ⚠️ HOJE FICA DE FORA de propósito: o que aparece hoje é o que o visitante
//  fez. E nada é sorteado: a mesma data dá sempre os mesmos números.
// =====================================================================
import { addDias } from '../utils/datas';

const PESSOAS = ['Maria', 'João'];
// [id do item, nome, unidade, quantidade, motivo] — os itens da demonstração
const PERDAS = [
  ['bib_molho_de_tomate_da_casa', 'Molho de tomate da casa', 'kg', 1.2, 'Sobra de produção'],
  ['bib_frango_desfiado', 'Frango desfiado', 'kg', 0.65, 'Vencido'],
  ['bib_queijo_mussarela', 'Queijo mussarela', 'kg', 0.3, 'Vencido'],
  ['bib_picanha_porcao', 'Picanha (porção)', 'unid', 2, 'Devolução do cliente'],
  ['bib_molho_de_tomate_da_casa', 'Molho de tomate da casa', 'kg', 0.8, 'Queimado'],
  ['bib_frango_desfiado', 'Frango desfiado', 'kg', 0.4, 'Caiu no chão'],
  ['bib_picanha_porcao', 'Picanha (porção)', 'unid', 1, 'Erro no pedido'],
];
const domingo = (dia) => new Date(`${dia}T12:00:00Z`).getUTCDay() === 0;

/** Os descartes de exemplo, no formato que o banco devolve. */
export function descartesDeExemplo(hojeISO, dias = 45) {
  const linhas = [];
  for (let i = 1; i <= dias; i++) {
    const dia = addDias(hojeISO, -i);
    if (domingo(dia)) continue; // a casa de exemplo fecha no domingo
    for (let j = 0; j <= i % 2; j++) {
      const [item_id, item_nome, unidade, base, motivo] = PERDAS[(i + j * 3) % PERDAS.length];
      const noite = (i + j) % 2 === 1;
      const hora = noite ? '21:40' : '11:20';
      linhas.push({
        id: `exemplo-${i}-${j}`, dia, hora, quando: `${dia}T${hora}:00-03:00`, turno: noite ? 'Noite' : 'Manhã',
        item_id, item_nome, unidade, motivo, responsavel: PESSOAS[(i + j) % 2],
        quantidade: unidade === 'kg' ? Math.round((base + (i % 4) * 0.15) * 1000) / 1000 : base,
        editado_em: null, original: null,
      });
    }
  }
  return linhas;
}

/** As etiquetas de exemplo da folha da vigilância, como as impressas no aparelho. */
export function etiquetasDeExemplo(hojeISO, produtos = [], dias = 45) {
  const itens = produtos.filter(p => p && p.ativo !== false).slice(0, 6);
  const linhas = [];
  for (let i = 1; i <= dias && itens.length; i++) {
    const dia = addDias(hojeISO, -i);
    if (domingo(dia)) continue;
    for (let j = 0; j < 2; j++) {
      const p = itens[(i + j) % itens.length];
      const armazenamento = p.armazenamentoPadrao || 'refrigerado';
      const prazo = Number(p.prazos?.[armazenamento]) || 3;
      const hora = j ? '15:30' : '09:10';
      linhas.push({
        id: `exemplo-${i}-${j}`, impressoEm: dia, hora, nome: p.nome, tipoData: p.tipoData, armazenamento,
        fabricacao: dia, validade: addDias(dia, prazo), responsavel: PESSOAS[(i + j) % 2], copias: 2 + ((i + j) % 4),
      });
    }
  }
  return linhas;
}
