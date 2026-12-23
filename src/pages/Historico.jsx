import { useState } from 'react';
import Filtros from '../components/ui/Filtros';
import Vazio from '../components/ui/Vazio';
import Layout from '../components/Layout';
import Icon from '../components/Icons';
import { useApp } from '../store/AppContext';
import { prazosDoProduto } from '../utils/armazenamento';
import { useAuth } from '../store/AuthContext';
import { useUI } from '../store/UIContext';
import { fmtData, fmtNum, hoje } from '../utils/formatters';
import { etiquetaDoRegistro, itemDaReimpressao } from '../utils/etiquetas';
import { nomeProduto } from '../utils/calculos';
import { rotuloMotivo } from '../data/produtos';
import { pode } from '../utils/permissoes';
import { casaBusca } from '../utils/busca';

export default function Historico() {
  const {
    produtos, compras, entradas, saidas, aparas, desperdicio, ajustes, recebimentos, locais, etiquetasImpressas,
    removeCompra, removeEntrada, removeSaida, removeApara, removeDesperdicio, removeAjuste,
    restaurarRegistro, permissoes } = useApp();
  const { sessao } = useAuth();
  const podeRemover = pode(sessao, permissoes, 'removerRegistros');
  const { toast, confirm, abrirEtiquetas } = useUI();
  const destNome = (v) => v === 'producao' ? 'Uso Interno' : (locais.find(l => l.id === v)?.nome || v);
  const [filtro, setFiltro] = useState('todas');
  const [busca, setBusca] = useState('');

  const nome = (id) => nomeProduto(produtos, id);
  const itensTxt = (r) => (r.itens || []).map(i => `${fmtNum(i.quantidade)} ${nome(i.produtoId)}`).join(', ');

  // Remover uma produção: devolve ingredientes primeiro (saída), depois remove o produto final (entrada)
  // Ordem importa: se houver falha parcial, é melhor ter ingredientes em estoque do que produto fantasma
  const removerProducao = (entrada) => {
    const saidaPar = saidas.find(s => s.producaoId === entrada.producaoId);
    if (saidaPar) removeSaida(saidaPar.id);
    removeEntrada(entrada.id);
    return { producao: true, entrada, saida: saidaPar || null };
  };

  // Monta a lista unificada
  const eventos = [
    ...compras.map(r => ({ id: r.id, grupo: 'compras', icon: 'compras', cor: 'text-blue-700', r,
      resumo: `${fmtNum(r.quantidade)} ${r.unidade} de ${r.item}${r.fornecedor ? ` · ${r.fornecedor}` : ''}`,
      remover: () => { removeCompra(r.id); return { tipo: 'compra', reg: r }; } })),
    ...entradas.filter(e => !e.producaoId).map(r => ({ id: r.id, grupo: 'entradas', icon: 'entradas', cor: 'text-green-700', r,
      resumo: itensTxt(r), remover: () => { removeEntrada(r.id); return { tipo: 'entrada', reg: r }; } })),
    ...entradas.filter(e => e.producaoId).map(r => ({ id: r.id, grupo: 'producao', icon: 'producao', cor: 'text-amber-700', r,
      resumo: itensTxt(r) + ((r.monitorados || []).length ? ` · monitorado: ${r.monitorados.map(m => `${fmtNum(m.quantidade)} ${m.nome}`).join(', ')}` : ''),
      remover: () => removerProducao(r) })),
    ...saidas.filter(s => s.destino !== 'producao').map(r => ({ id: r.id, grupo: 'saidas', icon: 'saidas', cor: 'text-red-700', r,
      resumo: `${itensTxt(r)} → ${destNome(r.destino)}`, remover: () => { removeSaida(r.id); return { tipo: 'saida', reg: r }; } })),
    // Saída interna ÓRFÃ (produção incompleta): a entrada do produto final não
    // existe — precisa aparecer aqui para o operador remover/desfazer o consumo
    ...saidas.filter(s => s.destino === 'producao' && s.producaoId &&
        !entradas.some(e => e.producaoId === s.producaoId))
      .map(r => ({ id: r.id, grupo: 'producao', icon: 'alerta', cor: 'text-red-700', r,
        resumo: `Produção incompleta — o item produzido não entrou. Remova e registre de novo: ${itensTxt(r)}`,
        remover: () => { removeSaida(r.id); return { tipo: 'saida', reg: r }; } })),
    ...aparas.map(r => ({ id: r.id, grupo: 'correcoes', icon: 'faca', cor: 'text-teal-700', r,
      resumo: `${fmtNum(r.quantidade)} ${r.unidade} de ${r.item} → ${r.destinoOutro || r.destino}`,
      remover: () => { removeApara(r.id); return { tipo: 'apara', reg: r }; } })),
    ...desperdicio.map(r => ({ id: r.id, grupo: 'correcoes', icon: 'perda', cor: 'text-gray-700', r,
      resumo: `${fmtNum(r.quantidade)} ${r.unidade} de ${r.item} (${rotuloMotivo(r.motivo, r.motivoOutro)}${r.origem === 'estoque' ? ' · saiu do estoque' : ''})`,
      remover: () => { removeDesperdicio(r.id); return { tipo: 'perda', reg: r }; } })),
    // Contagem física faltava aqui — e é o lançamento que MAIS muda o saldo
    // (sobrepõe o calculado). Quem procurava "por que o estoque mudou" não
    // encontrava a resposta na tela que promete mostrar tudo.
    // ⚠️ Na Finalização a contagem é o FECHAMENTO DE TURNO: um lançamento com
    // vários itens[] (a sobra de cada um). Lido como contagem de um item só,
    // aparecia "contagem física: undefined → undefined".
    ...ajustes.map(r => ({ id: r.id, grupo: 'correcoes', icon: 'contagem', cor: 'text-indigo-700', r,
      resumo: Array.isArray(r.itens) && r.itens.length
        ? `fechamento de turno${r.turno ? ` (${r.turno})` : ''} · sobra: ${r.itens.map(i => `${fmtNum(i.quantidade)} ${nome(i.produtoId)}`).join(', ')}`
        : `contagem física: ${nome(r.produtoId)} → ${fmtNum(r.quantidade)}`,
      remover: () => { removeAjuste(r.id); return { tipo: 'ajuste', reg: r }; } })),
    // Recebimento da Produção. Sem isto o Histórico da Finalização ficava
    // quase vazio, justamente onde receber é quase tudo o que acontece.
    // NÃO tem `remover`: a linha pertence à saída da Produção — apagar aqui
    // apagaria o lançamento do outro estoque pelas costas de quem o fez.
    ...recebimentos.map(r => ({ id: r.id, grupo: 'recebimentos', icon: 'caixa', cor: 'text-emerald-700', r,
      resumo: `recebido da produção: ${itensTxt(r)}` })),
  ];

  // Trocar de estoque pode fazer o grupo filtrado deixar de existir (ex.: sair
  // da Finalização com "Recebidos" ativo). Sem isto a tela ficava vazia e o
  // chip correspondente já não estava lá para desmarcar.
  const filtroAtivo = (filtro === 'todas' || eventos.some(e => e.grupo === filtro)) ? filtro : 'todas';
  const filtrados = eventos
    .filter(e => filtroAtivo === 'todas' || e.grupo === filtroAtivo)
    .filter(e => casaBusca(busca, e.resumo, e.r.responsavel))
    .sort((a, b) => (b.r.ts || 0) - (a.r.ts || 0));

  // Chip só aparece quando existe evento daquele grupo — senão a Finalização
  // mostraria "Compras" e "Produção" vazios, e a Produção mostraria
  // "Recebidos", que nunca tem nada.
  const TODOS_CHIPS = [
    ['todas', 'Tudo'], ['entradas', 'Entradas'], ['saidas', 'Saídas'],
    ['recebimentos', 'Recebidos'],
    ['producao', 'Produção'], ['compras', 'Compras'], ['correcoes', 'Correções'],
  ];
  const CHIPS = TODOS_CHIPS.filter(([v]) => v === 'todas' || eventos.some(e => e.grupo === v));

  // ⚠️ ETIQUETA SÓ DOS LANÇAMENTOS DE HOJE (22/12/2026): a regra do dono para a
  // tela Reimprimir (24/11/2026) vale aqui também. A de outro dia não se repete.
  const hj = hoje();
  const daEtiqueta = (ev) => (ev.grupo === 'entradas' || ev.grupo === 'producao')
    && ev.r.data === hj && (ev.r.itens || []).length > 0;

  // As etiquetas de uma entrada/produção, com os dados reais do registro
  const reimprimirEtiquetas = (ev) => {
    const r = ev.r;
    abrirEtiquetas((r.itens || []).map(item => {
      const p = produtos.find(x => x.id === item.produtoId);
      // ⚠️ SE A ETIQUETA DESTE LANÇAMENTO JÁ SAIU, É ELA DE NOVO (22/12/2026):
      // mesmo código, marcada como reimpressão. Com código novo, repor a que
      // borrou criava um segundo pote em Validades, e o primeiro nunca recebia
      // baixa. Sem etiqueta ainda, o papel é o primeiro: não é `reimpressao`.
      const jaSaiu = etiquetaDoRegistro(r, item, etiquetasImpressas);
      return {
        ...(jaSaiu ? itemDaReimpressao(jaSaiu, p) : {
          produtoId: item.produtoId,
          nome: p?.nome || item.produtoId,
          tipoData: 'fabricacao',
          dataFabricacao: r.data,
          // ⚠️ A HORA DO LANÇAMENTO, não a de agora: sem ela, a etiqueta tirada
          // às 15:00 de um molho das 10:00 dava 5 horas a mais de vida ao pote
          horaOriginal: r.hora || '',
          armazenamento: r.armazenamento || null,
          prazos: prazosDoProduto(p),
          validade: item.validade || null,
          validadeHora: item.validadeHora || '',
          quantidade: 1,
        }),
        // a data veio do estoque: a janela avisa se a etiqueta sair diferente
        origemRegistro: true,
        // ⚠️ assina quem lançou o registro original, sem pedir senha (escolha
        // do dono), também na que se repete
        responsavel: r.responsavel || jaSaiu?.responsavel || '',
        assinaturaOriginal: true,
      };
    }));
  };

  const handleRemover = async (ev) => {
    const ok = await confirm({ titulo: 'Remover registro', mensagem: 'Remover este lançamento? O estoque será recalculado.', perigo: true, confirmar: 'Remover' });
    if (!ok) return;
    const undo = ev.remover();
    if (undo?.producao) {
      toast(
        undo.saida ? 'Produção removida (item produzido e ingredientes).' : 'Produção removida (ingredientes não encontrados — só o item produzido foi retirado).',
        'sucesso',
        { acao: { label: 'Desfazer', onClick: () => {
          restaurarRegistro('entrada', undo.entrada);
          if (undo.saida) restaurarRegistro('saida', undo.saida);
        } } },
      );
    } else if (undo) {
      toast('Registro removido.', 'sucesso', { acao: { label: 'Desfazer', onClick: () => restaurarRegistro(undo.tipo, undo.reg) } });
    }
  };

  return (
    <Layout title="Histórico">
      <input aria-label="Buscar por item ou responsável" type="text" value={busca} onChange={e => setBusca(e.target.value)}
        placeholder="Buscar por item ou responsável..."
        className="busca-grande mb-3" />

      <Filtros rotulo="Tipo de lançamento" todos={null} opcoes={CHIPS} valor={filtroAtivo} aoTrocar={setFiltro} className="mb-3" />

      {filtrados.length === 0 && <Vazio texto="Nenhum lançamento por aqui ainda." />}

      <div className="space-y-2">
        {filtrados.map(ev => (
          <div key={ev.grupo + ev.id} className="bg-white rounded-xl p-3 flex items-start gap-3">
            <span className="flex-shrink-0 mt-0.5" aria-hidden="true"><Icon name={ev.icon} size={20} /></span>
            <div className="flex-1 min-w-0">
              <div className={`text-sm font-medium ${ev.cor} break-words`}>{ev.resumo}</div>
              <div className="text-xs text-gray-600">
                {fmtData(ev.r.data)}{ev.r.hora ? ` • ${ev.r.hora}` : ''}{ev.r.responsavel ? ` • ${ev.r.responsavel}` : ''}
              </div>
              {ev.r.obs && <div className="text-xs text-gray-600 italic mt-0.5">{ev.r.obs}</div>}
            </div>
            {/* ⚠️ Alvos de 44 px e separados. Eram dois botões de ~24 px colados:
                errar aqui remove um lançamento no lugar de reimprimir a etiqueta
                dele — o toque errado mais caro do app. */}
            <div className="flex items-center gap-2 flex-shrink-0">
              {daEtiqueta(ev) && (
                <button onClick={() => reimprimirEtiquetas(ev)} aria-label="Reimprimir etiquetas deste registro"
                  className="w-12 h-12 flex items-center justify-center rounded-xl bg-polo-beige text-polo-navy flex-shrink-0"><Icon name="etiqueta" size={20} /></button>
              )}
              {podeRemover && ev.remover && (
                <button onClick={() => handleRemover(ev)}
                  className="min-h-12 px-3 rounded-xl text-sm font-semibold text-red-700 bg-red-50 border border-red-200 flex-shrink-0">Remover</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </Layout>
  );
}
