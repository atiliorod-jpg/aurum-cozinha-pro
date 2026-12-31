import { useEffect, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import Dialogo from '../components/Dialogo';
import Aviso from '../components/Aviso';
import Icon from '../components/Icons';
import { CampoNumerico } from '../components/ui/TecladoNumerico';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { useUI } from '../store/UIContext';
import { produtoAtivo, soEtiquetas as ehSoEtiquetas } from '../utils/produto';
import { fmtData, plural } from '../utils/formatters';
import { addDias } from '../utils/datas';
import { agoraConfiavel } from '../utils/semInternet';
import { baixarParte } from '../utils/parteDoApp';
import {
  somarPorItem, somarPorGrupo, somarPorMotivo, somarPorTurno, somarPorPessoa, totais, itensForaDaLista, fmtQtd, fmtSoma,
  fmtPeso, fmtPesoEUnid, resumoRegistro, mudancaDoRegistro, planilhaDoDesperdicio, motivosDaCasa, turnosDaCasa,
  conferirDescarte, relogioDeRecife, diaDeTrabalho, dosDiasDeTrabalho, problemaDoPeriodo, periodoDeAntes, nomeDeHoje, itemDaCorrecao,
  UNIDADES_NA_JANELA,
} from '../utils/desperdicio';
import {
  listarDescartes, corrigirDescarte, voltarDescarteOriginal, apagarDescarte, apagarDescartesDaTela,
} from '../lib/descartes';

// =====================================================================
//  RELATÓRIO DE DESPERDÍCIO (24/11/2026) — o do checklist do Magurō, na
//  Administração (decisão do dono: só aqui, com a senha). Soma por item, por
//  grupo, um por um e por motivo; imprimir e planilha; corrigir (fica marcado
//  "Corrigido" e guarda como a pessoa registrou), apagar um ou o período, e
//  os itens registrados fora da lista para cadastrar com um toque.
//  ⚠️ GRAMAS (M66): as somas juntam g e kg (abaixo de 1 kg aparecem em g);
//  o "Um por um" mostra como foi registrado. "Alterado na hora" é quem
//  registrou, logo depois, no aparelho; "Corrigido" é a Administração.
//  ⚠️ OS DIAS SÃO DE TRABALHO (22/12/2026): a casa fecha de madrugada, então de
//  00:00 até o primeiro turno ainda é o dia anterior — no período, nas somas, na
//  planilha, na impressão e no apagar. Só a data e a hora de cada linha são as
//  do relógio. A regra está em utils/desperdicio.js (diaDeTrabalho).
// =====================================================================
// `h`: o dia de trabalho de agora
const PERIODOS = [
  { id: 'hoje', rotulo: 'Hoje', de: (h) => h, ate: (h) => h },
  { id: 'ontem', rotulo: 'Ontem', de: (h) => addDias(h, -1), ate: (h) => addDias(h, -1) },
  { id: '7', rotulo: '7 dias', de: (h) => addDias(h, -6), ate: (h) => h },
  { id: 'mes', rotulo: 'Este mês', de: (h) => `${h.slice(0, 8)}01`, ate: (h) => h },
];
// ⚠️ POR TURNO E POR PESSOA (24/11/2026, pedido do dono): o turno e quem
// registrou já eram gravados; agora o relatório soma por eles
const VISOES = [
  { id: 'item', rotulo: 'Soma por item' },
  { id: 'grupo', rotulo: 'Por grupo' },
  { id: 'turno', rotulo: 'Por turno' },
  { id: 'pessoa', rotulo: 'Por pessoa' },
  { id: 'motivo', rotulo: 'Por motivo' },
  { id: 'lista', rotulo: 'Um por um' },
];
// ⚠️ celular de 360 px (31/12/2026): os quatro períodos numa linha e as datas em
// outra; eram quatro linhas de filtro antes do primeiro número
const botaoFiltro = (sel) => `min-h-11 px-2.5 sm:px-4 rounded-xl font-bold text-sm border-[3px]
  ${sel ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-polo-navy border-polo-navy/15'}`;

export default function RelatorioDesperdicio() {
  const { produtos, prefs } = useApp();
  const { sessao, impersonando, confirmacao } = useAuth();
  const { toast, confirm } = useUI();
  const navigate = useNavigate();
  const soEtiq = ehSoEtiquetas(produtoAtivo(sessao, impersonando));
  const onde = useMemo(() => ({ demo: !!sessao?.demo, restaurante: impersonando?.restauranteId || null }),
    [sessao?.demo, impersonando?.restauranteId]);

  // agora, com a hora conferida com o servidor e no fuso do banco
  const turnos = useMemo(() => turnosDaCasa(prefs), [prefs]);
  const agora = relogioDeRecife(agoraConfiavel(confirmacao?.desvioMs));
  const hojeDeTrabalho = diaDeTrabalho(agora, turnos);

  // { id } de um botão, ou { id: 'livre', de, ate } das datas escolhidas. As
  // datas do botão saem daqui a cada desenho: às 5h o "Hoje" já é o dia novo.
  const [periodo, setPeriodo] = useState({ id: 'hoje' });
  const botao = PERIODOS.find(p => p.id === periodo.id);
  const de = botao ? botao.de(hojeDeTrabalho) : periodo.de;
  const ate = botao ? botao.ate(hojeDeTrabalho) : periodo.ate;
  const problema = problemaDoPeriodo(de, ate);
  const [visao, setVisao] = useState('item');
  const [fora, setFora] = useState([]);
  const [recarga, setRecarga] = useState(0);
  const [corrigindo, setCorrigindo] = useState(null);
  const [apagando, setApagando] = useState(false);

  // ⚠️ A RESPOSTA FICA PRESA AO PERÍODO QUE A PEDIU (22/12/2026), como no
  // relatório de etiquetas: com a internet lenta, os 480 registros do mês
  // apareciam — e iam para a planilha — com o título de "Hoje".
  const chave = `${onde.demo}|${onde.restaurante}|${de}|${ate}`;
  const [resposta, setResposta] = useState({ chave: '', recarga: 0, linhas: [], erro: '' });
  useEffect(() => {
    if (problema) return undefined;
    let vivo = true;
    const fim = (linhas, erro) => { if (vivo) setResposta({ chave, recarga, linhas, erro }); };
    // um dia a mais: a madrugada seguinte ainda é do último dia
    listarDescartes(onde, de, addDias(ate, 1)).then(l => fim(l, ''), e => fim([], e.message));
    return () => { vivo = false; };
  }, [problema, onde, de, ate, chave, recarga]);
  const linhas = !problema && resposta.chave === chave ? resposta.linhas : null;
  const esperando = !problema && !linhas; // nada deste período na tela ainda
  // recarregar o MESMO período (depois de corrigir ou apagar) não esvazia a tela
  const carregando = esperando || (!problema && resposta.recarga !== recarga);
  const erro = problema || (linhas ? resposta.erro : '');

  // ⚠️ O TOTAL DO PERÍODO DE ANTES (31/12/2026): "13 kg" sozinho não diz se a
  // cozinha melhorou. É só um apoio: sem internet, ou sem registro nenhum lá
  // atrás, a linha não aparece e o relatório continua inteiro.
  const antes = problema ? null : periodoDeAntes(de, ate, periodo.id);
  const [deAntes, setDeAntes] = useState({ chave: '', linhas: [] });
  useEffect(() => {
    if (problema) return undefined;
    let vivo = true;
    const p = periodoDeAntes(de, ate, periodo.id);
    listarDescartes(onde, p.de, addDias(p.ate, 1))
      .then(l => { if (vivo) setDeAntes({ chave, linhas: l }); }).catch(() => {});
    return () => { vivo = false; };
  }, [problema, onde, de, ate, periodo.id, chave, recarga]);

  // os itens registrados fora da lista nos últimos 30 dias, para cadastrar
  useEffect(() => {
    let vivo = true;
    listarDescartes(onde, addDias(hojeDeTrabalho, -29), addDias(hojeDeTrabalho, 1))
      .then(l => { if (vivo) setFora(l); }).catch(() => {});
    return () => { vivo = false; };
  }, [onde, hojeDeTrabalho, recarga]);

  const regs = useMemo(() => dosDiasDeTrabalho(linhas, { de, ate }, turnos), [linhas, de, ate, turnos]);
  const porItem = useMemo(() => somarPorItem(regs, produtos), [regs, produtos]);
  const porGrupo = useMemo(() => somarPorGrupo(regs, produtos), [regs, produtos]);
  const porMotivo = useMemo(() => somarPorMotivo(regs), [regs]);
  const porTurno = useMemo(() => somarPorTurno(regs, turnos), [regs, turnos]);
  const porPessoa = useMemo(() => somarPorPessoa(regs), [regs]);
  const paraCadastrar = useMemo(() => itensForaDaLista(fora, produtos), [fora, produtos]);
  const t = totais(regs);
  const tAntes = antes && deAntes.chave === chave ? totais(dosDiasDeTrabalho(deAntes.linhas, antes, turnos)) : null;
  const mudaram = regs.filter(l => mudancaDoRegistro(l)).length;
  const periodoTxt = de === ate ? fmtData(de) : `${fmtData(de)} a ${fmtData(ate)}`;
  const podeMexer = !impersonando;

  const baixarPlanilha = async () => {
    try {
      const XLSX = await baixarParte(() => import('xlsx'), 'A planilha');
      const wb = XLSX.utils.book_new();
      for (const [nome, aba] of planilhaDoDesperdicio(regs, produtos, { de, ate }, turnos)) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aba), nome);
      }
      XLSX.writeFile(wb, `desperdicio_${de}_a_${ate}.xlsx`);
    } catch (e) { toast(e?.parte ? e.message : 'Não consegui gerar a planilha. Tente de novo.', 'erro'); }
  };
  const apagar = async (l) => {
    const ok = await confirm({ titulo: 'Apagar o registro?', mensagem: `${l.item_nome} · ${fmtQtd(l.quantidade, l.unidade)} · ${fmtData(l.dia)} ${l.hora}`, perigo: true, confirmar: 'Apagar' });
    if (!ok) return;
    try { await apagarDescarte(onde, l.id); toast('Registro apagado.', 'sucesso'); setRecarga(n => n + 1); }
    catch (e) { toast(e.message, 'erro'); }
  };
  // ⚠️ SAI EXATAMENTE O QUE ESTÁ NA TELA (22/12/2026): a lista mostrada vai
  // inteira para o apagar, e não as datas — ver apagarDescartesDaTela
  const apagarPeriodo = async () => {
    if (!regs.length || carregando || apagando) return;
    const um = regs.length === 1;
    const madrugada = regs.some(l => l.dia > ate) ? ', com a madrugada seguinte,' : '';
    const ok = await confirm({
      titulo: 'Apagar todos deste período?',
      mensagem: `${um ? 'O registro' : `Os ${regs.length} registros`} de ${periodoTxt}${madrugada} ${um ? 'some' : 'somem'} de vez do relatório e do banco. Não tem volta.`,
      perigo: true, confirmar: 'Apagar todos',
    });
    if (!ok) return;
    setApagando(true);
    const r = await apagarDescartesDaTela(onde, regs);
    setApagando(false);
    if (r.erro) toast(`Apagados: ${r.apagados} de ${regs.length}. ${r.erro}`, 'erro', { duracao: 10000 });
    else toast(`${plural(r.apagados, 'registro apagado', 'registros apagados')}.`, 'sucesso');
    setRecarga(n => n + 1);
  };

  return (
    <Layout title="Relatório de desperdício" {...(soEtiq ? { voltar: '/administracao' } : { area: 'admin' })}>
      <div className="space-y-4">
        {onde.demo && <Aviso tom="neutro">Demonstração: os dias anteriores são de exemplo. Toque em “7 dias” para ver.</Aviso>}
        {/* ⚠️ REDESIGN (26/11/2026): o período e as datas na mesma faixa (as datas
            à direita no computador); os quatro números lado a lado; as visões num
            controle segmentado; as somas com barras */}
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="Período">
            {PERIODOS.map(p => (
              <button key={p.id} type="button" onClick={() => setPeriodo({ id: p.id })} aria-pressed={periodo.id === p.id} className={botaoFiltro(periodo.id === p.id)}>{p.rotulo}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:items-center md:ml-auto">
            <label className="text-sm text-polo-tinta">De
              <input type="date" value={de} onChange={e => setPeriodo({ id: 'livre', de: e.target.value, ate })}
                className="block w-full sm:inline-block sm:w-auto sm:ml-2 min-h-11 rounded-xl border-2 border-polo-linha px-2 text-polo-navy" />
            </label>
            <label className="text-sm text-polo-tinta">até
              <input type="date" value={ate} onChange={e => setPeriodo({ id: 'livre', de, ate: e.target.value })}
                className="block w-full sm:inline-block sm:w-auto sm:ml-2 min-h-11 rounded-xl border-2 border-polo-linha px-2 text-polo-navy" />
            </label>
          </div>
        </div>

        {paraCadastrar.length > 0 && podeMexer && (
          <section className="rounded-2xl border-[3px] border-polo-gold bg-polo-beige p-4 space-y-2 print:hidden" aria-labelledby="fora-titulo">
            <h2 id="fora-titulo" className="font-titulo font-black text-base text-polo-navy uppercase">Registrados fora da lista</h2>
            <ul className="divide-y divide-polo-gold/30 bg-white rounded-xl border border-polo-gold/40">
              {paraCadastrar.map(g => (
                <li key={`${g.item}|${g.unidade}`} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-bold text-polo-navy break-words">{g.item}</span>
                    <span className="block text-xs text-gray-600">{g.vezes}× · {fmtSoma(g.total, g.unidade)} nos últimos 30 dias</span>
                  </span>
                  <button type="button" onClick={() => navigate(`/itens?novo=${encodeURIComponent(g.item)}&unidade=${g.unidade}`)}
                    className="min-h-11 px-3 rounded-xl bg-polo-navy text-polo-gold font-bold text-sm flex-shrink-0">Cadastrar</button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Resumo rotulo="Total descartado" valor={esperando ? '…' : fmtPeso(t.kg)} extra={t.unid ? `+ ${fmtQtd(t.unid, 'unid')}` : ''}
            nota={!esperando && tAntes?.registros ? `${antes.nome}: ${fmtPesoEUnid(tAntes.kg, tAntes.unid)}` : ''} />
          <Resumo rotulo="Registros" valor={esperando ? '…' : String(t.registros)} />
          <Resumo rotulo="Item que mais saiu" valor={esperando ? '…' : porItem[0]?.item || '—'} extra={porItem[0] ? fmtSoma(porItem[0].total, porItem[0].unidade) : ''} />
          <Resumo rotulo="Motivo mais comum" valor={esperando ? '…' : porMotivo[0]?.motivo || '—'} extra={porMotivo[0] ? fmtPesoEUnid(porMotivo[0].kg, porMotivo[0].unid) : ''} />
        </div>

        <div className="grid grid-cols-3 md:grid-cols-6 gap-1 p-1.5 bg-white border-2 border-polo-linha rounded-2xl print:hidden" role="group" aria-label="Como ver">
          {VISOES.map(v => (
            <button key={v.id} type="button" onClick={() => setVisao(v.id)} aria-pressed={visao === v.id}
              className={`min-h-11 px-1 rounded-xl text-sm font-bold leading-tight ${visao === v.id ? 'bg-polo-navy text-polo-gold' : 'text-polo-navy hover:bg-polo-beige'}`}>
              {v.rotulo}
            </button>
          ))}
        </div>

        <p className="hidden print:block text-polo-navy font-bold">
          Desperdício · {VISOES.find(v => v.id === visao)?.rotulo} · {periodoTxt} · {fmtPeso(t.kg)}{t.unid ? ` + ${fmtQtd(t.unid, 'unid')}` : ''}
        </p>
        {mudaram > 0 && (
          <Aviso tom="neutro">{mudaram === 1 ? '1 registro deste período mudou depois de feito' : `${mudaram} registros deste período mudaram depois de feitos`}{visao !== 'lista' ? ' (veja em “Um por um”).' : '.'}</Aviso>
        )}
        {erro && <Aviso tom="erro">{erro}</Aviso>}

        <ul className="bg-white rounded-2xl border-2 border-polo-linha divide-y divide-polo-linha/60">
          {esperando && <li className="p-4 text-sm text-gray-600">Carregando…</li>}
          {!esperando && !regs.length && !erro && <li className="p-4 text-sm text-gray-600">Nenhum descarte neste período.</li>}
          {visao === 'item' && porItem.map(g => (
            <LinhaComBarra key={`${g.item}|${g.unidade}`} rotulo={g.item} texto={fmtSoma(g.total, g.unidade)}
              fracao={g.total / (maximoDe(porItem.filter(x => x.unidade === g.unidade), x => x.total) || 1)}
              detalhe={`${g.vezes}× · ${g.motivos.map(m => `${m.motivo} (${fmtSoma(m.total, g.unidade)})`).join(' · ')}`} />
          ))}
          {visao === 'grupo' && porGrupo.map(g => (
            <LinhaComBarra key={`${g.grupo}|${g.unidade}`} rotulo={g.grupo} texto={fmtSoma(g.total, g.unidade)} vezes={g.vezes}
              fracao={g.total / (maximoDe(porGrupo.filter(x => x.unidade === g.unidade), x => x.total) || 1)} />
          ))}
          {visao === 'turno' && porTurno.map(t => (
            <LinhaComBarra key={t.turno} rotulo={t.turno} texto={fmtPesoEUnid(t.kg, t.unid)} vezes={t.vezes}
              fracao={fracaoPesoOuUnid(t, porTurno)} />
          ))}
          {visao === 'pessoa' && porPessoa.map(p => (
            <LinhaComBarra key={p.pessoa} rotulo={p.pessoa} texto={fmtPesoEUnid(p.kg, p.unid)} vezes={p.vezes}
              fracao={fracaoPesoOuUnid(p, porPessoa)} />
          ))}
          {visao === 'motivo' && porMotivo.map(m => (
            <LinhaComBarra key={m.motivo} rotulo={m.motivo} texto={fmtPesoEUnid(m.kg, m.unid)} vezes={m.vezes}
              fracao={fracaoPesoOuUnid(m, porMotivo)} />
          ))}
          {visao === 'lista' && regs.map(l => (
            <li key={l.id} className="px-4 py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-bold text-polo-navy break-words">
                  {l.item_nome} · <span className="font-black">{fmtQtd(l.quantidade, l.unidade)}</span>
                </p>
                <p className="text-xs text-gray-600 mt-0.5">
                  {fmtData(l.dia)} {l.hora} · {turnoDaLinha(l, turnos)} · {l.motivo}{l.responsavel ? ` · ${l.responsavel}` : ''}
                </p>
                {mudancaDoRegistro(l) && (
                  <p className="text-xs text-polo-navy mt-1">
                    <span className="inline-flex items-center gap-1 rounded-md bg-polo-gold/20 border border-polo-gold px-1.5 py-0.5 font-bold">
                      <Icon name="editar" size={12} />{mudancaDoRegistro(l)}
                    </span>
                    {l.original && <span className="block text-gray-600 mt-0.5">antes: {resumoRegistro(l.original)}</span>}
                  </p>
                )}
              </div>
              {podeMexer && (
                <div className="flex gap-1 flex-shrink-0 print:hidden">
                  <button type="button" onClick={() => setCorrigindo(l)} aria-label={`Corrigir o registro de ${l.item_nome}`}
                    className="w-11 h-11 rounded-xl text-polo-navy hover:bg-polo-navy/10 flex items-center justify-center"><Icon name="editar" size={20} /></button>
                  <button type="button" onClick={() => apagar(l)} aria-label={`Apagar o registro de ${l.item_nome}`}
                    className="w-11 h-11 rounded-xl text-red-700 hover:bg-red-50 flex items-center justify-center"><Icon name="apagar" size={20} /></button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" onClick={() => window.print()} disabled={carregando} className="min-h-11 px-4 rounded-xl border-2 border-polo-linha bg-white text-polo-navy font-bold text-sm inline-flex items-center gap-2 disabled:opacity-60">
            <Icon name="impressora" size={18} />Imprimir
          </button>
          <button type="button" onClick={baixarPlanilha} disabled={carregando || !regs.length} className="min-h-11 px-4 rounded-xl border-2 border-polo-linha bg-white text-polo-navy font-bold text-sm inline-flex items-center gap-2 disabled:opacity-60">
            <Icon name="relatorio" size={18} />Baixar planilha
          </button>
          {podeMexer && (esperando || regs.length > 0) && (
            <button type="button" onClick={apagarPeriodo} disabled={carregando || apagando} className="min-h-11 px-4 rounded-xl border-2 border-perigo/40 bg-white text-perigo font-bold text-sm inline-flex items-center gap-2 md:ml-auto disabled:opacity-60">
              <Icon name="apagar" size={18} />{apagando ? 'Apagando…' : 'Apagar todos deste período'}
            </button>
          )}
        </div>
      </div>
      {corrigindo && (
        <JanelaCorrigir registro={corrigindo} aoFechar={() => setCorrigindo(null)}
          aoSalvar={() => { setCorrigindo(null); setRecarga(n => n + 1); }} onde={onde} />
      )}
    </Layout>
  );
}

const Resumo = ({ rotulo, valor, extra, nota = '' }) => (
  <div className="rounded-2xl bg-white border-2 border-polo-linha p-3">
    <p className="text-xs font-bold uppercase tracking-wide text-polo-tinta">{rotulo}</p>
    <p className="text-xl font-black text-polo-navy leading-tight break-words">{valor}</p>
    {extra && <p className="text-xs text-polo-tinta">{extra}</p>}
    {nota && <p className="text-xs text-polo-tinta mt-1 first-letter:uppercase">{nota}</p>}
  </div>
);

// o turno na linha; o de depois da meia-noite diz de que noite ele é ("Noite de 20/12")
function turnoDaLinha(l, turnos) {
  if (!l.turno) return 'sem turno';
  const dia = diaDeTrabalho(l, turnos);
  return dia === l.dia ? l.turno : `${l.turno} de ${fmtData(dia).slice(0, 5)}`;
}

// ── as barras das somas (redesign, 26/11/2026) ─────────────────────────
const maximoDe = (lista, valor) => Math.max(0, ...lista.map(valor));
// turno e pessoa: a barra é pelo peso; sem peso nenhum no período, pelas unidades
function fracaoPesoOuUnid(x, lista) {
  const maxKg = maximoDe(lista, y => y.kg);
  if (maxKg > 0) return x.kg / maxKg;
  const maxUnid = maximoDe(lista, y => y.unid);
  return maxUnid > 0 ? x.unid / maxUnid : 0;
}
function LinhaComBarra({ rotulo, texto, fracao, vezes = 0, detalhe = '' }) {
  return (
    <li className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-bold text-polo-navy break-words">{rotulo}{vezes > 0 && <span className="text-xs font-normal text-polo-tinta"> · {vezes}×</span>}</span>
        <span className="font-black text-polo-navy whitespace-nowrap">{texto}</span>
      </div>
      <div className="mt-1.5 h-2.5 rounded-full bg-polo-beige overflow-hidden" aria-hidden="true">
        <div className="h-full rounded-full bg-polo-navy" style={{ width: `${Math.max(fracao > 0 ? 3 : 0, Math.min(1, fracao) * 100)}%` }} />
      </div>
      {detalhe && <p className="text-xs text-polo-tinta mt-1">{detalhe}</p>}
    </li>
  );
}

// Corrigir um registro feito errado: item, quantidade, unidade ou motivo.
// Data, hora, turno e responsável não mudam (o banco nem aceita).
function JanelaCorrigir({ registro, aoFechar, aoSalvar, onde }) {
  const { produtos, prefs } = useApp();
  const { toast } = useUI();
  const id = useId();
  // o nome de HOJE do item: corrigir só a quantidade não o desliga do cadastro
  const [nome, setNome] = useState(() => nomeDeHoje(registro, produtos));
  // ⚠️ peso como na balança, só kg e unid (24/11/2026): o registro em g abre em kg
  const [qtd, setQtd] = useState(String(registro.unidade === 'g' ? Number(registro.quantidade) / 1000 : registro.quantidade));
  const [unidade, setUnidade] = useState(registro.unidade === 'unid' ? 'unid' : 'kg');
  const [motivo, setMotivo] = useState(registro.motivo);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const ativos = produtos.filter(p => p.ativo);
  const motivos = motivosDaCasa(prefs);

  const salvar = async () => {
    const quantidade = Number(String(qtd).replace(',', '.')) || 0;
    try { conferirDescarte({ itemNome: nome, quantidade, unidade, motivo }); } catch (e) { setErro(e.message); return; }
    setSalvando(true);
    try {
      await corrigirDescarte(onde, { id: registro.id, ...itemDaCorrecao(registro, nome, produtos), quantidade, unidade, motivo: motivo.trim() });
      toast('Registro corrigido.', 'sucesso');
      aoSalvar();
    } catch (e) { setErro(e.message); setSalvando(false); }
  };
  const voltar = async () => {
    try { await voltarDescarteOriginal(onde, registro.id); toast('Voltou ao que foi registrado.', 'sucesso'); aoSalvar(); }
    catch (e) { setErro(e.message); }
  };

  return (
    <Dialogo aoFechar={aoFechar} titulo="Corrigir registro" forma="ficha" largura="lg" classeCaixa="space-y-4">
      <p className="text-sm text-gray-600">{fmtData(registro.dia)} {registro.hora} · {registro.turno || 'sem turno'} · {registro.responsavel || '—'}</p>
      <div>
        <label htmlFor={`${id}-item`} className="block text-xs font-bold uppercase text-gray-600 mb-1">Item</label>
        <input id={`${id}-item`} list={`${id}-itens`} value={nome} onChange={e => { setNome(e.target.value); setErro(''); }} maxLength={120}
          className="w-full min-h-12 rounded-xl border-[3px] border-polo-navy/15 px-3 text-base text-polo-navy" />
        <datalist id={`${id}-itens`}>{ativos.map(p => <option key={p.id} value={p.nome} />)}</datalist>
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
        <div>
          <p className="text-xs font-bold uppercase text-gray-600 mb-1">Quantidade</p>
          <CampoNumerico valor={qtd} aoMudar={(v) => { setQtd(v); setErro(''); }} rotulo="Quantidade" unidade={unidade}
            decimal={false} casasFixas={unidade === 'kg' ? 3 : 0}
            className="w-full min-h-12 rounded-xl border-[3px] border-polo-navy/15 px-3 text-xl font-extrabold text-polo-navy" />
        </div>
        <div className="flex gap-1.5" role="radiogroup" aria-label="Unidade">
          {UNIDADES_NA_JANELA.map(u => (
            <button key={u} type="button" role="radio" aria-checked={unidade === u} onClick={() => setUnidade(u)}
              className={`min-h-12 min-w-11 px-3 rounded-xl font-bold border-[3px] ${unidade === u ? 'bg-polo-navy border-polo-navy text-polo-gold' : 'bg-white border-polo-navy/15 text-polo-navy'}`}>{u}</button>
          ))}
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-motivo`} className="block text-xs font-bold uppercase text-gray-600 mb-1">Motivo</label>
        <input id={`${id}-motivo`} list={`${id}-motivos`} value={motivo} onChange={e => { setMotivo(e.target.value); setErro(''); }} maxLength={300}
          className="w-full min-h-12 rounded-xl border-[3px] border-polo-navy/15 px-3 text-base text-polo-navy" />
        <datalist id={`${id}-motivos`}>{motivos.map(m => <option key={m} value={m} />)}</datalist>
      </div>
      {erro && <p role="alert" className="text-sm font-bold text-red-700">{erro}</p>}
      <div className="flex flex-wrap gap-2">
        {registro.original && (
          <button type="button" onClick={voltar} className="min-h-12 px-4 rounded-xl border-[3px] border-polo-navy/15 bg-white text-polo-navy font-bold">Voltar ao original</button>
        )}
        <button type="button" onClick={salvar} disabled={salvando} className="flex-1 min-h-12 rounded-xl bg-polo-navy text-polo-gold font-bold disabled:opacity-80">
          {salvando ? 'Salvando…' : 'Salvar correção'}
        </button>
      </div>
    </Dialogo>
  );
}
