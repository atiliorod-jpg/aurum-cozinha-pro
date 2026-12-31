import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase, clienteAvulso, soltarAvulso } from '../lib/supabase';
import { eContaDaAurum } from '../lib/superAdmin';
import { erroDaTrocaDeSenha, erroDoPedidoDeCodigo } from '../utils/erroDaSenha';
import { nomeDoAparelho, decidirAparelho, lerAparelhoGuardado, guardarAparelho, INTERVALO_APARELHO_MS, INTERVALO_ESPERANDO_MS } from '../lib/aparelhos';
import { emailDeLogin } from '../utils/contas';
import { codigoVenceu } from '../utils/duasEtapas';
import { limparCacheLocal, limparCacheDaConta, cacheGet, cacheSet } from '../lib/cache';
import { desvioDoRelogio, horaConfiavel } from '../utils/semInternet';
import { unidadeFixaDe } from '../utils/unidades';
import { enviarPendentes, definirUsuarioDosErros } from '../lib/relatarErro';
import { statusAssinatura } from '../utils/assinatura';
import { FALHA_DE_REDE, TEXTO_SERVIDOR_FORA, textoDaFalhaDeRede, ehFalhaDeRede, textoDoErro } from '../utils/conexao';
import {
  cargoEfetivo, senhaAdmValida, ehFuncaoAusente, textoDaRecusa, SENHA_DA_DEMO, MINUTOS_PARADA_ADM,
  ERROS_ANTES_DE_ESPERAR, SEGUNDOS_DE_ESPERA_DEMO, MIN_DIGITOS_ADM, MAX_DIGITOS_ADM, PROVA_VENCEU, provaVencida,
} from '../utils/senhaAdministracao';

// ⚠️ SERVIDOR FORA DO AR (03/11/2026): com o projeto pausado ou acordando
// (502/503/504) o Supabase devolve a mensagem "{}". Vira falha de rede, e a
// tela pergunta se é a internet ou o servidor (utils/conexao.js).
// ⚠️ ERRO SEM TEXTO TAMBÉM É ERRO: devolver '' fazia a tela seguir como se
// tivesse dado certo ("Enviamos um link para o seu e-mail" sem ter enviado).
const mensagemDoErroAuth = (error) => (ehFalhaDeRede(error) ? FALHA_DE_REDE : error?.message || FALHA_DE_REDE);

// a troca de senha pediu o código do e-mail: ver utils/erroDaSenha.js
export { SENHA_PRECISA_CODIGO } from '../utils/erroDaSenha';

// ⚠️ ESTES TRÊS SÃO NÍVEIS DE SEGURANÇA, não rótulos. Estão numa trava da
// tabela `perfis` e em mais de cem verificações das regras de acesso do banco
// (quem convida, quem desativa, quem grava a matriz de permissões, quem vê o
// financeiro). Os cargos que o DONO inventa se apoiam num destes — o que vai na
// coluna `cargo` continua sendo o nível, e o nome dele é só rótulo.
// `nome` e `base` existem para o cargo padrão falar a mesma língua do
// personalizado, sem a tela precisar saber de qual dos dois veio.
export const CARGOS = [
  { id: 'cozinha',  label: 'Cozinha',   nome: 'Cozinha',   base: 'cozinha',   nivel: 0 },
  { id: 'gerencia', label: 'Gerência',  nome: 'Gerência',  base: 'gerencia',  nivel: 1 },
  { id: 'diretoria',label: 'Diretoria', nome: 'Diretoria', base: 'diretoria', nivel: 2 },
];

export const nivelDoCargo = (cargo) => CARGOS.find(c => c.id === cargo)?.nivel ?? 0;

const AuthContext = createContext(null);

// ── USO SEM INTERNET (23/09/2026) — ver utils/semInternet.js ─────────────
// A última sessão CONFIRMADA pela internet fica guardada no aparelho, com a
// hora da confirmação. É com ela que o app abre sem internet (até 72 h).
// ⚠️ A chave tem três partes ('pe::_sessao::ultima') de propósito: o "Sair" e
// a queda por sessão única apagam toda chave de dados (limparCacheLocal) —
// e esta vai junto, senão o próximo a usar o aparelho entraria na conta.
const lerInstantaneo = () => cacheGet('_sessao', 'ultima', null);
const gravarInstantaneo = (v) => cacheSet('_sessao', 'ultima', v);
// A maior hora de relógio que este aparelho já viu. Duas partes: sobrevive ao
// "Sair" — relógio voltado para trás é assunto do aparelho, não da conta.
const CHAVE_RELOGIO = 'pe::_relogio';
export const lerMaiorHora = () => { try { return Number(localStorage.getItem(CHAVE_RELOGIO)) || 0; } catch { return 0; } };
const marcarHora = (agora, forcar = false) => {
  try { if (forcar || agora > lerMaiorHora()) localStorage.setItem(CHAVE_RELOGIO, String(agora)); } catch { /* sem storage */ }
};

// Os campos da sessão que vêm da linha do RESTAURANTE. Moram aqui para a
// abertura do app e a reconfirmação periódica montarem a sessão igual.
function camposDoRestaurante(rest) {
  return {
    restauranteNome:  rest?.nome || '',
    // Segunda metade do login da equipe. Sem isto a tela de contas não
    // consegue mostrar "o login da Maria é maria.polobeer".
    apelido:          rest?.apelido || '',
    // ⚠️ FONTE DA VERDADE DO CNPJ. Ele é o do CADASTRO, e é o que sai
    // impresso no rodapé da etiqueta. Antes vivia numa preferência que o
    // próprio restaurante editava — e CNPJ digitado errado numa etiqueta
    // que viaja com o alimento é problema de fiscalização, não de tela.
    cnpj:             rest?.cnpj || '',
    // ⚠️ A LINHA DO RESTAURANTE FOI MESMO LIDA? Sem isto, uma consulta que
    // falha (sem internet, RLS oscilando, banco fora do ar) produzia uma
    // sessão com TODAS as datas nulas — e `statusAssinatura` lia isso como
    // "esta conta nunca foi liberada", tapando o app inteiro com "Falta
    // liberarmos o seu acesso". Aconteceu com a conta do dono, que tem
    // assinatura em dia: o aviso ia e voltava conforme a rede.
    // É a mesma defesa que o `produto` logo abaixo já fazia: na dúvida,
    // NÃO tirar acesso de quem paga. Quem barra de verdade é o banco.
    assinaturaLida:   !!rest,
    // Assinatura/teste (migration7) + limite/bloqueio (migration9)
    restauranteCriadoEm: rest?.created_at || null,
    assinaturaAte:    rest?.assinatura_ate || null,
    // ⚠️ O REGIME NUNCA CHEGAVA AQUI, e isso tornava a cortesia (M37) letra
    // morta: `statusAssinatura` lia `sessao.regime`, que era sempre
    // indefinido, então toda conta era tratada como pagante e uma conta de
    // cortesia seria BLOQUEADA quando a data vencesse. O banco liberava a
    // escrita e a tela barrava — o pior par possível.
    regime:           rest?.regime || 'pagante',
    cortesiaAte:      rest?.cortesia_ate || null,
    // Contrato parcelado (M45): valor da parcela congelado no contrato.
    // Liga os 10 dias de tolerância e mostra a parcela na tela de pagar.
    parcelaContrato:  rest?.parcela_contrato ? Number(rest.parcela_contrato) : null,
    // Desconto combinado com a Aurum (M54): { tipo, valor, ate } ou null. O
    // motivo é nota interna da Aurum e não desce para cá (M69).
    desconto:         rest?.desconto_tipo
      ? { tipo: rest.desconto_tipo, valor: Number(rest.desconto_valor) || 0, ate: rest.desconto_ate || null }
      : null,
    // Teste escolhido pela Aurum e plano emprestado (M41).
    testeAte:         rest?.teste_ate || null,
    produtoTeste:     rest?.produto_teste || null,
    produtoTesteAte:  rest?.produto_teste_ate || null,
    maxUsuarios:      rest?.max_usuarios || 3,
    bloqueado:        !!rest?.bloqueado,
    // Produto contratado (migração 27) — 'etiquetas' | 'completo'.
    // O `|| 'completo'` cobre banco sem a coluna E linha antiga sem valor:
    // na dúvida, o cliente vê o app inteiro. O contrário esconderia telas
    // de quem paga por elas, que é o erro caro deste par.
    produto:          rest?.produto || 'completo',
  };
}
// De quem é a sessão que o Supabase deixou guardada neste aparelho — mesmo com
// o token vencido. Sem internet a renovação do token falha, o Supabase
// responde "sem sessão" e o app caía no LOGIN, mas a sessão continua guardada
// (erro de rede não a apaga): é por ela que se sabe quem estava aqui.
const usuarioGuardadoNoAparelho = () => {
  try {
    const bruto = localStorage.getItem(supabase.auth.storageKey);
    const s = bruto ? JSON.parse(bruto) : null;
    return { id: s?.user?.id || null, email: s?.user?.email || '' };
  } catch { return { id: null, email: '' }; }
};

// Nível do login (M51): 'aal1' | 'aal2' | 'vencido' (o código passou das 12
// horas, M68) | 'sem-rede' (não deu para ler).
const lerNivelDoLogin = async () => {
  try {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error || !data) return 'sem-rede';
    if (data.currentLevel !== 'aal2') return data.currentLevel || 'aal1';
    const { data: s } = await supabase.auth.getSession();
    if (!s?.session) return 'sem-rede';
    return codigoVenceu(s.session.access_token) ? 'vencido' : 'aal2';
  } catch { return 'sem-rede'; }
};

// ⚠️ "SAIR" SEM INTERNET SAI DE VERDADE (24/09/2026). O signOut do Supabase
// fala com o servidor antes de apagar: sem internet ele insiste ~30 s e
// desiste SEM apagar a sessão guardada. A conta de quem saiu voltava sozinha
// quando o Wi-Fi voltasse (o Supabase renova o token e avisa), num aparelho
// compartilhado, na mão do próximo. Agora a sessão DESTE aparelho sai de
// qualquer jeito em até 3 s; o aviso ao servidor vai se der.
async function sairDoSupabase() {
  // ⚠️ A VAGA DO APARELHO VOLTA NA HORA (M64): avisa o banco antes de sair.
  // Sem internet, segue sem esperar — a vaga se solta sozinha em 30 dias.
  // A Administração deste aparelho fecha no banco junto.
  await Promise.race([
    Promise.all(['sair_do_aparelho', 'fechar_administracao']
      .map(f => Promise.resolve(supabase.rpc(f)).catch(() => null))),
    new Promise(r => setTimeout(r, 1500)),
  ]);
  // ⚠️ SÓ ESTE APARELHO (scope 'local', 24/11/2026). O padrão do Supabase é
  // 'global': com o LOGIN DA CASA aberto em 3 aparelhos, "Sair" num deles
  // derrubava os outros dois na renovação seguinte do token (até 1 hora).
  const resposta = await Promise.race([
    supabase.auth.signOut({ scope: 'local' }).catch(e => ({ error: e || 'falhou' })),
    new Promise(r => setTimeout(() => r({ error: 'sem resposta' }), 3000)),
  ]);
  if (!resposta?.error) return;
  // o método interno também descarta um token que esteja renovando agora
  try { await supabase.auth._removeSession?.(); } catch { /* versão sem o método: o bloco abaixo resolve */ }
  ['', '-user', '-code-verifier'].forEach(s => {
    try { localStorage.removeItem(supabase.auth.storageKey + s); } catch { /* sem storage */ }
  });
}

const COLUNAS_RESTAURANTE ='nome, created_at, assinatura_ate, max_usuarios, bloqueado, produto, apelido, cnpj, regime, cortesia_ate, teste_ate, produto_teste, produto_teste_ate, parcela_contrato, desconto_tipo, desconto_valor, desconto_ate';

// Banco sem as migrações 9 e 27: a mesma linha, com o que existir.
const COLUNAS_DE_BANCO_ANTIGO = [
  'nome, created_at, assinatura_ate, max_usuarios, bloqueado',
  'nome, created_at, assinatura_ate',
  'nome, created_at',
];
const faltaColuna = (erro) => erro?.code === '42703' || erro?.code === 'PGRST204';

// Chave que uma aba usa para contar às outras que a senha já foi trocada.
const AVISO_SENHA_TROCADA = 'aurum_senha_trocada';

/**
 * O link de "esqueci minha senha" entrou?
 *
 * ⚠️ QUEM RESPONDE É O SUPABASE, NÃO O ENDEREÇO (22/12/2026, auditoria:
 * acesso-3). Bastava o endereço dizer `#type=recovery` para a tela de senha
 * nova abrir, com a conta da casa já aberta no aparelho e sem saída. O aviso
 * PASSWORD_RECOVERY só sai depois de o link entrar de verdade.
 * ⚠️ A ESCUTA COMEÇA AQUI, fora do React: o aviso pode sair antes de a tela
 * montar (era por isso que o endereço era lido). Este arquivo roda junto com
 * a criação do cliente, antes de qualquer resposta da rede.
 */
const recuperacao = { chegou: false };
const marcarRecuperacao = (sim) => { recuperacao.chegou = sim; };
supabase.auth.onAuthStateChange?.((evento) => { if (evento === 'PASSWORD_RECOVERY') marcarRecuperacao(true); });

// O endereço veio de um link desses? Serve só para explicar quando ele falha.
const enderecoDeRecuperacao = (() => {
  try {
    const h = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    return h.get('type') === 'recovery';
  } catch { return false; }
})();
// link que não entrou: o Supabase deixa o endereço (e o código) na barra
const limparEndereco = () => {
  try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); }
  catch { /* sem histórico */ }
};

// A senha da demonstração, do zero: cada visita começa igual.
const senhaDaDemoNova = () => ({ senha: SENHA_DA_DEMO, erros: 0, esperaAte: 0 });

/**
 * O link veio quebrado? (expirado, já usado, endereço não autorizado)
 *
 * ⚠️ Sem isto o app mostra a tela de login limpa, como se nada tivesse
 * acontecido — e a pessoa fica clicando no mesmo link velho do e-mail sem
 * entender por que "não faz nada".
 */
const erroNaURL = (() => {
  try {
    const h = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    if (!h.get('error')) return '';
    const codigo = h.get('error_code') || '';
    if (/expired/i.test(codigo)) return 'Este link expirou. Peça um novo em "Esqueci minha senha".';
    if (/used|already/i.test(codigo)) return 'Este link já foi usado. Peça um novo em "Esqueci minha senha".';
    return h.get('error_description')?.replace(/\+/g, ' ') || 'O link não funcionou. Peça um novo.';
  } catch { return ''; }
})();

export function AuthProvider({ children }) {
  const [sessao,     setSessao]     = useState(null);
  // Última confirmação da assinatura pela internet (utils/semInternet.js): a
  // hora CONFIÁVEL em que aconteceu, a diferença do relógio deste aparelho
  // para o servidor, e se a última tentativa ficou sem internet.
  const [confirmacao, setConfirmacao] = useState({ confirmadoEm: null, desvioMs: 0, semInternet: false });
  // Verificação em duas etapas do super-admin (M51): 'aal1' | 'aal2' |
  // 'sem-rede' (não deu para ler) | null (ainda não lido)
  const [nivelLogin, setNivelLogin] = useState(null);
  // ⚠️ CADA "SAIR" SOMA 1. Uma entrada que ainda estava a caminho (a
  // conferência que voltou com a internet, o "Tentar de novo") termina DEPOIS
  // do "Sair" e punha a conta de volta na tela e a cópia de volta no aparelho.
  // Quem começou numa rodada antiga não grava mais nada.
  const geracaoRef = useRef(0);
  const [carregando, setCarregando] = useState(true);
  const [usuarios,   setUsuarios]   = useState([]);
  const [convites,   setConvites]   = useState([]); // convites pendentes (não usados/não expirados)
  // Na tela de senha nova? O aviso do Supabase pode ter chegado antes de a
  // tela montar (ver `recuperacao`), entre a montagem e a escuta (o getSession
  // confere) ou depois (o onAuthStateChange ouve). Os três caminhos contam.
  const [recuperando, setRecuperando] = useState(() => recuperacao.chegou);
  const [erroDoLink, setErroDoLink] = useState(erroNaURL);
  // Modo suporte: super-admin vendo os dados de OUTRO restaurante
  const [impersonando, setImpersonando] = useState(null); // { restauranteId, restauranteNome } | null (suporte = só leitura)
  // Cadastro que confirmou o e-mail mas a criação do restaurante falhou
  // (ex.: o CNPJ foi tomado no intervalo). Guarda o motivo para a tela explicar.
  const [cadastroPendenteErro, setCadastroPendenteErro] = useState(null);
  // ⚠️ A SESSÃO ÚNICA SAIU (23/11/2026, jeito do Magurō): o LOGIN DA CASA
  // entra em vários aparelhos, e quem imprime é dito pelos nomes. Desde
  // 24/11/2026 (M64) o Etiquetas inclui 3 aparelhos. `derrubado` = 'removido'
  // quando a Administração de outro aparelho tirou ESTE da conta: a tela de
  // entrada explica, em vez de o app só voltar para o login.
  const [derrubado, setDerrubado] = useState(false);
  // A última resposta do banco sobre ESTE aparelho (M64): { situacao, usados,
  // limite, extras, pedido_em } — ou null (conta sem limite, demo, suporte).
  const [aparelho, setAparelho] = useState(null);

  // ── A ADMINISTRAÇÃO COM SENHA (23/11/2026) — ver utils/senhaAdministracao.js ──
  // Aberta POR APARELHO: a sessão de login deste aparelho (no banco, a M62
  // guarda a sessão). Muda a conta, fecha sozinha — é derivado de quem abriu.
  const [admAbertaDe, setAdmAbertaDe] = useState(null);
  // O banco tem a M62? Lido do servidor (e guardado para abrir sem internet).
  const [admInfo, setAdmInfo] = useState({ uid: null });
  // Na demonstração a senha mora no aparelho (começa 1234, como no Magurō)
  const demoAdmRef = useRef(senhaDaDemoNova());

  // Carrega o perfil do banco e monta a sessão
  // Semeia prefs.estabelecimento com os dados do cadastro. Esses campos saem
  // no RODAPÉ DA ETIQUETA; sem isto o cliente digitaria o CNPJ duas vezes.
  // Nunca derruba o cadastro: entrar é mais importante que o rodapé.
  const semearEstabelecimento = useCallback(async (userId, c) => {
    try {
      const est = {};
      if (c.cnpj) est.cnpj = c.cnpj;
      if (c.cidade || c.uf) est.cidade = [c.cidade, c.uf].filter(Boolean).join(' - ');
      if (!Object.keys(est).length) return;
      const { data: perfilNovo } = await supabase
        .from('perfis').select('restaurante_id').eq('id', userId).maybeSingle();
      if (!perfilNovo?.restaurante_id) return;
      // ⚠️ p_restaurante é OBRIGATÓRIO — a assinatura é
      // salvar_documento(uuid,text,jsonb,integer). Sem ele a chamada falha
      // calada e o rodapé da etiqueta fica vazio.
      await supabase.rpc('salvar_documento', {
        p_restaurante: perfilNovo.restaurante_id,
        p_chave: 'prefs',
        // o aceite dos Termos não mora mais aqui: ver conferirAceite (M69)
        p_dados: { estabelecimento: est },
        p_versao: 0,
      });
    } catch { /* etiqueta sai sem o rodapé; o cliente completa em Ajustes */ }
  }, []);

  // A assinatura acabou de ser lida do servidor: mede o relógio, guarda a
  // cópia da sessão para abrir sem internet e zera a contagem das 72 h.
  const confirmarAgora = useCallback(async (userId, sessaoConfirmada, usuariosDaConta) => {
    const geracao = geracaoRef.current;
    let desvioMs = 0;
    try {
      const { data: hora } = await supabase.rpc('hora_do_servidor');
      desvioMs = desvioDoRelogio(hora, Date.now());
    } catch { /* sem a M47: conta com o relógio do aparelho */ }
    if (geracaoRef.current !== geracao) return; // saiu da conta no meio
    const agora = Date.now();
    const confirmadoEm = horaConfiavel(agora, desvioMs);
    // o servidor confirmou: a hora deste aparelho volta a valer como referência
    marcarHora(agora, true);
    gravarInstantaneo({ usuarioId: userId, sessao: sessaoConfirmada, usuarios: usuariosDaConta, confirmadoEm, desvioMs });
    setConfirmacao({ confirmadoEm, desvioMs, semInternet: false });
    // com internet e sessão boa: sobem os erros guardados sem conexão (M50)
    definirUsuarioDosErros(userId);
    enviarPendentes();
  }, []);

  // Abre SEM internet: com a última sessão confirmada desta mesma pessoa, ou
  // na tela que pede internet (aparelho que nunca entrou com ela).
  const entrarSemInternet = useCallback((userId, email) => {
    const inst = lerInstantaneo();
    if (inst?.usuarioId === userId && inst.sessao?.restauranteId) {
      setSessao({ ...inst.sessao, restauradaSemInternet: true, ts: Date.now() });
      setUsuarios(inst.usuarios || []);
      setConfirmacao({ confirmadoEm: inst.confirmadoEm || null, desvioMs: inst.desvioMs || 0, semInternet: true });
    } else {
      setSessao({ usuarioId: userId, email, nome: null, cargo: null, restauranteId: null, semConexao: true,
        eSuperAdmin: eContaDaAurum(userId), ts: Date.now() });
      setUsuarios([]);
    }
    setCarregando(false);
  }, []);

  const carregarPerfil = useCallback(async (userId) => {
    const geracao = geracaoRef.current;
    const saiu = () => geracaoRef.current !== geracao;
    let { data: perfil, error: errPerfil } = await supabase
      .from('perfis')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    const { data: { user: authUser } } = await supabase.auth.getUser();
    let email = authUser?.email || '';
    // sem internet o getUser falha; o e-mail está na sessão guardada no aparelho
    if (!email) {
      try { email = (await supabase.auth.getSession()).data?.session?.user?.email || ''; } catch { /* sem sessão */ }
    }
    if (saiu()) return false;

    // ⚠️ SEM INTERNET NÃO É "CADASTRO INCOMPLETO" (23/09/2026). A busca do
    // perfil falhava por falta de rede e o app concluía que a conta não tinha
    // restaurante: abrir o app com o Wi-Fi caído dava "Cadastro incompleto" e
    // nenhuma etiqueta saía, mesmo com a assinatura em dia. Agora abre com a
    // última sessão CONFIRMADA pela internet — e o limite de 72 h e a data de
    // vencimento conhecida valem (App.jsx, utils/semInternet.js). Sem essa
    // cópia (aparelho que nunca entrou com internet), a tela pede internet.
    if (!perfil && errPerfil) {
      entrarSemInternet(userId, email);
      return false;
    }

    // ⚠️ GANCHO DO CADASTRO PENDENTE.
    // Com a confirmação de e-mail LIGADA, o signUp não devolve sessão — não há
    // como criar o restaurante na hora, porque criar_restaurante depende de
    // auth.uid(). Os dados do formulário viajam no user_metadata do signUp e
    // são usados AQUI, no primeiro acesso autenticado (depois que a pessoa
    // clica no link do e-mail). Sem isto ela confirmaria o e-mail e cairia na
    // tela "Cadastro incompleto", com a conta morta.
    //
    // O metadata é escrito pelo cliente e NÃO é confiável — não tem problema:
    // ele só descreve o próprio restaurante da pessoa, e o que precisa ser
    // garantido (CNPJ válido e não repetido) é validado no servidor, dentro da
    // RPC. Nada aqui decide permissão.
    if (!perfil && authUser?.user_metadata?.aurum_cadastro) {
      const c = authUser.user_metadata.aurum_cadastro;
      const { error: errPend } = await supabase.rpc('criar_restaurante', {
        p_nome_restaurante: c.nomeRestaurante,
        p_nome_admin: c.nome,
        p_produto: c.produto || 'etiquetas',
        p_cnpj: c.cnpj || null,
        p_whatsapp: c.whatsapp || null,
        p_cidade: c.cidade || null,
        p_uf: c.uf || null,
      });
      if (!errPend) await semearEstabelecimento(userId, c);
      // ⚠️ RELÊ O PERFIL MESMO QUANDO FALHOU (22/12/2026, auditoria: acesso-4).
      // O link do e-mail aberto em duas abas cria a casa duas vezes: uma
      // consegue e a outra ouvia "já existe uma conta com este CNPJ" — que era
      // ela mesma. E a resposta pode se perder na rede com a casa já criada.
      ({ data: perfil } = await supabase.from('perfis').select('*').eq('id', userId).maybeSingle());
      if (!perfil && errPend) {
        // Falhou de verdade (ex.: CNPJ que outra conta pegou nesse intervalo).
        // A pessoa fica autenticada e SEM restaurante: a tela diz o que houve
        // e oferece tentar de novo (components/CadastroIncompleto.jsx).
        const motivo = ehFalhaDeRede(errPend) ? await textoDaFalhaDeRede() : errPend.message;
        if (saiu()) return false;
        setCadastroPendenteErro(motivo);
      }
    }
    if (saiu()) return false;
    if (perfil) setCadastroPendenteErro(null);

    if (perfil) {
      // ⚠️ MENOS COLUNAS, SÓ QUANDO FALTA COLUNA (23/12/2026, auditoria). A
      // leitura curta existe para banco sem as migrações novas, mas valia para
      // QUALQUER erro: um tropeço do servidor na 1ª consulta e a conta chegava
      // sem teste, sem cortesia, sem contrato e sem plano — como se fosse
      // verdade. Quem estava em dia lia "Falta liberarmos o seu acesso", e o
      // Pix do Etiquetas saía com o preço do Cozinha Pro. Outro erro: tenta de
      // novo, inteira; não deu, vale a última confirmação (logo abaixo).
      const lerCasa = (colunas) => supabase
        .from('restaurantes').select(colunas).eq('id', perfil.restaurante_id).maybeSingle();
      let { data: rest, error: errRest } = await lerCasa(COLUNAS_RESTAURANTE);
      if (errRest && !faltaColuna(errRest)) ({ data: rest, error: errRest } = await lerCasa(COLUNAS_RESTAURANTE));
      for (const colunas of COLUNAS_DE_BANCO_ANTIGO) {
        if (!faltaColuna(errRest)) break;
        console.warn('[sessão] banco sem as colunas novas de restaurantes:', errRest.message);
        ({ data: rest, error: errRest } = await lerCasa(colunas));
      }
      // Restaurante não lido (a rede caiu no meio da abertura): os campos dele
      // vêm da última confirmação desta mesma conta, se houver — senão vale a
      // regra antiga, "consulta que falha não tira acesso".
      const inst = !rest ? lerInstantaneo() : null;
      const usarInst = inst?.usuarioId === userId && inst.sessao?.restauranteId === perfil.restaurante_id ? inst : null;
      const doRestaurante = usarInst
        ? Object.fromEntries(Object.keys(camposDoRestaurante(null)).map(k => [k, usarInst.sessao[k]]))
        : camposDoRestaurante(rest);
      const sessaoNova = {
        usuarioId:        userId,
        email,
        // Acesso revogado pela gerência. O banco também barra (migração 18
        // fez meu_restaurante_id() ignorar quem está inativo), mas sem isto
        // a pessoa entrava numa tela vazia sem entender o porquê.
        desativado:       perfil.ativo === false,
        nome:             perfil.nome,
        cargo:            perfil.cargo,
        // Cargo que o DONO inventou ("Confeiteiro"). O `cargo` acima continua
        // sendo o nível de segurança que o banco reconhece.
        cargoRotulo:      perfil.cargo_rotulo || null,
        restauranteId:    perfil.restaurante_id,
        // Conta presa a uma unidade (M48): null = todas; { id } = só aquela
        // (id nulo = a principal). Quem define é a conta dona.
        unidadeFixa:      unidadeFixaDe(perfil),
        ...doRestaurante,
        eSuperAdmin:      eContaDaAurum(userId),
        ts:               Date.now(),
      };
      if (saiu()) return false;
      setSessao(sessaoNova);
      const { data: todos } = await supabase
        .from('perfis')
        .select('id, nome, cargo, ativo, usuario, cargo_rotulo, unidade_fixa, unidade_id')
        .eq('restaurante_id', perfil.restaurante_id);
      if (saiu()) return false;
      setUsuarios(todos || []);
      if (rest) await confirmarAgora(userId, sessaoNova, todos || []);
      else if (usarInst) setConfirmacao({ confirmadoEm: usarInst.confirmadoEm || null, desvioMs: usarInst.desvioMs || 0, semInternet: true });
    } else {
      // o suporte abrindo o painel: o que sobrou de uma visita fechada no meio
      // (a aba fechou dentro da casa do cliente) sai deste computador
      if (eContaDaAurum(userId)) limparCacheLocal();
      // Auth criado mas perfil ainda não existe (setup incompleto)
      setSessao({ usuarioId: userId, email, nome: null, cargo: null, restauranteId: null, eSuperAdmin: eContaDaAurum(userId), ts: Date.now() });
      setUsuarios([]);
    }
    setCarregando(false);
    return true;
  }, [semearEstabelecimento, confirmarAgora, entrarSemInternet]);

  // A conta dona prende (ou solta) uma conta da equipe numa unidade (M48).
  // Devolve a mensagem de erro, ou null. `unidade`: 'todas' | 'principal' | id.
  const definirUnidadeDaConta = useCallback(async (usuarioId, unidade) => {
    const fixa = unidade !== 'todas';
    const { data, error } = await supabase.rpc('definir_unidade_da_conta', {
      p_usuario: usuarioId, p_fixa: fixa, p_unidade: fixa && unidade !== 'principal' ? unidade : null,
    });
    if (error) return error.message || 'Não foi possível salvar.';
    setUsuarios(prev => prev.map(u => (u.id === usuarioId
      ? { ...u, unidade_fixa: data?.unidade_fixa ?? fixa, unidade_id: data?.unidade_id ?? null } : u)));
    return null;
  }, []);

  // ── Verificação em duas etapas do super-admin (M51) ─────────────────
  // O nível do login vem do próprio token. 'aal2' = passou pelo código do
  // aplicativo autenticador; o banco só reconhece o super-admin assim, e o App
  // mostra a tela do código antes do painel.
  // ⚠️ "NÃO DEU PARA LER" NÃO É "AAL1": com o token vencido e o Wi-Fi voltando,
  // a leitura falha — e virava a tela do código, que também falhava sem rede e
  // ficava parada no erro até fechar o app. Agora é 'sem-rede' (tela "Conecte
  // à internet", com "Tentar de novo"), e o nível é relido quando o token
  // renova (onAuthStateChange, abaixo).
  useEffect(() => {
    if (!sessao?.eSuperAdmin || sessao.demo) return undefined;
    let vivo = true;
    lerNivelDoLogin().then(n => { if (vivo) setNivelLogin(n); });
    return () => { vivo = false; };
  }, [sessao?.eSuperAdmin, sessao?.demo, sessao?.usuarioId]);
  // Devolve true quando conseguiu ler (o App decide a tela pelo nível)
  const verificarNivel = useCallback(async () => {
    const n = await lerNivelDoLogin();
    setNivelLogin(n);
    return n !== 'sem-rede';
  }, []);

  // ── Reconfirmar a assinatura com o app ABERTO ──────────────────────
  // ⚠️ Antes a assinatura só era lida ao ABRIR o app. Um aparelho que fica
  // aberto por dias nunca reconfirmava — e com o limite de 72 h sem internet,
  // ele seria barrado mesmo conectado. Agora confere a cada 15 minutos, quando
  // a internet volta e quando a tela volta a ficar visível. De quebra, o
  // pagamento que a Aurum registra aparece no aparelho sem precisar fechar.
  const sessaoRef = useRef(null);
  const usuariosRef = useRef([]);
  const relogioForaRef = useRef(false);
  useEffect(() => { sessaoRef.current = sessao; usuariosRef.current = usuarios; }, [sessao, usuarios]);
  useEffect(() => { relogioForaRef.current = !!confirmacao.desvioMs; }, [confirmacao.desvioMs]);

  const reconfirmarSemLimite = useCallback(async () => {
    const s = sessaoRef.current;
    if (!s || s.demo) return false;
    // Entrou sem internet (sem cópia, ou com a cópia): a volta da internet
    // refaz a entrada inteira — perfil, equipe, sessão única, confirmação.
    if (s.semConexao || s.restauradaSemInternet) return carregarPerfil(s.usuarioId);
    // cadastro que não terminou: tenta de novo. O super-admin não tem casa
    if (!s.restauranteId) return s.eSuperAdmin ? false : carregarPerfil(s.usuarioId);
    const geracao = geracaoRef.current;
    const { data: rest, error } = await supabase
      .from('restaurantes').select(COLUNAS_RESTAURANTE).eq('id', s.restauranteId).maybeSingle();
    if (geracaoRef.current !== geracao) return false; // saiu da conta no meio
    // ⚠️ RESPONDEU E NÃO TROUXE A CASA: não é falta de internet (23/12/2026).
    // O banco esconde a casa de quem foi desativado. Refaz a entrada, que lê o
    // perfil e mostra "Acesso desativado"; antes ficava "sem internet".
    if (!error && !rest) return carregarPerfil(s.usuarioId);
    if (error) {
      // tentativa registrada: a tela recalcula o limite das 72 h
      setConfirmacao(c => ({ ...c, semInternet: true, tentativaEm: Date.now() }));
      return false;
    }
    const campos = camposDoRestaurante(rest);
    // a conta dona pode ter prendido (ou soltado) esta conta numa unidade: vale
    // sem precisar entrar de novo
    const { data: meuPerfil } = await supabase.from('perfis').select('cargo, unidade_fixa, unidade_id').eq('id', s.usuarioId).maybeSingle();
    if (meuPerfil) campos.unidadeFixa = unidadeFixaDe(meuPerfil);
    if (geracaoRef.current !== geracao) return false;
    const mudou = Object.keys(campos).some(k => JSON.stringify(campos[k]) !== JSON.stringify(s[k]));
    const nova = mudou ? { ...s, ...campos } : s;
    if (mudou) setSessao(prev => (prev && prev.usuarioId === s.usuarioId ? { ...prev, ...campos } : prev));
    await confirmarAgora(s.usuarioId, nova, usuariosRef.current);
    return true;
  }, [carregarPerfil, confirmarAgora]);

  // ⚠️ Com o Wi-Fi ligado mas sem internet de verdade, cada consulta pode
  // demorar até ~30 s (o Supabase insiste). O "Tentar de novo" da tela de
  // bloqueio não pode ficar meio minuto em "Conferindo…": em 10 s responde
  // "ainda sem conexão" — e, se a consulta chegar depois, a tela se resolve.
  const reconfirmar = useCallback(() => Promise.race([
    reconfirmarSemLimite(),
    new Promise(r => setTimeout(() => r(false), 10000)),
  ]), [reconfirmarSemLimite]);

  useEffect(() => {
    if (!sessao?.usuarioId || sessao.demo) return undefined;
    marcarHora(Date.now());
    let ultima = Date.now();
    const tentar = () => { ultima = Date.now(); marcarHora(ultima); reconfirmar(); };
    // ⚠️ QUEM ESTÁ ESPERANDO CONFERE LOGO (23/12/2026, auditoria): a conta
    // venceu, a pessoa pagou, mandou o comprovante no WhatsApp e voltou em 4
    // minutos. A Aurum já tinha liberado, e a tela continuava "Sua assinatura
    // venceu" por até 15. O mesmo com a conta que não pôde ser lida ao abrir.
    const esperando = () => {
      const s = sessaoRef.current;
      return !!s?.restauranteId && (s.assinaturaLida === false || !statusAssinatura(s).ok);
    };
    // ⚠️ SEM SINAL (31/12/2026): quem acertou um relógio ADIANTADO volta no tempo,
    // e "agora menos a última" fica negativo. O app parava de conferir até a hora
    // alcançar a antiga, com a diferença velha valendo para o desperdício.
    const faz = () => Math.abs(Date.now() - ultima);
    // relógio errado: a pessoa foi aos ajustes acertar, e o aviso some na volta
    const espera = () => (relogioForaRef.current ? 3 * 1000 : esperando() ? 10 * 1000 : 5 * 60 * 1000);
    const aoVoltar = () => {
      if (document.visibilityState === 'visible' && faz() > espera()) tentar();
    };
    const intervalo = setInterval(() => {
      if (faz() >= 15 * 60 * 1000
        || (document.visibilityState === 'visible' && esperando())) tentar();
    }, 60 * 1000);
    window.addEventListener('online', tentar);
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      clearInterval(intervalo);
      window.removeEventListener('online', tentar);
      document.removeEventListener('visibilitychange', aoVoltar);
    };
  }, [sessao?.usuarioId, sessao?.demo, reconfirmar]);

  // Escuta mudanças de sessão do Supabase Auth.
  // IMPORTANTE: não chamar o banco DENTRO do callback do onAuthStateChange
  // (causa reentrância/loop no GoTrue). Adiamos com setTimeout(0) e evitamos
  // recarregar o mesmo usuário que já está logado.
  const carregadoRef = useRef(null);
  useEffect(() => {
    // ⚠️ SEM INTERNET O SUPABASE INSISTE em renovar o token antes de
    // responder — duas rodadas de ~30 s, quase um minuto de "Carregando…" com
    // a cozinha esperando (medido pelo robô). Se em 4 s não respondeu e há uma
    // cópia confirmada da pessoa que estava aqui, abre com ela. Sem cópia (o
    // aparelho ainda não abriu com internet desde esta versão), em 12 s mostra
    // "Conecte à internet" com o "Tentar de novo". Quando o Supabase responder
    // com a sessão, a entrada completa é refeita por cima.
    let respondeu = false;
    const guardado = usuarioGuardadoNoAparelho();
    const temCopia = !!guardado?.id && lerInstantaneo()?.usuarioId === guardado.id;
    const atalho = guardado?.id
      ? setTimeout(() => { if (!respondeu) entrarSemInternet(guardado.id, guardado.email); }, temCopia ? 4000 : 12000)
      : null;
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      respondeu = true; if (atalho) clearTimeout(atalho);
      if (recuperacao.chegou) setRecuperando(true);
      if (enderecoDeRecuperacao) limparEndereco();
      if (session?.user) {
        const uid = session.user.id;
        carregadoRef.current = uid;
        // ⚠️ TOKEN AINDA VÁLIDO + SEM INTERNET: o getSession responde na hora,
        // mas a busca do perfil insiste 3 vezes (1 s + 2 s + 4 s) antes de
        // desistir — e com o Wi-Fi ligado sem saída, cada tentativa pode
        // pendurar. Com a cópia confirmada da mesma pessoa, em 4 s abre com
        // ela; a entrada completa, se chegar, é refeita por cima.
        let pronto = false;
        const atalhoPerfil = lerInstantaneo()?.usuarioId === uid
          ? setTimeout(() => { if (!pronto) entrarSemInternet(uid, session.user.email || ''); }, 4000)
          : null;
        carregarPerfil(uid).finally(() => { pronto = true; if (atalhoPerfil) clearTimeout(atalhoPerfil); });
        return;
      }
      // ⚠️ TOKEN VENCIDO + SEM INTERNET (o caso de toda manhã: app fechado à
      // noite, aberto com o Wi-Fi fora). O Supabase não conseguiu renovar e
      // respondeu "sem sessão" — mas a sessão segue guardada. Abre com a cópia
      // confirmada (até 72 h). `carregadoRef` fica vazio DE PROPÓSITO: quando a
      // internet voltar e o token renovar, o aviso do Supabase refaz a entrada.
      if (error && guardado?.id) { entrarSemInternet(guardado.id, guardado.email); return; }
      if (enderecoDeRecuperacao && !recuperacao.chegou) {
        setErroDoLink(e => e || 'O link não funcionou. Peça um novo em "Esqueci minha senha".');
      }
      setCarregando(false);
    });

    // ⚠️ A OUTRA ABA TROCOU A SENHA → esta sai da tela de recuperação e entra
    // no app. A sessão é a mesma (o Supabase guarda no localStorage da origem),
    // então aqui não há nada a refazer: é só parar de mostrar o formulário.
    const aoTrocarEmOutraAba = (e) => {
      if (e.key !== AVISO_SENHA_TROCADA || !e.newValue) return;
      setRecuperando(false);
      supabase.auth.getSession().then(({ data }) => {
        const uid = data?.session?.user?.id;
        if (uid && carregadoRef.current !== uid) { carregadoRef.current = uid; carregarPerfil(uid); }
      });
    };
    window.addEventListener('storage', aoTrocarEmOutraAba);

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') { setRecuperando(true); setCarregando(false); return; }
      const uid = session?.user?.id || null;
      // ⚠️ "SESSÃO INICIAL VAZIA" NÃO É "SAIU DA CONTA" (23/09/2026). O
      // Supabase manda INITIAL_SESSION sem sessão quando não consegue renovar
      // o token ao abrir — e é exatamente o que acontece no celular recém
      // desbloqueado, com o Wi-Fi ainda voltando, ou sem internet. Este
      // código tratava isso como logout: APAGAVA os dados do aparelho e
      // mandava para o login (o dono reclamou: "fechou o celular um pouco,
      // tem que logar de novo"). A sessão continua guardada; quem decide a
      // abertura é o `getSession` logo acima (e a cópia de até 72 h). Sair de
      // verdade chega como SIGNED_OUT, que continua limpando tudo.
      if (!uid && event === 'INITIAL_SESSION') return;
      // ⚠️ A SESSÃO ACABOU: o que ainda estava entrando não grava mais nada
      // (23/12/2026, auditoria). Senha trocada noutro aparelho: o servidor
      // encerra esta sessão no meio da abertura, e as consultas seguintes, já
      // sem login, voltavam vazias — o app abria sem casa nenhuma.
      if (!uid) geracaoRef.current += 1;
      setTimeout(() => {
        if (uid) {
          setErroDoLink(''); // entrou: o aviso do link velho não volta ao sair
          // o token renovou (ou o código foi confirmado): o nível do login
          // do super-admin pode ter mudado — relê (M51)
          if (sessaoRef.current?.eSuperAdmin && ['TOKEN_REFRESHED', 'SIGNED_IN', 'MFA_CHALLENGE_VERIFIED'].includes(event)) {
            verificarNivel();
          }
          if (carregadoRef.current === uid) return; // já carregado — ignora eventos repetidos
          carregadoRef.current = uid;
          carregarPerfil(uid);
        } else {
          // Sessão encerrada por QUALQUER caminho — token expirado, signOut de
          // outra aba, revogação no servidor. Todos passavam longe da limpeza.
          carregadoRef.current = null;
          limparCacheLocal();
          setSessao(null); setUsuarios([]); setCarregando(false); setNivelLogin(null);
          marcarRecuperacao(false); setRecuperando(false); // sem sessão, a senha nova não salvaria
          // ⚠️ O MODO SUPORTE ACABA JUNTO (23/12/2026, auditoria): ele ficava
          // ligado, e quem entrasse depois na mesma aba caía na casa do cliente.
          setImpersonando(null);
          setConfirmacao({ confirmadoEm: null, desvioMs: 0, semInternet: false });
        }
      }, 0);
    });

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('storage', aoTrocarEmOutraAba);
    };
  }, [carregarPerfil, entrarSemInternet, verificarNivel]);

  // ── Login: e-mail OU usuário da casa ─────────────────────────
  //
  // ⚠️ DUAS FORMAS DE ENTRAR, um campo só. O dono do restaurante entra com o
  // e-mail dele, que é como a conta nasceu no cadastro. O colaborador entra com
  // `maria.polobeer` — porque cozinheiro não tem, ou não lembra, um e-mail, e
  // exigir um era barrar metade da equipe na porta.
  //
  // ⚠️ O ENDEREÇO INTERNO NÃO É SEGREDO NEM ENFEITE: o Supabase exige e-mail
  // para autenticar, ponto. Então `maria.polobeer` vira
  // `maria.polobeer@contas.aurum.app` aqui, e some. A pessoa nunca vê, nunca
  // digita e nunca recebe nada nesse endereço — o domínio é inventado de
  // propósito, justamente para não haver caixa de entrada.
  const login = useCallback(async (identificacao, senha) => {
    const bruto = String(identificacao || '').trim();
    // A presença do @ é o que separa os dois mundos. Um usuário nunca tem @
    // (a criação da conta remove tudo que não é letra ou número).
    const email = emailDeLogin(bruto);
    const { error } = await supabase.auth.signInWithPassword({ email, password: senha });
    if (!error) return null;
    if (ehFalhaDeRede(error)) return FALHA_DE_REDE;
    // ⚠️ A mensagem crua do Supabase é "Invalid login credentials". Para quem
    // digitou um usuário, ela não diz nada — e o erro mais provável é ter
    // esquecido a segunda metade ("maria" em vez de "maria.polobeer").
    if (!bruto.includes('@') && /invalid login/i.test(error.message)) {
      return bruto.includes('.')
        ? 'Usuário ou senha não conferem.'
        : 'Falta o nome da casa no usuário — algo como "maria.polobeer".';
    }
    return mensagemDoErroAuth(error);
  }, []);

  // ── Modo demonstração (100% local — nada toca o banco real) ──
  // Sessão fake com cargo diretoria para o visitante ver todas as telas;
  // o AppContext detecta rid==='demo' e nunca fala com o Supabase.
  // `produto` deixa demonstrar o Aurum Etiquetas separado do completo — é o
  // que o dono abre numa visita comercial, e é também como o plano menor fica
  // testável sem criar conta no banco.
  const entrarDemo = useCallback((produto = 'completo') => {
    demoAdmRef.current = senhaDaDemoNova(); // o visitante anterior pode ter trocado
    setSessao({
      usuarioId: 'demo', email: '', nome: 'Visitante',
      cargo: 'diretoria', restauranteId: 'demo', restauranteNome: 'Restaurante Exemplo',
      produto: produto === 'etiquetas' ? 'etiquetas' : 'completo',
      demo: true, eSuperAdmin: false, ts: Date.now(),
    });
    setUsuarios([{ id: 'demo', nome: 'Visitante', cargo: 'diretoria' }]);
    setCarregando(false);
  }, []);

  // ── Logout ───────────────────────────────────────────────────
  const logout = useCallback(async () => {
    geracaoRef.current += 1; // o que ainda estava entrando não grava mais nada
    if (sessao?.demo) {
      // reset do demo: apaga o rascunho local para o próximo visitante começar limpo
      try {
        Object.keys(localStorage).filter(k => k.startsWith('pe::demo::')).forEach(k => localStorage.removeItem(k));
      } catch { /* storage indisponível — ignora */ }
    } else {
      await sairDoSupabase();
    }
    // ⚠️ SEGURANÇA: antes daqui o logout de uma conta REAL não apagava nada —
    // produtos, entradas, saídas, histórico e auditoria continuavam no
    // aparelho. Num tablet de cozinha, que é compartilhado por definição, o
    // próximo usuário lia tudo pelo DevTools sem senha nenhuma. Pior no modo
    // suporte: dados do CLIENTE ficavam no aparelho do super-admin.
    //
    // A fila do outbox com item vivo é preservada de propósito: é trabalho que
    // o servidor ainda não recebeu. Quem chama avisa antes (ver Layout.sair).
    limparCacheLocal();
    guardarAparelho(null);
    setAparelho(null);
    carregadoRef.current = null;
    setSessao(null);
    setUsuarios([]);
    setImpersonando(null);
    setDerrubado(false);
    setConfirmacao({ confirmadoEm: null, desvioMs: 0, semInternet: false });
    setNivelLogin(null);
  }, [sessao]);

  // Apelido da casa — a segunda metade do login de todo mundo.
  const definirApelido = useCallback(async (apelido) => {
    const { data, error } = await supabase.rpc('definir_apelido', { p_apelido: apelido });
    if (error) return { erro: error.message };
    setSessao(prev => (prev ? { ...prev, apelido: data } : prev));
    return { ok: true, apelido: data };
  }, []);

  // ── Modo suporte (super-admin vê outro restaurante) ──
  // ⚠️ `produto` entra aqui porque a sessão do suporte continua sendo a do
  // super-admin, que não tem restauranteId nem produto — sem isto o produto
  // efetivo cairia em 'completo' e o suporte abriria estoque, compras e
  // relatórios DENTRO de uma conta que só comprou etiquetas. Como aquele
  // cliente nunca lançou nada, tudo apareceria zerado e o suporte sairia
  // investigando um problema que não existe. Ver produtoAtivo() em utils/produto.js.
  // ⚠️ QUEM ABRE A PORTA É O BANCO (M69, 24/12/2026): ele confere a autorização
  // do cliente e grava a entrada no histórico dele ANTES de liberar a leitura.
  // Por isso aqui se espera a resposta: entrar sem ela dava telas vazias.
  // Devolve o erro, ou null. O que pode (ver ou editar) também vem de lá: o
  // painel pode estar aberto desde antes de o cliente mudar a permissão.
  const verComoRestaurante = useCallback(async (restauranteId, restauranteNome, produto = null) => {
    if (!sessao?.eSuperAdmin || !restauranteId) return 'Só a Aurum entra como suporte.';
    let resposta;
    try { resposta = await supabase.rpc('entrar_como_suporte', { p_restaurante: restauranteId }); }
    catch (e) { resposta = { error: e }; }
    const { data, error } = resposta;
    if (error || !data?.ok) return ehFalhaDeRede(error) ? textoDaFalhaDeRede() : (error?.message || 'O banco não liberou a entrada.');
    setImpersonando({
      restauranteId, restauranteNome: restauranteNome || '', podeMexer: !!data.pode_mexer,
      produto: produto || 'completo',
    });
    return null;
  }, [sessao]);
  // sair fecha a visita no banco: a próxima leitura precisa de outra entrada
  const casaVisitadaRef = useRef(null);
  const sairImpersonacao = useCallback(() => {
    if (casaVisitadaRef.current) supabase.rpc('sair_do_suporte', { p_restaurante: casaVisitadaRef.current }).then(() => {}, () => {});
    setImpersonando(null);
  }, []);
  // A visita ainda vale? Só responde "não" quando o banco disse que não.
  const visitaContinua = useCallback(async (restauranteId) => {
    try {
      const { data, error } = await supabase.rpc('casas_em_suporte');
      return !!error || !Array.isArray(data) || data.includes(restauranteId);
    } catch { return true; }
  }, []);
  // ⚠️ SAIU DA CASA DO CLIENTE (22/12/2026, auditoria: sync-10): itens, custos,
  // endereço e senhas da equipe dele não ficam no computador do suporte. Num
  // efeito, e não no botão: o último desenho da tela ainda grava o cache.
  useEffect(() => {
    const antes = casaVisitadaRef.current;
    casaVisitadaRef.current = impersonando?.restauranteId || null;
    if (antes && antes !== casaVisitadaRef.current) limparCacheDaConta(antes);
  }, [impersonando]);
  const limparDerrubado = useCallback(() => setDerrubado(false), []);

  // ── APARELHOS CONECTADOS (M64, 24/11/2026 — pedido do dono) ──────────
  // O Etiquetas inclui 3 aparelhos na mesma conta; o 4º espera o Pix do
  // aparelho a mais. O BANCO decide (registrar_aparelho): aqui o aparelho só
  // se apresenta — ao abrir, ao voltar para a tela, a cada 5 minutos, e a
  // cada 30 s enquanto espera a Aurum confirmar.
  // ⚠️ Demo, super-admin e modo suporte não ocupam vaga e nem perguntam.
  const usuarioDaVaga = sessao?.restauranteId && !sessao?.demo && !sessao?.eSuperAdmin && !impersonando
    ? sessao.usuarioId : null;
  const aparelhoRef = useRef(null);
  useEffect(() => { aparelhoRef.current = aparelho; }, [aparelho]);
  const conferirAparelho = useCallback(async () => {
    if (!usuarioDaVaga) return null;
    let resp = null;
    try {
      const { data, error } = await supabase.rpc('registrar_aparelho', { p_nome: nomeDoAparelho() });
      if (!error && data && typeof data === 'object') resp = data;
    } catch { /* sem rede: vale a resposta guardada */ }
    if (!resp) return null;
    guardarAparelho(usuarioDaVaga, resp);
    setAparelho(resp);
    return resp;
  }, [usuarioDaVaga]);
  const logoutRef = useRef(null);
  useEffect(() => { logoutRef.current = logout; }, [logout]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- troca de conta: começa da resposta guardada desta conta
    setAparelho(usuarioDaVaga ? lerAparelhoGuardado(usuarioDaVaga) : null);
    if (!usuarioDaVaga) return undefined;
    let vivo = true;
    let ultimo = 0;
    const conferir = async (forcar = false) => {
      if (!forcar && (document.visibilityState !== 'visible' || navigator.onLine === false)) return;
      if (!forcar && Date.now() - ultimo < 15 * 1000) return;
      ultimo = Date.now();
      const r = await conferirAparelho();
      if (!vivo || !r) return;
      // tirado pela Administração de outro aparelho: sai, e a entrada explica
      if (decidirAparelho(r) === 'sair') {
        await logoutRef.current?.();
        setDerrubado('removido');
      }
    };
    conferir(true);
    const relogio = setInterval(() => {
      const esperando = aparelhoRef.current?.situacao === 'aguardando';
      if (esperando || Date.now() - ultimo >= INTERVALO_APARELHO_MS) conferir();
    }, INTERVALO_ESPERANDO_MS);
    const aoVoltar = () => conferir();
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener('online', aoVoltar);
    return () => {
      vivo = false;
      clearInterval(relogio);
      document.removeEventListener('visibilitychange', aoVoltar);
      window.removeEventListener('online', aoVoltar);
    };
  }, [usuarioDaVaga, conferirAparelho]);

  /** A lista da conta: { limite, extras, lista: [...] } — ou null sem rede/sem M64. */
  const listarAparelhos = useCallback(async () => {
    if (sessao?.demo) return null;
    try {
      const { data, error } = await supabase.rpc('meus_aparelhos');
      return error ? null : data;
    } catch { return null; }
  }, [sessao?.demo]);
  /** Tira um aparelho da conta (só com a Administração aberta). Devolve o erro, ou ''. */
  const removerAparelho = useCallback(async (id) => {
    try {
      const { error } = await supabase.rpc('remover_aparelho', { p_id: id });
      return textoDoErro(error);
    } catch { return 'Sem internet: tente de novo.'; }
  }, []);
  /**
   * A senha do login mudou: solta a vaga dos outros aparelhos.
   *
   * ⚠️ SENÃO A CASA FICA SEM VAGA (23/12/2026, auditoria). Trocar a senha
   * encerra a sessão dos outros aparelhos no Supabase, mas a vaga deles
   * continuava ocupada por 30 dias. Eles entravam de novo com a senha nova e
   * caíam em "Limite de aparelhos", com o Pix de R$ 20 na tela — no próprio
   * dia da entrega, seguindo o que o painel manda fazer.
   * Só tira quem está "ativo": quem espera a confirmação de um Pix fica.
   */
  const soltarOutrosAparelhos = useCallback(async () => {
    const r = await listarAparelhos();
    const outros = (r?.lista || []).filter(a => !a.este && a.situacao === 'ativo');
    await Promise.all(outros.map(a => removerAparelho(a.id)));
    return outros.length;
  }, [listarAparelhos, removerAparelho]);
  /** "Já paguei" do aparelho a mais. Devolve o erro, ou ''. */
  const pedirAparelhoExtra = useCallback(async (pagador) => {
    try {
      const { error } = await supabase.rpc('pedir_aparelho_extra', { p_pagador: pagador || null });
      if (error) return textoDoErro(error);
      await conferirAparelho();
      return '';
    } catch { return 'Sem internet: tente de novo.'; }
  }, [conferirAparelho]);

  // ── Esqueci minha senha (envia email de recuperação) ─────────
  /**
   * ⚠️ CONFERE E-MAIL + CNPJ ANTES DE MANDAR QUALQUER COISA.
   *
   * Antes bastava saber o e-mail de alguém para disparar um link de nova senha
   * na caixa daquela pessoa. O link ia para o e-mail dela, então não era falha
   * grave — era ruído que dá para eliminar. Com o CNPJ junto, quem não é da
   * casa não consegue nem incomodar.
   *
   * ⚠️ A CONFERÊNCIA É NO BANCO, não aqui. Fazer no app seria trava de tela:
   * bastaria chamar o Supabase direto. A função `recuperacao_permitida`
   * devolve só true/false, nunca o nome do restaurante nem se o e-mail existe,
   * e tem trava de tentativas — CNPJ é público, e sem ela exigir CNPJ viraria
   * convite para varredura.
   *
   * ⚠️ SÓ A CONTA DONA. As contas de equipe entram com `maria.polobeer` e um
   * endereço interno SEM CAIXA DE ENTRADA: link de recuperação para elas nunca
   * chegaria. Quem troca a senha delas é o dono, em Administração → Contas da
   * equipe. O banco devolve false para elas e a tela explica o caminho, em vez
   * de mandar a pessoa esperar um e-mail que não vem.
   */
  const esqueceuSenha = useCallback(async (email, cnpj) => {
    const { data: pode, error: eChecar } = await supabase
      .rpc('recuperacao_permitida', { p_email: email, p_cnpj: cnpj });
    if (eChecar) return mensagemDoErroAuth(eChecar);
    if (!pode) {
      return 'E-mail e CNPJ não conferem, ou esta conta não é a do responsável pelo restaurante. '
        + 'Contas de equipe não recuperam senha por e-mail — quem troca é o dono, em Administração.';
    }
    const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}`;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    return error ? mensagemDoErroAuth(error) : null;
  }, []);

  // ── Primeiro acesso: cria restaurante + conta diretoria ───────
  const criarPrimeiroAdmin = useCallback(async ({ nome, email, senha, nomeRestaurante, produto,
    cnpj, whatsapp, cidade, uf, termosVersao }) => {
    const cadastro = { nome, nomeRestaurante, produto, cnpj, whatsapp, cidade, uf, termosVersao };

    // ⚠️ Os dados do cadastro viajam no user_metadata. Com a confirmação de
    // e-mail LIGADA o signUp não devolve sessão, e criar_restaurante depende de
    // auth.uid() — não há como criar o restaurante agora. Eles são usados no
    // primeiro acesso autenticado (ver o gancho em carregarPerfil).
    //
    // `emailRedirectTo` é obrigatório: sem ele o link do e-mail volta para a
    // raiz do domínio, e o app vive em /aurum-cozinha-pro/ no GitHub Pages.
    const { data, error } = await supabase.auth.signUp({
      email,
      password: senha,
      options: {
        emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL}`,
        data: { aurum_cadastro: cadastro },
      },
    });
    if (error) return mensagemDoErroAuth(error);
    if (!data.user) return 'Erro inesperado ao criar conta.';

    // ⚠️ SEM SESSÃO = confirmação de e-mail ligada. Não é erro: é o fluxo
    // normal. Devolve um marcador para a tela mostrar "confirme seu e-mail" em
    // vez de uma mensagem de falha. O restaurante nasce quando a pessoa voltar.
    if (!data.session) return { confirmarEmail: true };

    // Confirmação DESLIGADA: sessão veio na hora, cria o restaurante já.
    const args = {
      p_nome_restaurante: nomeRestaurante || `${nome} — Restaurante`,
      p_nome_admin: nome,
    };
    const argsCompletos = {
      ...args,
      p_produto: produto || 'etiquetas',
      p_cnpj: cnpj || null,
      p_whatsapp: whatsapp || null,
      p_cidade: cidade || null,
      p_uf: uf || null,
    };
    let { error: errRpc } = await supabase.rpc('criar_restaurante', argsCompletos);
    // Banco sem a migração 28 não conhece os parâmetros novos e recusa a
    // chamada inteira. Degrada em DOIS passos para o cadastro nunca falhar por
    // migração não rodada — o super-admin ajusta os dados depois no painel.
    if (errRpc && /p_cnpj|p_whatsapp|p_cidade|p_uf|does not exist|schema cache|not find|function/i.test(errRpc.message || '')) {
      ({ error: errRpc } = await supabase.rpc('criar_restaurante', { ...args, p_produto: produto || 'etiquetas' }));
    }
    if (errRpc && /p_produto|does not exist|schema cache|not find|function/i.test(errRpc.message || '')) {
      ({ error: errRpc } = await supabase.rpc('criar_restaurante', args));
    }
    if (errRpc) {
      // A conta Auth já foi criada acima. Se a RPC falha, ela fica ÓRFÃ (sem
      // restaurante/perfil) e o e-mail passa a dar "já registrado" — a pessoa
      // não consegue nem entrar nem recadastrar. Desloga para o e-mail poder
      // ser reaproveitado numa nova tentativa.
      try { await supabase.auth.signOut(); } catch { /* já sem sessão */ }
      if (/criar_restaurante|function|does not exist|schema cache|not find/i.test(errRpc.message || '')) {
        return 'Cadastro indisponível no momento. Fale com o suporte Aurum.';
      }
      return mensagemDoErroAuth(errRpc);
    }

    await semearEstabelecimento(data.user.id, cadastro);
    try { sessionStorage.setItem('aurum_boasvindas', 'novo'); } catch { /* storage indisponível */ }
    await carregarPerfil(data.user.id);
    return null;
  }, [carregarPerfil, semearEstabelecimento]);

  // Reenvia o e-mail de confirmação. A trava de tempo é do lado do Supabase,
  // então aqui só traduzimos o erro para algo legível.
  const reenviarConfirmacao = useCallback(async (email) => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL}` },
    });
    return error ? mensagemDoErroAuth(error) : null;
  }, []);

  // ── Gera token de convite para novo funcionário ───────────────
  const criarConvite = useCallback(async (cargo) => {
    if (!sessao?.restauranteId || sessao?.demo) return null;
    // Conta suspensa ou plano vencido não gera convite (a migração 11 também
    // barra no banco; aqui é só para não oferecer o botão à toa).
    const plano = statusAssinatura(sessao);
    if (!plano.ok) return null;
    // Limite REAL do restaurante (3 padrão; VIP pode ter 4-5 — migração 9),
    // contando também convites pendentes: não gerar código sem vaga para ele.
    // A checagem definitiva continua no banco (RPC aceitar_convite).
    const max = sessao.maxUsuarios || 3;
    const ativos = usuarios.filter(u => u.ativo !== false).length;
    if (ativos + convites.length >= max) return null;
    const { data, error } = await supabase
      .from('convites')
      .insert({ restaurante_id: sessao.restauranteId, cargo })
      .select()
      .single();
    if (error) return null;
    setConvites(prev => [{ ...data }, ...prev]); // mostra na lista de pendentes
    return data.token;
  }, [sessao, usuarios, convites]);

  // ── Lista os convites pendentes (não usados e não expirados) ──
  const carregarConvites = useCallback(async () => {
    if (!sessao?.restauranteId || sessao?.demo) { setConvites([]); return; }
    const { data } = await supabase
      .from('convites')
      .select('token, cargo, expira_em, usado, created_at')
      .eq('restaurante_id', sessao.restauranteId)
      .eq('usado', false)
      .order('created_at', { ascending: false });
    const agora = Date.now();
    setConvites((data || []).filter(c => new Date(c.expira_em).getTime() > agora));
  }, [sessao]);

  // ── Revoga (apaga) um convite ainda não usado ──
  const revogarConvite = useCallback(async (token) => {
    const { error } = await supabase.from('convites').delete().eq('token', token);
    if (error) return error.message;
    setConvites(prev => prev.filter(c => c.token !== token));
    return null;
  }, []);

  // ── Funcionário usa token de convite para se cadastrar ────────
  // A validação roda numa função segura no banco (aceitar_convite), que NÃO
  // expõe a tabela de convites — evita que alguém liste/adivinhe os códigos.
  const usarConvite = useCallback(async ({ token, nome, email, senha }) => {
    // Valida o convite ANTES do signUp: sem isto, um token errado deixava uma
    // conta Auth órfã (e-mail "já registrado" preso em "Cadastro incompleto").
    // Se a RPC ainda não existe no banco (migração 5 não rodada), segue o fluxo
    // antigo — a validação definitiva continua sendo o aceitar_convite abaixo.
    const { data: valido, error: errVal } = await supabase.rpc('convite_valido', { p_token: token });
    if (!errVal && valido === false) return 'Código de convite inválido ou expirado.';

    const { data, error } = await supabase.auth.signUp({ email, password: senha });
    if (error) return error.message;
    if (!data.user) return 'Erro ao criar conta.';

    const { data: aceito, error: errRpc } = await supabase.rpc('aceitar_convite', { p_token: token, p_nome: nome });
    if (errRpc) return errRpc.message;
    if (aceito === false) return 'Código de convite inválido ou expirado.';

    try { sessionStorage.setItem('aurum_boasvindas', 'convite'); } catch { /* storage indisponível */ }
    await carregarPerfil(data.user.id);
    return null;
  }, [carregarPerfil]);

  // ── Alterar cargo de um usuário do mesmo restaurante ─────────
  const alterarCargo = useCallback(async (usuarioId, novoCargo) => {
    if (sessao?.demo) return 'Indisponível na demonstração.';
    if (!sessao?.restauranteId) return;
    // Usa a função segura no banco (valida quem chama e impede autopromoção).
    const { error } = await supabase.rpc('alterar_cargo', { p_usuario: usuarioId, p_cargo: novoCargo });
    if (error) return error.message;
    setUsuarios(prev => prev.map(u => u.id === usuarioId ? { ...u, cargo: novoCargo } : u));
    return null;
  }, [sessao]);

  // ── Desativar / reativar acesso (libera vaga sem apagar histórico) ──
  const desativarUsuario = useCallback(async (usuarioId) => {
    if (sessao?.demo) return 'Indisponível na demonstração.';
    if (!sessao?.restauranteId) return 'Sem restaurante.';
    const { error } = await supabase.rpc('desativar_usuario', { p_usuario: usuarioId });
    if (error) return error.message;
    setUsuarios(prev => prev.map(u => u.id === usuarioId ? { ...u, ativo: false } : u));
    return null;
  }, [sessao]);

  const reativarUsuario = useCallback(async (usuarioId) => {
    if (sessao?.demo) return 'Indisponível na demonstração.';
    if (!sessao?.restauranteId) return 'Sem restaurante.';
    const { error } = await supabase.rpc('reativar_usuario', { p_usuario: usuarioId });
    if (error) return error.message;
    setUsuarios(prev => prev.map(u => u.id === usuarioId ? { ...u, ativo: true } : u));
    return null;
  }, [sessao]);

  // ── Cliente avisa que pagou por Pix (super-admin ativa depois) ──
  // Funciona mesmo com a conta vencida/bloqueada (RPC SECURITY DEFINER).
  const avisarPagamento = useCallback(async (plano, nomePagador) => {
    if (sessao?.demo) return 'Indisponível na demonstração.';
    if (!sessao?.restauranteId) return 'Sem restaurante.';
    // p_nome: fallback silencioso se o banco ainda não tem a migração 14
    let { error } = await supabase.rpc('avisar_pagamento', { p_plano: plano || 'mensal', p_nome: nomePagador || null });
    if (error && /p_nome|function|does not exist|schema cache|not find/i.test(error.message || '')) {
      ({ error } = await supabase.rpc('avisar_pagamento', { p_plano: plano || 'mensal' }));
    }
    return textoDoErro(error) || null;
  }, [sessao]);

  // Fecha a tela de senha nova: a senha foi trocada, ou a pessoa tocou em
  // "Agora não" (ela já entrou pelo link; a senha antiga continua valendo).
  // ⚠️ ENTRA NO APP, não só sai da tela. Quem chegou pelo link do e-mail já
  // tem sessão válida, mas o perfil pode não ter sido carregado — o caminho da
  // recuperação sai cedo justamente para mostrar a tela de senha. Sem esta
  // parte, a pessoa ficava parada numa tela que não é mais nada: nem senha,
  // nem app.
  const sairDaRecuperacao = useCallback(async () => {
    marcarRecuperacao(false);
    setRecuperando(false);
    if (sessao) return;
    const { data } = await supabase.auth.getSession();
    const uid = data?.session?.user?.id;
    if (uid) { carregadoRef.current = uid; carregarPerfil(uid); }
  }, [sessao, carregarPerfil]);

  // ── Definir/trocar a própria senha ───────────────────────────
  //
  // ⚠️ DEPOIS DE 24 H, SÓ COM O CÓDIGO DO E-MAIL (21/12/2026). A "troca segura
  // de senha" está LIGADA no Supabase: quem entrou há mais de 24 h só troca a
  // senha com um código que o Supabase manda para o e-mail da conta. No jeito
  // do Magurō o login da casa fica aberto no aparelho por semanas, então
  // "Trocar senha" da Administração falhava SEMPRE, com uma mensagem em
  // inglês. A trava é boa (quem pega o aparelho da cozinha não troca a senha
  // do dono): o app só precisava pedir o código. Ver pedirCodigoDaSenha.
  // A recuperação por e-mail nunca cai aqui: o link cria uma sessão nova.
  // ⚠️ E COM A SENHA ATUAL (23/12/2026): nas primeiras 24 h do login o código não
  // é pedido, e quem estivesse com o aparelho trocava a senha do dono. A tela da
  // recuperação não manda `atual`: quem entra pelo link do e-mail não a tem, e o
  // Supabase não a cobra dessa sessão.
  const atualizarSenha = useCallback(async (novaSenha, { codigo, atual } = {}) => {
    if (sessao?.demo) return 'Indisponível na demonstração.';
    const nonce = String(codigo ?? '').trim();
    const { error } = await supabase.auth.updateUser({
      password: novaSenha, ...(nonce ? { nonce } : {}), ...(atual ? { current_password: atual } : {}),
    });
    if (error) return erroDaTrocaDeSenha(error) || mensagemDoErroAuth(error);
    setRecuperando(false);
    // ⚠️ AVISA AS OUTRAS ABAS. O app é instalável, então o link do e-mail abre
    // em DOIS lugares no celular: a aba do navegador e a janela do app já
    // instalado. As duas dividem a mesma sessão, mas cada uma tem o seu estado
    // de tela — quem trocou a senha entra no app e a outra fica parada,
    // mostrando um formulário que já não vale mais. O dono viu isso na prática.
    // `localStorage` porque o evento `storage` dispara justamente nas OUTRAS
    // abas da mesma origem, que é exatamente quem precisa saber.
    try { localStorage.setItem(AVISO_SENHA_TROCADA, String(Date.now())); }
    catch { /* aparelho sem storage — a aba órfã continua, mas nada quebra */ }
    await sairDaRecuperacao();
    return null;
  }, [sessao, sairDaRecuperacao]);

  // Manda o código de 6 números para o e-mail da conta (ver atualizarSenha).
  // ⚠️ O Supabase aceita um pedido por minuto por conta, e o e-mail sai da
  // mesma cota dos outros (30 por hora no projeto inteiro).
  const pedirCodigoDaSenha = useCallback(async () => {
    if (sessao?.demo) return 'Indisponível na demonstração.';
    const { error } = await supabase.auth.reauthenticate();
    if (!error) return null;
    return erroDoPedidoDeCodigo(error) || mensagemDoErroAuth(error);
  }, [sessao]);

  // ── Administração com senha: o que vale AGORA neste aparelho ───────────
  const idDaSessao = sessao ? (sessao.demo ? 'demo' : sessao.usuarioId) : null;
  const admAberta = !!idDaSessao && admAbertaDe === idDaSessao;
  // ⚠️ SAIU DA CONTA, FECHOU (22/12/2026, auditoria: acesso-6). O nome de quem
  // abriu ficava guardado: sair e entrar de novo com a mesma conta, sem fechar
  // o app, trazia a Administração já aberta, sem senha.
  if (admAbertaDe && !admAberta) setAdmAbertaDe(null);
  // a conta real (não a demonstração, não o super-admin) que pergunta ao banco
  const uidAdm = sessao && !sessao.demo && !sessao.eSuperAdmin && sessao.restauranteId ? sessao.usuarioId : null;
  const infoAdm = admInfo.uid === uidAdm ? admInfo : ((uidAdm && cacheGet('_adm', uidAdm, null)) || {});
  const admNoServidor = uidAdm ? (infoAdm.servidor ?? null) : null;
  const temSenhaAdm = sessao?.demo ? true : (infoAdm.temSenha ?? null);
  // a Administração pede senha neste aparelho? (banco sem a M62: não, como antes)
  const comSenhaAdm = !!sessao && !sessao.eSuperAdmin && !!sessao.cargo && (!!sessao.demo || admNoServidor !== false);

  // ⚠️ RELÊ A CADA CONFIRMAÇÃO DA CONTA (23/12/2026, auditoria), e não só ao
  // entrar: o dono cria a senha no celular dele, e o aparelho da cozinha, que
  // já estava aberto, seguia oferecendo "criar a primeira" até fechar o app.
  const uidAdmRef = useRef(null);
  useEffect(() => { uidAdmRef.current = uidAdm; }, [uidAdm]);
  const conferirSenhaDaAdministracao = useCallback(async () => {
    if (!uidAdm) return;
    let resposta;
    try { resposta = await supabase.rpc('tem_senha_administracao'); } catch { return; /* sem internet: fica o guardado */ }
    if (uidAdmRef.current !== uidAdm) return; // saiu ou trocou de conta no meio
    const { data, error } = resposta;
    // banco sem a M62: segue como antes; erro de rede: fica o guardado
    if (error && !ehFuncaoAusente(error)) return;
    const v = error ? { uid: uidAdm, servidor: false, temSenha: null } : { uid: uidAdm, servidor: true, temSenha: !!data };
    setAdmInfo(v); cacheSet('_adm', uidAdm, v);
  }, [uidAdm]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- pergunta ao servidor; o estado muda quando ele responde
  useEffect(() => { conferirSenhaDaAdministracao(); }, [conferirSenhaDaAdministracao, confirmacao.confirmadoEm]);

  // ── O ACEITE DOS TERMOS e a senha inicial (M69, 24/12/2026) ────────────
  // O que o banco sabe desta conta: { versao, aceito_em, senha_inicial,
  // montagem }, ou null enquanto ele não respondeu (sem internet, banco sem a
  // M69): aí nenhuma tela é cobrada. ⚠️ Só a conta dona, que assina o contrato.
  const [aceiteLido, setAceiteLido] = useState(null);
  const uidDona = sessao?.cargo === 'diretoria' ? uidAdm : null;
  const aceite = uidDona && aceiteLido?.uid === uidDona ? aceiteLido : null;
  const conferirAceite = useCallback(async () => {
    if (!uidDona) return;
    try {
      const lido = await supabase.rpc('meu_aceite');
      let data = lido.data;
      if (lido.error || !data) return;
      // ⚠️ A CAIXA MARCADA NO CADASTRO vira aceite aqui, e não na hora de criar
      // a conta: com o e-mail por confirmar ainda não há sessão, e uma falha de
      // rede perdia o registro. A data gravada é a do cadastro (quem põe é o banco).
      if (!data.versao) {
        const versao = (await supabase.auth.getSession()).data?.session?.user?.user_metadata?.aurum_cadastro?.termosVersao;
        const doCadastro = versao ? await supabase.rpc('aceitar_termos', { p_versao: versao }) : null;
        if (doCadastro?.data) data = doCadastro.data; // recusou: a tela pede, como em qualquer conta
      }
      if (uidAdmRef.current !== uidDona) return;
      setAceiteLido({ ...data, uid: uidDona });
    } catch { /* sem internet: pergunta de novo na próxima confirmação */ }
  }, [uidDona]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- pergunta ao servidor; o estado muda quando ele responde
  useEffect(() => { conferirAceite(); }, [conferirAceite, confirmacao.confirmadoEm]);
  // Devolve o erro, ou null
  const aceitarTermos = useCallback(async (versao) => {
    if (!uidDona) return 'Só a conta dona aceita os Termos.';
    try {
      const { data, error } = await supabase.rpc('aceitar_termos', { p_versao: versao });
      if (error) return ehFalhaDeRede(error) ? await textoDaFalhaDeRede() : (error.message || 'Não gravou.');
      if (data) setAceiteLido({ ...data, uid: uidDona });
      return null;
    } catch { return textoDaFalhaDeRede(); }
  }, [uidDona]);

  const abrirAdministracao = useCallback(async (senha) => {
    if (!sessao) return { ok: false, motivo: 'erro' };
    if (sessao.demo) {
      const d = demoAdmRef.current;
      const agora = Date.now();
      if (d.esperaAte > agora) return { ok: false, motivo: 'espera', segundos: Math.ceil((d.esperaAte - agora) / 1000) };
      if (senha !== d.senha) {
        d.erros += 1;
        if (d.erros % ERROS_ANTES_DE_ESPERAR === 0) {
          d.esperaAte = agora + SEGUNDOS_DE_ESPERA_DEMO * 1000;
          return { ok: false, motivo: 'espera', segundos: SEGUNDOS_DE_ESPERA_DEMO };
        }
        return { ok: false, motivo: 'senha', restantes: ERROS_ANTES_DE_ESPERAR - (d.erros % ERROS_ANTES_DE_ESPERAR) };
      }
      d.erros = 0;
      setAdmAbertaDe('demo');
      return { ok: true };
    }
    try {
      const { data, error } = await supabase.rpc('abrir_administracao', { p_senha: senha });
      if (error) {
        if (ehFuncaoAusente(error)) return { ok: false, motivo: 'sem_servidor' };
        if (!ehFalhaDeRede(error)) return { ok: false, motivo: 'erro', mensagem: error.message };
        // sem internet, ou o servidor fora do ar? são conselhos diferentes
        const texto = await textoDaFalhaDeRede();
        return texto === TEXTO_SERVIDOR_FORA ? { ok: false, motivo: 'erro', mensagem: texto } : { ok: false, motivo: 'rede' };
      }
      if (data?.ok) { setAdmAbertaDe(sessao.usuarioId); return { ok: true }; }
      if (data?.motivo === 'sem_senha') setAdmInfo({ uid: sessao.usuarioId, servidor: true, temSenha: false });
      return data || { ok: false, motivo: 'erro' };
    } catch (e) {
      return { ok: false, motivo: 'rede', mensagem: e?.message };
    }
  }, [sessao]);

  // Fecha neste aparelho — e avisa o banco (fecha lá também; se a internet
  // falhar, o banco fecha sozinho em minutos)
  const fecharAdministracao = useCallback(() => {
    setAdmAbertaDe(null);
    if (sessao && !sessao.demo && !sessao.eSuperAdmin) supabase.rpc('fechar_administracao').then(() => {}, () => {});
  }, [sessao]);

  // Enquanto alguém mexe, o banco segura a Administração aberta mais um pouco
  const renovarAdministracao = useCallback(() => {
    if (!sessao || sessao.demo) return;
    supabase.rpc('renovar_administracao').then(({ data, error }) => {
      if (!error && data && data.ok === false) setAdmAbertaDe(null); // o banco já tinha fechado
    }, () => {});
  }, [sessao]);

  // ⚠️ FECHA SOZINHA com MINUTOS_PARADA_ADM sem ninguém tocar na tela — no
  // aparelho da cozinha, quem abriu pode ter saído de perto. Tocando, a cada
  // minuto o banco ganha mais prazo.
  // ⚠️ O ÚLTIMO TOQUE MORA NUM REF (redesign, 25/11/2026): o cabeçalho lê para
  // mostrar "Fecha em 0:45" no último minuto (admFechaEm).
  const ultimoToqueAdmRef = useRef(0);
  const admFechaEm = useCallback(() => (admAberta ? ultimoToqueAdmRef.current + MINUTOS_PARADA_ADM * 60_000 : 0), [admAberta]);
  useEffect(() => {
    if (!admAberta) return undefined;
    ultimoToqueAdmRef.current = Date.now();
    let renovadoEm = Date.now();
    const tocou = () => { ultimoToqueAdmRef.current = Date.now(); };
    const conferir = () => {
      const agora = Date.now();
      const ultimoToque = ultimoToqueAdmRef.current;
      if (agora - ultimoToque >= MINUTOS_PARADA_ADM * 60_000) { fecharAdministracao(); return; }
      if (agora - renovadoEm >= 60_000 && agora - ultimoToque < 60_000) { renovadoEm = agora; renovarAdministracao(); }
    };
    window.addEventListener('pointerdown', tocou, true);
    window.addEventListener('keydown', tocou, true);
    document.addEventListener('visibilitychange', conferir);
    const relogio = setInterval(conferir, 5_000);
    return () => {
      window.removeEventListener('pointerdown', tocou, true);
      window.removeEventListener('keydown', tocou, true);
      document.removeEventListener('visibilitychange', conferir);
      clearInterval(relogio);
    };
  }, [admAberta, fecharAdministracao, renovarAdministracao]);

  // A primeira senha, e o "esqueci a senha": quem prova que é o dono digitando
  // a senha do LOGIN desta conta. O banco confere que esse login acabou de
  // acontecer (M62) antes de aceitar a senha nova.
  // ⚠️ NUM CLIENTE À PARTE (22/12/2026, auditoria: acesso-2 — ver
  // clienteAvulso): a sessão deste aparelho não muda, então ele continua sendo
  // o mesmo aparelho para o banco. A prova vive só na memória, até a senha
  // nova ser salva, a pessoa sair ou confirmar de novo.
  const provaDoLoginRef = useRef(null);
  const soltarProva = useCallback(() => {
    const cliente = provaDoLoginRef.current;
    provaDoLoginRef.current = null;
    soltarAvulso(cliente);
  }, []);
  // saiu da conta (ou trocou) no meio: a prova era da outra
  useEffect(() => () => soltarProva(), [idDaSessao, soltarProva]);

  const confirmarSenhaDoLogin = useCallback(async (senhaLogin) => {
    if (!sessao || sessao.demo) return 'Indisponível na demonstração.';
    if (sessao.cargo !== 'diretoria') return 'Só a conta dona cria ou troca a senha da Administração.';
    soltarProva();
    let cliente = null;
    try {
      // ⚠️ O E-MAIL DE AGORA, do servidor (23/12/2026): trocado noutro
      // aparelho, o da sessão aberta é o velho, e a senha certa dava errada.
      const email = (await supabase.auth.getUser()).data?.user?.email || sessao.email;
      if (!email) return 'Sua sessão expirou. Entre de novo.';
      cliente = clienteAvulso();
      const { error } = await cliente.auth.signInWithPassword({ email, password: senhaLogin });
      if (!error) { provaDoLoginRef.current = cliente; return null; }
      soltarAvulso(cliente);
      return /invalid login|invalid credentials/i.test(error.message || '')
        ? 'Senha do login errada.' : (ehFalhaDeRede(error) ? await textoDaFalhaDeRede() : (error.message || 'Não consegui conferir.'));
    } catch {
      soltarAvulso(cliente);
      return textoDaFalhaDeRede();
    }
  }, [sessao, soltarProva]);

  /**
   * Grava a senha da Administração. Com ela aberta (o cartão "Trocar a senha"),
   * vale a sessão deste aparelho; `peloLogin` usa a prova de
   * confirmarSenhaDoLogin (a primeira senha, ou "esqueci"). Devolve o erro, ou
   * null — PROVA_VENCEU quando é preciso confirmar o login de novo.
   */
  const definirSenhaAdministracao = useCallback(async (nova, { peloLogin = false } = {}) => {
    if (!senhaAdmValida(nova)) return `A senha da Administração tem de ${MIN_DIGITOS_ADM} a ${MAX_DIGITOS_ADM} números.`;
    if (!sessao) return 'Sem sessão.';
    if (sessao.demo) { demoAdmRef.current = { ...senhaDaDemoNova(), senha: nova }; return null; }
    const cliente = peloLogin ? provaDoLoginRef.current : supabase;
    if (!cliente) return PROVA_VENCEU;
    try {
      const { error } = await cliente.rpc('definir_senha_administracao', { p_nova: nova });
      if (error) {
        if (ehFuncaoAusente(error)) return textoDaRecusa({ motivo: 'sem_servidor' });
        if (ehFalhaDeRede(error)) return await textoDaFalhaDeRede();
        if (peloLogin && provaVencida(error)) { soltarProva(); return PROVA_VENCEU; }
        return error.message || 'Não salvou.';
      }
    } catch {
      return textoDaFalhaDeRede();
    }
    if (peloLogin) soltarProva();
    const v = { uid: sessao.usuarioId, servidor: true, temSenha: true };
    setAdmInfo(v); cacheSet('_adm', sessao.usuarioId, v);
    return null;
  }, [sessao, soltarProva]);

  // ⚠️ A SESSÃO QUE O APP ENXERGA: com a senha da Administração ligada, o
  // `cargo` é o EFETIVO ('diretoria' aberta, 'cozinha' fechada) e o gravado
  // na conta vai em `cargoDaConta`. Toda trava da tela (pode, temPermissao,
  // acessosAdmin) segue sozinha, sem saber que existe senha. Banco sem a M62:
  // a sessão de sempre.
  const sessaoEfetiva = useMemo(() => {
    if (!comSenhaAdm) return sessao;
    return { ...sessao, cargo: cargoEfetivo({ sessao, aberta: admAberta, noServidor: admNoServidor }), cargoDaConta: sessao.cargo, cargoRotulo: null };
  }, [sessao, comSenhaAdm, admAberta, admNoServidor]);

  const temPermissao = useCallback((cargoMinimo) => {
    if (sessaoEfetiva?.eSuperAdmin) return true; // super-admin acessa tudo (inclusive em modo suporte)
    if (!sessaoEfetiva?.cargo) return false;
    return nivelDoCargo(sessaoEfetiva.cargo) >= nivelDoCargo(cargoMinimo);
  }, [sessaoEfetiva]);

  // ⚠️ MEMOIZADO pelo mesmo motivo do AppContext: este provider fica DENTRO do
  // UIProvider, que guarda os toasts. Cada toast o re-renderizava e, sem o
  // memo, entregava um `value` novo a quem chama useAuth() — cascata de
  // re-render sem nenhuma mudança de sessão. Toda chave vai nas dependências;
  // o eslint confere.
  const valor = useMemo(() => ({
      // ⚠️ a sessão EFETIVA (ver sessaoEfetiva): o cargo segue a Administração
      sessao: sessaoEfetiva, carregando, usuarios, recuperando, sairDaRecuperacao, erroDoLink,
      convites, carregarConvites, revogarConvite,
      login, logout, entrarDemo, esqueceuSenha, atualizarSenha, pedirCodigoDaSenha,
      criarPrimeiroAdmin, reenviarConfirmacao, cadastroPendenteErro,
      criarConvite, usarConvite, alterarCargo,
      desativarUsuario, reativarUsuario, avisarPagamento,
      definirApelido,
      temPermissao,
      impersonando, verComoRestaurante, sairImpersonacao, visitaContinua,
      derrubado, limparDerrubado,
      confirmacao, reconfirmar, definirUnidadeDaConta, nivelLogin, verificarNivel,
      // aparelhos conectados (M64)
      aparelho, conferirAparelho, listarAparelhos, removerAparelho, soltarOutrosAparelhos, pedirAparelhoExtra,
      // a Administração com senha (23/11/2026)
      administracaoComSenha: comSenhaAdm, administracaoAberta: admAberta, temSenhaAdministracao: temSenhaAdm,
      abrirAdministracao, fecharAdministracao, confirmarSenhaDoLogin, definirSenhaAdministracao, admFechaEm,
      conferirSenhaDaAdministracao,
      // o aceite dos Termos e a senha inicial (M69)
      aceite, aceitarTermos, conferirAceite,
    }), [
    sessaoEfetiva, carregando, usuarios, recuperando, sairDaRecuperacao, erroDoLink,
    convites, carregarConvites, revogarConvite, login, logout,
    entrarDemo, esqueceuSenha, atualizarSenha, pedirCodigoDaSenha, criarPrimeiroAdmin, reenviarConfirmacao,
    cadastroPendenteErro, criarConvite, usarConvite, alterarCargo, desativarUsuario,
    reativarUsuario, avisarPagamento,
    definirApelido, temPermissao, impersonando, verComoRestaurante, sairImpersonacao, visitaContinua,
    derrubado, limparDerrubado, confirmacao, reconfirmar, definirUnidadeDaConta, nivelLogin, verificarNivel,
    aparelho, conferirAparelho, listarAparelhos, removerAparelho, soltarOutrosAparelhos, pedirAparelhoExtra,
    comSenhaAdm, admAberta, temSenhaAdm, abrirAdministracao, fecharAdministracao, admFechaEm, confirmarSenhaDoLogin, definirSenhaAdministracao,
    conferirSenhaDaAdministracao, aceite, aceitarTermos, conferirAceite,
  ]);

  return (
    <AuthContext.Provider value={valor}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
