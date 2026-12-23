import { test, expect } from '@playwright/test';

// =====================================================================
//  O APP SEM INTERNET (23/09/2026) — no navegador de verdade, sem conta real.
//
//  O robô deixa no aparelho uma sessão do Supabase com o token VENCIDO (o
//  caso de toda manhã: app fechado à noite) e corta só a conexão com o banco
//  — o app em si abre do servidor local. Depois confere as três situações:
//    • aparelho que nunca entrou com internet → "Conecte à internet";
//    • cópia confirmada há 1 hora → o app abre e imprime;
//    • cópia confirmada há mais de 72 horas → "Conecte à internet".
//  Antes desta mudança, as três davam a tela de LOGIN (ou "Cadastro
//  incompleto"), e a cozinha sem Wi-Fi não imprimia etiqueta nenhuma.
//
//  O nome da chave da sessão depende do endereço do banco
//  (VITE_SUPABASE_URL); sem ele os testes são pulados.
// =====================================================================

const URL_BANCO = process.env.VITE_SUPABASE_URL || '';
const CHAVE_SESSAO = URL_BANCO ? `sb-${new URL(URL_BANCO).hostname.split('.')[0]}-auth-token` : '';
const H = 60 * 60 * 1000;
const ruidoDeRede = /Failed to load resource|net::ERR_|ERR_INTERNET_DISCONNECTED|supabase|WebSocket|Fetch/i;

test.skip(!CHAVE_SESSAO, 'sem VITE_SUPABASE_URL: não dá para montar a sessão guardada');

const RID_ROBO = '00000000-0000-4000-8000-00000000robo'.slice(0, 36);

async function abrirSemInternet(page, { horasDaCopia = null, assinaturaAte = null, guardado = {}, servidorFora = false } = {}) {
  const erros = [];
  page.on('pageerror', (e) => { if (!ruidoDeRede.test(e.message)) erros.push(`erro de JavaScript: ${e.message}`); });
  // sem internet: tudo que vai ao banco falha como falharia com o Wi-Fi fora
  await page.route(/supabase\.co/, (r) => r.abort('internetdisconnected'));
  await page.routeWebSocket(/supabase\.co/, (ws) => ws.close());
  // ⚠️ o app confere se a internet chega ao próprio endereço (utils/conexao.js);
  // sem internet de verdade, nem ele responde. `servidorFora`: só o banco caiu.
  if (!servidorFora) await page.route(/favicon\.svg\?conexao=/, (r) => r.abort('internetdisconnected'));
  const agora = Date.now();
  await page.addInitScript(({ chave, copia, agora, guardado }) => {
    window.open = () => null; window.print = () => {};
    // só na primeira abertura: recarregar tem de ver o que o app deixou
    if (sessionStorage.getItem('robo-montado')) return;
    sessionStorage.setItem('robo-montado', '1');
    localStorage.setItem(chave, JSON.stringify({
      access_token: 'robo', refresh_token: 'robo', token_type: 'bearer', expires_in: 3600,
      expires_at: Math.floor(agora / 1000) - 3600, // vencido há 1 hora
      user: { id: 'u-robo', email: 'robo@teste.invalid' },
    }));
    if (copia) localStorage.setItem('pe::_sessao::ultima', JSON.stringify(copia));
    // o que o aparelho já tinha guardado da conta (equipe, senhas…)
    for (const [k, v] of Object.entries(guardado)) localStorage.setItem(k, JSON.stringify(v));
  }, {
    chave: CHAVE_SESSAO,
    agora,
    guardado,
    copia: horasDaCopia == null ? null : {
      usuarioId: 'u-robo',
      confirmadoEm: agora - horasDaCopia * H,
      desvioMs: 0,
      usuarios: [{ id: 'u-robo', nome: 'Robô', cargo: 'diretoria', ativo: true }],
      sessao: {
        usuarioId: 'u-robo', email: 'robo@teste.invalid', nome: 'Robô', cargo: 'diretoria',
        restauranteId: RID_ROBO, restauranteNome: 'Casa do Robô',
        assinaturaLida: true, assinaturaAte: assinaturaAte || new Date(agora + 20 * 24 * H).toISOString(),
        regime: 'pagante', produto: 'etiquetas', maxUsuarios: 3, bloqueado: false, eSuperAdmin: false,
      },
    },
  });
  await page.goto('/');
  return erros;
}

test('sem internet e sem cópia guardada: pede internet (antes: login ou "Cadastro incompleto")', async ({ page }) => {
  const erros = await abrirSemInternet(page);
  // sem cópia: em 12 s a tela pede internet (antes: ~1 minuto de "Carregando…" e depois o login)
  await expect(page.getByText('Conecte à internet para continuar', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/primeira entrada precisa de internet/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
  // tentar de novo ainda sem internet: diz que segue sem internet, não trava
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByText(/Este aparelho está sem internet/)).toBeVisible({ timeout: 20_000 });
  expect(erros, erros.join('\n')).toEqual([]);
});

test('sem internet com a assinatura confirmada há 1 hora: o app abre e dá para imprimir', async ({ page }) => {
  const erros = await abrirSemInternet(page, { horasDaCopia: 1 });
  // a tela Imprimir (sem abas desde 23/11/2026: o título é o sinal de que abriu)
  await expect(page.getByRole('heading', { name: 'Imprimir etiqueta', level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Conecte à internet para continuar', { exact: true })).toHaveCount(0);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('sem internet há mais de 72 horas: pede internet', async ({ page }) => {
  const erros = await abrirSemInternet(page, { horasDaCopia: 80 });
  await expect(page.getByText('Conecte à internet para continuar', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/mais de 3 dias/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Imprimir etiqueta', level: 1 })).toHaveCount(0);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('sem internet com a cópia recente mas a assinatura já vencida: não libera', async ({ page }) => {
  const erros = await abrirSemInternet(page, { horasDaCopia: 2, assinaturaAte: new Date(Date.now() - 24 * H).toISOString() });
  await expect(page.locator('body')).toContainText(/Assine|assinatura|venc|terminou/i, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Imprimir etiqueta', level: 1 })).toHaveCount(0);
  expect(erros, erros.join('\n')).toEqual([]);
});

test('sem internet: "Sair da conta" apaga a sessão do aparelho (antes: a conta voltava sozinha)', async ({ page }) => {
  const erros = await abrirSemInternet(page);
  await expect(page.getByText('Conecte à internet para continuar', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Sair da conta' }).click();
  // em poucos segundos (antes: ~30 s de botão parado) cai no login
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible({ timeout: 10_000 });
  // e a sessão guardada saiu mesmo: sem ela, a conta não volta com a internet
  expect(await page.evaluate((c) => localStorage.getItem(c), CHAVE_SESSAO)).toBeNull();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Conecte à internet para continuar', { exact: true })).toHaveCount(0);
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ A SENHA DA EQUIPE CONFERE SEM INTERNET (13/10/2026): ela vem da cópia
// guardada no aparelho. E quem entrou pelo nome NÃO fica guardado —
// recarregar o app volta para "Quem vai imprimir?".
// ⚠️ 23/11/2026: a senha de Ana é ANTIGA (4 números, sem `d`), das que o dono
// criava antes — tem de continuar entrando. E CRIAR senha sem internet não
// dá: Bia (1º acesso) ouve que a senha não foi criada.
test('sem internet: a senha da equipe confere, e recarregar volta para os nomes', async ({ page }) => {
  const erros = await abrirSemInternet(page, {
    horasDaCopia: 1,
    guardado: {
      [`pe::${RID_ROBO}::pessoas`]: ['Ana', 'Bia'],
      // senha antiga de 4 números (1234), já codificada
      [`pe::${RID_ROBO}::senhasEquipe`]: { Ana: {
        s: '5e1a7d0c2b9f4e3a8c6d1f0b7a2e9c4d',
        h: 'e27a1cb151fb9b1f325be4d237a6cd3ded3ca13a148e082e3344b26b7b3904a3',
        i: 100000,
      } },
    },
  });
  await expect(page.getByRole('heading', { name: 'Quem vai imprimir?' })).toBeVisible({ timeout: 20_000 });
  // a conta "nova" no aparelho mostra as novidades por cima
  const entendi = page.getByRole('button', { name: 'Entendi' });
  if (await entendi.isVisible({ timeout: 3_000 }).catch(() => false)) await entendi.click();
  // Bia: 1º acesso sem internet — não cria
  await page.getByRole('button', { name: 'Bia', exact: true }).click();
  for (const d of '2424') await page.getByRole('button', { name: d, exact: true }).click();
  await expect(page.getByText(/A senha não foi criada\. Este aparelho está sem internet/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Crie sua senha, Bia' })).toBeVisible();
  await page.getByRole('button', { name: 'Voltar aos nomes' }).click();
  // Ana: a senha antiga, de 4 números, entra sem internet
  await page.getByRole('button', { name: 'Ana', exact: true }).click();
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click();
  await expect(page.getByText('Imprimindo como Ana')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Quem vai imprimir?' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Imprimindo como Ana')).toHaveCount(0);
  expect(erros, erros.join('\n')).toEqual([]);
});

// ── 22/12/2026 (auditoria de 21/12): o que foi feito sem internet ──
const DA_CASA = {
  [`pe::${RID_ROBO}::produtos`]: [{ id: 'frango', nome: 'Frango desfiado', categoria: 'AVES', unidade: 'kg', ativo: true, armazenamentoPadrao: 'refrigerado', prazos: { congelado: 90, refrigerado: 3 }, tipoData: 'fabricacao' }],
  [`pe::${RID_ROBO}::pessoas`]: ['Ana'],
  // senha antiga de 4 números (1234), já codificada
  [`pe::${RID_ROBO}::senhasEquipe`]: { Ana: {
    s: '5e1a7d0c2b9f4e3a8c6d1f0b7a2e9c4d', h: 'e27a1cb151fb9b1f325be4d237a6cd3ded3ca13a148e082e3344b26b7b3904a3', i: 100000,
  } },
};
const naFila = (page) => page.evaluate((c) => JSON.parse(localStorage.getItem(c) || '[]').map(i => i.kind), `pe::${RID_ROBO}::_outbox`);
async function entrarComoAna(page) {
  const entendi = page.getByRole('button', { name: 'Entendi' });
  await expect(page.getByRole('heading', { name: 'Quem vai imprimir?' })).toBeVisible({ timeout: 20_000 });
  if (await entendi.isVisible({ timeout: 2_000 }).catch(() => false)) await entendi.click();
  await page.getByRole('button', { name: 'Ana', exact: true }).click();
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click();
  await expect(page.getByText('Imprimindo como Ana')).toBeVisible();
}

test('sem internet: a etiqueta impressa fica na fila e na lista, mesmo fechando o app', async ({ page }) => {
  const erros = await abrirSemInternet(page, { horasDaCopia: 1, guardado: DA_CASA });
  await entrarComoAna(page);
  await page.getByRole('button', { name: 'Imprimir etiqueta de Frango desfiado' }).click();
  const janela = page.getByRole('dialog');
  await janela.getByRole('button', { name: /^Imprimir \d+ etiqueta/ }).click();
  await janela.getByRole('button', { name: 'Sim', exact: true }).click();
  await expect.poll(() => naFila(page)).toEqual(expect.arrayContaining(['etiquetas', 'impressao']));
  const guardada = (await naFila(page)).length;
  // fecha e abre (as 9 vezes que matavam a fila estão em store/__tests__/AppContext.test.jsx)
  for (let vez = 0; vez < 2; vez++) {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Quem vai imprimir?' })).toBeVisible({ timeout: 20_000 });
  }
  expect((await naFila(page)).length).toBeGreaterThanOrEqual(guardada);
  await expect(page.getByRole('button', { name: /não fo(i|ram) aceito/ })).toHaveCount(0);
  await entrarComoAna(page);
  await page.locator('main').getByRole('link', { name: 'Reimprimir' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Frango desfiado' })).toBeVisible();
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ o aviso vermelho morava só na Administração, que a cozinha não abre
test('o que o servidor recusou aparece no cabeçalho, e "Sair" diz o que falta enviar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const erros = await abrirSemInternet(page, {
    horasDaCopia: 1,
    guardado: {
      ...DA_CASA,
      [`pe::${RID_ROBO}::_outbox`]: [
        { _uid: 'recusado', _morto: true, _tentativas: 8, _motivo: 'A conta não está liberada para alterações.', kind: 'impressao', op: 'rpc', payload: { itens: [{ id: 'i1' }] } },
        { _uid: 'vivo', _enfileiradoEm: Date.now(), _usuario: 'u-robo', kind: 'impressao', op: 'rpc', payload: { itens: [{ id: 'i2' }] } },
      ],
    },
  });
  const entendi = page.getByRole('button', { name: 'Entendi' });
  await expect(page.getByRole('heading', { name: 'Quem vai imprimir?' })).toBeVisible({ timeout: 20_000 });
  if (await entendi.isVisible({ timeout: 2_000 }).catch(() => false)) await entendi.click();
  const aviso = page.getByRole('button', { name: '1 lançamento não foi aceito pelo servidor. Tocar para ver' });
  await expect(aviso).toBeVisible();
  // cabe no cabeçalho do celular pequeno, com o dedo (44 px), sem empurrar nada para fora
  const caixa = await aviso.boundingBox();
  expect(Math.min(caixa.width, caixa.height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
  await aviso.click();
  const conta = page.getByRole('dialog');
  await expect(conta.getByText(/Está guardado só neste aparelho/)).toBeVisible();
  await conta.getByRole('button', { name: 'Sair da conta' }).click();
  // tenta mandar por alguns segundos, e pergunta
  const pergunta = page.getByRole('dialog', { name: 'Sair' });
  await expect(pergunta).toBeVisible({ timeout: 10_000 });
  await expect(pergunta.getByText(/Ainda não subiu para a nuvem: 1 lançamento\./)).toBeVisible();
  await expect(pergunta.getByText(/O servidor não aceitou 1 lançamento\./)).toBeVisible();
  await pergunta.getByRole('button', { name: 'Sair mesmo assim' }).click();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible({ timeout: 15_000 });
  // os dois continuam guardados neste aparelho; os itens e a equipe da casa, não
  expect(await naFila(page)).toEqual(['impressao', 'impressao']);
  expect(await page.evaluate((r) => Object.keys(localStorage).filter(k => k.startsWith(`pe::${r}::`)).sort(), RID_ROBO))
    .toEqual([`pe::${RID_ROBO}::_outbox`]);
  expect(erros, erros.join('\n')).toEqual([]);
});

// ── 03/11/2026: o banco pausado (plano grátis) e a internet boa ──
// O dono via "Sem conexão com a internet" e ia conferir o Wi-Fi. Agora a
// tela diz que é o servidor, e só fala de Wi-Fi quando é mesmo a internet.
test('servidor fora do ar com a internet boa: a entrada diz que é o servidor, não o Wi-Fi', async ({ page }) => {
  const erros = [];
  page.on('pageerror', (e) => { if (!ruidoDeRede.test(e.message)) erros.push(`erro de JavaScript: ${e.message}`); });
  await page.route(/supabase\.co/, (r) => r.abort('namenotresolved'));
  await page.goto('/');
  await page.getByLabel('E-mail ou usuário').fill('dono@teste.invalid');
  await page.getByLabel('Senha', { exact: true }).fill('senha-do-robo');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText(/servidor do Aurum não respondeu/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/sem internet/i)).toHaveCount(0);
  // sem internet nenhuma, aí sim a frase é a do Wi-Fi
  await page.route(/favicon\.svg\?conexao=/, (r) => r.abort('internetdisconnected'));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText(/Este aparelho está sem internet/)).toBeVisible({ timeout: 20_000 });
  expect(erros, erros.join('\n')).toEqual([]);
});

test('servidor fora do ar: "Tentar de novo" também diz que é o servidor', async ({ page }) => {
  const erros = await abrirSemInternet(page, { servidorFora: true });
  await expect(page.getByRole('button', { name: 'Tentar de novo' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByText(/servidor do Aurum não respondeu/)).toBeVisible({ timeout: 20_000 });
  expect(erros, erros.join('\n')).toEqual([]);
});

// ⚠️ VERSÃO NOVA PUBLICADA COM O APP ABERTO (23/12/2026, auditoria): o arquivo
// da tela que ninguém abriu ainda saiu do servidor, e aparecia "Esta tela
// travou". No navegador de verdade, porque o app só reconhece o caso pela frase
// do erro, que é dele (utils/parteDoApp.js).
async function telaSemArquivo(page, vezes) {
  let pedidos = 0;
  await page.route(/\/assets\/Novidades-[^/]+\.js$/, (r) => {
    pedidos += 1;
    return pedidos <= vezes ? r.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><p>404' }) : r.continue();
  });
  await abrirSemInternet(page, { horasDaCopia: 1, servidorFora: true });
  await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
  // (não é o trocarDeTela: a página recarrega no meio, e o contador dele zera)
  await page.evaluate(() => {
    window.antesDeRecarregar = true;
    window.history.pushState({}, '', '/novidades');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  return () => pedidos;
}

test('o arquivo da tela saiu do servidor: o app recarrega sozinho e a tela abre', async ({ page }) => {
  const pedidos = await telaSemArquivo(page, 1);
  await expect(page.getByRole('heading', { name: 'Novidades' })).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => !!window.antesDeRecarregar)).toBe(false);
  expect(pedidos()).toBe(2);
});

test('continua faltando depois de recarregar: explica e para, sem ficar piscando', async ({ page }) => {
  const pedidos = await telaSemArquivo(page, 99);
  await expect(page.getByText('Esta tela não foi baixada')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  expect(pedidos()).toBe(2);
});
