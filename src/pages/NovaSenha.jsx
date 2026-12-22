import { useState } from 'react';
import { useAuth } from '../store/AuthContext';
import { explicarErroAuth } from '../utils/conexao';
import Icon from '../components/Icons';

// Tela mostrada quando a pessoa clica no link de "esqueci minha senha" do e-mail.
// (Trocar a senha estando logada é na Administração.)
export default function NovaSenha() {
  const { atualizarSenha, sairDaRecuperacao } = useAuth();
  const [senha, setSenha] = useState('');
  const [confirma, setConfirma] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [ver, setVer] = useState(false);

  const salvar = async () => {
    setErro('');
    if (senha.length < 8) { setErro('A senha deve ter pelo menos 8 caracteres.'); return; }
    if (senha !== confirma) { setErro('As senhas não conferem.'); return; }
    setCarregando(true);
    const err = await atualizarSenha(senha);
    const texto = err ? await explicarErroAuth(err) : '';
    setCarregando(false);
    // ⚠️ Traduzido. Esta tela mostrava o texto cru do Supabase — e "New
    // password should be different from the old password." numa tela de senha
    // parece defeito do sistema, então a pessoa tenta de novo em vez de mudar
    // o que precisa mudar.
    // deu certo: atualizarSenha fecha esta tela e abre o app
    if (err) setErro(texto);
  };

  return (
    <div className="min-h-screen bg-polo-navy flex items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <img src={`${import.meta.env.BASE_URL}logo-aurum.png`} alt="Aurum"
            className="w-24 h-24 mx-auto rounded-3xl ring-1 ring-polo-gold/30 shadow-2xl object-cover mb-4" />
          <h1 className="text-xl font-bold text-polo-gold">Criar nova senha</h1>
        </div>
        <div className="bg-white rounded-2xl p-6 space-y-3 shadow-2xl">
          <div className="relative">
            <input type={ver ? 'text' : 'password'} autoComplete="new-password" value={senha} onChange={e => setSenha(e.target.value)}
              placeholder="Nova senha (mín. 8)" aria-label="Nova senha (mínimo 8 caracteres)" className="w-full border border-gray-200 rounded-xl px-4 py-3 pr-12 text-sm" />
            <button type="button" onClick={() => setVer(v => !v)} aria-label={ver ? 'Ocultar senha' : 'Mostrar senha'}
              className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-gray-600"><Icon name={ver ? 'olhoFechado' : 'olho'} size={20} /></button>
          </div>
          <input aria-label="Confirme a nova senha" type={ver ? 'text' : 'password'} autoComplete="new-password" value={confirma} onChange={e => setConfirma(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') salvar(); }}
            placeholder="Confirme a nova senha" className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm" />
          {erro && <p className="text-xs text-red-500 font-semibold">{erro}</p>}
          <button onClick={salvar} disabled={carregando}
            className="w-full bg-polo-navy text-polo-gold font-bold py-3.5 rounded-xl active:scale-[0.98] transition-transform disabled:opacity-50">
            {carregando ? 'Salvando…' : 'Salvar senha'}
          </button>
          {/* ⚠️ TEM DE HAVER SAÍDA (22/12/2026): quem desistia ficava preso
              nesta tela até fechar o app. O link já entrou na conta; a senha
              antiga continua valendo. */}
          <button type="button" onClick={sairDaRecuperacao} disabled={carregando}
            className="w-full min-h-11 text-sm font-semibold text-polo-navy underline underline-offset-2 disabled:opacity-50">
            Agora não
          </button>
        </div>
      </div>
    </div>
  );
}
