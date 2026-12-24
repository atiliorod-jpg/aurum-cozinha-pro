import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { montarPixBRCode } from '../utils/pix';
import { Link, useLocation } from 'react-router-dom';
import Botao from './Botao';
import Icon from './Icons';
import { useAuth } from '../store/AuthContext';
import { useUI } from '../store/UIContext';
import { supabase } from '../lib/supabase';
import {
  statusAssinatura, produtoDe, PRODUTOS, fmtPreco, mensalCombinado, diasAte,
  IMPRESSORA_PARCELADA, totalDaImpressora, impressoraEmPagamento, parcelaDasImpressoras, saldoDaImpressora, planoPorId,
  formaTravada, parcelasComPixProprio, vencimentoDaParcela,
} from '../utils/assinatura';
import { useMinhasImpressoras } from './useMinhasImpressoras';
import { fmtData, isoLocal } from '../utils/formatters';

// =====================================================================
//  PLANOS E PAGAMENTO — o que a conta pode ter a mais (pedido do dono,
//  27/09/2026). Antes isto morava espalhado na Administração do cliente
//  (plano, anúncio do Pro, "Preciso de outra unidade"), e o dono achou
//  informação demais. Agora tudo que é conta e dinheiro fica numa tela só, e
//  a Administração guarda UMA linha que leva para cá.
//  ⚠️ 24/11/2026: saíram "Mais unidades (outro CNPJ)" — cada CNPJ é uma
//  conta — e "Contas da equipe" (login da casa). O que se paga a mais agora
//  é o APARELHO (M64), mostrado na própria escolha do plano.
//
//  ⚠️ OS PEDIDOS VÃO COMO "pedido" DA AJUDA (enviar_feedback), com campos
//  próprios: o painel da Aurum reconhece `tipoPedido` e oferece o atalho
//  ("Criar esta unidade", "Abrir o cliente") — ninguém precisa redigitar CNPJ.
// =====================================================================

const brl = (v) => `R$ ${fmtPreco(v)}`;

/** Pode pedir? Só a conta dona de verdade — não o suporte da Aurum nem a demonstração. */
function usePodePedir() {
  const { sessao, impersonando } = useAuth();
  return !impersonando && !sessao?.eSuperAdmin && sessao?.cargo === 'diretoria';
}

async function enviarPedido(sessao, dados) {
  if (sessao?.demo) return 'demo';
  const { error } = await supabase.rpc('enviar_feedback', {
    p_tipo: 'pedido',
    p_dados: { ...dados, casaHoje: sessao?.restauranteNome || '', plano: sessao?.produto || '' },
    p_contexto: `${sessao?.cargo || '?'} · planos e pagamento`,
  });
  return error ? (error.message || 'erro') : null;
}

const ROTULO_FORMA = { mensal: 'Mensal', semestral: 'Semestral', anual: 'Anual' };
const comoParcela = (f) => `${IMPRESSORA_PARCELADA[f].parcelas} × ${brl(IMPRESSORA_PARCELADA[f].valor)}`;

/**
 * A linha da Administração: plano, situação e o caminho para "Planos e
 * pagamento". Em atraso ou vencido, fica em destaque.
 */
export function ResumoDoPlano() {
  const { sessao, aparelho } = useAuth();
  const impressoras = useMinhasImpressoras();
  const parcela = Number(sessao?.parcelaContrato) || 0;
  const imp = parcelaDasImpressoras(impressoras, undefined, { contrato: parcela > 0 });
  const st = statusAssinatura(sessao);
  const prod = produtoDe(sessao);
  // aparelhos a mais (M64): R$ 20 cada, no valor do mês
  const extras = Number(aparelho?.extras) || 0;
  const data = (ms) => fmtData(isoLocal(new Date(ms)));
  const alerta = st.tipo === 'atraso' || st.tipo === 'vencido';
  const situacao = st.tipo === 'assinatura' ? `em dia até ${data(st.ate)}`
    : st.tipo === 'atraso' ? `pagamento em atraso — suspende em ${data(st.suspendeEm)}`
    : st.tipo === 'teste' ? `teste grátis até ${data(st.ate)}`
    : st.tipo === 'isento' ? 'sem cobrança'
    : st.tipo === 'cortesia' ? 'cortesia'
    : st.tipo === 'aguardando' ? 'aguardando liberação'
    : 'assinatura vencida';
  const valor = parcela ? brl(parcela) : brl(mensalCombinado(prod.id, extras, sessao?.desconto));
  // ⚠️ REDESIGN (26/11/2026): a faixa azul-marinho com o botão dourado. O
  // LINK É A FAIXA INTEIRA (um alvo só); o "botão" é só o desenho do destino.
  // Pagamento atrasado ou vencido troca o azul pelo vermelho claro.
  return (
    <Link to="/pagamento"
      className={`mb-4 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 min-h-11
        ${alerta ? 'bg-perigo-suave border-2 border-perigo/40' : 'bg-polo-navy'}`}>
      <span className="min-w-0">
        <span className={`block text-xs font-bold uppercase tracking-wide ${alerta ? 'text-perigo-tinta' : 'text-polo-gold'}`}>Seu plano</span>
        <span className={`block text-sm font-bold ${alerta ? 'text-perigo-tinta' : 'text-white'}`}>
          {/* conta que não pôde ser lida: o plano e o valor também são chute */}
          {st.tipo === 'indeterminado' ? 'Situação indisponível: sem conexão com o servidor'
            : <>{prod.label} · {situacao}{st.tipo === 'isento' ? '' : ` · ${valor}/mês`}</>}
          {imp.linhas.length > 0 && ` + impressora (parcela ${imp.linhas[0].numero} de ${imp.linhas[0].de})`}
        </span>
      </span>
      <span className={`inline-flex items-center gap-1 min-h-11 px-4 rounded-xl text-sm font-bold flex-shrink-0
        ${alerta ? 'bg-perigo text-white' : 'bg-polo-gold text-polo-navy'}`}>
        <span>Planos e pagamento</span>
        <Icon name="seta" size={16} />
      </span>
    </Link>
  );
}

/**
 * A impressora de etiquetas (M60, decisão do dono em 30/09/2026): vendida em
 * parcelas no 1º ano, no mesmo Pix do plano. Mostra a que a conta está
 * pagando e, para quem ainda não tem, quanto custa e o pedido.
 */
export function SecaoImpressora({ impressoras }) {
  const { sessao } = useAuth();
  const { toast } = useUI();
  const podePedir = usePodePedir();
  const lista = impressoras || [];
  // plano pago lá na frente: a parcela nova vem com Pix próprio (M71)
  const st = statusAssinatura(sessao);
  const pagoAte = st.tipo === 'assinatura' && !sessao?.parcelaContrato && diasAte(st.ate) > 45 ? fmtData(isoLocal(new Date(st.ate))) : '';
  // ⚠️ A MESMA RÉGUA DO PAINEL (planoNaoPedeLogo, em Admin.jsx): a frase dizia
  // "o plano muda" a quem tem contrato, e a quem não paga plano.
  const proprio = st.tipo === 'cortesia' || !!pagoAte;
  const contrato = !proprio && !!sessao?.parcelaContrato;
  const travada = proprio ? null : formaTravada(lista);
  const [forma, setForma] = useState('mensal');
  const [pedindo, setPedindo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const formaDoPedido = travada || forma;

  const pedir = async () => {
    setEnviando(true);
    const erro = await enviarPedido(sessao, {
      tipoPedido: 'impressora', forma: formaDoPedido,
      pedido: `${lista.length ? 'Mais uma impressora' : 'Quero a impressora'}: ${ROTULO_FORMA[formaDoPedido].toLowerCase()}, ${comoParcela(formaDoPedido)}`,
    });
    setEnviando(false);
    if (erro === 'demo') { toast('Demonstração: nada foi enviado de verdade.', 'aviso'); setPedindo(false); return; }
    if (erro) { toast(`Não enviou: ${erro}`, 'erro'); return; }
    setPedindo(false);
    toast('Pedido enviado. A Aurum combina a entrega e responde na Ajuda.', 'sucesso', { duracao: 7000 });
  };

  return (
    <section id="impressora" className="scroll-mt-40 bg-white border border-gray-200 rounded-2xl p-5 mb-5 space-y-3">
      <div>
        <p className="font-bold text-polo-navy text-sm">Impressora de etiquetas</p>
        <p className="text-xs text-gray-600 mt-1">
          Impressora térmica para a etiqueta de 60 × 50 mm: não usa tinta. A Aurum vende em parcelas no
          primeiro ano, junto com o plano. Terminou de pagar, ela é sua.
        </p>
      </div>

      {lista.length > 0 && (
        <ul className="space-y-1.5">
          {lista.map(i => (
            <li key={i.id} className="bg-gray-50 rounded-lg px-3 py-2 text-xs text-gray-700">
              <strong className="text-polo-navy">Sua impressora</strong>
              {impressoraEmPagamento(i)
                ? <> · parcela {Number(i.parcelas_pagas) + 1} de {i.parcelas} ({brl(i.valor_parcela)}, {ROTULO_FORMA[i.forma].toLowerCase()}) · falta {brl(saldoDaImpressora(i))}
                  {i.pix_proprio ? ` · Pix próprio, vence em ${fmtData(vencimentoDaParcela(i))}` : ''}</>
                : i.saldo_cobrado_em ? ' · o que faltava foi lançado como cobrança à parte, no começo desta tela'
                : ' · paga: é sua'}
            </li>
          ))}
        </ul>
      )}

      <div className="bg-polo-beige rounded-xl p-3 text-xs text-polo-navy space-y-1">
        <p><strong>Quanto custa:</strong></p>
        <ul className="space-y-0.5">
          {Object.keys(IMPRESSORA_PARCELADA).map(f => (
            <li key={f}>{ROTULO_FORMA[f]}: {comoParcela(f)}{IMPRESSORA_PARCELADA[f].parcelas > 1 ? ` (${brl(totalDaImpressora(f))})` : ''}</li>
          ))}
        </ul>
        <p><strong>Como funciona:</strong> {proprio
          ? `a parcela tem Pix próprio, e o plano não muda${pagoAte ? `: ele está pago até ${pagoAte}` : ''}.`
          : contrato ? 'a parcela vem junto da parcela do contrato, no mês dela.'
          : 'a parcela vem no mesmo Pix do plano. Enquanto a impressora está sendo paga, o plano fica na mesma forma de pagamento dela.'} Cancelando antes, o que falta da impressora é
          cobrado conforme o contrato.</p>
      </div>

      {podePedir && !pedindo && (
        <Botao tamanho="sm" variante="secundario" onClick={() => setPedindo(true)}>
          {lista.length ? 'Quero mais uma impressora' : 'Quero a impressora'}
        </Botao>
      )}
      {pedindo && (
        <div className="border border-polo-gold/50 rounded-xl p-3 space-y-2">
          {travada ? (
            <p className="text-xs text-gray-700">Forma de pagamento: <strong>{ROTULO_FORMA[travada]}</strong>, a mesma da impressora que você já está pagando ({comoParcela(travada)}).</p>
          ) : (
            <label className="flex items-center justify-between gap-2 text-sm text-polo-navy">
              Como quer pagar?
              <select value={forma} onChange={e => setForma(e.target.value)} aria-label="Forma de pagamento da impressora"
                className="border border-gray-200 rounded-lg px-2 py-2 text-sm bg-white min-h-11">
                {Object.keys(IMPRESSORA_PARCELADA).map(f => <option key={f} value={f}>{ROTULO_FORMA[f]}: {comoParcela(f)}</option>)}
              </select>
            </label>
          )}
          {!proprio && !contrato && (
            <p className="text-xs text-gray-600">
              O plano passa a ser pago no {planoPorId(formaDoPedido).label.toLowerCase()} enquanto a impressora estiver sendo paga.
            </p>
          )}
          <div className="flex gap-2">
            <Botao tamanho="sm" variante="secundario" onClick={() => setPedindo(false)} disabled={enviando}>Cancelar</Botao>
            <Botao tamanho="sm" onClick={pedir} disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar pedido'}</Botao>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * O Aurum Cozinha Pro — veio da Administração do plano Etiquetas. Some para
 * quem já tem o completo.
 *
 * ⚠️ Enquanto `emBreve` estiver ligado, anuncia sem prometer: o toque vira
 * PEDIDO (fila de interessados), não pagamento.
 */
export function SecaoCozinhaPro() {
  const { sessao } = useAuth();
  const { abrirAjuda } = useUI();
  const prod = produtoDe(sessao);
  if (prod.id !== 'etiquetas') return null;
  return (
    <section className="bg-polo-navy rounded-2xl p-5 mb-5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-bold text-polo-gold">O Aurum Cozinha Pro</p>
        {PRODUTOS.completo.emBreve
          ? <span className="text-xs font-bold text-polo-navy bg-polo-gold rounded-full px-2 py-0.5 flex-shrink-0">em breve</span>
          : <span className="text-xs text-white/80 flex-shrink-0">{brl(PRODUTOS.completo.precoMes)}/mês</span>}
      </div>
      <ul className="text-xs text-white/90 space-y-1">
        <li>Estoque com entradas, saídas e contagem</li>
        <li>Compras, produção por ficha e receitas</li>
        <li>Relatórios de consumo, perdas e custo</li>
      </ul>
      <p className="text-xs text-white/70">Seus itens e etiquetas continuam onde estão.</p>
      {PRODUTOS.completo.emBreve ? (
        <Botao variante="sobreNavy" tamanho="sm" onClick={() => abrirAjuda('pedido')}>Quero saber quando abrir</Botao>
      ) : (
        <Botao variante="sobreNavy" tamanho="sm" onClick={() => abrirAjuda('pedido')}>Quero o Cozinha Pro</Botao>
      )}
    </section>
  );
}

/**
 * COBRANÇA À PARTE (M54): o que a Aurum lançou fora do plano — por exemplo o
 * aparelho posto no meio de um anual já pago — e a parcela da impressora com
 * Pix próprio (M71). Cada uma com o seu Pix (valor já no código) e o "Já
 * paguei", que avisa a equipe e abre o WhatsApp para o comprovante. Some quando
 * não há nada pendente.
 *
 * ⚠️ O AVISO É DE CADA UMA (24/12/2026). Era um campo só na conta: avisar a
 * visita apagava o aviso da mensalidade, e a Aurum via um Pix de dois.
 *
 * `versao` muda quando a pessoa volta ao app (veio do banco): relê, porque a
 * Aurum pode ter confirmado nesse meio-tempo. `aoReler` pede essa releitura.
 */
export function SecaoCobrancasAvulsas({ pix, whatsapp, impressoras, versao = 0, aoReler }) {
  const { sessao, impersonando } = useAuth();
  const { toast } = useUI();
  const [avulsas, setAvulsas] = useState([]);
  const [avisadas, setAvisadas] = useState({}); // avisadas agora: { chave: quando }
  const [aberta, setAberta] = useState(''); // id com o Pix à mostra
  const [qr, setQr] = useState('');

  useEffect(() => {
    if (!sessao?.restauranteId || sessao.demo || sessao.eSuperAdmin || impersonando) return undefined;
    let vivo = true;
    supabase.rpc('minhas_cobrancas_avulsas')
      .then(({ data, error }) => { if (vivo && !error) setAvulsas(Array.isArray(data) ? data : []); })
      .catch(() => { /* sem rede: a seção só não aparece */ });
    return () => { vivo = false; };
  }, [sessao?.restauranteId, sessao?.demo, sessao?.eSuperAdmin, impersonando, versao]);

  const lista = [
    ...avulsas.map(a => ({ id: a.id, chave: a.id, descricao: a.descricao, valor: Number(a.valor), avisadoEm: a.avisado_em })),
    ...parcelasComPixProprio(impersonando ? [] : impressoras).map(p => ({
      // ⚠️ com o número: a impressora é a mesma, e o aviso é de UMA parcela
      id: p.id, numero: p.numero, chave: `${p.id}-${p.numero}`, impressora: true, descricao: `Impressora: parcela ${p.numero} de ${p.de}, vence em ${fmtData(p.vence)}`, valor: p.valor, avisadoEm: p.avisadoEm,
    })),
  ].map(x => ({ ...x, avisadoEm: x.avisadoEm || avisadas[x.chave] || null }));

  const c = lista.find(x => x.id === aberta);
  const brcode = c && pix?.chave
    ? montarPixBRCode({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: c.valor, txid: c.impressora ? 'IMPRESSORA' : 'AVULSA' })
    : '';
  useEffect(() => {
    let vivo = true;
    (brcode ? QRCode.toDataURL(brcode, { margin: 1, width: 220 }) : Promise.resolve(''))
      .then(u => { if (vivo) setQr(u); }).catch(() => { if (vivo) setQr(''); });
    return () => { vivo = false; };
  }, [brcode]);

  // "Ver e pagar" traz para cá; a lista chega depois da tela, e só aí dá para rolar
  const { hash } = useLocation();
  const temLista = lista.length > 0;
  useEffect(() => {
    if (temLista && hash === '#cobrancas') document.getElementById('cobrancas')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [temLista, hash]);

  if (!lista.length) return null;

  const comprovante = (item) => `https://wa.me/${whatsapp}?text=${encodeURIComponent(
    `Olá! Paguei a cobrança à parte "${item.descricao}" (${brl(item.valor)}) — restaurante ${sessao?.restauranteNome || ''}. Segue o comprovante:`)}`;
  const jaPaguei = (item) => {
    // abre ANTES de qualquer espera: o celular bloqueia janela aberta depois de um await
    window.open(comprovante(item), '_blank', 'noopener,noreferrer');
    supabase.rpc(item.impressora ? 'avisar_parcela_impressora' : 'avisar_cobranca_avulsa', { p_id: item.id, p_nome: sessao?.nome || null, ...(item.impressora ? { p_numero: item.numero } : {}) })
      .then(({ data, error }) => {
        if (error) { toast(`O aviso não foi registrado: ${error.message}`, 'aviso'); aoReler?.(); return; }
        setAvisadas(v => ({ ...v, [item.chave]: data || new Date().toISOString() }));
        toast('Aviso enviado. Mande o comprovante no WhatsApp.', 'sucesso');
      });
  };

  return (
    <section id="cobrancas" className="scroll-mt-40 bg-white border-2 border-polo-gold rounded-2xl p-5 mb-5 space-y-3">
      <div>
        <p className="font-bold text-polo-navy text-sm">Cobrança à parte</p>
        <p className="text-xs text-gray-600 mt-1">Combinada com a Aurum, fora do plano. Pague cada uma pelo Pix abaixo.</p>
      </div>
      {lista.map(item => (
        <div key={item.id} className="bg-polo-beige rounded-xl p-3 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm text-polo-navy min-w-0">{item.descricao}</p>
            <strong className="text-polo-navy flex-shrink-0">{brl(item.valor)}</strong>
          </div>
          {item.avisadoEm ? (
            <div className="space-y-2">
              <p className="text-xs text-gray-700">Pagamento avisado em {fmtData(isoLocal(new Date(item.avisadoEm)))}. A Aurum confere e tira daqui.</p>
              <a href={comprovante(item)} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center min-h-11 text-sm font-semibold text-polo-navy underline underline-offset-2">Mandar o comprovante</a>
            </div>
          ) : aberta === item.id ? (
            <div className="space-y-2">
              {qr && <img src={qr} alt="QR Code do Pix da cobrança à parte" className="w-48 h-48 mx-auto rounded-lg border border-gray-200" />}
              {brcode && (
                <Botao tamanho="sm" onClick={async () => {
                  try { await navigator.clipboard.writeText(brcode); toast('Código Pix copiado.', 'sucesso'); }
                  catch { toast('Não consegui copiar — segure o dedo no código.', 'erro'); }
                }}>Copiar código Pix</Botao>
              )}
              <Botao tamanho="sm" variante="secundario" onClick={() => jaPaguei(item)}>Já paguei</Botao>
            </div>
          ) : (
            <Botao tamanho="sm" variante="secundario" onClick={() => setAberta(item.id)}>Pagar esta cobrança</Botao>
          )}
        </div>
      ))}
    </section>
  );
}
