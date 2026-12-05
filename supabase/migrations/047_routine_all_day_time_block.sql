-- ==============================================================================
-- 🧭 PUSULA — Migration 047: Rutinlerde 'all_day' (Tüm Gün) Zaman Dilimi
-- ==============================================================================

do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'routines'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%time_block%'
  loop
    execute format('alter table public.routines drop constraint if exists %I', v_conname);
  end loop;
end $$;

alter table public.routines
  add constraint routines_time_block_check
  check (time_block in ('all_day', 'morning', 'afternoon', 'evening', 'night'));

notify pgrst, 'reload schema';
