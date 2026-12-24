-- =====================================================================
--  MIGRAÇÃO 70 — A FILA SEM INTERNET, DO LADO DO BANCO
--  (24/12/2026, Pacote 4 aprovado pelo dono)
--
--  1. O BANCO DIZ O QUE RECUSOU E POR QUÊ. As três funções que recebem a fila
--     (etiquetas, relatório de etiquetas e desperdício) devolviam só quantos
--     gravaram: zero podia ser "já estava aqui" ou "a conta está sem
--     liberação". Agora: { gravados, recusados: [{ id, motivo }] }.
--  2. O CONTRATO TEM 10 DIAS DE TOLERÂNCIA, e o que foi impresso neles também
--     entra se chegar depois.
--  3. O "ALTERAR" DO DESPERDÍCIO feito sem internet vale pela hora em que a
--     pessoa alterou, e não pela hora em que chegou.
--  4. O DIA DE TRABALHO fica gravado no registro. Mudar o horário do primeiro
--     turno não muda mais o relatório dos meses passados.
--  5. O QUE FOI APAGADO NÃO VOLTA quando outro aparelho manda de novo.
--  6. A TRILHA DE AÇÕES não duplica, e guarda quando a ação foi feita.
--
--  ⚠️ APLICAR ANTES DE PUBLICAR O APP que usa `enviar_*`. As funções antigas
--  (`registrar_*`) continuam: o app instalado se atualiza sozinho, mas não na hora.
--
--  Aplicar:  node scripts/rodar-migracao.mjs 70
--  Conferir: node scripts/pentest-fila.mjs
-- =====================================================================

-- ── 1 e 2. LIBERADA, OU IMPRESSO ENQUANTO ESTAVA ────────────────────────
-- ⚠️ A MESMA RÉGUA de restaurante_pode_escrever: contrato parcelado de quem
-- paga tem 10 dias depois do vencimento.
create or replace function _pode_gravar_etiqueta(p_rid uuid, p_dia date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from restaurantes r
     where r.id = p_rid
       and not coalesce(r.bloqueado, false)
       and (coalesce(restaurante_pode_escrever(p_rid), false)
            or p_dia <= (greatest(
                 r.assinatura_ate + case when r.parcela_contrato is not null and coalesce(r.regime, 'pagante') = 'pagante'
                                         then interval '10 days' else interval '0' end,
                 r.teste_ate, r.cortesia_ate) at time zone 'America/Recife')::date + 1)
  );
$$;

-- ── 5. O QUE FOI APAGADO (só o código, nunca o conteúdo) ────────────────
create table if not exists linhas_apagadas (
  restaurante_id uuid not null references restaurantes(id) on delete cascade,
  tabela         text not null,
  id             uuid not null,
  apagada_em     timestamptz not null default now(),
  primary key (tabela, id)
);
create index if not exists linhas_apagadas_em on linhas_apagadas (apagada_em);
alter table linhas_apagadas enable row level security;
revoke all on linhas_apagadas from public, anon, authenticated;

create or replace function _lembrar_apagadas()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- a casa inteira saiu (apagar_restaurante)? Não há quem mande de novo
  insert into linhas_apagadas (restaurante_id, tabela, id)
  select v.restaurante_id, tg_table_name, v.id from velhas v join restaurantes r on r.id = v.restaurante_id
  on conflict do nothing;
  delete from linhas_apagadas where apagada_em < now() - interval '90 days';
  return null;
end $$;
drop trigger if exists trg_lembrar_apagadas on descartes;
create trigger trg_lembrar_apagadas after delete on descartes
  referencing old table as velhas for each statement execute function _lembrar_apagadas();
drop trigger if exists trg_lembrar_apagadas on etiquetas_impressoes;
create trigger trg_lembrar_apagadas after delete on etiquetas_impressoes
  referencing old table as velhas for each statement execute function _lembrar_apagadas();

-- ── 4. O DIA DE TRABALHO ────────────────────────────────────────────────
-- Da meia-noite ao primeiro turno da casa ainda é o dia anterior.
-- ⚠️ A mesma regra de turnosDaCasa e diaDeTrabalho (src/utils/desperdicio.js)
create or replace function _primeiro_turno(p_rid uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select min(t ->> 'inicio') from documentos d,
           jsonb_array_elements(case when jsonb_typeof(d.dados -> 'turnosDescarte') = 'array' then d.dados -> 'turnosDescarte' else '[]'::jsonb end) t
     where d.restaurante_id = p_rid and d.chave = 'prefs'
       and trim(coalesce(t ->> 'nome', '')) <> '' and coalesce(t ->> 'inicio', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'), '05:00')
$$;
alter table descartes add column if not exists dia_trabalho date;
update descartes d set dia_trabalho = case when d.hora < _primeiro_turno(d.restaurante_id) then d.dia - 1 else d.dia end
 where d.dia_trabalho is null;
alter table descartes alter column dia_trabalho set not null;

-- ── 1. AS TRÊS QUE RECEBEM A FILA ───────────────────────────────────────
-- motivo: 'sem_liberacao' (a conta não estava liberada naquele dia: vale tentar
-- de novo depois), 'data' (fora do prazo aceito) ou 'dados' (falta alguma coisa)
create or replace function enviar_descartes(p_itens jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rid uuid := meu_restaurante_id(); v_primeiro text; v_gravados integer; v_recusados jsonb;
begin
  if auth.uid() is null or rid is null then raise exception 'Sem restaurante.'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'Pedido inválido.'; end if;
  if jsonb_array_length(p_itens) > 200 then
    raise exception 'Lote grande demais: no máximo 200 registros por chamada.';
  end if;
  if (select count(*) from descartes where restaurante_id = rid and criado_em > now() - interval '1 day') >= 2000 then
    raise exception 'Limite diário de registros de desperdício atingido. Fale com a Aurum.';
  end if;
  v_primeiro := _primeiro_turno(rid);
  with linhas as materialized (
    select l.*, (l.quando at time zone 'America/Recife')::date as dia,
           to_char(l.quando at time zone 'America/Recife', 'HH24:MI') as hora
      from (select (e->>'id')::uuid as id,
                   least(coalesce((e->>'quando')::timestamptz, now()), now()) as quando,
                   left(coalesce(e->>'turno', ''), 20) as turno,
                   nullif(left(coalesce(e->>'item_id', ''), 80), '') as item_id,
                   left(trim(coalesce(e->>'item_nome', '')), 120) as item_nome,
                   (e->>'quantidade')::numeric as quantidade,
                   e->>'unidade' as unidade,
                   left(trim(coalesce(e->>'motivo', '')), 300) as motivo,
                   left(trim(coalesce(e->>'responsavel', '')), 80) as responsavel
              from jsonb_array_elements(p_itens) e) l
  ), julgadas as materialized (
    select l.*, case
      when exists (select 1 from descartes d where d.id = l.id and d.restaurante_id = rid)
        or exists (select 1 from linhas_apagadas a where a.tabela = 'descartes' and a.id = l.id and a.restaurante_id = rid) then 'repetido'
      when l.id is null or l.item_nome = '' or l.motivo = '' or coalesce(l.quantidade, 0) <= 0 or l.quantidade > 100000
        or coalesce(l.unidade, '') not in ('kg', 'g', 'unid') then 'dados'
      when l.quando < now() - interval '30 days' then 'data'
      when not coalesce(_pode_gravar_etiqueta(rid, l.dia), false) then 'sem_liberacao'
      end as recusa
      from linhas l
  ), novas as (
    insert into descartes (id, restaurante_id, quando, dia, hora, dia_trabalho, turno, item_id, item_nome,
                           quantidade, unidade, motivo, responsavel, usuario, sessao)
    select j.id, rid, j.quando, j.dia, j.hora, case when j.hora < v_primeiro then j.dia - 1 else j.dia end,
           j.turno, j.item_id, j.item_nome, round(j.quantidade, 3), j.unidade, j.motivo, j.responsavel,
           auth.uid(), sessao_atual()
      from julgadas j where j.recusa is null
    on conflict (id) do nothing
    returning 1
  )
  select (select count(*) from novas),
         (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'motivo', j.recusa)), '[]'::jsonb)
            from julgadas j where j.recusa <> 'repetido')
    into v_gravados, v_recusados;
  return jsonb_build_object('gravados', v_gravados, 'recusados', v_recusados);
end $$;

create or replace function enviar_impressoes(p_itens jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rid uuid := meu_restaurante_id(); v_fixa boolean; v_uni uuid;
  v_gravados integer; v_copias integer; v_recusados jsonb;
begin
  if auth.uid() is null or rid is null then raise exception 'Sem restaurante.'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'Pedido inválido.'; end if;
  if jsonb_array_length(p_itens) > 200 then
    raise exception 'Lote grande demais: no máximo 200 itens por chamada.';
  end if;
  if (select count(*) from etiquetas_impressoes where restaurante_id = rid and criado_em > now() - interval '1 day') >= 5000 then
    raise exception 'Limite diário do relatório de etiquetas atingido. Fale com a Aurum.';
  end if;
  -- ⚠️ conta presa a uma unidade (M48): vale a unidade DELA, não a que o
  -- aparelho mandou. A diretoria nunca é presa (M52).
  select unidade_fixa and cargo <> 'diretoria', unidade_id into v_fixa, v_uni from perfis where id = auth.uid();

  with linhas as materialized (
    select (e->>'id')::uuid as id, (e->>'dia')::date as dia, left(coalesce(e->>'hora', ''), 5) as hora,
           left(coalesce(e->>'item', ''), 120) as item, left(coalesce(e->>'responsavel', ''), 80) as responsavel,
           least(greatest(coalesce((e->>'copias')::integer, 1), 1), 200) as copias,
           coalesce((e->>'reimpressao')::boolean, false) as reimpressao,
           case when coalesce(e->>'unidade', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                then (e->>'unidade')::uuid end as unidade
      from jsonb_array_elements(p_itens) e
  ), julgadas as materialized (
    select l.*, case
      when exists (select 1 from etiquetas_impressoes i where i.id = l.id and i.restaurante_id = rid)
        or exists (select 1 from linhas_apagadas a where a.tabela = 'etiquetas_impressoes' and a.id = l.id and a.restaurante_id = rid) then 'repetido'
      when l.id is null or l.dia is null then 'dados'
      when l.dia not between current_date - 400 and current_date + 1 then 'data'
      when not coalesce(_pode_gravar_etiqueta(rid, l.dia), false) then 'sem_liberacao'
      end as recusa
      from linhas l
  ), novas as (
    insert into etiquetas_impressoes (id, restaurante_id, dia, hora, item, responsavel, copias, reimpressao, unidade_id)
    select j.id, rid, j.dia, j.hora, j.item, j.responsavel, j.copias, j.reimpressao,
           (select u.id from unidades u where u.restaurante_id = rid
               and u.id = case when coalesce(v_fixa, false) then v_uni else j.unidade end)
      from julgadas j where j.recusa is null
    on conflict (id) do nothing
    returning copias
  )
  select (select count(*) from novas), (select coalesce(sum(copias), 0) from novas),
         (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'motivo', j.recusa)), '[]'::jsonb)
            from julgadas j where j.recusa <> 'repetido')
    into v_gravados, v_copias, v_recusados;

  if v_copias > 0 then
    update restaurantes set etiquetas_impressas = coalesce(etiquetas_impressas, 0) + v_copias where id = rid;
  end if;
  return jsonb_build_object('gravados', v_gravados, 'copias', v_copias, 'recusados', v_recusados);
end $$;

create or replace function enviar_etiquetas(p_itens jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rid uuid := meu_restaurante_id(); v_gravados integer; v_recusados jsonb;
  uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  data_re constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
begin
  if auth.uid() is null or rid is null then raise exception 'Sem restaurante.'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'Pedido inválido.'; end if;
  if jsonb_array_length(p_itens) > 400 then
    raise exception 'Lote grande demais: no máximo 400 etiquetas por chamada.';
  end if;
  -- ⚠️ M55: teto por dia (a conta legítima fica muito abaixo)
  if (select count(*) from etiquetas where restaurante_id = rid and criado_em > now() - interval '1 day') >= 5000 then
    raise exception 'Limite diário de etiquetas atingido. Fale com a Aurum.';
  end if;

  with linhas as materialized (
    select left(coalesce(e->>'id', ''), 80) as id,
           coalesce(e->>'cozinha', '') as cozinha,
           case when coalesce(e->>'impressaoId', '') ~ uuid_re then (e->>'impressaoId')::uuid end as impressao_id,
           left(nullif(e->>'produtoId', ''), 80) as produto_id,
           left(coalesce(e->>'nome', ''), 120) as nome,
           case when coalesce(e->>'impressoEm', '') ~ data_re then (e->>'impressoEm')::date else current_date end as impresso_em,
           case when coalesce(e->>'validade', '') ~ data_re then (e->>'validade')::date end as validade,
           case when e->>'status' in ('consumida', 'descartada') then e->>'status' else 'valida' end as status,
           (e - 'cozinha') as dados, pg_column_size(e) as tamanho
      from jsonb_array_elements(p_itens) e
  ), julgadas as materialized (
    select l.*, case
      when l.id = '' or l.cozinha !~ '^[a-z]+(#[a-z0-9]{4})?$' or l.tamanho > 2048 then 'dados'
      when coalesce(_pode_gravar_etiqueta(rid, l.impresso_em), false) then null
      when exists (select 1 from etiquetas t where t.restaurante_id = rid and t.id = l.id) then 'repetido'
      else 'sem_liberacao' end as recusa
      from linhas l
  ), novas as (
    insert into etiquetas (restaurante_id, id, cozinha, impressao_id, produto_id, nome, impresso_em, validade, status, dados)
    select rid, j.id, j.cozinha, j.impressao_id, j.produto_id, j.nome, j.impresso_em, j.validade, j.status, j.dados
      from julgadas j where j.recusa is null
    -- o código curto pode se repetir anos depois: a etiqueta velha cede o lugar (M59)
    on conflict (restaurante_id, id) do update
       set cozinha = excluded.cozinha, impressao_id = excluded.impressao_id,
           produto_id = excluded.produto_id, nome = excluded.nome,
           impresso_em = excluded.impresso_em, validade = excluded.validade,
           status = excluded.status, dados = excluded.dados, apagada_em = null,
           criado_em = now(), atualizado_em = now()
     where etiquetas.impresso_em < excluded.impresso_em - 180
       and coalesce(etiquetas.validade, etiquetas.impresso_em) < excluded.impresso_em - 30
    returning 1
  )
  select (select count(*) from novas),
         (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'motivo', j.recusa)), '[]'::jsonb)
            from julgadas j where j.recusa <> 'repetido')
    into v_gravados, v_recusados;
  return jsonb_build_object('gravados', v_gravados, 'recusados', v_recusados);
end $$;

-- As antigas: a mesma gravação, com a resposta que o app antigo entende.
create or replace function registrar_descartes(p_itens jsonb)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(p_itens) is distinct from 'array' then return 0; end if;
  return (enviar_descartes(p_itens) ->> 'gravados')::integer;
end $$;
create or replace function registrar_impressoes(p_itens jsonb)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if meu_restaurante_id() is null or jsonb_typeof(p_itens) is distinct from 'array' then return 0; end if;
  return (enviar_impressoes(p_itens) ->> 'copias')::integer;
end $$;
create or replace function registrar_etiquetas(p_itens jsonb)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if meu_restaurante_id() is null or jsonb_typeof(p_itens) is distinct from 'array' then return 0; end if;
  return (enviar_etiquetas(p_itens) ->> 'gravados')::integer;
end $$;

-- ── 3. O "ALTERAR" DE QUEM REGISTROU ────────────────────────────────────
-- `p_feito_em`: quando a pessoa alterou, pelo relógio que marcou o registro.
-- ⚠️ A hora vem do aparelho, e por isso nada se perde: o registro guarda como
-- estava (`original`), aparece "Alterado na hora", e só o aparelho que
-- registrou altera.
drop function if exists alterar_meu_descarte(uuid, text, text, numeric, text, text);
create or replace function alterar_meu_descarte(p_id uuid, p_item_id text, p_item_nome text, p_quantidade numeric,
                                                p_unidade text, p_motivo text, p_feito_em timestamptz default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare rid uuid := meu_restaurante_id(); v descartes%rowtype;
begin
  if auth.uid() is null or rid is null then raise exception 'Sem restaurante.'; end if;
  select * into v from descartes where id = p_id and restaurante_id = rid for update;
  if not found then raise exception 'Registro não encontrado.'; end if;
  if v.sessao is distinct from sessao_atual() then
    raise exception 'Só dá para alterar o registro feito neste aparelho.';
  end if;
  if v.criado_em < now() - interval '15 minutes'
     and not (coalesce(p_feito_em between v.quando - interval '1 minute' and v.quando + interval '16 minutes', false)
              and v.quando > now() - interval '7 days') then
    raise exception 'Passou o tempo de alterar. Peça à Administração para corrigir.';
  end if;
  if v.editado_em is not null then
    raise exception 'A Administração já corrigiu este registro.';
  end if;
  if trim(coalesce(p_item_nome, '')) = '' or trim(coalesce(p_motivo, '')) = '' then
    raise exception 'Falta o item ou o motivo.';
  end if;
  if p_quantidade is null or p_quantidade <= 0 or p_quantidade > 100000 then raise exception 'Quantidade inválida.'; end if;
  if coalesce(p_unidade, '') not in ('kg', 'g', 'unid') then raise exception 'Unidade inválida.'; end if;
  update descartes
     set original = coalesce(original, jsonb_build_object('item_id', v.item_id, 'item_nome', v.item_nome,
                     'quantidade', v.quantidade, 'unidade', v.unidade, 'motivo', v.motivo)),
         item_id = nullif(left(coalesce(p_item_id, ''), 80), ''),
         item_nome = left(trim(p_item_nome), 120),
         quantidade = round(p_quantidade, 3), unidade = p_unidade,
         motivo = left(trim(p_motivo), 300),
         alterado_em = least(coalesce(p_feito_em, now()), now())
   where id = p_id;
  return true;
end $$;

-- ── 4 e 5. LER E APAGAR O DESPERDÍCIO ───────────────────────────────────
create or replace function descartes_do_periodo(p_de date, p_ate date, p_restaurante uuid default null)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
declare rid uuid := _conta_do_desperdicio(p_restaurante);
begin
  if p_de is null or p_ate is null or p_ate < p_de or p_ate - p_de > 400 then
    raise exception 'Período inválido (até 400 dias).';
  end if;
  return query
    select jsonb_build_object(
             'id', d.id, 'quando', d.quando, 'dia', d.dia, 'hora', d.hora, 'dia_trabalho', d.dia_trabalho, 'turno', d.turno,
             'item_id', d.item_id, 'item_nome', d.item_nome, 'quantidade', d.quantidade,
             'unidade', d.unidade, 'motivo', d.motivo, 'responsavel', d.responsavel,
             'editado_em', d.editado_em, 'alterado_em', d.alterado_em, 'original', d.original)
      from descartes d
     where d.restaurante_id = rid and d.dia between p_de and p_ate
     -- ⚠️ com o id: dois registros no mesmo instante trocavam de página
     order by d.quando desc, d.id
     limit 20000;
end $$;

-- Apaga os registros da lista, e nenhum outro. (A apagar_descartes_periodo fica
-- para o app que ainda não se atualizou.)
create or replace function apagar_descartes(p_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare rid uuid := _conta_do_desperdicio(null); v_n integer;
begin
  if coalesce(cardinality(p_ids), 0) > 1000 then raise exception 'No máximo 1.000 registros por vez.'; end if;
  delete from descartes where restaurante_id = rid and id = any(coalesce(p_ids, '{}'::uuid[]));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── 5. O ITEM APAGADO EM OUTRO APARELHO ─────────────────────────────────
-- A resposta de uma gravação se perdeu no caminho; antes de o aparelho mandar de
-- novo, alguém apagou o item em outro. O reenvio trazia o item de volta. O banco
-- guarda o código de cada mudança que já aplicou, e diz.
create table if not exists documentos_mudancas (
  restaurante_id uuid not null references restaurantes(id) on delete cascade,
  chave          text not null,
  uid            text not null,
  em             timestamptz not null default now(),
  primary key (restaurante_id, chave, uid)
);
alter table documentos_mudancas enable row level security;
revoke all on documentos_mudancas from public, anon, authenticated;

create or replace function _mudancas_aplicadas(p_rid uuid, p_chave text, p_uids text[], p_gravar boolean)
returns text[] language plpgsql security definer set search_path = public as $$
declare v text[] := (select array_agg(distinct left(u, 60)) from unnest(p_uids[1:500]) u where coalesce(u, '') <> '');
begin
  if v is null or not coalesce(p_rid = meu_restaurante_id() or suporte_pode_editar(p_rid), false) then return '{}'; end if;
  if not p_gravar then
    return array(select m.uid from documentos_mudancas m where m.restaurante_id = p_rid and m.chave = p_chave and m.uid = any(v));
  end if;
  insert into documentos_mudancas (restaurante_id, chave, uid) select p_rid, left(p_chave, 120), u from unnest(v) u on conflict do nothing;
  delete from documentos_mudancas where restaurante_id = p_rid and em < now() - interval '40 days';
  return '{}';
end $$;

drop function if exists salvar_documento(uuid, text, jsonb, integer);
create or replace function salvar_documento(p_restaurante uuid, p_chave text, p_dados jsonb, p_versao integer, p_mudancas text[] default null)
returns jsonb language plpgsql set search_path = public as $$
declare v_atual documentos%rowtype; v_ja text[]; v_versao integer;
begin
  if p_chave like '%permissoes' and meu_cargo() is distinct from 'diretoria' then
    raise exception 'Só a diretoria altera as permissões da equipe.';
  end if;
  if p_chave like '%estoques' and meu_cargo() is distinct from 'diretoria' then
    raise exception 'Só a diretoria cria, renomeia ou arquiva estoques.';
  end if;
  if p_chave like '%precos' and coalesce(pode_ver_financeiro(), false) is not true then
    raise exception 'Sem permissão para alterar preços e custos.';
  end if;
  -- ⚠️ M56: o cadastro de itens (prazos que vão na etiqueta) só com a permissão
  if p_chave ~ '(^|::)(produtos|categorias|fichas)$' and not coalesce(pode_na_conta('gerenciarProdutos'), false)
     and not coalesce(sou_super_admin(), false) then
    raise exception 'Sem permissão para alterar o cadastro de itens.';
  end if;

  select * into v_atual from documentos
   where restaurante_id = p_restaurante and chave = p_chave for update;

  if not found then
    insert into documentos (restaurante_id, chave, dados, versao, updated_at)
    values (p_restaurante, p_chave, p_dados, 1, now());
    v_versao := 1;
  else
    if p_mudancas is not null then
      v_ja := _mudancas_aplicadas(p_restaurante, p_chave, p_mudancas, false);
      if cardinality(v_ja) > 0 then
        return jsonb_build_object('ok', false, 'conflito', true, 'ja_aplicadas', to_jsonb(v_ja),
                                  'versao', v_atual.versao, 'dados', v_atual.dados);
      end if;
    end if;
    -- versão -1 = replay do offline: força a gravação e sobe o contador.
    -- ⚠️ coalesce + is distinct from: sem isso, p_versao NULL vira "sem trava".
    if coalesce(p_versao, 0) <> -1
       and coalesce(p_versao, 0) is distinct from coalesce(v_atual.versao, 0) then
      return jsonb_build_object('ok', false, 'conflito', true,
                                'versao', v_atual.versao, 'dados', v_atual.dados);
    end if;
    update documentos
       set dados = p_dados, versao = v_atual.versao + 1, updated_at = now()
     where restaurante_id = p_restaurante and chave = p_chave;
    v_versao := v_atual.versao + 1;
  end if;

  if p_mudancas is not null then perform _mudancas_aplicadas(p_restaurante, p_chave, p_mudancas, true); end if;
  return jsonb_build_object('ok', true, 'versao', v_versao);
end $$;

-- ── 6. A TRILHA DE AÇÕES ────────────────────────────────────────────────
-- `p_codigo`: nasce no aparelho; mandar duas vezes grava uma. `p_ha_segundos`: a
-- ação feita sem internet chega horas depois, e vai ao lado em `feito_em`.
-- ⚠️ HÁ QUANTO TEMPO, e não a hora do aparelho: relógio errado erra a hora, mas
-- não o tempo que passou. A hora que vale (`ts`, `data`, `hora`) segue a do banco.
drop function if exists registrar_auditoria(text, text);
create or replace function registrar_auditoria(p_acao text, p_detalhe text default null, p_codigo text default null, p_ha_segundos integer default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_rid uuid; v_nome text; v_cargo text;
begin
  select restaurante_id, nome, cargo into v_rid, v_nome, v_cargo
    from perfis where id = auth.uid() and coalesce(ativo, true);
  if v_rid is null then return; end if;   -- sem perfil ativo: não registra (e não falha o app)

  insert into registros (id, restaurante_id, tipo, ts, dados, deleted)
  values (
    case when coalesce(p_codigo, '') ~ '^[A-Za-z0-9_-]{8,80}$' then md5(v_rid::text || ':' || p_codigo)
         else encode(gen_random_bytes(8), 'hex') end,
    v_rid, 'auditoria', (extract(epoch from now()) * 1000)::bigint,
    jsonb_build_object(
      'acao', left(coalesce(p_acao, ''), 200),
      'detalhe', left(coalesce(p_detalhe, ''), 400),
      'usuario', coalesce(v_nome, '—'),   -- <<< vem do BANCO, não do cliente
      'cargo', coalesce(v_cargo, '—'),
      'data', to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
      'hora', to_char(now() at time zone 'America/Sao_Paulo', 'HH24:MI')
    ) || case when p_ha_segundos between 300 and 60 * 86400
              then jsonb_build_object('feito_em', to_char((now() - make_interval(secs => p_ha_segundos)) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'))
              else '{}'::jsonb end,
    false
  )
  on conflict (id) do nothing;
end $$;

-- ── PERMISSÕES ──────────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'enviar_descartes(jsonb)', 'enviar_impressoes(jsonb)', 'enviar_etiquetas(jsonb)', 'apagar_descartes(uuid[])',
    'alterar_meu_descarte(uuid,text,text,numeric,text,text,timestamptz)', 'registrar_auditoria(text,text,text,integer)',
    'salvar_documento(uuid,text,jsonb,integer,text[])', '_mudancas_aplicadas(uuid,text,text[],boolean)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  revoke all on function _primeiro_turno(uuid) from public, anon, authenticated;
  revoke all on function _lembrar_apagadas() from public, anon, authenticated;
end $$;

-- ── PROVAS (falhou uma, nada é aplicado) ─────────────────────────────
do $$
declare
  v_eu uuid := gen_random_uuid(); v_sessao uuid := gen_random_uuid(); a uuid; b uuid;
  d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid(); i1 uuid := gen_random_uuid();
  n int; j jsonb; t text;
begin
  -- ⚠️ TUDO AQUI DENTRO SE DESFAZ no 'PROVAS_OK'
  begin
    insert into auth.users (id, email) values (v_eu, 'prova-m70@exemplo.invalid');
    insert into restaurantes (nome, produto, teste_ate) values ('Prova M70 A', 'etiquetas', now() + interval '1 day') returning id into a;
    insert into restaurantes (nome, produto, teste_ate) values ('Prova M70 B', 'etiquetas', now() + interval '1 day') returning id into b;
    insert into perfis (id, restaurante_id, nome, cargo, ativo) values (v_eu, a, 'Dono', 'diretoria', true);
    insert into documentos (restaurante_id, chave, dados, versao) values
      (a, 'prefs', '{"turnosDescarte":[{"nome":"Noite","inicio":"17:00"},{"nome":"Dia","inicio":"07:00"},{"nome":"","inicio":"01:00"}]}', 1),
      (a, 'pessoas', '["Ana"]', 1);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_eu, 'role', 'authenticated', 'session_id', v_sessao)::text, true);
    execute 'set local role authenticated';

    -- (a) grava, diz o que recusou, e o repetido não é recusa
    j := enviar_descartes(jsonb_build_array(
      jsonb_build_object('id', d1, 'quando', now(), 'item_nome', 'Arroz', 'quantidade', 1, 'unidade', 'kg', 'motivo', 'Sobra'),
      jsonb_build_object('id', d2, 'quando', now() - interval '40 days', 'item_nome', 'Feijão', 'quantidade', 1, 'unidade', 'kg', 'motivo', 'Sobra'),
      jsonb_build_object('id', gen_random_uuid(), 'quando', now(), 'item_nome', '', 'quantidade', 1, 'unidade', 'kg', 'motivo', 'Sobra')));
    if (j ->> 'gravados') <> '1' or (select string_agg(x ->> 'motivo', ',' order by x ->> 'motivo') from jsonb_array_elements(j -> 'recusados') x) <> 'dados,data' then
      raise exception 'M70: desperdício respondeu %', j;
    end if;
    j := enviar_descartes(jsonb_build_array(jsonb_build_object('id', d1, 'quando', now(), 'item_nome', 'Arroz', 'quantidade', 1, 'unidade', 'kg', 'motivo', 'Sobra')));
    if j <> '{"gravados":0,"recusados":[]}'::jsonb then raise exception 'M70: o repetido respondeu %', j; end if;
    j := enviar_impressoes(jsonb_build_array(jsonb_build_object('id', i1, 'dia', current_date, 'item', 'Arroz', 'copias', 3)));
    if (j ->> 'gravados') <> '1' or (j ->> 'copias') <> '3' then raise exception 'M70: impressão respondeu %', j; end if;
    j := enviar_etiquetas('[{"id":"PROVAM70","cozinha":"producao","nome":"Arroz"},{"id":"PROVAM71","cozinha":"??"}]');
    if (j ->> 'gravados') <> '1' or (j -> 'recusados' -> 0 ->> 'motivo') <> 'dados' then raise exception 'M70: etiqueta respondeu %', j; end if;
    if registrar_etiquetas('[{"id":"PROVAM70","cozinha":"producao","nome":"Arroz"}]') <> 0 then raise exception 'M70: a função antiga mudou.'; end if;

    -- (b) o "Alterar" que chegou tarde: vale a hora em que foi feito
    execute 'reset role';
    update descartes set criado_em = now() - interval '5 hours', quando = now() - interval '5 hours' where id = d1;
    execute 'set local role authenticated';
    begin perform alterar_meu_descarte(d1, null, 'Arroz', 2, 'kg', 'Sobra'); raise exception 'M70: alterou fora do prazo.';
    exception when others then if sqlerrm like 'M70:%' then raise; end if; end;
    begin perform alterar_meu_descarte(d1, null, 'Arroz', 2, 'kg', 'Sobra', now() - interval '4 hours'); raise exception 'M70: alterou uma hora depois.';
    exception when others then if sqlerrm like 'M70:%' then raise; end if; end;
    perform alterar_meu_descarte(d1, null, 'Arroz', 2, 'kg', 'Sobra', now() - interval '5 hours' + interval '4 minutes');

    -- (c) o mesmo documento: a mudança que já entrou não entra de novo
    j := salvar_documento(a, 'pessoas', '["Ana","Bia"]', 1, array['u1']);
    if not (j ->> 'ok')::boolean then raise exception 'M70: não gravou a mudança: %', j; end if;
    j := salvar_documento(a, 'pessoas', '["Ana","Bia"]', 2, array['u1', 'u2']);
    if (j ->> 'ok')::boolean or (j -> 'ja_aplicadas') <> '["u1"]'::jsonb then raise exception 'M70: aplicou duas vezes: %', j; end if;
    j := salvar_documento(a, 'pessoas', '["Ana","Bia","Caio"]', 2);
    if not (j ->> 'ok')::boolean then raise exception 'M70: o app antigo parou de gravar: %', j; end if;
    if _mudancas_aplicadas(b, 'pessoas', array['u9'], true) <> '{}' then raise exception 'M70: respondeu por outra casa.'; end if;

    -- (d) a trilha: duas vezes a mesma ação, uma linha
    perform registrar_auditoria('fez', 'x', '1766600000000_ab12', 10800);
    perform registrar_auditoria('fez', 'x', '1766600000000_ab12', 10800);
    perform registrar_auditoria('fez outra', 'y');
    execute 'reset role';
    select count(*) into n from registros where restaurante_id = a and tipo = 'auditoria';
    if n <> 2 then raise exception 'M70: a trilha ficou com % linhas.', n; end if;
    select count(*) into n from registros where restaurante_id = a and dados ? 'feito_em';
    if n <> 1 then raise exception 'M70: a hora da ação não ficou na trilha.'; end if;
    if exists (select 1 from documentos_mudancas where restaurante_id = b) then raise exception 'M70: gravou em outra casa.'; end if;

    -- (e) apagar exige a Administração; apagado não volta
    execute 'set local role authenticated';
    begin perform apagar_descartes(array[d1]); raise exception 'M70: apagou com a Administração fechada.';
    exception when others then if sqlerrm like 'M70:%' then raise; end if; end;
    execute 'reset role';
    insert into administracao_aberta (usuario, sessao, restaurante_id, ate) values (v_eu, v_sessao, a, now() + interval '5 minutes');
    execute 'set local role authenticated';
    if apagar_descartes(array[d1, d2]) <> 1 then raise exception 'M70: não apagou o registro da lista.'; end if;
    j := enviar_descartes(jsonb_build_array(jsonb_build_object('id', d1, 'quando', now(), 'item_nome', 'Arroz', 'quantidade', 1, 'unidade', 'kg', 'motivo', 'Sobra')));
    if j <> '{"gravados":0,"recusados":[]}'::jsonb then raise exception 'M70: o apagado voltou: %', j; end if;
    execute 'reset role';

    -- (f) o dia de trabalho segue o primeiro turno da casa (07:00)
    if _primeiro_turno(a) <> '07:00' or _primeiro_turno(b) <> '05:00' then raise exception 'M70: primeiro turno % e %', _primeiro_turno(a), _primeiro_turno(b); end if;
    execute 'set local role authenticated';
    perform enviar_descartes(jsonb_build_array(jsonb_build_object('id', d2, 'quando', ((current_date - 2) || ' 06:30')::timestamp at time zone 'America/Recife',
      'item_nome', 'Pão', 'quantidade', 1, 'unidade', 'unid', 'motivo', 'Sobra')));
    execute 'reset role';
    select dia - dia_trabalho into n from descartes where id = d2;
    if n is distinct from 1 then raise exception 'M70: 06:30 caiu no dia errado (%).', n; end if;

    -- (g) sem liberação: recusa o de hoje, aceita o da tolerância do contrato
    update restaurantes set teste_ate = null, assinatura_ate = now() - interval '12 days', parcela_contrato = 1, regime = 'pagante' where id = a;
    if restaurante_pode_escrever(a) then raise exception 'M70: a conta da prova ainda grava.'; end if;
    if not _pode_gravar_etiqueta(a, current_date - 3) or _pode_gravar_etiqueta(a, current_date) then raise exception 'M70: a tolerância do contrato saiu errada.'; end if;
    update restaurantes set parcela_contrato = null where id = a;
    if _pode_gravar_etiqueta(a, current_date - 3) then raise exception 'M70: deu tolerância a quem não tem contrato.'; end if;
    execute 'set local role authenticated';
    j := enviar_etiquetas(jsonb_build_array(jsonb_build_object('id', 'PROVAM72', 'cozinha', 'producao', 'impressoEm', current_date),
                                            jsonb_build_object('id', 'PROVAM70', 'cozinha', 'producao', 'impressoEm', current_date)));
    if j <> '{"gravados":0,"recusados":[{"id":"PROVAM72","motivo":"sem_liberacao"}]}'::jsonb then raise exception 'M70: sem liberação respondeu %', j; end if;
    execute 'reset role';

    -- (h) apagar a casa inteira continua funcionando (quem apaga é o servidor)
    perform set_config('request.jwt.claims', '', true);
    delete from restaurantes where id = a;
    if exists (select 1 from linhas_apagadas where restaurante_id = a) then raise exception 'M70: sobrou resto da casa apagada.'; end if;
    raise exception 'PROVAS_OK';
  exception when others then
    if sqlerrm <> 'PROVAS_OK' then raise; end if;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  select string_agg(p.proname, ', ') into t from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
     and p.proname in ('enviar_descartes', 'enviar_impressoes', 'enviar_etiquetas', 'registrar_descartes', 'registrar_impressoes', 'registrar_etiquetas',
       'apagar_descartes', 'alterar_meu_descarte', 'registrar_auditoria', 'salvar_documento', '_mudancas_aplicadas', '_primeiro_turno', '_pode_gravar_etiqueta');
  if t is not null then raise exception 'M70: o visitante alcança: %. Abortando.', t; end if;
  if exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
              and table_name in ('linhas_apagadas', 'documentos_mudancas') and grantee in ('anon', 'authenticated')) then
    raise exception 'M70: tabela interna aberta. Abortando.';
  end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
              and proname in ('salvar_documento', 'registrar_auditoria', 'alterar_meu_descarte') group by proname having count(*) > 1) then
    raise exception 'M70: ficaram duas versões da mesma função. Abortando.';
  end if;
end $$;
