// =====================================================================
//  O QUE A CÓPIA DE SEGURANÇA TRAZ DE VOLTA DAS CONFIGURAÇÕES
//  (23/12/2026, auditoria)
//
//  O cartão diz "itens, prazos, equipe e configurações num arquivo só", e de
//  tudo o que a casa configura só voltava a chave do guia: os armazenamentos,
//  os motivos do desperdício e o endereço ficavam de fora, sem aviso.
//
//  ⚠️ LISTA BRANCA, E COM A FORMA CONFERIDA. O arquivo vem de fora e pode ter
//  sido editado. Ficam SEMPRE de fora a autorização do suporte, o pedido de
//  upgrade e as marcas internas (…Migradas, produtoVisto): voltar uma dessas
//  mudaria quem entra na conta ou refaria uma conversão já feita.
// =====================================================================

const objeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v) => typeof v === 'string' && v.trim() !== '';
const ligaDesliga = (v) => (typeof v === 'boolean' ? v : undefined);
const dias = (v) => (Number.isFinite(v) && v > 0 ? v : undefined);
/** Só as linhas boas; se não sobrar nenhuma, a chave não entra. */
const lista = (boa) => (v) => {
  const boas = Array.isArray(v) ? v.filter(boa) : [];
  return boas.length ? boas : undefined;
};

const CHAVES = {
  guia: ligaDesliga,
  autoMinMax: ligaDesliga,
  minMaxPorDiaSemana: ligaDesliga,
  diasMin: dias,
  diasMax: dias,
  etiquetaConfig: (v) => (objeto(v) && (v.campos === undefined || objeto(v.campos)) ? v : undefined),
  armazenamentos: lista(a => objeto(a) && texto(a.id) && texto(a.nome)),
  estadosConservacao: lista(e => objeto(e) && texto(e.id) && texto(e.nome)),
  motivosDescarte: lista(texto),
  turnosDescarte: lista(t => objeto(t) && texto(t.nome) && texto(t.inicio)),
};

/**
 * As configurações da cópia que entram nesta conta.
 *
 * ⚠️ O ENDEREÇO SÓ VOLTA NA MESMA CONTA. Quem monta a segunda casa a partir da
 * cópia da primeira imprimiria o endereço errado em todas as etiquetas. A
 * cópia de antes de 23/12/2026 não diz de que conta é, e conta como outra.
 */
export function prefsDaCopia(dados, contaAberta) {
  const daCopia = objeto(dados?.prefs) ? dados.prefs : {};
  const patch = {};
  for (const [chave, ler] of Object.entries(CHAVES)) {
    const valor = ler(daCopia[chave]);
    if (valor !== undefined) patch[chave] = valor;
  }
  const temEndereco = objeto(daCopia.estabelecimento) && Object.values(daCopia.estabelecimento).some(texto);
  const mesmaConta = !!contaAberta && dados?.conta?.id === contaAberta;
  if (temEndereco && mesmaConta) {
    patch.estabelecimento = Object.fromEntries(
      Object.entries(daCopia.estabelecimento).filter(([, v]) => typeof v === 'string'));
  }
  return { patch, enderecoFicou: temEndereco && !mesmaConta };
}

/** O aviso depois de baixar: o que não veio na cópia, dito na hora. */
export function avisarDaCopia(toast, { faltou = [] } = {}) {
  if (!faltou.length) { toast('Cópia baixada.', 'sucesso'); return; }
  toast(`Cópia baixada sem ${faltou.join(' e ')}. Para levar tudo, baixe em Administração, com internet.`, 'aviso', { duracao: 10000 });
}
