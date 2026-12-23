// Dados do MODO DEMONSTRAÇÃO — 100% locais (nunca tocam o Supabase).
// Gerados em relação ao dia atual para o Dashboard/Relatório parecerem vivos.
//
// MODELO DO PRODUTO (importante): este app é de PRODUÇÃO INTERNA da casa —
// porcionamentos e semiacabados. "Parmegiana" no estoque = EMPANADO (porção);
// o molho é OUTRO item semiacabado; a montagem final acontece na hora de
// servir e fica fora do sistema. A demo precisa ensinar exatamente isso.

import { hoje } from '../utils/formatters';
import { addDias } from '../utils/datas';
import { SECO_BASE, SECO_CATEGORIAS } from './seco';
import { MODULO_PADRAO } from '../utils/modulos';

const d = (n) => addDias(hoje(), -n); // n dias atrás
const ts = (n, h = 10) => Date.now() - n * 86400000 - (24 - h) * 3600000;

const P = (id, nome, categoria, unidade, extra = {}) => ({
  id, nome, categoria, unidade, ativo: true,
  estoqueInicial: 0, min: 0, max: 0, valCongelado: 0, valResfriado: 0, ...extra,
});

/**
 * Seed da demonstração POR MÓDULO.
 *
 * Antes esta função ignorava o módulo e devolvia sempre o estoque da produção,
 * e o ramo demo do AppContext gravava em chaves CRUAS ('produtos', 'compras')
 * sem passar por k()/kc(). Duas consequências: o Estoque Seco da demo exibia
 * picanha e filé mignon — que não são mantimento nenhum — e o que o visitante
 * lançava "no Seco" reaparecia na "Produção", porque os três módulos dividiam
 * a mesma chave de cache.
 */
export function gerarDemoSeed(modulo = MODULO_PADRAO) {
  if (modulo === 'seco') return seedSeco();
  if (modulo === 'finalizacao') return seedFinalizacao();
  return seedProducao();
}

function seedProducao() {
  const produtos = [
    // O estoque da casa é em PORÇÕES/UNIDADES (já porcionadas). A matéria-prima
    // a granel (filé cru, queijo, batata) fica em kg — é a exceção.
    P('picanha', 'Picanha (porção)', 'PROTEÍNAS', 'unid', { min: 20, max: 60, valCongelado: 30, valResfriado: 3, pesoUnidade: 180 }),
    P('frango', 'Filé de Frango (porção)', 'PROTEÍNAS', 'unid', { min: 20, max: 50, valCongelado: 30, valResfriado: 2, pesoUnidade: 150, marca: 'Sadia', sif: '124' }),
    P('tilapia', 'Filé de Tilápia (porção)', 'PROTEÍNAS', 'unid', { min: 15, max: 40, valCongelado: 25, valResfriado: 2, pesoUnidade: 140 }),
    // Matéria-prima crua a granel (kg) — é porcionada/produzida aqui
    P('file', 'Filé Mignon (cru, kg)', 'PROTEÍNAS', 'kg', { min: 8, max: 18, valCongelado: 30, valResfriado: 3 }),
    P('queijo', 'Queijo Muçarela', 'FRIOS', 'kg', { min: 4, max: 10, valResfriado: 12, marca: 'Tirolez' }),
    P('batata', 'Batata Palito Congelada', 'CONGELADOS', 'kg', { min: 10, max: 25, valCongelado: 90 }),
    // Semiacabados produzidos pela casa (porção/base — NUNCA prato montado)
    P('molho', 'Molho de Tomate da Casa', 'PRODUZIDOS', 'L', { min: 5, max: 15, valCongelado: 20, valResfriado: 4 }),
    P('empanado', 'Empanado de Filé (porção)', 'PRODUZIDOS', 'unid', { min: 20, max: 60, valCongelado: 15, valResfriado: 2, pesoUnidade: 150 }),
  ];
  const categorias = ['PROTEÍNAS', 'PRODUZIDOS', 'FRIOS', 'CONGELADOS'];
  const pessoas = ['Maria', 'João'];
  // Destinos de saída = transferência INTERNA (cozinha principal / outras unidades)
  const locais = [{ id: 'cozinha', nome: 'Cozinha principal' }, { id: 'unidade_centro', nome: 'Unidade Centro' }];
  const producoes = [{
    id: 'rec_empanado', nome: 'Empanado de Filé (porcionamento)', produtoFinalId: 'empanado',
    rendimentoBase: 20, armazenamento: 'congelado',
    // porcionamento: abate só a proteína controlada; secos apenas monitorados.
    // SEM molho e SEM queijo — a montagem final não é armazenada.
    ingredientes: [
      { abate: true, produtoId: 'file', quantidade: 3 },
      { abate: false, nome: 'Farinha panko', unidade: 'kg', quantidade: 0.6 },
      { abate: false, nome: 'Ovos', unidade: 'unid', quantidade: 8 },
    ],
  }, {
    id: 'rec_molho', nome: 'Molho de Tomate da Casa', produtoFinalId: 'molho',
    rendimentoBase: 10, armazenamento: 'resfriado',
    ingredientes: [{ abate: false, nome: 'Tomate pelado', unidade: 'kg', quantidade: 8 }],
  }];

  const entrada = (n, itens, extra = {}) => ({
    id: `demo_e${n}_${itens[0].produtoId}`, ts: ts(n), data: d(n), hora: '09:30',
    responsavel: 'Maria', armazenamento: 'congelado',
    itens: itens.map(i => ({ ...i, validade: addDias(d(n), 20) })), ...extra,
  });
  const saida = (n, itens, destino = 'cozinha') => ({
    id: `demo_s${n}_${destino}_${itens[0].produtoId}`, ts: ts(n, 16), data: d(n), hora: '16:00',
    responsavel: 'João', destino, itens,
  });

  const entradas = [
    // filé cru (kg) para produzir; porções de frango já porcionadas (entrada avulsa)
    entrada(6, [{ produtoId: 'file', quantidade: 15 }, { produtoId: 'frango', quantidade: 25 }]),
    entrada(5, [{ produtoId: 'queijo', quantidade: 8 }, { produtoId: 'batata', quantidade: 20 }]),
    // porcionamento puro (cortado e embalado, sem receita): picanha e tilápia em porções
    entrada(4, [{ produtoId: 'picanha', quantidade: 30 }, { produtoId: 'tilapia', quantidade: 20 }]),
    // produção de ontem: molho base + porcionamento do empanado (itens SEPARADOS)
    { id: 'demo_prod_molho', ts: ts(1, 11), data: d(1), hora: '11:00', responsavel: 'Maria', armazenamento: 'resfriado',
      producaoId: 'demo_pid1', obs: 'Produção: Molho de Tomate da Casa (semiacabado)',
      monitorados: [{ nome: 'Tomate pelado', unidade: 'kg', quantidade: 8 }],
      itens: [{ produtoId: 'molho', quantidade: 10, validade: addDias(d(1), 4) }] },
    { id: 'demo_prod_empanado', ts: ts(1, 14), data: d(1), hora: '14:00', responsavel: 'Maria', armazenamento: 'congelado',
      producaoId: 'demo_pid2', obs: 'Produção: Empanado de Filé (porcionamento)',
      monitorados: [{ nome: 'Farinha panko', unidade: 'kg', quantidade: 1.2 }, { nome: 'Ovos', unidade: 'unid', quantidade: 16 }],
      itens: [{ produtoId: 'empanado', quantidade: 40, validade: addDias(d(1), 15) }] },
  ];
  const saidas = [
    saida(4, [{ produtoId: 'frango', quantidade: 5 }]),
    saida(3, [{ produtoId: 'picanha', quantidade: 10 }, { produtoId: 'batata', quantidade: 6 }]),
    saida(2, [{ produtoId: 'frango', quantidade: 6 }], 'unidade_centro'),
    saida(1, [{ produtoId: 'empanado', quantidade: 12 }]),
    saida(0, [{ produtoId: 'empanado', quantidade: 8 }, { produtoId: 'picanha', quantidade: 8 }], 'unidade_centro'),
    // saída interna da produção do empanado (consumo do ingrediente controlado)
    { id: 'demo_s_prod', ts: ts(1, 14), data: d(1), hora: '14:00', responsavel: 'Maria', destino: 'producao', producaoId: 'demo_pid2',
      itens: [{ produtoId: 'file', quantidade: 6 }] },
    // ⚠️ O QUE FOI PARA A FINALIZAÇÃO SAI DAQUI (2ª etapa, 01/10/2026). Antes a
    // Finalização da demo tinha recebimentos "soltos", sem a saída do lado de
    // cá e sem validade. Agora é a mesma ponte da conta real: a saída da
    // Produção com destino Finalização, levando a validade de cada lote.
    { id: 'demo_sf1', ts: ts(2, 9), data: d(2), hora: '09:10', responsavel: 'Maria', destino: 'finalizacao',
      itens: [
        { produtoId: 'picanha', quantidade: 6, porValidade: [{ validade: addDias(d(4), 20), quantidade: 6 }] },
        { produtoId: 'frango', quantidade: 8, porValidade: [{ validade: addDias(d(6), 20), quantidade: 8 }] },
      ] },
    { id: 'demo_sf2', ts: ts(1, 15), data: d(1), hora: '15:00', responsavel: 'Maria', destino: 'finalizacao',
      itens: [
        { produtoId: 'empanado', quantidade: 10, porValidade: [{ validade: addDias(d(1), 15), quantidade: 10 }] },
        { produtoId: 'molho', quantidade: 6, porValidade: [{ validade: addDias(d(1), 4), quantidade: 6 }] },
      ] },
    { id: 'demo_sf3', ts: ts(0, 9), data: d(0), hora: '09:10', responsavel: 'Maria', destino: 'finalizacao',
      itens: [{ produtoId: 'empanado', quantidade: 6, porValidade: [{ validade: addDias(d(1), 15), quantidade: 6 }] }] },
  ];
  const compras = [
    { id: 'demo_c1', ts: ts(6, 8), data: d(6), hora: '08:20', item: 'Filé Mignon', quantidade: 20, unidade: 'kg', fornecedor: 'Frigorífico Bom Corte', responsavel: 'Maria', produtoId: 'file' },
    { id: 'demo_c2', ts: ts(4, 8), data: d(4), hora: '08:40', item: 'Picanha', quantidade: 18, unidade: 'kg', fornecedor: 'Distribuidora Sertão', responsavel: 'Maria', produtoId: 'picanha' },
  ];
  const aparas = [
    { id: 'demo_a1', ts: ts(6, 9), data: d(6), hora: '09:50', turno: 'Manhã', item: 'Filé Mignon', quantidade: 1.4, unidade: 'kg', destino: 'STG', responsavel: 'Maria', compraId: 'demo_c1', produtoId: 'file' },
  ];
  const desperdicio = [
    { id: 'demo_p1', ts: ts(2, 17), data: d(2), hora: '17:10', turno: 'Tarde', item: 'Queijo Muçarela', quantidade: 0.5, unidade: 'kg', motivo: 'V', origem: 'estoque', produtoId: 'queijo', responsavel: 'João' },
  ];

  return {
    catalogos: {
      produtos, categorias, pessoas, locais, producoes,
      destinos: [{ cod: 'STG', label: 'Strogonoff' }, { cod: 'HAM', label: 'Hambúrguer' }, { cod: 'OUT', label: 'Outro' }],
      fichas: [], listaManual: [],
      etiquetasAvulsas: [{ id: 'demo_etq1', nome: 'Leite aberto', tipoData: 'abertura', diasValidade: 3 }],
      prefs: { responsavel: 'Maria', turno: 'Manhã', destino: 'cozinha', guia: true },
    },
    registros: { compras, entradas, saidas, aparas, desperdicio, ajustes: [], auditoria: [] },
  };
}

// ─────────────────────────────────────────────────────────────────────
//  ESTOQUE SECO — mantimento, não proteína.
//  Reusa SECO_BASE (o catálogo real do módulo) em vez de inventar itens:
//  o visitante vê exatamente o que veria numa conta nova.
//  Sem apara: no seco não existe aproveitamento de corte, só perda.
// ─────────────────────────────────────────────────────────────────────
function seedSeco() {
  const entrada = (n, itens) => ({
    id: `demoSeco_e${n}_${itens[0].produtoId}`, ts: ts(n), data: d(n), hora: '08:40',
    responsavel: 'Maria', itens,
  });
  const saida = (n, itens, destino = 'cozinha') => ({
    id: `demoSeco_s${n}_${itens[0].produtoId}`, ts: ts(n, 15), data: d(n), hora: '15:00',
    responsavel: 'João', destino, itens,
  });

  return {
    catalogos: {
      produtos: SECO_BASE,
      categorias: SECO_CATEGORIAS,
      pessoas: ['Maria', 'João'],
      // No seco a saída é REQUISIÇÃO: quem pediu o mantimento.
      locais: [{ id: 'cozinha', nome: 'Cozinha principal' }, { id: 'salao', nome: 'Salão / Bar' }],
      producoes: [],
      destinos: [{ cod: 'OUT', label: 'Outro' }],
      fichas: [], listaManual: [],
      etiquetasAvulsas: [],
      prefs: { responsavel: 'Maria', turno: 'Manhã', destino: 'cozinha', guia: true },
    },
    registros: {
      compras: [
        { id: 'demoSeco_c1', ts: ts(7, 8), data: d(7), hora: '08:10', item: 'Arroz tipo 1 (5kg)', quantidade: 12, unidade: 'unid', fornecedor: 'Atacado São José', responsavel: 'Maria', produtoId: 'seco_arroz' },
        { id: 'demoSeco_c2', ts: ts(7, 8), data: d(7), hora: '08:15', item: 'Óleo de soja (900ml)', quantidade: 24, unidade: 'unid', fornecedor: 'Atacado São José', responsavel: 'Maria', produtoId: 'seco_oleo' },
      ],
      // ⚠️ No Seco a compra JÁ entra no saldo: arroz e óleo repetidos aqui
      // apareciam com o dobro, acima do máximo deles (22/12/2026)
      entradas: [
        entrada(5, [{ produtoId: 'seco_feijao', quantidade: 20 }, { produtoId: 'seco_extrato', quantidade: 30 }]),
        entrada(3, [{ produtoId: 'seco_marmita', quantidade: 400 }, { produtoId: 'seco_sal', quantidade: 6 }]),
      ],
      saidas: [
        saida(4, [{ produtoId: 'seco_arroz', quantidade: 3 }, { produtoId: 'seco_feijao', quantidade: 5 }]),
        saida(2, [{ produtoId: 'seco_oleo', quantidade: 6 }, { produtoId: 'seco_extrato', quantidade: 8 }]),
        saida(0, [{ produtoId: 'seco_marmita', quantidade: 120 }], 'salao'),
      ],
      aparas: [],
      desperdicio: [
        { id: 'demoSeco_p1', ts: ts(1, 16), data: d(1), hora: '16:20', turno: 'Tarde', item: 'Extrato de tomate (340g)', quantidade: 2, unidade: 'unid', motivo: 'V', origem: 'estoque', produtoId: 'seco_extrato', responsavel: 'João' },
      ],
      ajustes: [
        { id: 'demoSeco_aj1', ts: ts(1, 18), data: d(1), hora: '18:00', responsavel: 'Maria', produtoId: 'seco_feijao', quantidade: 14, inventarioId: 'demoSeco_inv1' },
      ],
      auditoria: [],
    },
  };
}

// ─────────────────────────────────────────────────────────────────────
//  COZINHA DE FINALIZAÇÃO — não compra nem porciona: RECEBE da produção
//  e fecha o turno contando a sobra. O catálogo é o da produção (mesmos
//  ids dos dois lados), como catalogoDe() define.
//  Os `recebimentos` NÃO moram aqui: são as saídas da Produção com destino
//  'finalizacao' (demo_sf*), lidas pela mesma ponte da conta real
//  (recebimentosDaDemo, no AppContext).
// ─────────────────────────────────────────────────────────────────────
function seedFinalizacao() {
  const base = seedProducao();

  return {
    catalogos: {
      ...base.catalogos,
      producoes: [],            // não porciona aqui
      fichas: [],
      listaManual: [],
      prefs: { responsavel: 'João', turno: 'Noite', destino: '', guia: true },
    },
    registros: {
      compras: [], entradas: [], saidas: [], aparas: [],
      // o que estragou na bancada durante o serviço
      desperdicio: [
        { id: 'demoFin_p1', ts: ts(1, 22), data: d(1), hora: '22:10', turno: 'Noite', item: 'Molho de Tomate da Casa', quantidade: 1.5, unidade: 'L', motivo: 'V', origem: 'estoque', produtoId: 'molho', responsavel: 'João' },
      ],
      // o fechamento de turno, no formato que o Fechar Turno grava (itens[]
      // com a sobra contada) — antes era o formato do Inventário
      ajustes: [
        { id: 'demoFin_aj1', ts: ts(1, 23), data: d(1), hora: '23:30', responsavel: 'João', turno: 'Jantar',
          itens: [
            { produtoId: 'empanado', quantidade: 4, recebido: 10, abertura: 0, perdido: 0, consumo: 6 },
            { produtoId: 'molho', quantidade: 3, recebido: 6, abertura: 0, perdido: 1.5, consumo: 1.5 },
            { produtoId: 'picanha', quantidade: 2, recebido: 6, abertura: 0, perdido: 0, consumo: 4 },
            { produtoId: 'frango', quantidade: 3, recebido: 8, abertura: 0, perdido: 0, consumo: 5 },
          ] },
      ],
      auditoria: [],
    },
  };
}

// ─────────────────────────────────────────────────────────────────────
//  DEMONSTRAÇÃO DO AURUM ETIQUETAS
//
//  ⚠️ COMEÇOU VAZIA, DE PROPÓSITO, e agora começa com QUATRO itens — também
//  de propósito. O raciocínio antigo estava certo pela metade: a demonstração
//  que vende é mesmo buscar na biblioteca, conferir a ficha e imprimir em
//  poucos toques, e um catálogo cheio de carne que não é do cliente rouba esse
//  momento. Só que a tela vazia também não mostrava NADA funcionando — nem a
//  etiqueta, que é o produto. Quatro itens abrem a tela viva e ainda deixam
//  257 na biblioteca para a pessoa buscar na frente do cliente.
//
//  ⚠️ OS QUATRO NÃO SÃO ALEATÓRIOS: cada um mostra uma coisa que o produto
//  faz e que não dá para explicar falando.
//    • Picanha  — congelado 180d E refrigerado 3d: o mesmo item com prazo
//                 diferente conforme onde está guardado
//    • Molho    — preparado da casa, o teto de 90 dias que não é o da carne crua
//    • Mussarela— data de ABERTURA, não de manipulação
//    • Frango   — o caso comum, para a lista não parecer uma vitrine
//
//  ⚠️ E O ESTABELECIMENTO VEM COMPLETO. Sem CNPJ e endereço o rodapé da
//  etiqueta saía com uma linha só e um vazio de quatro linhas no papel — quem
//  assistia à demonstração via uma etiqueta incompleta e concluía, com razão,
//  que era assim que ela sairia. CNPJ 11.222.333/0001-81 é o de teste
//  conhecido: tem dígito verificador válido e não é de ninguém.
// ─────────────────────────────────────────────────────────────────────
const etq = (id, nome, categoria, unidade, armazenamentoPadrao, prazos, tipoData = 'fabricacao') => ({
  // `bib_` é o mesmo id que a biblioteca gera ao adicionar — assim os quatro
  // aparecem como "já tenho" lá, em vez de virarem gêmeos se alguém adicionar.
  id: `bib_${id}`, nome, categoria, unidade, ativo: true,
  armazenamentoPadrao, prazos, tipoData,
  valCongelado: prazos.congelado || 0, valResfriado: prazos.resfriado || 0,
  estoqueInicial: 0, min: 0, max: 0, marca: '', sif: '', medidaPadrao: '',
});

// ─────────────────────────────────────────────────────────────────────
//  PREÇOS DE EXEMPLO (Lote 9 da auditoria, D9, 15/10/2026)
//  Sem eles, Custos e valor do estoque abria zerado na demonstração — a tela
//  que mais vende o Pro para o dono de restaurante. Por kg (ou L) de compra,
//  como a compra grava; o app converte para a porção pelo peso da unidade.
// ─────────────────────────────────────────────────────────────────────
const preco = (custo, unidade = 'kg', fornecedor = '') => ({ custo, unidade, em: '2026-10-01', fornecedor });
export const PRECOS_DEMO = {
  picanha: preco(89.9, 'kg', 'Frigorífico Boa Carne'),
  frango: preco(24.9, 'kg', 'Sadia'),
  tilapia: preco(49.9, 'kg', 'Peixaria do Porto'),
  file: preco(79.9, 'kg', 'Frigorífico Boa Carne'),
  queijo: preco(42.9, 'kg', 'Tirolez'),
  batata: preco(18.9, 'kg', 'Distribuidora Centro'),
  molho: preco(8.5, 'L'),
  empanado: preco(4.2, 'unid'),
  seco_arroz: preco(29.9, 'unid'),
  seco_feijao: preco(8.9, 'unid'),
  seco_oleo: preco(7.5, 'unid'),
};

export const PRODUTOS_DEMO_ETIQUETAS = [
  etq('picanha_porcao', 'Picanha (porção)', 'BOVINOS', 'unid', 'congelado', { congelado: 180, refrigerado: 3 }),
  etq('frango_desfiado', 'Frango desfiado', 'AVES', 'kg', 'refrigerado', { congelado: 90, refrigerado: 3 }),
  etq('molho_de_tomate_da_casa', 'Molho de tomate da casa', 'MOLHOS E PREPARADOS', 'L', 'refrigerado', { congelado: 90, refrigerado: 3 }),
  etq('queijo_mussarela', 'Queijo mussarela', 'LATICÍNIOS E FRIOS', 'kg', 'refrigerado', { refrigerado: 3 }, 'abertura'),
];

// ─────────────────────────────────────────────────────────────────────
//  SENHA DA EQUIPE NA DEMONSTRAÇÃO (13/10/2026; 2 números desde 23/11/2026)
//  João já tem senha, para o visitante ver o teclado; Maria ainda não tem e
//  aparece como "1º acesso": no toque, ela cria a dela. A tela da demo
//  mostra a dica "12" — só nela.
//  ⚠️ O registro abaixo é PÚBLICO de propósito (é a senha 12 de exemplo,
//  com sal fixo). Se mudar o sal ou a senha, o teste em senhaEquipe.test.js
//  recalcula e reprova — refaça o hash com derivarSenha.
// ─────────────────────────────────────────────────────────────────────
export const DEMO_COM_SENHA = { nome: 'João', senha: '12' };
export const SENHAS_EQUIPE_DEMO = {
  'João': {
    s: '5e1a7d0c2b9f4e3a8c6d1f0b7a2e9c4d',
    h: 'f332fca8fa4e66148700740ba6343d9c3ff723d25537b6f6288e354d23c99479',
    i: 100000,
    d: 2,
  },
};

export const PREFS_DEMO_ETIQUETAS = {
  responsavel: 'Maria',
  estabelecimento: {
    cnpj: '11.222.333/0001-81',
    endereco: 'Av. Domingos Ferreira, 1200',
    cidade: 'Recife - PE',
    cep: '51020-000',
  },
};

