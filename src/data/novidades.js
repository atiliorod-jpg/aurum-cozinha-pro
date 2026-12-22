// Novidades do app (changelog voltado ao CLIENTE — linguagem simples, sem jargão).
// A cada atualização relevante, adicione um item NO TOPO e atualize APP_VERSAO
// com a mesma "versao". O app mostra um aviso "O que há de novo" uma vez quando
// o cliente abre uma versão mais nova, e a lista fica em Administração → Conta → Novidades.
//
// ⚠️ SEM PREÇO E SEM DESCONTO AQUI (22/12/2026). Esta lista fica no ar para
// sempre: a de julho prometia o anual com 20% quando ele já era 10%, e quem lê
// um preço no app pode cobrar por ele. O preço mora só na tela Pagamento.

export const APP_VERSAO = '2026.07.18';

export const NOVIDADES = [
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
