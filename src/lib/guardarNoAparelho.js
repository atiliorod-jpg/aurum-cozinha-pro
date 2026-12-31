// =====================================================================
//  NÃO APAGUE O APP DESTE APARELHO (31/12/2026)
//
//  Com o celular sem espaço, o navegador apaga sozinho o que os sites
//  guardaram, começando pelos menos usados. Aqui isso é o próprio app, que abre
//  sem internet, e a cópia dos registros: a cozinha só descobriria com o Wi-Fi
//  fora. `persist()` pede para este site ficar de fora da limpeza.
//
//  ⚠️ O Chrome decide sozinho, sem perguntar nada, e costuma aceitar quando o
//  app está instalado ou é muito usado. Por isso o pedido se repete a cada
//  abertura e na instalação. O Firefox abre uma pergunta no meio da tela: lá
//  não pedimos.
//  ⚠️ Não protege de quem limpa os dados do navegador à mão.
// =====================================================================
export async function pedirParaNaoApagar() {
  try {
    const guarda = navigator.storage;
    if (!guarda?.persist || /firefox/i.test(navigator.userAgent)) return false;
    if (await guarda.persisted?.()) return true;
    return await guarda.persist();
  } catch { return false; } // recusar não muda nada no uso
}
