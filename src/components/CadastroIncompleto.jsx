import { useRef, useState, useEffect } from 'react';
import { textoDaFalhaDeRede } from '../utils/conexao';
import { linkSuporte } from '../utils/suporte';

// =====================================================================
//  Conta autenticada, mas sem restaurante: o cadastro parou no meio.
//
//  ⚠️ Com a confirmação de e-mail ligada, o restaurante é criado quando a
//  pessoa volta do link — e essa criação pode falhar (o CNPJ pode ter sido
//  tomado no intervalo, a internet pode cair). Antes a tela só tinha "Sair" e
//  mandava pedir um convite, que nem existe mais. Agora ela diz o motivo e
//  tenta de novo ali mesmo (22/12/2026, auditoria: acesso-4).
// =====================================================================
export default function CadastroIncompleto({ motivo = '', aoTentar, aoSair }) {
  const [tentando, setTentando] = useState(false);
  const [aviso, setAviso] = useState('');
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  const cnpjTomado = /cnpj/i.test(motivo);

  const tentar = async () => {
    if (tentando) return;
    setTentando(true); setAviso('');
    let leu;
    try { leu = !!(await aoTentar?.()); } catch { leu = false; }
    // deu certo: o app já trocou de tela
    if (!vivo.current) return;
    const texto = leu ? 'Ainda não deu certo. Chame a Aurum no WhatsApp.' : await textoDaFalhaDeRede();
    if (!vivo.current) return;
    setAviso(texto); setTentando(false);
  };

  return (
    <div className="min-h-screen bg-polo-navy flex flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-polo-gold font-bold text-lg">
        {motivo ? 'Não consegui criar o restaurante' : 'Cadastro incompleto'}
      </h1>
      <p className="text-white/80 text-sm max-w-xs">
        {cnpjTomado
          ? 'Já existe uma conta usando este CNPJ. Se o restaurante é seu, entre com a conta que já existe; se foi engano, chame a Aurum no WhatsApp.'
          : motivo
            ? `${motivo} Seu login está criado e nada se perde.`
            : 'Seu login existe, mas ainda não está ligado a um restaurante.'}
      </p>
      <button type="button" onClick={tentar} disabled={tentando}
        className="bg-polo-gold text-polo-navy font-bold px-6 min-h-12 rounded-xl disabled:opacity-60">
        {tentando ? 'Tentando…' : 'Tentar de novo'}
      </button>
      {aviso && <p className="text-white/80 text-xs max-w-xs" role="status">{aviso}</p>}
      <a href={linkSuporte('Olá! Fiz meu cadastro no Aurum e ele não terminou. Pode me ajudar?')}
        target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center min-h-11 text-white/85 text-sm font-semibold underline underline-offset-2">
        Falar com a Aurum no WhatsApp
      </a>
      <button type="button" onClick={aoSair} className="text-white/70 text-xs underline underline-offset-2 min-h-11 px-3">
        Sair da conta
      </button>
    </div>
  );
}
