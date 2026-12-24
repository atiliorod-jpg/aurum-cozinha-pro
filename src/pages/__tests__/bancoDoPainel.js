// O banco de mentira dos testes do painel e de Planos e pagamento: UM banco com
// estado, em que o painel e o cliente leem o que o outro gravou. As funções
// repetem as regras das de verdade (M71); a data do acesso sai de
// acessoDepoisDe(), que tem os mesmos exemplos das provas da migração.
import { acessoDepoisDe } from '../../utils/painel';
import { formaTravada, impressoraEmPagamento } from '../../utils/assinatura';

const copia = (v) => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));
const fimDoDia = (iso) => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d, 23, 59, 59).toISOString(); };
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const agora = () => new Date().toISOString();
const diaDo = (iso) => (iso ? new Date(iso).toLocaleDateString('sv') : hojeISO());
const AVISOU = 'O cliente avisou o Pix desta parcela.';

export function bancoDeMentira(banco) {
  const conta = (id) => banco.contas.find(c => c.id === id);
  const somar = (c, dias, pagou) => { const { ate, dia } = acessoDepoisDe(c, dias, { pagou }); Object.assign(c, { assinatura_ate: fimDoDia(ate), contrato_dia: dia }); return c.assinatura_ate; };
  const semAviso = (c) => Object.assign(c, { aviso_pagamento_em: null, aviso_pagamento_plano: null, aviso_pagamento_nome: null });
  const daConta = (lista) => lista.filter(x => x.restaurante_id === banco.eu);
  const aberta = (a) => !a.quitado_em && !a.dispensado_em;
  const daImpressora = (id) => { const i = banco.impressoras.find(x => x.id === id); if (!impressoraEmPagamento(i)) throw new Error('Esta impressora não está em pagamento.'); return i; };
  const avancar = (i) => Object.assign(i, { parcelas_pagas: i.parcelas_pagas + 1, avisado_em: null, avisado_por: null });
  const semPixAvisado = (i) => { if (i.avisado_em && impressoraEmPagamento(i)) throw new Error(AVISOU); return i; };
  let n = 0;
  const pagamento = (restaurante_id, p) => banco.pagamentos.push({ id: `p${++n}`, restaurante_id, pago_em: hojeISO(), dias: 0, valor_extras: 0, ...p });

  const funcoes = {
    // o painel
    impressoras_admin: () => banco.impressoras.filter(i => !i.removida_em),
    encargos_pendentes_admin: () => banco.encargos,
    cobrancas_avulsas_admin: () => banco.avulsas.filter(aberta),
    aparelhos_admin: () => banco.aparelhos,
    feedback_todos: () => banco.feedback,
    pagamentos_do_restaurante: (p) => banco.pagamentos.filter(x => x.restaurante_id === p.p_restaurante).reverse(),
    exclusoes_admin: () => banco.apagadas || [],
    registrar_pagamento: (p) => {
      const c = conta(p.p_restaurante);
      pagamento(c.id, { pago_em: p.p_pago_em || hojeISO(), valor: p.p_valor, plano: p.p_plano, dias: p.p_dias, valor_extras: p.p_valor_extras });
      if (p.p_dias > 0) somar(c, p.p_dias, true);
      semAviso(c);
      return c.assinatura_ate;
    },
    ativar_assinatura: (p) => { const c = conta(p.p_restaurante); semAviso(c); return somar(c, p.p_dias, false); },
    definir_teste: (p) => { const c = conta(p.p_restaurante); c.teste_ate = p.p_ate && fimDoDia(new Date(p.p_ate).toLocaleDateString('sv')); return c.teste_ate; },
    quitar_encargo: (p) => { banco.encargos = banco.encargos.filter(e => e.restaurante_id !== p.p_restaurante); return null; },
    pagar_parcela_impressora: (p) => {
      const lista = banco.impressoras.filter(i => i.restaurante_id === p.p_restaurante && impressoraEmPagamento(i)
        && (p.p_ids ? p.p_ids.includes(i.id) : i.inicio <= hojeISO() && !i.pix_proprio));
      lista.forEach(avancar);
      return lista.length;
    },
    confirmar_aparelho_extra: (p) => {
      const c = conta(p.p_restaurante);
      c.aparelhos_extras = Math.min(50, (c.aparelhos_extras || 0) + 1);
      const a = banco.aparelhos.find(x => x.id === p.p_aparelho);
      if (a) Object.assign(a, { situacao: 'ativo', pedido_em: null, pagador: null });
      pagamento(c.id, { valor: 0, valor_extras: p.p_valor, plano: 'aparelho' });
      return c.aparelhos_extras;
    },
    definir_aparelhos_extras: (p) => { conta(p.p_restaurante).aparelhos_extras = p.p_extras; return p.p_extras; },
    definir_parcela_contrato: (p) => { conta(p.p_restaurante).parcela_contrato = p.p_valor; return p.p_valor; },
    limpar_aviso_pagamento: (p) => { semAviso(conta(p.p_restaurante)); return true; },
    lancar_cobranca_avulsa: (p) => {
      const a = { id: `a${++n}`, restaurante_id: p.p_restaurante, descricao: p.p_descricao, valor: p.p_valor, lancado_em: agora() };
      banco.avulsas.push(a);
      return a;
    },
    baixar_cobranca_avulsa: (p) => {
      const a = banco.avulsas.find(x => x.id === p.p_id);
      if (!p.p_pago && a.avisado_em) throw new Error('O cliente avisou o Pix desta cobrança.');
      a[p.p_pago ? 'quitado_em' : 'dispensado_em'] = agora();
      if (p.p_pago) pagamento(a.restaurante_id, { pago_em: diaDo(a.avisado_em), valor: a.valor, plano: 'avulsa' });
      return null;
    },
    limpar_aviso_a_parte: (p) => { Object.assign([...banco.avulsas, ...banco.impressoras].find(x => x.id === p.p_id), { avisado_em: null, avisado_por: null }); return null; },
    cobrar_saldo_impressora: (p) => {
      const i = semPixAvisado(banco.impressoras.find(x => x.id === p.p_id));
      const saldo = (i.parcelas - i.parcelas_pagas) * i.valor_parcela;
      i.saldo_cobrado_em = agora();
      banco.avulsas.push({ id: `a${++n}`, restaurante_id: i.restaurante_id, descricao: 'Saldo da impressora', valor: saldo, lancado_em: agora() });
      return saldo;
    },
    adicionar_impressora: (p) => {
      const outra = formaTravada(banco.impressoras.filter(x => x.restaurante_id === p.p_restaurante));
      if (!p.p_pix_proprio && outra && outra !== p.p_forma) throw new Error(`Esta conta já paga uma impressora no ${outra}. Use a mesma forma de pagamento.`);
      const i = { id: `i${++n}`, restaurante_id: p.p_restaurante, forma: p.p_forma, parcelas: p.p_parcelas, valor_parcela: p.p_valor_parcela, parcelas_pagas: 0,
        inicio: p.p_inicio || hojeISO(), saldo_cobrado_em: null, removida_em: null, pix_proprio: !!p.p_pix_proprio };
      banco.impressoras.push(i);
      return i;
    },
    definir_pix_proprio: (p) => Object.assign(semPixAvisado(daImpressora(p.p_id)), { pix_proprio: p.p_sim, avisado_em: null, avisado_por: null }),
    corrigir_parcelas_impressora: (p) => {
      const i = banco.impressoras.find(x => x.id === p.p_id);
      return Object.assign(i, i.parcelas_pagas === p.p_pagas ? {} : { parcelas_pagas: p.p_pagas, avisado_em: null, avisado_por: null });
    },
    remover_impressora: (p) => { semPixAvisado(banco.impressoras.find(x => x.id === p.p_id)).removida_em = agora(); return null; },
    receber_parcela_impressora: (p) => {
      const i = daImpressora(p.p_id);
      if (p.p_numero !== i.parcelas_pagas + 1) throw new Error('Esta parcela já foi registrada. Confira em Pagamentos.');
      pagamento(i.restaurante_id, { pago_em: diaDo(i.avisado_em), valor: i.valor_parcela, plano: 'impressora' });
      return avancar(i);
    },
    responder_feedback: (p) => {
      const f = banco.feedback.find(x => x.id === p.p_id);
      Object.assign(f, { resposta: p.p_resposta, resposta_lida: false, status: f.status === 'novo' ? 'visto' : f.status,
        mensagens: [...f.mensagens, { de: 'aurum', texto: p.p_resposta, em: agora() }] });
      return true;
    },
    marcar_feedback: (p) => { banco.feedback.find(x => x.id === p.p_id).status = p.p_status; return true; },
    definir_produto: (p) => { conta(p.p_restaurante).produto = p.p_produto; return p.p_produto; },
    // o cliente
    minhas_cobrancas_avulsas: () => daConta(banco.avulsas).filter(aberta),
    minhas_impressoras_todas: () => daConta(banco.impressoras).filter(i => !i.removida_em),
    meu_encargo_pendente: () => daConta(banco.encargos),
    avisar_cobranca_avulsa: (p) => {
      const a = daConta(banco.avulsas).find(x => x.id === p.p_id && aberta(x));
      if (!a) throw new Error('Esta cobrança não está mais em aberto.');
      Object.assign(a, { avisado_em: a.avisado_em || agora(), avisado_por: a.avisado_por || p.p_nome });
      return a.avisado_em;
    },
    avisar_parcela_impressora: (p) => {
      const i = daConta(banco.impressoras).find(x => x.id === p.p_id && x.pix_proprio && impressoraEmPagamento(x) && x.parcelas_pagas + 1 === p.p_numero);
      if (!i) throw new Error('Esta parcela não está mais em aberto.');
      Object.assign(i, { avisado_em: i.avisado_em || agora(), avisado_por: i.avisado_por || p.p_nome });
      return i.avisado_em;
    },
    avisar_pagamento: (p) => {
      const c = conta(banco.eu);
      if (c.aviso_pagamento_em && new Date(c.aviso_pagamento_em).getTime() > Date.now() - 3600000) throw new Error('Você já avisou há pouco. Aguarde a confirmação da equipe.');
      Object.assign(c, { aviso_pagamento_em: agora(), aviso_pagamento_plano: (p.p_plano || '').trim() || 'mensal', aviso_pagamento_nome: p.p_nome });
      return true;
    },
  };
  const rpc = (nome, params = {}) => {
    banco.chamadas.push([nome, copia(params)]);
    const fazer = async () => {
      if (banco.demora[nome]) await banco.demora[nome];
      if (banco.falha[nome]) return { data: null, error: { message: banco.falha[nome] } };
      try {
        const data = funcoes[nome] ? copia(funcoes[nome](params)) ?? null : [];
        // o banco gravou, e a resposta se perdeu no caminho de volta
        if (banco.perde[nome]) { const message = banco.perde[nome]; delete banco.perde[nome]; return { data: null, error: { message } }; }
        return { data, error: null };
      } catch (e) { return { data: null, error: { message: e.message } }; }
    };
    const resposta = fazer();
    resposta.range = () => resposta;
    return resposta;
  };
  const consulta = (linhas) => ({
    select() { return this; }, order() { return this; }, in() { return this; },
    eq(campo, valor) { return consulta(linhas.filter(l => l[campo] === valor)); },
    then: (ok, erro) => Promise.resolve(banco.falha.restaurantes && linhas.daContas ? { data: null, error: { message: banco.falha.restaurantes } } : { data: copia([...linhas]), error: null }).then(ok, erro),
  });
  const from = (tabela) => {
    const l = tabela === 'restaurantes' ? [...banco.contas] : [];
    l.daContas = tabela === 'restaurantes';
    const q = consulta(l);
    // a 1ª leitura das contas falha; as seguintes devolvem só as colunas pedidas
    if (l.daContas && banco.metade) {
      q.select = (colunas) => {
        if (colunas.includes('produto')) { const vazia = consulta([]); vazia.then = (ok) => Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } }).then(ok); return vazia; }
        return consulta(l.map(c => Object.fromEntries(colunas.split(',').map(x => x.trim()).map(x => [x, c[x] ?? null]))));
      };
    }
    return q;
  };
  return { rpc, from };
}
