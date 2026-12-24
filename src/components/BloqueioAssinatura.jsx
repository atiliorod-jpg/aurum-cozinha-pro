import { useUI } from '../store/UIContext';
import { avisarDaCopia } from '../utils/copiaDeSeguranca';
import { Link } from 'react-router-dom';
import Icon from './Icons';
import { useApp } from '../store/AppContext';
import { linkSuporte } from '../utils/suporte';

// =====================================================================
//  Tela cheia quando o teste ou a assinatura venceram, a conta foi suspensa,
//  ou ainda espera a Aurum liberar. Só /pagamento continua aberto; os dados
//  ficam sempre preservados.
//
//  ⚠️ QUEM VÊ ESTA TELA É O LOGIN DA CASA (22/12/2026, auditoria: acesso-1).
//  O botão de pagar dependia do cargo — e, desde a senha da Administração
//  (M62), o cargo que vale com ela fechada é 'cozinha'. Com a conta vencida
//  ninguém conseguia abrir a Administração (ela estava atrás desta tela) e
//  ninguém via o botão: a própria dona lia "só a conta dona consegue assinar"
//  e ficava sem caminho para pagar. Agora o botão aparece sempre; quem protege
//  a tela de pagamento é a senha da Administração, como no resto do app.
// =====================================================================
export default function BloqueioAssinatura({ bloqueado, aguardando, eraAssinante = false, onSair }) {
  // ⚠️ EXPORTAR PRECISA FUNCIONAR AQUI DENTRO. Os Termos prometem, em duas
  // cláusulas, que a conta exporta a íntegra dos dados "a qualquer momento" e
  // que, encerrada a relação, o cliente leva o que é dele. Só que o vencimento
  // trancava TODAS as rotas menos a de pagamento — ou seja, a exportação
  // sumia exatamente no momento em que o contrato mais a promete. Contrato que
  // promete o que o app não faz é problema de verdade, não de texto.
  //
  // ⚠️ E ela funciona mesmo bloqueado porque o corte é de ESCRITA: os dados
  // continuam no aparelho e o banco continua deixando ler.
  const { exportarBackup } = useApp();
  const { toast } = useUI();
  const baixar = async () => {
    try { avisarDaCopia(toast, await exportarBackup()); }
    catch { toast('Não deu para gerar a cópia. Tente de novo.', 'erro'); }
  };
  const podePagar = !bloqueado && !aguardando;
  return (
    <div className="min-h-screen bg-polo-navy flex flex-col items-center justify-center gap-4 p-6 text-center">
      {/* ⚠️ TRÊS SITUAÇÕES DIFERENTES, e antes duas delas diziam a mesma coisa.
          Desde a M41 a conta nasce SEM acesso, esperando a Aurum liberar — e
          essa pessoa via "Seu período de teste terminou / continue de onde
          parou", uma frase sobre um passado que ela não tem, logo depois de
          pagar. Quem nunca entrou não é quem foi embora. */}
      <span className="w-14 h-14 rounded-2xl bg-polo-gold/15 text-polo-gold flex items-center justify-center" aria-hidden="true"><Icon name={bloqueado ? 'cadeado' : aguardando ? 'suporte' : 'relogio'} size={28} /></span>
      <h1 className="text-polo-gold font-bold text-lg">
        {bloqueado ? 'Conta suspensa'
          : aguardando ? 'Falta liberarmos o seu acesso'
          // quem PAGOU e deixou vencer não fez "teste" nenhum (28/09/2026)
          : eraAssinante ? 'Sua assinatura venceu'
          : 'Seu período de teste terminou'}
      </h1>
      <p className="text-white/80 text-sm max-w-xs">
        {bloqueado
          ? 'O acesso desta conta foi suspenso pela administração. Os seus dados estão guardados e seguros — fale com o suporte Aurum para reativar.'
          : aguardando
            ? 'Sua conta foi criada. Chame a Aurum no WhatsApp que liberamos na hora — normalmente em minutos, no horário comercial.'
            : eraAssinante
              ? 'Os seus dados estão guardados e seguros. Renove o plano para continuar exatamente de onde parou.'
              : 'Os seus dados estão guardados e seguros. Assine o plano para continuar usando o sistema exatamente de onde parou.'}
      </p>
      {podePagar && (
        <div className="space-y-1.5">
          <Link to="/pagamento" className="inline-flex items-center justify-center min-h-12 bg-polo-gold text-polo-navy font-bold px-6 rounded-xl">
            Ver plano e assinar
          </Link>
          <p className="text-white/70 text-xs">Pede a senha da Administração.</p>
        </div>
      )}
      {/* ⚠️ Quem está esperando precisa de um caminho, não de um botão de
          pagar: ele já pagou, ou combinou de pagar. O caminho é o WhatsApp,
          que é onde a venda acontece de verdade. Conta suspensa também: a
          frase mandava falar com o suporte e não havia link nenhum. */}
      <a href={linkSuporte(bloqueado ? 'Olá! Minha conta do Aurum está suspensa e quero reativar.'
        : aguardando ? 'Olá! Criei minha conta no Aurum e preciso liberar o acesso.'
          : 'Olá! Minha conta do Aurum venceu e preciso de ajuda para renovar.')}
        target="_blank" rel="noopener noreferrer"
        className={podePagar
          ? 'inline-flex items-center min-h-11 text-white/85 text-sm font-semibold underline underline-offset-2'
          : 'inline-flex items-center min-h-12 bg-polo-gold text-polo-navy font-bold px-6 rounded-xl'}>
        Falar com a Aurum no WhatsApp
      </a>
      <div className="flex flex-col items-center gap-2.5 mt-2 pt-4 border-t border-white/15 w-full max-w-xs">
        <p className="text-white/70 text-xs">
          Seus dados continuam seus. Baixe uma cópia quando quiser.
        </p>
        <button onClick={baixar}
          className="border border-white/40 text-white font-semibold text-xs px-5 py-2.5 rounded-xl min-h-11">
          ↓ Baixar meus dados
        </button>
      </div>
      <button onClick={onSair} className="text-white/70 text-xs underline underline-offset-2 min-h-11 px-3">Sair da conta</button>
    </div>
  );
}
