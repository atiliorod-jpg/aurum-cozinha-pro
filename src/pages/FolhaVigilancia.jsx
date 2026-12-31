import { useEffect, useMemo, useState } from 'react';
import Layout from '../components/Layout';
import Aviso from '../components/Aviso';
import Botao from '../components/Botao';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { supabase } from '../lib/supabase';
import { buscarTodasPorId } from '../lib/paginar';
import { listarDescartes } from '../lib/descartes';
import { hoje, fmtData, plural } from '../utils/formatters';
import { produtoAtivo, soEtiquetas as ehSoEtiquetas } from '../utils/produto';
import { listarArmazenamentos } from '../utils/armazenamento';
import { listarEstados } from '../utils/metodos';
import { temUnidadesExtras, opcoesDeUnidade, dadosDaEtiqueta } from '../utils/unidades';
import { linhaParaEtiqueta } from '../utils/etiquetasLinhas';
import { fmtQtd } from '../utils/desperdicio';
import { formatarCNPJ } from '../utils/documentos';
import { etiquetasDeExemplo } from '../data/demoExemplos';
import { PERIODOS, periodoDoRelatorio } from '../utils/relatorioEtiquetas';
import { linhasDaFolha, periodoDaFolha, cozinhasDaUnidade, prazosParaAParede, MAX_DIAS_DA_FOLHA } from '../utils/folhaVigilancia';

// na tela vai uma amostra; no papel, tudo
const NA_TELA = 20;
const PILULA = (ligada) => `min-h-12 px-3 rounded-full text-sm font-bold border
  ${ligada ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-polo-navy border-gray-200'}`;

function Tabela({ titulo, colunas, linhas, vazio }) {
  return (
    <section className="hidden print:block mt-4">
      <h2 className="text-sm font-bold text-polo-navy mb-1">{titulo}</h2>
      {linhas.length === 0 ? <p className="text-xs">{vazio}</p> : (
        <table className="w-full text-[10px] leading-tight border-collapse">
          {/* o cabeçalho se repete em cada página impressa */}
          <thead><tr>{colunas.map(c => <th key={c} scope="col" className="text-left border-b-2 border-gray-700 py-1 pr-2">{c}</th>)}</tr></thead>
          <tbody>
            {linhas.map(l => (
              <tr key={l.chave} className="break-inside-avoid">
                {l.celulas.map((c, i) => <td key={colunas[i]} className="border-b border-gray-300 py-1 pr-2 align-top">{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A folha da parede: os prazos da casa, por grupo, em duas colunas e letra que se lê em pé. */
function PrazosNoPapel({ grupos }) {
  return (
    <div className="hidden print:block mt-4 columns-2 gap-6 text-[12px] leading-snug">
      {grupos.map(g => (
        <section key={g.nome} className="mb-3">
          <h2 className="text-sm font-bold text-polo-navy border-b-2 border-gray-700 break-after-avoid">{g.nome}</h2>
          {g.itens.map(i => (
            <p key={i.id} className="border-b border-gray-300 py-1 break-inside-avoid">
              <strong>{i.nome}</strong>{i.aberto ? ' (aberto)' : ''}<br />{i.prazos.join(' · ')}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}

/**
 * Folha para a vigilância: o controle de validade de um período, para mostrar
 * ao fiscal ou salvar em PDF ("Imprimir" → "Salvar como PDF"). As regras das
 * linhas estão em utils/folhaVigilancia.js.
 */
export default function FolhaVigilancia() {
  const { rid, prefs, produtos, categorias, unidades, unidadeAtual, unidadeFixa, estoques, etiquetasImpressas } = useApp();
  const { sessao, impersonando } = useAuth();
  const soEtiq = ehSoEtiquetas(produtoAtivo(sessao, impersonando));
  const demo = !rid || rid === 'demo';
  const emSuporte = !!impersonando;
  const nomeConta = impersonando?.restauranteNome || sessao?.restauranteNome || '';
  const hj = hoje();

  // 'etiquetas' (o que saiu num período) ou 'prazos' (a folha da parede)
  const [folha, setFolha] = useState('etiquetas');
  const daParede = folha === 'prazos';
  const parede = useMemo(() => prazosParaAParede(produtos, {
    armazenamentos: listarArmazenamentos(prefs), estados: listarEstados(prefs), categorias,
  }), [produtos, prefs, categorias]);
  const itensNaParede = parede.grupos.reduce((s, g) => s + g.itens.length, 0);

  const [tipo, setTipo] = useState('30dias');
  const [de, setDe] = useState(() => `${hoje().slice(0, 8)}01`);
  const [ate, setAte] = useState(() => hoje());
  const periodo = useMemo(() => periodoDaFolha(periodoDoRelatorio(tipo, hj, de, ate)), [tipo, hj, de, ate]);

  // ⚠️ UMA CASA POR FOLHA: o fiscal visita um CNPJ, e o cabeçalho leva o dele.
  const comUnidades = !unidadeFixa && temUnidadesExtras(unidades);
  const [casa, setCasa] = useState(() => unidadeFixa?.id || unidadeAtual?.id || null);
  const unidade = (unidades || []).find(u => u.id === casa) || null;
  const { nome, estabelecimento: est } = dadosDaEtiqueta({
    unidade, estoque: null, nomeConta, cnpjConta: impersonando ? '' : sessao?.cnpj, estabelecimentoConta: prefs?.estabelecimento,
  });

  const [tentativa, setTentativa] = useState(0);
  const chave = `${rid}|${periodo.de}|${periodo.ate}|${tentativa}`;
  const [resposta, setResposta] = useState({ chave: '' });
  useEffect(() => {
    let vivo = true;
    const etiquetas = demo ? Promise.resolve(null)
      : buscarTodasPorId(() => supabase.from('etiquetas').select('id, cozinha, status, baixadas, dados, impresso_em')
        .eq('restaurante_id', rid).is('apagada_em', null).gte('impresso_em', periodo.de).lte('impresso_em', periodo.ate))
        .then(({ data, error }) => { if (error) throw error; return data; });
    // o registro de desperdício é do Aurum Etiquetas; no Pro a perda está no Relatório
    const perdas = soEtiq ? listarDescartes({ demo, restaurante: emSuporte ? rid : null }, periodo.de, periodo.ate) : Promise.resolve([]);
    Promise.all([etiquetas, perdas]).then(
      ([linhas, descartes]) => { if (vivo) setResposta({ chave, linhas, descartes }); },
      () => { if (vivo) setResposta({ chave, erro: true }); });
    return () => { vivo = false; };
  }, [chave, demo, rid, periodo.de, periodo.ate, soEtiq, emSuporte]);

  const carregando = resposta.chave !== chave;
  const linhas = useMemo(() => {
    const doPeriodo = demo
      ? [...etiquetasDeExemplo(hj, produtos), ...(etiquetasImpressas || [])].filter(e => e.impressoEm >= periodo.de && e.impressoEm <= periodo.ate)
      : (resposta.linhas || []);
    const cozinhas = cozinhasDaUnidade(estoques, casa);
    return linhasDaFolha(doPeriodo
      .filter(l => demo || !temUnidadesExtras(unidades) || cozinhas.has(l.cozinha))
      .map(l => (demo ? l : linhaParaEtiqueta(l))), listarArmazenamentos(prefs));
  }, [demo, hj, produtos, etiquetasImpressas, resposta.linhas, periodo, estoques, casa, unidades, prefs]);
  const descartes = useMemo(() => [...(resposta.descartes || [])].sort((a, b) => String(a.quando).localeCompare(String(b.quando))), [resposta.descartes]);

  const quando = `${fmtData(periodo.de)} a ${fmtData(periodo.ate)}`;
  const embalagens = linhas.reduce((s, l) => s + l.copias, 0);
  const endereco = [est?.endereco, est?.cidade, est?.cep].filter(Boolean).join(' · ');

  return (
    <Layout title="Folha para a vigilância" {...(soEtiq ? { voltar: '/administracao' } : { area: 'admin' })}>
      <div className="relatorio-print-cabecalho">
        <p className="text-lg font-bold text-polo-navy">{daParede ? 'Prazos de validade da casa' : 'Controle de etiquetas e validades'}{demo ? ' (EXEMPLO)' : ''}</p>
        <p className="text-sm font-bold">{nome || nomeConta}</p>
        <p className="text-xs">{[est?.cnpj && `CNPJ ${formatarCNPJ(est.cnpj)}`, endereco].filter(Boolean).join(' · ')}</p>
        {daParede
          ? <p className="text-xs">{[...parede.faixas, `emitida em ${fmtData(hj)}`].join(' · ')}</p>
          : <p className="text-xs">Período: {quando} · {plural(embalagens, 'etiqueta', 'etiquetas')} · emitida em {fmtData(hj)}</p>}
      </div>

      <div className="flex flex-wrap gap-2 mb-4 print:hidden" role="group" aria-label="Qual folha">
        {[['etiquetas', 'Etiquetas do período'], ['prazos', 'Prazos para a parede']].map(([id, rotulo]) => (
          <button key={id} type="button" onClick={() => setFolha(id)} aria-pressed={folha === id} className={PILULA(folha === id)}>{rotulo}</button>
        ))}
      </div>

      {daParede && (<>
        <div className="space-y-4 print:hidden">
          <p className="text-sm text-polo-tinta">
            Os prazos dos seus itens, para deixar fixados onde a equipe cola a etiqueta. No Recife, a norma pede isso (SESAU 1/2017, art. 118).
          </p>
          {itensNaParede > 0 ? (<>
            <p className="text-sm font-bold text-polo-navy">{plural(itensNaParede, 'item com prazo', 'itens com prazo')}</p>
            <Botao onClick={() => window.print()}>Imprimir ou salvar em PDF</Botao>
          </>) : <Aviso tom="neutro">Nenhum item com prazo ainda. Cadastre em Meus itens.</Aviso>}
          {parede.semPrazo.length > 0 && (
            <Aviso tom="atencao">
              {plural(parede.semPrazo.length, 'item sem prazo fica', 'itens sem prazo ficam')} fora da folha: {parede.semPrazo.slice(0, 5).join(', ')}{parede.semPrazo.length > 5 ? ` e mais ${parede.semPrazo.length - 5}` : ''}.
            </Aviso>
          )}
          {parede.grupos.map(g => (
            <section key={g.nome} className="bg-white border border-gray-200 rounded-xl p-3">
              <h2 className="text-sm font-bold text-polo-navy">{g.nome}</h2>
              <ul>
                {g.itens.map(i => (
                  <li key={i.id} className="py-2 border-t border-gray-200 first:border-t-0 text-sm">
                    <span className="font-semibold text-gray-800">{i.nome}{i.aberto ? ' (aberto)' : ''}</span>
                    <span className="block text-xs text-gray-600">{i.prazos.join(' · ')}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <PrazosNoPapel grupos={parede.grupos} />
        <p className="hidden print:block mt-6 text-xs">O prazo conta do preparo; no item “aberto”, conta do dia em que abriu.</p>
        <p className="hidden print:block mt-8 text-xs">Responsável pelos prazos: ______________________________________</p>
      </>)}

      {!daParede && <div className="space-y-4 print:hidden">
        <p className="text-sm text-polo-tinta">
          Uma linha para cada etiqueta impressa, com preparo, validade, conservação e responsável. Mostre ao fiscal ou salve em PDF.
        </p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Período da folha">
          {PERIODOS.map(p => (
            <button key={p.id} type="button" onClick={() => setTipo(p.id)} aria-pressed={tipo === p.id} className={PILULA(tipo === p.id)}>{p.rotulo}</button>
          ))}
        </div>
        {tipo === 'datas' && (
          <div className="grid grid-cols-2 gap-2">
            {[['De', de, setDe], ['Até', ate, setAte]].map(([r, v, mudar]) => (
              <label key={r} className="text-xs font-semibold text-gray-600">
                {r}
                <input type="date" value={v} max={hj} onChange={e => mudar(e.target.value)}
                  className="mt-1 w-full min-h-11 border border-gray-200 rounded-xl px-3 text-sm text-gray-800" />
              </label>
            ))}
          </div>
        )}
        {demo && <Aviso tom="neutro">Demonstração: os dias anteriores são de exemplo.</Aviso>}
        {periodo.cortou && <Aviso tom="atencao">A folha leva até {MAX_DIAS_DA_FOLHA} dias. Ficou de {quando}.</Aviso>}
        {comUnidades && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Casa da folha">
            {opcoesDeUnidade(unidades, nomeConta).map(u => (
              <button key={u.id ?? 'principal'} type="button" onClick={() => setCasa(u.id)} aria-pressed={casa === u.id} className={PILULA(casa === u.id)}>{u.nome}</button>
            ))}
          </div>
        )}

        {carregando ? <Aviso tom="neutro">Carregando…</Aviso> : resposta.erro ? (
          <div className="space-y-2">
            <Aviso tom="atencao">Não consegui carregar. A folha precisa de internet.</Aviso>
            <Botao variante="secundario" tamanho="sm" largura="auto" onClick={() => setTentativa(t => t + 1)}>Tentar de novo</Botao>
          </div>
        ) : (<>
          <p className="text-sm font-bold text-polo-navy">
            {quando}: {plural(embalagens, 'etiqueta', 'etiquetas')}{soEtiq ? ` e ${plural(descartes.length, 'registro de desperdício', 'registros de desperdício')}` : ''}
          </p>
          {(linhas.length > 0 || descartes.length > 0) && (
            <Botao onClick={() => window.print()}>Imprimir ou salvar em PDF</Botao>
          )}
          {!(est?.cnpj && est?.endereco) && (
            <Aviso tom="neutro">O cabeçalho sai sem {!est?.cnpj ? 'o CNPJ' : 'o endereço'}. Preencha em Administração → A casa.</Aviso>
          )}
          <ul className="space-y-2">
            {linhas.slice(-NA_TELA).reverse().map(l => (
              <li key={l.id} className="bg-white border border-gray-200 rounded-xl p-3 text-sm">
                <p className="font-bold text-polo-navy">{l.item}{l.copias > 1 ? ` (${l.copias} etiquetas)` : ''}</p>
                <p className="text-xs text-gray-600">{l.conservacao} · {l.aberto ? 'aberto em' : 'preparo em'} {l.feito}</p>
                <p className="text-xs text-gray-600">Validade: {l.validade} · Resp.: {l.responsavel}</p>
              </li>
            ))}
          </ul>
          {linhas.length > NA_TELA && <p className="text-xs text-gray-600">Aqui, as {NA_TELA} mais novas. No papel saem todas.</p>}
        </>)}
      </div>}

      {!daParede && !carregando && !resposta.erro && (<>
        <Tabela titulo="Etiquetas" vazio="Nenhuma etiqueta neste período."
          colunas={['Item', 'Conservação', 'Preparo ou abertura', 'Validade', 'Lote', 'Responsável', 'Etiquetas']}
          linhas={linhas.map(l => ({ chave: l.id, celulas: [l.item, l.conservacao, `${l.feito}${l.aberto ? ' (aberto)' : ''}`, l.validade, l.lote, l.responsavel, l.copias] }))} />
        {soEtiq && (
          <Tabela titulo={`Desperdício e descarte${temUnidadesExtras(unidades) ? ' (todas as unidades)' : ''}`} vazio="Nenhum registro neste período."
            colunas={['Dia', 'Item', 'Quantidade', 'Motivo', 'Responsável']}
            linhas={descartes.map(d => ({ chave: d.id, celulas: [`${fmtData(d.dia)} ${d.hora || ''}`, d.item_nome, fmtQtd(d.quantidade, d.unidade), d.motivo, d.responsavel || '—'] }))} />
        )}
        <p className="hidden print:block mt-10 text-xs">Responsável pelo estabelecimento: ______________________________________</p>
      </>)}
    </Layout>
  );
}
