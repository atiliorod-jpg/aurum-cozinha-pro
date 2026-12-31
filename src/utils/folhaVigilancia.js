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
import { metodosDoProduto, rotuloDoMetodo, temPrazo, textoDoPrazo } from './metodos';
import { gruposDoProduto, ordemDosGrupos } from './grupos';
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

// ── Prazos para a parede (31/12/2026) ─────────────────────────
//
// A norma de alimentos do Recife (Norma Técnica SESAU 1/2017, art. 118) manda
// deixar fixado, onde se porciona e se cola a etiqueta, como a casa define a
// validade do que prepara. Os prazos já estão nos itens: aqui viram uma folha.
//
// ⚠️ SÓ O QUE A CASA CADASTROU. Item sem prazo fica fora do papel e aparece na
// tela, para alguém preencher: na parede, um traço seria lido como "não vence".

/** { grupos: [{ nome, itens: [{ id, nome, aberto, prazos }] }], faixas, semPrazo: [nomes] } */
export function prazosParaAParede(produtos, { armazenamentos = [], estados = [], categorias = [] } = {}) {
  const porGrupo = new Map(), usados = new Set(), semPrazo = [];
  // a mesma ordem em todos os itens (a da casa), para a coluna ser lida de relance
  const vez = (m) => { const i = armazenamentos.findIndex(a => a.id === m.armazenamento); return i < 0 ? armazenamentos.length : i; };
  const emOrdem = (produtos || []).filter(p => p && p.ativo !== false && p.nome)
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  for (const p of emOrdem) {
    const metodos = metodosDoProduto(p).filter(temPrazo).sort((a, b) => vez(a) - vez(b));
    const aberto = p.tipoData === 'abertura';
    if (!metodos.length && !(aberto && p.valeEmbalagem)) { semPrazo.push(p.nome); continue; }
    metodos.forEach(m => usados.add(m.armazenamento));
    // item em dois grupos sai uma vez só, no principal
    const grupo = gruposDoProduto(p)[0] || 'OUTROS';
    if (!porGrupo.has(grupo)) porGrupo.set(grupo, []);
    porGrupo.get(grupo).push({
      id: p.id, nome: p.nome, aberto,
      prazos: metodos.length
        ? metodos.map(m => `${rotuloDoMetodo(m, armazenamentos, estados)}: ${textoDoPrazo(m)}`)
        : ['Vale a data da embalagem'],
    });
  }
  const ordem = ordemDosGrupos(categorias), lugar = (g) => { const i = ordem.indexOf(g); return i < 0 ? ordem.length : i; };
  return {
    grupos: [...porGrupo].sort(([a], [b]) => lugar(a) - lugar(b) || a.localeCompare(b, 'pt-BR')).map(([nome, itens]) => ({ nome, itens })),
    faixas: armazenamentos.filter(a => usados.has(a.id) && a.faixa).map(a => `${a.nome}: ${a.faixa}`),
    semPrazo,
  };
}
