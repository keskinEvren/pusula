-- ==============================================================================
-- 🧭 PUSULA — Migration 037: Fikir -> Proje Birleşimi & Sıfır-Yan-Etkili Proje Atıf Köprüsü
-- ==============================================================================
-- 1. projects_status_check kısıtına 'Fikir' durumunu ekler, ideas kayıtlarını
--    projects tablosuna taşır ve ideas + fn_promote_idea_to_project_atomic'i kaldırır.
-- 2. transactions, subscriptions ve incomes tablolarına opsiyonel
--    project_id (ON DELETE SET NULL) atıf sütunu ve indeksleri ekler.
-- 3. fn_record_income_atomic, fn_record_expense_atomic ve fn_mcp_invoke_atomic
--    fonksiyonlarına p_project_id desteği ekler (bakiye/borç yan etkisi olmadan).
-- 4. fn_restore_vault_replace_atomic fonksiyonunu ideas olmadan ve yetim
--    project_id referanslarını temizleyerek (geriye dönük uyumlu) günceller.
-- ==============================================================================

-- 1. Fikirler -> Projeler Birleşimi
alter table public.projects
  drop constraint if exists projects_status_check;

alter table public.projects
  add constraint projects_status_check
  check (status in ('Fikir', 'Planlama', 'Geliştirmede', 'Canlı', 'Arşiv'));

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'ideas'
  ) then
    insert into public.projects (
      id, user_id, slug, name, description, summary, status, project_type, created_at, updated_at
    )
    select
      i.id,
      i.user_id,
      coalesce(nullif(trim(both '-' from regexp_replace(lower(i.title), '[^a-z0-9]+', '-', 'g')), ''), 'fikir')
        || '-' || substr(i.id::text, 1, 8),
      i.title,
      i.description,
      nullif(left(regexp_replace(coalesce(i.description, ''), '\s+', ' ', 'g'), 180), ''),
      'Fikir',
      'saas',
      i.created_at,
      i.updated_at
    from public.ideas i
    where i.status <> 'promoted'
      and i.promoted_project_id is null
    on conflict (user_id, slug) do nothing;
  end if;
end $$;

drop function if exists public.fn_promote_idea_to_project_atomic(uuid, uuid, text);
drop table if exists public.ideas cascade;

-- 2. Sıfır-Yan-Etkili Proje Atıf Sütunları (Attribution Only)
alter table public.transactions
  add column if not exists project_id uuid references public.projects(id) on delete set null;

alter table public.subscriptions
  add column if not exists project_id uuid references public.projects(id) on delete set null;

alter table public.incomes
  add column if not exists project_id uuid references public.projects(id) on delete set null;

create index if not exists idx_transactions_user_project_date
  on public.transactions(user_id, project_id, date desc);

create index if not exists idx_subscriptions_user_project
  on public.subscriptions(user_id, project_id);

create index if not exists idx_incomes_user_project
  on public.incomes(user_id, project_id);

-- 3. Atomik Gelir & Harcama RPC'leri (p_project_id destekli)
create or replace function public.fn_record_income_atomic(
  p_user_id uuid,
  p_date date,
  p_amount numeric,
  p_description text,
  p_analysis_group text default 'Kişisel',
  p_merchant text default null,
  p_account_id uuid default null,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id uuid := auth.uid();
  v_tx_id uuid;
begin
  if v_caller_id is null or p_user_id is null or p_user_id <> v_caller_id then
    return jsonb_build_object('success', false, 'error', 'Yetkisiz erişim.');
  end if;

  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or p_amount <= 0 then
    return jsonb_build_object('success', false, 'error', 'Tutar sıfırdan büyük olmalıdır.');
  end if;

  if p_account_id is null then
    return jsonb_build_object('success', false, 'error', 'Hesap seçilmelidir.');
  end if;

  perform id from public.accounts
  where id = p_account_id and user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('success', false, 'error', 'Hesap bulunamadı veya yetkisiz erişim.');
  end if;

  if p_project_id is not null then
    perform id from public.projects
    where id = p_project_id and user_id = p_user_id;

    if not found then
      return jsonb_build_object('success', false, 'error', 'Proje bulunamadı veya yetkisiz erişim.');
    end if;
  end if;

  update public.accounts
  set balance = balance + p_amount, updated_at = now()
  where id = p_account_id and user_id = p_user_id;

  insert into public.transactions (
    user_id, date, type, description, amount, analysis_group,
    merchant, account_id, project_id
  ) values (
    p_user_id, p_date, 'Gelir', p_description, p_amount, coalesce(p_analysis_group, 'Kişisel'),
    p_merchant, p_account_id, p_project_id
  ) returning id into v_tx_id;

  return jsonb_build_object('success', true, 'transaction_id', v_tx_id);
end;
$$;

revoke all on function public.fn_record_income_atomic(uuid,date,numeric,text,text,text,uuid,uuid) from public, anon;
grant execute on function public.fn_record_income_atomic(uuid,date,numeric,text,text,text,uuid,uuid) to authenticated;

create or replace function public.fn_record_expense_atomic(
  p_user_id uuid,
  p_date date,
  p_amount numeric,
  p_description text,
  p_analysis_group text default 'Kişisel',
  p_merchant text default null,
  p_account_id uuid default null,
  p_card_id uuid default null,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id uuid := auth.uid();
  v_tx_id uuid;
  v_acc_balance numeric;
begin
  if v_caller_id is null or p_user_id is null or p_user_id <> v_caller_id then
    return jsonb_build_object('success', false, 'error', 'Yetkisiz erişim.');
  end if;

  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or p_amount <= 0 then
    return jsonb_build_object('success', false, 'error', 'Tutar sıfırdan büyük olmalıdır.');
  end if;

  if p_account_id is null and p_card_id is null then
    return jsonb_build_object('success', false, 'error', 'Hesap veya kart seçilmelidir.');
  end if;

  if p_account_id is not null and p_card_id is not null then
    return jsonb_build_object('success', false, 'error', 'Tek bir hesap veya kart seçilmelidir.');
  end if;

  if p_project_id is not null then
    perform id from public.projects
    where id = p_project_id and user_id = p_user_id;

    if not found then
      return jsonb_build_object('success', false, 'error', 'Proje bulunamadı veya yetkisiz erişim.');
    end if;
  end if;

  if p_card_id is not null then
    perform id from public.credit_cards where id=p_card_id and user_id=p_user_id for update;
    if not found then
      return jsonb_build_object('success', false, 'error', 'Kredi kartı bulunamadı veya yetkisiz erişim.');
    end if;
  end if;

  if p_account_id is not null then
    select balance into v_acc_balance
    from public.accounts
    where id = p_account_id and user_id = p_user_id
    for update;

    if not found then
      return jsonb_build_object('success', false, 'error', 'Hesap bulunamadı veya yetkisiz erişim.');
    end if;

    update public.accounts
    set balance = balance - p_amount, updated_at = now()
    where id = p_account_id and user_id = p_user_id;
  end if;

  if p_card_id is not null then
    update public.credit_cards
    set current_debt = current_debt + p_amount, updated_at = now()
    where id = p_card_id and user_id = p_user_id;

    if not found then
      return jsonb_build_object('success', false, 'error', 'Kredi kartı bulunamadı veya yetkisiz erişim.');
    end if;
  end if;

  insert into public.transactions (
    user_id, date, type, description, amount, analysis_group,
    merchant, account_id, card_id, project_id
  ) values (
    p_user_id, p_date, 'Harcama', p_description, p_amount, coalesce(p_analysis_group, 'Kişisel'),
    p_merchant, p_account_id, p_card_id, p_project_id
  ) returning id into v_tx_id;

  return jsonb_build_object('success', true, 'transaction_id', v_tx_id);
end;
$$;

revoke all on function public.fn_record_expense_atomic(uuid,date,numeric,text,text,text,uuid,uuid,uuid) from public, anon;
grant execute on function public.fn_record_expense_atomic(uuid,date,numeric,text,text,text,uuid,uuid,uuid) to authenticated;

-- 4. MCP Atomik Köprüsü Güncellemesi (ideas kolu kaldırılır, project_id iletilir)
create or replace function public.fn_mcp_invoke_atomic(
  p_user_id uuid,
  p_rpc_name text,
  p_args jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prev_sub text := current_setting('request.jwt.claim.sub', true);
  v_prev_claims text := current_setting('request.jwt.claims', true);
  v_result jsonb;
begin
  if p_user_id is null then
    return jsonb_build_object('success', false, 'error', 'Geçersiz kullanıcı kimliği.');
  end if;

  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text,
    true
  );

  if p_rpc_name = 'fn_record_expense_atomic' then
    v_result := public.fn_record_expense_atomic(
      p_user_id,
      (p_args->>'date')::date,
      (p_args->>'amount')::numeric,
      p_args->>'description',
      coalesce(nullif(p_args->>'analysis_group', ''), 'Kişisel'),
      nullif(p_args->>'merchant', ''),
      nullif(p_args->>'account_id', '')::uuid,
      nullif(p_args->>'card_id', '')::uuid,
      nullif(p_args->>'project_id', '')::uuid
    );
  elsif p_rpc_name = 'fn_record_income_atomic' then
    v_result := public.fn_record_income_atomic(
      p_user_id,
      (p_args->>'date')::date,
      (p_args->>'amount')::numeric,
      p_args->>'description',
      coalesce(nullif(p_args->>'analysis_group', ''), 'Kişisel'),
      nullif(p_args->>'merchant', ''),
      nullif(p_args->>'account_id', '')::uuid,
      nullif(p_args->>'project_id', '')::uuid
    );
  elsif p_rpc_name = 'fn_record_payment_atomic' then
    v_result := public.fn_record_payment_atomic(
      p_user_id,
      (p_args->>'date')::date,
      (p_args->>'amount')::numeric,
      p_args->>'description',
      p_args->>'type',
      nullif(p_args->>'account_id', '')::uuid,
      (p_args->>'target_id')::uuid
    );
  elsif p_rpc_name = 'fn_record_transfer_atomic' then
    v_result := public.fn_record_transfer_atomic(
      p_user_id,
      (p_args->>'date')::date,
      (p_args->>'amount')::numeric,
      p_args->>'description',
      (p_args->>'source_account_id')::uuid,
      (p_args->>'target_account_id')::uuid
    );
  elsif p_rpc_name = 'fn_record_entity_fifo_payment_atomic' then
    v_result := public.fn_record_entity_fifo_payment_atomic(
      p_user_id,
      p_args->>'person_or_entity',
      p_args->>'type',
      (p_args->>'amount')::numeric,
      (p_args->>'date')::date,
      nullif(p_args->>'description', ''),
      nullif(p_args->>'account_id', '')::uuid
    );
  else
    v_result := jsonb_build_object('success', false, 'error', 'İzin verilmeyen veya bilinmeyen RPC.');
  end if;

  perform set_config('request.jwt.claim.sub', coalesce(v_prev_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
  return v_result;
exception when others then
  perform set_config('request.jwt.claim.sub', coalesce(v_prev_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
  raise;
end;
$$;

-- 5. Atomik Vault Geri Yükleme Fonksiyonu (Faz 3 Şeması: ideas kaldırılır, yetim project_id temizlenir)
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

  foreach v_key in array array[
    'accounts','credit_cards','transactions','debts','debt_installments','subscriptions','incomes',
    'statement_imports','merchant_mappings','investments','projects',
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

  -- Subscriptions: eksik entity_scope normalize + yetim project_id temizliği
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

  -- Incomes: eksik entity_scope normalize + yetim project_id temizliği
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

  -- Transactions: geriye dönük uyumluluk için yetim/silinmiş project_id referansları NULL yapılır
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

  return jsonb_build_object('success', true);
exception when others then
  raise;
end;
$$;

revoke all on function public.fn_restore_vault_replace_atomic(jsonb) from public, anon;
grant execute on function public.fn_restore_vault_replace_atomic(jsonb) to authenticated;

notify pgrst, 'reload schema';
