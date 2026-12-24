import { useState } from 'react';
import Botao from '../Botao';
import { useAuth, SENHA_PRECISA_CODIGO } from '../../store/AuthContext';
import { explicarErroAuth } from '../../utils/conexao';
import { cacheGet, cacheSet } from '../../lib/cache';

const MIN = 8; // o mesmo mínimo do projeto (C3, scripts/travas-de-senha.mjs)

// ⚠️ O CÓDIGO FOI PEDIDO, E A PESSOA FOI BUSCAR NO E-MAIL (23/12/2026,
// auditoria). A Administração fecha sozinha em 3 minutos: na volta, este
// cartão nascia do zero, sem o campo do código, e salvar mandava OUTRO código
// (o que ela tinha na mão deixava de valer). Agora lembra o pedido por 1 hora,
// que é quanto o código dura. Só a hora: as senhas digitadas não ficam
// guardadas em lugar nenhum.
const DURA_O_CODIGO_MS = 60 * 60 * 1000;
const codigoPedido = (uid) => {
  const p = cacheGet('_senha', 'codigo', null);
  return !!uid && p?.uid === uid && Date.now() - p.em < DURA_O_CODIGO_MS;
};

/**
 * Trocar a PRÓPRIA senha, de dentro do app.
 *
 * ⚠️ POR QUE EXISTE (10/09/2026). A conta aberta pelo painel da Aurum passou a
 * nascer com uma senha sorteada que a AURUM vê — o dono monta a conta, entra,
 * deixa pronta e só então entrega. A promessa dessa entrega é "o cliente troca
 * a senha quando quiser", e até aqui o app não tinha onde: a única troca de
 * senha era a tela do link de recuperação por e-mail. Sem este cartão, a
 * senha que a Aurum conhece ficaria sendo a senha do cliente para sempre.
 *
 * ⚠️ SÓ A CONTA DONA. A conta de equipe tem a senha trocada pelo dono, em
 * Contas da equipe — é assim que ele tira alguém que saiu. E o super-admin no
 * modo suporte não vê o cartão: ali a sessão é a DELE, e o cartão trocaria a
 * senha da Aurum a partir da tela do cliente.
 *
 * ⚠️ CÓDIGO DO E-MAIL (21/12/2026). Com o login aberto há mais de 24 h, o
 * Supabase só troca a senha com um código mandado ao e-mail da conta (a
 * "troca segura" está ligada). O cartão pede o código na mesma tela e
 * guarda as senhas digitadas: a pessoa só digita o código e confirma.
 *
 * ⚠️ E A SENHA ATUAL (23/12/2026), sempre: antes das 24 h o código não é pedido,
 * e quem estivesse com o aparelho na mão trocava a senha do dono.
 */
export default function CartaoMinhaSenha({ toast }) {
  const { sessao } = useAuth();
  const [aberto, setAberto] = useState(() => codigoPedido(sessao?.usuarioId));

  if (!sessao || sessao.demo || sessao.eSuperAdmin || sessao.cargo !== 'diretoria') return null;

  return (
    <div className="cartao space-y-3">
      <div>
        <h2 className="titulo-secao">Minha senha</h2>
        <p className="text-sm text-polo-tinta mt-0.5">
          A senha do login da casa, a que entra com o e-mail.
        </p>
      </div>
      {!aberto ? (
        <Botao variante="contorno" tamanho="sm" onClick={() => setAberto(true)}>
          Trocar senha
        </Botao>
      ) : (
        <FormularioDaSenha toast={toast} aoTrocar={trocada => { setAberto(false); toast(trocada, 'sucesso', { duracao: 7000 }); }}
          aoCancelar={() => setAberto(false)} />
      )}
    </div>
  );
}

/**
 * O formulário da troca, usado no cartão acima e no primeiro acesso
 * (components/PrimeiroAcesso.jsx, que já sabe a `senhaAtual`).
 * `aoTrocar` recebe a frase do que aconteceu.
 */
export function FormularioDaSenha({ toast, senhaAtual = '', aoTrocar, aoCancelar = null }) {
  const { sessao, atualizarSenha, pedirCodigoDaSenha, soltarOutrosAparelhos } = useAuth();
  const [atual, setAtual] = useState(senhaAtual);
  const [senha, setSenha] = useState('');
  const [repetir, setRepetir] = useState('');
  const [ver, setVer] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  // o Supabase pediu o código do e-mail: a partir daqui o botão confirma com ele
  const [pediuCodigo, setPediuCodigo] = useState(() => codigoPedido(sessao?.usuarioId));
  const [codigo, setCodigo] = useState('');

  // as senhas digitadas somem com o formulário; o pedido do código é guardado
  const esquecerCodigo = () => cacheSet('_senha', 'codigo', null);

  const mandarCodigo = async () => {
    setOcupado(true);
    const erro = await pedirCodigoDaSenha();
    setOcupado(false);
    if (erro) { toast(`O código não foi enviado: ${await explicarErroAuth(erro)}`, 'erro'); return; }
    setPediuCodigo(true);
    cacheSet('_senha', 'codigo', { uid: sessao.usuarioId, em: Date.now() });
    toast('Mandamos um código para o e-mail da conta. Digite-o abaixo.', 'sucesso', { duracao: 7000 });
  };

  const salvar = async () => {
    if (!atual) { toast('Digite a senha atual do login.', 'aviso'); return; }
    if (senha.length < MIN) { toast(`A senha precisa de ao menos ${MIN} caracteres.`, 'aviso'); return; }
    // ⚠️ DIGITADA DUAS VEZES: um erro de digitação na nova tranca o dono fora
    // da própria conta.
    if (senha !== repetir) { toast('As duas senhas não são iguais.', 'aviso'); return; }
    if (pediuCodigo && !/^\d{6,10}$/.test(codigo.trim())) {
      toast('Digite o código de números que chegou no e-mail.', 'aviso'); return;
    }
    setOcupado(true);
    const erro = await atualizarSenha(senha, { codigo: pediuCodigo ? codigo : undefined, atual });
    if (erro) setOcupado(false);
    if (erro === SENHA_PRECISA_CODIGO) { await mandarCodigo(); return; }
    if (erro) { toast(`A senha não foi trocada: ${await explicarErroAuth(erro)}`, 'erro'); return; }
    // os outros aparelhos saem da conta com a senha velha: a vaga deles também
    const outros = await soltarOutrosAparelhos();
    setOcupado(false);
    esquecerCodigo();
    aoTrocar(outros
      ? 'Senha trocada. Os outros aparelhos vão pedir a senha nova.'
      : 'Senha trocada. Use a nova no próximo acesso.');
  };

  const inputCls = 'campo';

  return (
    <div className="space-y-2">
      <input type={ver ? 'text' : 'password'} autoComplete="current-password" value={atual}
        onChange={e => setAtual(e.target.value)} placeholder="Senha atual"
        aria-label="Senha atual" className={inputCls} />
      <input type={ver ? 'text' : 'password'} autoComplete="new-password" value={senha}
        onChange={e => setSenha(e.target.value)} placeholder={`Nova senha (mínimo ${MIN})`}
        aria-label="Nova senha" className={inputCls} />
      <input type={ver ? 'text' : 'password'} autoComplete="new-password" value={repetir}
        onChange={e => setRepetir(e.target.value)} placeholder="Repita a nova senha"
        aria-label="Repita a nova senha" className={inputCls} />
      {pediuCodigo && (
        <div className="space-y-1">
          <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={10}
            value={codigo} onChange={e => setCodigo(e.target.value.replace(/\D/g, ''))}
            placeholder="Código do e-mail" aria-label="Código que chegou no e-mail" className={inputCls} />
          <button type="button" onClick={mandarCodigo} disabled={ocupado}
            className="text-sm font-semibold text-polo-navy underline min-h-11">
            Mandar outro código
          </button>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm text-polo-tinta min-h-12">
        <input type="checkbox" checked={ver} onChange={e => setVer(e.target.checked)} />
        Mostrar o que estou digitando
      </label>
      <div className="flex gap-2">
        {aoCancelar && <Botao variante="secundario" tamanho="sm" onClick={() => { esquecerCodigo(); aoCancelar(); }} disabled={ocupado}>Cancelar</Botao>}
        <Botao tamanho="sm" onClick={salvar} disabled={ocupado}>{ocupado ? 'Salvando…' : pediuCodigo ? 'Confirmar' : 'Salvar senha'}</Botao>
      </div>
    </div>
  );
}
