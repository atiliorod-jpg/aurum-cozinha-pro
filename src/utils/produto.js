// =====================================================================
//  Produto contratado — O QUE A CONTA COMPROU
//
//  Existem dois produtos comerciais saindo deste mesmo código:
//    • 'etiquetas' — Aurum Etiquetas: só imprimir, cadastrar itens e
//                    acompanhar validade. É o produto de entrada.
//    • 'completo'  — Aurum Cozinha Pro: tudo, incluindo estoque.
//
//  ⚠️ ESTE É O TERCEIRO EIXO DE GATING DO APP, e os três respondem a
//  perguntas DIFERENTES. Confundi-los é como o próximo bug nasce:
//
//    temRecurso(modulo, x)          → em que tipo de COZINHA estou?   (modulos.js)
//    pode(sessao, permissoes, x)    → o que meu CARGO deixa fazer?    (permissoes.js)
//    produtoTem(produto, x)         → o que a CONTA comprou?          (aqui)
//
//  Foi avaliado reaproveitar RECURSOS_MODULO com um tipo de estoque
//  'etiquetas' em vez de criar este arquivo. Descartado por um motivo
//  concreto: as chaves dos documentos são namespeadas por módulo, então o
//  catálogo viraria 'etiquetas::produtos' — e no dia do upgrade o cliente
//  abriria a Cozinha de Produção e veria o catálogo VAZIO, com os itens dele
//  vivos no banco e nenhuma tela alcançando, sem erro nenhum. Rodando no
//  módulo 'producao' raiz, o upgrade é só trocar a coluna.
//
//  ⚠️ NOME. É `produto`, nunca `plano`: PLANOS (assinatura.js) já significa a
//  DURAÇÃO paga (mensal/semestral/anual). Os eixos são independentes —
//  existe "etiquetas anual" e "completo mensal".
//
//  Isto é trava de INTERFACE, como as permissões. A barreira dura que importa
//  é o cliente não conseguir trocar o próprio produto, e essa está no banco:
//  `restaurantes` só tem policy de SELECT, e definir_produto exige
//  sou_super_admin() (migração 27).
// =====================================================================

export const PRODUTO_PADRAO = 'completo';

export const RECURSOS_PRODUTO = {
  etiquetas: {
    etiquetas: true,          // imprimir etiqueta (catálogo + avulsas)
    itens: true,              // cadastro próprio de itens
    biblioteca: true,         // itens prontos para adicionar com um toque
    // ⚠️ VOLTOU A GUARDAR EM 09/09/2026, e a inversão tem motivo — não é
    // esquecimento. Isto era `false` desde 30/08 por uma razão correta na
    // época: as linhas gravadas só eram lidas pela contagem por câmera do
    // Inventário e pela tela de Validades, DUAS TELAS QUE ESTE PRODUTO NÃO
    // TEM. Cinquenta etiquetas num dia eram cinquenta registros para ninguém.
    //
    // Agora existe leitor: a tela `/impressas` deste produto, que repete uma
    // etiqueta rasgada COM AS DATAS ORIGINAIS. Sem o registro, reimprimir
    // obriga a remontar tudo — e remontar recalcula a validade a partir de
    // hoje, ou seja, devolve um pote mentindo sobre a própria idade.
    //
    // O custo continua existindo (uma linha por lote, sincronizada com o
    // servidor) e agora é pago por algo que o cliente vê. `podarEtiquetas`
    // segue limitando o crescimento.
    //
    // ⚠️ Esta chave já se chamou `validadesEtiqueta: true` e era MENTIRA: nada
    // no app a consultava, e o produto tinha perdido a tela de validades. Flag
    // que ninguém lê não fica só inútil — ela fica errada em silêncio e alguém
    // toma decisão em cima dela depois.
    historicoEtiquetas: true,
    configEtiqueta: true,     // tamanho, campos, QR, armazenamentos
    equipe: true,             // responsáveis pela etiqueta
    // o que este produto NÃO comprou
    estoque: false, lotes: false, receitas: false, relatorios: false,
    financeiro: false, multiEstoque: false, administracao: false,
    inventario: false, compras: false, fecharTurno: false,
  },
  completo: {
    etiquetas: true, itens: true, biblioteca: true, historicoEtiquetas: true,
    configEtiqueta: true, equipe: true,
    estoque: true, lotes: true, receitas: true, relatorios: true,
    financeiro: true, multiEstoque: true, administracao: true,
    inventario: true, compras: true, fecharTurno: true,
  },
};

/**
 * A conta comprou este recurso?
 *
 * ⚠️ ESTRITO (`=== true`), pela mesma razão que temRecurso é: recurso ausente
 * ou nome digitado errado NÃO pode ligar tela sozinho. Um `!== false` aqui
 * faria `produtoTem('etiquetas', 'relatoriosFinanceiros')` — chave que não
 * existe — devolver true e abrir a tela para quem não pagou por ela.
 */
export const produtoTem = (produto, recurso) =>
  (RECURSOS_PRODUTO[produto] || RECURSOS_PRODUTO[PRODUTO_PADRAO])[recurso] === true;

/**
 * Produto EFETIVO da tela, considerando o modo suporte.
 *
 * ⚠️ Sem o ramo do `impersonando`, o suporte quebra: a sessão continua sendo a
 * do super-admin, que não tem restauranteId nem produto, então cairia em
 * 'completo'. O suporte abriria o app inteiro dentro de uma conta de
 * etiquetas — com estoque vazio, porque aquele cliente nunca lançou nada — e
 * sairia diagnosticando um problema que não existe. Mesmo padrão que o
 * AppContext já usa para resolver o `rid` do impersonado.
 */
export function produtoAtivo(sessao, impersonando = null, agora = Date.now()) {
  if (impersonando?.produto) return impersonando.produto;
  // ⚠️ PLANO EMPRESTADO (M41). A Aurum pode deixar quem paga o Etiquetas
  // experimentar o Completo por um tempo. Enquanto o prazo vale, é ELE que
  // manda; quando vence, a conta volta SOZINHA para o que ela paga — sem
  // ninguém precisar lembrar de desfazer.
  //
  // ⚠️ E os dados lançados durante o empréstimo NÃO somem: os dois produtos
  // gravam nas mesmas chaves (ver o bloco no topo deste arquivo), então
  // estoque e compras ficam guardados, invisíveis, e reaparecem inteiros se a
  // pessoa assinar o completo depois. Só as TELAS mudam.
  const emprestado = emprestimoAtivo(sessao, agora);
  return emprestado || sessao?.produto || PRODUTO_PADRAO;
}

/** O plano emprestado, se houver um valendo agora. `null` quando não há. */
export function emprestimoAtivo(sessao, agora = Date.now()) {
  const p = sessao?.produtoTeste;
  if (!p || !RECURSOS_PRODUTO[p]) return null;
  const ate = sessao?.produtoTesteAte ? new Date(sessao.produtoTesteAte).getTime() : 0;
  return ate > agora ? p : null;
}

/**
 * ⚠️ A PORTA DOS TESTES (28/12/2026, pedido do dono: "não é para deixar o Pro
 * visível para as pessoas"). `?teste=pro` abre a demonstração do Pro na tela de
 * entrada SÓ no computador de quem desenvolve, que é onde o robô roda. No
 * endereço publicado ela não existe: o dono abre o Pro pelo painel da Aurum.
 */
export function portaDosTestes(local) {
  if (!local || !/^(localhost|127\.0\.0\.1)$/.test(local.hostname || '')) return false;
  try { return new URLSearchParams(local.search || '').get('teste') === 'pro'; } catch { return false; }
}

/** Atalho de leitura para as telas: esta conta é do produto menor? */
export const soEtiquetas = (produto) => produto === 'etiquetas';

/**
 * O que gravar nas prefs quando o produto da conta muda debaixo do cliente.
 *
 * ⚠️ A conta sobe de plano no painel do super-admin, longe do cliente: do lado
 * dele o app amanhece com telas novas e o estoque zerado. Marcar a virada é o
 * que deixa o app dizer "seus itens estão aqui, falta a quantidade" em vez de
 * parecer que o cadastro se perdeu.
 *
 * `visto` desconhecido (conta que nunca gravou a marca) só REGISTRA onde está:
 * sem isso, o primeiro deploy daria boas-vindas de upgrade a todo mundo.
 * Devolve `null` quando não há nada a gravar.
 */
export function marcaDeUpgrade(visto, atual, data) {
  if (!atual || visto === atual) return null;
  if (visto === 'etiquetas' && atual === 'completo') return { produtoVisto: atual, upgradeEm: data };
  return { produtoVisto: atual };
}
