-- ==============================================================================
-- 🧭 PUSULA — Migration 042: Somut Yıllık Hedefler (yearly_goals)
-- ==============================================================================
-- 1. public.yearly_goals tablosunu, indekslerini ve RLS politikalarını oluşturur.
-- 2. fn_restore_vault_replace_atomic fonksiyonuna yearly_goals yedekleme ve
--    geri yükleme desteği ekler (eski yedeklerle %100 geriye dönük uyumlu).
-- ==============================================================================

create table if not exists public.yearly_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  year integer not null check (year between 2020 and 2100),
  title text not null check (char_length(trim(title)) > 0),
  category text not null default 'İş & Ürün'
    check (category in ('Finans', 'İş & Ürün', 'Sağlık', 'Kişisel', 'Öğrenme')),
  quarter text not null default 'Yıl Boyu'
    check (quarter in ('Q1', 'Q2', 'Q3', 'Q4', 'Yıl Boyu')),
  target_value numeric(14, 2) not null default 1 check (target_value > 0),
  current_value numeric(14, 2) not null default 0 check (current_value >= 0),
  unit text not null default 'Adet',
  status text not null default 'Aktif'
    check (status in ('Aktif', 'Tamamlandı', 'Ertelendi')),
  project_id uuid references public.projects(id) on delete set null,
  note text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_yearly_goals_user_year_status
  on public.yearly_goals(user_id, year desc, status);

create index if not exists idx_yearly_goals_user_project
  on public.yearly_goals(user_id, project_id)
  where project_id is not null;

alter table public.yearly_goals enable row level security;

drop policy if exists "yearly_goals_select_own" on public.yearly_goals;
create policy "yearly_goals_select_own"
  on public.yearly_goals for select
  using ((select auth.uid()) = user_id);

drop policy if exists "yearly_goals_insert_own" on public.yearly_goals;
create policy "yearly_goals_insert_own"
  on public.yearly_goals for insert
  with check ((select auth.uid()) = user_id);

drop policy if exists "yearly_goals_update_own" on public.yearly_goals;
create policy "yearly_goals_update_own"
  on public.yearly_goals for update
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "yearly_goals_delete_own" on public.yearly_goals;
create policy "yearly_goals_delete_own"
  on public.yearly_goals for delete
  using ((select auth.uid()) = user_id);

-- Vault replace restore fonksiyonunu yearly_goals desteğiyle güncelle
create or replace function public.fn_restore_vault_replace_atomic(p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_key text;
  v_row jsonb;
begin
  if v_user_id is null then
    return jsonb_build_object('success', false, 'error', 'Yetkisiz erişim.');
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    return jsonb_build_object('success', false, 'error', 'Geçersiz kasa verisi.');
  end if;

  foreach v_key in array array[
    'accounts','credit_cards','transactions','debts','debt_installments','subscriptions','incomes',
    'statement_imports','account_balance_snapshots','financial_effects',
    'merchant_mappings','investments','projects','yearly_goals',
    'agenda_items','routines','routine_logs','journal_entries'
  ] loop
    for v_row in select value from jsonb_array_elements(coalesce(p_data->v_key, '[]'::jsonb)) loop
      if v_row->>'user_id' is distinct from v_user_id::text then
        return jsonb_build_object('success', false, 'error', v_key||' içinde başka kullanıcıya ait kayıt var.');
      end if;
    end loop;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(coalesce(p_data->'card_statements', '[]'::jsonb)) r
      where not exists (select 1 from jsonb_array_elements(coalesce(p_data->'credit_cards', '[]'::jsonb)) x where x->>'id'=r->>'card_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'routine_logs', '[]'::jsonb)) r
      where not exists (select 1 from jsonb_array_elements(coalesce(p_data->'routines', '[]'::jsonb)) x where x->>'id'=r->>'routine_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'statement_imports', '[]'::jsonb)) r
      where nullif(r->>'card_id', '') is not null and not exists (select 1 from jsonb_array_elements(coalesce(p_data->'credit_cards', '[]'::jsonb)) x where x->>'id'=r->>'card_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'statement_imports', '[]'::jsonb)) r
      where nullif(r->>'source_account_id', '') is not null and not exists (select 1 from jsonb_array_elements(coalesce(p_data->'accounts', '[]'::jsonb)) x where x->>'id'=r->>'source_account_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'account_balance_snapshots', '[]'::jsonb)) r
      where not exists (select 1 from jsonb_array_elements(coalesce(p_data->'accounts', '[]'::jsonb)) x where x->>'id'=r->>'account_id')
         or not exists (select 1 from jsonb_array_elements(coalesce(p_data->'statement_imports', '[]'::jsonb)) x where x->>'id'=r->>'import_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'financial_effects', '[]'::jsonb)) r
      where not exists (select 1 from jsonb_array_elements(coalesce(p_data->'statement_imports', '[]'::jsonb)) x where x->>'id'=r->>'import_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'debt_installments', '[]'::jsonb)) r
      where not exists (select 1 from jsonb_array_elements(coalesce(p_data->'debts', '[]'::jsonb)) x where x->>'id'=r->>'debt_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'agenda_items', '[]'::jsonb)) r
      where nullif(r->>'project_id', '') is not null and not exists (select 1 from jsonb_array_elements(coalesce(p_data->'projects', '[]'::jsonb)) x where x->>'id'=r->>'project_id')
  ) then
    return jsonb_build_object('success', false, 'error', 'Yedek başka kullanıcıya veya eksik bir üst kayda referans veriyor.');
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_data->'transactions', '[]'::jsonb)) r
    cross join lateral (values
      ('accounts', r->>'account_id'),
      ('credit_cards', r->>'card_id'),
      ('statement_imports', r->>'import_id')
    ) as ref(table_key, ref_id)
    where nullif(ref.ref_id, '') is not null
      and not exists (
        select 1 from jsonb_array_elements(coalesce(p_data->ref.table_key, '[]'::jsonb)) x
        where x->>'id' = ref.ref_id
      )
  ) then
    return jsonb_build_object('success', false, 'error', 'Yedekteki bir hareket başka kullanıcıya veya eksik bir üst kayda referans veriyor.');
  end if;

  -- Bağımlılıkların tersi sırasında silme
  delete from public.financial_effects where user_id = v_user_id;
  delete from public.account_balance_snapshots where user_id = v_user_id;
  delete from public.transaction_identities where user_id = v_user_id;
  delete from public.transactions where user_id = v_user_id;
  delete from public.card_statements where card_id in (select id from public.credit_cards where user_id = v_user_id);
  delete from public.routine_logs where user_id = v_user_id::text;
  delete from public.statement_imports where user_id = v_user_id;
  delete from public.agenda_items where user_id = v_user_id;
  delete from public.yearly_goals where user_id = v_user_id;
  delete from public.subscriptions where user_id = v_user_id;
  delete from public.incomes where user_id = v_user_id;
  delete from public.debt_installments where user_id = v_user_id;
  delete from public.debts where user_id = v_user_id;
  delete from public.routines where user_id = v_user_id::text;
  delete from public.journal_entries where user_id = v_user_id::text;
  delete from public.merchant_mappings where user_id = v_user_id;
  delete from public.investments where user_id = v_user_id;
  delete from public.projects where user_id = v_user_id;
  delete from public.credit_cards where user_id = v_user_id;
  delete from public.accounts where user_id = v_user_id;

  insert into public.accounts
  select * from jsonb_populate_recordset(
    null::public.accounts,
    coalesce(
      (select jsonb_agg(
        case
          when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
          then elem || jsonb_build_object('entity_scope', 'personal')
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'accounts', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.credit_cards
  select * from jsonb_populate_recordset(
    null::public.credit_cards,
    coalesce(
      (select jsonb_agg(
        case
          when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
          then elem || jsonb_build_object('entity_scope', 'personal')
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'credit_cards', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.projects select * from jsonb_populate_recordset(null::public.projects, coalesce(p_data->'projects', '[]'::jsonb));

  insert into public.yearly_goals
  select * from jsonb_populate_recordset(
    null::public.yearly_goals,
    coalesce(
      (select jsonb_agg(
        case
          when nullif(elem->>'project_id', '') is not null
            and not exists (
              select 1 from jsonb_array_elements(coalesce(p_data->'projects', '[]'::jsonb)) p
              where p->>'id' = elem->>'project_id'
            )
          then elem || jsonb_build_object('project_id', null)
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'yearly_goals', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.investments
  select * from jsonb_populate_recordset(
    null::public.investments,
    coalesce(
      (select jsonb_agg(
        case
          when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
          then elem || jsonb_build_object('entity_scope', 'personal')
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'investments', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.merchant_mappings select * from jsonb_populate_recordset(null::public.merchant_mappings, coalesce(p_data->'merchant_mappings', '[]'::jsonb));
  insert into public.journal_entries select * from jsonb_populate_recordset(null::public.journal_entries, coalesce(p_data->'journal_entries', '[]'::jsonb));
  insert into public.routines select * from jsonb_populate_recordset(null::public.routines, coalesce(p_data->'routines', '[]'::jsonb));
  insert into public.statement_imports select * from jsonb_populate_recordset(null::public.statement_imports, coalesce(p_data->'statement_imports', '[]'::jsonb));

  insert into public.debts
  select * from jsonb_populate_recordset(
    null::public.debts,
    coalesce(
      (select jsonb_agg(
        (
          case
            when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
            then elem || jsonb_build_object('entity_scope', 'personal')
            else elem
          end
        ) || (
          case
            when coalesce(nullif(elem->>'currency', ''), '') = ''
            then jsonb_build_object('currency', 'TRY')
            else '{}'::jsonb
          end
        )
      ) from jsonb_array_elements(coalesce(p_data->'debts', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.debt_installments select * from jsonb_populate_recordset(null::public.debt_installments, coalesce(p_data->'debt_installments', '[]'::jsonb));

  insert into public.subscriptions
  select * from jsonb_populate_recordset(
    null::public.subscriptions,
    coalesce(
      (select jsonb_agg(
        (
          case
            when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
            then elem || jsonb_build_object(
              'entity_scope',
              case when elem->>'group_type' = 'İş' then 'startup' else 'personal' end
            )
            else elem
          end
        ) || (
          case
            when nullif(elem->>'project_id', '') is not null
              and not exists (
                select 1 from jsonb_array_elements(coalesce(p_data->'projects', '[]'::jsonb)) p
                where p->>'id' = elem->>'project_id'
              )
            then jsonb_build_object('project_id', null)
            else '{}'::jsonb
          end
        )
      ) from jsonb_array_elements(coalesce(p_data->'subscriptions', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.incomes
  select * from jsonb_populate_recordset(
    null::public.incomes,
    coalesce(
      (select jsonb_agg(
        (
          case
            when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
            then elem || jsonb_build_object('entity_scope', 'personal')
            else elem
          end
        ) || (
          case
            when nullif(elem->>'project_id', '') is not null
              and not exists (
                select 1 from jsonb_array_elements(coalesce(p_data->'projects', '[]'::jsonb)) p
                where p->>'id' = elem->>'project_id'
              )
            then jsonb_build_object('project_id', null)
            else '{}'::jsonb
          end
        )
      ) from jsonb_array_elements(coalesce(p_data->'incomes', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.agenda_items select * from jsonb_populate_recordset(null::public.agenda_items, coalesce(p_data->'agenda_items', '[]'::jsonb));
  insert into public.card_statements select * from jsonb_populate_recordset(null::public.card_statements, coalesce(p_data->'card_statements', '[]'::jsonb));
  insert into public.routine_logs select * from jsonb_populate_recordset(null::public.routine_logs, coalesce(p_data->'routine_logs', '[]'::jsonb));

  insert into public.transactions
  select * from jsonb_populate_recordset(
    null::public.transactions,
    coalesce(
      (select jsonb_agg(
        case
          when nullif(elem->>'project_id', '') is not null
            and not exists (
              select 1 from jsonb_array_elements(coalesce(p_data->'projects', '[]'::jsonb)) p
              where p->>'id' = elem->>'project_id'
            )
          then elem || jsonb_build_object('project_id', null)
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'transactions', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.transaction_identities (user_id, source_fingerprint, transaction_id)
  select t.user_id, t.source_fingerprint, t.id
  from public.transactions t
  where t.user_id = v_user_id
    and t.fingerprint_strength = 'strong'
    and nullif(t.source_fingerprint, '') is not null
  on conflict (user_id, source_fingerprint) do nothing;

  insert into public.account_balance_snapshots
  select * from jsonb_populate_recordset(
    null::public.account_balance_snapshots,
    coalesce(p_data->'account_balance_snapshots', '[]'::jsonb)
  );

  insert into public.financial_effects
  select * from jsonb_populate_recordset(
    null::public.financial_effects,
    coalesce(
      (select jsonb_agg(
        case
          when nullif(elem->>'transaction_id', '') is not null
            and not exists (
              select 1 from jsonb_array_elements(coalesce(p_data->'transactions', '[]'::jsonb)) t
              where t->>'id' = elem->>'transaction_id'
            )
          then elem || jsonb_build_object('transaction_id', null)
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'financial_effects', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  return jsonb_build_object('success', true);
exception when others then
  raise;
end;
$$;

revoke all on function public.fn_restore_vault_replace_atomic(jsonb) from public, anon;
grant execute on function public.fn_restore_vault_replace_atomic(jsonb) to authenticated;

notify pgrst, 'reload schema';
