import { useEffect, useReducer } from 'react';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { relogioErrado } from '../utils/relogioDoAparelho';
import { dadosDaEtiqueta } from '../utils/unidades';

/**
 * "A data deste aparelho está errada" — na tela Imprimir e na janela. A regra
 * está em utils/relogioDoAparelho.js. Some sozinho: ao voltar dos ajustes do
 * aparelho, o AuthContext mede de novo.
 */
export default function RelogioErrado({ className = '' }) {
  const { confirmacao } = useAuth();
  const { prefs, unidadeAtual } = useApp();
  const { estabelecimento } = dadosDaEtiqueta({ unidade: unidadeAtual, estabelecimentoConta: prefs?.estabelecimento });
  // sem medição nenhuma (demonstração, primeira abertura) não há com o que comparar
  const errado = confirmacao?.confirmadoEm
    ? relogioErrado({ desvioMs: confirmacao.desvioMs, cidade: estabelecimento?.cidade }) : null;
  const avisando = !!errado;
  const [, olharDeNovo] = useReducer(n => n + 1, 0);
  useEffect(() => {
    document.addEventListener('visibilitychange', olharDeNovo);
    const cada = avisando ? setInterval(olharDeNovo, 20 * 1000) : null; // os dois horários andam
    return () => { document.removeEventListener('visibilitychange', olharDeNovo); clearInterval(cada); };
  }, [avisando]);
  if (!errado) return null;

  const { marca, certo } = errado;
  const oQue = marca.dia === certo.dia ? 'hora' : 'data';
  return (
    <div role="status" className={`bg-red-50 border-2 border-red-700 text-red-800 rounded-2xl px-4 py-3 text-sm ${className}`}>
      {/* ⚠️ SEM INTERNET A MEDIÇÃO É VELHA: a pessoa pode ter acertado o relógio
          depois. Pergunta, em vez de mandar trocar uma hora que já está certa. */}
      {confirmacao.semInternet ? (<>
        <p className="font-bold">Confira a data deste aparelho: {marca.dia}, {marca.hora}.</p>
        <p>Na última vez com internet ela estava errada, e a etiqueta sai com ela.</p>
      </>) : (<>
        <p className="font-bold">A {oQue} deste aparelho está errada, e a etiqueta sai com ela.</p>
        <p>Aqui: {marca.dia}, {marca.hora}. Certo: {certo.dia}, {certo.hora}. Nos ajustes do aparelho, ligue a data e a hora automáticas.</p>
      </>)}
    </div>
  );
}
