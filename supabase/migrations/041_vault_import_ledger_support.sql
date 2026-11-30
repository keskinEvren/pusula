-- ============================================================================
-- MIGRATION 041: Vault Import Ledger Support (Snapshots & Financial Effects)
-- ============================================================================
-- 1. fn_restore_vault_replace_atomic fonksiyonuna account_balance_snapshots ve
--    financial_effects yedekleme/geri yükleme desteği ekler ve geri yüklenen
--    transactions üzerinden transaction_identities tablosunu yeniden inşa eder.
-- 2. RLS korumalı ekstre defteri tabloları için Merge modunda çalışan güvenli
--    fn_merge_vault_import_ledger_atomic RPC'sini oluşturur.
-- ============================================================================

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
    'merchant_mappings','investments','projects',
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

  -- Debts: eksik entity_scope -> 'personal', eksik currency -> 'TRY'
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

  -- Güçlü ekstre parmak izi korumasını geri yüklenen hareketlerden yeniden inşa et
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

-- Merge modunda ekstre anlık görüntüleri ve finansal etkileri RLS'i gevşetmeden birleştir
create or replace function public.fn_merge_vault_import_ledger_atomic(p_data jsonb)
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
    return jsonb_build_object('success', false, 'error', 'Geçersiz kasa defteri verisi.');
  end if;

  foreach v_key in array array['account_balance_snapshots', 'financial_effects'] loop
    for v_row in select value from jsonb_array_elements(coalesce(p_data->v_key, '[]'::jsonb)) loop
      if v_row->>'user_id' is distinct from v_user_id::text then
        return jsonb_build_object('success', false, 'error', v_key||' içinde başka kullanıcıya ait kayıt var.');
      end if;
    end loop;
  end loop;

  delete from public.account_balance_snapshots s
  where s.user_id = v_user_id
    and exists (
      select 1
      from jsonb_populate_recordset(
        null::public.account_balance_snapshots,
        coalesce(p_data->'account_balance_snapshots', '[]'::jsonb)
      ) incoming
      where incoming.import_id = s.import_id
        and incoming.account_id = s.account_id
        and incoming.id <> s.id
    );

  insert into public.account_balance_snapshots (
    id, user_id, account_id, import_id, observed_on, observed_balance, applied, created_at
  )
  select
    r.id, r.user_id, r.account_id, r.import_id, r.observed_on, r.observed_balance, r.applied, r.created_at
  from jsonb_populate_recordset(
    null::public.account_balance_snapshots,
    coalesce(p_data->'account_balance_snapshots', '[]'::jsonb)
  ) r
  where r.user_id = v_user_id
    and exists (select 1 from public.accounts a where a.id = r.account_id and a.user_id = v_user_id)
    and exists (select 1 from public.statement_imports i where i.id = r.import_id and i.user_id = v_user_id)
  on conflict (id) do update set
    observed_on = excluded.observed_on,
    observed_balance = excluded.observed_balance,
    applied = excluded.applied;

  insert into public.financial_effects (
    id, user_id, import_id, transaction_id, entity_type, entity_id, metric, delta, status, reversed_at, created_at
  )
  select
    r.id,
    r.user_id,
    r.import_id,
    case
      when r.transaction_id is not null and exists (
        select 1 from public.transactions t where t.id = r.transaction_id and t.user_id = v_user_id
      ) then r.transaction_id
      else null
    end as transaction_id,
    r.entity_type,
    r.entity_id,
    r.metric,
    r.delta,
    r.status,
    r.reversed_at,
    r.created_at
  from jsonb_populate_recordset(
    null::public.financial_effects,
    coalesce(p_data->'financial_effects', '[]'::jsonb)
  ) r
  where r.user_id = v_user_id
    and exists (select 1 from public.statement_imports i where i.id = r.import_id and i.user_id = v_user_id)
  on conflict (id) do update set
    transaction_id = excluded.transaction_id,
    entity_type = excluded.entity_type,
    entity_id = excluded.entity_id,
    metric = excluded.metric,
    delta = excluded.delta,
    status = excluded.status,
    reversed_at = excluded.reversed_at;

  return jsonb_build_object('success', true);
exception when others then
  raise;
end;
$$;

revoke all on function public.fn_merge_vault_import_ledger_atomic(jsonb) from public, anon;
grant execute on function public.fn_merge_vault_import_ledger_atomic(jsonb) to authenticated;

notify pgrst, 'reload schema';
