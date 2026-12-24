import { useMemo } from 'react';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { EtiquetaLabel } from './EtiquetaPrint';
import { montarCamposEtiqueta, configEtiqueta, prazoInicialDaEtiqueta, saidaSemPrazo, valeAEmbalagem } from '../utils/etiquetas';
import { dadosDaEtiqueta } from '../utils/unidades';
import { acharArmazenamento, nomeDoArmazenamento } from '../utils/armazenamento';
import { listarEstados, normalizarMetodo, temPrazo } from '../utils/metodos';
import { hoje, fmtHora } from '../utils/formatters';

// =====================================================================
//  "VER ETIQUETA" DENTRO DA FICHA DO ITEM (Lote 11, 02/11/2026 — visto no
//  Suflex). Quem cadastra o método quer saber como ele sai no pote antes de
//  gastar rolo: armazenamento, estado, e a validade com ou sem horário.
//
//  ⚠️ O DESENHO É O DA JANELA DE IMPRESSÃO (EtiquetaLabel), com os dados que
//  ainda não foram salvos — o que está na ficha agora. Sai como se fosse
//  impressa neste minuto, sem o responsável (quem imprime decide) e sem o QR
//  (o código só existe quando a etiqueta é impressa de verdade).
// =====================================================================
//  Na Administração (redesign, 26/11/2026) ela vira a coluna "Assim sai na
//  etiqueta": `estabelecimentoConta` mostra o que está sendo DIGITADO em A casa
//  (antes de salvar), `responsavel` dá efeito à chave do RESP., e
//  `destacarRodape` pinta a parte que aqueles campos mudam.
export default function PreviaEtiquetaItem({ item, metodo, estabelecimentoConta, responsavel = '', destacarRodape = false }) {
  const { prefs, estoqueAtual, unidadeAtual } = useApp();
  const { sessao } = useAuth();
  const estConta = estabelecimentoConta ?? prefs.estabelecimento;
  const { nome: nomeImpresso, estabelecimento } = useMemo(() => dadosDaEtiqueta({
    unidade: unidadeAtual, estoque: estoqueAtual, nomeConta: sessao?.restauranteNome,
    cnpjConta: sessao?.cnpj, estabelecimentoConta: estConta,
  }), [unidadeAtual, estoqueAtual, sessao?.restauranteNome, sessao?.cnpj, estConta]);
  const config = useMemo(() => ({ ...configEtiqueta(prefs), incluirQR: false }), [prefs]);
  const armaz = acharArmazenamento(prefs, metodo.armazenamento);
  const estado = listarEstados(prefs).find(e => e.id === metodo.estado);
  const hora = fmtHora();
  // a mesma conta da janela de imprimir: o produto aberto sem prazo sai com 3 dias
  const m = normalizarMetodo(metodo);
  const doItem = { tipoData: item.tipoData, valeEmbalagem: item.valeEmbalagem, metodos: [m], metodoId: m.id };
  const prazo = prazoInicialDaEtiqueta(doItem);
  const daEmbalagem = valeAEmbalagem(doItem);
  const campos = montarCamposEtiqueta({
    nome: (item.nome || '').trim() || 'Nome do item',
    dataFabricacao: hoje(),
    tipoData: item.tipoData,
    armazenamento: metodo.armazenamento,
    armazenamentoNome: armaz?.nome || nomeDoArmazenamento([], metodo.armazenamento),
    armazenamentoFaixa: armaz?.faixa || '',
    estadoNome: estado?.nome || '',
    diasValidade: prazo.dias,
    horasValidade: prazo.horas,
    minutosValidade: prazo.minutos,
    mostrarHora: metodo.mostrarHora !== false,
    valeEmbalagem: daEmbalagem,
    restauranteNome: nomeImpresso,
    medida: (item.medidaPadrao || '').trim(),
    marca: (item.marca || '').trim(),
    sif: (item.sif || '').trim(),
    responsavel,
    hora,
  });
  return (
    <div>
      <div className="bg-gray-100 rounded-xl p-3 flex justify-center overflow-x-auto">
        <div className="shadow-md flex-shrink-0">
          <EtiquetaLabel campos={campos} config={config} estabelecimento={estabelecimento} destacarRodape={destacarRodape} />
        </div>
      </div>
      <p className="text-xs text-gray-600 mt-1">
        Como sairia agora, às {hora}.{' '}
        {temPrazo(m) ? `Vence ${campos.validadeFmt}.`
          : daEmbalagem ? 'A data da embalagem se digita na hora de imprimir.'
            : `Sem prazo: sai ${saidaSemPrazo(item.tipoData)}.`}
      </p>
    </div>
  );
}
