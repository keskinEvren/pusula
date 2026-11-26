-- ==============================================================================
-- 🧭 PUSULA — Migration 036: Entity Scope (Kişisel / Startup / Ortak) & Schema Cleanup
-- ==============================================================================
-- 1. Faz 1'de kaldırılan modüllerin DB nesnelerini temizler:
--    routines.dream_id, dreams, credentials, push_subscriptions, notification_preferences
-- 2. 6 finansal tabloya entity_scope ('personal' | 'startup' | 'shared') ekler
--    ve (user_id, entity_scope) kompozit indekslerini oluşturur.
-- 3. fn_restore_vault_replace_atomic fonksiyonunu güncel şemaya uyarlar
--    ve eski yedekler (eksik entity_scope / eski dreams-credentials alanları)
--    için geriye dönük uyumluluk sağlar.
-- ==============================================================================

-- 1. Kaldırılan Modüllerin Şema Temizliği
alter table public.routines
  drop column if exists dream_id;

drop table if exists public.dreams cascade;
drop table if exists public.credentials cascade;
drop table if exists public.push_subscriptions cascade;
drop table if exists public.notification_preferences cascade;

-- 2. Finansal Tablolara entity_scope ('personal' | 'startup' | 'shared') Eklenmesi
alter table public.accounts
  add column if not exists entity_scope text not null default 'personal'
  check (entity_scope in ('personal', 'startup', 'shared'));

alter table public.credit_cards
  add column if not exists entity_scope text not null default 'personal'
  check (entity_scope in ('personal', 'startup', 'shared'));

alter table public.debts
  add column if not exists entity_scope text not null default 'personal'
  check (entity_scope in ('personal', 'startup', 'shared'));

alter table public.incomes
  add column if not exists entity_scope text not null default 'personal'
  check (entity_scope in ('personal', 'startup', 'shared'));

alter table public.subscriptions
  add column if not exists entity_scope text not null default 'personal'
  check (entity_scope in ('personal', 'startup', 'shared'));

-- Mevcut 'İş' grubundaki abonelikleri varsayılan olarak 'startup' kapsamına taşı
update public.subscriptions
set entity_scope = 'startup'
where group_type = 'İş' and entity_scope = 'personal';

alter table public.investments
  add column if not exists entity_scope text not null default 'personal'
  check (entity_scope in ('personal', 'startup', 'shared'));

-- Kompozit indeksler (user_id, entity_scope)
create index if not exists idx_accounts_user_scope
  on public.accounts(user_id, entity_scope);

create index if not exists idx_credit_cards_user_scope
  on public.credit_cards(user_id, entity_scope);

create index if not exists idx_debts_user_scope
  on public.debts(user_id, entity_scope);

create index if not exists idx_incomes_user_scope
  on public.incomes(user_id, entity_scope);

create index if not exists idx_subscriptions_user_scope
  on public.subscriptions(user_id, entity_scope);

create index if not exists idx_investments_user_scope
  on public.investments(user_id, entity_scope);

-- 3. Atomik Vault Geri Yükleme Fonksiyonu (Faz 2 Şeması)
create or replace function public.fn_restore_vault_replace_atomic(p_data jsonb)
returns jsonb
language plpgsql security definer set search_path=public,pg_temp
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

  -- Sahip doğrulaması (dreams ve credentials kaldırıldığı için yalnızca aktif tablolar kontrol edilir;
  -- eski yedeklerde bu anahtarlar varsa güvenle yoksayılır).
  foreach v_key in array array[
    'accounts','credit_cards','transactions','debts','debt_installments','subscriptions','incomes',
    'statement_imports','merchant_mappings','investments','projects','ideas',
    'agenda_items','routines','routine_logs','journal_entries'
  ] loop
    for v_row in select value from jsonb_array_elements(coalesce(p_data->v_key, '[]'::jsonb)) loop
      if v_row->>'user_id' is distinct from v_user_id::text then
        return jsonb_build_object('success', false, 'error', v_key||' içinde başka kullanıcıya ait kayıt var.');
      end if;
    end loop;
  end loop;

  -- Üst tablo referans kontrolleri (kaldırılan dreams referansı hariç tutulur)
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
    select 1 from jsonb_array_elements(coalesce(p_data->'debt_installments', '[]'::jsonb)) r
      where not exists (select 1 from jsonb_array_elements(coalesce(p_data->'debts', '[]'::jsonb)) x where x->>'id'=r->>'debt_id')
    union all
    select 1 from jsonb_array_elements(coalesce(p_data->'ideas', '[]'::jsonb)) r
      where nullif(r->>'promoted_project_id', '') is not null and not exists (select 1 from jsonb_array_elements(coalesce(p_data->'projects', '[]'::jsonb)) x where x->>'id'=r->>'promoted_project_id')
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
  delete from public.transactions where user_id = v_user_id;
  delete from public.card_statements where card_id in (select id from public.credit_cards where user_id = v_user_id);
  delete from public.routine_logs where user_id = v_user_id::text;
  delete from public.statement_imports where user_id = v_user_id;
  delete from public.ideas where user_id = v_user_id;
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

  -- jsonb_populate_recordset eksik JSON anahtarlarını DEFAULT yerine NULL yaptığı için
  -- 6 kapsamlı tabloda eksik entity_scope alanı geri yükleme öncesinde normalize edilir.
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

  insert into public.debts
  select * from jsonb_populate_recordset(
    null::public.debts,
    coalesce(
      (select jsonb_agg(
        case
          when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
          then elem || jsonb_build_object('entity_scope', 'personal')
          else elem
        end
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
        case
          when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
          then elem || jsonb_build_object(
            'entity_scope',
            case when elem->>'group_type' = 'İş' then 'startup' else 'personal' end
          )
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'subscriptions', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.incomes
  select * from jsonb_populate_recordset(
    null::public.incomes,
    coalesce(
      (select jsonb_agg(
        case
          when coalesce(nullif(elem->>'entity_scope', ''), '') = ''
          then elem || jsonb_build_object('entity_scope', 'personal')
          else elem
        end
      ) from jsonb_array_elements(coalesce(p_data->'incomes', '[]'::jsonb)) elem),
      '[]'::jsonb
    )
  );

  insert into public.ideas select * from jsonb_populate_recordset(null::public.ideas, coalesce(p_data->'ideas', '[]'::jsonb));
  insert into public.agenda_items select * from jsonb_populate_recordset(null::public.agenda_items, coalesce(p_data->'agenda_items', '[]'::jsonb));
  insert into public.card_statements select * from jsonb_populate_recordset(null::public.card_statements, coalesce(p_data->'card_statements', '[]'::jsonb));
  insert into public.routine_logs select * from jsonb_populate_recordset(null::public.routine_logs, coalesce(p_data->'routine_logs', '[]'::jsonb));
  insert into public.transactions select * from jsonb_populate_recordset(null::public.transactions, coalesce(p_data->'transactions', '[]'::jsonb));

  return jsonb_build_object('success', true);
exception when others then
  raise;
end;
$$;

revoke all on function public.fn_restore_vault_replace_atomic(jsonb) from public, anon;
grant execute on function public.fn_restore_vault_replace_atomic(jsonb) to authenticated;

notify pgrst, 'reload schema';
