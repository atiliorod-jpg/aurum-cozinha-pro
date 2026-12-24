-- =====================================================================
--  MIGRAÇÃO 67 — CAMINHO DE BUSCA FIXO (23/12/2026)
--
--  `_fecha_funcao_nova` (M24) roda sozinha a cada função criada e tira dela a
--  permissão do visitante. Era a única função sem `search_path` fixo, e o
--  verificador do Supabase aponta isso. Não muda o que ela faz.
--
--  Aplicar:  node scripts/rodar-migracao.mjs 67
-- =====================================================================
alter function _fecha_funcao_nova() set search_path = pg_catalog;

-- prova: função nova continua nascendo fechada para o visitante
do $$
begin
  execute 'create function public._sonda_m67() returns int language sql set search_path = public as ''select 1''';
  if has_function_privilege('anon', 'public._sonda_m67()', 'execute') then
    raise exception 'M67: função nova nasceu aberta para o visitante. Abortando.';
  end if;
  execute 'drop function public._sonda_m67()';
end $$;
