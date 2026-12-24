// =====================================================================
//  O CAMINHO ATÉ O SERVIDOR (23/12/2026, auditoria)
//
//  Toda conversa do app com o Supabase passa por aqui. São três cuidados que
//  a biblioteca dele não tem:
//
//  1) SERVIDOR COM PROBLEMA NÃO É "SAIU DA CONTA". Ao renovar o acesso, a
//     biblioteca só guarda a sessão se a falha for 502/503/504. Com 500 (o
//     banco do login reiniciando), 429 (pedidos demais) ou 540 (projeto
//     pausado) ela APAGA a sessão: a cozinha caía no login, no meio do
//     serviço, por um defeito que passa sozinho em minutos. Aqui essas
//     respostas viram 503, e o app segue com a cópia de até 72 h.
//  2) RELÓGIO DO APARELHO ADIANTADO. A validade do acesso vem na hora do
//     SERVIDOR e é comparada com a do aparelho: adiantado 1 hora ou mais, todo
//     acesso já nasce vencido, e o app renovava de novo a cada pedido. Sem o
//     `expires_at`, a biblioteca conta a partir da hora do próprio aparelho.
//  3) RELÓGIO ATRASADO. O aparelho acha que o acesso ainda vale e o banco
//     recusa ("JWT expired", em inglês, na tela). Renova e repete UMA vez — o
//     pedido recusado não chegou a ser feito, então repetir não duplica nada.
//
//  ⚠️ Recusa DE VERDADE (400/401/403: senha trocada noutro aparelho, sessão
//  encerrada) passa como veio: aí a pessoa tem mesmo de entrar de novo.
// =====================================================================

const ehRenovacao = (u) => /\/auth\/v1\/token\?.*grant_type=refresh_token/.test(u);
const ehEntrada = (u) => u.includes('/auth/v1/token');
const falhaQuePassa = (status) => status >= 500 || status === 429 || status === 408;

/**
 * @param buscar  o fetch de verdade
 * @param renovar renova o acesso e devolve o novo, ou null (só o cliente do app)
 */
export function buscaDoServidor(buscar, renovar = null) {
  return async (alvo, opcoes = {}) => {
    const resposta = await buscar(alvo, opcoes);
    const endereco = String(alvo?.url || alvo);

    if (ehEntrada(endereco)) {
      if (ehRenovacao(endereco) && falhaQuePassa(resposta.status)) {
        return new Response(resposta.body, { status: 503, headers: resposta.headers });
      }
      if (resposta.ok) return semHoraDoServidor(resposta);
      return resposta;
    }

    if (renovar && resposta.status === 401 && endereco.includes('/rest/v1/')) {
      const corpo = await resposta.clone().json().catch(() => null);
      if (/jwt expired/i.test(corpo?.message || '')) {
        const acesso = await renovar().catch(() => null);
        if (acesso) {
          const cabecalhos = new Headers(opcoes.headers);
          cabecalhos.set('Authorization', `Bearer ${acesso}`);
          return buscar(alvo, { ...opcoes, headers: cabecalhos });
        }
      }
    }
    return resposta;
  };
}

// A mesma resposta, sem a hora de vencimento do servidor (a duração fica).
async function semHoraDoServidor(resposta) {
  const corpo = await resposta.clone().json().catch(() => null);
  if (!corpo?.expires_at || !corpo.expires_in) return resposta;
  delete corpo.expires_at;
  const cabecalhos = new Headers(resposta.headers);
  // o corpo mudou de tamanho e já não está comprimido
  cabecalhos.delete('content-length');
  cabecalhos.delete('content-encoding');
  return new Response(JSON.stringify(corpo), { status: resposta.status, headers: cabecalhos });
}
