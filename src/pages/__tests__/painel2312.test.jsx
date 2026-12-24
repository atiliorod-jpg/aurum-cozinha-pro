// @vitest-environment jsdom
// O PAINEL DA AURUM E O PIX DO CLIENTE (auditoria de 23/12/2026), montados
// contra UM banco de mentira com estado: as funções abaixo repetem as regras
// das funções de verdade. O que se confere é o dinheiro: um Pix registrado uma
// vez só, o valor pedido igual ao que o cliente pagou, e pergunta que diz a
// verdade.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.setConfig({ testTimeout: 30_000 });
const banco = vi.hoisted(() => {
  import.meta.env.VITE_PIX_CHAVE = 'chave-de-teste'; // mostra o cartão do Pix, como no ar
  return { contas: [], impressoras: [], encargos: [], avulsas: [], aparelhos: [], pagamentos: [], feedback: [], chamadas: [], falha: {}, demora: {}, perde: {}, metade: false, auth: {}, eu: 'r1' };
});

vi.mock('../../lib/supabase', () => {
  const DIA = 86400000;
  const copia = (v) => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));
  const conta = (id) => banco.contas.find(c => c.id === id);
  const somar = (c, dias) => { c.assinatura_ate = new Date(Math.max(new Date(c.assinatura_ate || 0).getTime(), Date.now()) + dias * DIA).toISOString(); return c.assinatura_ate; };
  const semAviso = (c) => Object.assign(c, { aviso_pagamento_em: null, aviso_pagamento_plano: null, aviso_pagamento_nome: null });
  const emPagamento = (i) => !i.removida_em && !i.saldo_cobrado_em && i.parcelas_pagas < i.parcelas;
  const daConta = (lista) => lista.filter(x => x.restaurante_id === banco.eu);
  let n = 0;
  const funcoes = {
    // o painel
    impressoras_admin: () => banco.impressoras.filter(i => !i.removida_em),
    encargos_pendentes_admin: () => banco.encargos,
    cobrancas_avulsas_admin: () => banco.avulsas.filter(a => !a.quitado_em && !a.dispensado_em),
    aparelhos_admin: () => banco.aparelhos,
    feedback_todos: () => banco.feedback,
    registrar_pagamento: (p) => {
      const c = conta(p.p_restaurante);
      banco.pagamentos.push({ id: `p${++n}`, restaurante_id: c.id, pago_em: p.p_pago_em || new Date().toISOString().slice(0, 10), valor: p.p_valor, plano: p.p_plano, dias: p.p_dias, valor_extras: p.p_valor_extras });
      if (p.p_dias > 0) somar(c, p.p_dias);
      semAviso(c);
      return c.assinatura_ate;
    },
    ativar_assinatura: (p) => { const c = conta(p.p_restaurante); semAviso(c); return somar(c, p.p_dias); },
    quitar_encargo: (p) => { banco.encargos = banco.encargos.filter(e => e.restaurante_id !== p.p_restaurante); return null; },
    pagar_parcela_impressora: (p) => { banco.impressoras.filter(i => i.restaurante_id === p.p_restaurante && emPagamento(i)).forEach(i => { i.parcelas_pagas += 1; }); return 1; },
    confirmar_aparelho_extra: (p) => {
      const c = conta(p.p_restaurante);
      c.aparelhos_extras = Math.min(50, (c.aparelhos_extras || 0) + 1);
      const a = banco.aparelhos.find(x => x.id === p.p_aparelho);
      if (a) Object.assign(a, { situacao: 'ativo', pedido_em: null, pagador: null });
      banco.pagamentos.push({ id: `p${++n}`, restaurante_id: c.id, valor: 0, valor_extras: p.p_valor, plano: 'aparelho', dias: 0 });
      return c.aparelhos_extras;
    },
    definir_aparelhos_extras: (p) => { conta(p.p_restaurante).aparelhos_extras = p.p_extras; return p.p_extras; },
    definir_parcela_contrato: (p) => { conta(p.p_restaurante).parcela_contrato = p.p_valor; return p.p_valor; },
    limpar_aviso_pagamento: (p) => { semAviso(conta(p.p_restaurante)); return true; },
    baixar_cobranca_avulsa: (p) => { const a = banco.avulsas.find(x => x.id === p.p_id); a[p.p_pago ? 'quitado_em' : 'dispensado_em'] = new Date().toISOString(); return null; },
    cobrar_saldo_impressora: (p) => {
      const i = banco.impressoras.find(x => x.id === p.p_id);
      const saldo = (i.parcelas - i.parcelas_pagas) * i.valor_parcela;
      i.saldo_cobrado_em = new Date().toISOString();
      banco.avulsas.push({ id: `a${++n}`, restaurante_id: i.restaurante_id, descricao: 'Saldo da impressora', valor: saldo, lancado_em: new Date().toISOString() });
      return saldo;
    },
    responder_feedback: (p) => {
      const f = banco.feedback.find(x => x.id === p.p_id);
      Object.assign(f, { resposta: p.p_resposta, resposta_lida: false, status: f.status === 'novo' ? 'visto' : f.status,
        mensagens: [...f.mensagens, { de: 'aurum', texto: p.p_resposta, em: new Date().toISOString() }] });
      return true;
    },
    marcar_feedback: (p) => { banco.feedback.find(x => x.id === p.p_id).status = p.p_status; return true; },
    definir_produto: (p) => { conta(p.p_restaurante).produto = p.p_produto; return p.p_produto; },
    adicionar_impressora: (p) => {
      const i = { id: `i${++n}`, restaurante_id: p.p_restaurante, forma: p.p_forma, parcelas: p.p_parcelas, valor_parcela: p.p_valor_parcela, parcelas_pagas: 0,
        inicio: p.p_inicio || new Date().toISOString().slice(0, 10), saldo_cobrado_em: null, removida_em: null };
      banco.impressoras.push(i);
      return i;
    },
    // o cliente
    minhas_cobrancas_avulsas: () => daConta(banco.avulsas).filter(a => !a.quitado_em && !a.dispensado_em),
    minhas_impressoras: () => daConta(banco.impressoras).filter(i => !i.removida_em),
    meu_encargo_pendente: () => daConta(banco.encargos),
    avisar_pagamento: (p) => {
      const c = conta(banco.eu);
      if (c.aviso_pagamento_em && new Date(c.aviso_pagamento_em).getTime() > Date.now() - 3600000) throw new Error('Você já avisou há pouco. Aguarde a confirmação da equipe.');
      Object.assign(c, { aviso_pagamento_em: new Date().toISOString(), aviso_pagamento_plano: (p.p_plano || '').trim() || 'mensal', aviso_pagamento_nome: p.p_nome });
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
  return { supabase: { rpc, from } };
});
vi.mock('../../store/AuthContext', () => ({ useAuth: () => banco.auth }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <main>{children}</main> }));
vi.mock('../../components/ErrosDosAparelhos', () => ({ default: () => null }));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => '' } }));

import Admin from '../Admin';
import Pagamento from '../Pagamento';
import { UIProvider } from '../../store/UIContext';
import { supabase } from '../../lib/supabase';

const emDias = (n) => new Date(Date.now() + n * 86400000).toISOString();
const conta = (extra = {}) => ({
  id: 'r1', nome: 'Cozinha Teste', created_at: emDias(-100), assinatura_ate: emDias(5),
  produto: 'etiquetas', regime: 'pagante', aparelhos_extras: 0, ...extra,
});
const impressora = (extra = {}) => ({
  id: 'i1', restaurante_id: 'r1', forma: 'mensal', parcelas: 12, valor_parcela: 60, parcelas_pagas: 0,
  inicio: '2026-12-01', saldo_cobrado_em: null, removida_em: null, ...extra,
});
const avulsa = (extra = {}) => ({ id: 'a1', restaurante_id: 'r1', descricao: 'Rolos de etiqueta', valor: 150, lancado_em: emDias(-3), ...extra });
const aviso = (plano, extra = {}) => ({ aviso_pagamento_em: emDias(-0.2), aviso_pagamento_plano: plano, aviso_pagamento_nome: 'Maria', ...extra });
const aparelhoPago = (extra = {}) => ({ id: 'ap1', restaurante_id: 'r1', nome: 'Android · Chrome', situacao: 'aguardando', pedido_em: emDias(-0.1), pagador: 'Ana', ...extra });

beforeEach(() => {
  Object.assign(banco, { contas: [], impressoras: [], encargos: [], avulsas: [], aparelhos: [], pagamentos: [], feedback: [], chamadas: [], falha: {}, demora: {}, perde: {}, metade: false, eu: 'r1' });
  Element.prototype.scrollIntoView = () => {};
  vi.spyOn(window, 'open').mockImplementation(() => null); // celular: a janela aberta depois da espera é barrada
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const chamadas = (nome) => banco.chamadas.filter(([x]) => x === nome).map(([, p]) => p);
const rotulo = (b) => b.getAttribute('aria-label') || b.textContent.trim();
const botoes = (nome) => [...document.querySelectorAll('button')].filter(b => (nome instanceof RegExp ? nome.test(rotulo(b)) : rotulo(b) === nome));
const botao = (nome) => { const a = botoes(nome); if (a.length !== 1) throw new Error(`botão ${nome}: ${a.length} na tela`); return a[0]; };
const clicar = (nome) => userEvent.click(botao(nome));
const pergunta = () => screen.findByRole('dialog');
const responder = async (resposta) => userEvent.click(within(await pergunta()).getByText(resposta, { selector: 'button' }));
const abrirCartao = (nome = 'Cozinha Teste') => clicar(`Abrir ${nome}`);
const linhasDaFila = () => {
  const titulo = [...document.querySelectorAll('p')].find(p => /coisas? para hoje$/.test(p.textContent.trim()));
  return titulo ? [...titulo.parentElement.parentElement.querySelectorAll('button')].map(b => b.textContent) : [];
};

async function abrirPainel(dados = {}) {
  Object.assign(banco, dados);
  banco.auth = { sessao: { eSuperAdmin: true, email: 'aurum@teste.invalid' }, verComoRestaurante: vi.fn(), entrarDemo: vi.fn() };
  const tela = render(<MemoryRouter><UIProvider><Admin /></UIProvider></MemoryRouter>);
  await waitFor(() => expect(document.body.textContent).not.toMatch(/Carregando restaurantes/));
  await act(async () => { await new Promise(ok => setTimeout(ok, 0)); });
  return tela;
}
/** A tela Planos e pagamento do cliente, com a linha dele como está no banco agora. */
function abrirPagamento() {
  const c = banco.contas.find(x => x.id === banco.eu);
  banco.auth = {
    sessao: {
      restauranteId: c.id, restauranteNome: c.nome, nome: 'Maria', produto: c.produto, assinaturaAte: c.assinatura_ate, regime: c.regime,
      parcelaContrato: Number(c.parcela_contrato) || null,
      desconto: c.desconto_tipo ? { tipo: c.desconto_tipo, valor: c.desconto_valor, ate: c.desconto_ate || null } : null,
    },
    aparelho: { extras: c.aparelhos_extras }, conferirAparelho: () => {},
    // a mesma função do AuthContext: devolve a frase do erro, ou null
    avisarPagamento: async (plano, nome) => (await supabase.rpc('avisar_pagamento', { p_plano: plano, p_nome: nome })).error?.message || null,
  };
  return render(<MemoryRouter><UIProvider><Pagamento /></UIProvider></MemoryRouter>);
}
const valorDoPix = () => screen.getByText(/^Pague por Pix — R\$/).textContent.match(/R\$ [\d.,]+/)[0];

// ═════════════════════════════════════════════════════════════════════
describe('A — um aviso só por conta: quem paga duas coisas no mesmo dia', () => {
  const pagarAvulsa = async () => { await clicar('Pagar esta cobrança'); await userEvent.click((await screen.findAllByText('Já paguei', { selector: 'button' }))[0]); await screen.findByText(/Aviso enviado/); };
  const pagarPlano = async () => {
    await userEvent.click(botoes('Já paguei').pop());
    fireEvent.change(screen.getByLabelText('Nome de quem fez o Pix'), { target: { value: 'Maria' } });
    await clicar('Confirmar e enviar comprovante');
  };

  it('A1: pagou a cobrança à parte e, em seguida, o plano: o comprovante do plano tem de poder sair pelo WhatsApp', async () => {
    Object.assign(banco, { contas: [conta()], avulsas: [avulsa()] });
    abrirPagamento();
    await screen.findByText('Rolos de etiqueta');
    await pagarAvulsa();
    await pagarPlano();
    await screen.findByText(/O aviso não entrou/);
    expect(screen.getByText('Abrir WhatsApp e enviar comprovante'), 'o botão do WhatsApp').toBeTruthy();
    expect(screen.queryByText(/Aviso registrado/), 'não diz que registrou').toBeNull();
  });

  it('A4: registrar a mensalidade tira o aviso da cobrança à parte: a pergunta tem de dizer', async () => {
    await abrirPainel({ contas: [conta(aviso('cobrança à parte'))], avulsas: [avulsa()] });
    await abrirCartao();
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    const texto = (await pergunta()).textContent;
    await responder('Registrar');
    await screen.findByText(/registrado, acesso até/);
    expect(screen.getByText('Rolos de etiqueta')).toBeTruthy(); // a cobrança segue aberta
    expect(texto).toMatch(/aviso deste cliente é de "cobrança à parte", e ele sai da fila/);
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('B — o painel mostra a fila de quando foi aberto', () => {
  it('B1: o cliente avisa às 14h; o painel aberto desde a manhã tem de mostrar', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await abrirPainel({ contas: [conta()] });
    expect(linhasDaFila()).toEqual([]);
    Object.assign(banco.contas[0], aviso('mensal', { aviso_pagamento_em: new Date().toISOString() }));
    banco.aparelhos = [aparelhoPago()];
    // uma hora com o painel na tela, e a volta a ele
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * 60 * 1000); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(1000); });
    expect.soft(chamadas('presenca_dos_restaurantes').length, 'a bolinha verde se atualiza').toBeGreaterThan(50);
    expect(linhasDaFila().join(' | ')).toMatch(/Avisou pagamento/);
  });

  it('a releitura de cada minuto não apaga a nota que está sendo escrita, nem a lista quando falha', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await abrirPainel({ contas: [conta(aviso('mensal'))] });
    await abrirCartao();
    await clicar('Registrar pagamento');
    fireEvent.change(screen.getByLabelText('Observação do pagamento'), { target: { value: 'pagou em dinheiro' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(61 * 1000); });
    expect(screen.getByLabelText('Observação do pagamento').value).toBe('pagou em dinheiro');
    banco.falha = { restaurantes: 'TypeError: Failed to fetch' };
    await act(async () => { await vi.advanceTimersByTimeAsync(61 * 1000); });
    expect(linhasDaFila()).toHaveLength(1);
    expect(screen.getByLabelText('Observação do pagamento').value).toBe('pagou em dinheiro');
  });

  it('registrado no celular com o formulário aberto aqui: a releitura já trouxe a conta nova, e mesmo assim não registra de novo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await abrirPainel({ contas: [conta(aviso('mensal'))] });
    await abrirCartao();
    await clicar('Registrar pagamento');
    await supabase.rpc('registrar_pagamento', { p_restaurante: 'r1', p_valor: 99.9, p_dias: 30, p_plano: 'mensal', p_valor_extras: 0 });
    await act(async () => { await vi.advanceTimersByTimeAsync(61 * 1000); });
    expect(linhasDaFila()).toEqual([]); // o painel já mostra a conta nova
    await clicar('Registrar');
    await responder('Registrar');
    await screen.findByText(/a conta mudou depois que você abriu esta tela/);
    expect(banco.pagamentos).toHaveLength(1);
  });

  it('B2: o mesmo Pix, já registrado no celular, não pode ser registrado de novo no computador que ficou aberto', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal'))], impressoras: [impressora()] });
    const vencimento = new Date(banco.contas[0].assinatura_ate).getTime();
    // no celular, de manhã
    await supabase.rpc('registrar_pagamento', { p_restaurante: 'r1', p_valor: 159.9, p_dias: 30, p_plano: 'mensal', p_valor_extras: 0 });
    await supabase.rpc('pagar_parcela_impressora', { p_restaurante: 'r1' });
    // no computador, de noite, a fila de manhã ainda está na tela
    await abrirCartao();
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    await responder('Registrar');
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    const dias = Math.round((new Date(banco.contas[0].assinatura_ate).getTime() - vencimento) / 86400000);
    expect({ pagamentos: banco.pagamentos.length, dias, parcelasDaImpressora: banco.impressoras[0].parcelas_pagas })
      .toEqual({ pagamentos: 1, dias: 30, parcelasDaImpressora: 1 });
  });

  it('B3: o Pix do aparelho a mais, confirmado nos dois, não pode virar dois aparelhos cobrados por mês', async () => {
    await abrirPainel({ contas: [conta()], aparelhos: [aparelhoPago()] });
    await supabase.rpc('confirmar_aparelho_extra', { p_restaurante: 'r1', p_aparelho: 'ap1', p_valor: 20 }); // no celular
    await abrirCartao();
    await clicar('Confirmar Pix');
    await responder('Confirmar');
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    cleanup();
    abrirPagamento();
    expect.soft(banco.pagamentos, 'pagamentos de R$ 20 no histórico').toHaveLength(1);
    expect(valorDoPix(), 'o Pix do mês, na tela do cliente').toBe('R$ 119,90');
  });

  it('B4: "dispensar" um aviso antigo não pode apagar o que o cliente mandou depois', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal', { aviso_pagamento_em: emDias(-2) }))] });
    Object.assign(banco.contas[0], aviso('anual', { aviso_pagamento_em: emDias(0) })); // avisou de novo, agora do anual
    await abrirCartao();
    await clicar('dispensar');
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    expect(banco.contas[0].aviso_pagamento_plano, 'o aviso novo, no banco').toBe('anual');
  });

  const recado = () => ({ id: 'f1', restaurante_id: 'r1', restaurante_nome: 'Cozinha Teste', tipo: 'bug', status: 'novo', created_at: emDias(-1), dados: { aconteceu: 'A etiqueta sai torta' }, mensagens: [] });
  // o que continuar_feedback faz quando o cliente escreve de novo
  const escreveuDeNovo = () => Object.assign(banco.feedback[0], { status: 'novo', mensagens: [{ de: 'cliente', texto: 'Agora NADA imprime, a cozinha parou', em: emDias(0) }] });

  it('B6: o cliente escreveu de novo com o painel aberto: responder ao recado antigo não pode esconder o novo', async () => {
    await abrirPainel({ contas: [conta()], feedback: [recado()] });
    escreveuDeNovo();
    await clicar('Responder');
    fireEvent.change(screen.getByLabelText('Resposta ao cliente'), { target: { value: 'Ajuste a bobina' } });
    await clicar('Enviar resposta');
    await screen.findByText(/Resposta enviada ao cliente|escreveu de novo/);
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    expect.soft(botao(/^Precisam de resposta/).textContent).toBe('Precisam de resposta (1)');
    expect(document.body.textContent, `fila: ${JSON.stringify(linhasDaFila())}`).toMatch(/Agora NADA imprime/);
  });

  it('B7: e "Marcar resolvido", também não', async () => {
    await abrirPainel({ contas: [conta()], feedback: [recado()] });
    escreveuDeNovo();
    await clicar('Marcar resolvido');
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    expect(banco.feedback[0].status, 'no banco, com a mensagem nova sem ninguém ter lido').not.toBe('resolvido');
  });

  it('B5: o banco gravou e a resposta se perdeu: tentar de novo não pode registrar o pagamento em dobro', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal'))], perde: { registrar_pagamento: 'TypeError: Failed to fetch' } });
    await abrirCartao();
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    await responder('Registrar');
    await screen.findByText(/Erro ao registrar/);
    await clicar('Registrar');
    await responder('Registrar');
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    expect(banco.pagamentos).toHaveLength(1);
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('C — parte do painel não carregou, e ninguém é avisado', () => {
  const fila = () => linhasDaFila().join(' | ');
  const avisou = () => /não (consegui|carreg)|falhou|incomplet/i.test(document.body.textContent);

  it('C1: sem a lista de impressoras, o valor a conferir não pode sair menor, calado', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal'))], impressoras: [impressora({ parcelas_pagas: 3 })], falha: { impressoras_admin: 'TypeError: Failed to fetch' } });
    expect(avisou() || /R\$ 159,90/.test(fila()), `fila: ${fila()}`).toBe(true);
  });

  it('C2: sem a lista de impressoras não dá para registrar: a parcela ficaria sem baixa', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal'))], impressoras: [impressora({ parcelas_pagas: 3 })], falha: { impressoras_admin: 'TypeError: Failed to fetch' } });
    await abrirCartao();
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    await screen.findByText(/Não carreguei as impressoras/);
    expect(banco.pagamentos).toHaveLength(0);
    // a rede voltou: "Tentar de novo", e o valor certo
    banco.falha = {};
    await clicar('Tentar de novo');
    await waitFor(() => expect(fila()).toMatch(/R\$ 159,90/));
    expect(document.body.textContent).not.toMatch(/Não carregou:/);
  });

  it('C3: sem a lista de aparelhos, quem pagou os R$ 20 e espera na porta some da fila', async () => {
    await abrirPainel({ contas: [conta()], aparelhos: [aparelhoPago()], falha: { aparelhos_admin: 'TypeError: Failed to fetch' } });
    expect(avisou() || /aparelho a mais/.test(fila()), `fila: "${fila()}"`).toBe(true);
  });

  it('C4: sem internet, o painel não pode mandar conferir scripts SQL', async () => {
    await abrirPainel({ contas: [conta()], falha: { restaurantes: 'TypeError: Failed to fetch' } });
    expect.soft(document.body.textContent).not.toMatch(/scripts SQL|migrations|README/);
    expect(botoes(/Tentar de novo/).length, 'botão de tentar de novo').toBeGreaterThan(0);
  });

  it('C6: a lista de contas lida pela metade: ninguém pode virar Cozinha Pro de R$ 399,00, nem a cortesia virar vencida', async () => {
    await abrirPainel({ metade: true, contas: [
      conta(aviso('mensal')),
      conta({ id: 'r2', nome: 'Piloto', assinatura_ate: emDias(-40), regime: 'cortesia', cortesia_ate: null }),
    ] });
    expect(document.body.textContent).toMatch(/Não consegui carregar as contas/);
    expect(document.body.textContent).not.toMatch(/399,00|Vencido/);
  });

  it('C5: "cobrar o saldo" com a releitura falhando não pode sumir com as outras cobranças da tela', async () => {
    await abrirPainel({ contas: [conta()], avulsas: [avulsa()], impressoras: [impressora()] });
    await abrirCartao();
    expect(screen.getByText('Rolos de etiqueta')).toBeTruthy();
    banco.falha = { cobrancas_avulsas_admin: 'TypeError: Failed to fetch' };
    await clicar('cobrar o saldo');
    await responder('Cobrar o saldo');
    await screen.findByText(/lançado como cobrança à parte/);
    expect(screen.queryByText('Rolos de etiqueta'), 'a cobrança que já estava aberta').toBeTruthy();
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('D — o valor do aviso é o que o cliente pagou, não a conta de agora', () => {
  it('D1: quem avisou a mensalidade E o aparelho a mais: a pergunta manda registrar a mensalidade antes', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal'))], aparelhos: [aparelhoPago()] });
    await abrirCartao();
    await clicar('Confirmar Pix');
    expect((await pergunta()).textContent).toMatch(/avisou a mensalidade, de R\$ 99,90\. Registre esse pagamento ANTES/);
  });

  it('D2: pagou no último dia do desconto; conferido no dia seguinte, o painel tem de pedir o que ele pagou', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 31, 20, 0) });
    Object.assign(banco, { contas: [conta({ desconto_tipo: 'valor', desconto_valor: 30, desconto_ate: '2026-12-31' })] });
    const cliente = abrirPagamento();
    const pago = valorDoPix();
    cliente.unmount();
    Object.assign(banco.contas[0], aviso('mensal', { aviso_pagamento_em: new Date().toISOString() }));
    vi.setSystemTime(new Date(2027, 0, 1, 9, 0)); // "a equipe confirma em até 24h úteis"
    await abrirPainel();
    expect(linhasDaFila().join(' | ')).toContain(pago);
  });

  it('D3: pagou o anual e, antes da conferência, comprou a impressora no mensal: a fila não pode virar "mensal"', async () => {
    await abrirPainel({ contas: [conta(aviso('anual'))], impressoras: [impressora()] });
    expect(linhasDaFila().join(' | ')).toMatch(/anual.*R\$ 1\.078,92/);
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('E — frases do painel que não são verdade', () => {
  const abrir = async (dados) => { await abrirPainel(dados); await abrirCartao(); };

  it('E1: registrar pagamento de conta suspensa não pode prometer acesso: ela continua suspensa', async () => {
    await abrir({ contas: [conta({ bloqueado: true, assinatura_ate: emDias(-20) })] });
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    const texto = (await pergunta()).textContent;
    await responder('Registrar');
    const aviso2 = (await screen.findByText(/registrado, assinatura até/)).textContent;
    expect.soft(banco.contas[0].bloqueado, 'no banco, a conta continua suspensa').toBe(true);
    expect.soft(aviso2).toMatch(/suspens|reativ/i);
    expect(texto).toMatch(/suspens|reativ/i);
  });

  it('E2: contrato registrado durante o teste não está "em atraso há mais de 10 dias"', async () => {
    await abrir({ contas: [conta({ parcela_contrato: 99.9, assinatura_ate: null, teste_ate: emDias(6) })] });
    expect(document.body.textContent).toMatch(/Contrato ativo/);
    expect(document.body.textContent).not.toMatch(/Em atraso há mais de 10 dias/);
  });

  it('E3: "+1 aparelho" em conta de contrato: a pergunta não pode anunciar um valor que o Pix não vai cobrar', async () => {
    await abrir({ contas: [conta({ parcela_contrato: 149.9 })] });
    await clicar('Pôr um aparelho a mais: Cozinha Teste');
    const texto = (await pergunta()).textContent;
    await responder('Salvar');
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    const ofereceu = /Atualizar a parcela/.test(document.body.textContent);
    cleanup();
    abrirPagamento();
    expect.soft(ofereceu, 'ofereceu subir a parcela, como o "Confirmar Pix" faz').toBe(true);
    expect(texto, `o Pix do cliente ficou em ${valorDoPix()}`).toContain(valorDoPix());
  });

  it('E4: "Confirmar Pix" do aparelho em conta com desconto: o valor anunciado tem de ser o do Pix', async () => {
    await abrir({ contas: [conta({ desconto_tipo: 'valor', desconto_valor: 30 })], aparelhos: [aparelhoPago()] });
    await clicar('Confirmar Pix');
    const texto = (await pergunta()).textContent;
    await responder('Confirmar');
    await screen.findByText(/^Confirmado:/);
    cleanup();
    abrirPagamento();
    expect(texto, `o Pix do cliente ficou em ${valorDoPix()}`).toContain(valorDoPix());
  });

  it('E5: zerar o teste de conta cuja cortesia já acabou: ela PERDE o acesso, e a pergunta diz o contrário', async () => {
    await abrir({ contas: [conta({ regime: 'cortesia', regime_motivo: 'piloto', cortesia_ate: emDias(-3), assinatura_ate: null, teste_ate: emDias(4) })] });
    await clicar('Zerar teste');
    expect((await pergunta()).textContent).toMatch(/perde o acesso/);
  });

  it('E6: teste que acabou sem assinatura: "Vencido desde" tem de dizer quando', async () => {
    await abrirPainel({ contas: [conta({ assinatura_ate: null, teste_ate: emDias(-2) })] });
    expect(linhasDaFila().join(' | ')).not.toMatch(/desde —/);
  });

  it('E7: formulário aberto e "+1 aparelho" ao lado: "o valor já inclui" tem de ser verdade', async () => {
    await abrir({ contas: [conta()] });
    await clicar('Registrar pagamento');
    await clicar('Pôr um aparelho a mais: Cozinha Teste');
    await responder('Salvar');
    await screen.findByText(/O valor já inclui 1 aparelho a mais/);
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('119,90');
  });

  it('E8: mudar o plano de conta com contrato: a pergunta não pode anunciar um valor que o Pix não vai cobrar', async () => {
    await abrir({ contas: [conta({ parcela_contrato: 99.9 })] });
    await clicar(/^Aurum Cozinha Pro · R\$/);
    const texto = (await pergunta()).textContent;
    await responder('Mudar para Cozinha Pro');
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    const ofereceu = /Atualizar a parcela/.test(document.body.textContent);
    cleanup();
    abrirPagamento();
    expect.soft(ofereceu, 'ofereceu mudar a parcela').toBe(true);
    expect(texto, `o Pix do cliente ficou em ${valorDoPix()}`).toContain(valorDoPix());
  });

  it('E9: impressora com "Início" em março: a parcela não pode entrar no Pix de dezembro', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 23, 10, 0) });
    await abrir({ contas: [conta()] });
    await clicar('+ Vender impressora');
    fireEvent.change(screen.getByLabelText('Início do pagamento da impressora'), { target: { value: '2027-03-01' } });
    await clicar('Vender impressora');
    await responder('Vender');
    await screen.findByText(/Impressora lançada/);
    expect.soft(document.body.textContent, 'o cartão').toMatch(/a partir de 01\/03\/2027/);
    cleanup();
    abrirPagamento();
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    expect(valorDoPix(), 'o Pix do cliente em 23/12/2026').toBe('R$ 99,90');
  });

  it('E10: impressora "semestral: 2 × 290,00" em conta de contrato: a pergunta diz que as duas parcelas vão nos dois próximos pagamentos', async () => {
    await abrir({ contas: [conta({ parcela_contrato: 149.9 })] });
    await clicar('+ Vender impressora');
    await clicar(/^semestral: 2 × 290,00/);
    await clicar('Vender impressora');
    const texto = (await pergunta()).textContent;
    expect(texto).toMatch(/cada um dos próximos 2 pagamentos/);
    expect(texto).not.toMatch(/o plano dele fica no semestral/);
  });

  it('E12: impressora vendida a quem já pagou o ano: a pergunta tem de dizer que a 1ª parcela só entra no Pix quando o ano acabar', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 23, 10, 0) });
    await abrir({ contas: [conta({ assinatura_ate: new Date(2027, 11, 1, 12).toISOString() })] });
    await clicar('+ Vender impressora');
    await clicar('Vender impressora');
    const texto = (await pergunta()).textContent;
    expect(texto).toMatch(/pago até 01\/12\/2027/);
    expect(texto).toMatch(/Para receber antes, use "Cobrança à parte"/);
  });

  it('E11: "cobrar o saldo" e depois "dispensar" a cobrança: a pergunta tem de dizer que as parcelas da impressora não voltam', async () => {
    await abrir({ contas: [conta()], impressoras: [impressora({ parcelas_pagas: 4 })] });
    await clicar('cobrar o saldo');
    await responder('Cobrar o saldo');
    await screen.findByText(/lançado como cobrança à parte/);
    await clicar('dispensar'); // tocou por engano, ou o cliente desistiu de sair
    const texto = (await pergunta()).textContent;
    await responder('Dispensar');
    await screen.findByText('Cobrança dispensada.');
    const desfazer = botoes(/corrigir parcelas|voltar a cobrar/).length;
    cleanup();
    abrirPagamento();
    await act(async () => { await new Promise(ok => setTimeout(ok, 30)); });
    expect({ pix: valorDoPix(), oAvisoDiz: /parcela|impressora não/i.test(texto.replace('Saldo da impressora', '')), desfazer }, texto)
      .not.toEqual({ pix: 'R$ 99,90', oAvisoDiz: false, desfazer: 0 });
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('F — toque repetido com o banco lento', () => {
  const lento = () => { let soltar; const p = new Promise(ok => { soltar = ok; }); return [p, () => act(async () => { soltar(); await new Promise(ok => setTimeout(ok, 30)); })]; };

  it('F1: "Confirmar Pix" do aparelho não pode aceitar a segunda confirmação enquanto a primeira grava', async () => {
    const [demora, soltar] = lento();
    await abrirPainel({ contas: [conta()], aparelhos: [aparelhoPago()], demora: { confirmar_aparelho_extra: demora } });
    await abrirCartao();
    await clicar('Confirmar Pix');
    await responder('Confirmar');
    // nada muda na tela: a pessoa toca de novo e confirma
    const b = botao(/Confirmar Pix|Confirmando/);
    if (!b.disabled) { await userEvent.click(b); if (screen.queryByRole('dialog')) await responder('Confirmar'); }
    await soltar();
    expect({ chamadas: chamadas('confirmar_aparelho_extra').length, aparelhosPagos: banco.contas[0].aparelhos_extras }).toEqual({ chamadas: 1, aparelhosPagos: 1 });
  });

  it('F2: "+30d" de cortesia, idem', async () => {
    const [demora, soltar] = lento();
    await abrirPainel({ contas: [conta()], demora: { ativar_assinatura: demora } });
    await abrirCartao();
    await clicar('+30d');
    await responder('Liberar 30 dias');
    const b = botao('+30d');
    if (!b.disabled) { await userEvent.click(b); if (screen.queryByRole('dialog')) await responder('Liberar 30 dias'); }
    await soltar();
    expect(chamadas('ativar_assinatura')).toHaveLength(1);
  });

  it('F3: "Enviar resposta" tocado duas vezes manda a mensagem uma vez só ao cliente', async () => {
    const [demora, soltar] = lento();
    await abrirPainel({ contas: [conta()], demora: { responder_feedback: demora }, feedback: [{ id: 'f1', restaurante_id: 'r1', restaurante_nome: 'Cozinha Teste', tipo: 'bug', status: 'novo', created_at: emDias(-1), dados: { aconteceu: 'Não imprime' }, mensagens: [] }] });
    await clicar('Responder');
    fireEvent.change(screen.getByLabelText('Resposta ao cliente'), { target: { value: 'Troque a bobina' } });
    const b = botao('Enviar resposta');
    await userEvent.click(b);
    await userEvent.click(b);
    await soltar();
    expect(chamadas('responder_feedback')).toHaveLength(1);
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('G — a data do pagamento', () => {
  it('G1: registrado às 22h30 do dia 31, o pagamento é do dia 31', async () => {
    // ⚠️ o servidor do GitHub roda em UTC: o fuso daqui é o do painel
    vi.stubEnv('TZ', 'America/Recife');
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-31T22:30:00-03:00') });
    await abrirPainel({ contas: [conta(aviso('mensal'))] });
    await abrirCartao();
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    await responder('Registrar');
    await screen.findByText(/registrado, acesso até/);
    expect.soft(chamadas('registrar_pagamento')[0].p_pago_em, 'a data que o painel manda').toBe('2026-12-31');
    expect(banco.pagamentos[0].pago_em, 'a data gravada (current_date do banco, em UTC)').toBe('2026-12-31');
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('H — a fila conta a mesma pessoa uma vez', () => {
  it.each([
    ['vencida', { assinatura_ate: emDias(-2) }],
    ['contrato em atraso', { assinatura_ate: emDias(-2), parcela_contrato: 99.9 }],
    ['teste acabando', { assinatura_ate: null, teste_ate: emDias(1) }],
  ])('H1: já avisou que pagou, e a conta está %s: 1 coisa para hoje', async (_n, dados) => {
    await abrirPainel({ contas: [conta({ ...dados, ...aviso('mensal') })] });
    expect(linhasDaFila().map(l => l.replace(/Cozinha Teste/, '').slice(0, 45))).toHaveLength(1);
  });
});

// ═════════════════════════════════════════════════════════════════════
describe('Z — conferido', () => {
  it('trocar de cliente com o registro aberto: o valor de um não vai para o outro', async () => {
    await abrirPainel({ contas: [conta(), conta({ id: 'r2', nome: 'Outra Casa', aparelhos_extras: 2 })] });
    await abrirCartao();
    await clicar('Registrar pagamento');
    fireEvent.change(screen.getByLabelText('Valor recebido (R$)'), { target: { value: '55,00' } });
    await clicar('Abrir Outra Casa');
    expect(screen.queryByLabelText('Valor recebido (R$)')).toBeNull();
    await clicar('Registrar pagamento');
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('139,90');
    await clicar('Registrar');
    await responder('Registrar');
    await waitFor(() => expect(banco.pagamentos).toHaveLength(1));
    expect(banco.pagamentos[0]).toMatchObject({ restaurante_id: 'r2', valor: 139.9 });
  });

  it('dois formulários abertos no mesmo cliente (desconto e pagamento): cada um grava o seu', async () => {
    await abrirPainel({ contas: [conta()], impressoras: [impressora()] });
    await abrirCartao();
    await clicar('+ Cobrança à parte');
    await clicar('Registrar pagamento');
    fireEvent.change(screen.getByLabelText('Descrição da cobrança à parte'), { target: { value: 'Visita' } });
    fireEvent.change(screen.getByLabelText('Valor da cobrança à parte'), { target: { value: '1.078,92' } });
    await clicar('Registrar');
    await responder('Registrar');
    await waitFor(() => expect(banco.pagamentos).toHaveLength(1));
    expect(banco.pagamentos[0].valor).toBe(159.9);
    expect(banco.impressoras[0].parcelas_pagas).toBe(1);
    await clicar('Lançar cobrança');
    await responder('Lançar');
    await waitFor(() => expect(chamadas('lancar_cobranca_avulsa')).toEqual([{ p_restaurante: 'r1', p_descricao: 'Visita', p_valor: 1078.92 }]));
  });

  it('o banco recusa o pagamento: nada muda na tela e o aviso continua na fila', async () => {
    await abrirPainel({ contas: [conta(aviso('mensal'))], falha: { registrar_pagamento: 'Dias invalidos (0 a 400).' } });
    await abrirCartao();
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    await responder('Registrar');
    expect(await screen.findByText('Erro ao registrar: Dias invalidos (0 a 400).')).toBeTruthy();
    expect(linhasDaFila()).toHaveLength(1);
    expect(screen.getByLabelText('Valor recebido (R$)').value).toBe('99,90');
    expect(botao('Registrar').disabled).toBe(false);
  });

  it('pagamento gravado e parcela da impressora recusada: a tela diz, e manda corrigir', async () => {
    await abrirPainel({ contas: [conta()], impressoras: [impressora()], falha: { pagar_parcela_impressora: 'sem conexão' } });
    await abrirCartao();
    await clicar('Registrar pagamento');
    await clicar('Registrar');
    await responder('Registrar');
    expect(await screen.findByText(/a parcela da impressora não avançou.*Corrija na seção Impressoras/)).toBeTruthy();
    expect(screen.getByText(/pagas 0 de 12/)).toBeTruthy();
  });
});
