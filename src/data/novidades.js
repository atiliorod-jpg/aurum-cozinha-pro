// Novidades do app (changelog voltado ao CLIENTE — linguagem simples, sem jargão).
// A cada atualização relevante, adicione um item NO TOPO e atualize APP_VERSAO
// com a mesma "versao". O app mostra um aviso "O que há de novo" uma vez quando
// o cliente abre uma versão mais nova, e a lista fica em Administração → Conta → Novidades.
//
// ⚠️ SEM PREÇO E SEM DESCONTO AQUI (22/12/2026). Esta lista fica no ar para
// sempre: a de julho prometia o anual com 20% quando ele já era 10%, e quem lê
// um preço no app pode cobrar por ele. O preço mora só na tela Pagamento.

export const APP_VERSAO = '2026.12.31';

export const NOVIDADES = [
  {
    versao: '2026.12.31',
    data: '31/12/2026',
    titulo: 'Voz melhor, mais itens prontos e impressão mais segura',
    itens: [
      'A voz entende "dúzia" e "meia dúzia", e a busca acha macaxeira, jerimum e charque pelos nomes daqui.',
      'Mais de 300 itens prontos, e dá para escolher vários de uma vez e conferir os prazos numa janela só.',
      'Se a impressora parar de responder no meio, o app avisa e você manda de novo.',
      'Se a data ou a hora do aparelho estiver errada, o app avisa antes de você imprimir.',
      'No máximo 50 etiquetas por vez, para ninguém gastar o rolo sem querer.',
      'A ficha do item avisa quando o prazo na geladeira passa de 5 dias ou quando o nome já existe.',
      'O relatório de desperdício compara com o período anterior.',
      'Prazos para a parede: em Administração → Folha para a vigilância, uma folha com o prazo de cada item, para deixar perto de onde se etiqueta.',
      'Telas ajustadas para celular estreito e para quem usa a letra grande do Android.',
    ],
  },
  {
    versao: '2026.12.24',
    data: '24/12/2026',
    titulo: 'Etiqueta mais rápida e acessos mais simples',
    itens: [
      'Cada pessoa toca no nome e digita a própria senha de 2 números, criada por ela na primeira vez.',
      'A Administração tem uma senha só dela.',
      'Busca por voz: diga o item, a quantidade e como vai guardar.',
      'Prazo em horas e minutos, e métodos de conservação criados por você, como "pista fria".',
      'Sal, açúcar e farinha: ligue "Não vence depois de aberto" no item, e a etiqueta usa a data da embalagem.',
      'Em Planos e pagamento, você vê cada cobrança e avisa ali mesmo que pagou.',
      'Folha para a vigilância: as etiquetas e validades do período, em Administração, para mostrar ou salvar em PDF.',
    ],
  },
  {
    versao: '2026.07.18',
    data: '18/07/2026',
    titulo: 'Pagamento por Pix e vários ajustes',
    itens: [
      'Pagamento por Pix: o QR já vem com o valor preenchido, e agora há planos mensal, semestral e anual.',
      'Botão de Ajuda no topo para você relatar um problema ou sugerir uma melhoria — com um passo a passo de como descrever.',
      'Aviso quando o teste ou a assinatura está perto de vencer.',
      'Textos revisados e a descrição da "entrada avulsa" ficou mais clara (item só porcionado, sem receita).',
    ],
  },
];
