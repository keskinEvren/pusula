-- ==============================================================================
-- 🧭 PUSULA — Migration 035: UX Improvements (Projects, Subscriptions, FIFO Debt)
-- ==============================================================================
-- 1. projects: summary ve next_action alanları
-- 2. subscriptions: renewal_day (1-31) ve payment_card_id alanları
-- 3. fn_record_entity_fifo_payment_atomic: Kurum bazlı FIFO toplu tahsilat / ödeme
-- 4. fn_mcp_invoke_atomic köprüsüne yeni FIFO RPC'sinin eklenmesi

-- 1. Projeler: Kısa Özet ve Sıradaki Adım
alter table public.projects
  add column if not exists summary text default null,
  add column if not exists next_action text default null;

-- 2. Abonelikler: Yenilenme Günü (1-31) ve Kayıtlı Kredi Kartı Bağlantısı
alter table public.subscriptions
  add column if not exists renewal_day integer default null,
  add column if not exists payment_card_id uuid references public.credit_cards(id) on delete set null;

alter table public.subscriptions
  drop constraint if exists subscriptions_renewal_day_check;

alter table public.subscriptions
  add constraint subscriptions_renewal_day_check
  check (renewal_day is null or (renewal_day >= 1 and renewal_day <= 31));

-- 3. Kurum Bazlı FIFO Ödeme / Tahsilat Atomik RPC
create or replace function public.fn_record_entity_fifo_payment_atomic(
  p_user_id uuid,
  p_person_or_entity text,
  p_type text,
  p_amount numeric,
  p_date date,
  p_description text default null,
  p_account_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id uuid := auth.uid();
  v_amount numeric := round(p_amount, 2);
  v_debt_type text;
  v_total_remaining numeric := 0;
  v_left numeric;
  v_deduct numeric;
  v_debt record;
  v_allocations jsonb := '[]'::jsonb;
  v_tx_id uuid := null;
  v_desc text;
begin
  if v_caller_id is null or p_user_id is null or p_user_id is distinct from v_caller_id then
    return jsonb_build_object('success', false, 'error', 'Yetkisiz erişim.');
  end if;

  if nullif(trim(p_person_or_entity), '') is null then
    return jsonb_build_object('success', false, 'error', 'Kurum veya kişi adı boş olamaz.');
  end if;

  if p_type is null or p_type not in ('Tahsilat', 'Borç Ödemesi') then
    return jsonb_build_object('success', false, 'error', 'Geçersiz işlem türü. Tahsilat veya Borç Ödemesi olmalıdır.');
  end if;

  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or p_amount <= 0 or v_amount <= 0 then
    return jsonb_build_object('success', false, 'error', 'Tutar sıfırdan büyük olmalıdır.');
  end if;

  if p_account_id is not null then
    perform id from public.accounts
    where id = p_account_id and user_id = p_user_id
    for update;

    if not found then
      return jsonb_build_object('success', false, 'error', 'Hesap bulunamadı.');
    end if;
  end if;

  v_debt_type := case when p_type = 'Tahsilat' then 'Alacak' else 'Borç' end;

  -- İlgili kurumun tüm açık kayıtlarını FIFO sırasıyla kilitle
  for v_debt in
    select id, remaining
    from public.debts
    where user_id = p_user_id
      and type = v_debt_type
      and status = 'Açık'
      and remaining > 0
      and lower(trim(person_or_entity)) = lower(trim(p_person_or_entity))
    order by created_at asc, id asc
    for update
  loop
    v_total_remaining := v_total_remaining + coalesce(v_debt.remaining, 0);
  end loop;

  if v_total_remaining <= 0 then
    return jsonb_build_object('success', false, 'error', 'Bu kurum için açık borç/alacak kaydı bulunamadı.');
  end if;

  if v_amount > v_total_remaining then
    return jsonb_build_object(
      'success', false,
      'error', 'Tutar kurumun toplam kalan bakiyesini (' || v_total_remaining || ' TL) aşamaz.'
    );
  end if;

  v_left := v_amount;

  for v_debt in
    select id, remaining, past_payments, description
    from public.debts
    where user_id = p_user_id
      and type = v_debt_type
      and status = 'Açık'
      and remaining > 0
      and lower(trim(person_or_entity)) = lower(trim(p_person_or_entity))
    order by created_at asc, id asc
  loop
    exit when v_left <= 0;

    v_deduct := round(least(v_left, v_debt.remaining), 2);
    if v_deduct <= 0 then
      continue;
    end if;

    update public.debts
    set remaining = round(remaining - v_deduct, 2),
        past_payments = round(coalesce(past_payments, 0) + v_deduct, 2),
        status = case when round(remaining - v_deduct, 2) <= 0 then 'Kapatıldı' else 'Açık' end,
        updated_at = now()
    where id = v_debt.id and user_id = p_user_id;

    v_allocations := v_allocations || jsonb_build_array(
      jsonb_build_object(
        'debt_id', v_debt.id,
        'description', v_debt.description,
        'deducted', v_deduct,
        'remaining_after', round(v_debt.remaining - v_deduct, 2)
      )
    );

    v_left := round(v_left - v_deduct, 2);
  end loop;

  v_desc := coalesce(nullif(trim(p_description), ''), trim(p_person_or_entity) || ' — FIFO ' || p_type);

  if p_account_id is not null then
    update public.accounts
    set balance = balance + case when p_type = 'Tahsilat' then v_amount else -v_amount end,
        updated_at = now()
    where id = p_account_id and user_id = p_user_id;

    insert into public.transactions (
      user_id, date, type, description, merchant, amount, analysis_group, account_id
    ) values (
      p_user_id, p_date, p_type, v_desc, trim(p_person_or_entity), v_amount, 'Hariç', p_account_id
    ) returning id into v_tx_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'transaction_id', v_tx_id,
    'total_applied', v_amount,
    'allocations', v_allocations
  );
end;
$$;

revoke all on function public.fn_record_entity_fifo_payment_atomic(uuid, text, text, numeric, date, text, uuid) from public, anon;
grant execute on function public.fn_record_entity_fifo_payment_atomic(uuid, text, text, numeric, date, text, uuid) to authenticated;

-- 4. MCP Atomik Köprüsünü Güncelle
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

  if p_rpc_name = 'fn_promote_idea_to_project_atomic' then
    v_result := public.fn_promote_idea_to_project_atomic(
      p_user_id,
      (p_args->>'idea_id')::uuid,
      p_args->>'slug'
    );
  elsif p_rpc_name = 'fn_record_expense_atomic' then
    v_result := public.fn_record_expense_atomic(
      p_user_id,
      (p_args->>'date')::date,
      (p_args->>'amount')::numeric,
      p_args->>'description',
      coalesce(nullif(p_args->>'analysis_group', ''), 'Kişisel'),
      nullif(p_args->>'merchant', ''),
      nullif(p_args->>'account_id', '')::uuid,
      nullif(p_args->>'card_id', '')::uuid,
      null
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
      null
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

notify pgrst, 'reload schema';
