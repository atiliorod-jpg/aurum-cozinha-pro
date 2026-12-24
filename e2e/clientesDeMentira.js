// =====================================================================
//  SETE CLIENTES INVENTADOS para abrir o painel da Aurum no robô (22/12/2026)
//
//  O painel só abre com a conta da Aurum e as duas etapas, então nenhum teste
//  o abria. Aqui cada cliente está numa situação: avisou que pagou, contrato
//  atrasado com impressora, teste acabando, vencido, suspenso, cortesia, e um
//  cadastro que ninguém liberou ainda.
//  As colunas são as do banco (M28 a M64); nenhum dado é de verdade.
// =====================================================================
import { dias } from './servidorFalso.js';

const id = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const dia = (n) => dias(n).slice(0, 10);
const cliente = (n, nome, extra) => ({
  id: id(n), nome, created_at: dias(-120 + n), assinatura_ate: null, max_usuarios: 3, bloqueado: false,
  aviso_pagamento_em: null, aviso_pagamento_plano: null, aviso_pagamento_nome: null, produto: 'etiquetas',
  cnpj: `11.222.333/0001-${10 + n}`, whatsapp: '(81) 90000-0000', cidade: 'Recife', uf: 'PE',
  teste_ate: null, produto_teste: null, produto_teste_ate: null, regime: 'pagante', cortesia_ate: null,
  parcela_contrato: null, contrato_dia: null, desconto_tipo: null, desconto_valor: null, desconto_ate: null, aparelhos_extras: 0,
  ...extra,
});

export const PAGOU = id(1);
export const CONTRATO = id(2);

export const RESTAURANTES = [
  cliente(1, 'Bistrô da Praça', { assinatura_ate: dias(3), aviso_pagamento_em: dias(-0.1), aviso_pagamento_plano: 'mensal', aviso_pagamento_nome: 'João da Silva', aparelhos_extras: 1 }),
  cliente(2, 'Restaurante e Pizzaria Sabor do Agreste Pernambucano', { assinatura_ate: dias(-4), parcela_contrato: 99.9, contrato_dia: new Date(dias(-4)).getDate() }),
  // ⚠️ dias inteiros: com 1,5 dava "2 dias" à tarde e "1 dia" de manhã, e o robô barrava a publicação
  cliente(3, 'Café Aurora', { teste_ate: dias(2) }),
  cliente(4, 'Cantina Velha', { assinatura_ate: dias(-20) }),
  cliente(5, 'Hotel Beira-Mar', { assinatura_ate: dias(40), bloqueado: true, produto: 'completo' }),
  cliente(6, 'Escola de Gastronomia', { regime: 'cortesia', cortesia_ate: dias(200) }),
  cliente(7, 'Padaria Nova', { created_at: dias(-0.5) }),
];

const recado = (n, rest, tipo, dados, extra) => ({
  id: id(50 + n), restaurante_id: id(rest), restaurante_nome: RESTAURANTES[rest - 1].nome, usuario_nome: 'Maria', tipo, dados,
  contexto: 'cozinha · Chrome · tela / · versão 1', status: 'novo', created_at: dias(-n), resposta: null, respondida_em: null,
  resposta_lida: false, mensagens: [], ...extra,
});

export const PAINEL = {
  tabelas: {
    restaurantes: RESTAURANTES,
    erros_app: [
      { id: 1, criado_em: dias(-1), visto_em: dias(-0.2), restaurante_id: PAGOU, tipo: 'tela', mensagem: 'Erro inventado pelo robô', onde: 'Etiquetas', tela: '/', versao: 'abc1234', vezes: 3 },
    ],
  },
  rpc: {
    feedback_todos: () => [
      recado(1, 1, 'bug', { onde: '', aconteceu: 'A impressora desconecta sozinha depois do almoço' }),
      recado(2, 3, 'pedido', { pedido: 'Quero comprar a impressora parcelada', tipoPedido: 'impressora', forma: 'mensal' }),
      recado(3, 4, 'sugestao', { ideia: 'Imprimir duas etiquetas por vez', porque: 'fica mais rápido' }),
      recado(4, 6, 'sugestao', { ideia: 'Já resolvida', porque: '' }, { status: 'resolvido' }),
      // a Aurum respondeu e o cliente escreveu de novo: espera a Aurum
      recado(5, 2, 'bug', { onde: '', aconteceu: 'A etiqueta sai torta' }, {
        resposta: 'Troque a bobina', respondida_em: dias(-4), resposta_lida: true,
        mensagens: [{ de: 'aurum', texto: 'Troque a bobina', em: dias(-4) }, { de: 'cliente', texto: 'Troquei e continua torta', em: dias(-3) }],
      }),
      // respondido, e o cliente ainda não voltou: não é coisa para hoje
      recado(6, 6, 'sugestao', { ideia: 'Fonte maior', porque: '' }, {
        status: 'visto', resposta: 'Vamos ver', respondida_em: dias(-5), mensagens: [{ de: 'aurum', texto: 'Vamos ver', em: dias(-5) }],
      }),
    ],
    presenca_dos_restaurantes: () => [{ restaurante_id: PAGOU, agora: 1, quem: ['Maria'], ultimo: dias(0) }],
    usuarios_de_todos_restaurantes: () => RESTAURANTES.map((r, i) => ({ restaurante_id: r.id, id: id(70 + i), nome: r.nome, cargo: 'diretoria', email: `cliente${i + 1}@teste.invalid`, ativo: true })),
    encargos_pendentes_admin: () => [{ id: id(80), restaurante_id: CONTRATO, vencimento: dia(-4), dias_atraso: 4, base: 159.9, multa: 3.2, juros: 0.21, valor: 3.41, lancado_em: dias(-1), lancado_por: 'robo@teste.invalid', quitado_em: null, dispensado_em: null }],
    cobrancas_avulsas_admin: () => [{ id: id(81), restaurante_id: CONTRATO, descricao: 'Bobina de etiqueta (10 rolos)', valor: 189.5, lancado_em: dias(-2), lancado_por: 'robo@teste.invalid', quitado_em: null, dispensado_em: null }],
    impressoras_admin: () => [
      { id: id(82), restaurante_id: CONTRATO, unidade_id: null, forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 3, inicio: dia(-95), observacao: 'MDK-022', saldo_cobrado_em: null, removida_em: null, criada_em: dias(-95), criada_por: 'robo@teste.invalid', pix_proprio: false, avisado_em: null, avisado_por: null },
      // com Pix próprio (M71), e o cliente já avisou que pagou
      { id: id(83), restaurante_id: CONTRATO, unidade_id: null, forma: 'anual', parcelas: 1, valor_parcela: 560, parcelas_pagas: 0, inicio: dia(-3), observacao: 'MDK-022', saldo_cobrado_em: null, removida_em: null, criada_em: dias(-3), criada_por: 'robo@teste.invalid', pix_proprio: true, avisado_em: dias(-0.2), avisado_por: 'Pedro Lima' },
    ],
    aparelhos_admin: () => [
      { id: id(90), restaurante_id: PAGOU, nome: 'Android · Chrome', situacao: 'ativo', criado_em: dias(-30), visto_em: dias(0), pedido_em: null, pagador: null },
      { id: id(91), restaurante_id: PAGOU, nome: 'iPhone · Safari', situacao: 'aguardando', criado_em: dias(-1), visto_em: dias(0), pedido_em: dias(-0.3), pagador: 'Ana Souza' },
    ],
    notas_admin_todas: () => [
      { restaurante_id: PAGOU, notas: 'Cliente antigo', desconto_motivo: null, regime_motivo: null },
      { restaurante_id: id(6), notas: null, desconto_motivo: null, regime_motivo: 'parceria' },
    ],
    // quem autorizou o suporte (M69): o banco responde só as que valem agora
    suportes_abertos: () => [
      { restaurante_id: PAGOU, ate: new Date(Date.now() + 5 * 3600 * 1000).toISOString(), pode_mexer: true },
      { restaurante_id: CONTRATO, ate: new Date(Date.now() + 2 * 3600 * 1000).toISOString(), pode_mexer: false },
    ],
    entrar_como_suporte: ({ p_restaurante }) => ({ ok: true, pode_mexer: p_restaurante === PAGOU }),
    casas_em_suporte: () => [PAGOU, CONTRATO],
    aceites_admin: () => RESTAURANTES.map((r, i) => ({
      restaurante_id: r.id, versao: i % 2 ? null : '1.4', aceito_em: i % 2 ? null : dias(-10), nome: r.nome, origem: 'cadastro', senha_inicial: i === 6,
    })),
    pagamentos_do_restaurante: () => [
      { id: id(95), pago_em: dia(-27), valor: 99.9, plano: 'mensal', produto: 'etiquetas', dias: 30, meio: 'pix', contas_extras: 1, valor_extras: 20, observacao: 'Pix conferido', registrado_por: 'robo@teste.invalid' },
    ],
    uso_do_restaurante: () => [{ ultimo_acesso: dias(-0.1), usuarios: 1, usuarios_ativos: 1, itens: 42, etiquetas: 1234, registros: 0, ultima_gravacao: dias(-0.1) }],
    log_admin: () => [{ id: 1, restaurante_id: PAGOU, restaurante: 'Bistrô da Praça', tabela: 'restaurantes', acao: 'UPDATE', mudancas: { assinatura_ate: { de: dias(-27), para: dias(3) } }, feito_por: 'robo@teste.invalid', criado_em: dias(-27) }],
    historico_restaurante: () => [{ id: id(96), chave: 'produtos', versao: 7, criado_em: dias(-2), itens: 42, bytes: 9000 }],
    exclusoes_admin: () => [{
      id: id(97), restaurante_id: id(98), nome: 'Restaurante que Fechou as Portas em Caruaru', cnpj: '11222333000199', produto: 'etiquetas', criado_em: dias(-300), apagado_em: dias(-30), apagado_por: 'robo@teste.invalid', usuarios: 1, registros: 10,
      financeiro: {
        pagamentos: [{ pago_em: dia(-90), valor: 99.9, valor_extras: 20, plano: 'mensal', dias: 30 }, { pago_em: dia(-60), valor: 80, valor_extras: 0, plano: 'avulsa', dias: 0 }],
        cobrancas: [{ descricao: 'Bobina de etiqueta (10 rolos)', valor: 189.5, lancado_em: dias(-50) }], encargos: [],
        impressoras: [{ forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 3, inicio: dia(-95), saldo_cobrado_em: null }],
      },
    }],
    recebido_por_mes: () => [{ mes: `${dia(0).slice(0, 7)}-01`, total: 1099.9, quantos: 9 }],
  },
};
