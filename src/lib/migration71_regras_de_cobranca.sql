-- =====================================================================
--  MIGRAÇÃO 71 — REGRAS DE COBRANÇA (24/12/2026, Pacote 3 aprovado pelo dono)
--
--  1) o acesso acaba no FIM do dia, nunca no meio do serviço;
--  2) "hoje" é o dia daqui (Recife), não o de fora;
--  3) quem paga no teste não perde os dias que faltavam, e o contrato
--     parcelado mantém o dia combinado mesmo quando a parcela atrasa;
--  4) um aviso de "já paguei" para cada cobrança à parte, e a cobrança
--     recebida entra no histórico de pagamentos;
--  5) impressora: a parcela pode ter Pix próprio (para quem já pagou o ano),
--     e o pagamento avança só as parcelas que vieram nele;
--  6) apagar a conta guarda o histórico financeiro.
--
--  O que NÃO mudou de nome continua funcionando para o app antigo, que fica
--  guardado no aparelho até recarregar.
--
--  ⚠️ APLICAR ANTES DE PUBLICAR O APP: o painel novo lê a coluna contrato_dia.
--  Aplicar:   node scripts/rodar-migracao.mjs 71
--  Conferir:  node scripts/pentest-financeiro.mjs
--  ⚠️ As provas no fim rodam DENTRO da migração: se uma falha, nada é aplicado.
-- =====================================================================

-- ── 1) O DIA DAQUI, E O FIM DELE ──────────────────────────────────────
create or replace function _hoje_recife()
returns date language sql stable set search_path = pg_catalog as $$
  select (now() at time zone 'America/Recife')::date
$$;
revoke all on function _hoje_recife() from public, anon, authenticated;

create or replace function _fim_do_dia(p timestamptz)
returns timestamptz language sql immutable set search_path = pg_catalog as $$
  select (date_trunc('day', p at time zone 'America/Recife') + interval '86399 seconds') at time zone 'America/Recife'
$$;
revoke all on function _fim_do_dia(timestamptz) from public, anon, authenticated;

-- ⚠️ NO GATILHO, e não em cada função: quem grava estas datas são seis funções
-- e o servidor de pagamento, e a que ficasse de fora voltaria a cortar o acesso
-- às 15h do dia em que a tela diz "pague até hoje".
-- ⚠️ SÓ DATA FUTURA: esticar a que já passou devolveria acesso a quem venceu.
create or replace function _acesso_ate_o_fim_do_dia()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.assinatura_ate    > now() then new.assinatura_ate    := _fim_do_dia(new.assinatura_ate);    end if;
  if new.teste_ate         > now() then new.teste_ate         := _fim_do_dia(new.teste_ate);         end if;
  if new.cortesia_ate      > now() then new.cortesia_ate      := _fim_do_dia(new.cortesia_ate);      end if;
  if new.produto_teste_ate > now() then new.produto_teste_ate := _fim_do_dia(new.produto_teste_ate); end if;
  return new;
end $$;
revoke all on function _acesso_ate_o_fim_do_dia() from public, anon, authenticated;
drop trigger if exists trg_acesso_fim_do_dia on restaurantes;
create trigger trg_acesso_fim_do_dia
  before insert or update of assinatura_ate, teste_ate, cortesia_ate, produto_teste_ate on restaurantes
  for each row execute function _acesso_ate_o_fim_do_dia();

-- as datas que já estavam gravadas (o gatilho arredonda)
update restaurantes set assinatura_ate = assinatura_ate, teste_ate = teste_ate, cortesia_ate = cortesia_ate, produto_teste_ate = produto_teste_ate
 where greatest(assinatura_ate, teste_ate, cortesia_ate, produto_teste_ate) > now();

alter table pagamentos           alter column pago_em set default ((now() at time zone 'America/Recife')::date);
alter table impressoras_vendidas alter column inicio  set default ((now() at time zone 'America/Recife')::date);

-- ── 2) O DIA DO CONTRATO PARCELADO ────────────────────────────────────
-- ⚠️ `contrato_dia` É O DIA COMBINADO ("vence todo dia 10"). Sem ele guardado,
-- o contrato do dia 31 virava dia 28 em fevereiro e ficava no 28 para sempre.
-- Vazio = ainda não se sabe: o próximo pagamento é que define.
alter table restaurantes add column if not exists contrato_dia smallint;
alter table restaurantes drop constraint if exists restaurantes_contrato_dia_ck;
alter table restaurantes add constraint restaurantes_contrato_dia_ck check (contrato_dia is null or contrato_dia between 1 and 31);
-- quem já tem contrato: o dia do vencimento que está valendo
update restaurantes set contrato_dia = extract(day from assinatura_ate at time zone 'America/Recife')
 where parcela_contrato is not null and assinatura_ate is not null and contrato_dia is null;

-- O primeiro "dia do contrato" DEPOIS de uma data (dia 31 em mês curto = o último).
create or replace function _proximo_dia_do_contrato(p_de date, p_dia integer)
returns date language sql immutable set search_path = pg_catalog as $$
  select min(d) from (
    select (m + make_interval(days => least(p_dia, extract(day from m + interval '1 month' - interval '1 day')::int) - 1))::date as d
      from (select date_trunc('month', p_de::timestamp) + make_interval(months => k) as m from generate_series(0, 1) k) meses
  ) x where d > p_de
$$;
revoke all on function _proximo_dia_do_contrato(date, integer) from public, anon, authenticated;

/*
  Até quando a conta vai com mais `p_dias`. ⚠️ PARIDADE com acessoDepoisDe()
  em src/utils/painel.js: é a data que o painel mostra antes de confirmar.

  • Conta sem contrato: soma a partir do que ainda vale. ⚠️ TESTE E CORTESIA
    CONTAM: quem pagava em 07/01 com teste até 10/01 perdia 3 dias.
  • Contrato, com 30 dias (ou 60, 90…): conta em MESES, no dia combinado. A
    parcela do dia 10 paga no dia 19 vence de novo no dia 10.
  • ⚠️ QUEM ACABOU DE PAGAR NÃO FICA NA RUA: se a data nova ainda deixaria o
    acesso cortado (mais de 10 dias de atraso, cl. 7ª), pula para o próximo dia
    do contrato. As parcelas puladas o painel mostra, com as datas.
  • ⚠️ A PARCELA PAGA VALE PELO MENOS MEIO MÊS: com dias de graça no meio, o
    vencimento sai do dia combinado, e o próximo dia do contrato podia ser
    amanhã. Vai para o dia do contrato mais perto de um mês.
  • Dia de graça (`p_pagou` false): soma os dias, sempre a partir de hoje ou do
    que ainda vale. Só conta em meses quando a conta está em dia e no dia
    combinado. ⚠️ Contar do vencimento velho dava 1 dia a quem ganhou 90.
*/
create or replace function _acesso_com_mais(r restaurantes, p_dias integer, p_pagou boolean, out ate timestamptz, out dia integer)
language plpgsql stable set search_path = public as $$
declare v date; v_base timestamptz; v_hoje date := _hoje_recife();
begin
  dia := r.contrato_dia;
  v_base := greatest(r.assinatura_ate, case when r.teste_ate > now() then r.teste_ate end,
    case when coalesce(r.regime, 'pagante') <> 'pagante' and r.cortesia_ate > now() then r.cortesia_ate end);
  v := (v_base at time zone 'America/Recife')::date;
  if r.parcela_contrato is null or coalesce(r.regime, 'pagante') <> 'pagante' or p_dias % 30 <> 0
     or (not p_pagou and (dia is null or v_base is null or v_base <= now() or _proximo_dia_do_contrato(v - 1, dia) <> v)) then
    ate := greatest(v_base, now()) + make_interval(days => p_dias);
    return;
  end if;
  if dia is null or v_base is null then
    v := (greatest(v_base, now()) at time zone 'America/Recife')::date;
    dia := coalesce(dia, extract(day from v)::int);
  end if;
  for i in 1 .. p_dias / 30 loop v := _proximo_dia_do_contrato(v + (case when i = 1 then 14 else 0 end), dia); end loop;
  while p_pagou and v + 10 < v_hoje loop v := _proximo_dia_do_contrato(v, dia); end loop;
  ate := _fim_do_dia((v + time '12:00') at time zone 'America/Recife');
end $$;
revoke all on function _acesso_com_mais(restaurantes, integer, boolean) from public, anon, authenticated;

create or replace function registrar_pagamento(
  p_restaurante uuid, p_valor numeric, p_dias integer, p_plano text default null, p_meio text default 'pix',
  p_contas_extras integer default 0, p_valor_extras numeric default 0, p_observacao text default null, p_pago_em date default null
) returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  r     restaurantes%rowtype;
  v_ate timestamptz;
  v_dia integer;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema registra pagamentos.';
  end if;
  if p_valor is null or p_valor < 0 then raise exception 'Valor invalido.'; end if;
  -- Mesma faixa de ativar_assinatura: 400 dias cobre o plano anual com folga e
  -- barra o zero a mais digitado sem querer.
  if p_dias is null or p_dias < 0 or p_dias > 400 then raise exception 'Dias invalidos (0 a 400).'; end if;
  -- um dia de folga: o relógio do computador do dono pode estar adiantado
  if p_pago_em is not null and (p_pago_em > _hoje_recife() + 1 or p_pago_em < _hoje_recife() - 400) then
    raise exception 'Confira a data do Pix.';
  end if;

  select * into r from restaurantes where id = p_restaurante for update;
  if not found then raise exception 'Restaurante nao encontrado.'; end if;

  insert into pagamentos (restaurante_id, pago_em, valor, plano, produto, dias, meio,
                          contas_extras, valor_extras, observacao, registrado_por)
    values (p_restaurante, coalesce(p_pago_em, _hoje_recife()), p_valor, p_plano, r.produto,
            p_dias, coalesce(nullif(trim(p_meio), ''), 'pix'),
            coalesce(p_contas_extras, 0), coalesce(p_valor_extras, 0),
            nullif(trim(p_observacao), ''), coalesce(auth.jwt() ->> 'email', 'aurum'));

  -- ⚠️ `p_dias = 0` é legítimo: pagamento sem estender a assinatura. Nesse caso
  -- a data não se move.
  if p_dias > 0 then
    select x.ate, x.dia into v_ate, v_dia from _acesso_com_mais(r, p_dias, true) x;
  else
    v_ate := r.assinatura_ate; v_dia := r.contrato_dia;
  end if;
  update restaurantes
     set assinatura_ate = v_ate, contrato_dia = v_dia,
         aviso_pagamento_em = null, aviso_pagamento_plano = null, aviso_pagamento_nome = null
   where id = p_restaurante
   returning assinatura_ate into v_ate;
  return v_ate;
end $$;

create or replace function ativar_assinatura(p_restaurante uuid, p_dias integer)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare r restaurantes%rowtype; v_ate timestamptz; v_dia integer;
begin
  if not coalesce(sou_super_admin(), false) then raise exception 'Apenas o administrador do sistema ativa assinaturas.'; end if;
  if p_dias is null or p_dias < 1 or p_dias > 400 then raise exception 'Dias inválidos (1 a 400).'; end if;
  select * into r from restaurantes where id = p_restaurante for update;
  if not found then raise exception 'Restaurante não encontrado.'; end if;
  select x.ate, x.dia into v_ate, v_dia from _acesso_com_mais(r, p_dias, false) x;
  update restaurantes
     set assinatura_ate = v_ate, contrato_dia = v_dia,
         aviso_pagamento_em = null, aviso_pagamento_plano = null, aviso_pagamento_nome = null
   where id = p_restaurante
   returning assinatura_ate into v_ate;
  return v_ate;
end $$;

-- ⚠️ A DATA ESCOLHIDA À MÃO É O DIA DO CONTRATO: "vence todo dia 10" se combina aqui.
create or replace function definir_assinatura(p_restaurante uuid, p_ate timestamptz)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_ate timestamptz;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema altera a assinatura.';
  end if;
  update restaurantes
     set assinatura_ate = p_ate,
         contrato_dia = case when parcela_contrato is not null then extract(day from p_ate at time zone 'America/Recife') end
   where id = p_restaurante
   returning assinatura_ate into v_ate;
  if not found then raise exception 'Restaurante não encontrado.'; end if;
  return v_ate;
end $$;

create or replace function definir_parcela_contrato(p_restaurante uuid, p_valor numeric)
returns numeric language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema marca contrato parcelado.';
  end if;
  if p_valor is not null and (p_valor <= 0 or p_valor > 100000) then
    raise exception 'Valor de parcela inválido.';
  end if;
  update restaurantes
     set parcela_contrato = round(p_valor, 2),
         -- encerrou: sem dia. Registrou com a conta em dia: o dia é o do
         -- vencimento que está valendo. Vencida: quem define é o 1º pagamento.
         contrato_dia = case when p_valor is null then null
                             when contrato_dia is not null then contrato_dia
                             when assinatura_ate > now() then extract(day from assinatura_ate at time zone 'America/Recife') end
   where id = p_restaurante;
  if not found then raise exception 'Restaurante não encontrado.'; end if;
  return round(p_valor, 2);
end $$;

create or replace function definir_teste(p_restaurante uuid, p_ate timestamptz)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_ate timestamptz;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema define o período de teste.';
  end if;
  -- `null` tira o teste (a conta volta a depender de assinatura/cortesia).
  update restaurantes set teste_ate = p_ate where id = p_restaurante returning teste_ate into v_ate;
  if not found then raise exception 'Restaurante não encontrado.'; end if;
  return v_ate;
end $$;

-- ── 3) O DIA DAQUI NAS OUTRAS FUNÇÕES ─────────────────────────────────
create or replace function confirmar_aparelho_extra(p_restaurante uuid, p_aparelho uuid default null, p_valor numeric default 20)
returns integer language plpgsql security definer set search_path = public as $$
declare v_extras int; v_id uuid; v_produto text; v_dia date;
begin
  if not coalesce(sou_super_admin(), false) then raise exception 'Apenas o administrador do sistema.'; end if;
  if p_valor is null or p_valor < 0 or p_valor > 1000 then raise exception 'Valor inválido.'; end if;
  select produto into v_produto from restaurantes where id = p_restaurante for update;
  if not found then raise exception 'Restaurante não encontrado.'; end if;
  update restaurantes set aparelhos_extras = least(50, coalesce(aparelhos_extras, 0) + 1)
   where id = p_restaurante returning aparelhos_extras into v_extras;
  select a.id, (a.pedido_em at time zone 'America/Recife')::date into v_id, v_dia from aparelhos a
   where a.restaurante_id = p_restaurante
     and (a.id = p_aparelho or (p_aparelho is null and a.pedido_em is not null))
   order by a.pedido_em nulls last limit 1;
  if v_id is not null then
    update aparelhos set situacao = 'ativo', pedido_em = null, pagador = null, visto_em = now() where id = v_id;
  end if;
  -- ⚠️ NO HISTÓRICO, valor + valor_extras = o que entrou (é como o painel
  -- soma). O Pix é TODO do aparelho a mais: valor 0, extras = o Pix.
  if p_valor > 0 then
    insert into pagamentos (restaurante_id, pago_em, valor, plano, produto, dias, meio,
                            contas_extras, valor_extras, observacao, registrado_por)
      values (p_restaurante, coalesce(v_dia, _hoje_recife()), 0, 'aparelho', v_produto, 0, 'pix',
              1, p_valor, 'Aparelho a mais (1º mês)', coalesce(auth.jwt() ->> 'email', 'aurum'));
  end if;
  return v_extras;
end $$;

-- ── 4) UM AVISO PARA CADA COBRANÇA À PARTE ────────────────────────────
-- Era um campo só na conta: a mensalidade e a visita pagas no mesmo dia
-- deixavam na fila apenas o último aviso.
alter table cobrancas_avulsas add column if not exists avisado_em  timestamptz;
alter table cobrancas_avulsas add column if not exists avisado_por text;

create or replace function avisar_cobranca_avulsa(p_id uuid, p_nome text default null)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_em timestamptz;
begin
  -- ⚠️ vale o PRIMEIRO aviso: tocar de novo não manda a pessoa para o fim da fila
  update cobrancas_avulsas
     set avisado_em = coalesce(avisado_em, now()), avisado_por = coalesce(avisado_por, nullif(left(btrim(p_nome), 80), ''))
   where id = p_id and restaurante_id = meu_restaurante_id() and quitado_em is null and dispensado_em is null
   returning avisado_em into v_em;
  if v_em is null then raise exception 'Esta cobrança não está mais em aberto.'; end if;
  return v_em;
end $$;

-- ⚠️ muda o que devolve, e o Postgres não deixa trocar isso por cima
drop function if exists minhas_cobrancas_avulsas();
create function minhas_cobrancas_avulsas()
returns table(id uuid, descricao text, valor numeric, lancado_em timestamptz, avisado_em timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.descricao, c.valor, c.lancado_em, c.avisado_em
    from cobrancas_avulsas c
   where c.restaurante_id = meu_restaurante_id()
     and c.quitado_em is null and c.dispensado_em is null
   order by c.lancado_em;
$$;

create or replace function avisar_pagamento(p_plano text, p_nome text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_rid uuid := meu_restaurante_id(); v_ultimo timestamptz; v_abertas uuid[];
  v_plano text := coalesce(nullif(left(btrim(p_plano), 60), ''), 'mensal');
begin
  if v_rid is null then raise exception 'Sem restaurante.'; end if;
  -- ⚠️ O APP ANTIGO avisa a cobrança à parte por aqui. Com uma só em aberto, o
  -- aviso é dela; com mais de uma não dá para saber, e fica como era.
  if v_plano = 'cobrança à parte' then
    select array_agg(id) into v_abertas from cobrancas_avulsas
     where restaurante_id = v_rid and quitado_em is null and dispensado_em is null;
    if cardinality(v_abertas) = 1 then
      perform avisar_cobranca_avulsa(v_abertas[1], p_nome);
      return true;
    end if;
  end if;
  select aviso_pagamento_em into v_ultimo from restaurantes where id = v_rid;
  if v_ultimo is not null and v_ultimo > now() - interval '1 hour' then
    raise exception 'Você já avisou há pouco. Aguarde a confirmação da equipe.';
  end if;
  update restaurantes set aviso_pagamento_em = now(), aviso_pagamento_plano = v_plano,
    aviso_pagamento_nome = nullif(left(btrim(p_nome), 80), '') where id = v_rid;
  return true;
end $$;

-- ⚠️ A COBRANÇA RECEBIDA VAI PARA O HISTÓRICO: "Pagamentos" e "recebido por
-- mês" não contavam esse dinheiro. O dia é o do aviso, que é o do Pix.
-- ⚠️ PIX AVISADO SE RESOLVE ANTES: dispensar a cobrança (ou mexer na impressora,
-- mais abaixo) tirava da fila um Pix que o cliente disse ter feito.
create or replace function baixar_cobranca_avulsa(p_id uuid, p_pago boolean)
returns void language plpgsql security definer set search_path = public as $$
declare c cobrancas_avulsas%rowtype; v_nome text; v_produto text;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema dá baixa em cobranças.';
  end if;
  if not p_pago and exists (select 1 from cobrancas_avulsas where id = p_id and avisado_em is not null and quitado_em is null and dispensado_em is null) then
    raise exception 'O cliente avisou o Pix desta cobrança. Marque "recebi" ou "não caiu" antes.';
  end if;
  update cobrancas_avulsas
     set quitado_em    = case when p_pago then now() end,
         dispensado_em = case when p_pago then null else now() end,
         dispensado_por = case when p_pago then null else coalesce(auth.jwt() ->> 'email', 'aurum') end
   where id = p_id and quitado_em is null and dispensado_em is null
   returning * into c;
  if not found then raise exception 'Cobrança não encontrada ou já baixada.'; end if;
  select nome, produto into v_nome, v_produto from restaurantes where id = c.restaurante_id;
  if p_pago then
    insert into pagamentos (restaurante_id, pago_em, valor, plano, produto, dias, meio, observacao, registrado_por)
      values (c.restaurante_id, coalesce((c.avisado_em at time zone 'America/Recife')::date, _hoje_recife()), c.valor, 'avulsa', v_produto, 0, 'pix', c.descricao, coalesce(auth.jwt() ->> 'email', 'aurum'));
  end if;
  insert into admin_log (restaurante_id, restaurante, tabela, acao, mudancas, feito_por)
    values (c.restaurante_id, v_nome, 'cobrancas_avulsas', 'UPDATE',
            jsonb_build_object('cobrança à parte', jsonb_build_object('de', 'pendente',
              'para', case when p_pago then 'paga' else 'dispensada' end)),
            coalesce(auth.jwt() ->> 'email', 'aurum'));
end $$;

-- ── 5) A PARCELA DA IMPRESSORA ────────────────────────────────────────
-- ⚠️ `pix_proprio`: a parcela não vem no Pix do plano, tem o dela, na data dela
-- (início + 1, 6 ou 12 meses, conforme a forma). É para quem já pagou o ano:
-- junto do plano, a 1ª parcela só entraria no dezembro seguinte.
alter table impressoras_vendidas add column if not exists pix_proprio boolean not null default false;
alter table impressoras_vendidas add column if not exists avisado_em  timestamptz;
alter table impressoras_vendidas add column if not exists avisado_por text;

-- ⚠️ O APP ANTIGO, guardado no aparelho, chama esta e soma TUDO no Pix do plano:
-- aqui só vêm as que vão junto dele. O app novo chama a de baixo.
create or replace function minhas_impressoras()
returns table (id uuid, unidade_id uuid, forma text, parcelas integer, valor_parcela numeric,
               parcelas_pagas integer, inicio date, saldo_cobrado_em timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.unidade_id, i.forma, i.parcelas, i.valor_parcela, i.parcelas_pagas, i.inicio, i.saldo_cobrado_em
    from impressoras_vendidas i
   where i.restaurante_id = meu_restaurante_id() and i.removida_em is null and not i.pix_proprio
   order by i.criada_em;
$$;

create or replace function minhas_impressoras_todas()
returns table(id uuid, unidade_id uuid, forma text, parcelas integer, valor_parcela numeric, parcelas_pagas integer, inicio date,
              saldo_cobrado_em timestamptz, pix_proprio boolean, avisado_em timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.unidade_id, i.forma, i.parcelas, i.valor_parcela, i.parcelas_pagas, i.inicio, i.saldo_cobrado_em, i.pix_proprio, i.avisado_em
    from impressoras_vendidas i
   where i.restaurante_id = meu_restaurante_id() and i.removida_em is null
   order by i.criada_em;
$$;

-- ⚠️ COM O NÚMERO DA PARCELA que a tela mostrou: com a tela velha, o aviso (e a
-- baixa, mais abaixo) caía na parcela seguinte, que ninguém tinha pago.
create or replace function avisar_parcela_impressora(p_id uuid, p_numero integer, p_nome text default null)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_em timestamptz;
begin
  update impressoras_vendidas i
     set avisado_em = coalesce(i.avisado_em, now()), avisado_por = coalesce(i.avisado_por, nullif(left(btrim(p_nome), 80), ''))
   where i.id = p_id and i.restaurante_id = meu_restaurante_id() and i.pix_proprio and _impressora_em_pagamento(i)
     and i.parcelas_pagas + 1 = p_numero
   returning i.avisado_em into v_em;
  if v_em is null then raise exception 'Esta parcela não está mais em aberto.'; end if;
  return v_em;
end $$;

-- ⚠️ uma forma por vez SÓ entre as que vão junto do plano: a de Pix próprio
-- não trava plano nenhum.
create or replace function _forma_que_trava(p_restaurante uuid, p_fora uuid default null)
returns text language sql stable set search_path = public as $$
  select i.forma from impressoras_vendidas i
   where i.restaurante_id = p_restaurante and i.id is distinct from p_fora and not i.pix_proprio and _impressora_em_pagamento(i)
   limit 1
$$;
revoke all on function _forma_que_trava(uuid, uuid) from public, anon, authenticated;

drop function if exists adicionar_impressora(uuid, text, integer, numeric, date, uuid, text);
create or replace function adicionar_impressora(
  p_restaurante uuid, p_forma text, p_parcelas integer, p_valor_parcela numeric,
  p_inicio date default null, p_unidade uuid default null, p_observacao text default null, p_pix_proprio boolean default false
) returns impressoras_vendidas language plpgsql security definer set search_path = public as $$
declare
  v_nova impressoras_vendidas%rowtype;
  v_outra text;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema vende impressoras.';
  end if;
  if not exists (select 1 from restaurantes where id = p_restaurante) then raise exception 'Restaurante não encontrado.'; end if;
  if p_forma is null or p_forma not in ('mensal', 'semestral', 'anual') then raise exception 'Forma de pagamento inválida.'; end if;
  if p_parcelas is null or p_parcelas < 1 or p_parcelas > 24 then raise exception 'Número de parcelas inválido (1 a 24).'; end if;
  if p_valor_parcela is null or p_valor_parcela <= 0 or p_valor_parcela > 10000 then raise exception 'Valor da parcela inválido.'; end if;
  if p_unidade is not null and not exists (select 1 from unidades where id = p_unidade and restaurante_id = p_restaurante) then
    raise exception 'A unidade não é desta conta.';
  end if;
  v_outra := _forma_que_trava(p_restaurante);
  if not coalesce(p_pix_proprio, false) and v_outra <> p_forma then
    raise exception 'Esta conta já paga uma impressora no %. Use a mesma forma de pagamento.', v_outra;
  end if;
  insert into impressoras_vendidas (restaurante_id, unidade_id, forma, parcelas, valor_parcela, inicio, observacao, criada_por, pix_proprio)
  values (p_restaurante, p_unidade, p_forma, p_parcelas, round(p_valor_parcela, 2),
          coalesce(p_inicio, _hoje_recife()), nullif(left(btrim(coalesce(p_observacao, '')), 200), ''),
          coalesce(auth.jwt() ->> 'email', 'aurum'), coalesce(p_pix_proprio, false))
  returning * into v_nova;
  return v_nova;
end $$;

-- Trocar depois de vendida: junto do plano, ou com Pix próprio.
create or replace function definir_pix_proprio(p_id uuid, p_sim boolean)
returns impressoras_vendidas language plpgsql security definer set search_path = public as $$
declare v impressoras_vendidas%rowtype; v_outra text;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema muda a cobrança da impressora.';
  end if;
  select * into v from impressoras_vendidas where id = p_id for update;
  if not found or not _impressora_em_pagamento(v) then raise exception 'Esta impressora não está em pagamento.'; end if;
  if v.avisado_em is not null then raise exception 'O cliente avisou o Pix desta parcela. Marque "recebi a parcela" ou "não caiu" antes.'; end if;
  v_outra := _forma_que_trava(v.restaurante_id, p_id);
  if not coalesce(p_sim, false) and v_outra <> v.forma then
    raise exception 'Esta conta já paga uma impressora no %, junto do plano. Esta continua com Pix próprio.', v_outra;
  end if;
  update impressoras_vendidas set pix_proprio = coalesce(p_sim, false), avisado_em = null, avisado_por = null where id = p_id returning * into v;
  return v;
end $$;

-- ⚠️ `p_ids` SÃO AS PARCELAS QUE VIERAM NESTE PIX. Sem a lista, avançava toda
-- impressora em pagamento: até a combinada para março, paga em dezembro.
drop function if exists pagar_parcela_impressora(uuid);
create or replace function pagar_parcela_impressora(p_restaurante uuid, p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema registra pagamentos.';
  end if;
  update impressoras_vendidas i set parcelas_pagas = i.parcelas_pagas + 1, avisado_em = null, avisado_por = null
   where i.restaurante_id = p_restaurante and _impressora_em_pagamento(i)
     and case when p_ids is null then i.inicio <= _hoje_recife() and not i.pix_proprio else i.id = any(p_ids) end;
  get diagnostics n = row_count;
  return n;
end $$;

-- Recebida a parcela de Pix próprio: histórico + parcela, de uma vez só.
create or replace function receber_parcela_impressora(p_id uuid, p_numero integer, p_pago_em date default null)
returns impressoras_vendidas language plpgsql security definer set search_path = public as $$
declare v impressoras_vendidas%rowtype; v_produto text;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema registra pagamentos.';
  end if;
  if p_pago_em is not null and (p_pago_em > _hoje_recife() + 1 or p_pago_em < _hoje_recife() - 400) then
    raise exception 'Confira a data do Pix.';
  end if;
  select * into v from impressoras_vendidas where id = p_id for update;
  if not found or not _impressora_em_pagamento(v) then raise exception 'Esta impressora não está em pagamento.'; end if;
  if p_numero is distinct from v.parcelas_pagas + 1 then raise exception 'Esta parcela já foi registrada. Confira em Pagamentos.'; end if;
  select produto into v_produto from restaurantes where id = v.restaurante_id;
  insert into pagamentos (restaurante_id, pago_em, valor, plano, produto, dias, meio, observacao, registrado_por)
    values (v.restaurante_id, coalesce(p_pago_em, (v.avisado_em at time zone 'America/Recife')::date, _hoje_recife()), v.valor_parcela, 'impressora', v_produto, 0, 'pix',
            'Impressora: parcela ' || (v.parcelas_pagas + 1) || ' de ' || v.parcelas, coalesce(auth.jwt() ->> 'email', 'aurum'));
  update impressoras_vendidas set parcelas_pagas = parcelas_pagas + 1, avisado_em = null, avisado_por = null where id = p_id returning * into v;
  return v;
end $$;

-- Corrigir a contagem (M60): o aviso era da parcela de antes, e sai junto.
create or replace function corrigir_parcelas_impressora(p_id uuid, p_pagas integer)
returns impressoras_vendidas language plpgsql security definer set search_path = public as $$
declare v impressoras_vendidas%rowtype;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema corrige parcelas.';
  end if;
  update impressoras_vendidas
     set parcelas_pagas = p_pagas,
         avisado_em  = case when parcelas_pagas = p_pagas then avisado_em end,
         avisado_por = case when parcelas_pagas = p_pagas then avisado_por end
   where id = p_id and removida_em is null and p_pagas between 0 and parcelas
  returning * into v;
  if not found then raise exception 'Parcelas fora da faixa, ou impressora não encontrada.'; end if;
  return v;
end $$;

create or replace function cobrar_saldo_impressora(p_id uuid)
returns numeric language plpgsql security definer set search_path = public as $$
declare
  v impressoras_vendidas%rowtype;
  v_faltam integer;
  v_saldo numeric;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema cobra o saldo.';
  end if;
  select * into v from impressoras_vendidas where id = p_id for update;
  if not found or v.removida_em is not null then raise exception 'Impressora não encontrada.'; end if;
  if not _impressora_em_pagamento(v) then raise exception 'Esta impressora não tem saldo a cobrar.'; end if;
  if v.avisado_em is not null then raise exception 'O cliente avisou o Pix desta parcela. Marque "recebi a parcela" ou "não caiu" antes.'; end if;
  v_faltam := v.parcelas - v.parcelas_pagas;
  v_saldo := round(v_faltam * v.valor_parcela, 2);
  perform lancar_cobranca_avulsa(v.restaurante_id,
    'Saldo da impressora: ' || v_faltam || ' parcela(s) de R$ ' || replace(to_char(v.valor_parcela, 'FM999990.00'), '.', ','),
    v_saldo);
  update impressoras_vendidas set saldo_cobrado_em = now() where id = p_id;
  return v_saldo;
end $$;

create or replace function remover_impressora(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema remove impressoras.';
  end if;
  if exists (select 1 from impressoras_vendidas i where i.id = p_id and i.avisado_em is not null and _impressora_em_pagamento(i)) then
    raise exception 'O cliente avisou o Pix desta parcela. Marque "recebi a parcela" ou "não caiu" antes.';
  end if;
  update impressoras_vendidas set removida_em = now() where id = p_id and removida_em is null;
  if not found then raise exception 'Impressora não encontrada.'; end if;
end $$;

-- O Pix avisado não caiu: a cobrança volta a aparecer em aberto para o cliente.
create or replace function limpar_aviso_a_parte(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema dispensa avisos.';
  end if;
  update cobrancas_avulsas set avisado_em = null, avisado_por = null where id = p_id;
  if not found then
    update impressoras_vendidas set avisado_em = null, avisado_por = null where id = p_id;
    if not found then raise exception 'Cobrança não encontrada.'; end if;
  end if;
end $$;

-- ── 6) APAGAR A CONTA GUARDA O HISTÓRICO FINANCEIRO ───────────────────
-- ⚠️ SÓ O QUE A LEI FISCAL E A DÍVIDA PEDEM: datas, valores e o que foi
-- vendido. Ficam de fora os nomes de quem pagou e as observações.
alter table admin_exclusoes add column if not exists financeiro jsonb;

create or replace function _financeiro_da_conta(p_restaurante uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'assinatura_ate', r.assinatura_ate, 'parcela_contrato', r.parcela_contrato, 'contrato_dia', r.contrato_dia, 'regime', r.regime, 'aparelhos_extras', r.aparelhos_extras,
    'pagamentos', coalesce((select jsonb_agg(jsonb_build_object('pago_em', p.pago_em, 'valor', p.valor, 'valor_extras', p.valor_extras,
        'plano', p.plano, 'produto', p.produto, 'dias', p.dias, 'meio', p.meio) order by p.pago_em, p.criado_em)
        from pagamentos p where p.restaurante_id = r.id), '[]'::jsonb),
    'impressoras', coalesce((select jsonb_agg(jsonb_build_object('forma', i.forma, 'parcelas', i.parcelas, 'valor_parcela', i.valor_parcela,
        'parcelas_pagas', i.parcelas_pagas, 'inicio', i.inicio, 'saldo_cobrado_em', i.saldo_cobrado_em) order by i.criada_em)
        from impressoras_vendidas i where i.restaurante_id = r.id and i.removida_em is null), '[]'::jsonb),
    'cobrancas', coalesce((select jsonb_agg(jsonb_build_object('descricao', c.descricao, 'valor', c.valor, 'lancado_em', c.lancado_em,
        'quitado_em', c.quitado_em, 'dispensado_em', c.dispensado_em) order by c.lancado_em)
        from cobrancas_avulsas c where c.restaurante_id = r.id), '[]'::jsonb),
    'encargos', coalesce((select jsonb_agg(jsonb_build_object('vencimento', e.vencimento, 'valor', e.valor,
        'quitado_em', e.quitado_em, 'dispensado_em', e.dispensado_em) order by e.lancado_em)
        from encargos e where e.restaurante_id = r.id), '[]'::jsonb))
    from restaurantes r where r.id = p_restaurante
$$;
revoke all on function _financeiro_da_conta(uuid) from public, anon, authenticated;

create or replace function apagar_restaurante(p_restaurante uuid, p_confirmacao text)
returns table(usuario_id uuid) language plpgsql security definer set search_path = public as $$
declare
  v_nome  text;
  v_cnpj  text;
  v_prod  text;
  v_desde timestamptz;
  v_users integer;
  v_regs  integer;
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema apaga contas.';
  end if;

  select nome, cnpj, produto, created_at into v_nome, v_cnpj, v_prod, v_desde
    from restaurantes where id = p_restaurante;
  if v_nome is null then
    raise exception 'Restaurante não encontrado.';
  end if;

  -- ⚠️ A TRAVA. `trim` porque o nome vem de um campo digitado à mão; o resto
  -- é comparação exata de propósito — maiúscula, acento e espaço no meio
  -- contam. Quem não consegue copiar o nome certo não deveria estar apagando.
  if trim(p_confirmacao) is distinct from trim(v_nome) then
    raise exception 'O nome digitado não confere com o do restaurante.';
  end if;

  select count(*) into v_users from perfis where restaurante_id = p_restaurante;
  select count(*) into v_regs  from registros where restaurante_id = p_restaurante;

  insert into admin_exclusoes (restaurante_id, nome, cnpj, produto, criado_em, apagado_por, usuarios, registros, financeiro)
    values (p_restaurante, v_nome, v_cnpj, v_prod, v_desde,
            coalesce(auth.jwt() ->> 'email', 'desconhecido'), v_users, v_regs, _financeiro_da_conta(p_restaurante));

  -- Os ids saem ANTES do delete: depois da cascata não há mais de onde tirar.
  create temporary table _apagar_users on commit drop as
    select id from perfis where restaurante_id = p_restaurante;

  -- ⚠️ As duas que NÃO cascateiam, explicitamente e ANTES do restaurante.
  delete from documentos_historico where restaurante_id = p_restaurante;
  delete from feedback              where restaurante_id = p_restaurante;

  -- e o resto vai junto pela cascata (perfis, documentos, registros,
  -- convites, admin_notas, onboarding, pagamentos)
  delete from restaurantes where id = p_restaurante;

  return query select id from _apagar_users;
end $$;

-- ⚠️ O QUE JÁ ENTROU CONTINUA CONTADO: apagar uma conta diminuía o recebido
-- dos meses passados.
create or replace function recebido_por_mes(p_meses integer default 12)
returns table(mes date, total numeric, quantos integer) language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(sou_super_admin(), false) then
    raise exception 'Apenas o administrador do sistema consulta o recebido.';
  end if;
  return query
    with todos as (
      select p.pago_em as dia, p.valor + p.valor_extras as entrou from pagamentos p
      union all
      select (x ->> 'pago_em')::date, (x ->> 'valor')::numeric + coalesce((x ->> 'valor_extras')::numeric, 0)
        from admin_exclusoes e cross join lateral jsonb_array_elements(coalesce(e.financeiro -> 'pagamentos', '[]'::jsonb)) x
    )
    select date_trunc('month', t.dia::timestamp)::date, sum(t.entrou), count(*)::integer
      from todos t
     where t.dia >= (_hoje_recife() - make_interval(months => greatest(1, least(coalesce(p_meses, 12), 60))))
     group by 1
     order by 1 desc;
end $$;

-- ── 7) QUEM PODE CHAMAR ───────────────────────────────────────────────
-- ⚠️ função recriada com DROP volta aberta a todos: tem de fechar de novo
do $$
declare f text;
begin
  foreach f in array array[
    'minhas_cobrancas_avulsas()', 'minhas_impressoras()', 'minhas_impressoras_todas()', 'cobrar_saldo_impressora(uuid)', 'remover_impressora(uuid)', 'avisar_cobranca_avulsa(uuid, text)', 'avisar_parcela_impressora(uuid, integer, text)',
    'avisar_pagamento(text, text)', 'adicionar_impressora(uuid, text, integer, numeric, date, uuid, text, boolean)', 'definir_pix_proprio(uuid, boolean)',
    'pagar_parcela_impressora(uuid, uuid[])', 'receber_parcela_impressora(uuid, integer, date)', 'corrigir_parcelas_impressora(uuid, integer)', 'limpar_aviso_a_parte(uuid)',
    'registrar_pagamento(uuid, numeric, integer, text, text, integer, numeric, text, date)', 'ativar_assinatura(uuid, integer)',
    'definir_assinatura(uuid, timestamptz)', 'definir_parcela_contrato(uuid, numeric)', 'definir_teste(uuid, timestamptz)',
    'confirmar_aparelho_extra(uuid, uuid, numeric)', 'baixar_cobranca_avulsa(uuid, boolean)', 'apagar_restaurante(uuid, text)', 'recebido_por_mes(integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ── PROVAS (falhou uma, nada é aplicado) ─────────────────────────────
do $$
declare
  c_eu constant text := '318071c2-49c0-41d0-89aa-235f0672e1ad';
  v_aurum text := jsonb_build_object('sub', c_eu, 'aal', 'aal2', 'email', 'prova@exemplo.com', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 60)))::text;
  v_cliente text; u uuid := gen_random_uuid(); v_hoje date := _hoje_recife();
  a uuid; b uuid; c1 uuid; c2 uuid; c3 uuid; i1 uuid; i2 uuid; i3 uuid;
  t timestamptz; d date; n int; v numeric; j jsonb; s text;
begin
  -- (a) os dias do contrato, com datas fixas (os mesmos exemplos do teste do app)
  if _proximo_dia_do_contrato('2026-12-10', 10) <> '2027-01-10' or _proximo_dia_do_contrato('2027-01-31', 31) <> '2027-02-28'
     or _proximo_dia_do_contrato('2027-02-28', 31) <> '2027-03-31' or _proximo_dia_do_contrato('2027-01-17', 10) <> '2027-02-10'
     or _proximo_dia_do_contrato('2027-02-04', 28) <> '2027-02-28' or _proximo_dia_do_contrato('2028-01-30', 30) <> '2028-02-29' then
    raise exception 'M71: o dia do contrato saiu do lugar.';
  end if;
  if _fim_do_dia('2026-12-31 15:00:00-03') <> '2026-12-31 23:59:59-03' or _fim_do_dia('2027-01-01 01:00:00+00') <> '2026-12-31 23:59:59-03' then
    raise exception 'M71: o fim do dia não é o daqui.';
  end if;

  -- ⚠️ TUDO AQUI DENTRO SE DESFAZ: as casas inventadas somem no 'PROVAS_OK'
  begin
    insert into restaurantes (nome, produto) values ('Prova M71 A', 'etiquetas') returning id into a;
    insert into restaurantes (nome, produto) values ('Prova M71 B', 'etiquetas') returning id into b;
    insert into auth.users (id, email) values (u, 'provam71@example.invalid');
    insert into perfis (id, restaurante_id, nome, cargo) values (u, a, 'Prova', 'diretoria')
      on conflict (id) do update set restaurante_id = excluded.restaurante_id;
    v_cliente := jsonb_build_object('sub', u, 'aal', 'aal1', 'email', 'provam71@example.invalid')::text;
    perform set_config('request.jwt.claims', v_aurum, true);

    -- (b) o acesso acaba no fim do dia; data que já passou fica como está
    t := definir_teste(a, now() + interval '3 days');
    if (t at time zone 'America/Recife')::time <> '23:59:59' or (t at time zone 'America/Recife')::date <> v_hoje + 3 then
      raise exception 'M71: o teste não vai até o fim do dia (%).', t; end if;
    t := definir_assinatura(b, now() - interval '1 minute');
    if t > now() then raise exception 'M71: a data que já passou devolveu o acesso.'; end if;

    -- (c) pagou no teste: não perde os dias que faltavam
    t := registrar_pagamento(a, 99.90, 30, 'mensal');
    if (t at time zone 'America/Recife')::date <> v_hoje + 33 then raise exception 'M71: quem pagou no teste ficou até %.', t; end if;
    select count(*) into n from pagamentos where restaurante_id = a and pago_em = v_hoje;
    if n <> 1 then raise exception 'M71: o pagamento não ficou no dia daqui.'; end if;
    -- cortesia com data também conta; e o dia de graça soma do mesmo lugar
    update restaurantes set assinatura_ate = null, teste_ate = null, regime = 'cortesia', cortesia_ate = now() + interval '4 days' where id = b;
    t := ativar_assinatura(b, 7);
    if (t at time zone 'America/Recife')::date <> v_hoje + 11 then raise exception 'M71: a cortesia não contou (%).', t; end if;
    update restaurantes set regime = 'pagante', cortesia_ate = null where id = b;

    -- (d) contrato: 9 dias de atraso, e o próximo vencimento é no mesmo dia
    perform definir_assinatura(b, ((v_hoje - 9) + time '23:59:59') at time zone 'America/Recife');
    perform definir_parcela_contrato(b, 99.90);
    select contrato_dia into n from restaurantes where id = b;
    if n is not null then raise exception 'M71: contrato registrado com a conta vencida já veio com dia (%).', n; end if;
    perform definir_assinatura(b, ((v_hoje - 9) + time '23:59:59') at time zone 'America/Recife');
    select contrato_dia into n from restaurantes where id = b;
    if n <> extract(day from v_hoje - 9)::int then raise exception 'M71: a data escolhida não virou o dia do contrato.'; end if;
    d := _proximo_dia_do_contrato(v_hoje - 9, n);
    t := registrar_pagamento(b, 99.90, 30, 'mensal');
    if (t at time zone 'America/Recife')::date <> d then raise exception 'M71: a parcela atrasada empurrou o vencimento para %.', t; end if;
    -- duas parcelas num Pix só = dois meses
    t := registrar_pagamento(b, 199.80, 60, 'mensal');
    if (t at time zone 'America/Recife')::date <> _proximo_dia_do_contrato(_proximo_dia_do_contrato(d, n), n) then raise exception 'M71: 60 dias não foram dois meses.'; end if;
    -- cortado há meses e pagou UMA: volta a ter acesso
    perform definir_assinatura(b, ((v_hoje - 100) + time '23:59:59') at time zone 'America/Recife');
    perform registrar_pagamento(b, 99.90, 30, 'mensal');
    if not restaurante_pode_escrever(b) then raise exception 'M71: pagou a parcela e continuou sem acesso.'; end if;
    -- dias de graça no contrato vencido: contam de hoje, e o dia combinado fica
    perform definir_assinatura(b, ((v_hoje - 30) + time '23:59:59') at time zone 'America/Recife');
    t := ativar_assinatura(b, 30);
    if (t at time zone 'America/Recife')::date <> v_hoje + 30 then raise exception 'M71: 30 dias de graça terminaram em %.', t; end if;
    select contrato_dia into n from restaurantes where id = b;
    if n <> extract(day from v_hoje - 30)::int then raise exception 'M71: a graça mudou o dia do contrato.'; end if;
    -- e a parcela paga depois da graça não acaba no dia seguinte
    t := registrar_pagamento(b, 99.90, 30, 'mensal');
    if (t at time zone 'America/Recife')::date < v_hoje + 30 + 15 then raise exception 'M71: a parcela depois da graça só foi até %.', t; end if;
    perform definir_parcela_contrato(b, null);
    if exists (select 1 from restaurantes where id = b and contrato_dia is not null) then raise exception 'M71: contrato encerrado e o dia ficou.'; end if;

    -- (e) um aviso para cada cobrança à parte, e só da própria casa
    c1 := (lancar_cobranca_avulsa(a, 'Visita', 80)).id;
    c2 := (lancar_cobranca_avulsa(a, 'Rolo', 40)).id;
    c3 := (lancar_cobranca_avulsa(b, 'De outra casa', 10)).id;
    perform set_config('request.jwt.claims', v_cliente, true);
    execute 'set local role authenticated';
    perform avisar_pagamento('mensal', 'João');
    perform avisar_cobranca_avulsa(c1, 'João');
    begin perform avisar_cobranca_avulsa(c3, 'João'); raise exception 'M71: avisou a cobrança de outra casa.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    begin perform receber_parcela_impressora(c1, 1); raise exception 'M71: o cliente deu baixa.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    begin perform limpar_aviso_a_parte(c1); raise exception 'M71: o cliente limpou o aviso.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    begin perform registrar_pagamento(a, 1, 30); raise exception 'M71: o cliente registrou pagamento.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    select count(*) filter (where avisado_em is not null) into n from minhas_cobrancas_avulsas();
    if n <> 1 then raise exception 'M71: % cobranças avisadas em vez de 1.', n; end if;
    execute 'reset role';
    select aviso_pagamento_plano into s from restaurantes where id = a;
    if s is distinct from 'mensal' then raise exception 'M71: o aviso da visita apagou o da mensalidade (%).', s; end if;
    perform set_config('request.jwt.claims', v_aurum, true);
    begin perform baixar_cobranca_avulsa(c1, false); raise exception 'M71: dispensou cobrança com Pix avisado.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    perform baixar_cobranca_avulsa(c1, true);
    select count(*) into n from pagamentos where restaurante_id = a and plano = 'avulsa' and valor = 80 and dias = 0;
    if n <> 1 then raise exception 'M71: a cobrança recebida não entrou no histórico.'; end if;
    -- o app antigo avisa pelo campo da conta: com uma só em aberto, é dela
    perform set_config('request.jwt.claims', v_cliente, true);
    execute 'set local role authenticated';
    perform avisar_pagamento('cobrança à parte', 'Maria');
    execute 'reset role';
    if not exists (select 1 from cobrancas_avulsas where id = c2 and avisado_por = 'Maria') then raise exception 'M71: o aviso do app antigo se perdeu.'; end if;

    -- (f) impressoras: avança só a que veio no Pix
    perform set_config('request.jwt.claims', v_aurum, true);
    i1 := (adicionar_impressora(a, 'mensal', 12, 60)).id;
    i2 := (adicionar_impressora(a, 'mensal', 12, 60, v_hoje + 90)).id;
    i3 := (adicionar_impressora(p_restaurante => a, p_forma => 'anual', p_parcelas => 1, p_valor_parcela => 560, p_pix_proprio => true)).id;
    begin perform adicionar_impressora(a, 'semestral', 2, 290); raise exception 'M71: aceitou duas formas junto do plano.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    n := pagar_parcela_impressora(a); -- como o painel antigo chama
    if n <> 1 then raise exception 'M71: sem a lista, avançou % impressoras.', n; end if;
    n := pagar_parcela_impressora(a, array[i1]);
    select parcelas_pagas into n from impressoras_vendidas where id = i1;
    if n <> 2 then raise exception 'M71: a impressora paga está em %.', n; end if;
    if exists (select 1 from impressoras_vendidas where id in (i2, i3) and parcelas_pagas > 0) then raise exception 'M71: avançou parcela que ninguém pagou.'; end if;
    perform set_config('request.jwt.claims', v_cliente, true);
    execute 'set local role authenticated';
    begin perform avisar_parcela_impressora(i1, 3, 'Ana'); raise exception 'M71: avisou parcela que vem no plano.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    begin perform avisar_parcela_impressora(i3, 2, 'Ana'); raise exception 'M71: avisou a parcela errada.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    perform avisar_parcela_impressora(i3, 1, 'Ana');
    -- o app antigo não vê a de Pix próprio: somaria no Pix do plano
    select count(*) into n from minhas_impressoras();
    if n <> 2 or (select count(*) from minhas_impressoras_todas()) <> 3 then raise exception 'M71: a lista do cliente veio errada (%).', n; end if;
    execute 'reset role';
    perform set_config('request.jwt.claims', v_aurum, true);
    begin perform cobrar_saldo_impressora(i3); raise exception 'M71: cobrou o saldo com Pix avisado.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    begin perform remover_impressora(i3); raise exception 'M71: removeu com Pix avisado.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    begin perform definir_pix_proprio(i3, false); raise exception 'M71: mudou a cobrança com Pix avisado.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    begin perform receber_parcela_impressora(i3, 2); raise exception 'M71: recebeu a parcela errada.';
    exception when others then if sqlerrm like 'M71:%' then raise; end if; end;
    perform receber_parcela_impressora(i3, 1);
    select count(*) into n from pagamentos where restaurante_id = a and plano = 'impressora' and valor = 560 and dias = 0;
    if n <> 1 or exists (select 1 from impressoras_vendidas where id = i3 and (parcelas_pagas <> 1 or avisado_em is not null)) then
      raise exception 'M71: a parcela de Pix próprio não foi baixada.'; end if;

    -- (g) apagar a conta guarda o que entrou e o que ficou devendo
    select sum(total) into v from recebido_por_mes(1);
    perform set_config('request.jwt.claims', v_aurum, true);
    perform * from apagar_restaurante(a, 'Prova M71 A');
    select financeiro into j from admin_exclusoes where restaurante_id = a;
    if jsonb_array_length(j -> 'pagamentos') <> 3 or jsonb_array_length(j -> 'impressoras') <> 3 or jsonb_array_length(j -> 'cobrancas') <> 2 then
      raise exception 'M71: o histórico guardado veio incompleto: %', left(j::text, 300); end if;
    if j::text ~ '(João|Maria|Ana)' then raise exception 'M71: o histórico guardou o nome de quem pagou.'; end if;
    if (select sum(total) from recebido_por_mes(1)) is distinct from v then raise exception 'M71: apagar a conta mudou o recebido.'; end if;

    raise exception 'PROVAS_OK';
  exception when others then
    if sqlerrm <> 'PROVAS_OK' then raise; end if;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  -- (h) portas
  select string_agg(p.proname, ', ') into s from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
     and p.proname in ('minhas_cobrancas_avulsas', 'minhas_impressoras', 'minhas_impressoras_todas', 'corrigir_parcelas_impressora', 'cobrar_saldo_impressora', 'remover_impressora', 'avisar_cobranca_avulsa', 'avisar_parcela_impressora', 'adicionar_impressora',
       'definir_pix_proprio', 'pagar_parcela_impressora', 'receber_parcela_impressora', 'limpar_aviso_a_parte', '_acesso_com_mais', '_financeiro_da_conta');
  if s is not null then raise exception 'M71: o visitante alcança: %. Abortando.', s; end if;
  select string_agg(p.proname, ', ') into s from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
     and p.proname in ('_hoje_recife', '_fim_do_dia', '_acesso_ate_o_fim_do_dia', '_proximo_dia_do_contrato', '_acesso_com_mais', '_forma_que_trava', '_financeiro_da_conta');
  if s is not null then raise exception 'M71: função interna aberta para quem entrou: %. Abortando.', s; end if;
  select string_agg(p.proname || ' x' || q.n, ', ') into s from (
    select proname, count(*) n from pg_proc where pronamespace = 'public'::regnamespace
       and proname in ('adicionar_impressora', 'pagar_parcela_impressora', 'minhas_impressoras', 'minhas_cobrancas_avulsas') group by 1 having count(*) > 1) q
    join pg_proc p on p.proname = q.proname;
  if s is not null then raise exception 'M71: sobrou função com o mesmo nome: %. Abortando.', s; end if;
  if exists (select 1 from restaurantes where nome like 'Prova M71%') then raise exception 'M71: a casa de prova ficou.'; end if;
end $$;

notify pgrst, 'reload schema';
