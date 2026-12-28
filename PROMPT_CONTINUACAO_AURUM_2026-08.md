# Aurum Cozinha Pro — continuação (reescrito em 22/08/2026)

Cole este arquivo inteiro na primeira mensagem da nova conversa.

---

## Quem você é nesta conversa

Você continua o desenvolvimento do **Aurum Cozinha Pro**, um SaaS de controle de
estoque e produção para cozinhas profissionais. O dono é o Atílio (consultor
gastronômico, Recife/PE). Ele decide o produto; você implementa, audita e é
franco quando algo está errado — inclusive quando o erro foi seu.

**Pasta:** `C:\Users\atili\Downloads\Code\aurum-cozinha-pro`
**Repositório GitHub:** `atiliorod-jpg/aurum-cozinha-pro` — ⚠️ **PÚBLICO** (conferido com
`gh repo view` em 10/12/2026; antes este arquivo dizia "privado"). Nada de e-mail, nome,
chave ou senha nos arquivos do repositório. Fechar o repositório é a proposta P1 da
auditoria de 10/12.
A pasta local tem o mesmo nome do repositório (renomeada em 23/11/2026, a pedido do dono).

---

## ✅ O que mudou desde o prompt anterior

O prompt antigo dizia "Supabase pausado, duas migrations pendentes". **Nada
disso vale mais.** O banco está no ar e as migrações 17 a 22 foram aplicadas.

Confira antes de qualquer coisa:
```bash
node scripts/checar-migracoes.mjs   # pergunta ao BANCO, não lê os .sql
```

### Você consegue rodar migração sozinho

Existe `SUPABASE_ACCESS_TOKEN` (Personal Access Token) no `.env.local`, e o
executor usa a Management API:
```bash
node scripts/rodar-migracao.mjs 23        # roda; para no primeiro erro
node scripts/rodar-migracao.mjs --lista
node scripts/rodar-migracao.mjs 23 --dry  # só imprime o SQL
```
Há uma regra de permissão em `.claude/settings.local.json` liberando esses dois
scripts. **Não peça ao Atílio para colar SQL no SQL Editor.**

---

## ⛔ A falha de segurança que estava aberta (corrigida, mas leia)

`sou_super_admin()` era `auth.jwt() ->> 'email' = '...'`. Sem login não existe
claim de e-mail → `NULL = '...'` → **NULL**, e `not NULL` também é NULL. No
plpgsql `if NULL then` **não entra no ramo**, então `if not sou_super_admin()
then raise` nunca disparava. **Nove funções** dependiam dela.

Explorado ao vivo: `feedback_todos` vazava feedback real sem login, e
`ativar_assinatura` passava da trava (com um id real, qualquer anônimo se daria
400 dias de assinatura grátis).

**A lição vale para todo código novo:** em SQL, trava que devolve NULL não trava.
Use `coalesce(...)` antes de comparar e `is distinct from` no lugar de `<>`.
Corrigido na migração 19.

Por que passou meses despercebido: com a tabela vazia, a auditoria lia
"200 mas vazio" como "filtrou por dentro" e marcava ✅. **Tabela vazia não é RPC
segura.**

---

## O que o app é

PWA offline-first para cozinha, usado em **tablet**. React 19 + Vite 8 +
Tailwind 3. Backend Supabase (Postgres + RLS + Auth + Realtime). Deploy
automático no GitHub Pages a cada push na `main`.

**Modelo:** R$149/mês, 7 dias grátis, pagamento por **Pix** com ativação manual
pelo super-admin (`(e-mail da conta da Aurum, fora do repositório)`). O Stripe existe no código mas
está inerte.

**⚠️ O app ainda NÃO tem uso real.** "Polo Beer" é conta de exemplo. Não vale
otimizar para escala nem construir mais módulos antes de uma cozinha de verdade
rodar um mês no primeiro.

---

## Arquitetura — o que você precisa entender antes de mexer

### Offline-first, e o modo de falha que domina esta base
Tudo grava primeiro em `localStorage` (`pe::<rid>::<chave>`) e sobe depois.
**A tela mostra sucesso mesmo quando o servidor recusou.** Isso já escondeu
vários bugs graves — sempre confira console e rede, nunca só o toast verde.

Desde 21/08, erro **definitivo** (violação de constraint) não vai mais para a
fila: o lançamento otimista é desfeito e a tela avisa. Erro de rede continua
enfileirando normalmente.

### Estoques (antes "módulos")
Três TIPOS, e a conta pode ter **várias instâncias** de cada:

| tipo | o que faz | particularidades |
|---|---|---|
| `producao` | porcionamento, receitas, aparas (é o app original) | compra ≠ entrada: compra o cru, porciona, e a **porção** entra |
| `finalizacao` | recebe da produção, fecha turno contando a sobra | não tem saída; o consumo nasce do fechamento |
| `seco` | mantimentos: grãos, enlatados, descartáveis, limpeza | **compra JÁ é a entrada**; sem etiqueta, sem temperatura; validade é a **do produtor** |

⚠️ As diferenças acima são declaradas em `RECURSOS_MODULO`, não espalhadas em
`if` pelas telas. Ao criar regra nova, declare o recurso — `temRecurso` é
ESTRITO (só liga o que está `true`), e há teste exigindo que todo módulo declare
todos os recursos.

**Instância:** `seco#x7k2` — tipo + `#` + 4 caracteres.
- Usa **`#` e não `:`** porque `lerTipo` corta no primeiro `:`
- A instância **RAIZ** mantém o id de sempre (`seco`, `producao`) → **nenhum
  dado precisa ser convertido**. Não quebre essa regra.
- `moduloValido` valida por **FORMATO**, nunca consultando o registro. Se
  dependesse do registro, arquivar uma instância faria `lerTipo` cair no
  fallback e **despejar o estoque daquele restaurante dentro da Produção**.

**Catálogo compartilhado, saldo e mín/máx próprios** (decisão do dono):
- catálogo: `catalogoDe(id)` → por TIPO. Todo Seco lê `seco::produtos`
- saldo: sai de graça, os lançamentos levam a instância no `tipo`
- mín/máx: documento `metas` por instância, sobreposto ao catálogo

`setProdutos` é o **ponto único** da separação catálogo × metas. Todas as telas
chamam com a lista inteira, como sempre — se cada uma soubesse da separação,
bastava uma esquecer para gravar o mínimo de um restaurante por cima do outro.

### Áreas: operação × administração
São **duas áreas separadas**, e isso foi corrigido a duro custo:
- `Layout` recebe `area="estoque"` (padrão) ou `area="admin"`
- na Administração **não** aparece a barra de operação nem o seletor de estoque
- **nenhum botão da Administração troca o estoque aberto.** Relatório e
  Financeiro têm um seletor próprio ("MOSTRANDO") que muda o que se OLHA
- `visoesPorEstoque` monta a visão de qualquer estoque a partir dos dados já
  baixados — custo zero de rede

⚠️ "Administração" **não** é um valor de `modulo`. Se fosse, toda chave viraria
`admin::produtos` e o banco recusaria em silêncio.

### Consumo: uma conta só para as três áreas
`saidasParaConsumo` no contexto. Na Produção e no Seco são as saídas; na
Finalização é `consumoComoSaidas(ajustes)` — o consumo apurado no fechamento de
turno, convertido para o formato de saída.

Isso é o que permite média diária, previsão de ruptura e sugestão de mín/máx
funcionarem nas três com **uma implementação só**. Duplicar essas contas por
área é onde elas começam a divergir.

Consumo negativo é descartado: significa que sobrou mais do que entrou
(recebimento não registrado), e somar puxaria a média para baixo.

### Contagem física tem DUAS formas — e ignorar uma some com o número
- Inventário (Produção/Seco): um ajuste **por produto**, `produtoId`/`quantidade`
  na raiz.
- Fechamento de turno (Finalização): **um** ajuste com vários `itens[]`, onde
  `quantidade` é a sobra contada.

`calcEstoquePuro` lia só a forma da raiz, então o fechamento era descartado em
silêncio — a bancada contava 5 de sobra e o estoque seguia mostrando os 20
recebidos. Corrigido em 21/08, com teste travando as duas formas.

E `recebimentos` **precisa** entrar no cálculo do estoque: a Finalização não tem
tela de entrada, então sem essa lista o estoque dela ficava sempre zerado.

### Financeiro travado no BANCO
`verFinanceiro` é a única capacidade que é barreira dura: a policy de SELECT
chama `pode_ver_financeiro()` e a linha `precos` **não sai do servidor** para
quem não tem. Por isso preço mora na chave própria `precos`, nunca dentro de
`produtos` — o catálogo a cozinha precisa ver.

O custo entra pela tela de **Compras** (campo visível só a quem tem a
permissão), e o valor **não** é gravado na compra: `registros` é lido por todo
mundo. Vale a **última compra**.

`perda_em_reais(de, ate)` é um agregado do servidor: devolve só o TOTAL, nunca
a quebra por item — "queijo: R$ 120" + "2 kg de queijo" revelaria o custo.
⚠️ A conversão de unidade existe em **dois lugares** (JS e SQL). O
`pentest-financeiro.mjs` compara os dois; se divergirem, ele falha.

### Etiquetas com QR
Cada cópia impressa ganha um `loteId` único. O QR tem **orçamento apertado**
(`QR_MAX_CARACTERES = 106`) — numa térmica de 203 DPI cada módulo precisa de
~4 pontos. Há teste travando isso; se acrescentar campo, meça antes.

O nome impresso vem do **estoque** (opcional) com queda para o da conta.

---

## Onde paramos (25/12/2026) — O COZINHA PRO SAIU DA VENDA E VAI SER REFEITO DO ZERO

Decisão do dono: o produto é o **Aurum Etiquetas** (etiquetas + desperdício). O Pro atual está
confuso e **só fica para teste**; não foi apagado.
- `PRODUTOS_A_VENDA` (`utils/assinatura.js`) é o que o cliente vê; `emTeste` marca o Pro.
- Nenhuma tela do cliente anuncia o Pro. O app instalado passou a se chamar "Aurum Etiquetas".
- A demonstração do Pro só abre pelo painel da Aurum e, **só em localhost**, por `/?teste=pro` (o robô usa;
  desde 28/12/2026 o endereço publicado ignora isso: `portaDosTestes`, em `utils/produto.js`).
- O texto dos Termos ainda cita o Pro: muda junto com os Termos novos.
- O Pro novo parte do Etiquetas, igual ou melhor, e só ganha o que a cozinha usa. Está em teste só para o
  dono, **fora do `main` e fora do ar** (28/12/2026). Não publicar nem anunciar sem ele pedir, e não apagar
  o Pro atual sem ele confirmar.

## Onde paramos (24/12/2026, tarde) — PACOTE 3 (M71), DECISÕES A–E E A FOLHA DA VIGILÂNCIA

O dono liberou o trabalho na noite de 23 para 24/12. Fora da liberação: gastar dinheiro, texto dos
Termos, conta em outro serviço, o que não tem volta e a regra **R12** (escolha dele).

**Pacote 3, cobrança (`migration71_regras_de_cobranca.sql`, aplicada em 24/12):**
- As contas moram em DOIS lugares, e têm de dar o mesmo: `_acesso_com_mais` (banco) e
  `acessoDepoisDe` (`utils/painel.js`). Mudou um, mude o outro e confira com datas sorteadas.
- Contrato: um pagamento = uma parcela, e o dia do vencimento é sempre o combinado
  (`restaurantes.contrato_dia`). Com dias de graça no meio, a parcela paga vale pelo menos meio mês.
  Dias de graça em conta vencida contam de hoje.
- Impressora com **Pix próprio** (`pix_proprio`): não entra no Pix do plano. O recibo e o aviso levam
  o NÚMERO da parcela: repetir o toque não baixa a seguinte.
- ⚠️ `minhas_impressoras()` é a do app antigo e esconde as de Pix próprio; o app novo chama
  `minhas_impressoras_todas()`.
- Pix avisado se resolve ("recebi" ou "não caiu") antes de cobrar saldo, remover ou dispensar. O
  banco recusa também.
- Cobrança à parte e parcela da impressora entram no histórico, com a data do Pix.
- Apagar uma conta guarda o histórico financeiro dela, sem nomes ("Contas apagadas").
- `scripts/pentest-cobranca.mjs` testa tudo isso no banco de verdade.

**Etiqueta:** "Não vence depois de aberto" (`valeEmbalagem`, na ficha do item): a validade é a da
embalagem, digitada na hora de imprimir; em branco sai "VER EMBALAGEM". Tirar a validade ou a data de
preparo da etiqueta agora pergunta antes.

**Cópia dos dados** (`lib/copiaCompleta.js`): leva também etiquetas impressas, desperdício e as
outras cozinhas, em `soParaLeitura`. "Restaurar" não usa essa parte.

**Folha para a vigilância** (`/folha-vigilancia`, `utils/folhaVigilancia.js`): uma linha por
etiqueta do período, uma casa por folha, até 92 dias. Imprime ou salva em PDF pelo navegador.

**Janela de imprimir:** cabe sem rolar a partir de 360×690. Em 360×640 já rolava antes disso.

## Onde paramos (24/12/2026, madrugada) — PACOTE 4: A FILA SEM INTERNET (M70)

O dono liberou, na noite de 23 para 24/12, tudo o que o relatório recomenda e não pede uma
escolha dele. Continuam esperando: a R12, dinheiro (Pacote 6), texto dos Termos (Pacote 7),
conta em outro serviço (captcha) e qualquer coisa sem volta.

**No banco (M70, com provas dentro da própria migração):**
- **O banco diz o que recusou e por quê.** O app usa `enviar_etiquetas`, `enviar_impressoes`
  e `enviar_descartes`, que devolvem `{ gravados, recusados: [{ id, motivo }] }`. Motivo:
  `sem_liberacao` (espera na fila, sem gastar tentativa), `data` ou `dados` (para na hora, com
  o porquê na Administração). O repetido não é recusa. ⚠️ As `registrar_*` continuam, para o
  app que ainda não se atualizou: não apague.
- **Contrato parcelado:** o impresso nos 10 dias de tolerância entra, mesmo chegando depois.
- **"Alterar" do desperdício feito sem internet** vale pela hora em que a pessoa alterou.
- **`descartes.dia_trabalho`:** o dia do turno fica gravado no registro. Mudar o horário do
  primeiro turno não mexe mais no relatório dos meses passados.
- **O que foi apagado não volta** quando outro aparelho manda de novo (`linhas_apagadas`,
  só o código, por 90 dias). O mesmo vale para item de cadastro: `documentos_mudancas` guarda
  o código de cada mudança, e `salvar_documento` responde `ja_aplicadas`.
- **A trilha de ações** não duplica, e diz "Feito em … e enviado depois".

**No app:** a fila (`envioDosItens.js`, `filaDeEnvio.js`) reduz o lote às linhas recusadas;
"Sua conta" mostra por que o que falta ainda não subiu; "Apagar todos deste período" manda a
lista da tela (`apagar_descartes`), e o `planoDeApagar` deixou de existir; a planilha ganhou
a coluna "Dia do turno".

**Conferir:** `node scripts/pentest-fila.mjs` (28 checagens) e depois `pentest-limpar.mjs`.

⚠️ **O limite de aparelhos continua sendo do app, e não do banco.** Pôr no banco prenderia
aparelho legítimo na hora errada (Wi-Fi caindo no meio do serviço) para fechar uma porta que
só abre com ferramenta de programador. Ficou de fora de propósito.

## Onde paramos (24/12/2026, noite) — PACOTE 2: PERMISSÕES E ACEITE DOS TERMOS (M69)

Commit `078e393`, migração 69 aplicada, função `restaurante` na versão 11. 1.971 testes,
125 cenários do robô e todos os roteiros contra o banco de verdade.

**No banco (M69, com provas dentro da própria migração):**
- **A Aurum só lê a conta de um cliente com a autorização dele valendo.** As regras de
  leitura (`*_v69`) usam `casas_em_suporte()`. Quem abre a porta é `entrar_como_suporte`,
  que grava a visita (`suporte_visitas`) e uma linha no histórico do cliente. ⚠️ **Tabela
  nova com dado de cliente: a regra de leitura da Aurum passa por `casas_em_suporte()`**,
  nunca por `sou_super_admin()` sozinho.
- **Devolver uma versão antiga** pede "Ver e editar" e fica no histórico do cliente.
- **Única exceção:** a cópia que o painel baixa antes de apagar uma conta
  (`abrir_copia_para_apagar`): 15 minutos, só leitura, com o nome digitado e registro.
- **Aceite dos Termos** em `aceites_termos`, com a hora do servidor. ⚠️ Mudou o texto dos
  Termos? Suba `TERMOS_VERSAO`: todo mundo é perguntado ao abrir a Administração.
- **Conta aberta pela Aurum:** `contas_abertas` guarda um resumo da senha inicial. Enquanto
  a senha for aquela, o app mostra o **Primeiro acesso** (Termos, senha da Administração,
  senha nova).
- O livro interno guarda só marcas, nunca o conteúdo do cliente. O motivo do desconto e o
  da cortesia moram em `admin_notas`; a linha do cliente recusa os dois.

**No app:** `PrimeiroAcesso.jsx`, `AceiteDosTermos.jsx` e `AcessosDaAurum.jsx` (os últimos
5 acessos, em Administração → Conta). ⚠️ O aceite nunca aparece na frente da impressão.

**Conferir:** `node scripts/pentest-permissoes.mjs` (27 checagens) e depois `pentest-limpar.mjs`.

O login antigo de gerência foi **apagado** (o dono confirmou em 24/12).

## Onde paramos (24/12/2026) — PACOTES 1 E 5: TRAVAS NO BANCO (M67 e M68) E LIMPEZA

O dono aprovou os Pacotes 1 e 5 em 23/12, e o 2 em 24/12.

**No banco (M68, com provas dentro da própria migração):**
- **Senha da Administração:** 5 erros esperam 30 s, 10 esperam 1 min, 15 esperam 2 min e
  **20 TRAVAM**. Só destrava criando outra com a senha do login ("Esqueci a senha").
- **Ajustes da Administração:** o gatilho `_ajuste_pede_administracao`, em `documentos`,
  confere `prefs`, `pessoas`, `senhasEquipe` e `usoEquipe`. ⚠️ O que é livre na tela
  continua livre: completar o endereço no primeiro uso, acrescentar nome, a pessoa criar a
  própria senha, sair sozinho depois de 60 dias de uso. **Ajuste novo na Administração
  entra na lista `c_prefs` do gatilho** (o `travas2312.test.js` cobra).
- As recusas dele começam com "Abra a Administração". ⚠️ O app lê essa frase
  (`recusouPelaAdministracao`, em `docsNaFila.js`): a mudança espera na fila.
- `relatorio_etiquetas` também só com a Administração aberta.
- **Painel da Aurum:** o código do aplicativo vale 12 horas (banco, função `restaurante` e
  `src/utils/duasEtapas.js`; a tela pede 1 hora antes, pela hora do token).
- **"Esqueci minha senha":** o limite conta os erros de quem tenta (resumo do endereço de
  internet, `cf-connecting-ip`), e não o e-mail digitado.
- **Vaga do aparelho:** login encerrado sai da lista na hora.
- **Visitante sem permissão em tabela nenhuma.** ⚠️ Tabela nova nasce fechada para ele, e
  tabela sem policy precisa de `revoke ... from authenticated`. O visitante usa só duas
  funções: `recuperacao_permitida` e `convite_valido` (a tarefa que mantém o banco
  acordado chama a segunda).

**Nas configurações do Supabase:**
- trocar a senha pede a **senha atual** (a recuperação pelo link do e-mail não pede);
- saiu o `localhost` da lista de endereços de retorno.

**Saiu:** a função `contas` (app, servidor e roteiro de teste). O login antigo de gerência
foi bloqueado, e depois apagado.

**Falta do Pacote 1:** o "não sou robô" no cadastro e no "Esqueci minha senha". Depende de
o dono criar a conta gratuita no serviço (Cloudflare Turnstile ou hCaptcha).

**Conferir:** `node scripts/pentest-travas.mjs` (44 checagens; espere 15 minutos entre uma
rodada e outra) e `node scripts/pentest-senha.mjs`. Depois, `pentest-limpar.mjs`.

⚠️ **Ensaie a migração antes de aplicar:** rode o arquivo com um
`raise exception 'ENSAIO_OK'` no fim. Tudo se desfaz, e o erro de sintaxe aparece antes.
⚠️ `if a < case when x then y end then` não compila em plpgsql: o `case` vai entre
parênteses.
⚠️ Data de teste do robô em dias inteiros: `dias(1.5)` dava "2 dias" à tarde e "1 dia" de
manhã, e barrou uma publicação.

## Onde paramos (23/12/2026) — 4ª AUDITORIA, SEGUNDA PARTE: tudo o que era defeito está no ar

Commits `f58c982` a `4f3c128`. 1.936 testes e 122 cenários do robô. O relatório final é o
mesmo arquivo local (`AUDITORIA_GERAL_2026-12-21.md`, fora do repositório): lá estão os
**7 pacotes que esperam a resposta do dono** (banco, permissões, cobrança, fila no
servidor, limpeza, servidor pago, Termos 1.5) e o plano por fases. **Nada deles foi
aplicado, e nenhuma migração nova foi criada.**

**A fila de envio foi refeita.** Antes de mexer, leia nesta ordem:
- `src/lib/cache.js` (`_outbox`) → `src/lib/filaDeEnvio.js` (a ordem e o fim da rodada) →
  `src/lib/envioDosItens.js` (o pedido de cada tipo) → `src/utils/outbox.js` (o que conta
  como tentativa).
- Falta de internet, 402 e servidor fora do ar **não contam** como tentativa. O 500 conta,
  mas segura a fila nas duas primeiras vezes, para não trocar a ordem.
- Itens, equipe, custos e preferências sobem **só com a diferença** (`docsNaFila.js`,
  `prefsDaConta.js`). ⚠️ `setProdutos`, `setPref` e companhia aceitam função: depois de
  qualquer `await` (pergunta, leitura de arquivo), grave a partir da lista de AGORA.
- Mudança recusada de vez (`_morto`) leva a `_versao` do documento: some da tela quando
  outro aparelho grava por cima.
- Testes: `src/store/__tests__/fila2312`, `filaSorteio2312` (gestos sorteados; a semente
  que falha repete com `SEMENTE_DE`/`SEMENTE_ATE`) e `servidorDeMentira.js`.

**Outras peças novas:**
- `Dialogo.jsx`: o Voltar do Android fecha a janela de cima (um passo a mais no
  histórico, no mesmo endereço). ⚠️ Nada de `history.back()` ao fechar.
- `src/lib/buscaDoServidor.js`: servidor fora do ar não derruba o login.
- `prazoInicialDaEtiqueta` é a ÚNICA conta do prazo; a tela, a prévia e o papel usam ela.
- `mesmaPalavra` (`utils/busca.js`): plural na busca digitada, plural e gênero na voz.
- O painel da Aurum relê a conta antes de gravar e se atualiza a cada minuto.
- `src/__tests__/appInteiro2312.test.jsx`: o app inteiro com servidor HTTP de mentira.

**⚠️ Armadilhas desta rodada:**
- **O GitHub roda os testes em UTC.** Antes de publicar, rode `TZ=UTC npx vitest run`.
  Teste que depende do dia usa `vi.stubEnv('TZ', 'America/Recife')`.
- **Confira a publicação pelo `gh run view <id> --json conclusion`**, não pelo fim do
  comando: em 23/12 uma publicação falhou e foi dada como boa.
- Pasta de trabalho com `node_modules` por junção: apague a junção antes da pasta.

## Onde paramos (21/12/2026) — 4ª AUDITORIA GERAL (segurança, permissões, Termos/LGPD, painel)

Commits `70cdd9a` e `9755be6`, publicados. O relatório completo
(`AUDITORIA_GERAL_2026-12-21.md`) **fica só no computador do dono**, fora do
repositório (`.git/info/exclude`), porque o repositório é público e o relatório
lista pontos ainda abertos. Peça a ele, ou abra o arquivo na pasta.

**Corrigido e no ar:**
- **"Trocar minha senha" (Administração) pede o código do e-mail.** A "troca segura
  de senha" está LIGADA no Supabase: sessão com mais de 24 h só troca a senha com o
  código (`supabase.auth.reauthenticate()` + `updateUser({ password, nonce })`). O login
  da casa fica aberto por semanas, então o botão falhava sempre. ⚠️ Não desligar a
  troca segura para "resolver": ela é o que impede quem pega o aparelho da cozinha de
  trocar a senha do dono. Mensagens em `src/utils/erroDaSenha.js` (com teste).
- **A conta da Aurum é reconhecida pelo identificador** (`src/lib/superAdmin.js`), o
  mesmo de `sou_super_admin()`. ⚠️ Nunca escrever e-mail pessoal no código da tela: ele
  vai no JavaScript público. O teste `semEmailPessoal.test.js` trava a volta. A função
  `restaurante` do servidor ainda compara o e-mail (proposta A1, junto com fechar o
  repositório).
- **vite 8.4.5 e jsdom 31.3.0.** O deploy foi barrado pelo `audit-check` (avisos novos
  do vite e do jsdom/parse5). ⚠️ Os testes de componente usam jsdom
  (`@vitest-environment jsdom`): a anotação antiga "projeto sem jsdom" não vale mais.

**Esperando o dono (nada aplicado sem ele):** P1–P9 (de 10/12) e P10–P24 + A1 (de
21/12), resumidos no relatório local: endurecer a senha da Administração e o painel,
leitura do suporte com registro garantido pelo banco, restaurar versão só com
autorização, aceite dos Termos no 1º acesso (contas abertas pela Aurum não têm aceite)
e a cada versão, Termos 1.5 com advogado (dados nos EUA, suboperadores, voz pelo
Google, incidente, canal do titular), Supabase Pro + São Paulo antes do 1º cliente.
Estado do banco em 21/12: 2 casas (1 com a senha da Administração), 0 contas de teste.

## Onde paramos (10–11/12/2026) — 3ª AUDITORIA GERAL (tela + servidor); 1 BRECHA FECHADA

Pedido: "auditoria completa do sistema em tela e no backend". Relatório completo em
`AUDITORIA_GERAL_2026-12-10.md`. Tudo foi no commit 9236af2, publicado em 10/12 com o
deploy ok.

- **BRECHA (fechada):** a função `contas` (criar login, trocar senha, remover) só
  conferia `cargo = 'diretoria'`, e desde 24/11 esse é o login da casa, aberto na
  cozinha. Agora ela também pergunta `administracao_liberada()` ao banco, como quem
  chama (cliente com a chave pública + o JWT). Versão 4 publicada com
  `node scripts/publicar-funcao.mjs contas`. Nenhuma tela usa a função desde 24/11
  (proposta P2: tirar do ar).
- ⚠️ **Os pentests antigos não testavam desde 31/08.** O `signUp` com confirmação por
  e-mail não devolve sessão, e por isso agora existe `scripts/_conta-de-teste.mjs`:
  - `criarContaDeTeste` cria a conta pelo service role, já confirmada e sem e-mail;
  - `liberarCasaDeTeste` serve para a M55;
  - `abrirAdministracaoDeTeste` serve para a M62.

  Placar de hoje:
  - 11 roteiros de ataque com 168 checagens, mais o `e2e-restaurante-real` com 50,
    todos ok;
  - roteiro novo: `pentest-contas`, com 12 checagens;
  - depois de rodar, sempre `pentest-limpar`.
- **`auditar-supabase.mjs`:** entraram 12 tabelas, e o teste agora confere 75 pontos.
- **Tela no celular:**
  - o teclado da senha cabe acima da barra, com as variantes novas `baixo:` (até
    820 px de altura) e `curto:` (até 700 px; precisa vir DEPOIS de `baixo` no
    `screens`);
  - "Voltar aos nomes" virou "Voltar" no celular;
  - o app abre no topo ao entrar (efeito com `quemEntrou` em `App.jsx`);
  - os nomes do relatório de etiquetas aparecem inteiros (`Barra` com `nome`);
  - os links da tela de entrada têm 44 px.
- **Robô:** `e2e/auditoria1012.pw.js` tem 6 cenários, conferidos falhando sem as
  correções. ⚠️ `androidComBluetooth` foi para `e2e/apoio.js`: use-o em todo teste
  de "cabe sem rolar", porque sem a faixa da impressora o teste passa sem querer.
- **Também entrou:**
  - `npm audit fix` (react-router 7.18.2 → 7.18.7): 0 vulnerabilidades no app
    publicado;
  - os 3 avisos antigos do lint, resolvidos;
  - deploy em Node 22;
  - `financeiro.js` e `lotes.js` importando com `.js`.
- ⚠️ O CSS publicado usa a sintaxe nova de media query (`width>=640px`, por causa do
  LightningCSS do Vite 8). Procurar `max-width` no CSS não acha nada.
- **Números:** 1.221 testes de unidade e 104 cenários do robô.
- **Esperando o dono:**
  - P1: o repositório é PÚBLICO (GitHub Pro para fechar);
  - P2: tirar a `contas` do ar;
  - P3: um login antigo de equipe (cargo gerência) continua ativo e não aparece em
    nenhuma tela;
  - P4: captcha;
  - P5: tirar o localhost da lista de retorno do login;
  - P6: M67, com o `search_path` em `_fecha_funcao_nova`;
  - P7: título do cabeçalho do Pro cortado no celular;
  - P8: texto da faixa da demo;
  - P9: a trava do "Esqueci minha senha" (recomendado deixar como está).

  Seguem pendentes: o plano pago do Supabase, conferir a verificação em duas etapas,
  uma das 2 casas sem senha da Administração, o Lote B (M61, parado desde 14/10),
  APK e Stripe.

## Onde paramos (26/11/2026, tarde) — 8 TELAS NOVAS DAS FOTOS DO DONO (lotes A, B e C)

O dono mandou 8 fotos antes/depois ("verifique se estão bons os ajustes e se pode
implementar"; Adicionar prontos SEM microfone). Tudo aplicado, em três commits:
- **Lote A** (3c1f9ff) — Meus itens → **Adicionar prontos** (busca sem voz, grupos em
  pílula, "kg/unid" e "Abertura" como etiquetas, "Já tenho" verde ou "+ Adicionar";
  aria-label `Nome — Adicionar`/`Nome — Já tenho`) e **Impressora** (dois cartões lado a
  lado, "Pedir refil pelo WhatsApp", passo a passo em abas Android/Windows/iPhone com o
  aviso vermelho, faixa navy "Precisa de ajuda?"). O iPhone continua UMA linha (decisão antiga).
- **Lote B** (93b6df5) — **Relatório de desperdício**: períodos + datas na mesma linha,
  4 números (total, registros, item que mais saiu, motivo mais comum), segmentado Por
  item/grupo/turno/pessoa/motivo/Um por um, barras com valor, Imprimir e Baixar planilha.
- **Lote C** — a Administração:
  - **A casa**: Nome e CNPJ num bloco "Protegido: só muda por pedido" com a pílula que abre
    a Ajuda em "Pedido" (`abrirAjuda('pedido')`); CEP + Endereço na mesma linha; botão
    desligado "Nenhuma alteração para salvar". O CNPJ da caixa é o MESMO que sai no papel
    (`cnpjDaConta || gravado.cnpj`). Ao lado (lg) / embaixo (celular): **"Assim sai na
    etiqueta"** com o que está sendo DIGITADO e o rodapé pintado (`EtiquetaLabel
    destacarRodape` — fundo + anel PARA DENTRO, não mexe na medida).
  - **Etiqueta**: armazenamento com Nome + Temperatura lado a lado e o contador "5/14";
    estados em PÍLULAS com o nome ainda editável dentro (o id não muda); "Campos da etiqueta"
    com CHAVES liga/desliga (`Chave` ganhou `id` para o `<label htmlFor>` — tocar no texto
    liga); faixa "Rolo 60 × 50 mm · … · somente leitura"; prévia ao lado, presa no topo
    (`top: calc(var(--faixa-topo) + 5rem)`), com RESFRIADO + o 1º estado da casa.
    Peça nova: `CartaoPreviaDaEtiqueta` (CartoesConfig) usa `PreviaEtiquetaItem`, que
    agora aceita `estabelecimentoConta`, `responsavel` e `destacarRodape`.
  - **Desperdício**: motivos em pílulas com ×; turnos em cartões com sol/lua e a **régua
    das 24 h** (começa no 1º turno, dourado de dia, navy de noite, marcas a cada 6 h).
    ⚠️ Lua/sol NÃO é pelo horário (a "Noite" da demo começa às 16h): primeiro o nome
    (noite/madrugada/fechamento × manhã/tarde/dia/almoço), senão o turno que cruza a meia-noite.
    "Salvar turnos" sempre à vista, desligado sem mudança.
  - **Equipe**: um cartão por nome (inicial, "Com senha"/"1º acesso", último uso, Zerar
    senha em contorno, Remover em vinho); campo com ícone de pessoa; Senha da
    Administração (ícone de chave, botão "Trocar a senha" — nome falado continua "Trocar a
    senha da Administração") e Aparelhos conectados ("2 de 3" + barra das vagas, "este
    aparelho") lado a lado no lg (`[&>*:only-child]:col-span-2` quando sobra um só).
  - **Conta**: faixa navy "Seu plano · … [Planos e pagamento ›]" (vermelho claro se
    atrasado; o link é a faixa inteira); Minha senha + Suporte remoto lado a lado; suporte
    em duas opções num controle só (um toque AUTORIZA, como antes; a marcada fica desligada;
    tocar na outra troca a permissão e conta 24 h de novo); Meus dados com Baixar (navy) e
    Restaurar (contorno; input de arquivo `sr-only`, não `hidden` — o teclado chega);
    Instalar o app + Novidades em dois cartões com seta (dá para instalar → o cartão inteiro
    é o botão).
  - Ícones novos em Icons.jsx: `sol`, `lua`, `chave`, `pessoa`, `seta`.
  - ⚠️ Os campos de "adicionar" (armazenamento, estado, motivo, pessoa) usam `flex-wrap` +
    `min-w-[12rem] !w-auto`: no celular o botão desce para a linha de baixo (lado a lado
    ele espremia o campo: "Nome da pe").
  - ⚠️ React Compiler: `autorizar` (que lê `Date.now()`) chamado dentro de um `.map` no
    JSX deu erro de pureza no lint — os dois botões do suporte ficaram escritos à mão.
- O "Fecha em" continua só no último minuto (as fotos mostram sempre; decisão anterior).

## Onde paramos (26/11/2026) — REDESIGN APLICADO (o app inteiro)

O dono aprovou a proposta (ver `ANALISE_REDESIGN_2026-11-25.md`) para aplicar TUDO de
uma vez, exceto os cartões de método na janela de imprimir (a caixa em destaque FICA).
- **Cores**: tailwind `polo-navy-700`, `polo-gold-700` (#7A5C16, título de grupo),
  `polo-gold-100`, `polo-tinta` (#4A5568), `polo-linha` (#D9D2C3), `polo-desligado` /
  `polo-desligado-tinta` (botão desligado bege legível), `ok-*`, `perigo-*`; as mesmas
  em variáveis CSS no `:root` (index.css). Foco: anel navy de 3 px.
- **`alto:`** (tailwind screens raw `(min-height: 1000px)`): os tamanhos grandes (botão
  72 px, − e + de 56, validade empilhada) SÓ em tela alta — no celular de 360×740 e no
  notebook de 720 px as janelas de imprimir/desperdício voltavam a rolar (robô
  `ajustes2311` mede: prévia ≥ 0,75 no 360, = 1 no 412×915, e sem rolar no computador).
- Peças: `Botao` (variantes `contorno`, `perigoContorno`; `lg` 56/72; desligado bege),
  `Abas` 56 px, `Filtros` pílula redonda 44 px, `NavBar` aba acesa = bloco dourado,
  `Layout` sem a pílula fixa "Aurum Etiquetas" (no Pro o botão de área fica), sem marca
  d'água, `FechaEm` ("Fecha em 0:45" só no último minuto; `admFechaEm` no AuthContext),
  `TrocaEtiquetaDesperdicio` segmentado (as duas em navy), `FaixaOperador` = texto +
  pílula Trocar + `extra` (Reimprimir) — `PILULA` exportada de QuemImprime.
- **Prazos coloridos**: `utils/coresDeConservacao.js` (`corDoArmazenamento`,
  `etiquetasDePrazo`) + `components/PrazosDoItem.jsx` — congelado azul, refrigerado
  verde, resfriado ciano, ambiente âmbar; os da casa numa paleta pela ordem; estado =
  moldura; prazo por extenso ("4 h", "30 dias"). Na lista Imprimir, "Mais usados" e Meus itens.
- Janela de imprimir: "Assina Fulano" + pílula Trocar; nome maior; validade na faixa
  verde (uma linha no celular); "Agora não" → "Cancelar" em contorno; ícone de impressora.
- Desperdício: linha de contexto pequena ("25/11/2026 · 23:57  Turno Noite  Resp. Maria"),
  kg/unid segmentado, motivos 2 col (4 em tela ≥ 640 px), microfone dentro do "Outro
  motivo", botão desligado DIZENDO o que falta ("Informe a quantidade para registrar"),
  "Descartar" da lista em contorno vermelho.
- Meus itens: busca + "Novo item" (era "+ Cadastrar item do zero"); Planilha e Organizar
  grupos em pílula; grupo "BOVINOS · 4 ITENS"; "Picanha · 200 g · marca X" (era "kg · 200g").
- Administração: cartões em 2 colunas (md), ícone 56 px navy/dourado claro; senha com
  cadeado, teclas 64/72 px, Apagar tracejado. `.campo` 56 px, `.rotulo` em maiúsculas
  pequenas, `.titulo-secao` em dourado escuro.
- **Prévia maior (26/11, pedido do dono)**: `usePreviaQueCabe` também CRESCE quando sobra
  espaço (`MAIOR_PREVIA = 1.4`, limitado pela largura da caixa); no computador (lg) a
  janela fica larga (`Dialogo largura="imprimir"` = max-w-md lg:max-w-4xl) e a prévia vai
  para o LADO dos campos; "Assina Fulano · Trocar" mora debaixo do nome do 1º item (na
  largura toda). Medido: 360×740 → 0,94 (era 0,78); 412×915 → 1,4; 1280×720 → 1,4 ao lado.
- Testes ajustados de propósito: tamanhos (lote1Auditoria, visual2809), "Assina Maria"
  sem dois-pontos, "4 h", aba acesa `bg-polo-gold`, botão do desperdício desligado.

## Onde paramos (25/11/2026) — ANÁLISE DE UMA PROPOSTA DE REDESIGN (nada aplicado)

O dono mandou `Downloads/aurum-redesign-prompt.zip` (PROMPT.md de outra IA + capturas
antes/depois; o zip de fotos do WhatsApp veio por engano). Análise em
`ANALISE_REDESIGN_2026-11-25.md`: a maior parte vale (barra de baixo com bloco dourado,
cabeçalho sem a pílula no Etiquetas, sem marca d'água atrás das listas, Reimprimir na
linha do nome, validade em destaque, Descartar em contorno, botão que diz o que falta,
Meus itens mais limpo, Administração em 2 colunas, WhatsApp na cor da marca), com
ajustes (56 px no celular para caber sem rolar; bolinhas da senha 4–8; "Fecha em" só
no último minuto; prévia NÃO "tamanho real"; manter "Trocar" na janela). **Decisão do
dono: o método de conservação na janela de imprimir fica como está** (caixa em
destaque). Esperando: aplicar em 4 lotes?; faixa "Imprimindo como" azul ou texto
simples?; prazos da lista como etiquetas coloridas ou texto?

## Onde paramos (24/11/2026, noite) — DESPERDÍCIO: GRAMAS, VOZ, ALTERAR (M66 APLICADA) + AUDITORIA

Pedido do dono: gramas; motivo por voz; voz que entende "bolinho de costela 10
gramas" / "10kg"; tecla de alterar depois de registrar; conferir relatório e
planilha; auditar etiquetas + desperdício. Tudo no ar (commit 9cb3b81 + o da auditoria).
- **M66** (`migration66_desperdicio_gramas_e_alterar.sql`): unidade 'g' (check +
  registrar + corrigir); colunas `sessao` (sessão de login que registrou) e
  `alterado_em`; `alterar_meu_descarte(id, item_id, item_nome, quantidade, unidade,
  motivo)` SEM a senha: só mesma sessão, até 15 min de `criado_em`, e se a
  Administração não corrigiu (guarda `original`); `voltar_descarte_original` tira as
  duas marcas; `descartes_do_periodo` devolve `alterado_em`. pentest 35/35; auditoria 63/63.
- **Gramas**: g guardado como digitado; nas somas g vira kg (`paraSomar`,
  `tipoDaUnidade`, `fmtPeso`: < 1 kg aparece em g; `fmtSoma`). Planilha: somas em kg
  (número), "Um por um" com "Peso (kg)" e "Mudou depois".
- **Voz**: `utils/vozDoDescarte.js` (`entenderFalaDoDescarte`, `acharDescartePorVoz`,
  `motivoDaFala`) — número grudado ("10kg"), decimal, por extenso (meio, quilo e meio,
  "um quilo e duzentos" = 1,2 kg, dúzia), litro→kg e mL→g, motivo pelos botões da casa
  (palavra parecida ou `SINONIMOS`: venceu, derrubou…; ⚠️ sem "começa igual": "que"
  achava "queimado"), "porque/motivo" = texto livre como foi dito. Testes em
  `__tests__/vozDoDescarte.test.js`. O microfone virou `components/useMicrofone.js`
  (a busca e o motivo usam); `BuscaPorVoz` ganhou `interpretar`, `descreverPedido`,
  `opcaoForaDaLista`.
- **Alterar**: botão no "Registrar outro?" (`ContinuarImprimindo aoAlterar`) e cartão
  "Registrado: … [Alterar]" por 15 min; só aparece para QUEM REGISTROU (`podeAlterar`
  compara `responsavel`), e volta se a mesma pessoa entrar de novo pelo nome. Troca até
  o item. Sem internet: `outbox` kind 'descarte' op 'alterar', DEPOIS do registro.
- Correções da auditoria: `registrar_descartes` devolvendo 0 = `recusado` (a tela não
  diz mais "registrado"); o flush roda de novo se entrou item durante a subida (vale
  para tudo); turno sem horário não salva; pentest usa o "hoje" de Recife.
- Robô: `e2e/desperdicio.pw.js` (7 cenários) e `e2e/relatorioEtiquetas.pw.js` (planilha
  baixada e ABERTA com o pacote xlsx). O microfone de mentira mora em `e2e/apoio.js`.
- **Decisões do dono (mesma noite, no ar):** 1 minuto parado FICA; responsável
  obrigatório (sem equipe: campo de texto "Responsável", lembra em `prefs.responsavel`
  — NÃO o ResponsavelSelect, que sem equipe só deixa a Administração cadastrar);
  sem o botão "Item fora da lista" do topo; relatório e planilha **por turno** e **por
  pessoa** (`somarPorTurno`, `somarPorPessoa`, `fmtPesoEUnid`; planilha com 6 abas);
  **kg como na balança** (`CampoNumerico casasFixas={3}` + `TecladoNumerico` modo
  balança: dígitos pela direita, tecla 000, "= 250 g" no visor; no computador o campo
  também enche pela direita; helpers `digitosDaBalanca/teclarBalanca/textoDaBalanca` em
  utils/medida.js) e, por isso, **sem botão "g"** (`UNIDADES_NA_JANELA = ['kg','unid']`;
  `fmtQtd`/`fmtPeso` mostram "250 g"/"1,5 kg" sozinhos; g da voz e de registro antigo
  abre convertido para kg; o banco continua aceitando g).
- Ainda esperando o dono (seção 3 do doc): tirar a linha Data/Hora/Turno da janela;
  "Mais descartados"; menos motivos de fábrica.
- ⚠️ `SenhaDaAdministracao`: `vivo` agora liga no efeito (no dev, StrictMode deixava
  falso e a senha errada travava em "Conferindo…").

## Onde paramos (24/11/2026, manhã) — REGISTRO DE DESPERDÍCIO NO ETIQUETAS (M65 APLICADA)

Pedido do dono: trazer o checklist de desperdício do Magurō (projeto
`Downloads/Code/maguro-estoque`, pasta `src/desperdicio`) para o Aurum Etiquetas, com
a MESMA base (itens de Meus itens, equipe com senha de 2 números) e troca prática.
Decisões dele (perguntas clicáveis): **botões no topo** (Etiquetas | Desperdício; a
barra continua com 3 abas), **relatório só na Administração**, **turnos Manhã e
Noite** (horários na Administração → Desperdício), **sem setor** por enquanto.
- **M65**: tabela `descartes` (sem grant/policy), `registrar_descartes` (lote até
  200, id do aparelho = sem duplicar, hora do aparelho até 30 dias, dia/hora no fuso
  de Recife, `_pode_gravar_etiqueta`), e só com a Administração aberta:
  `descartes_do_periodo`, `corrigir_descarte` (guarda o original), `voltar_descarte_original`,
  `apagar_descarte`, `apagar_descartes_periodo`. `pentest-desperdicio.mjs` 23/23; auditoria 62/62.
- App: `pages/Desperdicio.jsx` (/desperdicio), `components/JanelaDescarte.jsx`,
  `components/TrocaEtiquetaDesperdicio.jsx`, `pages/RelatorioDesperdicio.jsx`
  (/relatorio-desperdicio, também no Pro por paridade, sem cartão lá),
  `components/config/CartoesDesperdicio.jsx` (motivos e turnos em prefs
  `motivosDescarte`/`turnosDescarte`), `utils/desperdicio.js` (somas do Magurō, com
  o defeito `/s+/` corrigido), `lib/descartes.js` (fila offline kind 'descarte'; demo
  em `pe::demo::descartes`). Meus itens abre ficha nova com `?novo=<nome>`.
- NÃO mexe em estoque (como no Magurō). O Pro continua com Aparas e perdas; ganha
  o desperdício na reformulação (ideia do Pro: Imprimir · Produção · Estoque · Meus
  itens · Admin, sem Finalização — esperando as 3 decisões dele).

---

## Antes disso (24/11/2026, madrugada) — R$ 99,90 COM 3 APARELHOS, SEM "OUTRO CNPJ" (M63 e M64 APLICADAS)

O dono deixou o computador e pediu as 4 partes prontas. Tudo no ar (commits
23ddcb8, 45d13a2, 300a4f2, 114142d, 6fa2c5b):

1. **Ajustes rápidos**: a janela de imprimir/reimprimir não treme mais
   (zoom da prévia com faixa morta + `scrollbar-gutter` estável, era 0,79↔0,80
   a cada quadro em DPR 3); **link discreto "Reimprimir"** na tela Imprimir,
   abre SÓ AS DE HOJE ("de outro dia, imprima uma nova"); o Relatório de
   etiquetas perdeu a aba Impressas; **Meus itens sem senha** (M63:
   `pode_na_conta('gerenciarProdutos')` livre para quem está na conta;
   pentest 19/19); uma varredura de textos longos (Imprimir, prévia, itens,
   impressora, suporte, armazenamentos, estados, cópia, fale com a gente).
2. **Plano**: Etiquetas a **R$ 99,90** (`PRODUTOS.etiquetas.precoMes`), com
   **até 3 aparelhos** (`APARELHOS_INCLUSOS`), **R$ 20 por aparelho a mais**
   (`ADICIONAL_APARELHO`) em toda cobrança (`restaurantes.aparelhos_extras`).
   Pro continua R$ 399 "em breve" e **sem limite de aparelhos** (decisão
   minha, fácil de mudar: `limite_de_aparelhos()` na M64 + a constante).
   **M64**: tabela `aparelhos` (sem grant, sem policy), aparelho = a SESSÃO de
   login (`sessao_atual()`), `registrar_aparelho` decide com a linha da conta
   travada (`for update`); o 4º fica 'aguardando' e o app mostra
   `components/AparelhoAMais.jsx` (Pix de R$ 20 + "Já paguei" →
   `pedir_aparelho_extra`; ou "Ou libere uma vaga" → Tirar com a senha da
   Administração). Parado 30 dias libera a vaga sozinho. Tirado pela
   Administração → `situacao 'removido'` → o aparelho sai e a entrada diz
   "Este aparelho saiu da conta". Administração → Equipe: `CartaoAparelhos`.
   `pentest-aparelhos.mjs` 29/29; auditoria 55/55.
   ⚠️ **BUG CORRIGIDO**: `supabase.auth.signOut()` é `scope: 'global'` por
   padrão — com o login da casa, "Sair" num aparelho derrubava os outros na
   renovação do token. Agora `signOut({ scope: 'local' })` + `sair_do_aparelho`.
   ⚠️ O Pix de liberação é só R$ 20 também em conta semestral/anual já paga
   (como o dono descreveu); se ele quiser cobrar os meses até a renovação, a
   Aurum lança uma cobrança à parte no painel (M54). Perguntar a ele.
3. **"Outro CNPJ" fora do app inteiro** (o banco tinha 0 unidades e 2 contas):
   `AppContext` com `SEM_UNIDADES` (lista sempre vazia, não lê a tabela),
   saíram CartaoUnidades, Equipe por unidade, CartaoContas, CartaoCargos,
   SecaoUnidades, SecaoContas, o pedido/cobrança da unidade e o "+ Unidade
   para um cliente" do painel. O Pro tem a tela "Cozinhas" (era "Unidades e
   cozinhas"). As funções puras de `utils/unidades.js` ficaram (com a lista
   vazia caem no caminho de um estabelecimento só). **Termos 1.4**: aparelhos
   conectados no lugar das unidades adicionais.
4. **Painel da Aurum**: bloco Aparelhos por conta (Confirmar Pix → vaga paga +
   pagamento no histórico com `valor 0, valor_extras 20`; dispensar;
   desconectar; vagas pagas −/+), Pix de aparelho na fila do dia (logo depois
   dos avisos de pagamento), MRR com os aparelhos; saíram "Limite de usuários"
   (VIP) e os campos "Contas extras" do registrar pagamento; lista de acesso
   vira "Login" (login da casa / conta antiga).

**IA na voz: CANCELADA pelo dono em 24/11/2026** ("não quero mais"). O plano
(Claude Haiku 5.5 só quando a busca de hoje falhasse) saiu do projeto; nada
chegou ao app nem ao banco. Não propor de novo sem ele pedir. A busca por voz
continua a de sempre (`utils/voz.js`).

**Armadilha do GitHub**: os testes rodam SEM o endereço do Supabase. Teste de
componente que importa algo que puxa `lib/supabase` quebra a suíte inteira no
deploy (aconteceu com o AparelhoAMais: 2 deploys falharam). Use `vi.mock`.
Para conferir local: um vitest.config temporário com `envDir` vazio.

---

## Antes disso (24/11/2026) — ACESSOS NO JEITO DO MAGURŌ (app no ar; M62 APLICADA)

**M62 aplicada em 24/11** (o dono renovou o token do Supabase): conferida no catálogo
(11 funções sem acesso anônimo, `meu_cargo()` segue a Administração, tabelas com RLS
e sem leitura direta), `pentest-administracao.mjs` 18/18 (com CONTROLE: a cozinha grava
documento comum; só o cadastro é recusado — o restaurante de teste é liberado com
`teste_ate`, e a conta nasce confirmada pela service role), `auditar-supabase.mjs` 45/45
(as tabelas e RPCs novas entraram na lista). O app relê os documentos quando a
Administração abre ou fecha (`releituraDaAdm`): os custos (`precos`) só vêm com ela aberta.
Falta o DONO criar a senha: reabrir o app, Meus itens/Administração → confirmar a senha
do login → criar (4 a 8 números).

Decisões do dono: igual ao Magurō, mas a senha pode ser maior que 4 números;
o celular dele também pede a senha; reimprimir é livre para a cozinha (botão
ao lado de "Imprimindo como Maria"); Meus itens pede a senha; cobrança por
aparelho ("depois redefinimos").
- **Um login da casa** em quantos aparelhos quiser: a sessão única SAIU
  (AuthContext não grava nem escuta `sessoes`).
- **Senha da Administração, 4 a 8 números** (`utils/senhaAdministracao.js`,
  `components/SenhaDaAdministracao.jsx`: TecladoVariavel com Entrar,
  `ComSenha` nas rotas, `CartaoSenhaDaAdministracao` em Equipe). Trava:
  /itens, /administracao*, /relatorio*, /financeiro, /balanco, /auditoria,
  /estoques, /inventario, /pagamento. Fecha no cadeado dourado do cabeçalho
  ou com 3 min sem toque (renova no banco a cada minuto de uso). Demonstração:
  1234, no aparelho. Primeira senha e "esqueci": a CONTA DONA confirma a senha
  do LOGIN (signInWithPassword) e cria.
- **Sessão efetiva**: AuthContext entrega `sessao.cargo` = 'diretoria' com a
  Administração aberta, 'cozinha' fechada (`cargoDaConta` = o gravado).
  `pode()` sem matriz nesse modo. Banco SEM a M62 (RPC ausente): tudo como
  antes (cargo gravado, sem senha) — por isso o app já está no ar.
- **Saíram**: CartaoContas, CartaoCargos (matriz), CartaoEquipeDasUnidades;
  a barra do Etiquetas mostra as 3 abas para todos; cartões com `cap` no
  Registrar aparecem (a tela pede a senha). /impressas = tela LIVRE
  `pages/Reimprimir.jsx` (sem totais, sem Apagar); o relatório com a aba
  Impressas (Apagar) é da Administração.
- **M62** (`src/lib/migration62_administracao_com_senha.sql`, NÃO APLICADA —
  o token do Supabase continua inválido, 401): tabelas administracao_senha /
  administracao_aberta (por `session_id` do token), `meu_cargo()` segue a
  Administração aberta, pode_na_conta / pode_ver_financeiro só abertos, RPCs
  abrir/renovar/fechar/definir/tem_senha, espera 30 s→10 min a cada 5 erros.
  Depois de aplicar: `node scripts/pentest-administracao.mjs` (+ pentest-limpar).
  ⚠️ Ao aplicar, TODOS os aparelhos viram "cozinha" até o dono criar a senha
  (Meus itens/Administração → confirmar a senha do login → criar).
- Robô: `e2e/apoio.js` digita 1234 quando a tela trava (`liberarSeTravada`,
  sinal = o campo "Senha da Administração"); `e2e/administracaoSenha.pw.js`.
  1147 testes de unidade, 88 cenários.

## Onde paramos (23/11/2026, fim da noite) — JANELA SEM ROLAR; IMPRESSAS NO RELATÓRIO

- **"Como vai sair" no topo foi DESFEITO** (o dono: "eu havia pedido apenas
  para não ter que descer a tela, queria que tudo aparecesse de uma vez"). A
  prévia voltou para depois dos campos e a janela cabe inteira na tela:
  nome + − / + na mesma linha (o nome quebra, não corta), rótulos de uma linha
  ("Método de conservação", "Lote" + sr-only "do fabricante"), "Validade:" no
  lugar de "Vencimento na etiqueta:", campos de 48 px, botões numa linha só
  ([Fechar] [Conectar impressora e imprimir] no Android também), resumo do
  rodapé só com mais de um item, faixa do título baixa (`faixaCompacta` no
  Dialogo), forma `rolo` encostada embaixo no celular. A PRÉVIA ENCOLHE o
  necessário (`usePreviaQueCabe`, CSS `zoom`, mínimo 0,6). Medido: Android
  360×740 → 0,83; 412×915 → 1; computador 1280×800 → 0,84; 360×680 ainda
  rola 15 px. Robô `e2e/ajustes2311.pw.js` finge Android com Bluetooth
  (`androidComBluetooth`) e confere que a janela não rola.
- **Impressas saiu da barra**: a lista virou a aba "Impressas" do Relatório de
  etiquetas (Administração). `ListaDeImpressas` em pages/etiquetas/Impressas.jsx;
  `/impressas` redireciona para `/relatorio-etiquetas?aba=impressas`; o cartão
  "Etiquetas impressas" do Registrar (Pro) saiu; a barra do plano Etiquetas
  ficou Imprimir · Meus itens · Administração (`tambem` acende a aba no
  relatório). Regras de acesso NÃO mudaram: a cozinha (sem Administração) fica
  sem caminho para reimprimir até a reforma de cargos.
- **Cargos e contas**: o dono pediu um PLANO para reformular tudo (não aplicar).
  Proposta entregue no chat em 23/11: um login da casa por aparelho, sem sessão
  única; nomes com senha de 2 números; Administração com senha de 4 números
  CONFERIDA NO SERVIDOR (liberação curta; `meu_cargo()` passa a dizer
  'diretoria' enquanto liberada, e as 72 regras do banco continuam valendo);
  saem cargos, matriz, contas por pessoa, convites e vagas. Esperando as
  decisões dele.

## Onde paramos (23/11/2026, noite) — AJUSTES DO DONO DEPOIS DO MAGURŌ

Seis pedidos, todos feitos e publicados (sem migração):
- **Dados do estabelecimento sumiam** (sobretudo depois de ficar sem internet).
  Causa: `prefs` é UM documento para a conta e subia INTEIRO — sem internet a
  cópia ia para a fila e voltava com versão -1 por cima do servidor (apagando
  o endereço salvo noutro aparelho; aparelho de cache vazio subia o PADRÃO por
  cima de tudo); com internet, o conflito descartava a mudança. Agora
  `utils/prefsDaConta.js` + `subirPrefs`/`gravarPrefsDaConta`/
  `mostrarPrefsDoServidor` no AppContext: cada mudança é um PATCH (só as
  chaves que mudaram); sobe o documento DO SERVIDOR com os patches por cima, em
  ordem, com a versão dele (conflito → reaplica). Fila nova: `kind 'prefs' /
  op 'mesclar'`; o item antigo (`doc` de prefs) vira patch de todas as chaves.
  Uma subida por vez (`correntePrefsRef`); o que não subiu vai para a fila.
  Carga e tempo real mostram servidor + pendentes (antes a carga IGNORAVA o
  servidor com prefs na fila). `prefsConhecidas`: o cartão de primeiro uso só
  pede endereço quando cache ou nuvem já disseram o que vale. O formulário do
  estabelecimento mostra o GRAVADO até a pessoa digitar (`rascunho ?? gravado`).
  ⚠️ Os outros catálogos (itens, grupos...) continuam no caminho antigo
  (documento inteiro; offline = último que sobe ganha).
- **"Como vai sair" no topo da janela de imprimir** (logo depois de quem
  assina), como `<figure>` com legenda — no celular ficava atrás do rodapé.
- **Tela Imprimir só etiquetar**: sem abas. A aba Impressora (CartaoImpressora
  + guia) virou `components/GuiaImpressora.jsx` e mora em **Meus itens →
  Impressora** (3ª aba). Saiu o cartão "Impressora e rolo" da Administração →
  Etiqueta. A FaixaImpressora (Conectar) continua na tela Imprimir.
- **Impressas sem "Válida/Vencida"** (não há controle real); a data continua.
- **Texto dos métodos do item**: "Quanto dura depois de manipulado/aberto?" +
  "Um método para cada jeito de guardar. O principal já vem escolhido na hora
  de imprimir."
- 1130 testes de unidade (novo: `ajustes2311.test.js`), 81 cenários do robô
  (novo: `e2e/ajustes2311.pw.js`, com o teste de que a prévia aparece sem rolar).

## Onde paramos (23/11/2026) — JEITO DO MAGURŌ, PARTE 1: SENHA E TELA DE NOMES

Pedido do dono: trazer do app **Magurō Estoque** (`Downloads/Code/maguro-estoque`,
controle de desperdício) o design de botões grandes e a ideia de senha, nos
DOIS planos. Decisões dele (AskUserQuestion): "Jeito do Magurō, cores da
Aurum"; senha de **2 números**, cada pessoa cria a sua no 1º acesso (digita 2
vezes), o dono só ZERA; **obrigatória para todos**; extras: letras/busca com
mais de 12 nomes, **nome parado 60 dias sai**, **atualizar sozinho parado**,
teclado grande nos números. Plano em 4 partes, cada uma testada e publicada:
1. **senha + tela de nomes** — FEITA (e7841ff + ajuste seguinte);
2. peças visuais (botão grande, janela com faixa navy, abas, chips, fontes
   Montserrat/Inter, TecladoNumerico/CampoNumero) + tela Imprimir e janela de
   imprimir;
3. Meus itens, Impressas, Administração;
4. telas do Pro (lançamentos, Estoque, Validades) com o teclado grande.

**O que a parte 1 mudou (sem migração):**
- `utils/senhaEquipe.js`: DIGITOS = 2 (registro com `d: 2`); sem `d` = senha
  antiga de 4 (`digitosDe`), continua valendo. `gerarRegistroDeSenha` só cria 2.
- `utils/usoEquipe.js` (NOVO): documento `usoEquipe` = `{ dias: [60 dias com
  uso], nomes: { nome: 'AAAA-MM-DD' } }`. Sai quem tem os 60 dias guardados
  TODOS depois do último uso — conta DIAS DE USO da cozinha, não calendário
  (férias não apagam ninguém; relógio errado vale no máximo 1 dia).
- `AppContext`: `salvarMesclando(chave, setRaw, mudar)` — grava com a versão do
  servidor e, no conflito, aplica de novo por cima do que voltou (até 3×);
  confere a internet antes (`temInternet`) e dá 15 s ao servidor; SEM fila
  offline (a fila sobe com versão -1 e apagaria senha criada noutro aparelho).
  `criarSenhaDaPessoa`, `zerarSenhaDaPessoa`, `marcarUsoDaPessoa`; a poda dos
  parados roda com a nuvem carregada (não na demo nem no modo suporte), a cada
  6 h, e grava em `logAudit`. `definirSenhaDaPessoa` NÃO existe mais.
- `OperadorContext`: `entrar` (sem senha) SAIU; `criarSenha(nome, pin)` só entra
  depois do servidor; `digitosDaSenha(nome)`; o uso é marcado ao entrar.
- `QuemImprime.jsx` reescrito: `TecladoSenha` genérico (teclas h-16),
  `SenhaDoNome` (senha / criar1 / criar2, modo DERIVADO: zerada por fora vira
  criar, criada por fora vira digitar), `CartaoNome` (aria-label = só o nome;
  "1º acesso"/cadeado via aria-describedby; status EMBAIXO do nome — no Magurō
  o nome quebrava letra por letra a 375 px), busca + letras com > 12 nomes.
- `CartaoEquipe.jsx`: só "Zerar senha" (dono) + último uso + "sai em N dias".
- `utils/atualizarApp.js` (NOVO) + `PwaUpdatePrompt`: procura versão nova a cada
  30 min e ao voltar para a frente; na tela dos nomes, recarrega após 30 s
  parado (nunca na demo, nunca com janela aberta).
- Demo: João tem a senha **12** (hash refeito); Maria é "1º acesso".
- Robô: `apoio.js` ganhou `passarPelaSenha`/`digitarNumeros`/`SENHA_DO_ROBO`
  ('24'), e `trocarDeTela`, que espera `<html data-trocas-de-tela>` mudar
  (⚠️ a troca de tela do React Router é TRANSIÇÃO: a tela velha fica visível e
  aceita toques enquanto a nova carrega — o robô tocava no nome da velha).
- 1100 testes de unidade, 74 cenários do robô.

**Parte 2 FEITA (23/11):** fontes Inter/Montserrat guardadas no app (@fontsource, só latin, woff2 no precache; a ETIQUETA continua com a letra dela); Botao maior (md 56 px, sm 48, lg 64); Dialogo com faixa navy + × de 48 px; Abas e Filtros no jeito do Magurō; `ui/TecladoNumerico.jsx` (TecladoNumerico + CampoMedida, texto "1,5 kg" — `utils/medida.js`); tela Imprimir e janela de imprimir maiores. Robô: `porMedida(page, '1', 'kg')`. 1114 testes, 74 cenários. Partes 3 e 4 FEITAS (23/11): peças no index.css (`.campo`, `.cartao`, `.rotulo`, `.titulo-secao`, `.busca-grande`) aplicadas em 29 telas (fora: Admin interno, Login, Termos, Pagamento); alvos de 48 px; Administração com cartões de 80 px; `CampoNumerico` (ui/TecladoNumerico.jsx): no computador é campo comum, COM O DEDO (pointer: coarse) abre o teclado grande — no Passador (Entradas, Saídas, Contagem, Fechar turno), Produção, Aparas/Perdas e Compras. Robô `e2e/tecladoGrande.pw.js` finge celular (hasTouch). Senha errada: espera de 15 s (pedido do dono). PASTA RENOMEADA para `aurum-cozinha-pro` (23/11). 1114 testes, 76 cenários.

**Banco:** voltou ao ar (a tarefa manter-acordado responde 3/3 desde 22/11).
A lista de Novidades (`data/novidades.js`) está parada em 18/07 — não mexi.

## Onde paramos (18/11/2026) — 2ª AUDITORIA; BANCO PAUSADO DE NOVO

Relatório: `AUDITORIA_GERAL_2026-11-18.md`. **O Supabase pausou o projeto em
14/11** (a tarefa de 1 consulta a cada 2 dias não bastou). Tarefa reforçada:
4 rodadas/dia × 3 consultas; só a das 08h17 falha/avisa. O DONO precisa
restaurar (Resume project, conta atiliopinpolho — o Chrome está noutra conta
do Supabase). Voz: nomes com hífen nunca casavam → corrigido (38339a8),
teste contra os 261 itens da biblioteca. Vírgula no Android: conferida, ok.
Propostas M1–M6 (Node 22 no deploy, CSP, dependências, M62). 1069 testes,
73 cenários.

## Onde paramos (04/11/2026) — AUDITORIA GERAL + 5 BUGS CORRIGIDOS

Relatório completo: `AUDITORIA_GERAL_2026-11-04.md` (estado, bugs, melhorias
separadas por plano — E = Etiquetas, P = Pro, C = por dentro —, IA e voz,
decisões D1–D7). 1023 testes, 63 cenários do robô.

**Bugs corrigidos e publicados (robô em `e2e/auditoria0411.pw.js`):**
- B1 "Continuar imprimindo?" guardado aparecia para a PRÓXIMA pessoa quando o
  nome expirava no meio da impressão → `operadorAgora` em Etiquetas.jsx;
- B2 reimpressão sem o lote do fabricante → a etiqueta grava `lote`,
  `valOriginal`, `marca`, `sif` no `dados` (sem migração); Impressas devolve;
- B3 trocar de tela não voltava ao topo → `TopoAoTrocarDeTela` no App.jsx;
- B4 datas `date` um dia antes no painel → `fmtDataDoBanco`;
- B5 nome da cópia com a data UTC → `hoje()`.

**Conferido hoje:** MFA da conta do Supabase DESLIGADO (o dono precisa
ligar); token segue inválido; verificador de segurança 0 erros (101 avisos,
99 de propósito); desempenho 0 erros. Ajustes de banco propostos como M62.

**Respostas do dono (04/11):** busca por voz → SIM (feita e publicada:
`utils/voz.js`, `components/BuscaPorVoz.jsx`, robô `e2e/buscaPorVoz.pw.js`
com reconhecimento de mentira); piloto de IA → "agora não"; minuto sem uso →
SÓ na tela de impressão (OperadorContext: `useTelaDeImprimir` + expira na
chegada se o aparelho ficou 1 min parado em outra tela); E2/E3/E6/P3 → sem
escolha por enquanto.

**05/11: método pela voz** ("frango desfiado congelado" abre em Congelado;
item sem o método falado não abre e mostra os dele como botões). Medida pela
voz: dono disse não. 1050 testes, 71 cenários. Detalhes no apêndice da
auditoria.

**Ainda com o dono:** MFA da conta Supabase; plano pago; Lote B (M61).

## Onde paramos (03/11/2026, tarde) — O BANCO PAUSOU; MENSAGEM CERTA E TAREFA QUE O MANTÉM ACORDADO

**O que aconteceu:** o dono não entrava ("Sem conexão com a internet"). A
internet estava boa: o projeto do Supabase (plano FREE) foi **pausado por
falta de uso** e o endereço `lifiyldinefisedmkayz.supabase.co` sumiu do DNS
(NXDOMAIN no 8.8.8.8 e no 1.1.1.1). O dono restaurou no painel às 13h14; os
dados ficaram (contagem: 4 contas, 2 restaurantes, 42 documentos, 15
etiquetas). O **token de acesso continua inválido** — a M61 segue parada
(dá para aplicar pelo editor de SQL do painel, se o dono quiser).

**O que mudou (aprovado por ele):**
- `utils/conexao.js`: falha de rede pergunta ao PRÓPRIO endereço do app
  (`favicon.svg?conexao=<agora>`, HEAD, `no-store`, 5 s). Respondeu = "a
  internet deste aparelho está funcionando, mas o servidor do Aurum não
  respondeu"; não respondeu = "este aparelho está sem internet".
  `AuthRetryableFetchError` (502/503/504, projeto acordando) também conta.
  Usado no Login (entrar, esqueci, cadastro), NovaSenha, ConecteInternet
  ("Tentar de novo"), DuasEtapas, criar conta da equipe e Admin.
- `.github/workflows/manter-acordado.yml`: dia sim, dia não (08h17 Recife)
  chama `rpc/convite_valido` com a chave PÚBLICA — só lê, responde `false`.
  Falha de propósito se o banco não responder (o GitHub manda e-mail).
  ⚠️ Só MANTÉM acordado; projeto já pausado tem de ser restaurado no painel.
- Robô: `semInternet.pw.js` corta também o teste de internet nos cenários
  "sem internet" e ganhou 2 cenários de "servidor fora com internet boa".

- **Ramo principal do GitHub trocado de `gh-pages` (parado desde 15/06, o
  site já publica pelo deploy do `main`) para `main`** — com o ok do dono —,
  senão a tarefa agendada nunca rodava. Disparada uma vez: "Resposta do
  banco: false". Commit 9d44a78.

**Mais duas ideias da Suflex, aprovadas e APLICADAS (03/11, tarde):**
1. **Janela de impressão: só quantidade, medida e lote.** Saíram a data de
   manipulação (sai a da impressão; reimpressão, Entradas e Produção trazem
   as delas) e os campos Dias/Horas/Minutos (os `diasOverride`… continuam no
   estado, semeados pelo método, só não há campo). O método lista SÓ os
   cadastrados com prazo + aquele em que a janela abriu (`opcoesDeConservacao`;
   o Seco abre em ambiente sem prazo, "3 dias (sugestão)"); uma opção só, ou
   reimpressão, vira texto sem lista. "Val. original" fica só se ligado no
   modelo; se vier antes do prazo da casa, **a etiqueta sai com a data do
   fabricante, sem hora** (`montarCamposEtiqueta`: `validadeFinal`).
2. **1 minuto sem uso** (era 5; `OCIOSO_MS`, conferido de 5 em 5 s) e o
   OperadorContext conta `expiracoes` à parte do "Trocar". Na tela Imprimir a
   expiração recomeça a tela (nomes, sem busca/filtro, aba Etiquetar) e FECHA
   a janela aberta por ela (`abrirEtiquetas(itens, { daTelaImprimir,
   aoTerminar })`), nunca no meio do Bluetooth nem com "Saiu no papel?".
   Depois de a etiqueta sair: **"Continuar imprimindo, Maria?"** com 5 s
   (`ContinuarImprimindo` em QuemImprime.jsx); sem resposta ou "Trocar
   pessoa" → nomes. Aberta por Entradas/Produção, a janela fica e pede o
   nome, como antes.
- Robô: ajudante `continuarImprimindo(page)` em e2e/apoio.js — TODA
  impressão pela tela Imprimir com equipe agora termina nessa pergunta.
  1015 testes, 60 cenários.

## Onde paramos (03/11/2026) — LOTE 11 INTEIRO: MÉTODOS DE CONSERVAÇÃO + GRUPOS DA CASA (sem migração)

Ideia das fotos do Suflex que o dono mandou. Aprovado por ele: prazo em dias,
horas e minutos; vários métodos por item; horário na etiqueta por método;
"Ver etiqueta" dentro da ficha. Regra da hora: **"manter como hoje"** (prazo
em dias repete a hora da manipulação; nada de 23h59). Testes: **995** e
**55 cenários** do robô (parte 1: commit ec24ce9; parte 2: grupos, abaixo).

**Como ficou:**
- `utils/metodos.js` (puro, com o porquê de cada regra): o item tem
  `metodos: [{ id, armazenamento, estado, dias, horas, minutos, mostrarHora }]`.
  Item antigo não tem: `metodosDoProduto` deriva do `prazos` (id = id do
  armazenamento, o padrão primeiro). **O formato antigo continua gravado**:
  `espelhoDosMetodos` → `prazos` + valCongelado/valResfriado, com os DIAS do
  método sem estado de cada armazenamento (sem ele, o primeiro). Prazo só em
  horas vira **0** no espelho, de propósito (aparelho velho imprime sem
  validade em vez de uma mais longa);
- **estados** da casa (Pista fria, Pista quente, Descongelando) em
  `prefs.estadosConservacao`, cartão `CartaoEstados` em Administração →
  Etiqueta. O id nasce do nome e não muda ao renomear;
- **ficha** (`pages/etiquetas/Itens.jsx`): cartões por método (armazenamento,
  estado, dias/horas/minutos, chave "Mostrar horário na etiqueta", "Ver
  etiqueta", remover) + "Adicionar método". Repetido (mesmo armazenamento E
  estado) trava o Salvar. O primeiro cartão é o padrão do item;
- **prévia** `components/PreviaEtiquetaItem.jsx` usa o `EtiquetaLabel`
  (agora exportado do EtiquetaPrint), sem QR e sem responsável;
- **janela de impressão**: "Método de conservação" com `m:<id>` (método) ou
  `a:<armazenamento>` (outro armazenamento, sem prazo); Dias/Horas/Minutos
  valem JUNTOS (basta um preenchido); a memória do aparelho
  (`ultimoArmazenamento`) guarda o id do MÉTODO (`metodoInicial`);
- `montarCamposEtiqueta` ganhou `estadoNome`, `horasValidade`,
  `minutosValidade`, `validadeHora`, `mostrarHora`. Prazo com horas mostra a
  hora SEMPRE (a chave trava ligada);
- a linha da etiqueta impressa guarda `estado`, `estadoNome`, `metodoId`,
  `validadeHora` (só quando difere da hora) e `semHora` (no `dados` jsonb,
  sem migração; teto de 2 KB da M55). Impressas mostra a hora e o estado, e
  `statusEtiqueta(e, hoje, agora)` vence a de prazo em horas na hora dela;
- planilha: `aplicarPrazosDaPlanilha` (número igual ao baixado não mexe;
  diferente vai para o método que a coluna mostra);
- **defeito antigo corrigido junto:** no Estoque Seco, salvar a ficha mudava
  o padrão do item para "congelado" (o único prazo preenchido, que no Seco é
  a validade da embalagem FECHADA) e o pote aberto saía "CONGELADO 540
  dias". Agora o padrão do item é sempre o primeiro cartão, mesmo sem prazo,
  e `metodoInicial` abre no padrão sem método quando ele não tem método.

**Dependências (segurança):** o `npm audit` passou a acusar vite (launch-editor
e servidor de desenvolvimento) e zod (só no lint) — travaria o deploy. Vite
**8.1.6** (não o 8.3.x) e zod 4.6.7. ⚠️ Com o **Vite 8.3.4/8.3.5** o cenário
"Pro: entrada avulsa" falhou em 3 de 4 rodadas completas (o "3" digitado
some do campo, a pessoa já escolhida) e passou 30/30 sozinho; com 8.0.16 e
8.1.6, tudo verde em todas as rodadas. Corrida de tempo exposta pela versão
nova — investigar Entradas/useRascunho antes de subir o Vite. `npm audit fix`
solto também subiu o eslint-plugin-react-refresh e acusou o LeitorQR: atualizar
só o pacote com falha.

**Parte 2 — grupos da casa** (aprovado: "Sim, pode fazer"; botões em Meus
itens):
- `utils/grupos.js`: o item tem `grupos: [...]`, o PRIMEIRO é o principal e
  continua gravado em `categoria` (é o que o estoque e os aparelhos velhos
  leem). Item antigo: `gruposDoProduto` = [categoria]. Nomes em MAIÚSCULAS;
- a lista da casa (`categorias`) é a ORDEM: `ordemDosGrupos` (conta nova =
  biblioteca na ordem dela, igual a antes). Cabeçalhos das listas = grupo
  principal (item em dois grupos não aparece duas vezes);
- **Meus itens → "Organizar grupos"** (`components/OrganizarGrupos.jsx`):
  criar, renomear (troca nos itens também), ↑/↓, remover. Remover TRAVA se
  algum item ativo ficaria sem grupo; grava na hora;
- **ficha**: "Grupos" recolhido (resumo + "Escolher grupos"), pílulas com
  `aria-pressed`, "+ Novo grupo", "Grupo principal" quando há 2+. Pelo menos
  um grupo sempre;
- **Imprimir**: filtro "Grupo" por QUALQUER grupo do item (um cabeçalho só,
  o do grupo escolhido); a busca acha pelos grupos;
- **planilha**: coluna Grupo com vários separados por ";" (o primeiro é o
  principal); todos entram na lista da casa.

**Ideias que ficaram de fora (não pedidas):** grupos não aparecem como filtro
nas telas do estoque (Entradas, Saídas, Contagem usam só o principal).

**Depois, quando o token do Supabase voltar:** M61 → Lote 8 + resto do
Lote 10 (ver a seção de 15/10 abaixo).

Lembrar o dono: APK e Stripe.

---

## Onde paramos (15/10/2026) — AUDITORIA: LOTES 0 A 7, 9 E 10 (PARTE 1) PUBLICADOS

O plano está em `AUDITORIA_GERAL_2026-10-14.md` (seção "Andamento"). Feitos e
publicados, nesta ordem: Lote 1, Lote 0, Lote 7 (parte 1), Lote 3, Lote 2 e
Lote 4 (14/10), Lotes 5, 6, 9 e 10 parte 1 (15/10). Testes: **934** e **51 cenários** do robô.

**Lote 3 (navegação):** Imprimir na barra do Pro; o cabeçalho diz onde a
pessoa está; o nome no topo abre "Sua conta" (não sai mais direto).

**Lote 2 ("Quem está registrando?"):** os lançamentos usam a mesma pessoa que
entrou pelo nome para imprimir (`useQuemRegistra`, em OperadorContext). Com a
equipe vazia, o seletor antigo continua.

**Lote 4 (um lugar para cada coisa):**
- **Meus itens é o único editor** (`pages/etiquetas/Itens.jsx`), nos dois
  planos: partes Etiqueta / Estoque / Produção. Configurações → Produtos não
  existe mais;
- **"Só etiqueta"**: a regra mora em `utils/itens.js` (`controlaEstoque`,
  `ativoNoEstoque`). Item de abertura nasce só etiqueta (decisão do dono); no
  Seco nasce controlando. As telas de estoque filtram NA LEITURA;
- **planilha** dentro de Meus itens (`components/PlanilhaDeItens.jsx` +
  `utils/planilhaItens.js`), sai com os itens da conta;
- **Administração em 5 grupos** (A casa, Etiqueta, Equipe, Estoque, Conta),
  a MESMA nos dois planos: hub em `pages/Administracao.jsx`, grupos em
  `pages/AdministracaoGrupo.jsx`, regra de acesso em `store/acessosAdmin.js`.
  Cartões de estoque em `components/config/CartoesEstoque.jsx`, de conta em
  `components/config/CartoesConta.jsx`;
- `Configuracoes.jsx` e `etiquetas/Ajustes.jsx` foram APAGADOS.
  `/configuracoes?secao=` e `/ajustes` redirecionam (componente
  `DeConfiguracoes` no App.jsx);
- suporte remoto e "apagar todos os registros" agora só para a conta dona.

**Lote 5 (formulário de lançamento único):** as 7 telas de lançamento
terminam no pé fixo `components/lancamento/RodapeLancamento.jsx` (resumo +
botão, `sticky bottom-16` = altura da barra), com o − / + de
`components/lancamento/Passador.jsx` e o resumo de `utils/lancamento.js`
(sempre por unidade). Fechar turno pede confirmação se nada foi contado.
Apara/Perda sem os códigos (STG, V) e com perguntas de bancada.

**Lote 6 (Início por cozinha):** o Início mostra só o urgente; a lista
completa é a tela `pages/Estoque.jsx` (`/estoque`), cujos contadores filtram.
Recurso novo `metasDeEstoque` (Produção e Seco sim, Finalização não — D5): sem
ele, nada de "abaixo do mínimo", bolinha da barra ou mínimo/máximo
automático. A calculadora foi para a Produção.

**Lote 9 (demonstração como vitrine, D9):** `PRECOS_DEMO` (Custos com
valor), relatório de etiquetas montado no aparelho na demo, e a faixa do topo
(`components/FaixaTopo.jsx`) publica `--faixa-topo` para o cabeçalho grudar
abaixo dela.

**Lote 10, parte 1:** Nova senha, Pagamento, Novidades, Termos, Meus itens e
Impressas carregam sob demanda (primeira abertura 255 → 235 KB). O resto do
Lote 10 (só IndexedDB, Broadcast, retenção) vai com o Lote 8, depois da M61.

**⚠️ Armadilhas novas:**
- tela `lazy` renderizada FORA do `<Suspense>` das rotas (Termos, Nova senha,
  o Pagamento da tela de bloqueio) precisa do próprio `<Suspense>`;
- elemento `sticky` novo no topo da página precisa de
  `top: var(--faixa-topo, 0px)` (ou mais), senão some atrás da faixa da demo;
- a Finalização lê o catálogo DA PRODUÇÃO: tudo que GRAVA no catálogo a
  partir da Finalização (como o mínimo/máximo automático fazia) mexe na
  Produção. Conferir `metasDeEstoque` antes de gravar meta;
- no robô, `getByLabel('Quantidade contada de X')` agora casa também com os
  botões "Diminuir/Aumentar quantidade contada de X": usar
  `{ exact: true }` ou `getByRole('spinbutton', …)`;
- foto de página inteira mostra o pé fixo no meio da imagem (é onde a tela
  estava): não é defeito;
- **nunca** gravar com `setProdutos` uma lista filtrada por `ativoNoEstoque`:
  apagaria os itens só de etiqueta. O filtro é só para LER;
- a ficha do Pro grava `controlaEstoque` explícito. Sem isso, no Seco a regra
  do tipo de data diria "só etiqueta" para tudo;
- `cargo_rotulo` guarda o NOME do cargo no dia da criação e fica velho depois
  de uma troca. Mostrar o cargo pela coluna `cargo` (ver `rotuloDe` em
  CartaoContas);
- fotos de comparação: buildar **sem** `VITE_PIX_*` (a base foi tirada assim);
  o robô local, **com** `VITE_PIX_*`, como no CI.

**O ramo `etapa2-lote-b` (M61)** não mexe em Configurações nem em Ajustes, mas
mexe em Saidas, Validades, FecharTurno, BaixaEtiqueta, LerEtiquetas e
AppContext, que os Lotes 2, 4 e 5 também mudaram (Saidas e FecharTurno
ganharam o pé fixo no Lote 5). Antes de aplicar a M61:
merge do main no ramo, resolver os conflitos, rodar
`node scripts/conferir-m61.mjs`. O token do Supabase continua inválido.

**Próximos, quando o token do Supabase voltar:**
1. M61 (Lote B): merge do main no ramo `etapa2-lote-b`, conferir, aplicar.
2. Lote 8 junto com o resto do Lote 10 — dividir o AppContext atrás de
   `useApp` (a sincronização sai do React), lançamentos só no IndexedDB,
   tempo real por Broadcast e retenção das etiquetas (precisam de migração).


Lembrar o dono: APK e Stripe.

---

## Onde paramos (14/10/2026, fim) — LOTE 7 EM ANDAMENTO (peças padrão de tela)

**Peças criadas em `src/components/ui/`:** `Abas`, `Filtros`, `Chave`,
`Selo`, `Cartao` e `Vazio`. Cada uma tem teste pelo toque em
`components/__tests__/pecasPadrao.test.jsx`.

**Já aplicadas:**
- abas nas 9 telas;
- filtros nas 8 telas — Entradas e Saídas agora mostram só as categorias que
  têm item, como Etiquetas;
- as 6 chaves e a matriz de acessos dos cargos, que era uma chave local de
  40×20 px;
- `Selo` no Início.

O teste de acessibilidade agora abre a matriz de acessos de um cargo.

**Falta neste lote:** usar `Cartao` e `Vazio` nas telas. O plano era fazer
isso junto com o Lote 4 (reorganizar a Administração).

**Depois, pela ordem:** Lote 3 (Imprimir na barra do Pro + cabeçalho) →
Lote 2 → Lotes 4, 5 e 6.

---

## Onde paramos (14/10/2026, depois) — LOTE 0 DA AUDITORIA (rede de segurança)

O que entrou:
- **`e2e/apoio.js`** — use nos cenários novos: `entrarNaDemo`, `abrir`,
  `entrarComo`, `fecharJanelaDeImprimir` (pelo Esc), `saldoDe` (lê "Em
  estoque:" em Saídas) e `medirAcessibilidade`.
- **`e2e/fluxos.pw.js`** — 10 lançamentos.
- **`e2e/acessibilidade.pw.js`** — reprova toque < 44 px, contraste abaixo da
  WCAG e letra < 12 px, em todas as telas e nas janelas principais. Ignora
  `.etiqueta-label` (o papel) e `aria-hidden`, e desliga as animações antes
  de medir.
- **Testes de componente** em `src/components/__tests__/*.test.jsx`, com
  `// @vitest-environment jsdom` no topo. Os contextos são trocados por
  `vi.mock` + `vi.hoisted`.
  - ⚠️ No jsdom, `offsetParent` é sempre null: o `focaveis()` do Dialogo não
    acha botões, e o foco vai para o painel. Teste "o foco entra na janela",
    não "o primeiro botão".
- **Fotos de comparação** — `npm run fotos:base` antes de um lote visual,
  `npm run fotos` depois.
  - Configuração em `playwright.fotos.config.js`, testes em `e2e-fotos/`.
  - Fotos-base em `e2e-fotos/__fotos__` (gitignore). Relógio parado em
    14/10/2026 10:00.

O robô tem **34 cenários** e os testes são **881**.

⚠️ **Armadilha que aconteceu:** depois de `git switch` entre ramos, rode
`npm run build` antes do robô. Ele testa o `dist/`, e eu medi o build do ramo
da M61 achando que era o `main`.

⚠️ **O bloco do Pix só aparece no app publicado:** a chave Pix vem dos
segredos do GitHub. O robô local não via, e o deploy reprovou o botão
"copiar" (16 px). Para o robô local ver o mesmo que o deploy, monte assim:

```bash
VITE_PIX_CHAVE=robo@teste.invalid VITE_PIX_NOME="Robo Teste" VITE_PIX_CIDADE=Recife npm run build
```

**Lote B:** recebeu o merge do `main` (Lote 1), está testado e no GitHub. O
token continua inválido. Quando voltar:
1. `git merge etapa2-lote-b` no `main`.
2. `node scripts/conferir-m61.mjs`.
3. `rodar-migracao 61`.
4. Publicar.

---

## Onde paramos (14/10/2026) — AUDITORIA GERAL + LOTE 1 (correções rápidas)

**Auditoria geral** em `AUDITORIA_GERAL_2026-10-14.md` (no repo). Inclui:
- 11 defeitos (D1–D11);
- toque e contraste medidos no app rodando;
- 12 problemas de uso (U1–U12);
- a estrutura do código;
- plano de reestruturação em lotes 0–10, com a ordem sugerida e as decisões
  do dono.

**Pré-requisito:** publicar o Lote B (M61) antes de mexer no AppContext.

**Decisões do dono (14/10):**
- O nome é pedido só na hora de registrar ou imprimir (Lote 2).
- Conta nova do Pro vazia, com a biblioteca.
- Imprimir na barra do Pro (Lote 3).

**Antes da auditoria, no mesmo dia:**
- O QR e o "Dar entrada no estoque" apareciam no plano Etiquetas: dependiam
  de `historicoEtiquetas`, que vale nos dois planos.
- Agora exigem `produtoTem(produto, 'estoque')`.

**Lote 1 — aplicado e publicado:**

| Item | O que mudou |
|---|---|
| Números | `fmtNum` em pt-BR (vírgula, sem separador de milhar). |
| Nomes | `nomeProduto`/`nomeDestino` devolvem "Item apagado"/"Destino removido". |
| Demo | Os relatórios leem o catálogo, os locais e os destinos do seed. |
| Senha | Saiu o segundo "Minha senha" de Configurações. |
| Catálogo | `CAT.produtos = []` e categorias da biblioteca; `PRODUTOS_BASE`, `CATEGORIAS_BASE` e `resetarProdutos` saíram. |
| Sem itens | `components/SemItens.jsx` em Entradas e Saídas. |
| Datas e rótulos | AvisoVencimento com `hoje()`; ícone 'frigideira' no Fechar turno; `rotuloMotivo`. |
| Exigir responsável | A caixa só aparece com a equipe vazia. |
| Toque e leitura | Ver abaixo. |

**Toque e leitura:**
- regra global de 44 px em `index.css` para input/select;
- `text-[8..11px]` → `text-xs` em todo o `src`;
- chips, abas e períodos com `min-h-11`;
- chaves com alvo de 44 px (trilho dentro de um span);
- cores 700 nos cartões do Início, no Histórico e na Apara;
- PDF do Relatório fora do cabeçalho.

**Medido:** toques pequenos 243 → 0, contraste 46 → 0, letras < 12 px 170 → 0.

⚠️ **O medidor de toque e contraste foi um script temporário do robô,
apagado depois.** O código dele está nesta conversa (`e2e/_medir.pw.js`) e
pode ser recriado. Mede botões menores que 43,5 px, contraste WCAG (fundo
opaco mais próximo) e letras menores que 12 px.

---

## Onde paramos (13/10/2026) — "QUEM VAI IMPRIMIR?": NOME + SENHA DA EQUIPE (sem migração)

Pedido do dono, no jeito da Suflex. A tela Imprimir/Etiquetas (os dois planos)
começa pelos NOMES da equipe. A pessoa toca no nome, digita a senha de 4
números (se tiver) e só então busca o item. A etiqueta sai com o nome dela no
RESP.

Decisões dele (perguntas clicáveis, 11-13/10):
- A senha é OPCIONAL, de 4 números (ex.: dia e mês do aniversário).
- SÓ A CONTA DONA (diretoria) cria, troca ou tira a senha.
- A tela de nomes fica SEMPRE ligada.
- Volta aos nomes depois de 5 min sem uso.
- Os nomes são a lista `pessoas`, NÃO as contas de acesso: a conta pode ser de
  um posto ("Produção"), e o dono cadastra ali todo mundo que imprime.

Como ficou:
- `utils/senhaEquipe.js` (puro, com teste):
  - PBKDF2-SHA256 com 100 mil voltas e sal de 16 bytes. O teto e o piso das
    voltas protegem contra documento adulterado.
  - `conferirSenha` falha FECHADA.
  - Trava de 5 erros → 60 s, guardada no aparelho em `pe::travaSenhaEquipe`,
    fora do `pe::<rid>::` de propósito: sobrevive a sair da conta.
  - `assinaturaDaJanela` decide quem assina:

    | Regra | Quando | Quem assina |
    |---|---|---|
    | `manual` | equipe vazia | o seletor de sempre |
    | `livre` | etiqueta de teste | ninguém é exigido |
    | `original` | reimpressão (Impressas `reimpressao`/`codigo`, Histórico `assinaturaOriginal`) | quem assinou, sem senha |
    | `operador` | todo o resto | quem entrou; sem ninguém, os botões travam |

- Documento da conta `senhasEquipe` = `{ nome: { s, h, i } }`, em `GLOBAIS`:
  - NÃO é semeado (ausente = ninguém tem senha) e funciona pelo cache sem
    internet.
  - NÃO entra na cópia de segurança; a importação poda as senhas de quem saiu.
  - `removePessoa` apaga a senha; `addPessoa` limpa a senha que tenha sobrado
    de um nome igual.
  - A M56 não restringe essa chave: qualquer membro poderia regravá-la pelo
    banco. É o "limite honesto" — a senha barra o uso do nome no dia a dia,
    não é segurança forte.
- `store/OperadorContext.jsx`: quem está imprimindo vive SÓ na memória (nunca
  em `prefs` ou `_prefs_device`). Fica num contexto à parte para não
  re-renderizar as telas de `useApp`. O "sem uso" escuta `pointerdown`/
  `keydown` em captura, `visibilitychange` e um relógio de 15 s, e confere a
  expiração ANTES de renovar.
- `components/QuemImprime.jsx`: grade de nomes (cadeado em quem tem senha) e
  teclado grande que confere sozinho no 4º número.
  - A dica "1234" aparece SÓ na demonstração (Maria sem senha, João com 1234;
    o registro público fica em `data/demo.js`, travado por teste).
  - `FaixaOperador` mostra "Imprimindo como X · Trocar".
- `EtiquetaPrint`:
  - Com a equipe cadastrada e ninguém escolhido (aberta por Entradas ou
    Produção), a própria janela mostra "Quem vai imprimir?" e
    trava os dois botões.
  - O nome fica CONGELADO durante "Saiu no papel?" e o envio Bluetooth.
- `components/config/CartaoEquipe.jsx`: um cartão só, em Responsáveis
  (Etiquetas) e em Configurações → Acessos (Pro).
  - Cada nome mostra "com senha"/"sem senha", com Criar/Trocar senha
    (digitada duas vezes, `autoComplete="new-password"`), Tirar senha e
    Remover.

Também neste lote:
- `npm audit` acusou o `braces` (GHSA-vfj7-8cjw-p6xm, SEM versão corrigida,
  só de compilação, via Tailwind 3). Ele foi documentado em `IGNORAR_GHSA`.
- O `audit-check` passou a não deixar causa de nível médio segurar a cadeia.
- O `source-map-js` foi corrigido com `npm audit fix`.

Verificado: lint sem erro, 861 vitest, robô 20/20 — 6 testes novos:
- 5 em `e2e/senhaEquipe.pw.js`: nomes, senha errada → "Restam 4",
  reimpressão mantém Maria, 5 erros → espera, janela da Entrada pede o nome,
  o dono cria a senha, 5 min com relógio simulado;
- 1 em `semInternet.pw.js`: a senha confere sem internet e recarregar volta
  aos nomes.

As telas foram conferidas em tamanho de celular.

⚠️ O LOTE B DA 2ª ETAPA (M61) ESTÁ NO RAMO `etapa2-lote-b` (cópia no GitHub,
sem deploy), esperando o dono renovar o token do Supabase. Quando voltar:
1. `git rebase main` no ramo. Este arquivo vai conflitar: as duas seções
   entram aqui no topo, e é só manter as duas.
2. No helper `imprimirFrango` de `e2e/embalagemNaFinalizacao.pw.js`, tocar em
   "Maria" depois de abrir /etiquetas.
3. `node scripts/conferir-m61.mjs`, depois `rodar-migracao 61`.
4. Publicar.

---

## Onde paramos (01/10/2026) — 2ª ETAPA DA BAIXA PELA ETIQUETA, LOTE A (sem migração)

Decisões do dono (perguntas clicáveis, 01/10): a conferência na Finalização é
OPCIONAL, ligada pelo dono EM CADA FINALIZAÇÃO (Unidades e cozinhas, só a
diretoria); o estoque da Finalização continua contando NA SAÍDA da Produção;
a Finalização lendo embalagem que a Produção não lançou → DÁ ENTRADA NA HORA
(só com a chave ligada); lançou e não chegou → pendente + "Não chegou" vira
PERDA na Finalização (remessa de turno já fechado: só arquiva); imprimir pela
tela Etiquetas → PERGUNTA "Dar entrada" (marcado); contagem acerta os lotes
deixando o MAIS NOVO; "Descongelei" e "Devolver à Produção" ficam para depois.

**Lote A (publicado):**
- `lotes` calculado UMA vez no AppContext com as mesmas entradas do saldo
  (`entradasDoEstoque` = entradas + recebimentos + compras do Seco) e as
  CONTAGENS (`calcLotes(..., ajustes)`: no ts da contagem, o excesso sai dos
  lotes que vencem primeiro; empate de ts → entradas/saídas antes). Validades,
  Painel e Saídas leem do contexto. Corrige: Finalização e Seco sem lote
  nenhum; lote fantasma depois do Inventário.
- Saída MANUAL para uma Finalização grava `porValidade` por item
  (`partirPorValidade`, FEFO, só as partes com lote). `calcLotes` lê
  `porValidade` na entrada (recebimento) e na saída. Validades mostra "N itens
  têm parte do estoque sem validade conhecida".
- EtiquetaPrint: "Dar entrada no estoque" (Pro, cozinha com `entradas`, item do
  catálogo, não `origemRegistro`/reimpressão/teste); cópias × medida
  (`quantoSomaNaContagem`), sem medida pede o número; só o que SAIU no papel;
  toast com Desfazer (`addRegistro` agora devolve o registro).
- Erros antigos corrigidos: importar backup trocava os `prefs` da conta
  inteira (agora `setPrefs` mescla); apagar lançamento ainda na fila tira da
  fila (não ressuscita); recebimento só do banco (R7, resto velho do aparelho);
  `destinosDeSaida` tira Finalização arquivada e o destino Finalização fora da
  Produção; Histórico mostra o fechamento de turno; sugestões de mín/máx da
  Finalização usam o consumo do turno; câmera só relança o mesmo QR depois de
  sair do quadro (`novoFiltroDeLeitura`); "4 un" na medida de item em unidade
  conta 4; turno só desconta perda de origem 'estoque' e grava a linha de item
  que teve movimento.
- Demo: as entregas para a Finalização são saídas da Produção (`demo_sf*`, com
  validade) e o ramo demo monta os recebimentos pela mesma ponte; locais da
  demo passam por `locaisPadrao` (a Produção oferece a Finalização).
- ⚠️ NÃO feito, de propósito: carimbar a hora de CHEGADA da saída que sobe
  atrasada — no caso comum (entregue antes do fechamento) contaria duas vezes.
  O Fechar Turno já avisa "sobra maior que o disponível".
- Robô novo `e2e/validadeFinalizacao.pw.js`; 836 testes + 14 do robô.

**Lote B (próximo, M61):** posse da embalagem na Finalização (Perda/Usado lá
descontam do estoque dela), "Receber" no servidor (`receber_etiqueta`: confere
a remessa pelo QR / liga à saída manual / dá entrada), conferência por
Finalização com "A conferir" no topo do Fechar Turno e "Não chegou". Achados
da revisão adversarial a respeitar: NÃO mudar a assinatura de
`baixar_etiqueta` (cria sobrecarga → PGRST203); gatilho por
`etiqueta_baixas.registro_id`, não por `dados.baixaId`; vínculo com saída
manual em coluna própria (nunca apagar a saída ao desfazer o vínculo);
absorver a saída da Produção que sobe depois de um "Dar entrada"; desfazer na
Finalização nunca mexe no contador da Produção; reconferir idempotência depois
do `for update`; chave guardada num mapa na RAIZ do documento `estoques`
(`salvarEstoque` apaga campo desconhecido do item); motivos novos tratados
nos dois caminhos (direto e fila).

## Onde paramos (30/09/2026, noite) — BAIXA PELA ETIQUETA (M59, só Pro)

Decidido com o dono por perguntas clicáveis (30/09). **Um código por LOTE**
(o Bluetooth manda `PRINT 1,N`): a linha da etiqueta tem `copias`, e o banco
conta `baixadas` ("embalagem 2 de 5"). Potes de validade diferente nunca
dividem código. Palavra nas telas: **embalagem**.

- **M59**: `etiquetas.baixadas`; `etiqueta_baixas` (log, idempotência,
  desfazer); `baixar_etiqueta(p_baixa, p_etiqueta, p_acao, p_potes,
  p_registro_id, p_dados, p_ts)` — atômica (`for update`), idempotente pelo id
  da baixa, o ITEM/VALIDADE/COZINHA do lançamento vêm da etiqueta (o tipo do
  registro sai de `etiquetas.cozinha`); `desfazer_baixa` (24 h); gatilho em
  `registros`: apagar pelo Histórico devolve a embalagem, restaurar tira de
  novo. Conferida em transação desfeita (14 casos).
- **QR = endereço do pote** `HTTPS://APP.AURUMCOZINHA.COM.BR/Q/<ID>`
  (maiúsculas → modo alfanumérico, versão 3, 29 módulos). Etiqueta antiga
  ("L: id") ainda é lida. Código de 8 letras IMPRESSO embaixo do QR
  (`codigoLegivel`, "K3F9-X2AB"); a busca tolera O/0 e I/L/1.
- **Bluetooth**: o QR vai como BITMAP (`bitmapDoQR`, 4 pontos/módulo,
  124 pontos = 15,5 mm) no canto direito do rodapé; o texto do rodapé
  estreita (`larguraRodape`). A prévia do celular pinta o bitmap dos bytes.
  Computador: SVG a 0,5 mm/módulo + código; corpo aperta com QR e ≥ 5 linhas.
- **Só no Pro, ligado por padrão** (`qrLigado = guardaHistorico &&
  incluirQR !== false`). Reimpressão MANTÉM o código (`item.codigo`, não cria
  linha). Entrada/Produção/Histórico mandam `origemRegistro`: a janela avisa
  se a validade da etiqueta divergir da do estoque ("Voltar à data do
  estoque").
- **Telas**: `/ler` e `/q/:codigo` (LerEtiquetas: câmera contínua — nativa
  ou jsQR sob demanda —, código digitado, MODO RÁPIDO com Desfazer);
  `BaixaEtiqueta` (a folha): Produção/Seco = Saída (destino) / Perda
  (motivo) / Usado; Finalização = Perda / Usado. **Usado só marca** (a
  produção ainda desconta pela receita — o dono vai reformular). Vencida na
  Saída pede confirmação e sugere Perda. Sem medida: pergunta (unid = 1).
  Validades troca "Marcar consumida/Descartada" por "Dar baixa" e ganha o
  botão "Ler etiquetas"; Etiquetas (Pro) também. Inventário conta até N
  embalagens por código.
- **Estoque**: `calcLotes` abate primeiro o lote da VALIDADE do item (saída
  e perda levam `validade`); sem lote igual, FEFO.
- **Robô novo** `e2e/baixaEtiqueta.pw.js` (imprime com QR, lê o código, saída,
  desfazer, sem baixa dupla, código alheio). 806 testes + 13 do robô.
- **2ª etapa (pendente, decisão do dono):** entrada pelo QR na cozinha que
  recebe (liga/desliga pelo administrador) e a validade chegando à
  Finalização pelos recebimentos.
- **Pedir ao dono:** imprimir no papel pelo Bluetooth e ler com o celular
  (tamanho do QR, código legível, rodapé com endereço em 2 linhas).

## Onde paramos (30/09/2026, tarde) — PREÇO NOVO E IMPRESSORA PARCELADA (M60)

Decisões do dono (perguntas clicáveis, 30/09): **Etiquetas R$ 149,90/mês**
(semestral R$ 854,43; anual R$ 1.618,92; unidade R$ 49,97). A impressora
deixou de ser CEDIDA no anual por contrato e passou a ser **VENDIDA em
parcelas no 1º ano, no mesmo Pix**: mensal 12 × R$ 60, semestral 2 × R$ 290,
anual 1 × R$ 560 (o desconto dela é esse, NÃO o do plano). Quitada, é do
cliente e a cobrança volta a ser só o sistema. Cancelou antes: o saldo é
cobrado conforme o contrato. Cada impressora a mais (inclusive de unidade)
paga a mesma tabela. Os 2 clientes do Etiquetas não tinham contrato,
desconto nem pagamento ativo — passaram ao preço novo sem efeito colateral.

- **M60 `impressoras_vendidas`** (uma linha por impressora; sem policy, só
  RPC): `minhas_impressoras()` (cliente), `impressoras_admin`,
  `adicionar_impressora` (recusa forma diferente da que já está em
  pagamento), `pagar_parcela_impressora` (avança 1 de cada em pagamento),
  `corrigir_parcelas_impressora`, `cobrar_saldo_impressora` (vira cobrança à
  parte M54), `remover_impressora`. Conferida no banco em transação desfeita.
- **App**: `IMPRESSORA_PARCELADA`, `parcelaDasImpressoras`,
  `saldoDaImpressora` em utils/assinatura.js; `useMinhasImpressoras`
  (components/). Planos e pagamento TRAVA a forma de pagamento na da
  impressora, soma a parcela no Pix e mostra "Sistema / Impressora parcela
  n de N / Total"; seção "Impressora de etiquetas" com a tabela e o pedido
  (`tipoPedido: 'impressora'`). Painel: seção Impressoras no cartão (vender,
  corrigir parcelas, cobrar o saldo, remover), caixa "inclui a parcela da
  impressora" no Registrar pagamento, atalho "Vender a impressora" no pedido.
- **Termos 1.3** (vigência 30/09/2026): impressora vendida em parcelas;
  saíram comodato, "uma por grupo econômico" e devolução; cl. 7 diz garantia
  legal e do fabricante; cl. 10 cobra o saldo da impressora.
- **Pendente nesta leva:** contrato Word e material comercial com os preços
  novos. Depois: a BAIXA PELA ETIQUETA (M59 já no banco, sem uso ainda; o
  pedaço do QR está em scratchpad/qr-etiquetas.patch).

## Onde paramos (30/09/2026) — PRESENÇA NO PAINEL (M58)

Publicado. 769 testes + 11 do robô. Migrações até a **58**.

- **M58 `presenca`**: uma linha por usuário (não cresce com o uso), sem
  policy; `marcar_presenca(p_aparelho)` (freio de 45 s, ignora a conta da
  Aurum) e `presenca_dos_restaurantes()` (só super-admin: `agora` = sinal nos
  últimos 5 min, `quem` = nomes, `ultimo`). Conferida no banco em transação
  desfeita.
- **App**: `lib/presenca.js` dá sinal ao abrir, a cada 2 min com a tela
  visível e ao voltar (foco/internet). Modo suporte, demonstração e
  super-admin não dão sinal (`semPresenca` no AppContext).
- **Painel**: bolinha verde/cinza ao lado do nome, "em uso agora (nomes)" ou
  "visto há X" na linha de baixo, ficha "Em uso agora (N)" que filtra a
  lista; relê a cada minuto. Texto em `utils/painel.js → situacaoPresenca`.
- **Fora do repositório (28/09)**: vídeo de divulgação v2 (38 s, sem som) em
  `Downloads/Videos do sistema` e apresentação comercial (pptx/docx/pdf) em
  `Downloads/Material comercial Aurum Etiquetas`.

## Onde paramos (28/09/2026, noite) — LOTES A, B, C e D DA ANÁLISE APLICADOS (M56, M57)

Tudo publicado, deploy verde. 756 testes + 11 do robô. Migrações até a **57**.

- **B — segurança:** M56 `pode_na_conta(cap)` no banco (mesma regra de
  utils/permissoes.js → pode): as policies de `documentos` exigem "gerenciar
  itens" para produtos/categorias/fichas de toda cozinha; as rotinas
  automáticas que gravam o catálogo (mín/máx automático, migrações antigas)
  só rodam em aparelho de quem pode (`podeCatalogoRef`). Funções `contas` e
  `restaurante`: CORS só dos endereços do app; senha da equipe ≥ 8; conta
  bloqueada/vencida não cria nem troca senha. Stripe (AINDA NÃO PUBLICADO):
  só `payment_status === 'paid'`, boleto via async_payment_succeeded, valor
  mínimo (segredo STRIPE_VALOR_MINIMO_CENTAVOS), eventos repetidos ignorados
  (tabela `stripe_eventos`). Fila offline e erros guardados carimbam o
  usuário (a auditoria de outra pessoa espera ela voltar). Conferido: sem
  segredo no bundle, sem SQL dinâmico com texto do usuário, sem SSRF.
- **C — leveza:** M57 `usuarios_de_todos_restaurantes()` (painel sem N+1) +
  carimbo/índice em `etiquetas`; o Etiquetas baixa só o que mudou (IndexedDB,
  chave `etq:<rid>:<cozinha>`, conferência pelo número de linhas da janela);
  o documento legado de impressas só é lido quando muda (`_legado::`);
  `rodadaSync` refaz a leitura quando o aparelho volta de > 2 min fora ou a
  internet volta; `acompanharBrutos` mantém Relatório/Financeiro/Balanço
  vivos; `outboxSet` apaga caches refazíveis e avisa 'fila-cheia'; Impressas
  mostra 7 dias + "Ver dias anteriores"; precache sem xlsx/Admin/icon-*
  (3,0 → 1,8 MB), logo 374 → 20 KB.
- **A — visual/acessibilidade:** nenhum emoji na interface (teste
  `visual2809` reprova); ícones novos em Icons.jsx (olho, check, fechar,
  relogio, info, atualizar, editar, celular, loja, semInternet); 67 campos
  ganharam aria-label (teste reprova campo sem nome); 44 px na janela de
  imprimir (+/−, campos em 16 px), categorias, filtros; contraste (branco no
  vermelho, red-700, orange-800); aviso de vencimento à esquerda; `Esqueleto`
  enquanto `nuvemCarregada` é false; `plural()` em utils/formatters;
  "Cozinha Pro" no painel; aria-pressed/radiogroup.
- **D — uso no Pro:** perda na unidade do item; "descartada" → oferece
  perda preenchida (state para /aparas); ResponsavelSelect cadastra na hora;
  "Não saiu" orienta; utils/suporte.js `linkSuporte`; Ajuda leva tela e
  versão; Inventário com busca e "Todos"; botões Registrar dizem o que falta;
  encurtar teste no painel confirma.

**Ficou para depois (G):** dividir o AppContext em contextos menores
(renderização) e trocar o tempo real por Broadcast; retenção (pg_cron) das
etiquetas antigas; plural nas mensagens internas do painel.

## Onde paramos (28/09/2026) — SECO COM ETIQUETA, PRO RÁPIDO (M53), DESCONTO E COBRANÇA À PARTE (M54), TRAVA DE GRAVAÇÃO (M55), ANÁLISE COMPLETA

Tudo publicado, deploy verde. 723 testes + 11 do robô. Migrações até a **55**.

- **27/09:** 30 proteínas cadastradas na conta do cliente Polo Central/Beer
  (plano Etiquetas) direto no banco, só acrescentando (sem ler os 6 itens que
  existiam); CNPJ formatado na etiqueta (TSPL e computador); "Planos e
  pagamento" reúne plano, unidade nova (pedido com CNPJ), contas a mais (sem
  cobrança, a Aurum libera) e o Pro; painel com "+ Unidade para um cliente".
- **Estoque Seco imprime etiqueta de ABERTURA** (`armazenamentoNaEtiqueta`,
  `etiquetaDeAbertura` em RECURSOS_MODULO; ambiente como padrão). Era a única
  coisa do Etiquetas que o Pro não fazia. Robô imprime no Seco e no Pro.
- **M53 — só o que mudou:** `registros.atualizado_em` (gatilho,
  clock_timestamp) + índice; o aparelho guarda os lançamentos no IndexedDB
  (lib/registrosLocais.js) e pede só o que mudou, com 10 min de folga,
  apagadas inclusive (utils/registrosDelta.js). Conferência pelo NÚMERO de
  lançamentos vivos (count head); não bateu → baixa tudo, pela CHAVE
  (`buscarTodasPorId`, nunca `range` — linha apagada no meio pularia outra).
  O Sair apaga o IndexedDB; modo suporte não guarda. Medido: 20 mil
  lançamentos gravam em 0,13 s e leem em 0,09 s.
- **M54 — desconto combinado** (reais por mês ou %, motivo, data opcional;
  `restaurantes.desconto_*`, `definir_desconto`, só super-admin): o cliente vê
  o preço cheio riscado e o Pix sai com ele; contrato parcelado não usa.
  **Cobrança à parte** (`cobrancas_avulsas`, lançar/baixar no painel, cliente
  vê em Planos e pagamento com Pix próprio e "Já paguei"). Ao criar/reativar
  unidade de quem pagou semestral/anual, o painel SUGERE meses restantes ×
  adicional × desconto do período pago (`cobrancaDaUnidade`). Arredondamento
  do meio centavo corrigido em `r2`.
- **M55 — trava de gravação:** registrar_etiquetas/registrar_impressoes/
  mudar_status_etiqueta só gravam para conta liberada OU etiqueta impressa
  até o último vencimento +1 dia (`_pode_gravar_etiqueta`, sem grant);
  teto 5.000/24 h por conta; etiqueta ≤ 2 KB. Antes, conta recém-cadastrada
  (sem liberação) enchia o banco grátis e travava TODOS.
- Correções da análise: contagem por QR converte a medida para a unidade do
  produto (`quantoSomaNaContagem`); aviso invisível do "recuperar senha";
  atalhos de cadastro do Pro vão para /itens; bloqueio diz "Sua assinatura
  venceu" para quem pagou.
- **Duas etapas:** o dono JÁ cadastrou o código (1 fator verificado em 28/09).

### Análise completa (4 revisores, 51 achados) — o que ficou para decidir
Relatório entregue ao dono no chat. Principais pendentes:
- **Segurança:** cozinheiro altera prazos do catálogo pela API (policies de
  `documentos` não olham a matriz de acessos) — criar `pode(cap)` no banco;
  webhook do Stripe libera boleto não pago (antes de ligar o Stripe); senha
  da equipe com 6 caracteres (subir para 8); auditoria da fila offline assina
  com quem entrar depois; conta bloqueada ainda cria contas de equipe.
- **Desempenho:** aparelho que dorme perde o tempo real até reabrir (rodar o
  incremental ao voltar); cache por tipo e fila no mesmo localStorage (5 MB);
  Relatório/Financeiro/Balanço usam a cópia da abertura; Etiquetas baixa a
  janela de 120 dias a cada abertura (mesmo desenho da M53); troca de cozinha
  rebaixa tudo e o documento legado de impressas; tempo real por
  postgres_changes não escala (Broadcast); contexto único de 60 valores.
- **Design/acessibilidade ("sem cara de IA"):** emojis na interface (botão
  Imprimir, Pagamento, Login…), toques < 44 px no modal de impressão,
  dourado sobre vermelho, erros do login em cores fracas, aviso de
  vencimento flutuante cobrindo botões, vencimento em 11 px no modal,
  botões feitos à mão, sem estado de carregamento, travessões e "(s)".
- **Produto:** perda aceita unidade diferente sem converter; "Cadastrar
  equipe" dentro da janela de imprimir não leva a lugar nenhum; descartada
  em Validades não vira perda; WhatsApp do suporte citado sem link; Ajuda não
  envia tela/versão; telas de registro do Pro com botão no topo; Inventário
  sem busca; Impressas desenha 120 dias de uma vez.

**Pendentes do dono:** plano Pro do Supabase (US$ 25) + região São Paulo
(projeto novo — ver o passo a passo entregue em 28/09); vídeo de
demonstração (ffmpeg não está instalado; roteiro a combinar); APK e Stripe.

## Onde paramos (24/09/2026, tarde) — ETIQUETAS EM LINHAS (M49), ERROS NO PAINEL (M50), DUAS ETAPAS (M51), REVISÃO (M52)

Tudo publicado. 691 testes + 9 do robô. Migrações até a **52**, todas no banco.

- **Etiquetas impressas em linhas (M49)** — pedido do dono ("deixar mais
  leve"). A lista de impressas de cada cozinha era UM documento regravado
  inteiro a cada etiqueta (até 1,5 MB; ~1,5 GB/mês por cliente com 2
  aparelhos). Agora: tabela `etiquetas` (PK restaurante_id+id, `cozinha`,
  `dados` jsonb ≤ 8 KB), só policy de LEITURA; escrita por
  `registrar_etiquetas` (≤ 400 por chamada, idempotente pelo id),
  `mudar_status_etiqueta`, `apagar_impressao` (marca `apagada_em`, ⚠️ nunca
  DELETE: o aviso de DELETE do tempo real não passa pela RLS). O app busca só a
  janela (`janelaDaLista`: impressas 120 dias, vencidas 30) e assina
  INSERT/UPDATE. Fila offline: kinds `etiquetas` e `etiquetaStatus`. O
  documento antigo FICA (só leitura): o que um aparelho velho gravar nele é
  absorvido — mas ⚠️ só o id que o banco NÃO tem de jeito nenhum (consulta
  `.in('id', …)` sem filtro de apagada; senão a apagada voltava).
- **Erros dos aparelhos no painel (M50)** — `erros_app` (só o super-admin
  lê), `registrar_erro` (30/h por pessoa, soma repetido em 10 min, limpa > 60
  dias). App: `lib/relatarErro.js` (tela/js/promessa/fila; ruído de rede fora;
  guarda 10 sem internet), cartão `ErrosDosAparelhos` no Admin. (Sentry pago
  foi recusado pelo dono.)
- **Duas etapas no super-admin (M51, APLICADA)** — `sou_super_admin()` exige
  `aal2` no token; a função `restaurante` (v7) confere o mesmo. App: tela
  `DuasEtapas` (1ª vez: QR do aplicativo autenticador) ANTES de qualquer tela
  do super-admin; `nivelLogin` 'aal1'|'aal2'|'sem-rede'|null ('sem-rede' =
  não deu para ler → "Conecte à internet"). **O dono ainda NÃO cadastrou o
  código** (0 fatores verificados em 24/09): na próxima abertura do painel
  aparece o QR. ⚠️ **Perdeu o celular do autenticador?** Supabase → Authentication
  → Users → a conta dele → apagar o fator (MFA); na próxima entrada o app
  mostra um QR novo. Recuperar senha pelo e-mail NÃO serve para o
  super-admin (M35 exige perfil + CNPJ).
- **Revisão com verificação adversarial (workflow, 26 agentes)** — 7 defeitos
  confirmados, todos corrigidos (M52 + app):
  - ⚠️ "Sair" sem internet não apagava a sessão (o `signOut` do Supabase fala
    com o servidor ANTES de apagar e desiste sem apagar): a conta voltava
    sozinha com o Wi-Fi. Agora `sairDoSupabase()` apaga a sessão local em ≤ 3 s
    (`_removeSession` + as chaves de `storageKey`). Robô cobre.
  - entrada que terminava depois do "Sair" repunha a conta → `geracaoRef`.
  - token válido sem internet: a busca do perfil insiste 1+2+4 s (postgrest
    `retry` padrão em GET) → com cópia, abre em 4 s.
  - apagar de novo descontava o relatório de novo → `apagar_impressao`
    devolve 0 para a já apagada.
  - mudar situação/apagar etiqueta ainda na fila se perdia → a situação vai no
    item da fila; `etiquetaAindaSubindo` faz Impressas esperar.
  - id de 8 caracteres único no HISTÓRICO: o contador de `gerarLoteId` fica em
    `pe::_seqLote` (começa sorteado) e a linha que já saiu de todas as telas
    (> 180 dias e vencida > 30) cede o lugar no `registrar_etiquetas`.
  - unidade arquivada: a conta presa fica na cozinha DELA (antes caía na
    principal) e o cartão "Equipe por unidade" continua aparecendo.
  - diretoria nunca presa: `alterar_cargo` solta ao promover; soltar a
    diretoria é aceito; relatório/impressão ignoram a trava dela.
  - Ficou como está (limitação conhecida): ligar a "lista própria" de uma
    unidade só chega ao aparelho sempre aceso quando a tela volta ou o app
    reabre (o toast do painel avisa).

**Pendentes (decisão do dono):** plano Pro do Supabase (US$ 25/mês — backup
diário, sem pausa; recomendado no 1º pagante); mudar a região para São Paulo
(projeto novo em sa-east-1, migrar 52 migrações + dados + usuários + funções +
segredos, trocar os segredos do GitHub, refazer SMTP — todos entram de novo;
melhor antes de ter clientes); APK e Stripe.

## Onde paramos (24/09/2026, madrugada) — SEM INTERNET 72 h, LOGIN AO DESBLOQUEAR, JANELA DE IMPRIMIR, UNIDADES FASE 2 (M47/M48), 1.000 LINHAS

Tudo publicado e com o deploy verde (robô incluso). 666 testes + 8 do robô.
Migrações até a **48**.

- **Uso sem internet (M47 + utils/semInternet.js)** — pedido do dono. Ao medir
  apareceram 3 defeitos que atingiam quem PAGA: (1) abrir sem internet dava
  "Cadastro incompleto" (busca do perfil falhava → "sem restaurante"); (2)
  token vencido + sem internet: o Supabase insiste ~2×30 s e responde "sem
  sessão" → LOGIN; (3) ⚠️ **o aviso INITIAL_SESSION sem sessão era tratado como
  logout** (onAuthStateChange): APAGAVA o cache e mandava ao login — é o
  "fechou o celular um pouco, tem que logar de novo" que o dono relatou
  (Wi-Fi voltando no desbloqueio). Agora: só SIGNED_OUT é logout; cada leitura
  boa da assinatura guarda cópia da sessão em `pe::_sessao::ultima` (3 partes:
  some no "Sair") e mede o relógio contra `hora_do_servidor()` (M47); sem
  internet abre com a cópia por até 72 h, nunca além do vencimento (comparado
  com a hora corrigida `agoraConfiavel`) e desconfia de relógio que volta
  (`pe::_relogio`, 2 partes, fica no aparelho); com cópia abre em 4 s, sem
  cópia a tela "Conecte à internet" sai em 12 s; "Tentar de novo" responde em
  ≤ 10 s; reconfere a cada 15 min / 'online' / volta à tela (e o pagamento
  registrado libera sem fechar o app). A sessão guardada do Supabase é lida
  por `supabase.auth.storageKey`. Robô: e2e/semInternet.pw.js monta sessão de
  token vencido e corta só o banco (page.route) — 4 cenários.
- **Janela de imprimir**: rodapé `sticky -bottom-4` dentro do Dialogo 'rolo'
  com o resumo ("REFRIGERADO · vence … · 1 etiqueta"; âmbar se sem vencimento)
  e os botões/pergunta. Conferido em 375×812.
- **Unidades fase 2 (M48)**: `perfis.unidade_fixa/unidade_id` + GATILHO
  `trg_unidade_da_conta` (perfis_upd_v4 deixa cada um editar o próprio perfil —
  sem a trava o cozinheiro se soltaria); `definir_unidade_da_conta` (só
  diretoria, não prende diretoria); `registrar_impressoes` grava a unidade da
  conta presa; `relatorio_etiquetas` filtra. App: `unidadeFixa` e
  `estoquesPermitidos` no AppContext, `bloqueioDaFixa` trava a etiqueta até
  conhecer a unidade (e com unidade arquivada). Cartão "Equipe por unidade"
  (Ajustes do Etiquetas e Estoques do Pro). **Catálogo por unidade**:
  `unidades.catalogo_proprio`, `definir_catalogo_da_unidade` (super-admin, no
  painel "lista própria") COPIA 'produtos/categorias/fichas' (+ seco::) para
  '<cozinha da unidade>::…' / 'seco#<sufixo>::…'; o app lê pela
  `baseDoCatalogo` (kc usa `catalogoRef`; `baseCatalogo` nas deps da
  hidratação); balanço lê a base de cada cozinha. Banco conferido em transação
  desfeita (m48-conferir.mjs no scratchpad da sessão).
- ⚠️ **LIMITE DE 1.000 LINHAS** (max_rows do projeto, conferido): a abertura do
  Pro baixava os registros numa consulta só (conta com >1.000 lançamentos
  recebia pedaço — saldo errado sem aviso) e a CÓPIA DO CLIENTE antes de apagar
  a conta também. Agora em páginas (`lib/paginar.js`, ordem por id). Qualquer
  leitura nova que possa passar de 1.000 linhas tem de usar `buscarTodas`.

**Análise "engenharia de software" pedida pelo dono (foto com API Gateway,
Services, Databases, Cache, Load Balancer, Monitoring, Logging, Security):**
respondida no chat. Fatos medidos: plano **FREE** do Supabase, região
**us-east-1** (~150 ms de Recife), banco 14 MB, 2 contas, RLS em 17/17 tabelas,
senha mín. 8, MFA TOTP liberado mas não exigido, HIBP e captcha desligados.
**Gargalo nº 1 de escala: a lista de Impressas como UM documento** (0,6–1,5 MB
depois de um mês) regravado a cada etiqueta e reenviado pelo tempo real aos
outros aparelhos — estoura o tráfego do plano grátis com poucos clientes.
Recomendado: levar para linhas (estender etiquetas_impressoes), plano Pro do
Supabase no 1º pagante (backup diário), erros no painel, MFA no super-admin.

**Pendente de confirmação do dono:** ele escreveu duas vezes "Janela de
imprimir com o botão sempre visível" — perguntei se a segunda era
"Responsável escolhido com um toque".

---

## Onde paramos (23/09/2026, noite) — IMPRESSAS COM 2 APARELHOS, BUSCA, MAIS USADOS, IMPRESSORA À VISTA, ROBÔ

O dono aprovou do roteiro: a correção das Impressas, impressora à vista,
busca sem acento, mais usados no topo e o robô. Tudo publicado, um commit por
parte (`e2bc81b`, `e7a637e`, `f5c9de2`, `e8b9881`). 625 testes + robô.

- **Impressas com vários aparelhos** (`utils/impressasSync.js`): cada aparelho
  guarda as SUAS mudanças não confirmadas em `pe::<rid>::_pend::<chave>`
  (novas/alteradas em `up`, apagadas em `rm`). No conflito da M8, a lista do
  servidor recebe as pendências por cima e é regravada (até 3 vezes), SEM o
  toast "refaça". Tempo real e hidratação também põem as pendências por cima.
  A fila offline das impressas vai marcada `_comPendencias` e o replay
  (`regravarImpressas` no flush) LÊ o servidor, junta e grava na versão dele
  — antes gravava por cima com -1 e apagava o que outro aparelho imprimiu.
  Item de fila de antes desta versão cai em `unirImpressas` (junta sem
  apagar). Etiqueta apagada pela dona (M44) não ressuscita. Teste com servidor
  versionado simulado e dois aparelhos (`impressasSync.test.js`).
  De quebra: resposta de conflito que chega depois de trocar de cozinha não vai
  para a tela da cozinha nova (`chaveDe()` em persistCatalogo).
  ⚠️ `salvarDocNuvem` chama a si mesma por `salvarDocRef` (função nomeada
  recursiva dentro do useCallback fez o lint do React Compiler parar de
  analisar o AppProvider — sumiram avisos que deviam existir).
- **Busca** (`utils/busca.js`, `casaBusca`): sem acento, sem maiúscula, cada
  palavra em qualquer ordem. Em todas as telas de busca dos dois planos; há
  teste que reprova se alguma voltar a `toLowerCase().includes`.
- **Mais usados** (`maisUsados` em utils/etiquetas.js): 8 itens mais
  etiquetados em 14 dias NESTA cozinha, ordem alfabética, some ao buscar/filtrar.
- **Impressora à vista** (`components/Impressora.jsx`): faixa de status na
  tela Etiquetar (só Android — `caminhosDeImpressao().direto`; tenta a
  reconexão silenciosa ao abrir) e cartão "Sua impressora" na aba Impressora:
  trocar (desconectar + seletor no mesmo toque), etiqueta de TESTE (marca
  `teste: true`; `aoImprimir` filtra — não entra em relatório, Impressas nem
  prefs; não pergunta "foi impressa?"), e "Copiar diagnóstico"
  (`utils/diagnostico.js`, com a versão do app carimbada no build:
  `import.meta.env.VITE_VERSAO_APP` em vite.config.js, e o último travamento
  guardado pela BarreiraDeErro). `impressoraBLE.js` avisa quem se inscreve
  (`aoMudarConexao`/`versaoDaConexao`, usado com useSyncExternalStore).
  `erroEmPortugues` mudou para utils/erros.js.
- **Robô** (`e2e/telas.pw.js`, `playwright.config.js`, `npm run robo`): abre o
  build no navegador, entra na DEMONSTRAÇÃO dos dois planos (o Pro pergunta
  "Onde você vai trabalhar?" primeiro), visita 8 + 26 telas navegando por
  `history.pushState` (a sessão demo vive só na memória — `goto` a perderia),
  imprime pelo computador e confere Impressas e a busca. Roda no deploy depois
  do build. Local usa o Edge (`channel: 'msedge'`); no CI, o Chromium do
  Playwright. Provado plantando um throw no Balanço: reprovou em /balanco.
  Rota nova no App.jsx → acrescentar na lista do robô.

**Pergunta do dono, em aberto (esperando decisão):** travar o app sem internet
para cliente vencido. Hoje, sem ler a linha do restaurante, `statusAssinatura`
devolve 'indeterminado' e DEIXA ENTRAR (regra de 03/09: consulta que falha não
tira acesso) — então um vencido com o Wi-Fi desligado segue imprimindo (o banco
recusa as gravações, mas a etiqueta por Bluetooth não passa pelo banco).
Recomendação dada: NÃO exigir internet para tudo (Wi-Fi de cozinha cai no
meio do serviço); limitar o uso offline a uma janela (ex.: 72 h desde a última
confirmação da assinatura pela internet), nunca além da data de vencimento já
conhecida, e desconfiar de relógio que volta para trás.

---

## Onde paramos (23/09/2026, tarde) — REVISÃO DAS UNIDADES + ROTEIRO DE EVOLUÇÕES

Pedido: "confira se está funcionando perfeitamente e depois faça uma análise
das próximas evoluções". A revisão por agentes morreu DUAS vezes no limite de
sessão (29 agentes em paralelo esgotam a cota) — só 2 terminaram. O resto foi
revisado à mão. **Lição: neste plano, workflow com poucos agentes (≤ 4), ou
revisão direta.** Commits `e353daf` e `33fdd97`, publicados. 585 testes, lint 0
erros, build ok.

**Banco (M46), troca de unidade, etiqueta, relatório e telas: sem defeito.**
Os defeitos eram quase todos de COBRANÇA — o número não batia entre as telas:
- arquivar/reativar unidade não mexia na parcela do contrato (só a criação
  oferecia) → `oferecerAjusteParcela` nos três caminhos (Admin.jsx);
- "Registrar contrato parcelado" vinha com o preço sem as unidades → vem com
  `mensalComUnidades`, e a confirmação avisa quando há unidades;
- a fila do painel mostrava o preço da tabela → usa `valorCobranca`, a mesma
  conta do "Registrar pagamento" e do QR (parcela, unidades, juros);
- a troca de plano no painel diz o mês com as unidades;
- Pagamento chama `recarregarUnidades()` ao abrir (a lista do aparelho só se
  atualizava na troca de conta ou ao voltar à tela — PC aberto o dia todo
  cobrava sem a unidade criada de manhã);
- Ajustes (Etiquetas) "Sua conta": parcela do contrato, ou plano + unidades;
- CEP da unidade extra saía "50000000" no papel → `formatarCEP` (00000-000);
  o da principal continua exatamente como o dono digitou;
- Balanço com várias unidades: a coluna tem a cozinha E a unidade.

**Dois defeitos ANTIGOS achados no caminho (não eram das unidades):**
- ⚠️ **Fila offline enchia o localStorage.** Cada etiqueta impressa sem
  internet enfileirava uma cópia INTEIRA da lista de impressas (passa de 1 MB
  com o uso); poucas etiquetas enchiam a cota e a fila parava de gravar
  QUALQUER coisa, em silêncio (lançamentos e linhas do relatório). Agora
  `comItemNovo` (utils/outbox.js) guarda só a última cópia de cada documento
  — o replay já gravava por cima com versão -1, então o resultado é o mesmo.
- **Reimpressão trocava o responsável lembrado** do aparelho pelo de quem
  assinou a etiqueta original, e as NOVAS seguintes saíam assinadas por ele.

### ⚠️ DEFEITO CONFIRMADO E NÃO CORRIGIDO (esperando o dono): Impressas com 2 aparelhos

`etiquetasImpressas` é UM documento por cozinha, regravado inteiro a cada
etiqueta, com controle de versão (M8). O tempo real atualiza a versão, mas
**nada rebusca os documentos quando o tablet volta do descanso** (o canal
reconecta sem repor o que perdeu). Tablet A dorme → B imprime → A acorda e
imprime → CONFLITO → `aplicarServidor` SUBSTITUI a lista de A pela do servidor:
a etiqueta de A some da aba Impressas (e da Validades do Pro) e aparece "Outro
aparelho alterou este catálogo. Refaça sua alteração" → a pessoa reimprime →
pote com etiqueta em dobro e contada 2× no relatório. Correção proposta: no
conflito DESTA chave, juntar por id (servidor + as NOVAS deste aparelho,
guardadas num ref até a gravação dar certo — para não ressuscitar etiqueta
apagada pela M44), regravar com a versão nova, sem toast; e no replay offline
buscar e juntar antes de gravar por cima. Estrutural, depois: levar a lista
para linhas no banco (estender `etiquetas_impressoes` da M43).

### Roteiro entregue ao dono (ele escolhe por onde seguir)

AGORA: (1) Impressas com 2 aparelhos, acima; (2) erro de tela chegando na Aurum
— a `BarreiraDeErro` só grava no localStorage do cliente; tabela + RPC com
limite e lista no painel (o "Sentry grátis"), com versão do app e itens mortos
da fila; (3) impressora à vista: etiqueta de teste que não conta no relatório,
"trocar impressora", "copiar diagnóstico", status na tela de etiquetar
(`nomeImpressora()` existe e nenhuma tela usa); (4) busca sem acento e por
palavras (só a biblioteca usa `semAcento`); (5) janela de imprimir com botão
fixo no rodapé + resumo do que sai, +/− com 44 px; (6) robô que abre a
demonstração dos dois planos a cada publicação (hoje nenhum teste abre tela).
PRÓXIMO: mais usados no topo; kits por tipo de cozinha + adicionar vários da
biblioteca; "imprimir só desta vez" item fora da lista; Pix confirmado sozinho
(Asaas/Mercado Pago/Efí); verificação em 2 etapas na conta super-admin;
responsável em botões com "desde 07:12". DEPOIS: piloto do Pro numa cozinha
real; unidades fase 2 (equipe por unidade, catálogo por unidade, unidade vira
conta); Controlados; iPhone via Bluefy; dividir Admin/AppContext aos poucos;
baixar só os registros do estoque aberto.

---

## Onde paramos (23/09/2026) — UNIDADES: VÁRIOS CNPJs NA MESMA CONTA (M46)

Pedido do dono: um grupo usar a mesma conta para outro restaurante/CNPJ, nos
DOIS planos, sem perder nada ao subir/descer de plano, com adicional e com o
painel pronto. Decisões dele (22/09): **só a Aurum cria unidade** (painel);
adicional = **1/3 do plano por unidade extra, por mês** (Etiquetas R$ 93,30,
Pro R$ 133,00); equipe vê todas as unidades por enquanto; impressora do
contrato = **uma por grupo**; itens continuam **compartilhados**.

**Modelo (ler antes de mexer):**
- UNIDADE = estabelecimento (nome, CNPJ, endereço) → o que sai na etiqueta e
  separa o relatório. COZINHA = o que o app chama de estoque; cada uma é de
  uma unidade.
- ⚠️ A UNIDADE PRINCIPAL É A PRÓPRIA CONTA (id `null`), fora da tabela: nome e
  CNPJ de `restaurantes`, endereço de `prefs.estabelecimento`. A tabela
  `unidades` guarda só as EXTRAS → nenhuma conta antiga precisou migrar.
- Cada extra nasce com a sua Produção (`unidades.cozinha` = 'producao#xxxx'),
  SINTETIZADA por `listarEstoques(doc, unidades)` como as raízes — não é gravada
  no documento `estoques` (o suporte não pode gravá-lo, M22). Cozinhas extras
  de uma unidade ficam no documento com `unidade: <id>`.
- `utils/unidades.js` (puro, testado): `dadosDaEtiqueta` é O lugar que decide
  nome/CNPJ/endereço impressos; `cozinhaDeEtiquetas` é o módulo do plano
  Etiquetas (preserva a correção do 'seco' guardado → 'producao').

**Banco (M46, aplicada e conferida numa transação desfeita):** tabela
`unidades` (RLS só leitura: própria conta + super-admin); `criar_unidade`,
`editar_unidade`, `arquivar_unidade` (super-admin); `editar_endereco_unidade`
(só diretoria, só da própria conta); CNPJ único NO SISTEMA INTEIRO por
gatilhos em `restaurantes` e `unidades` (errcode 23505 — o cadastro público já
traduz); `etiquetas_impressoes.unidade_id`; `registrar_impressoes` só aceita
unidade da própria conta; `relatorio_etiquetas` devolve `unidade_id` (foi
apagada e recriada — grant refeito com sonda). Função `restaurante` v6 confere
CNPJ de unidade antes de criar conta.

**App (os dois planos):** etiqueta e janela de impressão ("Imprimindo pela
unidade"); cabeçalho "Unidade: X"; seletor agrupado (Pro) / seletor de unidade
no selo do topo (Etiquetas, só com 2+); trocar de unidade pede confirmação;
"Estoques da conta" → "Unidades e cozinhas" (o campo de texto livre saiu — ele
mostrava "[object Object]"; nome antigo vira aviso "parar de usar"); cartão
Unidades na Administração do Etiquetas; Dados do estabelecimento editam a
unidade do aparelho; relatório de etiquetas e Balanço com filtro por unidade;
cópia de dados inclui as unidades.

**Cobrança:** `precoPlano(plano, produto, extras=0)`; QR do cliente soma as
extras ATIVAS; painel com seção Unidades (criar/editar/arquivar, selo "N
unidades" e "unidade a confirmar"), valor sugerido e receita estimada com as
extras; conta com contrato parcelado → oferta de somar o adicional na parcela.

**Textos:** Termos cl. 2 (ainda 1.2) com unidades adicionais; contrato
"(revisado).docx" ganhou o § 4º da cláusula 5ª (backup do antes no scratchpad).

**NÃO feito (fica para quando ele pedir):** prender conta da equipe a uma
unidade; catálogo separado por unidade; separar uma unidade em conta própria.
**Não visto no navegador** — exige conta real com unidade; roteiro de teste
entregue ao dono. 570 testes.

---

## Onde paramos (15/09/2026) — TESTE LIVRE E O ETIQUETAS COMO RECORTE DO PRO

**Regra do dono, que vale para todo código novo:** o plano Etiquetas é um
RECORTE do Pro. Tudo que existe no Etiquetas tem de existir e funcionar no
completo, porque é ali que o cliente chega quando sobe de plano — e os dados
já são os mesmos (mesmas chaves, módulo `producao` raiz).

- **Painel, teste grátis:** além de 7/14/30, campo "dias" + **Liberar** (1 a
  365, a partir de hoje, substitui o prazo); "encerrar" virou **Zerar teste**,
  com confirmação que diz se o cliente perde o acesso na hora (sem assinatura
  nem cortesia → volta a "aguardando"). "Emprestar o outro plano" ganhou o
  mesmo campo. Linha de situação: "Em teste até…" / "O teste acabou em…".
- **Paridade conferida e corrigida:**
  - `/impressas` NÃO existia no Pro (reimprimir com datas originais, totais,
    apagar da M44, porta do relatório). Agora: rota no ramo completo
    (`temRecurso(modulo,'etiquetas') && can('verImpressas')`) + cartão
    "Etiquetas impressas" no hub Registrar, ao lado de Etiquetas.
  - Cargos: o Pro tinha só a tabela Cozinha/Gerência; o Etiquetas já tinha
    cargos inventados e exceção por conta (`CartaoCargos`). Configurações do
    Pro agora usa o MESMO `CartaoCargos` (mesmas chaves — nada se perde).
    Perda aceita: a tabela antiga anotava cada mudança na auditoria; o cartão não.
  - Já estavam OK no Pro: /itens, /relatorio-etiquetas (cartão na
    Administração), pergunta "Etiqueta foi impressa?" e registro no relatório
    (componente único), Trocar minha senha (Configurações), Assinatura/pagar
    (Administração), faixa de atraso e de teste (acima das duas árvores),
    armazenamentos, etiqueta, responsáveis, contas, suporte remoto, backup.
- **Teste novo trava a regra:** toda rota do ramo Etiquetas (menos `/`, `*` e
  `/ajustes`, que no Pro são Início/Configurações/Administração) tem de existir
  no ramo Pro, e o cartão do Registrar tem as mesmas travas. 537 testes.

---

## Onde paramos (10/09/2026, fim da noite) — RELATÓRIO DE ETIQUETAS (M43)

Pedido do dono: "o proprietário analisar os dias passados — mês passado,
por semana e por dia". **Feito e no ar**, migração 43 aplicada e conferida.

- **Banco (M43):** tabela `etiquetas_impressoes` (uma linha por impressão,
  RLS ligada e ZERO policy) + `registrar_impressoes(jsonb)` (id gerado no
  aparelho → `on conflict do nothing`, reenvio da fila não conta em dobro;
  soma no contador da M42 só o que entrou) + `relatorio_etiquetas(de, ate,
  p_restaurante)` (devolve agrupado; `p_restaurante` só vale para o
  super-admin). Recuperou o que estava nas listas `…etiquetasImpressas`
  (11 linhas / 14 etiquetas da Aurum Serviços). Conferido como usuário comum
  numa transação desfeita: 3 → reenvio 0 → relatório 17 → pedir o vizinho
  devolve o próprio → contador 23→26.
- **App:** `EtiquetaPrint.aoImprimir` NÃO chama mais `contar_etiquetas_impressas`
  (contaria em dobro — há teste que trava isso); chama `registrarImpressoes`
  do AppContext, que entra na FILA OFFLINE (kind `'impressao'`). O dia é o
  do APARELHO, nunca o `now()` do banco (UTC). A função velha continua no
  banco por causa dos apps congelados no endereço antigo.
- **Tela** `/relatorio-etiquetas` (pages/RelatorioEtiquetas.jsx, nos DOIS
  planos): este mês / mês passado / 30 dias / datas; total com % contra o
  período anterior (mês contra mês, trecho contra o mesmo trecho), média,
  pico, reimpressões, por dia, por semana (seg–dom), top itens, por
  responsável, planilha e PDF. Porta: botão no topo da aba Impressas
  (plano Etiquetas) e cartão na Administração (completo).
- **Permissão nova** `verRelatorioEtiquetas` — cozinha DESLIGADA, gerência
  ligada; o dono decide na matriz. É trava de TELA (o dado não é segredo na
  casa; a aba Impressas já mostra item e responsável).
- Reimpressão: `Impressas.reimprimir` manda `reimpressao: true`.
- Contas puras em `utils/relatorioEtiquetas.js`, com teste próprio.
  517 testes, lint 0 erros, build ok. Tela NÃO vista no navegador: a
  demonstração pede nome/contato antes de abrir e a conta real pede senha.

**Senha da conta aberta pelo painel — MUDOU no mesmo dia, a pedido do dono.**
Antes: senha aleatória que ninguém via + link de "escolher senha" por e-mail.
Agora (função `restaurante` versão 4, publicada em 10/09): a senha continua
SORTEADA (12 caracteres sem letra ambígua, `senhaInicial()`), mas volta na
resposta e o painel mostra UMA vez, com "Copiar acesso"; **nenhum e-mail sai**.
O dono entra na conta, deixa pronta e entrega. O cliente troca a senha em
**Administração → Trocar minha senha** (`components/config/CartaoMinhaSenha.jsx`,
novo, só para a conta dona; também em Configurações no plano completo) — antes
não existia troca de senha dentro do app, só pelo link de recuperação.
Se o painel ainda estiver com a função antiga (sem `senha` na resposta), ele
cai no link por e-mail, como era. O botão "nova senha" do cartão do
restaurante continua mandando link por e-mail (não foi mexido — perguntar
antes de trocar por "sortear senha nova", porque isso dá à Aurum o poder de
entrar em qualquer conta de cliente sem ele saber).
Perda aceita: o link provava que o e-mail existia; agora conferir o e-mail
com o cliente na entrega.

**Trocar o e-mail da conta dona pelo painel (10/09, função `restaurante` v5).**
Botão "trocar e-mail" na linha da conta diretoria, no cartão do restaurante;
e-mail digitado DUAS vezes + confirmação com "de/para"; nenhum e-mail sai.
Ação `acao: 'email'` na função: só `cargo = diretoria`, nunca a conta da
Aurum (a trava da função compara o E-MAIL — trocar o dela trancaria o
painel), recusa `@contas.aurum.app` e e-mail já usado. Login, recuperação
(`recuperacao_permitida`, M35) e a lista do painel (`usuarios_do_restaurante`,
M9) leem `auth.users` na hora — mudam sozinhos. A única cópia,
`onboarding.contato_email`, é atualizada junto. Fica no livro da M39 À MÃO
(`tabela = 'auth.users'`, "Conta de acesso" no painel) — o gatilho de lá não
alcança `auth.users`. Não testado ponta a ponta (mexeria numa conta real);
conferido 401 sem login.

**Publicação, para não haver dúvida:** `git push` na `main` dispara o
"Deploy GitHub Pages", que publica em `app.aurumcozinha.com.br` (~1 a 2 min).
Conferido em 10/09 procurando os textos novos DENTRO do bundle no ar. Funções
do servidor vão por `node scripts/publicar-funcao.mjs <nome>`; migrações por
`rodar-migracao.mjs` — as duas direto no Supabase, sem passar pelo git.

**DEFEITO: o computador contava etiqueta que não saiu (10/09, achado pelo dono).**
"Imprimir pelo computador" chamava `aoImprimir` ANTES de `window.print()` —
fechar a janela sem imprimir já contava. O navegador não diz se a pessoa
imprimiu ou cancelou (`print()` e `afterprint` são iguais nos dois casos),
então agora o app PERGUNTA "Etiqueta foi impressa?" — Sim / Não, texto do dono,
sem frase de apoio embaixo (só nesse caminho; o
Bluetooth não pergunta). "Sim" conta E fecha a janela (é o toque em Fechar de
antes — ele pediu cuidado para não virar passo a mais); "Não" deixa
aberto; fechar sem responder não conta. A pergunta guarda o `etiquetaState`
que a gerou (`perguntaPara`), então some sozinha no próximo pedido.
⚠️ O `useState` dela mora ANTES do `if (!etiquetaState) return null` — o lint
pegou a primeira versão depois do retorno.
**M44 `apagar_impressao`** — só `meu_cargo() = 'diretoria'` (conferido NO
BANCO; gerência testada e recusada). Acha a linha por `impressaoId` (novo
campo gravado em cada item da lista de Impressas, o MESMO id da linha do
relatório), ou pelo lote (linhas recuperadas pela M43 = md5), ou por
dia+hora+item (o que foi impresso entre a M43 e esta correção). Tira CÓPIAS
(pelo navegador com QR, 5 itens da lista = 1 linha de 5), e o contador da M42
desce junto. Botão "Apagar" na aba Impressas só para a conta dona; apaga do
banco PRIMEIRO e da lista depois. O relatório diz onde fica o botão.
Conferido como dono numa transação desfeita: 1 → 2 → sem vínculo 1 →
contador 23→27→23. 522 testes.

**Pagamento e Termos (10/09, pedido do dono).**
- "Sua conta" (Administração do Etiquetas) ganhou **"Ver planos e pagar"**
  fixo — antes a tela de Assinatura só aparecia na faixa do teste, nos 3
  últimos dias e no bloqueio. No MODO SUPORTE ele não aparece (a sessão é do
  super-admin, "isento"); para ver como o cliente, entrar com a senha dele.
- Pagamento: "Como funciona" não promete mais "14 dias de teste" (acabou na
  M41); a situação diz "Aguardando liberação" / "Conta cortesia" / "Acesso
  vencido" em vez de cair em "Conta administrativa".
- `fmtPreco` (utils/assinatura.js): o preço saía "R$ 279.9/mês" no cadastro,
  na Administração e no painel. Usar SEMPRE ele para mostrar preço.
- **Termos 1.2** (vigência 10/09/2026): teste liberado pela contratada (cl.
  3); Cozinha Pro em pré-lançamento (cl. 2); trocar a senha inicial (cl. 6);
  conta aberta pela Aurum com senha que ela conhece + troca de e-mail a
  pedido (cl. 8 e exceções na 14); responsáveis e registro de impressões nos
  dados tratados (cl. 12). Aceite só é gravado no cadastro — sem novo aceite.
- **Ficou para o dono decidir:** a cl. 14 promete que o acesso do suporte
  fica no "Histórico de mudanças do próprio contratante", e essa tela NÃO
  existe no plano Etiquetas (o registro existe no banco). E a data da
  CVS 3/2026 na "Base normativa" segue sem conferência.
- **Termos 1.2 — complemento no MESMO dia (a pedido dele, sem mudar a versão):**
  a Aurum passou a fechar PLANO ANUAL POR CONTRATO ASSINADO (Word em
  Downloads: "Contrato Modelo Aurum - Assinatura Anual com Impressora
  (revisado).docx"), com impressora MDK-022 em comodato (vira do cliente após
  12 meses pagos), fidelidade, multa de 20% das parcelas restantes, devolução
  ou R$ 600 pela impressora, uma impressora por GRUPO econômico. Os Termos
  agora dizem: contrato assinado prevalece (cl. 2); atraso em parcela = 2% +
  1% a.m. dia a dia + IPCA, cobráveis na parcela seguinte pelo QR Code (cl.
  2); impressora cedida — desgaste, sem assistência (cl. 7); e a cl. 10
  deixou de prometer "sair sem multa" quando há contrato com prazo mínimo.
- **ENCARGOS DE ATRASO — FEITO (M45, 10/09, "pode construir como achar melhor"):**
  - `restaurantes.parcela_contrato` (numeric, null = sem contrato): o super-admin
    marca no cartão ("marcar contrato"), `definir_parcela_contrato`. A parcela é
    CONGELADA na conta (cl. 5ª § 3º) — não segue o preço da tabela.
  - ⚠️ **10 DIAS DE TOLERÂNCIA** para quem tem contrato (cl. 7ª): o app cortava
    no 1º dia para todo mundo. `statusAssinatura` ganhou o tipo `'atraso'`
    (ok:true, `diasAtraso`, `suspendeEm`) com faixa vermelha no topo, e
    `restaurante_pode_escrever` libera pelo MESMO critério — paridade
    `TOLERANCIA_CONTRATO_DIAS = 10` ↔ `interval '10 days'` (teste trava).
  - Tabela `encargos` (RLS sem policy), UM pendente por conta (índice único
    parcial). `lancar_encargo` — o BANCO calcula: 2% da parcela + 1%/30 por dia,
    dia de RECIFE; IPCA fora de propósito. `quitar_encargo` / `dispensar_encargo`;
    tudo no livro da M39 à mão (tabela 'encargos'). Pago é toque EXPLÍCITO (não
    gatilho): no "Registrar pagamento" uma caixa "inclui o encargo" (marcada
    quando há pendente) soma o valor e dá baixa junto.
  - Cliente: `meu_encargo_pendente()` SEM parâmetro (lê meu_restaurante_id) —
    não mistura contas. Pagamento mostra "Parcela do contrato" no lugar dos
    planos, os encargos separados, e o QR com parcela + encargo.
  - Painel: selo "🟠 Atraso (Nd)", item "atraso" na fila (depois de feedback),
    conta em "vencidos", prévia com "Lançar na próxima cobrança".
  - Conferido no banco (transação desfeita): 5 dias → escreve, 12 → não;
    lançou 5,60 + 0,47 = 6,07; 2º lançamento recusado; dono não lança; cliente
    vê 6,07 e, após a baixa, nada. 535 testes.
  - **11/09 — o dono se confundiu com a tela**: a 1ª versão era uma linha cinza
    "Sem contrato parcelado · marcar contrato" no meio dos botões de pagamento.
    Virou SEÇÃO PRÓPRIA "Contrato anual" no cartão (acima de Financeiro), com
    três estados que se explicam: sem contrato (frase do que muda + "📄
    Registrar contrato assinado"), editando ("Valor da parcela mensal"),
    ativo ("Contrato ativo — R$ X/mês" + situação em uma linha + "Alterar
    parcela" / "Encerrar contrato"). Juros em quadro multa/juros/total com
    "Cobrar R$ X na próxima parcela". No PAINEL a palavra é "juros de atraso";
    na tela do cliente segue "encargos" (é a do contrato). Encerrar contrato
    com juros pendentes é recusado.
  - ⚠️ A seção se chama "Contrato anual PARCELADO" e diz que o à vista NÃO se
    registra ali (basta o pagamento anual): registrar um à vista daria, no fim
    do ano, tolerância e juros sobre uma parcela que ele nunca teve.
- **Indique e ganhe (10/09, pedido dele):** bloco no pé da tela de Pagamento
  com "Indicar pelo WhatsApp". A indicação viaja DENTRO da mensagem: o link
  leva o indicado ao WhatsApp da Aurum já dizendo "Fui indicado por <nome do
  restaurante>" — sem código, sem tabela. O mês grátis é lançado À MÃO no
  painel ("Liberar dias de acesso", `ativar_assinatura`, soma a partir do
  vencimento) quando o indicado paga a 1ª vez. Regras na cl. 2 dos Termos
  (1 por estabelecimento; não vale mesmo grupo nem ex-cliente; 30 dias ou
  dispensa da parcela seguinte; não vira dinheiro). Some sem nome de
  restaurante (super-admin/demo).
- **Contrato revisado:** o dono editou o Word (título "Sistema Aurum", impressora
  R$ 600, assinaturas simplificadas). Em cima da versão DELE entraram, sem
  regenerar: § 2º/§ 3º na cl. 2 (uma impressora por grupo econômico + declaração
  sob pena de pagar os R$ 600), frase dos encargos pelo QR Code na cl. 6, o fecho
  que tinha sido cortado, a linha de assinatura do cliente no Anexo I (tinha
  sumido) e o bloco de assinaturas preso numa página. Script em scratchpad
  (revisar_contrato.py) acha tudo pelo TEXTO.

**Sentry: o dono adiou em 10/09 ("é pago") — não lembrar até ele voltar ao assunto.**

---

## Onde paramos (10/09/2026, noite) — O APP INSTALADO ESTAVA CONGELADO EM 31/08

### ⚠️ A ARMADILHA DO DOMÍNIO PRÓPRIO — todo aparelho instalado antes de 31/08, 11h

O dono viu na Administração "Mudar para o Aurum Cozinha Pro — R$ 500/mês —
Quero o plano completo" e "Aurum Etiquetas — R$ 270/mês". Nada disso existe no
código desde `cfde9a5` (31/08, 13h31). O site no ar estava certo — conferido
baixando o bundle de app.aurumcozinha.com.br, que já tem "Quero saber quando
abrir". O app INSTALADO é que estava parado numa versão anterior.

Por quê: ele foi instalado pelo endereço antigo
(`atiliorod-jpg.github.io/aurum-cozinha-pro/`). Desde `4ee1eab` (31/08, 11h14)
o GitHub Pages responde esse endereço com **301** para o domínio novo — o
`sw.js` inclusive. E o navegador **recusa atualizar um service worker cuja
busca é redirecionada**. O worker antigo segue servindo o app antigo do cache,
para sempre, e nenhum código novo chega lá para consertar.

Conserto: SÓ NO APARELHO — desinstalar o app e instalar de novo por
`app.aurumcozinha.com.br`. Não há conserto por código: nada no endereço antigo
pode ser servido sem redirecionar. ⚠️ Vale para os tablets e celulares dele
instalados antes de 31/08 — e para qualquer piloto que tenha instalado cedo.
⚠️ Se o domínio mudar de novo, isso se repete. Antes de trocar, publicar no
endereço velho um `sw.js` que se desregistra, e só depois redirecionar.

### A letra do computador virou padrão no celular
O dono imprimiu, aprovou e pediu para tirar a opção. `usaBitmap =
mostrarDireto`; a chave `letraDoComputador` saiu do padrão e o interruptor saiu
da Administração. A queda para a fonte interna (sem canvas) continua.

### Impressão pelo computador: o rodapé parou de cortar, a letra seguia fraca
A dose anterior (`-webkit-text-stroke: 0.06mm`) era quase nada: o contorno é
metade para dentro, metade para fora — 0,03 mm por lado, um quarto de ponto.
Agora: `text-shadow: 0.125mm 0 0` (a "segunda batida" do TSPL, 1 ponto à
direita) + contorno de 0,1 mm; no rodapé, contorno de 0,05 mm. E o rodapé
(CNPJ, endereço, cidade) estava com peso 400 — passou a 700. ⚠️ Falta o papel.

A driver tem `OutputDensity` (LEVEL0–15, está em LEVEL8), mas com
`PrinterSetting = ON` ("usar configuração da impressora") essa densidade é
ignorada. Mexer nisso é configuração do Windows do dono — oferecido, não feito.

⚠️ **REVERTIDO NO MESMO DIA.** O dono imprimiu e achou que ficou TUDO em
negrito — pediu para voltar exatamente ao anterior (contorno de 0,06 mm, rodapé
em peso normal). A margem de 1,5 mm, que acabou com o corte do rodapé, ficou.
A nota em `index.css` registra a recusa: **não engrossar a letra do computador
sem ele pedir**. Se voltar a incomodar, a alavanca é a densidade da driver.

---

## Onde paramos (10/09/2026, tarde) — A RODADA DE TESTES DO BITMAP

Pedido: testar as últimas atualizações. O workflow de 10 agentes MORREU no
limite semanal de uso sem entregar nada; dois deixaram probes órfãs na raiz
(`_probe_*.test.js`) — a do bitmap estava completa e foi rodada à mão antes de
ser apagada. Resultado: 493 testes (eram 481), lint 0 erros, build ok.

### ⚠️ Oito defeitos no caminho "letra do computador", todos corrigidos

A opção nasce DESLIGADA, então nenhum chegou a cliente — mas o primeiro
apareceria na primeira etiqueta cheia de quem ligasse para testar.

1. **Etiqueta cheia + nome longo estourava o rodapé** (folga 1,1 → -1,9 mm). A
   escalada tinha perdido o degrau "nome volta a uma linha": com UM bitmap, a
   altura vinha dele e não de `linhasNome`. Agora vão DOIS desenhos
   (`nomeBitmaps = {1, 2}`, de `bitmapsDoNome`) e `bitmapDoNivel` escolhe por
   nível. Medido depois, com canvas real: cabe, com 2,4 mm.
2. **A letra encolhia até 1,5 mm** em palavra única comprida. Piso de 2,4 mm
   (`PISO_PX`, o mínimo que o próprio app já mediu no papel); abaixo disso
   corta com ".", como a fonte interna sempre fez.
3. **Palavra maior que a caixa era desenhada além da borda** (561 pontos numa
   caixa de 440), sem ".". Agora TODA linha que não cabe é encurtada.
4. **Espaço duplo, TAB ou espaço inquebrável ganhavam um "." espúrio**
   ("FILE  MIGNON."). O espaço é normalizado antes de tudo.
5. **A prévia lia os DADOS do BITMAP como texto.** Pixels cujos bytes formavam
   uma quebra de linha seguida de "BAR ..." desenhavam uma tarja fantasma; com
   "PRINT", a prévia ficava vazia. `interpretarTSPL` agora pula os dados pelo
   tamanho declarado — exatamente como a impressora faz.
6. **Bitmap com tamanho que não bate com os dados** (ou altura ausente, que
   virava NaN nas coordenadas) era aceito. ⚠️ No papel isso é grave: o firmware
   lê bytesPorLinha × altura bytes e comeria os comandos seguintes como pixel.
   `bitmapValido` recusa, e o nome volta à fonte interna.
7. **Um teste passava por acidente.** "O resto fica na mesma posição" usava um
   bitmap FALSO de 32 pontos — a altura da fonte interna. O real mede 39, e
   tudo abaixo do nome desce 7 pontos, de propósito. O teste agora prova que
   desce EXATAMENTE a diferença; o comentário de `montarEtiqueta` que dizia
   "nada abaixo se desloca" também mentia e foi corrigido.

8. **O nome perdia o fim mesmo cabendo.** Já estava na primeira versão do nome
   em imagem; apareceu na captura de tela desta rodada. "Cabe?" comparava a
   largura do nome numa linha só com "largura × linhas", esquecendo a sobra
   que a quebra por palavra deixa no fim de cada linha: saía "BACALHAU
   DESSALGADO / DESFIADO PARA BOLINHO DA C.", enquanto a fonte interna (opção
   desligada) mostrava o nome inteiro. Agora "cabe" é o nome JÁ QUEBRADO:
   encolhe até caber inteiro e só corta no piso. O mesmo nome sai inteiro a
   3,0 mm. ⚠️ Com medida ao lado (caixa de 316 pontos), nome longo corta nos
   DOIS modos — o bitmap ainda mostra um pouco mais que a fonte interna.

⚠️ A tela passou a MEDIR com os bitmaps (`desenhos` em EtiquetaPrint.jsx).
Antes media sem, e avisaria "cabe" sobre etiqueta que o papel entregava
estourada.

### O que foi conferido e estava certo
- Divisão da suíte em quatro: 0 testes perdidos, 0 duplicados (diff de
  títulos contra o arquivo antigo, recuperado do git).
- Ordem dos hooks em EtiquetaPrint: todos antes do `return null` de render; o
  componente é montado incondicionalmente em App.jsx, então isso importa.
- Memo dos contextos: AppContext 72 chaves = 72 dependências; AuthContext só
  tem `erroNaURL` fora, que é constante de módulo.
- `totaisImpressos` e `podarEtiquetas` certos em UTC-3 e UTC, com virada de mês
  e de ano. ⚠️ O Node no Windows ignora `TZ=` com nome de fuso — só `UTC` pegou.

### Técnica que vale guardar
Canvas SIMULADO no vitest (`globalThis.document = { createElement }` com um
`measureText` previsível) testa a lógica do `nomeEmBitmap` sem jsdom. Ver o
último `describe` de `etiquetas.test.js`.

---

## Onde paramos (10/09/2026, madrugada) — O PAPEL, DEPOIS DO USO REAL

Commits `e4f3d3e` e `b623744`. 481 testes, lint 0 erros, build ok.

### Impressão pelo COMPUTADOR — dois defeitos que o dono viu no papel

- **Rodapé cortado** ("CNPJ, endereço e cidade, às vezes vai muito embaixo").
  A etiqueta usava a altura CHEIA do papel com o rodapé ancorado na borda —
  folga zero. Qualquer diferença entre o que o Chrome manda e o que a driver
  imprime comia a última linha. O "às vezes" é a assinatura do defeito.
  Agora reserva **1,5 mm** embaixo, e a folga sai do miolo, nunca do rodapé.
  ⚠️ O TSPL já reservava 2 mm; só a tela não reservava.
- **Etiqueta lavada.** O navegador desenha com antialiasing (pixel CINZA), e a
  térmica é de 1 bit — vira ponto esparso. `-webkit-text-stroke: 0.06mm` +
  `print-color-adjust: exact`. É o equivalente da dupla batida do TSPL.
  ⚠️ Se o texto miúdo do rodapé borrar, reduzir o stroke.

### ⚠️ NOME DO ITEM COM A LETRA DO COMPUTADOR, TAMBÉM NO CELULAR

`utils/tsplBitmap.js` + `lib/nomeEmBitmap.js`. **Desligado de fábrica**, em
Administração → Etiquetas (`etiquetaConfig.letraDoComputador`).

⚠️ **No TSPL, bit 1 é BRANCO e bit 0 é PRETO** — invertido do que se assume.
Trocar imprime um retângulo preto com a letra vazada. Tem teste.

⚠️ **SÓ O NOME**, e é orçamento de tempo: a etiqueta inteira em pixel são
24.000 bytes, e o BLE manda 20 por escrita (acima disso o firmware barato
quebra) — passaria de meio minuto. Só o nome são ~2.100 bytes ≈ 1,6 s.

**Bônus:** como é imagem, os ACENTOS voltam — "PICANHA (PORÇÃO)" em vez de
"PICANHA (PORCAO)". A fonte interna nunca imprimiu acento.

Três medições que mudaram o desenho no caminho, e que valem para quem mexer:
1. "86% da altura da linha" saiu PEQUENO — a maiúscula é ~2/3 do corpo.
2. Medir `'MÁQ'` como régua deixou o ACENTO mandar no tamanho de TODO nome,
   até dos sem acento. A régua virou o próprio nome.
3. A caixa do nome em pixel é mais ALTA que a da fonte interna: no mesmo
   corpo, a letra da tela gasta 37 pontos onde a interna gasta 32.
O corpo agora sai de `corpoDoNomeMm` — a MESMA regra da etiqueta do
computador, num lugar só.

### `/impressas`

- **Hora da impressão** na lista, campo NOVO (`impressoEmHora`). ⚠️ NÃO é a
  hora escrita na etiqueta: numa reimpressão o papel repete a hora de
  manipulação original e a lista mostra quando o rolo andou.
- Reimpressão **já contabilizava** — conferido (1 → 2).
- ⚠️ `podarEtiquetas` só descarta vencida com +30 dias e encerrada com +120,
  então **não morde** em Hoje / 7 dias / Este mês. Só afeta olhar meses atrás.

---

## Onde paramos (10/09/2026) — LAPIDAÇÃO DE ARQUITETURA

Auditoria da organização do código (o app foi feito sem dev). Commits `24dad68`
e `a2f4a56`. 465 testes, lint 0 erros, build ok.

### O que estava BOM (não mexer achando que é bagunça)

- **Camadas limpas, zero inversão**: `utils/` nunca importa de `pages`,
  `components` ou `store`; `components` nunca importa de `pages`; `lib` nunca
  importa de `components`. Medido.
- 29 dos 30 arquivos de `utils/` têm teste (só `contas.js` fora).
- Modais 100% consolidados: nenhum `role="dialog"` fora do `Dialogo.jsx`.
- Tem `ErrorBoundary`, code splitting (19 rotas lazy), 6 dependências de runtime.

### ⚠️ Corrigido: cada toast re-renderizava o app inteiro (`24dad68`)

Ordem dos providers é `UIProvider > AuthProvider > AppProvider`, e o UIContext
guarda os **toasts**. Sem memo, cada toast criava um `value` novo no
AppProvider e re-renderizava os **34** arquivos que chamam `useApp()`.

`AppContext` (72 deps) e `AuthContext` (31 deps) agora memoizam o `value`.
⚠️ O risco é dependência esquecida → dado velho na tela. Lista literal, e o
`react-hooks/exhaustive-deps` confere. `erroNaURL` fica FORA de propósito: é
constante de módulo.

### Testes divididos em quatro (`a2f4a56`)

`etiquetas` / `operacao` / `acessos` / `comercial`, por ASSUNTO. Mesmos 465
testes, mesmo texto. ⚠️ Armadilha: o arquivo original importava o mesmo símbolo
em duas linhas do mesmo módulo — separar sem deduplicar dá redeclaração.

### ⚠️ DOIS ACHADOS MEUS QUE NÃO SE SUSTENTARAM — não refazer

1. **"20 caixas de aviso feitas na mão, inacessíveis"** — ERRADO. Investigando:
   4 eram **placares do relatório** (regex meu contou errado), e a maioria do
   resto é **texto explicativo estático**, lido na ordem do documento. `role="status"`
   em conteúdo estático faz leitor de tela anunciar à toa — seria REGRESSÃO.
   O `Aviso` está usado onde importa: mensagens que aparecem/somem nos modais.
2. **"8 lugares formatam data fora do `formatters.js`"** — verdade técnica, mas
   `formatters.js` não tem formatador de moeda nem de data-com-hora, e os 8 usam
   formatos DIFERENTES de propósito. Consolidar mudaria o que aparece na tela.

### Em aberto, por decisão (não é esquecimento)

- **`Admin.jsx`: 1.883 linhas, um componente, 25 `useState`.** Real, mas é o
  painel interno da Aurum, não a tela do cliente. Dividir é risco sem retorno
  visível num app pronto. Só fazer se for mexer muito nessa tela.
- `Configuracoes.jsx` tem 1.898 linhas mas está dividido em 8 peças — menos
  urgente que o Admin.

---

## Onde paramos (09/09/2026, noite) — A PRÉVIA PARA DE MENTIR, E /IMPRESSAS

Teste do sistema de etiquetas inteiro (suíte, banco de casos medindo o desenho
real, e o app no navegador). Commit `cebfca4`. 455 testes, lint 0 erros, build ok.

### A família de defeitos encontrada

Todos a mesma coisa: **a tela desenha em HTML, a impressora em TSPL, e os dois
discordavam**.

- **Nome**: prévia mostrava inteiro em duas linhas, papel imprimia uma só,
  cortada. Corrigido — o TSPL quebra em duas linhas.
- **Lote do fabricante**: `"SIF 1234 - L-2026-0912-."` Lote truncado não casa
  com recall nenhum. Ganha linha própria quando não cabe com o SIF.
- **Endereço**: cortava em ~36 caracteres, o bairro sumia (RDC 216). Ganha
  segunda linha quando há papel.
- **Rodapé**: a tela agrupava "CNPJ + CEP", o papel "cidade + CEP". **Quem
  cedeu foi a tela** — no TSPL os dois juntos passam de ~36 caracteres e cortam
  o CNPJ.

### ⚠️ `melhorDesenho` — desenha e confere, não estima

As três folgas (nome em 2 linhas, SIF/LOTE separados, endereço em 2) competem
pelo **mesmo papel**: cada uma cabe sozinha, as três juntas nem sempre. E o
espaço depende dos campos ligados, do rodapé e do comprimento do nome — não há
conta fechada. Então `melhorDesenho` **desenha a etiqueta inteira** e confere se
o corpo bateu no rodapé, do nível mais generoso ao mais apertado. A ordem das
concessões é a inversa da importância: endereço → lote → nome por último.

`nivelDeDesenho()` expõe o nível escolhido, e **a prévia da tela consulta ele**
em vez de supor. Enquanto existirem dois desenhos, pelo menos as decisões são
tomadas num lugar só.

Efeito colateral bom: o aviso "Não cabe no papel" **voltou a ser alcançável**
(estava inatingível desde que o tamanho travou em 60×50).

### `/impressas` no plano Etiquetas — e a decisão de 30/08 revertida

Ver o que saiu no rolo e **repetir uma etiqueta que rasgou**.

⚠️ **REPETE, NÃO RECALCULA.** Datas, **hora** e armazenamento vêm gravados do
registro. Remontar do zero recalcularia a validade a partir de hoje e devolveria
um pote mentindo sobre a própria idade — e a hora importa: num item de 3 dias
ela é metade da informação.

⚠️ Isto **reverte** `historicoEtiquetas: false` para o plano etiquetas
(decisão de 30/08). Aquela decisão estava certa quando não havia leitor — as
linhas só eram lidas pelo Inventário e pelo Validades, telas que este produto
não tem. Agora há leitor dentro do próprio produto. O custo (uma linha por
lote, sincronizada) voltou, e agora é pago por algo que o cliente vê.

### A prévia passou a LER o TSPL (commit `f574d95`)

`utils/tsplPreview.js` interpreta o TSPL; `components/EtiquetaTSPL.jsx` desenha
em SVG. **No celular** a prévia é esse desenho — o mesmo texto que vai pelo
Bluetooth. Campo novo no gerador aparece sozinho.

⚠️ **NADA DO QUE É IMPRESSO MUDOU.** `utils/tspl.js` está intocado (só ganhou o
export das tabelas de fonte). A `etiqueta-print-area` do diálogo do navegador
continua sendo o MESMO HTML, e **no computador a prévia também segue HTML** —
ali ela já É o artefato impresso; trocá-la por SVG seria piorar.

⚠️ Efeito visível: a prévia do celular mostra o texto **sem acento**, que é o
que a impressora imprime de verdade. Quem estava mentindo era a prévia.

Limite honesto: a fonte da tela não é a da impressora, então a LETRA continua
aproximada. Exata passa a ser a GEOMETRIA.

### `/impressas`: totais e matriz de acessos

Totais de **hoje, 7 dias e mês do calendário**, contando etiquetas de PAPEL
(uma linha pode valer N cópias). A conta é `totaisImpressos` em
`utils/etiquetas.js`, com teste — regra do projeto: o que precisa de
verificação sai do componente, porque **não há jsdom aqui**.

Os totais ficam FORA da busca, de propósito: número de controle que muda ao
digitar no filtro é número em que ninguém confia.

Capacidade nova **`verImpressas`** na matriz de acessos. Nasce LIGADA para
cozinha e gerência; o dono fecha se quiser. Rota e aba usam a MESMA chave — aba
que aparece e leva a redirecionamento silencioso já foi defeito aqui (o /itens).

### Também em aberto

- **Etiqueta de teste** na tela Impressora (hoje o primeiro teste de alinhamento
  do rolo é com etiqueta real).
- **QR não sai no TSPL** — `tspl.js` não emite `QRCODE`. Só o plano Completo
  liga o QR, e é justo o plano cuja contagem por câmera depende dele. **O dono
  tirou do escopo em 09/09**; se voltar, TSPL tem o comando.

---

## Onde paramos (09/09/2026) — A IMPRESSORA QUE TRAVAVA ANTES DE PROCURAR

Teste em três Android: **dois imprimiram, um não**. No terceiro, tocar em
imprimir deixava a tela carregando e o seletor de dispositivos **nem chegava a
abrir**. Commit `57701fb`, publicado. 451 testes, lint 0 erros, build ok.

### A causa, e por que ela só aparecia em alguns aparelhos

`gatt.connect()` **não tem tempo limite, e isso é de propósito na
plataforma**: se o aparelho não está por perto, a chamada espera até ele
aparecer. Não resolve, não rejeita, não lança — `try/catch` não pega e o
`await` nunca volta.

O reconectar silencioso rodava **dentro do clique** de imprimir. Em celular que
já tinha permissão salva, `getDevices()` devolvia a impressora, o código
pendurava no connect e o seletor nunca abria. Nos celulares sem permissão a
lista vinha vazia, o reconectar desistia na hora e tudo funcionava.

⚠️ **O defeito nascia na SEGUNDA tentativa.** Passava na demonstração e chegaria
ao cliente depois da primeira semana. Vale como padrão: qualquer coisa que
dependa de permissão persistida do navegador tem esse formato.

### O que mudou (`lib/impressoraBLE.js` e `components/EtiquetaPrint.jsx`)

- **Tempo limite em tudo** (`comLimite`). Abortar um connect pendente não tem
  API própria: quem corta é `disconnect()` no mesmo dispositivo. `Promise.race`
  sozinho não cancela nada — a promessa perdedora continua pendurada.
- **Reconectar saiu do clique** e virou `useEffect` na abertura do modal.
- ⚠️ **`requestDevice` não pode ter NENHUM `await` na frente.** A "ativação
  transitória" do toque dura ~5s e cada espera gasta esse orçamento; estourando,
  o Chrome recusa o seletor com `NotAllowedError` e a tela acusava bloqueio de
  permissão que não existia. A checagem de rádio ligado passou para DEPOIS da
  falha, só para escolher a mensagem.
- **Botão Cancelar** enquanto envia — antes não havia saída da tela travada.
- `escolherConhecido` no lugar de `conhecidos[0]` às cegas (a permissão é por
  site e se acumula; o primeiro pode não ser impressora).
- Busca de serviço **na ordem declarada** em `SERVICOS_IMPRESSORA`, mais
  **Nordic UART** (`6e400001-…`), que faltava. `getPrimaryServices()` não promete
  ordem, e o que não está declarado em `optionalServices` não é entregue.
- ⚠️ **Pedaço de 20 bytes TAMBÉM com confirmação.** Os 100 bytes viravam *long
  write* (prepare+execute) acima do MTU negociado, e o firmware das térmicas
  baratas costuma não implementar esse par. Onde o celular negocia MTU grande
  cabia num pacote e funcionava — outro defeito que só aparecia em alguns
  aparelhos. Como o Web Bluetooth não expõe o MTU, não dá para detectar.
- **iPhone deixou de receber "abra no Chrome"**, que lá é falso: todo navegador
  do iOS é obrigado a usar WebKit e nenhum implementa Web Bluetooth.

### Falta confirmar

O diagnóstico é firme na leitura do código e bate com o sintoma, mas **só está
provado quando o celular daquele colega imprimir**. Se ainda falhar, o próximo
passo combinado é uma **tela de diagnóstico** que despeje navegador, versão,
`getAvailability`, e os serviços/características encontrados ao conectar — hoje
a falha é muda e se investiga por adivinhação.

### iPhone — decisão pendente do dono

Web Bluetooth não existe no iOS e não há como contornar por código. Opções
levantadas: **Bluefy** (navegador de terceiro, grátis, o app funciona sem mudar
nada), extensão tipo beacio, ou **app nativo** (Capacitor + plugin BLE, US$ 99/ano
de Apple Developer + revisão da App Store). Recomendação dada: Bluefy agora,
nativo só quando um cliente pagante exigir iPhone.

---

## Onde paramos (03/09/2026, noite) — O QUE O USO REAL MOSTROU

O dono levou o app para a rua (celular de um amigo, impressão pelo computador)
e voltou com defeitos e pedidos. Tudo abaixo já está aplicado e publicado.

**Estado:** 441 testes, lint 0 erros, build ok. Migrações até a **42**.

### Os defeitos, e o que eles ensinam

⚠️ **CONSULTA QUE FALHA NÃO PODE TIRAR ACESSO.** O dono via "Falta liberarmos o
seu acesso" ir e voltar no meio do uso, com assinatura em dia. Quando a leitura
da linha do restaurante falha (sem internet, RLS oscilando), a cascata de
fallback do `AuthContext` termina com `rest` nulo e a sessão nasce com TODAS as
datas nulas — e `statusAssinatura` lia isso como "nunca foi liberada". Agora a
sessão carrega `assinaturaLida` e a régua devolve `'indeterminado'` (ok).
**Ausência de dado não é dado.** Quem barra de verdade é o banco.

⚠️ **O SUPER-ADMIN SÓ TINHA A ROTA "/" DESVIADA** para o painel. Qualquer outro
caminho abria uma cozinha vazia com as abas do cliente. Agora todo caminho fora
do painel volta para lá.

⚠️ **O `NotFoundError` DO BLUETOOTH ERA ENGOLIDO.** Tocar em conectar sem achar
impressora não dizia NADA. O Web Bluetooth usa o mesmo erro para "cancelei" e
para "lista vazia" — o texto agora serve aos dois, e antes de abrir o seletor
`bluetoothLigado()` pergunta se o adaptador existe.

⚠️ **O `confirm()` ESTAVA NA CAMADA 110**, abaixo do modal de impressão (120) e
do seletor de área (130): aberto de dentro deles, renderizava atrás, invisível,
e o app parecia travado. Foi para a camada de cima (140).

### O que mudou a pedido dele

- **Aba de imprimir agrupada por categoria** (era a única lista corrida do app).
- **Armazenamento em destaque** no modal de impressão: linha inteira, moldura
  navy, fundo bege, valor em corpo grande. ⚠️ Uma confirmação em DOIS TOQUES
  foi construída e o dono mandou tirar — ele quis destaque, não atrito. Se a
  ideia voltar algum dia: ela precisa ser INLINE, nunca `confirm()`, porque o
  seletor de Bluetooth exige GESTO do usuário e um diálogo no meio o consome.
- **A memória do aparelho sobrevive ao logout** (`_prefs_device`): responsável,
  último armazenamento, turno e destino. ⚠️ `limparCacheLocal` levava tudo, e
  o dono perdia o responsável a cada relogin. A isenção é nomeada em
  `lib/cache.js` — se entrar algo sensível em `PREFS_APARELHO`, revisar junto.
- **M42** — contador de etiquetas por conta (o painel mostrava 0 para todo
  cliente do plano Etiquetas, porque aquele plano não guarda histórico) e
  `definir_assinatura`, que grava a data exata (o painel só sabia somar dias).
  Sondado com `scripts/pentest-m42.mjs` (8/8).
- **Administração delegável**: a porta passou de cargo para a capacidade
  `configurarSistema`. Assinatura, contas, matriz de acessos e suporte remoto
  seguem só do dono. ⚠️ A gerência ganha a chave por padrão de fábrica — o
  dono desliga na matriz se não quiser.

### Aberto

- **Impressão pelo computador**: ele relatou tudo descendo para o rodapé da
  etiqueta, e depois disse que voltou a funcionar. Não reproduzi: o desenho da
  etiqueta, o `tspl.js` e o CSS de impressão não foram tocados (só a cor do
  anel de foco). Se voltar, pedir foto + se a prévia "Como vai sair" mostra o
  mesmo — isso separa dado/desenho de CSS de impressão.
- **APK**: o aviso "versão mais antiga de Android" é do pacote TWA, não do app;
  resolve regerando no PWABuilder com o MESMO Package ID e a MESMA keystore. O
  "inseguro" é normal de APK fora da Play Store. **Não confirmado** se o Web
  Bluetooth funciona dentro da TWA — o teste que decide é abrir o site no
  Chrome do mesmo aparelho e tentar conectar.
- **Atualização automática do APK**: o conteúdo atualiza sozinho (a TWA carrega
  o site), mas a CASCA não. Sem Play Store não há auto-update.

---

## Onde paramos (03/09/2026, tarde) — A ULTRA AUDITORIA FECHADA

**Os 18 achados que estavam abertos foram aplicados e publicados.** Quatro
commits, um por lote, todos já no GitHub (`git push` feito a cada lote):

```
ecf241d  A5 e B2: o RESP. em branco no primeiro rolo, e o código que não existe
9ac6e55  Lote B (B1 e B3): impressora que cai no meio, e o pedaço que era um chute
161ab56  Lote C: os dez achados de acessibilidade, com um diálogo único
67e55b4  Lote D: os quatro textos que mandavam a pessoa a lugar nenhum
```

**Estado:** 433 testes (eram 421), lint 0 erros (3 avisos antigos), build ok,
audit-check ok. Migrações continuam na **41** — nada tocou o banco nesta rodada.

### Duas peças novas que valem conhecer antes de mexer em qualquer tela

**`components/Dialogo.jsx` é a casca de TODO modal.** Havia oito modais escritos
à mão, todos dizendo `role="dialog" aria-modal="true"` — o que faz o leitor de
tela ESCONDER o resto da página — e nenhum levava o foco para dentro. Não
existia UM `.focus()` em todo o `src/`. Os oito foram convertidos. Modal novo
usa o `Dialogo`; escrever mais um à mão recria o defeito.

⚠️ **O `autoFocus` do React NÃO chega nesses modais** — medido no navegador, o
atributo nem é renderizado. O comentário do modal de confirmar dizia que o
"Cancelar" recebia foco sozinho; nunca recebeu. Hoje recebe, por ser o primeiro
alcançável do painel. Se precisar de foco num campo específico, não confie no
`autoFocus`: é preciso resolver dentro do `Dialogo`.

⚠️ **Quem abriu o diálogo é lido no RENDER, não no efeito.** Foi bug de verdade
nesta sessão: o commit do React aplica o foco antes de qualquer `useEffect`,
então o efeito guardava um campo de DENTRO do modal como "quem abriu" e, ao
fechar, devolvia o foco para um nó já arrancado da página.

**`components/Aviso.jsx` é a caixinha que o leitor de tela anuncia.** `tom="erro"`
vira `role="alert"` (assertivo — só para consequência de uma AÇÃO, como a
impressora recusar); os demais viram `role="status"` (educado), porque aviso que
nasce do preenchimento picotaria a leitura a cada tecla.

### Impressão: o que mudou no driver

⚠️ **O pedaço de 100 bytes era um chute.** O mínimo garantido pelo ATT é 20
bytes de carga, e no modo sem confirmação o que passa disso é descartado EM
SILÊNCIO. O Web Bluetooth **não expõe o MTU negociado** — então não se chuta:
`planoDeEnvio` (função pura, com teste) escolhe escrita COM confirmação a 100
bytes quando existe, e 20 bytes quando só há a sem confirmação.

⚠️ **O envio é um ITEM POR VEZ.** Era o lote inteiro numa chamada, e o registro
só acontecia depois de tudo — se a impressora caísse no meio, o que já tinha
saído no papel não ficava gravado e o reenvio duplicava etiqueta. As cópias
seguem nativas (`PRINT 1,N`) dentro de cada item.

⚠️ **Só se grava código que EXISTE em papel** (decisão do dono, 03/09). O
`PRINT 1,N` repete a mesma etiqueta com um código só: virou UMA linha de
histórico com o campo `copias`, não N linhas com códigos fantasmas. No diálogo
do navegador com QR ligado continuam N linhas — ali cada cópia tem o seu QR.

⚠️ **Erro nosso carrega a marca `emPortugues`.** Sem ela o tradutor da tela
embrulhava a frase dentro de "Não deu para imprimir… (a mesma frase)".

### Primeiro uso

`components/PrimeiroUso.jsx` pede o responsável e o endereço no caminho de
entrada (tela Etiquetar). A decisão de aparecer mora em `utils/primeiroUso.js`
(pura, 8 testes) — mesmo motivo do `marcaDeUpgrade`: **o projeto não tem jsdom**,
então componente se verifica no navegador e regra pura se verifica no CI.

⚠️ A gravação do endereço **mescla** com o que já existe: o CEP é gravado na
mesma chave pela Administração, e sobrescrever o objeto apagaria o dele.

### O que NÃO foi exercido ao vivo, e é honesto dizer

- **"Saíram X de Y etiquetas"** só aparece em lote com mais de um item, que só
  as telas de Entradas/Histórico do plano completo abrem. A lógica está lá e o
  caminho de um item foi testado; a mensagem em si não foi vista na tela.
- A queda da impressora foi simulada com uma **impressora falsa** no navegador
  (o driver é módulo com estado próprio, não dá para injetar em teste puro).

---

## Antes disso (03/09/2026, manhã) — PREÇO NOVO, TESTE MANUAL E PLANO EMPRESTADO

**Estado:** 421 testes, lint sem erros (3 avisos antigos), build ok,
audit-check ok. Migrações até a **41**. Tudo commitado; o último commit
(`51f8739`) **ainda não foi enviado** — ver "O que fazer primeiro" abaixo.

### 1. Preço: R$ 249 → R$ 279,90

Só em `utils/assinatura.js`. Semestral e anual saem por cálculo
(R$ 1.595,43 e R$ 3.022,92). As âncoras dos testes foram refeitas.

### 2. O teste grátis deixou de ser automático (M41)

**Esta é a mudança de comportamento mais importante da semana.** Antes o
acesso saía de `created_at + 14 dias`: quem preenchesse o cadastro entrava
sozinho por duas semanas. Agora:

- Coluna `restaurantes.teste_ate` — só a Aurum escreve, via RPC `definir_teste`
- **Cadastro novo nasce SEM acesso nenhum**
- O login parou de prometer "dias grátis"
- No painel, cada restaurante tem botões de 7/14/30 dias e "encerrar"

⚠️ `teste_ate` é coluna PRÓPRIA, não reaproveita `assinatura_ate`:
comercialmente são opostos. Teste dado como assinatura apareceria como
"Ativo" no painel e entraria na conta de receita — o mesmo erro que o
`regime` existe para evitar com as cortesias.

⚠️ `TESTE_DIAS` **não concede mais nada** — virou só a sugestão que o painel
oferece. Se algum código voltar a assumir "teste por data de criação", é bug.

### 3. Emprestar um plano (M41)

A Aurum pode deixar quem paga o Etiquetas experimentar o Completo por um
prazo. `produto_teste` + `produto_teste_ate`, separados de `produto` (que é a
base da cobrança). `produtoAtivo()` checa o empréstimo antes de cair no
produto comprado; quando a data passa, **volta sozinho**.

⚠️ **CONFERIDO NO BANCO** (era a dúvida do dono): item, estoque e lançamentos
feitos durante o empréstimo continuam intactos depois de vencer E depois de a
conta assinar o completo. Não é sorte — os dois produtos gravam nas mesmas
chaves desde a criação do Etiquetas.

### 4. `aguardando`: quem nunca entrou não é quem foi embora

`statusAssinatura` ganhou o estado `'aguardando'` (conta sem NENHUMA data
registrada). Antes, quem acabava de se cadastrar via *"Seu período de teste
terminou — continue de onde parou"*, logo depois de pagar. Agora vê "Falta
liberarmos o seu acesso" com botão para o WhatsApp da Aurum — não para pagar
de novo.

### 5. Dois bugs graves achados e corrigidos no caminho

- **O `regime` (cortesia) nunca chegava na sessão.** O SELECT em
  `AuthContext.jsx` não trazia a coluna, então `sessao.regime` era sempre
  indefinido e toda conta era tratada como pagante. Uma conta de cortesia
  seria BLOQUEADA na tela enquanto o banco liberava a escrita — o pior par
  possível. Corrigido junto com as colunas novas.
- **A trava "não cabe no papel" media a etiqueta errada.** Ela usava `config`
  puro; a impressão real usa `{ ...config, estabelecimento }`. Media 12,9 mm
  de folga onde o papel tinha 2,4 — cega por mais do que a folga inteira.

### 6. Da ultra auditoria, seis correções aplicadas

A1 (boas-vindas com o nome do produto errado), A2 ("Meus itens" que a cozinha
tocava e voltava), A3 (a trava acima), A4 (categorias vazias — eu havia dado
por feito e não estava), A6 (aviso que prometia campo desligado), B4 (tela de
pagamento vendendo "Etiquetas avulsas", removido em 31/08).

---

## O que fazer primeiro na próxima conversa

**As 7 especialidades que nunca rodaram** — segurança, integridade de dados,
performance, qualidade de código, banco, regras comerciais e primeiro uso.
Duas tentativas por agentes morreram no limite de sessão; a terceira deve ir
UMA POR VEZ, não sete em paralelo.

⚠️ Esta é a lacuna mais cara que resta: a semana de 03/09 inteira mexeu em
ACESSO e COBRANÇA (teste manual, empréstimo de plano, preço novo) e nada disso
passou por uma lente de segurança ou de regra comercial.

Depois delas, o que ficou registrado e não é achado de auditoria continua na
lista de "Achados registrados e NÃO corrigidos", lá embaixo.

✅ A conta de teste `caloteiro.teste@example.invalid` (restaurante
`42f3c374-…`, "Caloteiro Teste") JÁ FOI APAGADA — pelo próprio dono, no
painel, em 03/09 às 19:47 UTC (lápide em `admin_exclusoes`). Conferido no
banco em 10/09: nem conta, nem restaurante, nem linha órfã. Restam só três
contas no banco, todas reais (a do dono e mais duas); nenhuma de teste.

---

## Pendências do DONO (não são código)

- **Ligar a verificação em duas etapas** na conta `(e-mail da conta da Aurum, fora do repositório)`
  do Supabase. Conferido no banco: **nenhuma das três contas tem MFA**. Essa
  conta abre a de todos os clientes.
- **A6 da auditoria**: conferir a CVS 3/2026 (vale a partir de 04/10) na
  fonte oficial. Ele é de PE e a CVS é de SP — não o obriga; o que vale em
  todo o Brasil é a RDC 216/2004 da ANVISA. Combinado de estruturar juntos.
- **Plano Pro do Supabase (~US$25/mês)** destrava dois itens de segurança que
  hoje respondem 402: senha vazada (HIBP) e expiração de sessão. Decisão
  comercial dele.

---

## Antes disso (02/09/2026) — A AUDITORIA APLICADA

Auditoria completa em 31/08 (41 achados, documento no artefato) e **24 já
resolvidos e publicados**. O app está no ar em `app.aurumcozinha.com.br`, e
**push agora é a cada lote** — ver [[feedback_commitar_sempre]].

### O que entrou (migrações 36 a 39)

| | |
|---|---|
| M36 | uso da conta no painel — números, nunca conteúdo |
| M37 | regime (cortesia/VIP) e registro de pagamento |
| M38 | apagar restaurante de verdade + lápide `admin_exclusoes` |
| M39 | **log do que a Aurum faz na conta do cliente** (gatilho) |

### As armadilhas que estas quatro deixaram registradas

⚠️ **`sou_super_admin()` compara `auth.uid()` com um UUID cravado, NÃO o
e-mail** (conferido no banco em 02/09). A edge function `restaurante` compara
E-MAIL. São travas diferentes para a mesma pessoa — trocar o e-mail da conta
derruba uma; recriar a conta derruba a outra. Eu documentei errado uma vez.

⚠️ **Duas tabelas NÃO cascateiam de `restaurantes`**: `documentos_historico` e
`feedback`. Um `delete` ingênuo deixaria o histórico do cliente vivo no banco.
A M38 apaga as duas explicitamente. Tabela nova → conferir a cascata.

⚠️ **O log é GATILHO, não chamada em função.** Doze funções para instrumentar
e a décima terceira nasceria sem registro. O filtro `sou_super_admin()` na
primeira linha é o que mantém `documentos` (que o cliente grava a cada toque)
fora do caminho.

⚠️ **Sonda de segurança com assinatura errada passa para sempre.** A de
`registrar_pagamento` estava sem `p_dias`, o PostgREST devolvia 404 e a sonda
dava por "negada" sem nunca chegar na função. Ao acrescentar RPC na varredura,
conferir que o erro é **401**, não 404.

⚠️ **Teste de segurança vermelho pelo motivo errado é pior que teste que
falha.** O `pentest-produto` deu 0/2 por três dias porque a confirmação de
e-mail foi ligada e o login falhava em SILÊNCIO. Agora ele confirma o e-mail
pela API de administração e **falha alto** se não autenticar.

### Estado

405→410 testes · lint 0 erros · varredura Supabase **38/38** ·
pentest-produto 5/5 · pacote principal 735 KB (era 873).

**Supabase:** C1/C2/C3 ligados (reautenticação para trocar senha — testado em
produção com o dono; avisos de senha e MFA; mínimo 8). `password_hibp_enabled`
**é pago**, fica de fora.

### O que sobrou, e é decisão do dono

- **A6** — CVS 3/2026 vale a partir de 04/10 e é de SP; ele é de PE (vale a
  RDC 216/2004 da ANVISA). Os 5 campos obrigatórios o app já imprime. **Nunca
  escrever "conforme norma X" na tela.**
- **C7** — MFA na conta super-admin. Só ele confere.
- **D4** — esticar o teste de 5 dias.
- **C5/C6** — sessão sem prazo, cadastro sem captcha.

---

## Antes disso (31/08/2026) — UMA EXPERIÊNCIA SÓ, E O PAINEL COMPLETO

### Preços novos, e o completo saiu da venda

| Produto | Preço | Estado |
|---|---|---|
| **Aurum Etiquetas** | R$ 249/mês | à venda |
| **Aurum Cozinha Pro** | R$ 399/mês | **em breve** — em teste, não se vende ainda |

`PRODUTOS.completo.emBreve = true` (`utils/assinatura.js`). No cadastro o cartão
dele aparece cinza, com selo "em breve", e não dá para escolher. **Na
demonstração os dois abrem** — ver funcionando é o que faz alguém esperar por
ele; o selo evita a promessa de que já dá para assinar.

⚠️ Os testes de preço **derivam de `PRODUTOS`**, menos três âncoras com número
cravado (`249`, `399`, `2689.2`, `2274.3`). Se o preço mudar de novo, é só
ajustar essas âncoras — a versão anterior repetia 500 e 270 em doze lugares e
doze testes quebraram de uma vez sem dizer nada útil.

### A integração etiquetas ↔ completo (as quatro fases, feitas)

Antes, quem fizesse upgrade encontrava OUTRO app: abas diferentes, sem
biblioteca, com um cadastro de 12 campos. Agora é a mesma experiência.

- **Fase 1** — `etiquetas/Itens.jsx` virou o cadastro **dos dois produtos**. Os
  campos de estoque (tem hoje / mín / máx / peso por unidade) vivem num
  `<details>` recolhido que **só existe no completo**. Cadastro pesado é onde o
  cliente desiste, mas quem tem estoque precisa deles.
- **Fase 2** — as mesmas duas abas nos dois: **Etiquetar · Impressora**.
- **Fase 3** — a aba **"Avulsas" não existe mais**. Era uma segunda lista para a
  mesma pergunta ("o que eu etiqueto?") e a pessoa tinha que adivinhar em qual
  procurar. O que diferenciava um avulso era a data ser de ABERTURA, e isso já é
  campo do item. Migração única em `AppContext` converte os avulsos que existem
  em itens da categoria **"Abertos"** (id estável `avulsa_<id>`, flag
  `prefs.avulsasMigradas`, lista antiga preservada no banco).
  ⚠️ O prazo vai **igual em todos os estados** de propósito: a etiqueta avulsa
  não passava por seletor nenhum, então repetir o número é o que garante a mesma
  validade impressa. A linha do item colapsa para "3d em qualquer estado".
- **Fase 4** — quem sobe de plano vê no Início: *"Seus N itens já estão aqui —
  falta dizer quanto tem de cada um"*, com botão para a contagem
  (`components/BoasVindasCompleto.jsx`). Some sozinho na primeira contagem.
  ⚠️ A decisão saiu para `marcaDeUpgrade()` (função pura, com teste) e o efeito
  **espera as prefs hidratarem** antes de decidir — ele é declarado antes do
  efeito de hidratação, e decidir cedo gravaria por cima da marca antiga,
  engolindo o aviso justamente de quem acabou de subir.

### O painel super-admin (M36 + edge function `restaurante`)

Três poderes novos, todos dentro do cartão de cada restaurante:

1. **📊 Uso da conta** — último acesso, última gravação, itens, etiquetas
   impressas, lançamentos, contas ativas. **Números, nunca conteúdo**: ver o que
   o cliente tem dentro continua sendo o modo suporte, que ele autoriza e que
   fica na trilha dele (M25).
2. **nova senha** — manda o link para a caixa do cliente. Não é senha que eu
   escolho e dito por telefone. Só aparece para endereço que RECEBE e-mail:
   conta de equipe é `@contas.aurum.app` e não tem caixa de entrada
   (`utils/contas.js` é onde essa regra mora agora — estava solta em dois
   lugares, e bastava um mudar para o outro mentir em silêncio).
3. **+ Abrir conta de cliente** — a venda acontece no WhatsApp; mandar o cliente
   "entrar no site e preencher" é perder a pessoa na porta. Edge function
   `restaurante`: cria auth user + restaurante + perfil de diretoria, com
   rollback em cada passo. **A senha nasce aleatória e ninguém a conhece** — o
   dono recebe o link para escolher a dele, o que de quebra prova que o e-mail
   existe (é o único caminho de recuperação dele).
   ⚠️ Não reusa `criar_restaurante` (M28): aquela é escrita em cima de
   `auth.uid()` e criaria o restaurante para a conta da Aurum.

**Sondado contra o banco real:** M36 é SECURITY DEFINER, `anon` sem execute, e a
trava recusa até a conexão de administração. A função `restaurante` publicada:
sem sessão → 401, com a chave anônima → 401, nada criado.
**Falta o Atílio conferir a TELA do painel** — ela só abre com a conta
super-admin, que o agente não tem.

**Estado:** 337 testes, lint 0 erros (2 warnings antigos), build ok,
audit-check ok. Migração 36 aplicada.

---

## Antes disso (28/08/2026) — DOIS PRODUTOS COMERCIAIS

O app passou a vender **dois produtos a partir do mesmo código**:

| Produto | Preço | O que entrega |
|---|---|---|
| **Aurum Etiquetas** | R$ 270/mês (hoje 249) | Biblioteca de itens prontos, cadastro próprio, impressão, controle do que vence |
| **Aurum Cozinha Pro** | R$ 500/mês (hoje 399) | Tudo acima + estoque, compras, produção, receitas, relatórios, financeiro |

`PRECO_MES = 149` **não existe mais.** Preço vem de `PRODUTOS` em `utils/assinatura.js`.

Cinco commits, um por fase:

```
a0c2e10  fase 5: escolha do produto no cadastro
0298054  fase 4: navegacao e casa propria do plano
39680e8  fase 3: biblioteca de itens prontos e cadastro proprio
4e13817  fase 2: armazenamento configuravel com faixa de temperatura
52a5ba6  fase 1: produto contratado na conta, sessao e painel
```

### As cinco coisas que você precisa saber antes de mexer nisso

**1. TRÊS eixos de gating, e confundi-los é o próximo bug.**
```
temRecurso(modulo, x)       → que tipo de COZINHA é esta?   (utils/modulos.js)
pode(sessao, permissoes, x) → o que este CARGO pode fazer?  (utils/permissoes.js)
produtoTem(produto, x)      → o que a CONTA comprou?        (utils/produto.js)  ← novo
```
Os três são estritos (`=== true`). A coluna chama-se `produto`, **nunca `plano`**:
`PLANOS` já significa a *duração* paga (mensal/semestral/anual).

**2. O plano Etiquetas roda no módulo `producao` raiz, e isso é a coisa mais
importante do desenho.** Não é preguiça: os documentos são namespeados por
módulo, então um módulo próprio faria as chaves virarem `etiquetas::produtos` —
e no dia do upgrade o cliente abriria a Cozinha de Produção e veria **catálogo
vazio**, com os itens dele vivos no banco e nenhuma tela alcançando, sem erro
nenhum. Reusando `producao`, upgrade = `definir_produto(rid,'completo')` e pronto.

**3. Migração 27 aplicada.** Coluna `restaurantes.produto` (default `'completo'`,
CHECK), RPC `definir_produto`, e `criar_restaurante` recriada com `p_produto`.
⚠️ **A armadilha que quase custou caro:** a M24 concede EXECUTE **por assinatura
exata**. Acrescentar um parâmetro cria OUTRA função, sem grant — todo cadastro
novo quebraria com "permission denied" mostrado como erro genérico. A M27 tem
sonda `has_function_privilege` que aborta a transação se o grant não pegar.
Qualquer mudança futura em assinatura de RPC precisa do mesmo cuidado.

**4. Armazenamento é configurável** (`prefs.armazenamentos`, não documento novo).
Os ids `congelado` e `resfriado` são **reservados e imutáveis** — essas strings
estão gravadas cruas em `registros[].armazenamento`, `producoes[]` e
`etiquetasImpressas`. Nome e faixa são editáveis; o id nunca.
`prazoDe()` lê o formato antigo (`valCongelado`/`valResfriado`) **e** o novo
(`prazos{}`), sem migração de dados. Ao salvar, `comEspelhoDePrazos()` faz
**dual-write** — obrigatório, porque tablet com cache antigo só sabe ler o
formato velho e imprimiria validade zerada em silêncio.
⚠️ O Estoque Seco usa `valCongelado` como *prazo de prateleira* (`data/seco.js`)
e foi deixado quieto de propósito: remapear reatribuiria a validade de todo
mantimento.

**5. Prazos da biblioteca vêm EM BRANCO de propósito.** Nome, categoria e unidade
são fatos; prazo de validade é responsabilidade sanitária do estabelecimento.
Número inventado vira data impressa em pote de comida. A tela avisa o que falta
(ponto âmbar) e o Atílio completa. Se ele quiser padronizar uma tabela como
consultor, é só preencher `data/bibliotecaEtiquetas.js` — nada no código muda.

### Como testar o plano etiquetas

```
?produto=etiquetas    → demo do plano menor (é também o link de visita comercial)
node scripts/pentest-produto.mjs   # depois: node scripts/pentest-limpar.mjs
```
⚠️ **Teste por URL DIRETA** que as rotas do app completo redirecionam
(`/compras`, `/producao`, `/financeiro`, `/administracao`…). O `App.jsx` já teve
esse mesmo defeito três vezes — os comentários das linhas 233-238, 248-250 e
262-265 registram cada uma.

### Falta

- Fase 6: migrar Entradas/Produção/Compras para aposentar `valCongelado`/
  `valResfriado` do formulário (hoje convivem pelo adaptador, sem urgência).
- Demo do plano etiquetas com dados próprios (hoje usa o seed do completo, que
  tem estoque que aquele produto não mostra).
- Estoque Seco e o `valCongelado` como prazo de prateleira (item 4 acima).

**Estado na época:** 268 testes, lint 0 erros, build ok, audit-check ok. Contra o BANCO:
auditoria 27/27, e2e 48/48, pentest-produto 5/5, contas de teste limpas.

---

## Antes disso (22/08/2026)

Auditoria multi-agente do app inteiro (sete especialistas: texto de interface,
navegação, corretude, relatórios, acessibilidade, design e segurança
multi-conta), com um segundo agente conferindo cada achado grave contra o
código. **171 achados**, salvos em `AUDITORIA_2026-08-22.json` na raiz.

**Os sete lotes foram aplicados.** Nove commits, um por lote:

```
b6df173  Lote 4: um destino, um caminho — atalhos repetidos e avisos mortos
86975e2  Lote 7: seis privilegios demais dentro da conta (migracao 23 aplicada)
4438489  Lote 6: icones desenhados, botao unico, etiqueta que cortava o QR
093662c  Lote 5: legivel e tocavel numa bancada de cozinha
56ab999  Lote 3: desperdicio dia a dia, por cozinha, ligado a compra
282fd7b  Lote 2: o texto deixa de explicar o sistema e passa a instruir a tarefa
0a12a34  Lote 1 (2/2): seis numeros errados no relatorio e no financeiro
8f809ae  Lote 1: dois numeros errados que a tela mostrava como certos
3772577  Administracao: o seletor do cabecalho vira a porta unica entre as areas
```

**Estado:** 243 testes (eram 220), lint 0 erros, build ok, audit-check ok.
Contra o BANCO: auditoria 26/26, pentest financeiro 18/18, e2e 48/48, contas de
teste limpas.

### O que mudou e você precisa saber antes de mexer

**Migrações 23 a 26 estão aplicadas.** A 23 fechou seis brechas de privilégio DENTRO da
mesma conta (nenhuma vazava entre restaurantes): token de convite legível por
qualquer membro, convites legados de 8 hex, DELETE de documentos sem trava de
chave, DELETE físico de registros por qualquer membro, `p_versao` NULL
desligando o controle de conflito, e `alterar_cargo` lendo `perfis` cru em vez
das helpers endurecidas pela M18.

A **24** fechou mais três: (a) deny-by-default nas RPCs — as 30 funções do
projeto estavam chamáveis SEM LOGIN (`anon=X` em todas), e o anônimo agora
alcança só `convite_valido`, o único caminho pré-login; (b) `sou_super_admin()`
amarrado a `auth.uid()` em vez do claim de e-mail; (c) janela mínima de 7 dias
em `perda_em_reais`, que com janela de 1 dia deixava reconstruir o custo
unitário item a item.

A **25** fez o acesso do suporte deixar rastro: entrar em modo suporte grava na
trilha do próprio cliente, como "Suporte Aurum". O texto de privacidade foi
corrigido junto — ele afirmava que o acesso da equipe só ocorre com
autorização, e isso só valia para a ESCRITA.

A **26** conserta um defeito da 24: o `revoke` dela limpou o que existia e não
mudou o padrão, então a primeira função criada depois já nasceu aberta ao
anônimo. Quem fecha de verdade é um **event trigger** (`trg_fecha_funcao_nova`)
que revoga anon/PUBLIC a cada CREATE/ALTER FUNCTION.

⚠️ Ao mexer em RPC nova, **lembre do grant**: com deny-by-default, função sem
`grant execute ... to authenticated` simplesmente não é chamável. E os 8
helpers usados dentro das policies de RLS PRECISAM do grant — a expressão da
policy roda como o usuário que chama.

⚠️ **`auditar-supabase.mjs` agora falha** se qualquer RPC além de
`convite_valido` ficar alcançável sem login. Se isso disparar depois de um
upgrade do Supabase, a plataforma reconcedeu — rode a migração 26 de novo.

**`separarMetas` agora RECUSA chamada sem catálogo.** Não é validação de dado:
o catálogo nunca é undefined, então undefined ali só pode ser chamador
esquecido — foi exatamente o bug que matou o mín/máx por instância.

**A ponte Produção→Finalização exige destino de finalização E diferente da
origem.** Sem as duas travas, a baixa de ingrediente da receita (destino
'producao') voltava como recebimento do próprio estoque e se anulava.

**Toda quantidade de apara/perda é quebrada POR UNIDADE.** `somaPorUnidade`,
`rendimentoPorItem` e `somaPorCampo` nunca somam kg com unid. Correção em
unidade incompatível fica FORA da conta e o rendimento vira null — número
errado com cara de certo é pior que um traço.

**Emoji não é mais ícone.** Todo ícone de interface sai de `Icons.jsx` (33
desenhos). O campo `icone` de `MODULOS` guarda NOME DE ÍCONE, com teste
travando. Emoji só sobrevive em texto corrido de ajuda.

**Existe `Botao.jsx`.** Variantes fechadas. Vermelho é só para DESTRUIR.

**O guia do turno vive no Dashboard**, não no Layout — lá ele aparecia em toda
tela, inclusive na Administração.

**A Administração não tem barra inferior.** O seletor do cabeçalho é a porta
única entre as áreas, nos dois sentidos, e escolher uma cozinha lá NAVEGA.

### Armadilha de ambiente que custou tempo

O dev server do Vite envenena o grafo de módulos depois de muitos hot-reloads
("Could not Fast Refresh"), e aí o console mostra erros que NÃO existem no
código — `useApp() is null`, `Icon is not defined`, até tela branca. Antes de
investigar erro de console, **abra uma aba nova** (`tabs_create`) ou reinicie o
servidor. Errei nisso duas vezes nesta sessão, uma delas chegando a usar
`git stash` atrás de uma regressão que não existia.

## Achados registrados e NÃO corrigidos

Ordem sugerida. **Escolha com o Atílio antes de implementar.**

### Segurança / dados — o que a migração 23 NÃO cobriu

Os itens 1, 2 e 3 da lista antiga (drift do `alterar_cargo`, convites legados,
`importarBackup` sem whitelist) foram **corrigidos** em 22/08. Sobrou:

1. **`exportarBackup` não carimba de qual estoque veio**, e `importarBackup`
   aplica no aberto. Com várias instâncias, restaurar no lugar errado
   sobrescreve dado bom.
2. **Webhook Stripe desbloqueia conta suspensa** (inerte hoje).
3. **`registrar_auditoria` sem rate limit.**
**Nenhum achado de segurança da auditoria continua em aberto.** Os quatro que
tinham ficado de fora foram fechados nas migrações 24, 25 e 26 — o último deles
(leitura do super-admin) pela via que o dono escolheu: mantém a leitura e grava
trilha, com o texto de privacidade corrigido para dizer a verdade.

### Lógica / integridade
7. **`pe::modulo` é do aparelho.** Já cai para a raiz quando o id não serve
   (`moduloUtilizavel`), mas **não avisa na tela** — a troca parece bug.
8. **Realtime é por restaurante**: todo tablet recebe toda linha de toda
   instância e filtra em memória. Com N instâncias, multiplica CPU e bateria.
9. **O cliente baixa TODOS os registros** e filtra no cliente. O índice
   `idx_registros_rest_deleted_tipo_ts` já existe; falta usar `.in('tipo', ...)`.
10. **`prefs` é da conta inteira** — `diasMin`, `diasMax`, `autoMinMax` valem
    para todos os estoques. Só o nome do estabelecimento foi separado.

### UX de cozinha (tablet)
11. **Recebimento partido em duas telas NA PRODUÇÃO.** No Seco já foi resolvido
    (a compra dá entrada). Na Produção segue: compra o filé cru e depois
    redigita na produção/entrada. Aqui unir é mais delicado — somar as duas
    contaria o mesmo insumo duas vezes, a menos que a receita abata o cru.
12. **Trabalho longo evapora sem aviso** — 25 min de contagem somem num toque.
    Falta rascunho e confirmação ao sair.
13. **Botão principal no topo em 3 telas e no rodapé em 3**, e desabilitado sem
    dizer o que falta.
14. **Alertas do Início são becos sem saída** — "risco de faltar" e "estoque
    negativo" não navegam (o de validade já virou atalho).
15. **Inventário sem "Todos" e sem busca.**
16. **Alvos de toque < 44px** em Remover, reimprimir e nos steppers.

### O que copiar da Suflex
"Controlados" é o recurso premium mais barato de construir: já existe `loteId`,
QR, FEFO e leitura por câmera. Falta uma flag `controlado` no produto que exija
lote na saída.

### Pendências do Atílio (não são código)
- Sentry (tem plano free — decisão dele)
- Instalar o APK no tablet físico (`GUIA_APK_TABLET.md`)
- Confirmação de e-mail no cadastro (parou esperando verificar remetente)
- Impressora térmica **Tomate MDK-022** — não comprou. Navegador não escreve em
  USB/Bluetooth; hoje imprime pelo diálogo do navegador, que funciona.

---

## Como trabalhar neste projeto

```bash
npx vitest run                        # 220 testes
npx eslint .                          # 0 ERROS (2 warnings pré-existentes)
npx vite build
node scripts/audit-check.mjs          # gate de vulnerabilidade do CI
node scripts/checar-migracoes.mjs     # o banco tem as migrações?
node scripts/rodar-migracao.mjs N     # aplica migração
node scripts/auditar-supabase.mjs     # estrutura + isolamento
node scripts/e2e-restaurante-real.mjs # E2E via API
node scripts/pentest-financeiro.mjs   # trava do financeiro + cross-check SQL×JS
node scripts/pentest-limpar.mjs       # SEMPRE depois dos pentests
```

**Preview:** use o Browser pane (`preview_start` com `{"name":"aurum-cozinha-pro"}`),
nunca `npm run dev` pelo Bash.

**Antes de commitar:** testes + lint + build + **audit-check**. O CI roda os
quatro. (Já quebrou o deploy por esquecer o audit-check.)

**Convenções:**
- Comentários e commits em **português**
- Comentário explica **por quê**. Ao corrigir bug, registre o que quebrava
- Conta de teste: `pentest.*@example.invalid`. **Sempre** rodar
  `pentest-limpar.mjs` depois — o banco é de produção
- Nunca `npm audit fix --force`

**O que o Atílio espera:**
- **Perguntar antes de aplicar** desenho de funcionalidade. Bug óbvio e
  segurança pode corrigir direto. Mesmo quando ele delega, apresente o que
  pretende construir antes de construir
- **Commitar sempre**, sem perguntar. Push é decisão dele
- **Não fazer picotado.** Ele reclamou disso: quando pedir uma mudança
  estrutural, faça inteira
- **Design limpo, sem repetição de botão.** Um destino, um caminho
- Provar, não afirmar. Verificação real no navegador e contra o banco
- Dizer com todas as letras quando um trabalho seu estava errado
- Não inflar resultado: se um teste não cobriu algo, diga que não cobriu
