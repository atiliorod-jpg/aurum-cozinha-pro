# Auditoria geral — 10 e 11/12/2026

Terceira auditoria completa, três semanas depois da de 18/11
(`AUDITORIA_GERAL_2026-11-18.md`). Desta vez: as telas dos dois planos, no
celular e no computador, e o servidor inteiro (banco, login, funções e os
testes de segurança).

---

## Resumo em um minuto

- **Havia uma brecha de segurança no servidor, e ela foi fechada.** A função
  que cria, troca a senha e apaga os logins da equipe só conferia se o pedido
  vinha do login da casa. Só que esse login fica aberto no aparelho da
  cozinha. A tela pedia a senha da Administração, mas o servidor não pedia:
  alguém com conhecimento técnico conseguia pular a tela. Agora o servidor
  também exige a Administração aberta. **Corrigido, publicado e provado com um
  teste de ataque novo.**
- **8 testes de segurança não testavam nada desde 31/08.** Quando a
  confirmação por e-mail foi ligada, eles perderam a forma de criar a conta de
  teste e terminavam sem conferir nada. Ainda por cima, mandavam e-mail para
  endereços que não existem. **Consertados:** hoje são 11 roteiros de ataque
  com 168 checagens, todas passando.
- **No celular, quatro coisas corrigidas:**
  - o 0 do teclado da senha ficava debaixo da barra de baixo;
  - o app abria rolado depois de entrar;
  - os nomes do relatório de etiquetas saíam cortados;
  - os links da tela de entrada eram pequenos demais para o dedo.
- **O banco está em ordem.** O isolamento entre restaurantes foi conferido em
  75 pontos, e a tarefa que mantém o banco acordado acertou as últimas 34
  rodadas.
- **Testes:** 1.221 de unidade e 104 cenários do robô, todos passando. O app
  publicado não tem nenhuma vulnerabilidade conhecida.
- **Para você decidir:** 9 propostas na seção 4. A mais importante: **o
  repositório do código é público.**

---

## 1. O servidor

### A brecha da função `contas` (fechada)

| | |
|---|---|
| **O que é** | A função do servidor que cria um login da equipe, troca a senha dele ou o apaga |
| **O defeito** | Ela só conferia se quem pedia era o login da casa (cargo "diretoria"). Desde 24/11 esse é o login que fica aberto na cozinha, então a conferência deixou de proteger. Quem estivesse com o aparelho da cozinha podia mexer nos logins chamando o servidor direto, sem a senha da Administração |
| **Quem usa a função hoje** | Nenhuma tela: os logins da equipe saíram do app em 24/11. Ela continuava no ar só como uma porta (ver proposta P2) |
| **A correção** | O servidor agora pergunta ao banco, como quem está chamando, se a Administração está aberta **naquele aparelho, naquela sessão**. É a mesma trava que as telas usam |
| **A prova** | Teste de ataque novo, `pentest-contas`, com 12 checagens. Antes da correção, 5 ataques funcionavam; depois, as 12 checagens passam. O teste nunca cria um login de verdade: usa um alvo que não existe |
| **No ar** | Desde 10/12 (versão 4 da função) |

### Conferido e em ordem

- **Isolamento entre restaurantes:** conferido em 75 pontos. Eram 63, e entraram
  12 tabelas criadas depois de setembro que estavam fora do teste.
- **Funções do banco:** são 134, e 124 delas rodam com poderes de dono. Todas
  têm o caminho de busca fixo, menos uma pequena de manutenção (proposta P6).
- **Visitante sem login:** só consegue chamar duas funções, conferir convite e
  liberar o "Esqueci minha senha".
- **Painel do super-admin:** só abre com a sua conta e com a verificação em
  duas etapas.
- **Tamanho do banco:** 16 MB. O limite do plano grátis é 500 MB.
- **Limpeza:** 56 contas de teste foram apagadas. Ficaram 4 contas e 2 casas,
  sem nenhuma conta de teste e sem conta solta.
- **Senha da Administração:** uma das 2 casas do banco já criou a dela; a
  outra ainda não.

---

## 2. Bugs achados e corrigidos

| # | Onde | O que acontecia | Situação |
|---|---|---|---|
| B1 | Servidor (logins da equipe) | A brecha da seção 1 | **Corrigido e publicado.** Teste novo: 12/12 |
| B2 | Testes de segurança | 8 roteiros (7 de ataque e o do restaurante completo) criavam a conta de teste do jeito antigo. Com a confirmação por e-mail, não havia sessão: o teste não testava nada e mandava e-mail para endereço inexistente. Um deles usava um domínio de verdade, que não é o do app | **Corrigido.** A conta de teste nasce confirmada pelo servidor, sem e-mail. Os testes também foram atualizados para a conta que nasce "aguardando liberação" e para a senha da Administração |
| B3 | Teste de isolamento | 12 tabelas novas não eram conferidas | **Corrigido:** 75 pontos, todos ok |
| B4 | Celular: senha do nome (Imprimir, Desperdício e janela de imprimir) | Em celular de até uns 820 px de altura, a fileira Limpar / 0 / Apagar ficava debaixo da barra de baixo. Era preciso rolar para digitar o 0 | **Corrigido.** As teclas só ficam menores em celular baixo: 56 px, ou 48 px nos muito baixos (o mínimo para o dedo é 44). No celular, "Voltar aos nomes" virou "Voltar". Num celular de 412×915 nada mudou |
| B5 | Celular: entrada | Depois de entrar, ou de abrir a demonstração, o app abria rolado do mesmo tanto que a tela de entrada, com o começo escondido | **Corrigido** |
| B6 | Celular: Relatório de etiquetas | Nome do item, da unidade e do responsável tinham só 80 px: "Picanha (porção)" virava "Picanha (…" | **Corrigido:** o nome ocupa quase metade da linha |
| B7 | Celular: tela de entrada | "Esqueci minha senha", "Cadastrar meu restaurante", "Cancelar", "Voltar" e "Termos" tinham 16 a 20 px de altura, e era fácil errar o toque | **Corrigido:** 44 px |
| B8 | Dependências | Aviso de segurança no react-router, que vai no app publicado, e em ferramentas de teste | **Corrigido.** Nenhuma vulnerabilidade conhecida no app publicado |
| B9 | Verificador de código | Os 3 avisos antigos (item M5 da auditoria de 18/11) | **Corrigido:** nenhum aviso |
| B10 | Deploy | Rodava no Node 20, sem correções de segurança desde abril (item M1 de 18/11) | **Corrigido:** Node 22 |

**Robô:** ganhou 6 cenários para B4 a B7. Cada um foi conferido duas vezes:
falhando com as correções tiradas, e passando com elas de volta.

### Conferido na tela, sem defeito

- **Etiquetas:** as 14 telas foram conferidas no celular (360×760) e no
  computador (1366×768). Em todas, nada sai da tela, todo toque tem 44 px, todo
  botão e todo campo têm nome, e não há texto cortado, emoji nem erro.
- **Janelas que não rolam:** a de imprimir e a do desperdício cabem inteiras.
- **Desperdício:** o teclado de kg "como na balança" funciona, e o registro do
  desperdício também.
- **Pro (pela demonstração):** as 25 telas e os 5 grupos da Administração,
  no celular e no computador. O único problema achado foi o título cortado no
  cabeçalho do celular (proposta P7).
- **Não testado:** impressora e câmera de verdade, porque precisam do aparelho
  na mão.

---

## 3. Manutenção (nada muda na tela)

| # | O quê | Por quê | Tamanho |
|---|---|---|---|
| M1 | Atualizar as ações de publicar do GitHub (deploy-pages e upload-pages-artifact, versão 5) | O GitHub avisa que a versão 4 ainda é do Node 20. Hoje ele força o Node 24 e funciona | Pequeno |
| M2 | Dependências menores: Supabase 2.120, React 19.3, Playwright 1.65 | Correções acumuladas; nenhuma é de segurança | Pequeno |
| M3 | Vite 8.4 | Continua parado em 8.1.6 de propósito: antes de subir, é preciso investigar a tela Entradas (ver 04/11) | Pequeno a médio |
| M4 | As atualizações grandes: Tailwind 4, vite-plugin-pwa 2, jsdom 31, Stripe 23 | Para depois. Elas também resolvem 4 avisos médios em ferramentas de build, que não vão para o app | Médio a grande |
| M5 | Desempenho do banco (avisos do Supabase: regras que recalculam o usuário a cada linha, regras repetidas, 9 ligações sem índice, índices sem uso) | Não faz diferença hoje, com 16 MB e 2 casas. Vale fazer quando houver clientes | Pequeno a médio |
| M6 | Política de segurança de conteúdo (CSP) | Pendente desde julho | Pequeno, testar bem |
| M7 | Função do Stripe (`stripe-webhook`) | Não está publicada. Só faz sentido quando o Stripe for ligado | Pequeno |

---

## 4. Propostas: esperando a sua resposta

Responda pelos números. Ex.: "P2 e P5 sim, P7 não".

| # | Proposta | Por quê |
|---|---|---|
| **P1** | **Fechar o repositório do código** (deixar privado) | Ele é **público**: qualquer pessoa lê o código do app, estes relatórios de auditoria e o seu e-mail de super-admin. Nada secreto está lá (conferi: nenhuma chave, nenhuma senha), e a segurança não depende de esconder o código. Mesmo assim, os relatórios contam o que ainda está aberto. O jeito mais simples é o GitHub Pro (uns US$ 4 por mês; confira o preço na hora): o site continua publicado pelo GitHub Pages, aberto como hoje. ⚠️ Se um dia a conta voltar ao plano grátis, o site sai do ar. Com o repositório privado, os minutos de máquina do GitHub passam a contar; o uso de hoje (deploys e a tarefa do banco, uns 300 minutos por mês) cabe no que o plano inclui. O que já foi publicado continua no histórico |
| **P2** | Tirar do ar a função `contas` e o código que sobrou dela | Nenhuma tela usa a função desde 24/11. Ela já está trancada (B1), mas porta sem uso é melhor fechada. Dá para voltar, porque o código fica guardado |
| **P3** | Apagar um login antigo de equipe que continua ativo | É do tempo dos cargos e não aparece em nenhuma tela. Quem tiver o usuário e a senha ainda entra no app da casa, com acesso de cozinha |
| **P4** | Captcha no cadastro e no "Esqueci minha senha" (Cloudflare Turnstile, grátis) | Hoje um robô pode disparar cadastros e gastar a cota de 30 e-mails por hora do projeto. Aí o e-mail de confirmação de um cliente de verdade não sai |
| **P5** | Tirar o "localhost" da lista de endereços de retorno do login | Sobra dos testes. É uma configuração no painel do Supabase, e eu faço com o seu OK |
| **P6** | Migração M67, de uma linha: caminho de busca fixo na função de manutenção `_fecha_funcao_nova` | É o único aviso de segurança do verificador do Supabase. O risco é baixíssimo |
| **P7** | Cabeçalho do Pro no celular: o título sai cortado ("Relató…") | Proposta: no celular, o botão Ajuda fica só com o ícone. Prioridade baixa, porque o Pro ainda está "em breve" |
| **P8** | A faixa da demonstração sai cortada no celular | Proposta: trocar o texto por "Demonstração — nada é salvo" |
| **P9** | "Esqueci minha senha": quem souber o e-mail de uma conta pode gastar as 5 tentativas dela e travar a recuperação por 15 minutos | Não dá acesso a nada, só atrasa a recuperação. Recomendo **deixar como está**: corrigir pediria contar as tentativas por aparelho, e o servidor não enxerga isso direito |

---

## 5. O que continua com você

1. **As propostas da seção 4.**
2. **O plano pago do Supabase (US$ 25 por mês).** É o único jeito de garantir
   que o banco não pausa, e traz a cópia de segurança diária e a proteção
   contra senha vazada. Continua recomendado antes do primeiro cliente.
3. **A verificação em duas etapas na conta do Supabase:** conferir se está
   ligada.
4. **A senha da Administração:** uma das 2 casas ainda não criou. Se for a
   sua, o app pede para criar ao abrir a Administração.
5. **O Lote B (M61, a embalagem na Finalização):** está parado desde 14/10 no
   ramo `etapa2-lote-b`. Desde então o app mudou muito (visual novo e o jeito
   de acesso do Magurō), então juntar vai dar trabalho. É do Pro: decida se
   ainda vale.
6. **APK e Stripe.**

---

## 6. Números

| Item | Hoje | 18/11 |
|---|---|---|
| Testes de unidade | 1.221 | 1.069 |
| Cenários do robô | 104 | 73 |
| Roteiros de ataque ao servidor | 11 roteiros, 168 checagens, todas passando | 8 deles não testavam nada |
| Teste do restaurante completo | 50 de 50 | não testava |
| Isolamento entre restaurantes | 75 pontos | 63 |
| Vulnerabilidades no app publicado | 0 | 0 |
| Avisos do verificador de código | 0 | 3 |
| Banco | no ar, 16 MB | pausado desde 14/11 |
| Último deploy | 10/12, com sucesso (9236af2) | 15 a 18/11 |

---

## Apêndice técnico (para a próxima conversa)

- **`supabase/functions/contas/index.ts`:**
  - no passo 2b, `createClient(URL, ANON)` com o JWT de quem chama faz o
    `rpc('administracao_liberada')`;
  - se a resposta não for `true`, devolve 403 "Abra a Administração…";
  - publicada com `node scripts/publicar-funcao.mjs contas` (versão 4).
- **`scripts/_conta-de-teste.mjs`** (todo roteiro novo usa):
  - `clienteDeServico(env)`;
  - `criarContaDeTeste(cliente, svc, email, senha)`, só para e-mails
    `pentest.*` (`auth.admin.createUser` com `email_confirm: true`, depois
    `signInWithPassword`);
  - `liberarCasaDeTeste(svc, rid, dias)`;
  - `abrirAdministracaoDeTeste(cliente, senha)`.
- ⚠️ **Nunca `auth.signUp` em roteiro:** com a confirmação por e-mail não vem
  sessão, o teste "passa" sem testar e um e-mail é mandado. Os e-mails de
  teste são `@example.invalid`.
- **`scripts/pentest-contas.mjs`:** 12 checagens. O alvo é um UUID aleatório,
  então nunca cria login de verdade. Confere também que a tabela de perfis
  continua com 1 conta.
- **Placar dos roteiros:**

  | Roteiro | Checagens |
  |---|---|
  | administracao | 19 |
  | adversarial | 14 |
  | aparelhos | 29 |
  | cadastro | 7 |
  | contas | 12 |
  | convite | 10 |
  | desperdicio | 35 |
  | financeiro | 19 |
  | m11 | 10 |
  | m42 | 8 |
  | produto | 5 |
  | e2e-restaurante-real | 50 |

  Depois de rodar, sempre `node scripts/pentest-limpar.mjs`.
- **`financeiro.js` e `lotes.js`:** importam com `.js`, porque o Node não acha
  `./itens` sem a extensão e o pentest-financeiro quebrava.
- **Tailwind:**
  - `baixo:` vale com até 639 px de largura e até 820 px de altura; `curto:`,
    com até 639 px e até 700 px;
  - ⚠️ `curto` vem **depois** de `baixo` no `screens`: as duas valem juntas e
    a de baixo no CSS ganha;
  - mudança no `tailwind.config.js` só vale depois de reiniciar o servidor de
    desenvolvimento.
- ⚠️ **O CSS publicado escreve as faixas de tela na sintaxe nova**
  (`@media (width>=640px)`, `(width<=639px) and (height<=820px)`), por causa
  do LightningCSS do Vite 8:
  - procurar `max-width` no CSS não acha nada;
  - a sintaxe exige Chrome 104 ou mais novo; o JavaScript já exige Chrome 107
    (o alvo padrão do Vite 8), então nada muda.
- **`QuemImprime.jsx` (`TecladoSenha`):**
  - teclas `h-16 baixo:h-14 curto:h-12 sm:h-[4.5rem]`;
  - bloco `space-y-4 curto:space-y-2`;
  - o botão tem `aria-label="Voltar aos nomes"` e mostra "Voltar" no celular.
- **Medidas do teclado na demonstração** (fundo do teclado contra o topo da
  barra; a faixa da demo ocupa 52 px):

  | Tela | Folga |
  |---|---|
  | 375×812 | 80 px |
  | 360×690 | 7 px |
  | 360×640 | −44 px (uns +8 px sem a faixa da demo) |

- **`App.jsx` (`Rotas`):** quando `quemEntrou` muda (casa, demo ou produto), um
  efeito faz `scrollTo(0, 0)`.
- **`RelatorioEtiquetas.jsx`:** a `Barra` com `nome` usa `w-[45%] sm:w-48`.
- **`Login.jsx`:** os links de texto têm `min-h-11`.
- **Robô:**
  - `e2e/auditoria1012.pw.js` tem 6 cenários;
  - ⚠️ `androidComBluetooth` foi para `e2e/apoio.js` e deve entrar em todo
    teste de "cabe sem rolar". Sem a faixa "Nenhuma impressora conectada", a
    tela do robô fica mais curta que a do celular de verdade e o teste passa
    sem querer. Medido: em 360×760 o teste passava com o defeito.
- **Banco:**
  - o visitante sem login executa só `convite_valido` e `recuperacao_permitida`;
  - `recuperacao_permitida` aceita 5 tentativas por e-mail a cada 15 minutos,
    pede e-mail mais CNPJ e só vale para a conta dona.
- **A demonstração do Pro:** o cartão "Aurum Cozinha Pro — em breve" abre, e
  dá para auditar as telas do Pro por ali.
- **O que sobrou de `contas` no app:** `chamarContas`, `criarConta`,
  `trocarSenhaDe` e `removerConta` em `AuthContext.jsx`. Nenhuma tela usa
  (proposta P2).
