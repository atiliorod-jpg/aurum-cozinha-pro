-- =====================================================================
--  MIGRAÇÃO 69 — PERMISSÕES E ACEITE (24/12/2026, Pacote 2 aprovado pelo dono)
--
--  1) a Aurum só LÊ os dados de uma casa com a autorização dela, e a entrada
--     fica gravada no histórico do cliente antes da primeira leitura;
--  2) devolver uma versão antiga pede a autorização de editar, e aparece no
--     histórico do cliente;
--  3) o aceite dos Termos numa tabela só dele, com a hora do servidor;
--  4) a conta aberta pela Aurum sabe se ainda usa a senha inicial;
--  5) o livro interno da Aurum guarda só marcas, nunca o conteúdo;
--  6) o motivo do desconto e o da cortesia saem da linha que o cliente baixa.
--
--  Aplicar:   node scripts/rodar-migracao.mjs 69
--  Conferir:  node scripts/pentest-permissoes.mjs
--  ⚠️ As provas no fim rodam DENTRO da migração: se uma falha, nada é aplicado.
--  O painel exige o código do aplicativo, então a parte da Aurum só dá para
--  provar aqui, com a casa inventada que se desfaz no fim.
-- =====================================================================

-- ── 1) A AURUM SÓ ENTRA COM AUTORIZAÇÃO, E A ENTRADA FICA GRAVADA ─────
-- Antes a autorização era conferida só na tela: pela conta da Aurum, o banco
-- entregava tudo de todos, sem registro nenhum.
-- São duas condições JUNTAS: o cliente autorizou (prefs, por 24 h, e só ele
-- grava ali) E a visita foi aberta. Quem abre a visita é uma função que grava
-- antes no histórico do cliente: não há leitura sem registro.
create table if not exists suporte_visitas (
  restaurante_id uuid not null references restaurantes(id) on delete cascade,
  -- 'copia' é a cópia de segurança antes de apagar a conta a pedido do cliente
  tipo           text not null default 'suporte' check (tipo in ('suporte', 'copia')),
  aberta_em      timestamptz not null default now(),
  ate            timestamptz not null,
  primary key (restaurante_id, tipo)
);
alter table suporte_visitas enable row level security;
revoke all on suporte_visitas from public, anon, authenticated;

-- Até quando o cliente autorizou (null = não autorizou, ou acabou).
-- ⚠️ `suporteAtivo` é um número gravado pelo app; qualquer outra coisa conta
-- como "não autorizou", em vez de quebrar a consulta de todas as casas.
create or replace function _suporte_autorizado_ate(p_restaurante uuid, p_editar boolean default false)
returns timestamptz language sql stable security definer set search_path = public as $$
  select to_timestamp(least((d.dados ->> 'suporteAtivo')::numeric / 1000, 253402300799)::double precision)
    from documentos d
   where d.restaurante_id = p_restaurante and d.chave = 'prefs'
     and case when jsonb_typeof(d.dados -> 'suporteAtivo') = 'number'
              then (d.dados ->> 'suporteAtivo')::numeric > extract(epoch from now()) * 1000 else false end
     and (not p_editar or d.dados ->> 'suportePermissao' = 'mexer')
$$;
revoke all on function _suporte_autorizado_ate(uuid, boolean) from public, anon, authenticated;

-- As casas que a Aurum pode ler AGORA (ou editar, com `true`).
-- ⚠️ DEVOLVE A LISTA, e as policies usam `in (select ...)`: o banco calcula uma
-- vez por consulta. Uma função por linha ficaria lenta nos lançamentos.
create or replace function casas_em_suporte(p_editar boolean default false)
returns setof uuid language sql stable security definer set search_path = public as $$
  select v.restaurante_id from suporte_visitas v
   where coalesce(sou_super_admin(), false) and v.ate > now()
     and case v.tipo when 'copia' then not p_editar
              else _suporte_autorizado_ate(v.restaurante_id, p_editar) is not null end
$$;
revoke all on function casas_em_suporte(boolean) from public, anon;
grant execute on function casas_em_suporte(boolean) to authenticated;

create or replace function suporte_pode_editar(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select rid in (select casas_em_suporte(true))
$$;

drop policy if exists doc_super_v4 on documentos;
drop policy if exists doc_super_v69 on documentos;
create policy doc_super_v69 on documentos for select to authenticated
  using (restaurante_id in (select casas_em_suporte()));

drop policy if exists reg_sel_v4 on registros;
drop policy if exists reg_sel_v69 on registros;
create policy reg_sel_v69 on registros for select to authenticated
  using (restaurante_id = meu_restaurante_id() or restaurante_id in (select casas_em_suporte()));

drop policy if exists etiquetas_sel_v49 on etiquetas;
drop policy if exists etiquetas_sel_v69 on etiquetas;
create policy etiquetas_sel_v69 on etiquetas for select to authenticated
  using (restaurante_id = meu_restaurante_id() or restaurante_id in (select casas_em_suporte()));

drop policy if exists perfis_sel_v4 on perfis;
drop policy if exists perfis_sel_v69 on perfis;
create policy perfis_sel_v69 on perfis for select to authenticated
  using (restaurante_id = meu_restaurante_id() or restaurante_id in (select casas_em_suporte()));

drop policy if exists unidades_sel_v46 on unidades;
drop policy if exists unidades_sel_v69 on unidades;
create policy unidades_sel_v69 on unidades for select to authenticated
  using (restaurante_id = meu_restaurante_id() or restaurante_id in (select casas_em_suporte()));

-- O histórico do cliente, escrito pela Aurum. O nome e o cargo são fixos aqui.
create or replace function _trilha_do_suporte(p_restaurante uuid, p_acao text, p_detalhe text)
returns void language sql security definer set search_path = public, extensions as $$
  insert into registros (id, restaurante_id, tipo, ts, dados, deleted)
  values (encode(gen_random_bytes(8), 'hex'), p_restaurante, 'auditoria', (extract(epoch from now()) * 1000)::bigint,
    jsonb_build_object('acao', left(p_acao, 200), 'detalhe', left(coalesce(p_detalhe, ''), 400),
      'usuario', 'Suporte Aurum', 'cargo', 'suporte',
      'data', to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
      'hora', to_char(now() at time zone 'America/Sao_Paulo', 'HH24:MI')), false)
$$;
revoke all on function _trilha_do_suporte(uuid, text, text) from public, anon, authenticated;

create or replace function entrar_como_suporte(p_restaurante uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ate   timestamptz;
  v_mexer boolean;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema entra como suporte.';
  end if;
  v_ate := _suporte_autorizado_ate(p_restaurante);
  if v_ate is null then
    raise exception 'Esta casa não autorizou o suporte, ou a autorização acabou.';
  end if;
  v_mexer := _suporte_autorizado_ate(p_restaurante, true) is not null;
  perform _trilha_do_suporte(p_restaurante, 'abriu a conta em modo suporte',
    case when v_mexer then 'Acesso com edição autorizada pelo cliente.' else 'Acesso somente leitura.' end);
  insert into suporte_visitas (restaurante_id, tipo, aberta_em, ate)
       values (p_restaurante, 'suporte', now(), least(v_ate, now() + interval '24 hours'))
  on conflict (restaurante_id, tipo) do update set aberta_em = now(), ate = excluded.ate;
  delete from suporte_visitas where ate < now() - interval '1 day';
  return jsonb_build_object('ok', true, 'ate', v_ate, 'pode_mexer', v_mexer);
end $$;
revoke all on function entrar_como_suporte(uuid) from public, anon;
grant execute on function entrar_como_suporte(uuid) to authenticated;

-- Saiu da casa: a próxima leitura precisa de outra entrada, e de outro registro.
create or replace function sair_do_suporte(p_restaurante uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema sai do suporte.';
  end if;
  delete from suporte_visitas where restaurante_id = p_restaurante;
end $$;
revoke all on function sair_do_suporte(uuid) from public, anon;
grant execute on function sair_do_suporte(uuid) to authenticated;

-- O app de antes chama esta; agora ela é a mesma entrada (e recusa igual).
create or replace function registrar_acesso_suporte(p_restaurante uuid, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform entrar_como_suporte(p_restaurante);
end $$;

-- Quem autorizou, para o painel mostrar. Antes ele lia os ajustes INTEIROS de
-- todas as casas só para achar esta data.
create or replace function suportes_abertos()
returns table(restaurante_id uuid, ate timestamptz, pode_mexer boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema consulta as autorizações.';
  end if;
  return query
    select r.id, _suporte_autorizado_ate(r.id), _suporte_autorizado_ate(r.id, true) is not null
      from restaurantes r where _suporte_autorizado_ate(r.id) is not null;
end $$;
revoke all on function suportes_abertos() from public, anon;
grant execute on function suportes_abertos() to authenticated;

-- A cópia antes de apagar a conta. O cliente pediu a exclusão (cláusula 15) e
-- não vai autorizar o suporte para isso: pede o nome da casa digitado, vale 15
-- minutos, só leitura, e fica no histórico dele e no livro da Aurum.
create or replace function abrir_copia_para_apagar(p_restaurante uuid, p_confirmacao text)
returns void language plpgsql security definer set search_path = public as $$
declare v_nome text;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema baixa a cópia de uma conta.';
  end if;
  select nome into v_nome from restaurantes where id = p_restaurante;
  if v_nome is null then raise exception 'Restaurante não encontrado.'; end if;
  if trim(p_confirmacao) is distinct from trim(v_nome) then
    raise exception 'O nome digitado não confere com o do restaurante.';
  end if;
  perform _trilha_do_suporte(p_restaurante, 'baixou a cópia dos dados', 'Cópia de segurança para apagar a conta.');
  insert into admin_log (restaurante_id, restaurante, tabela, acao, mudancas, feito_por)
       values (p_restaurante, v_nome, 'documentos', 'COPIA', '{}'::jsonb, coalesce(auth.jwt() ->> 'email', 'sistema'));
  insert into suporte_visitas (restaurante_id, tipo, aberta_em, ate)
       values (p_restaurante, 'copia', now(), now() + interval '15 minutes')
  on conflict (restaurante_id, tipo) do update set aberta_em = now(), ate = excluded.ate;
end $$;
revoke all on function abrir_copia_para_apagar(uuid, text) from public, anon;
grant execute on function abrir_copia_para_apagar(uuid, text) to authenticated;

-- Os dois relatórios que a Aurum abre no modo suporte são funções, e não
-- passam pelas policies: conferem a mesma lista.
create or replace function _conta_do_desperdicio(p_restaurante uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(sou_super_admin(), false) and p_restaurante is not null then
    if p_restaurante not in (select casas_em_suporte()) then
      raise exception 'Esta casa não autorizou o suporte, ou a autorização acabou.';
    end if;
    return p_restaurante;
  end if;
  if meu_restaurante_id() is null or coalesce(meu_cargo(), '') <> 'diretoria' then
    raise exception 'Abra a Administração para ver o desperdício.';
  end if;
  return meu_restaurante_id();
end $$;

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
    if p_restaurante not in (select casas_em_suporte()) then
      raise exception 'Esta casa não autorizou o suporte, ou a autorização acabou.';
    end if;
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

-- ── 2) DEVOLVER UMA VERSÃO ANTIGA É MEXER ────────────────────────────
-- O nome de cada documento para o histórico do cliente (no painel: NOMES_DOC, Admin.jsx).
create or replace function _nome_do_documento(p_chave text)
returns text language sql immutable set search_path = pg_catalog as $$
  select case regexp_replace(coalesce(p_chave, ''), '^.*::', '')
    when 'produtos' then 'itens' when 'categorias' then 'grupos de itens' when 'prefs' then 'ajustes da casa'
    when 'pessoas' then 'nomes da equipe' when 'senhasEquipe' then 'senhas da equipe' when 'usoEquipe' then 'último uso da equipe'
    when 'fichas' then 'fichas técnicas' when 'producoes' then 'receitas' when 'locais' then 'destinos de saída'
    when 'listaManual' then 'lista de compras' when 'etiquetasAvulsas' then 'etiquetas avulsas' when 'permissoes' then 'permissões'
    when 'precos' then 'custos' when 'estoques' then 'cozinhas' when 'metas' then 'mínimos e máximos' else regexp_replace(coalesce(p_chave, ''), '^.*::', '') end
$$;

create or replace function restaurar_documento(p_hist uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_h     documentos_historico%rowtype;
  v_d     documentos%rowtype;
  v_dados jsonb;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema restaura dados.';
  end if;
  select * into v_h from documentos_historico where id = p_hist;
  if not found then raise exception 'Versão não encontrada.'; end if;
  if _suporte_autorizado_ate(v_h.restaurante_id, true) is null then
    raise exception 'Para devolver uma versão, o cliente precisa autorizar o suporte a ver e editar.';
  end if;

  select * into v_d from documentos
    where restaurante_id = v_h.restaurante_id and chave = v_h.chave
    for update;
  v_dados := v_h.dados;
  -- ⚠️ A AUTORIZAÇÃO MORA NOS AJUSTES: devolver os de ontem não pode trazer de
  -- volta uma autorização que o cliente cancelou hoje.
  if v_h.chave = 'prefs' and jsonb_typeof(v_dados) = 'object' then
    v_dados := (v_dados - 'suporteAtivo' - 'suportePermissao')
      || jsonb_strip_nulls(jsonb_build_object('suporteAtivo', v_d.dados -> 'suporteAtivo', 'suportePermissao', v_d.dados -> 'suportePermissao'));
  end if;

  -- a linha abaixo diz o que houve; a do gatilho seria a mesma coisa de novo
  perform set_config('aurum.trilha_feita', '1', true);
  if v_d.restaurante_id is not null then
    insert into documentos_historico (restaurante_id, chave, dados, versao)
      values (v_d.restaurante_id, v_d.chave, v_d.dados, v_d.versao);
    update documentos set dados = v_dados, versao = coalesce(v_d.versao, 0) + 1, updated_at = now()
      where restaurante_id = v_h.restaurante_id and chave = v_h.chave;
  else
    -- O documento sumiu por inteiro — é o caso mais grave e o que mais
    -- justifica isto existir.
    insert into documentos (restaurante_id, chave, dados, versao, updated_at)
      values (v_h.restaurante_id, v_h.chave, v_dados, 1, now());
  end if;
  perform set_config('aurum.trilha_feita', '', true);
  perform _trilha_do_suporte(v_h.restaurante_id, 'devolveu uma versão antiga',
    _nome_do_documento(v_h.chave) || ', como estava em '
      || to_char(v_h.criado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'));
  return jsonb_build_object('ok', true, 'chave', v_h.chave, 'de', v_h.criado_em);
end $$;

-- ── 3) O ACEITE DOS TERMOS ───────────────────────────────────────────
-- Ficava dentro dos ajustes da casa, que o app regrava, com a hora do aparelho:
-- nas duas casas de hoje ele já não existe mais. Aqui só entra, nunca muda.
create table if not exists aceites_termos (
  id             uuid primary key default gen_random_uuid(),
  restaurante_id uuid not null references restaurantes(id) on delete cascade,
  usuario_id     uuid,
  nome           text,
  versao         text not null check (versao ~ '^\d{1,3}\.\d{1,3}$'),
  -- 'cadastro': marcou a caixa ao criar a conta; 'app': na tela de aceite
  origem         text not null check (origem in ('cadastro', 'app')),
  aceito_em      timestamptz not null default now(),
  registrado_em  timestamptz not null default now(),
  unique (restaurante_id, versao)
);
alter table aceites_termos enable row level security;
revoke all on aceites_termos from public, anon, authenticated;

-- ── 4) A CONTA ABERTA PELA AURUM E A SENHA INICIAL ───────────────────
-- ⚠️ `marca` NÃO É A SENHA nem o hash dela: é um resumo do hash. Serve só para
-- responder "ainda é a mesma senha do dia em que a conta foi aberta?", sem
-- depender de o app avisar que trocou.
create table if not exists contas_abertas (
  restaurante_id uuid primary key references restaurantes(id) on delete cascade,
  usuario_id     uuid not null,
  marca          text not null,
  aberta_em      timestamptz not null default now()
);
alter table contas_abertas enable row level security;
revoke all on contas_abertas from public, anon, authenticated;

create or replace function _marca_da_senha(p_usuario uuid)
returns text language sql stable security definer set search_path = public, extensions as $$
  select encode(digest(coalesce(u.encrypted_password, ''), 'sha256'), 'hex') from auth.users u where u.id = p_usuario
$$;
revoke all on function _marca_da_senha(uuid) from public, anon, authenticated;

-- só a função `restaurante` do servidor chama, logo depois de criar a conta
create or replace function marcar_conta_aberta(p_restaurante uuid, p_usuario uuid)
returns void language sql security definer set search_path = public as $$
  insert into contas_abertas (restaurante_id, usuario_id, marca)
  select p_restaurante, p_usuario, _marca_da_senha(p_usuario) where _marca_da_senha(p_usuario) is not null
  on conflict (restaurante_id) do nothing
$$;
revoke all on function marcar_conta_aberta(uuid, uuid) from public, anon, authenticated;
grant execute on function marcar_conta_aberta(uuid, uuid) to service_role;

create or replace function _senha_inicial(p_restaurante uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select c.marca = _marca_da_senha(c.usuario_id) from contas_abertas c where c.restaurante_id = p_restaurante), false)
$$;
revoke all on function _senha_inicial(uuid) from public, anon, authenticated;

-- O que falta nesta conta: { versao, aceito_em, senha_inicial, montagem }.
-- `montagem`: a Aurum ainda pode estar montando a conta antes de entregar
-- (cláusula 8), e não é ela quem aceita os Termos pelo cliente.
create or replace function meu_aceite()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_rest    uuid := meu_restaurante_id();
  v_a       aceites_termos%rowtype;
  v_inicial boolean;
begin
  if v_rest is null then return null; end if;
  select * into v_a from aceites_termos where restaurante_id = v_rest
   order by string_to_array(versao, '.')::int[] desc limit 1;
  v_inicial := _senha_inicial(v_rest);
  return jsonb_build_object('versao', v_a.versao, 'aceito_em', v_a.aceito_em, 'senha_inicial', v_inicial,
    'montagem', v_inicial and exists (select 1 from contas_abertas
      where restaurante_id = v_rest and aberta_em > now() - interval '15 days'));
end $$;
revoke all on function meu_aceite() from public, anon;
grant execute on function meu_aceite() to authenticated;

-- Quem aceita é a conta dona. ⚠️ Com o app já em uso, só com a Administração
-- aberta: no aparelho da cozinha, qualquer um tocaria em "Aceitar".
create or replace function aceitar_termos(p_versao text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_rest     uuid := meu_restaurante_id();
  v_nome     text;
  v_cargo    text;
  v_criada   timestamptz;
  v_cadastro boolean;
begin
  if auth.uid() is null or v_rest is null then
    raise exception 'Entre com o login da casa para aceitar os Termos.';
  end if;
  if p_versao is null or p_versao !~ '^\d{1,3}\.\d{1,3}$' then
    raise exception 'Versão dos Termos inválida.';
  end if;
  select nome, cargo into v_nome, v_cargo from perfis where id = auth.uid();
  if coalesce(v_cargo, '') <> 'diretoria' then
    raise exception 'Só a conta dona aceita os Termos.';
  end if;
  -- a caixa marcada no cadastro viaja nos dados do login; a hora é a do servidor
  select u.created_at, u.raw_user_meta_data #>> '{aurum_cadastro,termosVersao}' = p_versao
    into v_criada, v_cadastro from auth.users u where u.id = auth.uid();
  v_cadastro := coalesce(v_cadastro, false) and not exists (select 1 from aceites_termos where restaurante_id = v_rest);
  if not v_cadastro and not _senha_inicial(v_rest) and not administracao_liberada() then
    raise exception 'Abra a Administração para aceitar os Termos.';
  end if;
  insert into aceites_termos (restaurante_id, usuario_id, nome, versao, origem, aceito_em)
       values (v_rest, auth.uid(), v_nome, p_versao,
               case when v_cadastro then 'cadastro' else 'app' end, case when v_cadastro then v_criada else now() end)
  on conflict (restaurante_id, versao) do nothing;
  return meu_aceite();
end $$;
revoke all on function aceitar_termos(text) from public, anon;
grant execute on function aceitar_termos(text) to authenticated;

create or replace function aceites_admin()
returns table(restaurante_id uuid, versao text, aceito_em timestamptz, nome text, origem text, senha_inicial boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema consulta os aceites.';
  end if;
  return query
    select r.id, a.versao, a.aceito_em, a.nome, a.origem, _senha_inicial(r.id)
      from restaurantes r
      left join lateral (select t.versao, t.aceito_em, t.nome, t.origem from aceites_termos t
                          where t.restaurante_id = r.id order by string_to_array(t.versao, '.')::int[] desc limit 1) a on true;
end $$;
revoke all on function aceites_admin() from public, anon;
grant execute on function aceites_admin() to authenticated;

-- ── 5) O LIVRO DA AURUM GUARDA MARCAS, E O CLIENTE FICA SABENDO ──────
-- Num documento do cliente, o livro guardava o "de" e o "para" inteiros, e isso
-- continuava lá depois de a conta ser apagada. Agora: qual documento e a versão.
create or replace function _registrar_acao_admin()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_mud   jsonb := '{}'::jsonb;
  v_rid   uuid;
  v_nome  text;
  v_chave text;
  v_antes jsonb;
  v_dep   jsonb;
begin
  -- ⚠️ PRIMEIRA LINHA, de propósito: o cliente grava em `documentos` a cada
  -- toque na tela, e o resto desta função nunca deve rodar para ele.
  if not sou_super_admin() then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then v_antes := to_jsonb(old); v_dep := null;
  elsif tg_op = 'INSERT' then v_antes := null; v_dep := to_jsonb(new);
  else v_antes := to_jsonb(old); v_dep := to_jsonb(new);
  end if;

  if tg_op = 'UPDATE' and tg_table_name in ('documentos', 'registros') then
    if v_antes = v_dep then return new; end if;
    v_mud := jsonb_strip_nulls(jsonb_build_object('chave', coalesce(v_dep ->> 'chave', v_dep ->> 'tipo'),
      'versao', case when v_dep ? 'versao' then jsonb_build_object('de', v_antes -> 'versao', 'para', v_dep -> 'versao') end));
  elsif tg_op = 'UPDATE' then
    -- Só o que MUDOU, campo a campo. Guardar a linha inteira faria o registro
    -- de "liberou 30 dias" carregar o catálogo do cliente junto.
    for v_chave in select key from jsonb_each(v_dep) loop
      if v_antes -> v_chave is distinct from v_dep -> v_chave then
        v_mud := v_mud || jsonb_build_object(
          v_chave, jsonb_build_object('de', v_antes -> v_chave, 'para', v_dep -> v_chave));
      end if;
    end loop;
    -- UPDATE que não mudou nada não vira linha no livro.
    if v_mud = '{}'::jsonb then return new; end if;
  end if;

  -- De onde sai o restaurante depende da tabela.
  if tg_table_name = 'restaurantes' then
    v_rid  := coalesce((v_dep ->> 'id')::uuid, (v_antes ->> 'id')::uuid);
    v_nome := coalesce(v_dep ->> 'nome', v_antes ->> 'nome');
  else
    v_rid  := coalesce((v_dep ->> 'restaurante_id')::uuid, (v_antes ->> 'restaurante_id')::uuid);
    select nome into v_nome from restaurantes where id = v_rid;
  end if;

  -- ⚠️ Em DELETE e INSERT guarda-se só uma marca do que era, não a linha
  -- inteira: o conteúdo do documento de um cliente não tem por que morar no
  -- nosso livro de auditoria.
  if tg_op <> 'UPDATE' then
    v_mud := jsonb_build_object('chave', coalesce(v_dep ->> 'chave', v_antes ->> 'chave',
                                                  v_dep ->> 'tipo',  v_antes ->> 'tipo'));
  end if;

  insert into admin_log (restaurante_id, restaurante, tabela, acao, mudancas, feito_por)
    values (v_rid, v_nome, tg_table_name, tg_op, v_mud,
            coalesce(auth.jwt() ->> 'email', 'sistema'));

  -- O que o suporte muda dentro da conta aparece também para o cliente.
  if tg_table_name = 'documentos' and coalesce(current_setting('aurum.trilha_feita', true), '') <> '1' then
    perform _trilha_do_suporte(v_rid, 'mudou os dados da conta', _nome_do_documento(v_dep ->> 'chave'));
  end if;

  return coalesce(new, old);
end $$;

-- ── 6) O QUE É SÓ DA AURUM NÃO DESCE PARA O CLIENTE ──────────────────
-- A linha do restaurante é lida pelo aparelho do cliente. O motivo do desconto
-- (a tela dizia "só a Aurum vê") e o da cortesia iam junto.
-- ⚠️ As colunas FICAM, vazias: o app de antes ainda pergunta por elas.
alter table admin_notas add column if not exists desconto_motivo text;
alter table admin_notas add column if not exists regime_motivo text;

insert into admin_notas (restaurante_id, desconto_motivo, regime_motivo)
  select id, desconto_motivo, regime_motivo from restaurantes
   where desconto_motivo is not null or regime_motivo is not null
on conflict (restaurante_id) do update
  set desconto_motivo = excluded.desconto_motivo, regime_motivo = excluded.regime_motivo;
update restaurantes set desconto_motivo = null, regime_motivo = null
 where desconto_motivo is not null or regime_motivo is not null;
alter table restaurantes drop constraint if exists restaurantes_motivo_fica_nas_notas;
alter table restaurantes add constraint restaurantes_motivo_fica_nas_notas
  check (desconto_motivo is null and regime_motivo is null);

create or replace function definir_desconto(p_restaurante uuid, p_tipo text, p_valor numeric, p_ate date default null, p_motivo text default null)
returns restaurantes language plpgsql security definer set search_path = public as $$
declare r restaurantes%rowtype;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema define desconto.';
  end if;
  if p_tipo is null then
    update restaurantes set desconto_tipo = null, desconto_valor = null, desconto_ate = null
     where id = p_restaurante returning * into r;
  else
    if p_tipo not in ('percentual', 'valor') then raise exception 'Tipo de desconto inválido.'; end if;
    if p_valor is null or p_valor <= 0 then raise exception 'Valor de desconto inválido.'; end if;
    if p_tipo = 'percentual' and p_valor > 90 then raise exception 'Percentual acima de 90%%.'; end if;
    if p_ate is not null and p_ate < (now() at time zone 'America/Recife')::date then
      raise exception 'A data final já passou.';
    end if;
    update restaurantes
       set desconto_tipo = p_tipo, desconto_valor = round(p_valor, 2), desconto_ate = p_ate
     where id = p_restaurante returning * into r;
  end if;
  if r.id is null then raise exception 'Restaurante não encontrado.'; end if;
  insert into admin_notas (restaurante_id, desconto_motivo)
       values (p_restaurante, case when p_tipo is null then null else left(nullif(btrim(coalesce(p_motivo, '')), ''), 200) end)
  on conflict (restaurante_id) do update set desconto_motivo = excluded.desconto_motivo, updated_at = now();
  return r;
end $$;

create or replace function definir_regime(p_restaurante uuid, p_regime text, p_motivo text default null, p_ate timestamptz default null)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema define o regime.';
  end if;
  if p_regime is null or p_regime not in ('pagante', 'cortesia', 'parceiro') then
    raise exception 'Regime inválido.';
  end if;
  -- ⚠️ O motivo é OBRIGATÓRIO fora do 'pagante'. Cortesia sem motivo escrito é
  -- a conta que, seis meses depois, ninguém lembra por que não paga — e que
  -- ninguém tem coragem de voltar a cobrar.
  if p_regime <> 'pagante' and coalesce(trim(p_motivo), '') = '' then
    raise exception 'Escreva o motivo da cortesia.';
  end if;
  update restaurantes
     set regime = p_regime,
         cortesia_ate = case when p_regime = 'pagante' then null else p_ate end
   where id = p_restaurante;
  if not found then raise exception 'Restaurante não encontrado.'; end if;
  insert into admin_notas (restaurante_id, regime_motivo)
       values (p_restaurante, case when p_regime = 'pagante' then null else trim(p_motivo) end)
  on conflict (restaurante_id) do update set regime_motivo = excluded.regime_motivo, updated_at = now();
  return true;
end $$;

-- ⚠️ mudou o que devolve: precisa sair e voltar
drop function if exists notas_admin_todas();
create function notas_admin_todas()
returns table(restaurante_id uuid, notas text, desconto_motivo text, regime_motivo text)
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema consulta notas.';
  end if;
  return query select a.restaurante_id, a.notas, a.desconto_motivo, a.regime_motivo from admin_notas a;
end $$;
revoke all on function notas_admin_todas() from public, anon;
grant execute on function notas_admin_todas() to authenticated;

-- ── PROVAS (falhou uma, nada é aplicado) ─────────────────────────────
do $$
declare
  c_eu constant text := '318071c2-49c0-41d0-89aa-235f0672e1ad';
  v_ms    numeric := extract(epoch from now()) * 1000;
  v_aurum text := jsonb_build_object('sub', c_eu, 'aal', 'aal2', 'email', 'prova@exemplo.com', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 60)))::text;
  a uuid; b uuid; h uuid; n int; j jsonb; t text;
begin
  -- ⚠️ TUDO AQUI DENTRO SE DESFAZ: as casas inventadas somem no 'PROVAS_OK'
  begin
    insert into restaurantes (nome, produto) values ('Prova M69 A', 'etiquetas') returning id into a;
    insert into restaurantes (nome, produto) values ('Prova M69 B', 'etiquetas') returning id into b;
    insert into documentos (restaurante_id, chave, dados, versao) values
      (a, 'prefs', '{"x":1}', 1), (a, 'produtos', '[{"nome":"segredo"}]', 1), (b, 'prefs', '{"suporteAtivo":"lixo"}', 1), (b, 'produtos', '[1]', 1);
    insert into registros (id, restaurante_id, tipo, ts, dados, deleted) values ('provam69a', a, 'saida', 1, '{}', false);
    insert into documentos_historico (restaurante_id, chave, dados, versao)
      values (a, 'prefs', jsonb_build_object('x', 0, 'suporteAtivo', v_ms + 9e7, 'suportePermissao', 'mexer'), 0) returning id into h;
    perform set_config('request.jwt.claims', v_aurum, true);

    -- (a) sem autorização: não entra, não lê, não devolve versão
    execute 'set local role authenticated';
    select count(*) into n from documentos where restaurante_id in (a, b);
    if n <> 0 then raise exception 'M69: a Aurum leu % documento(s) sem autorização.', n; end if;
    select count(*) into n from registros where restaurante_id = a;
    if n <> 0 then raise exception 'M69: a Aurum leu lançamentos sem autorização.'; end if;
    begin perform entrar_como_suporte(a); raise exception 'M69: entrou sem autorização.';
    exception when others then if sqlerrm like 'M69:%' then raise; end if; end;
    begin perform restaurar_documento(h); raise exception 'M69: devolveu versão sem autorização.';
    exception when others then if sqlerrm like 'M69:%' then raise; end if; end;
    begin perform * from relatorio_etiquetas(current_date, current_date, a); raise exception 'M69: abriu o relatório sem autorização.';
    exception when others then if sqlerrm like 'M69:%' then raise; end if; end;
    execute 'reset role';

    -- (b) autorizou só VER: ainda não lê, porque a entrada não foi registrada
    perform set_config('request.jwt.claims', '', true); -- quem mexe aqui é o cliente
    update documentos set dados = jsonb_build_object('x', 1, 'suporteAtivo', v_ms + 3600000, 'suportePermissao', 'ver') where restaurante_id = a and chave = 'prefs';
    perform set_config('request.jwt.claims', v_aurum, true);
    execute 'set local role authenticated';
    select count(*) into n from documentos where restaurante_id = a;
    if n <> 0 then raise exception 'M69: leu antes de registrar a entrada.'; end if;
    select count(*) into n from suportes_abertos() s where s.restaurante_id = a and not s.pode_mexer;
    if n <> 1 then raise exception 'M69: o painel não viu a autorização.'; end if;
    j := entrar_como_suporte(a);
    if (j ->> 'pode_mexer')::boolean then raise exception 'M69: só ver virou editar.'; end if;
    select count(*) into n from documentos where restaurante_id = a;
    if n <> 2 then raise exception 'M69: autorizada e registrada, leu % de 2.', n; end if;
    select count(*) into n from registros where restaurante_id = a and dados ->> 'usuario' = 'Suporte Aurum';
    if n <> 1 then raise exception 'M69: a entrada não ficou no histórico do cliente.'; end if;
    select count(*) into n from documentos where restaurante_id = b;
    if n <> 0 then raise exception 'M69: a visita a uma casa abriu a outra.'; end if;
    update documentos set dados = '[]' where restaurante_id = a and chave = 'produtos';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'M69: editou com autorização só de ver.'; end if;
    execute 'reset role';

    -- (c) autorizou EDITAR: edita, e o livro não guarda o conteúdo
    perform set_config('request.jwt.claims', '', true); -- quem mexe aqui é o cliente
    update documentos set dados = jsonb_build_object('x', 1, 'suporteAtivo', v_ms + 3600000, 'suportePermissao', 'mexer') where restaurante_id = a and chave = 'prefs';
    perform set_config('request.jwt.claims', v_aurum, true);
    execute 'set local role authenticated';
    update documentos set dados = '[{"nome":"segredo novo"}]', versao = 2 where restaurante_id = a and chave = 'produtos';
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'M69: autorizada a editar, não editou.'; end if;
    execute 'reset role';
    select string_agg(mudancas::text, ' ') into t from admin_log where restaurante_id = a and tabela = 'documentos';
    if t is null or t like '%segredo%' then raise exception 'M69: o livro da Aurum: %', coalesce(t, 'vazio'); end if;
    select count(*) into n from registros where restaurante_id = a and dados ->> 'acao' = 'mudou os dados da conta' and dados ->> 'detalhe' = 'itens';
    if n <> 1 then raise exception 'M69: a edição não apareceu para o cliente (%).', n; end if;

    -- (d) devolver a versão: grava no histórico uma vez, e não ressuscita a autorização
    execute 'set local role authenticated';
    perform restaurar_documento(h);
    execute 'reset role';
    select dados into j from documentos where restaurante_id = a and chave = 'prefs';
    if (j ->> 'x') <> '0' or (j ->> 'suporteAtivo')::numeric <> v_ms + 3600000 then raise exception 'M69: a versão devolvida ficou %', j; end if;
    select count(*) into n from registros where restaurante_id = a and dados ->> 'cargo' = 'suporte';
    if n <> 3 then raise exception 'M69: esperava 3 linhas do suporte no histórico, achei %.', n; end if;

    -- (e) o cliente cancelou: a porta fecha na hora, com a visita ainda aberta
    perform set_config('request.jwt.claims', '', true); -- quem mexe aqui é o cliente
    update documentos set dados = '{"x":1,"suporteAtivo":null}' where restaurante_id = a and chave = 'prefs';
    perform set_config('request.jwt.claims', v_aurum, true);
    execute 'set local role authenticated';
    select count(*) into n from documentos where restaurante_id = a;
    if n <> 0 then raise exception 'M69: cancelada, a Aurum continuou lendo.'; end if;

    -- (f) a cópia antes de apagar: só com o nome certo, e só leitura
    begin perform abrir_copia_para_apagar(a, 'outro nome'); raise exception 'M69: abriu a cópia com o nome errado.';
    exception when others then if sqlerrm like 'M69:%' then raise; end if; end;
    perform abrir_copia_para_apagar(a, 'Prova M69 A');
    select count(*) into n from documentos where restaurante_id = a;
    if n <> 2 then raise exception 'M69: a cópia leu % de 2.', n; end if;
    update documentos set dados = '[]' where restaurante_id = a and chave = 'produtos';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'M69: a cópia deixou editar.'; end if;

    -- (g) os motivos ficam só nas notas da Aurum
    perform definir_desconto(a, 'percentual', 10, null, 'motivo interno');
    perform definir_regime(a, 'cortesia', 'parceria interna', null);
    select count(*) into n from notas_admin_todas() x
     where x.restaurante_id = a and x.desconto_motivo = 'motivo interno' and x.regime_motivo = 'parceria interna';
    if n <> 1 then raise exception 'M69: os motivos não chegaram às notas.'; end if;
    select count(*) into n from restaurantes where id = a and to_jsonb(restaurantes)::text like '%interno%';
    if n <> 0 then raise exception 'M69: o motivo continua na linha que o cliente lê.'; end if;

    -- (h) quem não é a Aurum não ganha nada com as funções novas
    perform set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
    select count(*) into n from casas_em_suporte();
    if n <> 0 then raise exception 'M69: outra conta entrou na lista do suporte.'; end if;
    begin perform suportes_abertos(); raise exception 'M69: outra conta viu as autorizações.';
    exception when others then if sqlerrm like 'M69:%' then raise; end if; end;
    if meu_aceite() is not null then raise exception 'M69: aceite de quem não tem casa.'; end if;
    execute 'reset role';
    raise exception 'PROVAS_OK';
  exception when others then
    if sqlerrm <> 'PROVAS_OK' then raise; end if;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  if has_function_privilege('authenticated', 'marcar_conta_aberta(uuid,uuid)', 'execute')
     or has_function_privilege('authenticated', '_marca_da_senha(uuid)', 'execute')
     or has_function_privilege('authenticated', '_trilha_do_suporte(uuid,text,text)', 'execute') then
    raise exception 'M69: função interna aberta para quem entrou. Abortando.';
  end if;
  select string_agg(p.proname, ', ') into t from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
     and p.proname in ('casas_em_suporte', 'entrar_como_suporte', 'sair_do_suporte', 'suportes_abertos', 'abrir_copia_para_apagar',
       'meu_aceite', 'aceitar_termos', 'aceites_admin', 'notas_admin_todas', '_suporte_autorizado_ate', '_senha_inicial');
  if t is not null then raise exception 'M69: o visitante alcança: %. Abortando.', t; end if;
  if exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
              and table_name in ('suporte_visitas', 'aceites_termos', 'contas_abertas') and grantee in ('anon', 'authenticated')) then
    raise exception 'M69: tabela interna aberta. Abortando.';
  end if;
end $$;
