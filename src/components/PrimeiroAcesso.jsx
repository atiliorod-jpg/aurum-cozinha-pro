import { useState } from 'react';
import Icon from './Icons';
import AceiteDosTermos from './AceiteDosTermos';
import SenhaDaAdministracao from './SenhaDaAdministracao';
import { FormularioDaSenha } from './config/CartaoMinhaSenha';
import { useAuth } from '../store/AuthContext';
import { useUI } from '../store/UIContext';
import { aceiteEmDia } from '../utils/termos';
import { TERMOS_VERSAO } from '../pages/Termos';

// =====================================================================
//  O PRIMEIRO ACESSO DA CONTA ABERTA PELA AURUM (M69, 24/12/2026)
//
//  A Aurum monta a conta e entrega com uma senha que ela conhece. Quem recebe
//  aceita os Termos, cria a senha da Administração e troca a senha inicial, de
//  uma vez. Antes cada coisa ficava num canto, e a senha que a Aurum conhece
//  podia ficar valendo para sempre.
//
//  ⚠️ QUEM DIZ O QUE FALTA É O BANCO (`aceite`, `temSenhaAdministracao`): fechou
//  no meio, volta no passo que faltava. A troca da senha é a ÚLTIMA de
//  propósito: é ela que tira esta tela do caminho.
// =====================================================================
export default function PrimeiroAcesso({ aoPular, aoSair }) {
  const { sessao, aceite, temSenhaAdministracao, conferirAceite } = useAuth();
  const { toast } = useUI();
  // digitada na criação da senha da Administração: não pede duas vezes
  const [senhaInicial, setSenhaInicial] = useState('');

  const faltam = [
    !aceiteEmDia(aceite?.versao, TERMOS_VERSAO) && 'termos',
    temSenhaAdministracao === false && 'administracao',
    'senha',
  ].filter(Boolean);
  const [total] = useState(faltam.length);
  const passo = faltam[0];

  const trocou = async () => {
    toast('Tudo pronto. Use a senha nova no próximo acesso.', 'sucesso', { duracao: 6000 });
    await conferirAceite(); // a senha não é mais a inicial: o app abre
  };

  // antes do aceite, só pula quem ainda está montando a conta (a Aurum)
  const pular = passo === 'termos' ? (aceite?.montagem ? 'Ainda estou montando esta conta (Aurum)' : '') : 'Fazer depois';

  return (
    <main className="min-h-screen bg-polo-beige">
      <div className="max-w-md mx-auto px-4 py-6 curto:py-3 space-y-4 curto:space-y-2">
        <div className="text-center space-y-1">
          <span className="w-14 h-14 curto:hidden rounded-2xl bg-polo-navy text-polo-gold inline-flex items-center justify-center" aria-hidden="true">
            <Icon name="chave" size={28} />
          </span>
          <h1 className="text-xl font-titulo font-black uppercase tracking-wide text-polo-navy">Primeiro acesso</h1>
          <p className="text-sm text-polo-tinta">
            {sessao?.restauranteNome}{total > 1 ? ` · passo ${Math.max(1, total - faltam.length + 1)} de ${total}` : ''}
          </p>
        </div>

        {passo === 'termos' && <AceiteDosTermos />}
        {passo === 'administracao' && <SenhaDaAdministracao comecarPeloLogin aoConfirmarLogin={setSenhaInicial} />}
        {passo === 'senha' && (
          <div className="cartao space-y-3">
            <div>
              <h2 className="text-lg font-titulo font-black uppercase tracking-wide text-polo-navy">Troque a senha do login</h2>
              <p className="text-sm text-polo-tinta mt-1">A senha de agora foi criada pela Aurum. Depois de trocar, só você sabe.</p>
            </div>
            <FormularioDaSenha senhaAtual={senhaInicial} toast={toast} aoTrocar={trocou} />
          </div>
        )}

        <div className="flex flex-col items-center">
          {pular && (
            <button type="button" onClick={aoPular} className="min-h-11 text-sm font-bold text-polo-navy underline underline-offset-2">{pular}</button>
          )}
          <button type="button" onClick={aoSair} className="min-h-11 text-sm font-semibold text-polo-tinta">Sair da conta</button>
        </div>
      </div>
    </main>
  );
}
