import { useState } from 'react';
import { useApp } from '../store/AppContext';
import { useUI } from '../store/UIContext';
import { hoje, fmtHora, fmtData, fmtNum } from '../utils/formatters';
import { useAgora } from '../lib/useAgora';
import { temRecurso } from '../utils/modulos';
import {
  acoesDaCozinha, ROTULO_ACAO, embalagensRestantes, proximaEmbalagem, quantidadeDaEmbalagem,
  validadeDaEmbalagem, deOutraCozinha, codigoLegivel,
} from '../utils/baixaEtiqueta';
import { MOTIVOS_DESPERDICIO } from '../data/produtos';
import QuemRegistra from './QuemRegistra';
import { useQuemRegistra, AVISO_FALTA_QUEM } from '../store/OperadorContext';
import Botao from './Botao';
import Aviso from './Aviso';

// =====================================================================
//  A folha "Dar baixa" de UMA etiqueta (M59, 30/09/2026)
//
//  A mesma para as três portas: o QR lido pela câmera do app, o QR aberto
//  pela câmera comum do celular (/q/código) e a lista de Validades. Uma
//  regra só de botões, quantidade e travas — as três não podem divergir.
// =====================================================================

const MOTIVOS_RAPIDOS = ['V', 'A', 'S', 'O'];

export default function BaixaEtiqueta({ etq, onFeito, acaoInicial = null }) {
  const { produtos, modulo, destinosDeSaida: locais, prefs, setPref, baixarEtiqueta, estoques, setModulo } = useApp();
  const { confirm, toast } = useUI();
  const produto = etq.produtoId ? produtos.find(p => p.id === etq.produtoId) : null;
  const restantes = embalagensRestantes(etq);
  const prox = proximaEmbalagem(etq);
  // a hora anda com a folha aberta: o pote de 2 h pode vencer enquanto se confere
  const { dia, hora } = useAgora();
  const val = validadeDaEmbalagem(etq, dia, hora);
  const outra = deOutraCozinha(etq, modulo);
  const nomeCozinha = (estoques || []).find(e => e.id === etq.cozinha)?.nome || 'outra cozinha';
  // etiqueta avulsa (sem item do estoque) só pode ser marcada como usada
  const acoes = acoesDaCozinha(modulo).filter(a => a === 'usada' || etq.produtoId);
  const inicial = acaoInicial && acoes.includes(acaoInicial) ? acaoInicial
    : val.vencida && acoes.includes('perda') ? 'perda' : acoes[0];
  const [acao, setAcao] = useState(inicial);
  const [destino, setDestino] = useState(prefs.destino && locais.some(l => l.id === prefs.destino) ? prefs.destino : (locais[0]?.id || ''));
  // null = ninguém escolheu: acompanha a validade (venceu → Vencimento), e é o
  // lançamento que decide, na hora da baixa (registroDaBaixa)
  const [motivoEscolhido, setMotivo] = useState(null);
  const motivo = motivoEscolhido || (val.vencida ? 'V' : 'O');
  const [potes, setPotes] = useState(1);
  const [qtdDigitada, setQtdDigitada] = useState('');
  const [responsavel, setResponsavel] = useState(prefs.responsavel || '');
  // quem dá a baixa: com equipe, quem entrou pelo nome (Lote 2); sem, o seletor
  const quem = useQuemRegistra(responsavel);
  const [enviando, setEnviando] = useState(false);

  const porEmbalagem = quantidadeDaEmbalagem(etq, produto);
  const unidade = produto?.unidade || '';
  const quantidade = porEmbalagem ? Math.round(porEmbalagem * potes * 1000) / 1000 : (parseFloat(String(qtdDigitada).replace(',', '.')) || 0);

  if (restantes <= 0) {
    return (
      <Aviso tom="atencao">
        {copiasTexto(etq)} deste código já {prox.de > 1 ? 'saíram' : 'saiu'}. Para corrigir uma baixa feita por engano,
        use o Desfazer da hora ou apague o lançamento no Histórico.
      </Aviso>
    );
  }

  if (outra) {
    return (
      <div className="space-y-3">
        <Resumo etq={etq} val={val} prox={prox} />
        <Aviso tom="atencao">
          Esta etiqueta é da <strong>{nomeCozinha}</strong>. A baixa entra no estoque de lá: abra essa cozinha
          para continuar.
        </Aviso>
        <Botao onClick={() => setModulo(etq.cozinha)}>Abrir {nomeCozinha}</Botao>
      </div>
    );
  }

  const confirmar = async () => {
    if (enviando) return;
    if (quem.falta) { toast(AVISO_FALTA_QUEM, 'aviso'); return; }
    if (acao === 'saida' && !destino) { toast('Escolha para onde vai a saída.', 'aviso'); return; }
    if (acao !== 'usada' && !(quantidade > 0)) { toast(`Digite quanto tem ${potes > 1 ? 'nas embalagens' : 'na embalagem'}${unidade ? ` (em ${unidade})` : ''}.`, 'aviso'); return; }
    setEnviando(true);
    // ⚠️ EMBALAGEM VENCIDA NA SAÍDA (decisão do dono): pede confirmação e
    // sugere a perda — a pessoa ainda pode confirmar. Vale a hora do TOQUE.
    const noToque = validadeDaEmbalagem(etq, hoje(), fmtHora());
    if (acao === 'saida' && noToque.vencida) {
      const ok = await confirm({
        titulo: 'Embalagem vencida',
        mensagem: `${etq.nome} ${noToque.texto} (${fmtData(etq.validade)}). Dar saída mesmo assim? O certo costuma ser registrar como perda.`,
        confirmar: 'Dar saída mesmo assim', perigo: true,
      });
      if (!ok) { setAcao('perda'); setMotivo('V'); setEnviando(false); return; }
    }
    if (acao === 'saida') setPref('destino', destino);
    if (quem.nome) setPref('responsavel', quem.nome);
    const b = baixarEtiqueta({
      etq, acao, potes, quantidade, destino, responsavel: quem.nome,
      turno: prefs.turno || '', motivo: motivoEscolhido, produto,
    });
    setEnviando(false);
    if (b) onFeito?.(b);
  };

  const rotuloBotao = acao === 'saida' ? `Dar saída${potes > 1 ? ` de ${potes} embalagens` : ''}`
    : acao === 'perda' ? `Registrar perda${potes > 1 ? ` de ${potes} embalagens` : ''}`
    : `Marcar ${potes > 1 ? `${potes} embalagens como usadas` : 'como usada'}`;

  return (
    <div className="space-y-4">
      <Resumo etq={etq} val={val} prox={prox} />

      <div role="radiogroup" aria-label="O que aconteceu com a embalagem" className="flex gap-2">
        {acoes.map(a => (
          <button key={a} type="button" role="radio" aria-checked={acao === a} onClick={() => setAcao(a)}
            className={`flex-1 min-h-11 rounded-xl text-sm font-bold border-2
              ${acao === a ? 'border-polo-gold bg-polo-beige text-polo-navy' : 'border-gray-200 bg-white text-gray-600'}`}>
            {ROTULO_ACAO[a]}
          </button>
        ))}
      </div>

      {acao === 'saida' && (
        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1.5">Para onde vai</p>
          <div className="flex flex-wrap gap-2">
            {locais.map(l => (
              <button key={l.id} type="button" onClick={() => setDestino(l.id)} aria-pressed={destino === l.id}
                className={`min-h-11 px-3 rounded-lg text-sm font-semibold border
                  ${destino === l.id ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-gray-700 border-gray-200'}`}>
                {l.nome}
              </button>
            ))}
          </div>
        </div>
      )}

      {acao === 'perda' && (
        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1.5">Motivo</p>
          <div className="flex flex-wrap gap-2">
            {MOTIVOS_DESPERDICIO.filter(m => MOTIVOS_RAPIDOS.includes(m.cod)).map(m => (
              <button key={m.cod} type="button" onClick={() => setMotivo(m.cod)} aria-pressed={motivo === m.cod}
                className={`min-h-11 px-3 rounded-lg text-sm font-semibold border
                  ${motivo === m.cod ? 'bg-polo-navy text-polo-gold border-polo-navy' : 'bg-white text-gray-700 border-gray-200'}`}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {acao === 'usada' && (
        <p className="text-xs text-gray-600">
          Só marca a embalagem, sem mexer no estoque:{' '}
          {temRecurso(modulo, 'fecharTurno') ? 'o consumo daqui sai do Fechar Turno.' : 'a produção já desconta os ingredientes pela receita.'}
        </p>
      )}

      {restantes > 1 && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-gray-700">Quantas embalagens <span className="text-gray-500">(restam {restantes})</span></p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setPotes(n => Math.max(1, n - 1))} aria-label="Uma embalagem a menos"
              className="w-11 h-11 rounded-full bg-gray-100 text-lg font-bold text-polo-navy">−</button>
            <span className="w-8 text-center font-bold text-polo-navy" aria-live="polite">{potes}</span>
            <button type="button" onClick={() => setPotes(n => Math.min(restantes, n + 1))} aria-label="Uma embalagem a mais"
              className="w-11 h-11 rounded-full bg-polo-navy text-lg font-bold text-polo-gold">+</button>
          </div>
        </div>
      )}

      {acao !== 'usada' && (porEmbalagem ? (
        <p className="text-sm text-gray-700">
          {acao === 'saida' ? 'Sai' : 'Perde'} do estoque: <strong className="text-polo-navy">{fmtNum(quantidade)} {unidade}</strong>
          {potes > 1 && <span className="text-gray-500"> ({potes} × {fmtNum(porEmbalagem)} {unidade})</span>}
        </p>
      ) : (
        <label className="block">
          <span className="block text-xs font-semibold text-gray-700 mb-1">
            Quanto tem {potes > 1 ? `nas ${potes} embalagens` : 'na embalagem'}{unidade ? ` (em ${unidade})` : ''}?
          </span>
          <input type="text" inputMode="decimal" value={qtdDigitada} onChange={e => setQtdDigitada(e.target.value)}
            aria-label={`Quantidade${unidade ? ` em ${unidade}` : ''}`} placeholder="Ex.: 1,5"
            className="w-full min-h-11 border border-gray-200 rounded-lg px-3 py-2 text-base" />
          <span className="block text-xs text-gray-500 mt-1">
            A etiqueta não diz a medida. Dica: preencha a “Medida padrão” do item para não precisar digitar.
          </span>
        </label>
      ))}

      <QuemRegistra manual={responsavel} aoManual={setResponsavel} rotulo="Quem está dando baixa" />

      {quem.falta && <p className="text-xs text-gray-600" role="status">{AVISO_FALTA_QUEM}</p>}
      <Botao onClick={confirmar} disabled={enviando || quem.falta}>{rotuloBotao}</Botao>
    </div>
  );
}

const copiasTexto = (etq) => {
  const n = Math.max(1, parseInt(etq?.copias, 10) || 1);
  return n > 1 ? `As ${n} embalagens` : 'A embalagem';
};

function Resumo({ etq, val, prox }) {
  return (
    <div className="bg-polo-beige rounded-xl p-3">
      <p className="font-bold text-polo-navy text-lg leading-tight">{etq.nome}</p>
      <p className="text-xs text-gray-600 mt-0.5">
        código <span className="font-mono font-semibold">{codigoLegivel(etq.id)}</span>
        {prox.de > 1 && ` · embalagem ${prox.numero} de ${prox.de}`}
        {etq.medida && ` · ${etq.medida}`}
      </p>
      <p className={`text-sm font-semibold mt-1 ${val.vencida ? 'text-red-700' : val.dias != null && val.dias <= 1 ? 'text-orange-800' : 'text-gray-700'}`}>
        {etq.validade ? <>Validade {fmtData(etq.validade)} · {val.texto}</> : 'Sem validade'}
      </p>
      {(etq.fabricacao || etq.responsavel) && (
        <p className="text-xs text-gray-600">
          {etq.fabricacao && `${etq.tipoData === 'abertura' ? 'Aberta' : 'Manipulada'} em ${fmtData(etq.fabricacao)}`}
          {etq.responsavel && ` · por ${etq.responsavel}`}
        </p>
      )}
    </div>
  );
}
