-- =====================================================================
--  MIGRAÇÃO 68 — TRAVAS NO BANCO (23/12/2026, Pacote 1 aprovado pelo dono)
--
--  1) a senha da Administração trava depois de 20 erros;
--  2) os ajustes da Administração são conferidos aqui, e não só na tela;
--  3) "Esqueci minha senha": o limite de tentativas passa a ser de quem tenta;
--  4) o painel da Aurum pede o código de novo a cada 12 horas;
--  5) o aparelho que saiu da conta libera a vaga na hora;
--  6) o visitante (sem login) deixa de ter permissão sobre as tabelas.
--
--  Aplicar:   node scripts/rodar-migracao.mjs 68
--  Conferir:  node scripts/pentest-administracao.mjs  e  pentest-aparelhos.mjs
--  ⚠️ As provas no fim rodam DENTRO da migração: se uma falha, nada é aplicado.
-- =====================================================================

-- ── 1) A SENHA DA ADMINISTRAÇÃO ──────────────────────────────────────
-- 5 erros: espera 30 s; 10: 1 min; 15: 2 min; 20: TRAVA, até a conta dona criar
-- outra senha com a senha do LOGIN ("Esqueci a senha"). Sem a trava, um programa
-- no aparelho da cozinha tentava 720 senhas por dia, para sempre.
-- ⚠️ O EXPOENTE TEM TETO ANTES DO power(): sem isso a conta passava do maior
-- número que o Postgres guarda, a função dava erro, e o erro desfazia a contagem.
create or replace function abrir_administracao(p_senha text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  c_trava  constant integer := 20;
  v_rest   uuid := meu_restaurante_id();
  v_sessao uuid := sessao_atual();
  v_s      administracao_senha%rowtype;
  v_ate    timestamptz := now() + interval '5 minutes';
  v_travou constant jsonb := jsonb_build_object('ok', false, 'motivo', 'travada', 'mensagem',
    'Muitas tentativas erradas: a senha da Administração travou. Toque em "Esqueci a senha" e crie outra com a senha do login.');
begin
  if auth.uid() is null or v_rest is null then
    return jsonb_build_object('ok', false, 'motivo', 'erro', 'mensagem', 'Entre com o login da casa.');
  end if;
  if v_sessao is null then
    return jsonb_build_object('ok', false, 'motivo', 'erro', 'mensagem', 'Sessão sem identificação. Saia e entre de novo.');
  end if;
  select * into v_s from administracao_senha where restaurante_id = v_rest for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'sem_senha');
  end if;
  -- ⚠️ travada, nem a senha certa abre: senão a trava só avisaria quem chuta
  if v_s.erros >= c_trava then
    return v_travou;
  end if;
  if v_s.espera_ate is not null and v_s.espera_ate > now() then
    return jsonb_build_object('ok', false, 'motivo', 'espera',
      'segundos', ceil(extract(epoch from v_s.espera_ate - now()))::int);
  end if;
  if p_senha is null or v_s.hash <> crypt(p_senha, v_s.hash) then
    update administracao_senha
       set erros = erros + 1,
           espera_ate = case when (erros + 1) % 5 = 0
             then now() + make_interval(secs => least(600, 30 * power(2, least((erros + 1) / 5 - 1, 5))))
             else espera_ate end
     where restaurante_id = v_rest
    returning * into v_s;
    if v_s.erros >= c_trava then
      return v_travou;
    end if;
    if v_s.erros % 5 = 0 then
      return jsonb_build_object('ok', false, 'motivo', 'espera',
        'segundos', ceil(extract(epoch from v_s.espera_ate - now()))::int);
    end if;
    -- `trava`: no último bloco a tela avisa que a próxima parada é a trava
    return jsonb_build_object('ok', false, 'motivo', 'senha', 'restantes', 5 - (v_s.erros % 5),
      'trava', v_s.erros > c_trava - 5);
  end if;
  update administracao_senha set erros = 0, espera_ate = null where restaurante_id = v_rest;
  insert into administracao_aberta (usuario, sessao, restaurante_id, ate)
       values (auth.uid(), v_sessao, v_rest, v_ate)
  on conflict (usuario, sessao) do update set ate = excluded.ate, restaurante_id = excluded.restaurante_id;
  -- faxina: o que venceu há mais de um dia
  delete from administracao_aberta where ate < now() - interval '1 day';
  return jsonb_build_object('ok', true, 'ate', v_ate);
end $$;

-- ── 2) OS AJUSTES DA ADMINISTRAÇÃO ───────────────────────────────────
-- Os documentos `prefs`, `pessoas`, `senhasEquipe` e `usoEquipe` são gravados
-- também por telas LIVRES (o primeiro uso, a senha que a pessoa cria, o nome
-- parado há 60 dias que sai sozinho). Por isso a regra não é "só com a
-- Administração", e sim o que muda dentro deles. O livre continua livre:
--   prefs         completar o que falta nos dados do estabelecimento;
--   pessoas       acrescentar nome; tirar quem ficou 60 dias de uso sem entrar;
--   senhasEquipe  criar a senha de quem não tem;
--   usoEquipe     marcar que a pessoa entrou.
-- ⚠️ É UM GATILHO, E NÃO UMA LINHA NO salvar_documento: a tabela também aceita
-- gravação direta (a policy doc_upd_v56), que não passa pela função.
-- ⚠️ A FRASE "Abra a Administração" É LIDA PELO APP (docsNaFila.js): a mudança
-- feita sem internet espera na fila até a Administração abrir de novo.
create or replace function _ajuste_pede_administracao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c_prefs constant text[] := array['armazenamentos', 'estadosConservacao', 'etiquetaConfig', 'motivosDescarte',
    'turnosDescarte', 'suporteAtivo', 'suportePermissao', 'autoMinMax', 'diasMin', 'diasMax', 'minMaxPorDiaSemana'];
  c_docs  constant text[] := array['prefs', 'pessoas', 'senhasEquipe', 'usoEquipe'];
  -- ⚠️ mês e dia que existem: com `\d{2}` solto, '2026-11-77' contava como dia
  c_data  constant text := '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$';
  v_hoje  date := (now() at time zone 'America/Recife')::date;
  v_amanha text := to_char(v_hoje + 1, 'YYYY-MM-DD');
  v_ontem  text := to_char(v_hoje - 2, 'YYYY-MM-DD');
  v_de    jsonb;
  v_para  jsonb;
  v_outro jsonb;
  v_uso   text;
  k       text;
begin
  -- o servidor (sem login), a Aurum e a Administração aberta passam
  if auth.uid() is null or coalesce(sou_super_admin(), false) or coalesce(meu_cargo(), '') = 'diretoria' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.chave = any (c_docs) then raise exception 'Abra a Administração para apagar os ajustes da casa.'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and (new.chave is distinct from old.chave or new.restaurante_id is distinct from old.restaurante_id) then
    raise exception 'O documento não troca de nome.';
  end if;
  if new.chave <> all (c_docs) then return new; end if;

  v_de   := case when tg_op = 'UPDATE' then old.dados end;
  v_para := new.dados;

  if new.chave = 'prefs' then
    if tg_op = 'INSERT' then return new; end if; -- conta nova
    foreach k in array c_prefs loop
      if coalesce(v_para -> k, 'null'::jsonb) is distinct from coalesce(v_de -> k, 'null'::jsonb) then
        raise exception 'Abra a Administração para mudar os ajustes da casa.';
      end if;
    end loop;
    if jsonb_typeof(v_de -> 'estabelecimento') = 'object' then
      for k in select jsonb_object_keys(v_de -> 'estabelecimento') loop
        -- a cidade vem do cadastro, e o cartão do primeiro uso deixa corrigir
        -- enquanto o endereço não foi preenchido
        if btrim(coalesce(v_de -> 'estabelecimento' ->> k, '')) <> ''
           and not (k = 'cidade' and btrim(coalesce(v_de -> 'estabelecimento' ->> 'endereco', '')) = '')
           and (v_para -> 'estabelecimento' -> k) is distinct from (v_de -> 'estabelecimento' -> k) then
          raise exception 'Abra a Administração para mudar os dados do estabelecimento.';
        end if;
      end loop;
    end if;
    return new;
  end if;

  if new.chave = 'pessoas' then
    if jsonb_typeof(v_de) is distinct from 'array' then return new; end if;
    if jsonb_typeof(v_para) is distinct from 'array' then
      raise exception 'Abra a Administração para mudar a equipe.';
    end if;
    select dados into v_outro from documentos where restaurante_id = new.restaurante_id and chave = 'usoEquipe';
    for k in select value from jsonb_array_elements_text(v_de) except select value from jsonb_array_elements_text(v_para) loop
      v_uso := v_outro -> 'nomes' ->> k;
      -- 60 dias de uso da cozinha sem a pessoa entrar (utils/usoEquipe.js): sai
      -- sozinha. ⚠️ Dias DIFERENTES, e nenhum do futuro: não dá para fabricar.
      if coalesce(v_uso, '') !~ c_data or (
        select count(distinct d) from jsonb_array_elements_text(
            case when jsonb_typeof(v_outro -> 'dias') = 'array' then v_outro -> 'dias' else '[]'::jsonb end) d
         where d ~ c_data and d > v_uso and d <= v_amanha) < 60 then
        raise exception 'Abra a Administração para tirar um nome da equipe.';
      end if;
    end loop;
    return new;
  end if;

  if new.chave = 'senhasEquipe' then
    if jsonb_typeof(v_de) is distinct from 'object' then return new; end if;
    select dados into v_outro from documentos where restaurante_id = new.restaurante_id and chave = 'pessoas';
    for k in select jsonb_object_keys(v_de) loop
      if coalesce(v_de -> k, 'null'::jsonb) <> 'null'::jsonb
         and (jsonb_typeof(v_para) is distinct from 'object' or (v_para -> k) is distinct from (v_de -> k))
         -- a de quem já saiu da equipe pode sair
         and (jsonb_typeof(v_outro) is distinct from 'array' or v_outro ? k) then
        raise exception 'Abra a Administração para zerar a senha de alguém.';
      end if;
    end loop;
    return new;
  end if;

  -- usoEquipe: a data de um nome não volta para trás, e nome novo começa agora.
  -- Sem isso dava para envelhecer a data de alguém e tirá-lo como "parado".
  -- (data do futuro, de aparelho adiantado, pode ser corrigida para hoje)
  if jsonb_typeof(v_para -> 'nomes') = 'object' then
    for k in select jsonb_object_keys(v_para -> 'nomes') loop
      v_uso := coalesce(v_de -> 'nomes' ->> k, '');
      if coalesce(v_para -> 'nomes' ->> k, '') is distinct from v_uso
         and coalesce(v_para -> 'nomes' ->> k, '') < (case when v_uso ~ c_data and v_uso <= v_amanha then v_uso else v_ontem end) then
        raise exception 'Abra a Administração para mudar o último uso de alguém.';
      end if;
    end loop;
  end if;
  return new;
end $$;
revoke all on function _ajuste_pede_administracao() from public, anon, authenticated;

drop trigger if exists trg_ajuste_pede_administracao on documentos;
create trigger trg_ajuste_pede_administracao before insert or update or delete on documentos
  for each row execute function _ajuste_pede_administracao();

-- O relatório de etiquetas (quem imprimiu, quanto, quando) também: era a única
-- leitura de gestão que o banco entregava com a Administração fechada.
create or replace function relatorio_etiquetas(p_de date, p_ate date, p_restaurante uuid default null)
returns table(dia date, item text, responsavel text, reimpressao boolean, unidade_id uuid, etiquetas bigint, impressoes bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  rid    uuid;
  v_fixa boolean := false;
  v_uni  uuid;
begin
  if p_de is null or p_ate is null or p_ate < p_de then
    raise exception 'Período inválido.';
  end if;
  if p_ate - p_de > 800 then
    raise exception 'Período longo demais.';
  end if;

  if p_restaurante is not null and coalesce(sou_super_admin(), false) then
    rid := p_restaurante;
  else
    rid := meu_restaurante_id();
    if rid is not null and coalesce(meu_cargo(), '') <> 'diretoria' then
      raise exception 'Abra a Administração para ver o relatório de etiquetas.';
    end if;
    -- a diretoria nunca é presa (M52)
    select coalesce(p.unidade_fixa, false) and p.cargo <> 'diretoria', p.unidade_id
      into v_fixa, v_uni from perfis p where p.id = auth.uid();
  end if;
  if rid is null then
    raise exception 'Conta sem restaurante.';
  end if;

  return query
    select e.dia, e.item, e.responsavel, e.reimpressao, e.unidade_id,
           sum(e.copias)::bigint, count(*)::bigint
      from etiquetas_impressoes e
     where e.restaurante_id = rid
       and e.dia between p_de and p_ate
       and (not coalesce(v_fixa, false) or e.unidade_id is not distinct from v_uni)
     group by e.dia, e.item, e.responsavel, e.reimpressao, e.unidade_id
     order by e.dia;
end $$;

-- ── 3) "ESQUECI MINHA SENHA" ─────────────────────────────────────────
-- O limite era por e-mail. Com isso: (a) quem sabia o CNPJ, que é público,
-- testava quantos e-mails quisesse; (b) quem sabia o e-mail do dono gastava as 5
-- tentativas dele a cada 15 minutos, e o dono não conseguia recuperar a senha.
-- Agora conta os ERROS DE QUEM TENTA, pelo endereço de internet, e o par certo
-- passa sempre que quem tenta está dentro do limite dele.
-- ⚠️ `cf-connecting-ip` é posto pelo Cloudflare e não dá para forjar (testado em
-- 23/12/2026: o pedido volta 403). O x-forwarded-for dá: por isso não é usado.
-- ⚠️ NEM O E-MAIL NEM O ENDEREÇO FICAM GUARDADOS: só um resumo do endereço, que
-- sai em um dia.
create or replace function _quem_tenta()
returns text language plpgsql stable set search_path = pg_catalog, public as $$
declare v inet;
begin
  v := (nullif(current_setting('request.headers', true), '')::jsonb ->> 'cf-connecting-ip')::inet;
  if v is null then return null; end if;
  -- no IPv6 uma casa tem o bloco /64 inteiro: trocar o final não vale como outro
  if family(v) = 6 then v := network(set_masklen(v, 64)); end if;
  return md5('aurum:' || v::text);
exception when others then return null;
end $$;
revoke all on function _quem_tenta() from public, anon, authenticated;

alter table recuperacao_tentativas alter column email drop not null;
alter table recuperacao_tentativas add column if not exists quem text;
create index if not exists idx_rec_tent_quem on recuperacao_tentativas (quem, quando desc);
delete from recuperacao_tentativas; -- as antigas guardavam o e-mail, e só valiam 15 minutos

create or replace function recuperacao_permitida(p_email text, p_cnpj text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_cnpj  text := regexp_replace(coalesce(p_cnpj, ''), '[^0-9]', '', 'g');
  -- sem o endereço (chamada de dentro do banco), conta pelo e-mail, como antes
  v_quem  text := coalesce(_quem_tenta(), md5('aurum:e-mail:' || lower(btrim(coalesce(p_email, '')))));
begin
  if v_email = '' or length(v_cnpj) <> 14 then
    return false;
  end if;
  -- um de cada vez por endereço: 50 chamadas juntas liam a mesma contagem
  perform pg_advisory_xact_lock(hashtext('recuperacao:' || v_quem));
  if (select count(*) from recuperacao_tentativas
       where quem = v_quem and quando > now() - interval '15 minutes') >= 8 then
    -- ⚠️ Erro, não `false`: a tela precisa dizer "espere um pouco". Um `false`
    -- viraria "e-mail e CNPJ não conferem", com os dados certos.
    raise exception 'Muitas tentativas. Espere 15 minutos e tente de novo.';
  end if;

  if exists (
    select 1
      from auth.users u
      join perfis p        on p.id = u.id
      join restaurantes r  on r.id = p.restaurante_id
     where lower(u.email) = v_email
       and coalesce(p.ativo, true) = true
       -- só a conta dona: as de equipe não têm caixa de entrada
       and p.cargo = 'diretoria'
       and regexp_replace(coalesce(r.cnpj, ''), '[^0-9]', '', 'g') = v_cnpj
  ) then
    return true;
  end if;

  insert into recuperacao_tentativas (quem) values (v_quem);
  delete from recuperacao_tentativas where quando < now() - interval '1 day';
  return false;
end $$;
-- quem esqueceu a senha não está logado: esta é a exceção de propósito (M35)
revoke all on function recuperacao_permitida(text, text) from public;
grant execute on function recuperacao_permitida(text, text) to anon, authenticated;

-- ── 4) O PAINEL DA AURUM: o código vale 12 horas ─────────────────────
-- A sessão com as duas etapas não vencia nunca: celular perdido com o painel
-- aberto dava acesso a todos os clientes, para sempre. O token traz a hora do
-- último código (`amr`), e digitar o código de novo a renova.
-- ⚠️ PARIDADE: HORAS_DO_CODIGO em src/utils/duasEtapas.js (a tela pede um pouco
-- antes) e a função de servidor `restaurante`.
create or replace function sou_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    auth.uid() = '318071c2-49c0-41d0-89aa-235f0672e1ad'::uuid
    and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    and exists (
      select 1 from jsonb_array_elements(
          case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) m
       where m ->> 'method' = 'totp'
         and coalesce((m ->> 'timestamp')::bigint, 0) > extract(epoch from now())::bigint - 12 * 3600),
    false)
$$;

-- ── 5) A VAGA DO APARELHO QUE SAIU ───────────────────────────────────
-- "Sair" sem internet, ou a troca da senha, encerra o login mas não avisava a
-- lista: a vaga ficava presa 30 dias. O login que não existe mais não ocupa vaga.
-- ⚠️ Quem avisou que pagou (pedido_em) fica, para a Aurum ver no painel.
create or replace function _aparelho_saiu(a aparelhos)
returns boolean language sql stable security definer set search_path = public as $$
  select a.pedido_em is null and not exists (select 1 from auth.sessions s where s.id = a.sessao)
$$;
revoke all on function _aparelho_saiu(aparelhos) from public, anon, authenticated;

create or replace function registrar_aparelho(p_nome text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_rid    uuid := meu_restaurante_id();
  v_sessao uuid := sessao_atual();
  v_limite int;
  v_extras int;
  v_usados int;
  v_id     uuid;
  v_sit    text;
  v_dono   uuid;
  v_pedido timestamptz;
  v_nome   text := left(coalesce(nullif(trim(p_nome), ''), 'Aparelho'), 60);
begin
  if auth.uid() is null then raise exception 'Não autenticado.'; end if;
  -- o suporte da Aurum e a conta sem restaurante não ocupam vaga
  if coalesce(sou_super_admin(), false) or v_rid is null or v_sessao is null then
    return jsonb_build_object('situacao', 'isento');
  end if;

  perform 1 from restaurantes where id = v_rid for update;
  v_limite := limite_de_aparelhos(v_rid);
  select coalesce(aparelhos_extras, 0) into v_extras from restaurantes where id = v_rid;

  -- libera a vaga sozinho: parado há mais de 30 dias (o celular que quebrou, o
  -- app reinstalado sem "Sair") ou com o login encerrado (M68). Se ele voltar,
  -- entra de novo como qualquer aparelho — se houver vaga.
  delete from aparelhos a
   where a.restaurante_id = v_rid and a.sessao <> v_sessao
     and (a.visto_em < now() - interval '30 days' or _aparelho_saiu(a));

  select id, situacao, restaurante_id, pedido_em into v_id, v_sit, v_dono, v_pedido
    from aparelhos where sessao = v_sessao;
  -- a mesma sessão noutra conta não existe; se existir, recomeça do zero
  if v_id is not null and v_dono <> v_rid then
    delete from aparelhos where id = v_id;
    v_id := null; v_sit := null; v_pedido := null;
  end if;

  -- tirado pela Administração: o aparelho sai da conta
  if v_sit = 'removido' then
    return jsonb_build_object('situacao', 'removido');
  end if;

  select count(*) into v_usados from aparelhos
   where restaurante_id = v_rid and situacao = 'ativo' and id is distinct from v_id;

  if v_sit = 'ativo' then
    update aparelhos set visto_em = now(), nome = v_nome where id = v_id;
    return jsonb_build_object('situacao', 'ativo', 'usados', v_usados + 1, 'limite', v_limite, 'extras', v_extras);
  end if;

  -- novo, ou esperando: entra se houver vaga
  if v_limite is null or v_usados < v_limite then
    if v_id is null then
      insert into aparelhos (restaurante_id, sessao, usuario, nome) values (v_rid, v_sessao, auth.uid(), v_nome);
    else
      -- ⚠️ o pedido (pedido_em) FICA: se ele já pagou e uma vaga abriu, a
      -- Aurum ainda vê o pagamento no painel e decide
      update aparelhos set situacao = 'ativo', visto_em = now(), nome = v_nome where id = v_id;
    end if;
    return jsonb_build_object('situacao', 'ativo', 'usados', v_usados + 1, 'limite', v_limite, 'extras', v_extras);
  end if;

  if v_id is null then
    insert into aparelhos (restaurante_id, sessao, usuario, nome, situacao)
      values (v_rid, v_sessao, auth.uid(), v_nome, 'aguardando');
  else
    update aparelhos set visto_em = now(), nome = v_nome where id = v_id;
  end if;
  return jsonb_build_object('situacao', 'aguardando', 'usados', v_usados, 'limite', v_limite,
    'extras', v_extras, 'pedido_em', v_pedido);
end $$;

create or replace function meus_aparelhos()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_rid uuid := meu_restaurante_id();
begin
  if auth.uid() is null or v_rid is null then raise exception 'Sem restaurante.'; end if;
  return jsonb_build_object(
    'limite', limite_de_aparelhos(v_rid),
    'extras', (select coalesce(aparelhos_extras, 0) from restaurantes where id = v_rid),
    'lista', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'nome', a.nome, 'situacao', a.situacao,
               'criado_em', a.criado_em, 'visto_em', a.visto_em,
               'pedido_em', a.pedido_em, 'este', a.sessao = sessao_atual())
             order by a.situacao, a.visto_em desc)
        from aparelhos a
       where a.restaurante_id = v_rid and a.situacao <> 'removido'
         and a.visto_em >= now() - interval '30 days' and not _aparelho_saiu(a)), '[]'::jsonb));
end $$;

create or replace function aparelhos_admin()
returns table(id uuid, restaurante_id uuid, nome text, situacao text, criado_em timestamptz, visto_em timestamptz, pedido_em timestamptz, pagador text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not sou_super_admin() then raise exception 'Apenas o administrador do sistema.'; end if;
  return query
    select a.id, a.restaurante_id, a.nome, a.situacao, a.criado_em, a.visto_em, a.pedido_em, a.pagador
      from aparelhos a
     where a.situacao <> 'removido' and (a.visto_em >= now() - interval '30 days' or a.pedido_em is not null)
       and not _aparelho_saiu(a)
     order by a.restaurante_id, a.situacao, a.visto_em desc;
end $$;

-- ── 6) O VISITANTE NÃO TEM NADA NAS TABELAS ──────────────────────────
-- As policies já não entregavam nada a quem não entrou; faltava a segunda
-- camada. O que o visitante usa são duas FUNÇÕES (recuperacao_permitida e
-- convite_valido), que não dependem disto.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
-- Quem entrou lê e grava pelas policies; esvaziar tabela, criar gatilho e
-- referência nunca foram do app (e `truncate` não passa por policy nenhuma).
revoke truncate, references, trigger, maintain on all tables in schema public from authenticated;
alter default privileges in schema public revoke truncate, references, trigger, maintain on tables from authenticated;
-- Tabelas sem policy nenhuma: só as funções do banco mexem nelas.
revoke all on admin_exclusoes, admin_log, admin_notas, cobrancas_avulsas, documentos_historico, encargos,
  etiquetas_impressoes, feedback, onboarding, pagamentos, recuperacao_tentativas from authenticated;

-- ── PROVAS (falhou uma, nada é aplicado) ─────────────────────────────
do $$
declare
  v_agora bigint := extract(epoch from now())::bigint;
  v_eu constant text := '318071c2-49c0-41d0-89aa-235f0672e1ad';
  t text;
begin
  -- (a) o painel: só com o código das últimas 12 horas
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_eu, 'aal', 'aal2', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', v_agora - 60)))::text, true);
  if not sou_super_admin() then raise exception 'M68: o código recente não abriu o painel. Abortando.'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_eu, 'aal', 'aal2', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', v_agora - 60),
                      jsonb_build_object('method', 'totp', 'timestamp', v_agora - 13 * 3600)))::text, true);
  if sou_super_admin() then raise exception 'M68: o código de 13 horas atrás abriu o painel. Abortando.'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_eu, 'aal', 'aal1', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', v_agora)))::text, true);
  if sou_super_admin() then raise exception 'M68: só a senha abriu o painel. Abortando.'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_eu, 'aal', 'aal2')::text, true);
  if sou_super_admin() then raise exception 'M68: token sem a hora do código abriu o painel. Abortando.'; end if;
  perform set_config('request.jwt.claims', '', true);

  -- (b) o visitante ficou sem tabela nenhuma, e com as duas funções dele
  select string_agg(c.relname, ', ') into t from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
     and has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate');
  if t is not null then raise exception 'M68: o visitante ainda alcança: %. Abortando.', t; end if;
  if not has_function_privilege('anon', 'recuperacao_permitida(text,text)', 'execute')
     or not has_function_privilege('anon', 'convite_valido(text)', 'execute') then
    raise exception 'M68: o visitante perdeu uma das duas funções dele. Abortando.';
  end if;

  -- (c) o app continua lendo e gravando o que é dele
  foreach t in array array['documentos', 'registros', 'perfis', 'restaurantes', 'etiquetas', 'convites', 'erros_app', 'unidades'] loop
    if not has_table_privilege('authenticated', format('public.%I', t), 'select') then
      raise exception 'M68: quem entrou perdeu a leitura de %. Abortando.', t;
    end if;
  end loop;

  -- (d) a recuperação recusa lixo e trava quem insiste
  perform set_config('request.headers', '{"cf-connecting-ip":"203.0.113.7"}', true);
  if recuperacao_permitida('', '') or recuperacao_permitida('ninguem@exemplo.com', '123') then
    raise exception 'M68: a recuperação aceitou lixo. Abortando.';
  end if;
  begin
    for i in 1..9 loop perform recuperacao_permitida('sonda' || i || '@exemplo.com', '11111111111111'); end loop;
    raise exception 'M68: trocar o e-mail escapou da trava. Abortando.';
  exception when others then
    if sqlerrm like 'M68:%' then raise; end if;
  end;
  perform set_config('request.headers', '', true);
end $$;
