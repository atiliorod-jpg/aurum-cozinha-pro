import { useState } from 'react';
import Dialogo from './Dialogo';
import Botao from './Botao';
import Aviso from './Aviso';
import Icon from './Icons';
import { useUI } from '../store/UIContext';
import { nomeDoArmazenamento } from '../utils/armazenamento';
import { temPrazo, passaDoTetoDaGeladeira, MAX_DIAS_NA_GELADEIRA } from '../utils/metodos';
import { saidaSemPrazo } from '../utils/etiquetas';
import { plural } from '../utils/formatters';

// =====================================================================
//  CONFERIR VÁRIOS PRONTOS DE UMA VEZ (31/12/2026)
//
//  Montar a lista de um restaurante são 40, 60 itens, e cada pronto abria a
//  ficha inteira. Aqui os marcados aparecem juntos, só com o que depende da
//  casa: os dias de cada jeito de guardar.
//
//  ⚠️ A CONFERÊNCIA CONTINUA OBRIGATÓRIA (decisão do dono: o app não decide
//  validade por um restaurante que ele não conhece). Marcar não cadastra nada;
//  só o botão daqui, com os prazos à vista, cadastra. O resto (medida, marca,
//  grupos) se acerta depois, na ficha de cada um.
// =====================================================================
export default function ConferirProntos({ fichas, armazenamentos, aoAdicionar, aoFechar }) {
  const { confirm } = useUI();
  const [lista, setLista] = useState(fichas);
  const mudou = lista !== fichas;

  const mudarDias = (i, j, dias) => setLista(l => l.map((f, a) => (a !== i ? f
    : { ...f, metodos: f.metodos.map((m, b) => (b === j ? { ...m, dias } : m)) })));

  const voltar = async () => {
    if (!mudou || await confirm({ titulo: 'Voltar sem adicionar?', mensagem: 'Os itens continuam marcados, mas o que você mudou aqui se perde.', confirmar: 'Voltar', cancelar: 'Continuar', perigo: true })) aoFechar();
  };

  return (
    <Dialogo aoFechar={voltar} titulo="Conferir e adicionar" forma="ficha" largura="lg" camada={70}
      fecharNoFundo={false} classeCaixa="space-y-3">
      <p className="text-sm text-polo-tinta">
        <strong className="text-polo-navy">Confira os dias de validade.</strong> São sugestões: mudam conforme o processo da sua cozinha.
      </p>
      <ul className="divide-y divide-polo-linha/60 border-y border-polo-linha/60">
        {lista.map((f, i) => {
          const daEmbalagem = f.tipoData === 'abertura' && f.valeEmbalagem;
          return (
            <li key={f.origemBiblioteca} className="py-3 space-y-2">
              <div className="flex items-start gap-2">
                <p className="flex-1 min-w-0 pt-2">
                  <span className="block font-bold text-polo-navy break-words">{f.nome}</span>
                  <span className="block text-xs text-gray-600">{f.tipoData === 'abertura' ? 'Depois de aberto' : 'Depois de manipulado'}</span>
                </p>
                <button type="button" aria-label={`Tirar ${f.nome}`} className="min-h-11 min-w-11 inline-flex items-center justify-center text-gray-600"
                  onClick={() => (lista.length === 1 ? voltar() : setLista(l => l.filter((_, a) => a !== i)))}>
                  <Icon name="fechar" size={18} />
                </button>
              </div>
              {daEmbalagem ? (
                <p className="text-xs text-gray-600">Vale a data da embalagem, digitada na hora de imprimir.</p>
              ) : (
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {f.metodos.map((m, j) => {
                    const onde = nomeDoArmazenamento(armazenamentos, m.armazenamento);
                    return (
                      <label key={m.id} className="flex items-center gap-2 text-sm text-gray-800">
                        <span className="min-w-[5.5rem]">{onde}</span>
                        <input type="number" inputMode="numeric" min="0" max="3650" value={m.dias ?? ''} placeholder="0"
                          aria-label={`${f.nome}, ${onde}: dias`} onChange={e => mudarDias(i, j, e.target.value)}
                          className="campo !w-20 text-center" />
                        dias
                      </label>
                    );
                  })}
                </div>
              )}
              {!daEmbalagem && !f.metodos.some(temPrazo) && (
                <Aviso tom="atencao">Sem prazo, a etiqueta sai {saidaSemPrazo(f.tipoData)}.</Aviso>
              )}
              {f.metodos.some(m => passaDoTetoDaGeladeira(m, f.tipoData)) && (
                <Aviso tom="atencao">
                  A Anvisa aceita no máximo {MAX_DIAS_NA_GELADEIRA} dias na geladeira para alimento preparado (RDC 216/2004).
                </Aviso>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex gap-3 pt-1">
        <Botao variante="contorno" tamanho="lg" onClick={voltar} className="flex-1">Voltar</Botao>
        <Botao tamanho="lg" onClick={() => aoAdicionar(lista)} className="flex-1">Adicionar {plural(lista.length, 'item', 'itens')}</Botao>
      </div>
    </Dialogo>
  );
}
