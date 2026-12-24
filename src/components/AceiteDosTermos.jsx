import { useState } from 'react';
import Aviso from './Aviso';
import { useAuth } from '../store/AuthContext';
import { TERMOS_VERSAO } from '../pages/Termos';

// =====================================================================
//  O ACEITE DOS TERMOS (M69, 24/12/2026)
//
//  Aparece ao abrir a Administração, em conta que ainda não aceitou esta
//  versão, e no primeiro acesso da conta aberta pela Aurum (PrimeiroAcesso).
//  ⚠️ NUNCA na frente de imprimir: quem está na cozinha não assina contrato, e
//  a etiqueta não pode esperar o dono.
// =====================================================================
export default function AceiteDosTermos({ titulo = 'Termos de Uso', aoAceitar = null }) {
  const { sessao, aceite, aceitarTermos } = useAuth();
  const [marcado, setMarcado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  const aceitar = async () => {
    if (!marcado || enviando) return;
    setEnviando(true);
    const e = await aceitarTermos(TERMOS_VERSAO);
    setEnviando(false);
    setErro(e || '');
    if (!e) aoAceitar?.();
  };

  return (
    <div className="cartao space-y-4 max-w-md mx-auto">
      <div>
        <h2 className="text-lg font-titulo font-black uppercase tracking-wide text-polo-navy">{titulo}</h2>
        <p className="text-sm text-polo-tinta mt-1">
          {aceite?.versao
            ? `Os Termos mudaram desde a versão ${aceite.versao}, que você aceitou. Leia e aceite a nova para continuar.`
            : 'Leia e aceite para continuar.'}
        </p>
      </div>
      {/* ⚠️ em outra aba, como no cadastro: na mesma, a volta perde a tela */}
      <a href={`${import.meta.env.BASE_URL}termos`} target="_blank" rel="noopener noreferrer"
        className="w-full min-h-12 rounded-xl border-2 border-polo-navy bg-white text-sm font-bold text-polo-navy flex items-center justify-center">
        Ler os Termos de Uso
      </a>
      <label className="flex items-start gap-3 text-sm text-gray-700 min-h-11">
        <input type="checkbox" checked={marcado} onChange={e => setMarcado(e.target.checked)}
          className="w-6 h-6 mt-0.5 accent-[#1B2A41] flex-shrink-0" />
        <span>
          Sou responsável por <strong>{sessao?.restauranteNome || 'este estabelecimento'}</strong>, li e aceito os
          Termos de Uso (versão {TERMOS_VERSAO}), incluindo que o sistema imprime a etiqueta com os dados que eu
          cadastrar e <strong>não substitui a definição de validade pelo responsável técnico</strong>.
        </span>
      </label>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <button type="button" onClick={aceitar} disabled={!marcado || enviando}
        className="w-full min-h-14 bg-polo-navy text-polo-gold font-black text-base rounded-2xl disabled:bg-polo-desligado disabled:text-polo-desligado-tinta">
        {enviando ? 'Gravando…' : 'Aceitar e continuar'}
      </button>
    </div>
  );
}
