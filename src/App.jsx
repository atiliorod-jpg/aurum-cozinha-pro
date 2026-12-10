import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth, lerMaiorHora } from './store/AuthContext';
import { portaoSemInternet, agoraConfiavel } from './utils/semInternet';
import ConecteInternet from './components/ConecteInternet';
import DuasEtapas from './components/DuasEtapas';
import { statusAssinatura, produtoDe } from './utils/assinatura';
import SeletorModulo from './components/SeletorModulo';
import { temRecurso } from './utils/modulos';
import { pode, podeAbrirAdministracao } from './utils/permissoes';
import { AppProvider, useApp } from './store/AppContext';
import { OperadorProvider } from './store/OperadorContext';
import { UIProvider, useUI } from './store/UIContext';
import { fmtData, isoLocal, plural } from './utils/formatters';
import PwaUpdatePrompt from './components/PwaUpdatePrompt';
import PwaInstallPrompt from './components/PwaInstallPrompt';
import EtiquetaPrint from './components/EtiquetaPrint';
import AvisoVencimento from './components/AvisoVencimento';
import NovidadesPopup from './components/NovidadesPopup';
import Login from './pages/Login';
// ⚠️ SOB DEMANDA TAMBÉM (Lote 10 da auditoria, 15/10/2026): nova senha,
// pagamento, novidades, termos, Meus itens e Impressas não são a primeira
// tela de ninguém. Saíram do pacote da primeira abertura (−20 KB comprimidos,
// medido). A tela de imprimir e o login continuam no pacote principal.
const NovaSenha = lazy(() => import('./pages/NovaSenha'));
const Pagamento = lazy(() => import('./pages/Pagamento'));
// o 4º aparelho (M64): só carrega quando a conta passa do limite
const AparelhoAMais = lazy(() => import('./components/AparelhoAMais'));
import Etiquetas from './pages/Etiquetas';
const Novidades = lazy(() => import('./pages/Novidades'));
const Termos = lazy(() => import('./pages/Termos'));
const Itens = lazy(() => import('./pages/etiquetas/Itens'));
import { produtoAtivo, soEtiquetas as ehSoEtiquetas } from './utils/produto';
import Icon from './components/Icons';
import FaixaTopo from './components/FaixaTopo';
import { ComSenha } from './components/SenhaDaAdministracao';
// Páginas pesadas carregam sob demanda (code-split): primeiro load menor no tablet
// ⚠️ AS TELAS DO PLANO COMPLETO SÓ BAIXAM QUANDO ALGUÉM ABRE UMA DELAS.
// Elas eram importadas direto, então o cliente do Aurum Etiquetas — que nunca
// vai poder abrir nenhuma — carregava as doze no primeiro acesso, dentro do
// pacote principal. Numa cozinha com internet ruim isso é o tempo de espera da
// primeira abertura, no produto que está sendo vendido.
// O ramo do Etiquetas já estava separado logo abaixo; faltava só o `lazy`.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Estoque = lazy(() => import('./pages/Estoque'));
const Registrar = lazy(() => import('./pages/Registrar'));
const Historico = lazy(() => import('./pages/Historico'));
const Compras = lazy(() => import('./pages/Compras'));
const Entradas = lazy(() => import('./pages/Entradas'));
const Saidas = lazy(() => import('./pages/Saidas'));
const Producao = lazy(() => import('./pages/Producao'));
const Inventario = lazy(() => import('./pages/Inventario'));
const AparasPerdas = lazy(() => import('./pages/AparasPerdas'));
const Auditoria = lazy(() => import('./pages/Auditoria'));
const FecharTurno = lazy(() => import('./pages/FecharTurno'));
const Validades = lazy(() => import('./pages/Validades'));
const Relatorio = lazy(() => import('./pages/Relatorio'));
const Admin = lazy(() => import('./pages/Admin'));
const Administracao = lazy(() => import('./pages/Administracao'));
const AdministracaoGrupo = lazy(() => import('./pages/AdministracaoGrupo'));
const Financeiro = lazy(() => import('./pages/Financeiro'));
const Estoques = lazy(() => import('./pages/Estoques'));
const Balanco = lazy(() => import('./pages/Balanco'));
// Os dois planos usam a mesma tela; ela só baixa quando alguém abre.
const RelatorioEtiquetas = lazy(() => import('./pages/RelatorioEtiquetas'));
// reimprimir é LIVRE (23/11/2026): a porta é o botão na tela Imprimir
const Reimprimir = lazy(() => import('./pages/Reimprimir'));
// o registro de desperdício (24/11/2026, o checklist do Magurō)
const Desperdicio = lazy(() => import('./pages/Desperdicio'));
const RelatorioDesperdicio = lazy(() => import('./pages/RelatorioDesperdicio'));
// Baixa pela etiqueta (M59): só o Pro imprime QR, então só o Pro tem a tela
const LerEtiquetas = lazy(() => import('./pages/LerEtiquetas'));

// Rota restrita a um cargo mínimo (gerencia/diretoria)
// ⚠️ DESDE 23/11/2026 quem não pode vê a SENHA DA ADMINISTRAÇÃO (ComSenha),
// e não é mais mandado de volta: com a senha, a tela abre ali mesmo.
function Restrito({ cargo = 'gerencia', titulo = 'Administração', children }) {
  const { temPermissao } = useAuth();
  return <ComSenha liberado={temPermissao(cargo)} titulo={titulo}>{children}</ComSenha>;
}

// Tela de carregamento (enquanto verifica a sessão na nuvem)
function Splash({ texto = 'Carregando…' }) {
  return (
    <div className="min-h-screen bg-polo-navy flex flex-col items-center justify-center gap-5 p-6">
      <img src={`${import.meta.env.BASE_URL}logo-aurum.png`} alt="Aurum"
        className="w-24 h-24 rounded-2xl ring-1 ring-polo-gold/30 object-cover animate-pulse" />
      <p className="text-white/90 text-sm">{texto}</p>
    </div>
  );
}

// Faixa fixa de aviso quando o super-admin está vendo os dados de um cliente.
// Âmbar = somente leitura; vermelha = cliente autorizou EDITAR (24h).
function BannerSuporte({ nome, podeMexer, onSair }) {
  return (
    <FaixaTopo className={`px-4 py-0.5 flex items-center justify-between gap-3 shadow-md
      ${podeMexer ? 'bg-red-700 text-red-50' : 'bg-amber-500 text-amber-950'}`}>
      <p className="text-xs font-semibold min-w-0 truncate">
        Modo suporte — <strong>{nome || 'cliente'}</strong> {podeMexer ? '(EDITANDO a conta do cliente)' : '(somente leitura)'}
      </p>
      <button onClick={onSair}
        className={`font-bold text-xs px-3 min-h-11 my-0.5 rounded-lg whitespace-nowrap flex-shrink-0
          ${podeMexer ? 'bg-red-950 text-red-50' : 'bg-amber-950 text-amber-50'}`}>
        Sair do modo suporte
      </button>
    </FaixaTopo>
  );
}

// Tela cheia quando teste/assinatura venceram OU a conta foi suspensa —
// só a página Assinatura fica acessível (dados sempre preservados)
function BloqueioAssinatura({ podeAssinar, bloqueado, aguardando, eraAssinante = false, onSair }) {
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
  return (
    <div className="min-h-screen bg-polo-navy flex flex-col items-center justify-center gap-4 p-6 text-center">
      {/* ⚠️ TRÊS SITUAÇÕES DIFERENTES, e antes duas delas diziam a mesma coisa.
          Desde a M41 a conta nasce SEM acesso, esperando a Aurum liberar — e
          essa pessoa via "Seu período de teste terminou / continue de onde
          parou", uma frase sobre um passado que ela não tem, logo depois de
          pagar. Quem nunca entrou não é quem foi embora. */}
      <span className="w-14 h-14 rounded-2xl bg-polo-gold/15 text-polo-gold flex items-center justify-center" aria-hidden="true"><Icon name={bloqueado ? 'cadeado' : aguardando ? 'suporte' : 'relogio'} size={28} /></span>
      <p className="text-polo-gold font-bold text-lg">
        {bloqueado ? 'Conta suspensa'
          : aguardando ? 'Falta liberarmos o seu acesso'
          // quem PAGOU e deixou vencer não fez "teste" nenhum (28/09/2026)
          : eraAssinante ? 'Sua assinatura venceu'
          : 'Seu período de teste terminou'}
      </p>
      <p className="text-white/80 text-sm max-w-xs">
        {bloqueado
          ? 'O acesso desta conta foi suspenso pela administração. Os seus dados estão guardados e seguros — fale com o suporte Aurum para reativar.'
          : aguardando
            ? 'Sua conta foi criada. Chame a Aurum no WhatsApp que liberamos na hora — normalmente em minutos, no horário comercial.'
            : eraAssinante
              ? 'Os seus dados estão guardados e seguros. Renove o plano para continuar exatamente de onde parou.'
              : 'Os seus dados estão guardados e seguros. Assine o plano para continuar usando o sistema exatamente de onde parou.'}
      </p>
      {/* ⚠️ Quem está esperando precisa de um caminho, não de um botão de
          pagar: ele já pagou, ou combinou de pagar. O caminho é o WhatsApp,
          que é onde a venda acontece de verdade. */}
      {aguardando && (
        <a href="https://wa.me/5581998184489?text=Ol%C3%A1%21%20Criei%20minha%20conta%20no%20Aurum%20e%20preciso%20liberar%20o%20acesso."
          target="_blank" rel="noopener noreferrer"
          className="bg-polo-gold text-polo-navy font-bold px-6 py-3 rounded-xl min-h-11 flex items-center">
          Falar com a Aurum no WhatsApp
        </a>
      )}
      {/* ⚠️ NÃO CITE CAMINHO DE TELA no ramo de baixo. Antes dizia "assinar em
          Configurações → Assinatura", e esse caminho não existe em nenhum dos
          dois produtos: a Assinatura é um cartão da Administração, que só a
          conta dona abre — justamente quem NÃO está lendo esta frase. Mandar a
          pessoa procurar um menu que ela não alcança faz ela concluir que o
          app está quebrado. */}
      {aguardando ? null : podeAssinar ? (
        <Link to="/pagamento" className="bg-polo-gold text-polo-navy font-bold px-6 py-2.5 rounded-xl">
          Ver plano e assinar
        </Link>
      ) : (
        <p className="text-white/80 text-xs max-w-xs">Só a conta dona do restaurante consegue assinar. Avise a diretoria para liberar o acesso.</p>
      )}
      <div className="flex flex-col items-center gap-2.5 mt-2 pt-4 border-t border-white/15 w-full max-w-xs">
        <p className="text-white/70 text-xs">
          Seus dados continuam seus. Baixe uma cópia quando quiser.
        </p>
        <button onClick={exportarBackup}
          className="border border-white/40 text-white font-semibold text-xs px-5 py-2.5 rounded-xl min-h-11">
          ↓ Baixar meus dados
        </button>
      </div>
      <button onClick={onSair} className="text-white/70 text-xs underline underline-offset-2 mt-1">Sair da conta</button>
    </div>
  );
}

function Rotas() {
  const { sessao, carregando, logout, recuperando, impersonando, sairImpersonacao, derrubado, limparDerrubado, temPermissao, cadastroPendenteErro,
          confirmacao, reconfirmar, nivelLogin, verificarNivel, administracaoComSenha, aparelho } = useAuth();
  // marca de que este aparelho já escolheu o estoque de trabalho
  const [escolheuModulo, setEscolheuModulo] = useState(() => {
    try { return !!localStorage.getItem('pe::modulo'); } catch { return true; }
  });
  const { toast } = useUI();
  const { pathname } = useLocation();
  const { modulo, permissoes } = useApp();
  // Produto EFETIVO: no modo suporte manda o do cliente, não o do super-admin
  // (que não tem restaurante e cairia em 'completo').
  const soEtiquetas = ehSoEtiquetas(produtoAtivo(sessao, impersonando));
  // Capacidade configurável (matriz de permissões da diretoria) — diretoria e
  // super-admin sempre podem; cozinha/gerência seguem permissoes.
  const can = (cap) => pode(sessao, permissoes, cap);
  // A Administração abre? Com a senha ligada (M62 ou demonstração): só com ela
  // aberta neste aparelho. Banco sem a M62: a regra de antes.
  const admLiberada = administracaoComSenha ? temPermissao('diretoria') : podeAbrirAdministracao(sessao, permissoes);

  // ⚠️ ENTRAR (OU SAIR) ABRE NO TOPO (auditoria 10/12/2026). A tela de entrada
  // e a primeira tela do app têm o MESMO endereço (/), então o
  // TopoAoTrocarDeTela não percebe a troca: no celular, quem rolava a entrada
  // até "Entrar" ou até a demonstração caía no app já rolado, com as abas
  // Etiquetas/Desperdício escondidas atrás do cabeçalho.
  const quemEntrou = sessao ? `${sessao.restauranteId || ''}|${sessao.demo ? 'demo' : ''}|${sessao.produto || ''}` : '';
  useEffect(() => { try { window.scrollTo(0, 0); } catch { /* sem window */ } }, [quemEntrou]);

  // Boas-vindas (flag gravada no cadastro/aceite de convite, antes da sessão montar)
  useEffect(() => {
    if (!sessao?.restauranteId || sessao.demo) return;
    let flag = null;
    try { flag = sessionStorage.getItem('aurum_boasvindas'); sessionStorage.removeItem('aurum_boasvindas'); } catch { /* sem storage */ }
    if (flag === 'novo') {
      const st = statusAssinatura(sessao);
      // isoLocal, não toISOString: em Brasília o fim do teste caía no dia
      // seguinte na tela e o cliente contava com um dia que não tinha.
      // ⚠️ O NOME SAI DA CONTA, não é cravado. Esta linha dizia "Bem-vindo ao
      // Aurum Cozinha Pro" para quem tinha acabado de comprar o Aurum
      // Etiquetas — o nome do produto que a própria tela de cadastro mostrou
      // em cinza, com selo "em breve", mais caro. E prometia "tudo liberado",
      // que nesse plano é falso. É a pior hora possível para errar o nome do
      // que a pessoa comprou.
      const prod = produtoDe(sessao);
      const ate = st.ate ? ` até ${fmtData(isoLocal(new Date(st.ate)))}` : '';
      toast(soEtiquetas
        ? `Bem-vindo ao ${prod.label}! Comece cadastrando seus itens em Meus itens.`
        : `Bem-vindo ao ${prod.label}! Teste grátis com tudo liberado${ate}.`,
        'sucesso', { duracao: 8000 });
    } else if (flag === 'convite') {
      toast(`Você entrou no restaurante ${sessao.restauranteNome || ''} como ${sessao.cargo}. Bom trabalho!`, 'sucesso', { duracao: 7000 });
    }
  }, [sessao, soEtiquetas, toast]);

  // ⚠️ /termos é PÚBLICA e vem ANTES de tudo: precisa abrir sem login, para
  // quem ainda está decidindo, e sem depender de sessão carregada. Também abre
  // logada, para o cliente reler o que aceitou. Um contrato que só existe
  // dentro do app depois de entrar não serve como contrato.
  // (as três telas abaixo carregam sob demanda desde o Lote 10: precisam da
  // sua própria espera, porque ficam fora do Suspense das rotas)
  if (pathname.endsWith('/termos')) return <Suspense fallback={<Splash />}><Termos /></Suspense>;

  if (carregando) return <Splash />;
  // Veio do link de recuperação de senha → tela de nova senha (tem prioridade)
  if (recuperando) return <Suspense fallback={<Splash />}><NovaSenha /></Suspense>;
  // ⚠️ ESTE APARELHO FOI TIRADO DA CONTA (M64): alguém, na Administração de
  // outro aparelho, liberou a vaga dele. A entrada diz o que houve, em vez de
  // o app só voltar para o login sem explicação.
  if (derrubado) {
    return (
      <div className="min-h-screen bg-polo-navy flex flex-col items-center justify-center gap-4 p-6 text-center">
        <span className="w-14 h-14 rounded-2xl bg-polo-gold/15 text-polo-gold flex items-center justify-center" aria-hidden="true"><Icon name="celular" size={28} /></span>
        <p className="text-polo-gold font-bold text-lg">Este aparelho saiu da conta</p>
        <p className="text-white/80 text-sm max-w-xs">A vaga dele foi liberada na Administração.</p>
        <button onClick={limparDerrubado} className="bg-polo-gold text-polo-navy font-bold px-6 min-h-12 rounded-xl">
          Entrar novamente
        </button>
      </div>
    );
  }
  if (!sessao) return <Login />;

  // ⚠️ VERIFICAÇÃO EM DUAS ETAPAS DO SUPER-ADMIN (M51, pedido do dono): o
  // painel abre TODAS as contas. Antes dele, o código do aplicativo
  // autenticador — e o banco só reconhece o super-admin com ele (aal2).
  if (sessao.eSuperAdmin && !sessao.demo) {
    if (nivelLogin === null) return <Splash />;
    // não deu para ler o nível (token vencido, internet voltando): pede internet
    if (nivelLogin === 'sem-rede') return <ConecteInternet motivo="painel" aoTentar={verificarNivel} aoSair={logout} />;
    if (nivelLogin !== 'aal2') return <DuasEtapas aoConcluir={verificarNivel} aoSair={logout} />;
  }

  // Acesso revogado: some do app com explicação, em vez de deixar a pessoa
  // navegando numa conta que o banco recusa em toda operação.
  if (sessao.desativado) {
    return (
      <div className="min-h-screen bg-polo-navy flex flex-col items-center justify-center gap-4 p-6 text-center">
        <span className="w-14 h-14 rounded-2xl bg-polo-gold/15 text-polo-gold flex items-center justify-center" aria-hidden="true"><Icon name="cadeado" size={28} /></span>
        <p className="text-polo-gold font-bold text-lg">Acesso desativado</p>
        <p className="text-white/80 text-sm max-w-xs">
          O seu acesso a este restaurante foi desativado pela gerência. Fale com a diretoria
          se precisar voltar a usar o sistema.
        </p>
        <button onClick={logout} className="bg-polo-gold text-polo-navy font-bold px-6 py-2.5 rounded-xl">
          Sair
        </button>
      </div>
    );
  }

  // ⚠️ SEM INTERNET E SEM SESSÃO GUARDADA NÃO É "CADASTRO INCOMPLETO": a busca
  // do perfil falhou por falta de rede. Antes caía na tela de baixo, que
  // manda sair e pedir convite — para quem só está sem Wi-Fi.
  if (sessao.semConexao) return <ConecteInternet motivo="nunca" aoTentar={reconfirmar} aoSair={logout} />;

  // Conta autenticada mas sem perfil/cargo (cadastro interrompido).
  // Super-admin é exceção: acessa o painel mesmo sem restaurante próprio.
  if (!sessao.cargo && !sessao.eSuperAdmin) {
    // ⚠️ Com a confirmação de e-mail ligada, o restaurante é criado quando a
    // pessoa volta do link — e essa criação pode falhar (o CNPJ pode ter sido
    // tomado no intervalo). Antes esta tela dizia sempre "peça um convite à
    // diretoria", que para quem acabou de se cadastrar não quer dizer nada.
    // Agora, quando há motivo conhecido, ele é mostrado.
    const motivo = cadastroPendenteErro || '';
    const cnpjTomado = /cnpj/i.test(motivo);
    return (
      <div className="min-h-screen bg-polo-navy flex flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-polo-gold font-bold text-lg">
          {motivo ? 'Não consegui criar o restaurante' : 'Cadastro incompleto'}
        </p>
        <p className="text-white/80 text-sm max-w-xs">
          {cnpjTomado
            ? 'Já existe uma conta usando este CNPJ. Se o restaurante é seu, entre com a conta que já existe; se foi engano, fale com o suporte Aurum pelo WhatsApp.'
            : motivo
              ? `${motivo} Sua conta de acesso está criada — fale com o suporte Aurum pelo WhatsApp que resolvemos sem você perder nada.`
              : 'Sua conta foi criada mas ainda não está vinculada a um restaurante. Saia e entre novamente, ou peça um novo convite à diretoria.'}
        </p>
        <button onClick={logout} className="bg-polo-gold text-polo-navy font-bold px-6 py-2.5 rounded-xl">Sair</button>
      </div>
    );
  }

  // Teste de TESTE_DIAS dias: vencido → bloqueio visual (dados preservados).
  // Superadmin/impersonação/demo são isentos (statusAssinatura resolve).
  // ⚠️ LIMITE DO USO SEM INTERNET (pedido do dono, 23/09/2026): até 72 h
  // desde a última confirmação da assinatura, e relógio atrasado não passa.
  // Vem ANTES do vencimento: conectar pode mostrar um pagamento que a Aurum
  // já registrou.
  const semNet = portaoSemInternet({ sessao, confirmacao, maiorHoraVista: lerMaiorHora(), isento: !!impersonando });
  if (!semNet.ok) return <ConecteInternet motivo={semNet.motivo} aoTentar={reconfirmar} aoSair={logout} />;

  // A data de vencimento é comparada com a hora CONFIÁVEL — a do aparelho
  // corrigida pela diferença medida contra o servidor. Relógio atrasado de
  // propósito não estica a assinatura.
  const plano = impersonando ? { ok: true, tipo: 'isento' } : statusAssinatura(sessao, agoraConfiavel(confirmacao?.desvioMs));
  if (!plano.ok) {
    const bloqueado = plano.tipo === 'bloqueado';
    // conta suspensa: nem a página de assinatura resolve (reativação é com o suporte)
    if (bloqueado) return <BloqueioAssinatura bloqueado podeAssinar={false} onSair={logout} />;
    return (
      <Suspense fallback={<Splash />}>
      <Routes>
        <Route path="/pagamento" element={temPermissao('gerencia') ? <Pagamento /> : <BloqueioAssinatura podeAssinar={false} onSair={logout} />} />
        <Route path="*" element={<BloqueioAssinatura aguardando={plano.tipo === 'aguardando'} eraAssinante={!!sessao?.assinaturaAte} podeAssinar={temPermissao('gerencia')} onSair={logout} />} />
      </Routes>
      </Suspense>
    );
  }

  // ⚠️ APARELHOS CONECTADOS (M64, 24/11/2026): o Etiquetas inclui 3 na mesma
  // conta. O 4º espera aqui — com o Pix do aparelho a mais, ou liberando a
  // vaga de um que não se usa. Quem decide é o banco (registrar_aparelho); o
  // modo suporte e a demonstração nem perguntam.
  if (aparelho?.situacao === 'aguardando' && !impersonando && !sessao?.demo) {
    return <Suspense fallback={<Splash />}><AparelhoAMais aoSair={logout} /></Suspense>;
  }

  // Primeiro acesso NESTE aparelho: pergunta em qual estoque a pessoa trabalha.
  // Depois disso a escolha fica lembrada (e dá para trocar pelo cabeçalho).
  // ⚠️ No plano Etiquetas não existe escolha: há um contexto só. Perguntar
  // "onde você vai trabalhar?" para quem comprou só etiquetas é pedir uma
  // decisão que não existe — e ainda arriscaria o aparelho ficar apontado para
  // um estoque que aquela conta não usa.
  // ⚠️ O SUPER-ADMIN NÃO TEM COZINHA. A conta existe para operar o negócio —
  // planos, assinaturas, suporte, restauração — e nada disso passa por
  // "onde você vai trabalhar?". Pior: com um estoque próprio escolhido, o
  // painel vira mais uma tela dentro de uma cozinha vazia, e quem atende passa
  // a olhar para números que não são de cliente nenhum.
  // As telas de cozinha continuam existindo para ele: aparecem no MODO
  // SUPORTE, dentro da conta do cliente, com os dados do cliente — que é o
  // único lugar onde elas dizem alguma coisa. E há o botão de demonstração no
  // painel, para ver como o app se comporta na entrada.
  const superAdminSemCliente = sessao?.eSuperAdmin && !impersonando;
  if (!escolheuModulo && !soEtiquetas && !superAdminSemCliente) {
    return <SeletorModulo comoTela aoEscolher={() => setEscolheuModulo(true)} />;
  }

  // ⚠️ SÓ A ROTA "/" ERA DESVIADA PARA O PAINEL, e o resto ficou aberto: o
  // super-admin que caísse em /registrar, /validades ou /etiquetas via uma
  // COZINHA VAZIA, com a barra de abas do cliente — abas que não são dele, num
  // restaurante que não existe. Aconteceu com o dono ao trocar de conta: o
  // caminho em que ele estava continuava valendo depois do login novo.
  //
  // As telas de cozinha continuam existindo para ele no MODO SUPORTE, dentro
  // da conta do cliente, que é o único lugar onde elas dizem alguma coisa.
  // Fora dali, o painel é a casa dele.
  if (superAdminSemCliente && !/\/(admin|novidades)$/.test(pathname)) {
    return <Navigate to="/admin" replace />;
  }

  return (
    <>
      {impersonando && <BannerSuporte nome={impersonando.restauranteNome} podeMexer={impersonando.podeMexer} onSair={sairImpersonacao} />}
      {/* Faixa do modo demonstração — lembra o visitante que nada é salvo */}
      {sessao?.demo && (
        <FaixaTopo className="px-4 py-0.5 flex items-center justify-between gap-3 shadow-md bg-polo-gold text-polo-navy">
          <p className="text-xs font-semibold min-w-0 truncate">Demonstração — dados de exemplo, nada é salvo</p>
          {/* ⚠️ RECARREGA quando a demonstração foi aberta pelo painel. O
              logout do modo demonstração zera a sessão em memória, mas a do
              Supabase continua viva — sem o reload o super-admin caía na tela
              de login com a conta ainda logada por baixo. Recarregando, o app
              relê a sessão e volta sozinho para o painel. */}
          <button onClick={async () => {
            let doPainel = false;
            try {
              doPainel = sessionStorage.getItem('aurum_demo_do_painel') === '1';
              sessionStorage.removeItem('aurum_demo_do_painel');
            } catch { /* sem storage */ }
            await logout();
            if (doPainel) window.location.reload();
          }}
            className="font-bold text-xs px-3 min-h-11 my-0.5 rounded-lg whitespace-nowrap flex-shrink-0 bg-polo-navy text-polo-gold">
            Sair da demo
          </button>
        </FaixaTopo>
      )}
      {/* Faixa do período de teste (some quando a assinatura é ativada) */}
      {plano.tipo === 'teste' && (
        <Link to="/pagamento" className="block bg-polo-gold text-polo-navy text-center text-xs font-bold px-4 py-1.5 print:hidden">
          Período de teste: {plural(plano.diasRestantes, 'dia restante', 'dias restantes')}. Toque para assinar.
        </Link>
      )}
      {/* Contrato parcelado vencido, dentro dos 10 dias de tolerância (M45):
          o app segue aberto, mas a data do corte fica escrita na cara. */}
      {plano.tipo === 'atraso' && (
        <Link to="/pagamento" className="block bg-red-700 text-white text-center text-xs font-bold px-4 py-1.5 print:hidden">
          Pagamento em atraso há {plural(plano.diasAtraso, 'dia', 'dias')}. O acesso será suspenso em{' '}
          {fmtData(isoLocal(new Date(plano.suspendeEm)))}. Toque para pagar.
        </Link>
      )}
      <Suspense fallback={<Splash texto="Abrindo…" />}>
      {/* ⚠️ ÁRVORE DE ROTAS PRÓPRIA para o plano Aurum Etiquetas.
          É um `if` no topo, e NÃO `produtoTem` espalhado em 25 <Route>. Além
          de ruidoso, o gate por rota faria a experiência parecer "o app
          completo com telas escondidas" — exatamente o que o dono vetou ao
          pedir "um sistema bem estruturado apenas de etiquetas".
          Tudo que não está aqui cai no Início: link antigo, favorito ou URL
          digitada não podem abrir tela de um produto que a conta não comprou. */}
      {soEtiquetas ? (
        <Routes>
          {/* ⚠️ `/` É a tela de imprimir. Não existe "Início" separado: eram a
              mesma coisa, e num app cuja função é imprimir etiqueta a tela de
              abertura é a de imprimir.
              ⚠️ NÃO existe /validades aqui. Este produto imprime a data na
              etiqueta; ele não acompanha o que está vencendo — isso é o Aurum
              Cozinha Pro. /etiquetas continua atendendo por compatibilidade
              (link antigo, favorito) e leva para o mesmo lugar. */}
          <Route path="/"           element={<Etiquetas />} />
          <Route path="/etiquetas"  element={<Navigate to="/" replace />} />
          {/* ⚠️ DESPERDÍCIO (24/11/2026, pedido do dono): o checklist do Magurō,
              com a mesma base (itens, equipe). Livre como imprimir; o relatório
              fica na Administração, com a senha. */}
          <Route path="/desperdicio" element={<Desperdicio />} />
          {/* ⚠️ JEITO DO MAGURŌ (23/11/2026): Meus itens, a Administração e o
              relatório pedem a SENHA DA ADMINISTRAÇÃO (ComSenha) — em vez de
              mandar de volta, a tela trava ali e abre com a senha. */}
          <Route path="/itens"      element={<ComSenha liberado={can('gerenciarProdutos')} titulo="Meus itens"><Itens /></ComSenha>} />
          {/* ⚠️ Por CAPACIDADE (`verImpressas`), como as demais telas: quem
              decide é o dono, na matriz de acessos. Ela nasce LIGADA para
              cozinha e gerência — a etiqueta rasga na mão de quem está de
              plantão —, mas a tela também mostra quanto a casa imprimiu por
              dia, semana e mês, e isso é informação de gestão que o dono pode
              querer fechar. A trava por URL direta continua valendo. */}
          {/* ⚠️ REIMPRIMIR É LIVRE (23/11/2026, pedido do dono): a lista do que
              saiu, sem senha — a porta é o botão ao lado de "Imprimindo como".
              O relatório (totais, Apagar) é da Administração, com a senha. */}
          <Route path="/impressas"  element={can('verImpressas') ? <Reimprimir /> : <Navigate to="/" replace />} />
          <Route path="/relatorio-etiquetas" element={<ComSenha liberado={can('verRelatorioEtiquetas')} titulo="Relatório de etiquetas"><RelatorioEtiquetas /></ComSenha>} />
          <Route path="/relatorio-desperdicio" element={<ComSenha liberado={can('verRelatorioEtiquetas')} titulo="Relatório de desperdício"><RelatorioDesperdicio /></ComSenha>} />
          {/* ⚠️ Estava SEM TRAVA: qualquer pessoa logada — inclusive o
              cozinheiro que entrou por convite — mudava temperatura, tamanho
              de etiqueta, dados do estabelecimento, suporte remoto e
              assinatura. No app completo a tela equivalente é protegida; aqui
              tinha passado. `Restrito` é o mesmo helper de /pagamento, e
              temPermissao deixa o super-admin entrar (o suporte precisa). */}
          {/* ⚠️ Por CAPACIDADE, não por cargo — o dono passou a poder delegar a
              Administração. A trava por URL direta continua existindo: quem
              não tem a chave é mandado de volta, como sempre. */}
          <Route path="/administracao" element={<ComSenha liberado={admLiberada} titulo="Administração"><Administracao /></ComSenha>} />
          <Route path="/administracao/:grupo" element={<ComSenha liberado={admLiberada} titulo="Administração"><AdministracaoGrupo /></ComSenha>} />
          {/* ⚠️ ERA A ADMINISTRAÇÃO DESTE PLANO (Ajustes). Virou a mesma
              Administração do Pro, em grupos (Lote 4, 14/10/2026); o endereço
              antigo continua chegando nela. */}
          <Route path="/ajustes"    element={<Navigate to="/administracao" replace />} />
          <Route path="/pagamento"  element={<Restrito titulo="Planos e pagamento"><Pagamento /></Restrito>} />
          {/* ⚠️ O PAINEL PRECISA EXISTIR AQUI TAMBÉM. Esta tabela de rotas
              manda `*` para `/`, então sem esta linha o /admin simplesmente
              não existia no plano Etiquetas — e um super-admin cuja própria
              conta estivesse neste produto ficava TRANCADO FORA do painel, sem
              caminho de volta pela interface. A saída seria mexer no banco. */}
          <Route path="/admin"      element={sessao?.eSuperAdmin ? <Admin /> : <Navigate to="/" replace />} />
          <Route path="/novidades"  element={<Novidades />} />
          <Route path="*"           element={<Navigate to="/" replace />} />
        </Routes>
      ) : (
      /* key={modulo}: trocar de estoque REMONTA as páginas. Sem isto o estado
          local sobrevive — a contagem digitada na Produção continuava na tela
          do Seco e podia ser salva com produtos que não existem lá. */
      <Routes key={modulo}>
      {/* ⚠️ `!sessao.restauranteId` SAIU da condição. Ela existia de quando o
          super-admin nunca tinha restaurante próprio; hoje, se ele tiver um
          (por teste, por engano, por ter sido dono antes), o app o largava
          numa cozinha em vez do painel — e o painel virava uma URL que só quem
          soubesse alcançava. */}
      <Route path="/" element={
        sessao?.eSuperAdmin && !impersonando
          ? <Navigate to="/admin" replace />
          : <Dashboard />
      } />
      {/* o estoque completo saiu do Início (Lote 6): o Início ficou com o urgente */}
      <Route path="/estoque" element={<Estoque />} />
      <Route path="/registrar" element={<Registrar />} />
      <Route path="/historico" element={<Historico />} />
      {/* Estas três estavam declaradas em RECURSOS_MODULO mas o gate nunca era
          aplicado: por URL direta abriam na Finalização, que não compra, não dá
          entrada avulsa e não faz saída (ela recebe da Produção e fecha turno).
          Vale escrever o motivo porque o defeito era invisível pela navegação —
          o hub Registrar já escondia os cards, então só aparecia por link
          antigo, favorito ou histórico do navegador. */}
      <Route path="/compras" element={temRecurso(modulo, 'compras') ? <Compras /> : <Navigate to="/registrar" replace />} />
      <Route path="/entradas" element={temRecurso(modulo, 'entradas') ? <Entradas /> : <Navigate to="/registrar" replace />} />
      <Route path="/saidas" element={temRecurso(modulo, 'saidas') ? <Saidas /> : <Navigate to="/registrar" replace />} />
      {/* Produção não existe fora da cozinha de produção. Já a tela de
          Apara/Perda abre em qualquer módulo que registre PERDA — sem ela, o
          que estraga no seco/finalização não tinha onde ser lançado e virava
          "consumo" no fechamento de turno. */}
      <Route path="/producao" element={temRecurso(modulo, 'producao') ? <Producao /> : <Navigate to="/registrar" replace />} />
      <Route path="/aparas" element={temRecurso(modulo, 'perdas') ? <AparasPerdas /> : <Navigate to="/registrar" replace />} />
      {/* Etiquetas não existem no Estoque Seco: o mantimento chega LACRADO e
          já etiquetado pelo fabricante. A rota não tinha gate nenhum, então
          abria por URL direta mesmo com o card escondido. */}
      <Route path="/etiquetas" element={temRecurso(modulo, 'etiquetas') ? <Etiquetas /> : <Navigate to="/registrar" replace />} />
      <Route path="/validades" element={<Validades />} />
      {/* ⚠️ BAIXA PELA ETIQUETA (M59, 30/09/2026). `/q/CÓDIGO` é o endereço
          que vai DENTRO do QR: a câmera comum do celular abre a etiqueta
          direto aqui. Sem login, a pessoa entra e cai na mesma rota. */}
      <Route path="/ler" element={<LerEtiquetas />} />
      <Route path="/q/:codigo" element={<LerEtiquetas />} />
      {/* fechamento de turno só existe na Cozinha de Finalização */}
      <Route path="/fechar-turno" element={temRecurso(modulo, 'fecharTurno') ? <FecharTurno /> : <Navigate to="/" replace />} />
      <Route path="/novidades" element={<Novidades />} />
      {/* Cadastro enxuto de itens (plano Aurum Etiquetas). Gate por
          gerenciarProdutos, a mesma capacidade que protege Config → Produtos —
          senão o cozinheiro editaria o catálogo por aqui, que é o buraco que
          esse tipo de tela nova costuma abrir. */}
      <Route path="/itens" element={<ComSenha liberado={can('gerenciarProdutos')} titulo="Meus itens"><Itens /></ComSenha>} />
      <Route path="/desperdicio" element={<Navigate to="/aparas" replace />} />
      <Route path="/fichas" element={<Navigate to="/compras" replace />} />
      {/* Contagem física NÃO existe na Finalização: lá o número de fechamento
          vem de Fechar Turno. Antes esta rota olhava só a permissão, então
          bastava o atalho de Configurações para gravar um ajuste que entrava
          no cálculo do turno e corrompia a sobra apurada. */}
      <Route path="/inventario" element={temRecurso(modulo, 'inventario')
        ? <ComSenha liberado={can('inventario')} titulo="Contagem física"><Inventario /></ComSenha> : <Navigate to="/" replace />} />
      <Route path="/relatorio" element={<ComSenha liberado={can('verRelatorio')} titulo="Relatórios"><Relatorio /></ComSenha>} />
      <Route path="/relatorio-etiquetas" element={<ComSenha liberado={can('verRelatorioEtiquetas')} titulo="Relatório de etiquetas"><RelatorioEtiquetas /></ComSenha>} />
      {/* o Etiquetas é um recorte do Pro: o relatório de desperdício (24/11/2026)
          existe aqui também. O Pro ainda registra perda em Aparas e perdas, e
          ganha a tela do desperdício na reformulação. */}
      <Route path="/relatorio-desperdicio" element={<ComSenha liberado={can('verRelatorioEtiquetas')} titulo="Relatório de desperdício"><RelatorioDesperdicio /></ComSenha>} />
      {/* ⚠️ O ETIQUETAS É UM RECORTE DO PRO, e esta tela faltava aqui (15/09):
          reimprimir com as datas originais, totais, apagar a etiqueta que
          contou errado (M44) e a porta do relatório só existiam no plano
          menor. A lista é a mesma — mesmas chaves —, então quem sobe de plano
          encontra tudo. Mesma trava do plano Etiquetas (`verImpressas`), mais
          o recurso do estoque: no Seco não se imprime etiqueta. */}
      {/* reimprimir é livre (23/11/2026): a porta é o botão na tela Imprimir */}
      <Route path="/impressas" element={temRecurso(modulo, 'etiquetas') && can('verImpressas') ? <Reimprimir /> : <Navigate to="/registrar" replace />} />
      <Route path="/auditoria" element={<ComSenha liberado={can('verAuditoria')} titulo="Histórico de mudanças"><Auditoria /></ComSenha>} />
      {/* Administração é SEÇÃO, não estoque: tem rota própria e não mexe no
          módulo aberto. A regra de acesso vem de podeAbrirAdministracao — a
          MESMA que a barra inferior e o seletor usam, para não divergirem. */}
      <Route path="/administracao" element={<ComSenha liberado={admLiberada} titulo="Administração"><Administracao /></ComSenha>} />
      <Route path="/administracao/:grupo" element={<ComSenha liberado={admLiberada} titulo="Administração"><AdministracaoGrupo /></ComSenha>} />
      {/* A rota existe para quem tem a capacidade; a própria tela explica o
          bloqueio para quem chega sem ela (o servidor já não manda os custos). */}
      <Route path="/financeiro" element={<ComSenha liberado={can('verFinanceiro')} titulo="Custos e valor do estoque"><Financeiro /></ComSenha>} />
      {/* Criar/renomear/arquivar estoque muda o que TODA a equipe enxerga — a
          tela explica o bloqueio, e a migração 22 recusa a escrita de quem não
          for diretoria (não é trava de tela). */}
      <Route path="/estoques" element={<ComSenha liberado={admLiberada} titulo="Unidades e cozinhas"><Estoques /></ComSenha>} />
      <Route path="/balanco" element={<ComSenha liberado={can('verRelatorio')} titulo="Balanço da conta"><Balanco /></ComSenha>} />
      <Route path="/pagamento" element={<Restrito titulo="Planos e pagamento"><Pagamento /></Restrito>} />
      <Route path="/configuracoes" element={<DeConfiguracoes />} />
      <Route path="/admin" element={sessao?.eSuperAdmin ? <Admin /> : <Navigate to="/" replace />} />
      {/* Sem isto, qualquer URL desconhecida renderizava TELA BRANCA — nenhuma
          rota casava e nada era desenhado. Acontece com link antigo, favorito
          de uma rota que mudou de nome, ou erro de digitação. Cai no Início,
          que sempre existe em todos os módulos. */}
      <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      )}
      </Suspense>
      <AvisoVencimento />
      <NovidadesPopup />
    </>
  );
}

// ⚠️ CONFIGURAÇÕES VIROU A ADMINISTRAÇÃO EM GRUPOS (Lote 4, 14/10/2026). Link
// antigo, favorito e o caminho decorado continuam chegando no assunto certo:
// Produtos virou Meus itens; Receitas, o grupo Estoque; Acessos, o grupo
// Equipe. Quem cai num grupo que o cargo não alcança volta para o hub.
function DeConfiguracoes() {
  const secao = new URLSearchParams(useLocation().search).get('secao');
  const destino = { produtos: '/itens', receitas: '/administracao/estoque', acessos: '/administracao/equipe' }[secao];
  return <Navigate to={destino || '/administracao'} replace />;
}

// ⚠️ TROCAR DE TELA ABRE NO TOPO (auditoria 04/11/2026). O app não voltava ao
// topo: a tela nova herdava a rolagem da anterior e abria com o começo — abas,
// filtros, a busca — escondido atrás do cabeçalho. Com âncora (#...), quem
// rola é a própria tela (Pagamento).
function TopoAoTrocarDeTela() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0);
    // ⚠️ A TELA QUE ESTÁ DE FATO ABERTA (23/11/2026). A troca de tela é uma
    // transição: enquanto a nova carrega, a ANTERIOR continua visível e
    // aceita toques. O robô (e2e/apoio.js, trocarDeTela) espera o contador
    // mudar para não tocar na tela velha — um contador, e não só o endereço,
    // porque um redirecionamento pode voltar ao endereço de antes.
    const raiz = document.documentElement;
    raiz.dataset.rota = pathname;
    raiz.dataset.trocasDeTela = String((Number(raiz.dataset.trocasDeTela) || 0) + 1);
  }, [pathname, hash]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <TopoAoTrocarDeTela />
      <UIProvider>
        <AuthProvider>
          <AppProvider>
            {/* quem está imprimindo (nome + senha da equipe) — só a tela de
                Etiquetas e a janela de imprimir leem; ver OperadorContext */}
            <OperadorProvider>
              <Rotas />
              <EtiquetaPrint />
            </OperadorProvider>
            <PwaUpdatePrompt />
            <PwaInstallPrompt />
          </AppProvider>
        </AuthProvider>
      </UIProvider>
    </BrowserRouter>
  );
}
