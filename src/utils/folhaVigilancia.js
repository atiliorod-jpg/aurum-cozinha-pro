// =====================================================================
//  FOLHA PARA A VIGILÂNCIA (24/12/2026)
//
//  O fiscal pede para ver o controle de validade, e a casa só tinha gráficos
//  ("quantas etiquetas por dia"). Aqui é uma linha por etiqueta impressa, com
//  o que está escrito no pote.
//
//  ⚠️ NADA É ARRUMADO: etiqueta sem validade ou sem responsável aparece com um
//  traço. É um documento da casa; folha que esconde a falha não protege ninguém.
// =====================================================================
import { fmtData } from './formatters';
import { nomeDoArmazenamento } from './armazenamento';
import { diasNoPeriodo, somarDias } from './relatorioEtiquetas';

/** Acima disso a folha vira um livro, e ninguém lê. */
export const MAX_DIAS_DA_FOLHA = 92;

/** O período da folha: { de, ate, cortou }. Fica com os dias mais novos. */
export const periodoDaFolha = ({ de, ate }) => (diasNoPeriodo(de, ate) > MAX_DIAS_DA_FOLHA
  ? { de: somarDias(ate, -(MAX_DIAS_DA_FOLHA - 1)), ate, cortou: true }
  : { de, ate, cortou: false });

/** As cozinhas da unidade pedida (null = a principal). */
export const cozinhasDaUnidade = (estoques, unidadeId) => new Set((estoques || [])
  .filter(e => (e.unidade || null) === (unidadeId || null)).map(e => e.id));

const dia = (iso, hora) => (iso ? `${fmtData(iso)}${hora ? ` ${hora}` : ''}` : '—');

/** Uma linha por etiqueta, na ordem em que saíram, com os textos do papel. */
export function linhasDaFolha(etiquetas, armazenamentos = []) {
  return [...(etiquetas || [])]
    .sort((a, b) => `${a.impressoEm || ''}${a.impressoEmHora || a.hora || ''}`.localeCompare(`${b.impressoEm || ''}${b.impressoEmHora || b.hora || ''}`))
    .map(e => {
      const hora = e.semHora ? '' : e.hora || '';
      return {
        id: e.id,
        item: `${e.nome || 'Sem nome'}${e.medida ? ` · ${e.medida}` : ''}`,
        aberto: e.tipoData === 'abertura',
        conservacao: [e.armazenamento && nomeDoArmazenamento(armazenamentos, e.armazenamento), e.estadoNome].filter(Boolean).join(' · ') || '—',
        feito: dia(e.fabricacao, hora),
        validade: e.validade ? dia(e.validade, e.validadeHora || (e.validadeSemHora ? '' : hora)) : e.valeEmbalagem ? 'Ver embalagem' : '—',
        lote: e.lote || '—',
        responsavel: e.responsavel || '—',
        copias: Number(e.copias) || 1,
      };
    });
}
