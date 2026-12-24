// Lógica pura da fila de sincronização (outbox) — testável sem DOM/rede.
//
// Um item que falha para sempre (payload que viola constraint, plano vencido
// de vez, schema divergente) não pode ficar preso retentando eternamente e
// travando o badge de "sincronizando". Depois de MAX_TENTATIVAS ele é marcado
// como MORTO: sai do loop e aparece numa lista separada, com retry manual.
//
// ⚠️ SÓ CONTA A TENTATIVA QUE O SERVIDOR RECUSOU (22/12/2026, auditoria:
// sync-1). Falta de internet contava também: uma tarde sem Wi-Fi gastava as 8
// tentativas e as etiquetas e os desperdícios guardados morriam na fila —
// quando a internet voltava, ninguém mais os mandava. Ver naoChegou().

import { ehFalhaDeRede } from './conexao';
import { lerTipo } from './modulos';
import { fmtData } from './formatters';

export const MAX_TENTATIVAS_OUTBOX = 8;

// Erros que NUNCA vão passar numa nova tentativa: o payload viola uma regra
// do banco (constraint/coluna/tipo inválido). Retentar 8 vezes só atrasa o
// aviso ao usuário — o item vai direto para a lista de erro permanente.
// Ex.: registro de um módulo cujo tipo ainda não foi liberado na migração 17.
const ERRO_DEFINITIVO = /violates check constraint|violates foreign key|invalid input syntax|column .* does not exist|violates not-null/i;

export const ehErroDefinitivo = (msg) => ERRO_DEFINITIVO.test(String(msg || ''));

// O pedido não chegou, ou quem respondeu não foi o banco: sem internet (0),
// login vencido (401), muitos pedidos (429), servidor caído, reiniciando ou
// com o projeto pausado ou acima da cota (402, 502 a 504, 520 a 530, 540, 544).
const STATUS_DE_PASSAGEM = new Set([0, 401, 402, 408, 429, 502, 503, 504, 540, 544]);

// ⚠️ O BANCO TROPEÇOU (500): demorou demais, dois aparelhos na mesma linha.
// Costuma passar em segundos (23/12/2026, auditoria). O pedido chegou e conta
// como tentativa, mas:
//  • nas 3 primeiras vezes ele SEGURA A FILA, para o que veio depois não passar
//    na frente (o "apagar" que falhou uma vez apagava o que o Desfazer devolveu);
//  • só morre depois de 3 dias insistindo: meia hora de banco lento não pode
//    jogar as etiquetas do turno na lista dos recusados.
export const tropecou = (status) => typeof status === 'number' && status >= 500;
const VEZES_QUE_SEGURA = 3;
const INSISTE_POR_MS = 3 * 24 * 3600_000;
export const seguraAFila = (i) => !i._morto && !!i._tentativas && i._tentativas < VEZES_QUE_SEGURA && tropecou(i._status);
/** Sobrou algum tropeço para tentar de novo sozinho? */
export const temTropeco = (fila) => (fila || []).some(i => !i._morto && !!i._tentativas && tropecou(i._status));

/**
 * O pedido NÃO CHEGOU ao banco? Então não é tentativa: o item fica como está e
 * sobe quando der. `status` é o da resposta do Supabase; sem ele (o pedido nem
 * saiu, ou o erro veio de outra parte), vale a mensagem.
 */
export function naoChegou(erro, status) {
  if (!erro) return false;
  if (ehErroDefinitivo(erro?.message ?? erro)) return false;
  if (typeof status === 'number') return STATUS_DE_PASSAGEM.has(status) || (status >= 520 && status <= 530);
  return ehFalhaDeRede(erro);
}

// Registra uma tentativa falha; devolve o item atualizado (imutável).
// Ao atingir o máximo (ou logo de cara, se o erro for definitivo), marca
// _morto para o flush parar de retentá-lo.
export function registrarFalha(item, max = MAX_TENTATIVAS_OUTBOX) {
  if (naoChegou({ message: item._ultimoErro || '' }, item._status)) return item;
  const tentativas = (item._tentativas || 0) + 1;
  const insiste = tropecou(item._status) && Date.now() - (item._enfileiradoEm || 0) < INSISTE_POR_MS;
  return {
    ...item,
    _tentativas: tentativas,
    _morto: (tentativas >= max && !insiste) || ehErroDefinitivo(item._ultimoErro),
  };
}

// Zera o estado de falha (usado no "tentar de novo" manual).
// ⚠️ A CÓPIA INTEIRA de um documento (o formato de antes de 22/12/2026) volta
// marcada: ela só completa o que faltar no servidor, sem trazer de volta os
// prazos e os nomes de semanas atrás (ver comMudancas).
export function ressuscitar(item) {
  const { _morto, _tentativas, _motivo, _versao, ...resto } = item;
  return resto.kind === 'doc' && resto.op === 'upsert' ? { ...resto, _voltou: true } : resto;
}

/**
 * ⚠️ A MUDANÇA DE CADASTRO QUE O BANCO RECUSOU DE VEZ (23/12/2026, auditoria)
 * continua na tela e vai junto com a próxima mudança do mesmo documento, mas só
 * enquanto o documento do servidor for o mesmo da recusa (`_versao`). Outro
 * aparelho corrigiu o prazo depois? Vale o dele: este aqui continuava
 * imprimindo com o prazo recusado.
 */
export const aindaVale = (i, versao = Infinity) => !i._morto || versao <= (i._versao ?? -1);

// ⚠️ OS QUE JÁ TINHAM MORRIDO POR FALTA DE INTERNET, na versão anterior: voltam
// para a fila uma vez. Quem morreu nesta versão tem `_status` — foi recusado.
const PARECE_FALTA_DE_REDE = /network|fetch|load failed|abort|sem internet|não respondeu a tempo|\bjwt\b|upstream|gateway|<html|permission denied for (table|function|schema)/i;
// ⚠️ MENOS OS CADASTROS E AS CONFIGURAÇÕES: aquela cópia inteira, de semanas
// atrás, passava por cima do prazo e da senha que alguém corrigiu depois. Ficam
// na lista dos que não subiram, e quem administra decide.
const ehCadastroInteiro = (i) => i.kind === 'prefs' || (i.kind === 'doc' && !/etiquetasImpressas$/.test(i.payload?.chave || ''));
export const morreuPorFaltaDeRede = (i) => !!i?._morto && i._status === undefined && !ehCadastroInteiro(i)
  && PARECE_FALTA_DE_REDE.test(String(i._ultimoErro || ''));

/**
 * A fila com um item novo no fim.
 *
 * ⚠️ DOCUMENTO SÓ PRECISA DA ÚLTIMA VERSÃO. Cada gravação de catálogo manda o
 * documento INTEIRO, e o replay grava por cima (versão -1) — então as cópias
 * antigas da mesma chave na fila não mudam o resultado, só ocupam espaço. E
 * ocupavam muito: a lista de etiquetas impressas passa de 1 MB com o uso, e
 * cada etiqueta impressa sem internet enfileirava mais uma cópia dela. Poucas
 * etiquetas enchiam o localStorage, e daí em diante a fila não conseguia mais
 * gravar NADA — lançamento e linha do relatório perdidos em silêncio.
 * Registros, impressões e auditoria continuam um por um: esses são eventos,
 * não estado.
 */
export function comItemNovo(fila, item) {
  const base = Array.isArray(fila) ? fila : [];
  const ehDoc = (i) => i?.kind === 'doc' && i.op === 'upsert' && !!i.payload?.chave;
  if (!ehDoc(item)) return [...base, item];
  const mesmaChave = (i) => ehDoc(i)
    && i.payload.chave === item.payload.chave
    && i.payload.restaurante_id === item.payload.restaurante_id;
  return [...base.filter(i => !mesmaChave(i)), item];
}

// Como a pessoa chama cada coisa que ficou presa na fila (o aviso da
// Administração mostrava "Lançamento" para tudo).
const NOME_DO_REGISTRO = { compra: 'Compra', entrada: 'Entrada', saida: 'Saída', apara: 'Apara', perda: 'Perda', ajuste: 'Contagem' };
const NOME_DO_DOC = {
  produtos: 'Itens', categorias: 'Grupos', metas: 'Mínimo e máximo', pessoas: 'Equipe', senhasEquipe: 'Senhas da equipe',
  destinos: 'Destinos de aparas', fichas: 'Fichas', producoes: 'Receitas', locais: 'Destinos de saída',
  listaManual: 'Lista de compras', precos: 'Custos', estoques: 'Estoques', permissoes: 'Permissões',
};
const NOME_DO_ITEM = {
  registros: 'Registros da cópia restaurada', clearAll: 'Limpeza dos registros', prefs: 'Configurações',
  etiquetas: 'Etiquetas impressas', etiquetaStatus: 'Situação de etiqueta', impressao: 'Relatório de etiquetas',
  baixaEtiqueta: 'Baixa pela etiqueta', desfazerBaixa: 'Baixa desfeita', descarte: 'Desperdício', auditoria: 'Histórico de ações',
};
/** "Entrada de 21/12/2026", "Itens", "Etiquetas impressas · 21/12/2026"… */
export function rotuloDoItem(i) {
  const p = i?.payload || {};
  const quando = i?._enfileiradoEm ? new Date(i._enfileiradoEm) : null;
  const dia = quando && !Number.isNaN(quando.getTime()) ? quando.toLocaleDateString('pt-BR') : '';
  if (i?.kind === 'registro') {
    const nome = NOME_DO_REGISTRO[lerTipo(p.tipo).tipo] || (i.op === 'delete' ? 'Registro apagado' : 'Lançamento');
    const data = typeof p.dados?.data === 'string' && p.dados.data ? fmtData(p.dados.data) : dia;
    return data ? `${nome} de ${data}` : nome;
  }
  const nome = i?.kind === 'doc'
    ? NOME_DO_DOC[String(p.chave || '').split('::').pop()] || (String(p.chave) === 'prefs' ? 'Configurações' : 'Cadastro')
    : NOME_DO_ITEM[i?.kind] || 'Lançamento';
  return dia ? `${nome} · ${dia}` : nome;
}

export const estaMorto = (item) => !!item._morto;
export const contarVivos = (fila) => (fila || []).filter(i => !i._morto).length;
export const contarMortos = (fila) => (fila || []).filter(i => i._morto).length;
