import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import NavBar from './NavBar';
import BotaoFeedback from './BotaoFeedback';
import { useAuth } from '../store/AuthContext';
import { useApp } from '../store/AppContext';
import SeletorModulo from './SeletorModulo';
import Dialogo from './Dialogo';
import { produtoAtivo, soEtiquetas as ehSoEtiquetas } from '../utils/produto';
import { temUnidadesExtras, nomeDaUnidade } from '../utils/unidades';
import Icon from './Icons';
import { useUI } from '../store/UIContext';
import { plural } from '../utils/formatters';

const LOGO = `${import.meta.env.BASE_URL}logo-aurum.png`;

/**
 * `area`:
 *   'estoque' (padrão) — barra de operação no rodapé
 *   'admin'            — sem barra no rodapé; só o seletor do cabeçalho
 *
 * O seletor do cabeçalho é o ÚNICO caminho entre as áreas, e por isso aparece
 * nas duas. A barra de operação continua fora da Administração: ela leva para
 * Registrar/Validades, que são de dentro de um estoque, e um toque ali tirava
 * a pessoa da área em que ela acabou de entrar.
 *
 * `voltar`: rota da seta no lugar do logo, para tela que tem barra no rodapé
 * e mesmo assim é "de dentro" de outra — os grupos da Administração no plano
 * Etiquetas (Lote 4), onde a Administração é uma aba da barra.
 */
export default function Layout({ title, children, actions, area = 'estoque', voltar = null }) {
  const { sessao, logout, impersonando, administracaoAberta, fecharAdministracao } = useAuth();
  const { pendencias, motivoDaEspera, online, mortos, retentarMortos, esvaziarFila, estoqueAtual, unidades, unidadeAtual, unidadeFixa } = useApp();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const emAdmin = area === 'admin';
  // ⚠️ No plano Aurum Etiquetas não existe multi-estoque: há um contexto só.
  // Um seletor com um item é botão morto, e ainda sugere que existem outras
  // áreas que a conta nao comprou.
  const soEtiq = ehSoEtiquetas(produtoAtivo(sessao, impersonando));
  // ⚠️ O SUPER-ADMIN NÃO TROCA DE COZINHA. A conta dele é o painel; as cozinhas
  // só fazem sentido dentro da conta de um cliente (modo suporte) ou na
  // demonstração. O seletor do cabeçalho continuava oferecendo Produção,
  // Finalização, Seco e Administração — quatro destinos que, para ele, abrem
  // um estoque vazio que não é de ninguém. A rota inicial já tinha sido
  // corrigida; faltava esta porta, que é a que ele viu.
  const semCozinhas = !!sessao?.eSuperAdmin && !impersonando;
  // ⚠️ Volta para o hub da Administração. Quando a barra de rodapé da
  // Administração morreu, as telas de dentro dela (Relatório, Financeiro,
  // Configurações…) ficaram sem saída visível: só dava para voltar abrindo o
  // seletor do cabeçalho e escolhendo Administração de novo — dois toques e
  // nada na tela dizendo que era esse o caminho.
  // ⚠️ `!semCozinhas` é o conserto de um defeito que o dono viu: no PAINEL do
  // super-admin este botão aparecia e levava para /administracao — a
  // Administração de COZINHA, com relatório, histórico e financeiro de um
  // restaurante que não existe. A área se chama "admin" nos dois casos, mas só
  // uma delas tem para onde voltar.
  const dentroDaAdmin = emAdmin && !semCozinhas && pathname !== '/administracao';
  const destinoVoltar = voltar || (dentroDaAdmin ? '/administracao' : null);
  // a Administração do plano Etiquetas não usa a área 'admin' (tem barra), mas
  // o cabeçalho diz onde a pessoa está do mesmo jeito
  const naAdministracao = (emAdmin && !semCozinhas) || pathname.startsWith('/administracao');
  // Onde a pessoa está agora. Num estoque é o nome da INSTÂNCIA, não o rótulo
  // do tipo: com dois restaurantes na conta, "Estoque Seco" sozinho não diz de
  // qual casa é, e o cabeçalho é onde se confere isso antes de lançar.
  //
  // ⚠️ COM VÁRIAS UNIDADES (M46) o nome da UNIDADE fica fixo embaixo do
  // título, em todas as telas: o tablet apontado para a casa errada imprime o
  // CNPJ errado, e é aqui que se confere antes. No plano Etiquetas, o selo do
  // topo vira o botão de trocar de unidade — a única troca que existe nele.
  const variasUnidades = temUnidadesExtras(unidades) && !semCozinhas;
  const nomeConta = impersonando?.restauranteNome || sessao?.restauranteNome;
  const nomeUnidade = variasUnidades ? nomeDaUnidade(unidades, unidadeAtual?.id, nomeConta) : '';
  const mod = semCozinhas
    ? { icone: 'config', label: 'Painel Aurum' }
    : emAdmin
    ? { icone: 'config', label: 'Administração' }
    : soEtiq
      ? (variasUnidades ? { icone: 'estabelecimento', label: nomeUnidade } : { icone: 'etiqueta', label: 'Aurum Etiquetas' })
      : { icone: estoqueAtual?.icone || 'caixa', label: estoqueAtual?.nome || 'Estoque' };
  const [trocandoModulo, setTrocandoModulo] = useState(false);
  const [vendoConta, setVendoConta] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const { confirm, toast } = useUI();
  // ⚠️ ONDE ESTOU, ESCRITO (Lote 3 da auditoria, 14/10/2026). A troca de área
  // era só um ícone (faca, frigideira) e o nome da cozinha ficava escondido no
  // celular — o título dizia "Entradas", mas não de qual cozinha. Agora a linha
  // de baixo do título diz onde a pessoa está; com várias unidades, a unidade
  // vem primeiro (é ela que decide o CNPJ impresso).
  const onde = naAdministracao ? 'Administração'
    : semCozinhas ? 'Painel Aurum'
    : soEtiq ? (variasUnidades ? `Unidade: ${nomeUnidade}` : (sessao?.restauranteNome || ''))
    : [variasUnidades ? nomeUnidade : '', mod.label].filter(Boolean).join(' · ');
  // ⚠️ SEM CARGO NA TELA com a senha da Administração (23/11/2026): o login é
  // da casa, e o cargo só diz se a Administração está aberta neste aparelho
  const cargoLegivel = sessao?.cargoDaConta !== undefined
    ? (administracaoAberta ? 'Login da casa · Administração aberta' : 'Login da casa')
    : (sessao?.cargoRotulo || ({ diretoria: 'Diretoria', gerencia: 'Gerência', cozinha: 'Cozinha' }[sessao?.cargo]) || '');

  // Nome de exibição: o super-admin não tem perfil (nome null) → "Administrador".
  const nomeExibicao = sessao?.nome || (sessao?.eSuperAdmin ? 'Administrador' : 'sua conta');

  // Lançamentos que o servidor recusou de vez: ficam guardados só neste
  // aparelho. ⚠️ O aviso vermelho morava só na Administração, que a cozinha não
  // abre: ninguém ficava sabendo (22/12/2026, auditoria: sync-3).
  const recusados = mortos?.length || 0;

  const sair = async () => {
    // O logout LIMPA o cache local do aparelho (era vazamento em tablet
    // compartilhado). A fila é preservada, mas quem sai precisa saber que tem
    // lançamento sem subir: a tela mostrou "salvo" na hora em que foi feito.
    // ⚠️ Primeiro tenta mandar (alguns segundos). Sem nada faltando, o toque em
    // "Sair da conta" já é a confirmação.
    setSaindo(true);
    const falta = await esvaziarFila();
    setSaindo(false);
    setVendoConta(false);
    if (!falta.vivos && !falta.mortos) { logout(); return; }
    const ok = await confirm({
      titulo: 'Sair',
      mensagem: [
        `Encerrar a sessão de ${nomeExibicao}?`,
        falta.vivos > 0 && `Ainda não ${falta.vivos === 1 ? 'subiu' : 'subiram'} para a nuvem: ${plural(falta.vivos, 'lançamento', 'lançamentos')}. Fica tudo guardado neste aparelho e sobe no próximo login com internet, mas só NESTE aparelho. Se der para esperar, conecte antes de sair.`,
        falta.mortos > 0 && `O servidor não aceitou ${plural(falta.mortos, 'lançamento', 'lançamentos')}. Continua guardado neste aparelho: a Administração mostra quais são, para tentar de novo ou descartar.`,
      ].filter(Boolean).join('\n\n'),
      perigo: true,
      confirmar: 'Sair mesmo assim',
    });
    if (ok) logout();
  };

  return (
    <div className={`min-h-screen flex flex-col bg-polo-beige ${emAdmin ? 'pb-6' : 'pb-24 deitado:pb-16'}`}>
      {/* ⚠️ `top` pela altura da faixa de cima (demonstração, modo suporte):
          as duas eram `sticky top-0` e, ao rolar, a faixa cobria o cabeçalho
          (D9). Ver components/FaixaTopo.jsx. */}
      <header style={{ top: 'var(--faixa-topo, 0px)' }}
        className="bg-gradient-to-r from-polo-navy via-polo-navy to-[#24375456] bg-polo-navy text-white px-4 estreito:px-2.5 py-2.5 flex items-center justify-between sticky deitado:static z-40 shadow-lg">
        <div className="flex items-center gap-2.5 min-w-0">
          {destinoVoltar ? (
            /* Dentro da Administração o logo dá lugar à volta: é o mesmo canto
               da tela onde todo app põe o "voltar", e o logo não leva a lugar
               nenhum. Alvo de 44 px: é dedo, não mouse. */
            <button onClick={() => navigate(destinoVoltar)}
              aria-label="Voltar para a Administração"
              className="w-11 h-11 rounded-xl bg-white/10 text-polo-gold flex items-center justify-center flex-shrink-0
                         active:scale-95 transition-transform
                         focus-visible:outline focus-visible:outline-2 focus-visible:outline-polo-gold">
              <span className="text-xl leading-none" aria-hidden="true">‹</span>
            </button>
          ) : (
            <img src={LOGO} alt="Aurum Serviços Gastronômicos"
              className="w-9 h-9 rounded-xl ring-1 ring-polo-gold/40 object-cover flex-shrink-0 estreito:hidden" />
          )}
          <div className="min-w-0 leading-tight">
            {/* ⚠️ EM DUAS LINHAS QUANDO NÃO CABE (31/12/2026): com o cadeado aberto,
                no celular, os dois relatórios viravam "Relatório de e…" e
                "Relatório de d…". O nome da casa cede o lugar só nesse caso. */}
            <h1 className="text-base estreito:text-sm leading-tight font-bold text-polo-gold tracking-wide line-clamp-2 break-words">{title}</h1>
            {/* a linha de baixo some quando repete o título (o hub da
                Administração dizia "Administração / Administração") */}
            {onde && onde !== title && (
              <p className={`text-xs truncate ${variasUnidades ? 'text-polo-gold/90 font-semibold' : 'text-white/80'} ${administracaoAberta && !variasUnidades && title?.length > 14 ? 'hidden sm:block' : ''}`}>{onde}</p>
            )}
          </div>
        </div>
        {/* Onde estou — toque para ir a outra área. Aparece também na
            Administração: é a única saída de lá desde que a barra do rodapé
            saiu, e num PWA em tablet não existe botão de voltar do navegador.
            No plano Etiquetas vira etiqueta fixa: não há outra área para onde ir. */}
        {/* conta presa a uma unidade (M48): o selo da unidade não troca nada */}
        {/* ⚠️ REDESIGN (25/11/2026): a pílula FIXA ("Aurum Etiquetas") saiu —
            só repetia o título. O botão de trocar de área (Pro) continua. */}
        {(soEtiq && (!variasUnidades || unidadeFixa)) || semCozinhas ? null : (
          <button onClick={() => setTrocandoModulo(true)}
            aria-label={`Você está em ${mod.label}. Tocar para ir a outra área`}
            className="flex items-center gap-1 bg-white/10 rounded-full px-2.5 py-1 flex-shrink-0 mx-1
                       min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-polo-gold">
            <Icon name={mod.icone} size={18} />
            <span className="text-xs font-semibold text-white/90 hidden sm:inline">{mod.label}</span>
            <span className="text-white/80 text-xs" aria-hidden="true">▾</span>
          </button>
        )}
        <div className="flex items-center gap-2 flex-shrink-0">
          {/* Status de sincronização: avisa quando há dados ainda não enviados ou sem internet */}
          {(pendencias > 0 || !online) && (
            <span
              role="status"
              aria-label={!online ? `Sem internet, ${plural(pendencias, 'alteração pendente', 'alterações pendentes')}` : `${plural(pendencias, 'alteração aguardando', 'alterações aguardando')} envio`}
              title={!online ? 'Sem internet — as alterações sobem quando reconectar' : 'Alterações aguardando sincronização'}
              className="flex items-center gap-1 bg-amber-400/90 text-polo-navy text-xs font-bold rounded-full px-2 py-1">
              {!online ? <><Icon name="semInternet" size={12} /> Sem internet</> : <Icon name="relogio" size={12} />}{pendencias > 0 && ` ${pendencias}`}
            </span>
          )}
          {recusados > 0 && (
            <button type="button" onClick={() => setVendoConta(true)}
              aria-label={`${plural(recusados, 'lançamento não foi aceito', 'lançamentos não foram aceitos')} pelo servidor. Tocar para ver`}
              className="min-h-11 min-w-11 flex items-center justify-center flex-shrink-0 rounded-full
                         focus-visible:outline focus-visible:outline-2 focus-visible:outline-polo-gold">
              <span className="flex items-center gap-1 bg-red-700 text-white text-xs font-bold rounded-full px-2 py-1">
                <Icon name="alerta" size={12} /> {recusados}
              </span>
            </button>
          )}
          {actions}
          {sessao && (
            <div className="flex items-center gap-1.5">
              {/* ⚠️ A ADMINISTRAÇÃO ESTÁ ABERTA NESTE APARELHO (23/11/2026): o
                  cadeado dourado fica à vista em qualquer tela, e um toque
                  fecha na hora — sem esperar os 3 minutos parada. */}
              {administracaoAberta && <FechaEm />}
              {administracaoAberta && (
                <button type="button" onClick={fecharAdministracao} aria-label="Fechar a Administração"
                  title="Administração aberta — toque para fechar"
                  className="min-h-11 min-w-11 pl-2.5 pr-3 rounded-full bg-polo-gold text-polo-navy text-xs font-black flex items-center justify-center gap-1.5 flex-shrink-0
                             active:scale-95 transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
                  <Icon name="cadeado" size={16} />
                  <span className="hidden sm:inline">Fechar</span>
                </button>
              )}
              {/* na tela estreita com a Administração aberta, o título precisa do
                  lugar ("Admin/istra…"); a Ajuda volta ao fechar */}
              <BotaoFeedback soIcone={!soEtiq} classeBotao={administracaoAberta ? 'estreito:hidden' : ''} />
              {/* A Auditoria saiu daqui: virou cartão dentro de Administração,
                  junto do resto que é da CONTA (equipe, assinatura, relatórios).
                  No cabeçalho ela competia por espaço com o seletor de estoque e
                  o status de sincronização num tablet, e ninguém consulta trilha
                  de auditoria no meio do serviço — é gesto de gestão. */}
              {/* ⚠️ O NOME ABRE A CONTA, NÃO SAI MAIS DELA (Lote 3, 14/10/2026):
                  tocar no próprio nome encerrava a sessão — o gesto que a
                  pessoa faz para ver "quem está logado" era o de sair. */}
              <button onClick={() => setVendoConta(true)} aria-label={`Conta de ${nomeExibicao}`}
                className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center flex-shrink-0 active:scale-95 transition-transform
                           focus-visible:outline focus-visible:outline-2 focus-visible:outline-polo-gold">
                <span aria-hidden="true" className="w-7 h-7 rounded-full bg-polo-gold text-polo-navy text-sm font-bold flex items-center justify-center">
                  {nomeExibicao.slice(0, 1).toUpperCase()}
                </span>
              </button>
            </div>
          )}
        </div>
      </header>
      {/* ⚠️ SEM MARCA D'ÁGUA ATRÁS DAS LISTAS (redesign, 25/11/2026): o emblema
          no fundo atrapalhava a leitura dos cartões */}
      {vendoConta && (
        <Dialogo aoFechar={() => setVendoConta(false)} titulo="Sua conta"
          forma="caixa" largura="sm" camada={130} respiro="p5" classeCaixa="space-y-4">
          <>
            <div className="text-sm text-gray-700 space-y-0.5">
              <p className="font-bold text-polo-navy">{nomeExibicao}</p>
              {cargoLegivel && <p>{cargoLegivel}</p>}
              {nomeConta && <p className="text-gray-600">{nomeConta}</p>}
            </div>
            {pendencias > 0 && (
              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {plural(pendencias, 'lançamento ainda não subiu', 'lançamentos ainda não subiram')} para a nuvem.
                {online && motivoDaEspera ? ` ${motivoDaEspera}` : ''}
              </p>
            )}
            {recusados > 0 && (
              <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-2">
                <p>
                  {plural(recusados, 'lançamento não foi aceito', 'lançamentos não foram aceitos')} pelo servidor.
                  Está guardado só neste aparelho. A Administração mostra o motivo.
                </p>
                <button type="button" onClick={() => { retentarMortos(); toast('Tentando enviar de novo…', 'info'); }}
                  className="w-full min-h-11 rounded-xl bg-polo-navy text-polo-gold font-bold text-sm">
                  Tentar de novo
                </button>
              </div>
            )}
            <button type="button" onClick={sair} disabled={saindo}
              className="w-full min-h-11 rounded-xl border-2 border-red-700 text-red-700 font-bold text-sm disabled:opacity-60">
              {saindo ? 'Enviando o que falta…' : 'Sair da conta'}
            </button>
          </>
        </Dialogo>
      )}
      {trocandoModulo && (
        // "Trocar de estoque" era o nome errado: a lista tem as cozinhas E a
        // Administração, que não é estoque.
        <Dialogo aoFechar={() => setTrocandoModulo(false)} titulo={soEtiq ? 'Unidade' : 'Ir para'}
          forma="caixa" largura="sm" camada={130} respiro="p5" classeCaixa="space-y-4">
          <>
            <SeletorModulo soUnidades={soEtiq} aoEscolher={(id) => {
              setTrocandoModulo(false);
              // Na Administração, escolher uma cozinha precisa LEVAR até ela:
              // trocar o estoque aberto sem navegar deixava a pessoa parada na
              // mesma tela de gestão, achando que o toque não funcionou.
              if (emAdmin && id !== 'administracao') navigate('/');
            }} />
            <p className="text-xs text-gray-600">A escolha fica guardada neste aparelho.</p>
          </>
        </Dialogo>
      )}
      <main className="flex-1 p-4 max-w-2xl lg:max-w-4xl mx-auto w-full relative">
        {/* O guia saiu daqui e passou a ser chamado só pelo Dashboard: ele é o
            PROGRESSO DO TURNO, pertence ao Início. No Layout ele aparecia em
            TODA tela — inclusive na Administração, oferecendo quatro links que
            jogavam a pessoa dentro de uma cozinha a partir da gestão — e
            repetia, dentro de Registrar, os mesmos destinos dos cartões. */}
        {children}
      </main>
      {/* Só a operação tem barra. A da Administração tinha dois itens — "Início"
          e "Voltar ao estoque" — e o segundo era destino repetido do seletor do
          cabeçalho. Tirando ele sobrava uma aba sozinha ocupando a largura toda,
          que lê como tela quebrada; então a barra inteira saiu. */}
      {!emAdmin && <NavBar soEtiquetas={soEtiq} />}
    </div>
  );
}

// ── "Fecha em 0:45" (redesign, 25/11/2026) ─────────────────────────────
// A Administração fecha sozinha com 3 minutos parada. O contador aparece SÓ
// no último minuto: antes disso o tempo volta a 3:00 a cada toque e ficaria
// mudando à toa no topo da tela.
function FechaEm() {
  const { admFechaEm } = useAuth();
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const restam = Math.max(0, Math.ceil(((admFechaEm?.() || 0) - agora) / 1000));
  if (!restam || restam > 60) return null;
  return (
    <span role="timer" aria-live="off" aria-label={`A Administração fecha em ${restam} segundos`}
      className="min-h-11 px-3 rounded-full bg-white/10 text-white text-xs font-bold flex items-center gap-1.5 flex-shrink-0">
      <Icon name="relogio" size={14} />Fecha em 0:{String(restam).padStart(2, '0')}
    </span>
  );
}
