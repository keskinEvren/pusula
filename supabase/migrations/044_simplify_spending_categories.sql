-- ==============================================================================
-- 🧭 PUSULA — Migration 044: Sadeleştirilmiş 10'lu Harcama Kategorileri (Seçenek 3)
-- ==============================================================================
-- 1. Eski 13'lü kategorileri yeni 10 minimalist kategoriye dönüştürür.
-- 2. transactions.category ve merchant_mappings.default_category CHECK kısıtlarını
--    yeni 10 kategori ile günceller.
-- ==============================================================================

alter table public.transactions
  drop constraint if exists transactions_category_check;

alter table public.merchant_mappings
  drop constraint if exists merchant_mappings_default_category_check;

update public.transactions
set category = case category
  when 'Süpermarket & Market' then 'Market'
  when 'Yeme & İçme' then 'Yeme & İçme'
  when 'Giyim & Aksesuar' then 'Alışveriş & Giyim'
  when 'Online Alışveriş & Perakende' then 'Alışveriş & Giyim'
  when 'Ev & Kira / Aidat' then 'Ev & Faturalar'
  when 'Fatura & İletişim' then 'Ev & Faturalar'
  when 'Ulaşım & Akaryakıt' then 'Ulaşım'
  when 'Sağlık & Spor' then 'Sağlık & Bakım'
  when 'Online Abonelik & SaaS' then 'Abonelikler'
  when 'Eğitim & Sınav' then 'Eğitim & Gelişim'
  when 'Eğlence & Seyahat' then 'Eğlence & Seyahat'
  when 'Finansman & Vergi' then 'Finansman & Diğer'
  when 'Diğer' then 'Finansman & Diğer'
  else category
end
where category is not null;

update public.merchant_mappings
set default_category = case default_category
  when 'Süpermarket & Market' then 'Market'
  when 'Yeme & İçme' then 'Yeme & İçme'
  when 'Giyim & Aksesuar' then 'Alışveriş & Giyim'
  when 'Online Alışveriş & Perakende' then 'Alışveriş & Giyim'
  when 'Ev & Kira / Aidat' then 'Ev & Faturalar'
  when 'Fatura & İletişim' then 'Ev & Faturalar'
  when 'Ulaşım & Akaryakıt' then 'Ulaşım'
  when 'Sağlık & Spor' then 'Sağlık & Bakım'
  when 'Online Abonelik & SaaS' then 'Abonelikler'
  when 'Eğitim & Sınav' then 'Eğitim & Gelişim'
  when 'Eğlence & Seyahat' then 'Eğlence & Seyahat'
  when 'Finansman & Vergi' then 'Finansman & Diğer'
  when 'Diğer' then 'Finansman & Diğer'
  else default_category
end
where default_category is not null;

alter table public.transactions
  add constraint transactions_category_check
  check (
    category is null or category in (
      'Market',
      'Yeme & İçme',
      'Alışveriş & Giyim',
      'Ev & Faturalar',
      'Ulaşım',
      'Sağlık & Bakım',
      'Abonelikler',
      'Eğitim & Gelişim',
      'Eğlence & Seyahat',
      'Finansman & Diğer'
    )
  );

alter table public.merchant_mappings
  add constraint merchant_mappings_default_category_check
  check (
    default_category is null or default_category in (
      'Market',
      'Yeme & İçme',
      'Alışveriş & Giyim',
      'Ev & Faturalar',
      'Ulaşım',
      'Sağlık & Bakım',
      'Abonelikler',
      'Eğitim & Gelişim',
      'Eğlence & Seyahat',
      'Finansman & Diğer'
    )
  );

-- fn_commit_statement_import_atomic güncellemesi: yeni 10 kategori izin listesi
create or replace function public.fn_commit_statement_import_atomic(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := (p_payload->>'user_id')::uuid;
  v_import_id uuid;
  v_existing public.statement_imports%rowtype;
  v_tx jsonb;
  v_tx_id uuid;
  v_account_id uuid := nullif(p_payload->>'account_id','')::uuid;
  v_card_id uuid := nullif(p_payload->>'card_id','')::uuid;
  v_import_type text := p_payload->>'import_type';
  v_bank text := coalesce(nullif(p_payload->>'bank',''),'Banka Dökümü');
  v_source_ref text := nullif(p_payload->>'source_account_ref','');
  v_created_account_id uuid;
  v_created_card_id uuid;
  v_inserted integer := 0;
  v_skipped integer := 0;
  v_amount numeric;
  v_account_delta numeric := 0;
  v_summary_only boolean := coalesce((p_payload->>'summary_only')::boolean, false);
  v_latest_date date := coalesce(nullif(p_payload->>'observed_date','')::date, nullif(p_payload->>'statement_date','')::date, current_date);
  v_closing_balance numeric := nullif(p_payload->>'closing_balance','')::numeric;
  v_statement_debt numeric := nullif(p_payload->>'statement_debt','')::numeric;
  v_minimum numeric := coalesce(nullif(p_payload->>'minimum_payment','')::numeric,0);
  v_interest numeric := coalesce(nullif(p_payload->>'interest_fees','')::numeric,0);
  v_statement_date date := coalesce(nullif(p_payload->>'statement_date','')::date, case when coalesce((p_payload->>'summary_only')::boolean, false) and p_payload->>'import_type' = 'credit_card' then coalesce(nullif(p_payload->>'observed_date','')::date, current_date) else null end);
  v_classification_status text;
  v_category text;
  v_identity_inserted integer;
  v_snapshot jsonb := '{}'::jsonb;
begin
  if auth.uid() is null or v_user_id is null or auth.uid() <> v_user_id then
    raise exception 'Yetkisiz erişim.';
  end if;
  if v_import_type not in ('credit_card','bank_account') then raise exception 'Geçersiz import türü.'; end if;
  if not v_summary_only and coalesce(jsonb_array_length(p_payload->'transactions'),0) = 0 then
    raise exception 'Aktarılacak hareket bulunamadı.';
  end if;
  if v_summary_only then
    if v_import_type = 'bank_account' and v_closing_balance is null then
      raise exception 'Özet modunda aktarım için kapanış bakiyesi bulunamadı.';
    end if;
    if v_import_type = 'credit_card' and v_statement_debt is null then
      raise exception 'Özet modunda aktarım için ekstre dönem borcu bulunamadı.';
    end if;
  end if;

  perform id from public.profiles where id=v_user_id for update;
  select * into v_existing from public.statement_imports
  where user_id=v_user_id and idempotency_key=p_payload->>'idempotency_key'
    and status in ('PROCESSING','COMPLETED')
  order by created_at desc limit 1;
  if found then
    return jsonb_build_object('success',true,'already_committed',true,'import_id',v_existing.id,
      'inserted_transactions',0,'skipped_duplicates',coalesce(v_existing.total_transactions,0));
  end if;
  if nullif(p_payload->>'file_hash','') is not null then
    select * into v_existing from public.statement_imports
    where user_id=v_user_id and file_hash=p_payload->>'file_hash' and status in ('PROCESSING','COMPLETED')
    order by created_at desc limit 1;
    if found then
      return jsonb_build_object('success',true,'already_committed',true,'import_id',v_existing.id,
        'inserted_transactions',0,'skipped_duplicates',coalesce(v_existing.total_transactions,0));
    end if;
  end if;

  if v_import_type='bank_account' then
    if v_account_id is not null then
      perform id from public.accounts where id=v_account_id and user_id=v_user_id for update;
      if not found then raise exception 'Hedef hesap bulunamadı.'; end if;
    else
      insert into public.accounts(user_id,name,type,balance)
      values(v_user_id,v_bank,'vadesiz',0) returning id into v_account_id;
      v_created_account_id := v_account_id;
      v_snapshot := jsonb_set(v_snapshot,'{created_account_id}',to_jsonb(v_account_id));
    end if;
  else
    if v_card_id is not null then
      perform id from public.credit_cards where id=v_card_id and user_id=v_user_id for update;
      if not found then raise exception 'Hedef kart bulunamadı.'; end if;
    else
      insert into public.credit_cards(user_id,bank,card_name,last_four)
      values(v_user_id,v_bank,coalesce(nullif(p_payload->>'card_name',''),'Kredi Kartı'),nullif(p_payload->>'last_four',''))
      returning id into v_card_id;
      v_created_card_id := v_card_id;
      v_snapshot := jsonb_set(v_snapshot,'{created_card_id}',to_jsonb(v_card_id));
    end if;
  end if;

  insert into public.statement_imports(
    user_id,file_name,file_hash,status,import_type,idempotency_key,source_account_id,source_account_ref,
    parser_version,bank,card_id,statement_date,due_date,total_transactions,total_amount,snapshot_data,raw_text
  ) values (
    v_user_id,coalesce(nullif(p_payload->>'file_name',''),'ekstre'),nullif(p_payload->>'file_hash',''),
    'PROCESSING',v_import_type,p_payload->>'idempotency_key',v_account_id,v_source_ref,
    p_payload->>'parser_version',v_bank,v_card_id,v_statement_date,nullif(p_payload->>'due_date','')::date,
    0,0,v_snapshot,jsonb_build_object('parser_version',p_payload->>'parser_version','status','PROCESSING')::text
  ) returning id into v_import_id;

  for v_tx in select value from jsonb_array_elements(p_payload->'transactions') loop
    v_amount := (v_tx->>'amount')::numeric;
    if v_amount is null or v_amount <= 0 then raise exception 'Geçersiz hareket tutarı.'; end if;
    v_latest_date := greatest(v_latest_date,(v_tx->>'date')::date);

    if v_tx->>'fingerprint_strength'='strong' and nullif(v_tx->>'source_fingerprint','') is not null then
      insert into public.transaction_identities(user_id,source_fingerprint)
      values(v_user_id,v_tx->>'source_fingerprint') on conflict do nothing;
      get diagnostics v_identity_inserted = row_count;
      if v_identity_inserted = 0 then
        v_skipped := v_skipped + 1;
        insert into public.import_observations(
          user_id,import_id,row_index,source_bank,source_account_ref,external_reference,booking_date,direction,
          amount,raw_description,balance_after,source_fingerprint,weak_fingerprint,fingerprint_strength,
          duplicate_status,classification_status,classification_reason,parser_version
        ) values (
          v_user_id,v_import_id,(v_tx->>'row_index')::integer,v_bank,v_source_ref,nullif(v_tx->>'external_reference',''),
          (v_tx->>'date')::date,v_tx->>'direction',v_amount,v_tx->>'description',nullif(v_tx->>'balance_after','')::numeric,
          v_tx->>'source_fingerprint',v_tx->>'weak_fingerprint','strong','EXACT_DUPLICATE',
          coalesce(v_tx->>'classification_status','UNKNOWN'),coalesce(v_tx->'classification_reasons','[]'::jsonb),p_payload->>'parser_version'
        );
        continue;
      end if;
    end if;

    if v_tx->>'fingerprint_strength'='weak'
       and nullif(v_tx->>'weak_fingerprint','') is not null
       and exists (
         select 1 from public.transactions existing
         where existing.user_id=v_user_id
           and existing.weak_fingerprint=v_tx->>'weak_fingerprint'
       )
       and coalesce(v_tx->>'duplicate_status','NEW') <> 'USER_CONFIRMED_NEW' then
      v_skipped := v_skipped + 1;
      insert into public.import_observations(
        user_id,import_id,row_index,source_bank,source_account_ref,external_reference,booking_date,direction,
        amount,raw_description,balance_after,source_fingerprint,weak_fingerprint,fingerprint_strength,
        duplicate_status,classification_status,classification_reason,parser_version
      ) values (
        v_user_id,v_import_id,(v_tx->>'row_index')::integer,v_bank,v_source_ref,nullif(v_tx->>'external_reference',''),
        (v_tx->>'date')::date,v_tx->>'direction',v_amount,v_tx->>'description',nullif(v_tx->>'balance_after','')::numeric,
        v_tx->>'source_fingerprint',v_tx->>'weak_fingerprint','weak','POSSIBLE_DUPLICATE',
        coalesce(v_tx->>'classification_status','UNKNOWN'),coalesce(v_tx->'classification_reasons','[]'::jsonb),p_payload->>'parser_version'
      );
      continue;
    end if;

    v_classification_status := coalesce(v_tx->>'classification_status','UNKNOWN');
    v_category := case
      when (v_tx->>'category') in (
        'Market',
        'Yeme & İçme',
        'Alışveriş & Giyim',
        'Ev & Faturalar',
        'Ulaşım',
        'Sağlık & Bakım',
        'Abonelikler',
        'Eğitim & Gelişim',
        'Eğlence & Seyahat',
        'Finansman & Diğer'
      ) then v_tx->>'category'
      else null
    end;

    insert into public.transactions(
      user_id,date,account_or_card,type,description,amount,analysis_group,category,merchant,recurrence,card_id,account_id,
      import_id,source_bank,source_account_ref,source_external_id,source_fingerprint,
      weak_fingerprint,fingerprint_strength,classification_status,classification_confidence,classification_reason,import_row_index
    ) values (
      v_user_id,(v_tx->>'date')::date,v_bank,v_tx->>'type',v_tx->>'description',v_amount,
      coalesce(v_tx->>'analysis_group','Hariç'),v_category,nullif(v_tx->>'merchant',''),nullif(v_tx->>'recurrence',''),
      case when v_import_type='credit_card' then v_card_id else null end,
      case when v_import_type='bank_account' then v_account_id else null end,
      v_import_id,v_bank,v_source_ref,nullif(v_tx->>'external_reference',''),v_tx->>'source_fingerprint',
      v_tx->>'weak_fingerprint',v_tx->>'fingerprint_strength',v_classification_status,
      coalesce(v_tx->>'confidence','low'),coalesce(v_tx->'classification_reasons','[]'::jsonb),(v_tx->>'row_index')::integer
    ) returning id into v_tx_id;

    if v_tx->>'fingerprint_strength'='strong' then
      update public.transaction_identities set transaction_id=v_tx_id
      where user_id=v_user_id and source_fingerprint=v_tx->>'source_fingerprint';
    end if;

    insert into public.import_observations(
      user_id,import_id,transaction_id,row_index,source_bank,source_account_ref,external_reference,booking_date,direction,
      amount,raw_description,balance_after,source_fingerprint,weak_fingerprint,fingerprint_strength,duplicate_status,
      classification_status,classification_reason,parser_version
    ) values (
      v_user_id,v_import_id,v_tx_id,(v_tx->>'row_index')::integer,v_bank,v_source_ref,nullif(v_tx->>'external_reference',''),
      (v_tx->>'date')::date,v_tx->>'direction',v_amount,v_tx->>'description',nullif(v_tx->>'balance_after','')::numeric,
      v_tx->>'source_fingerprint',v_tx->>'weak_fingerprint',v_tx->>'fingerprint_strength',
      coalesce(v_tx->>'duplicate_status','NEW'),v_classification_status,
      coalesce(v_tx->'classification_reasons','[]'::jsonb),p_payload->>'parser_version'
    );

    v_inserted := v_inserted + 1;
    if v_import_type='bank_account' and v_closing_balance is null then
      v_account_delta := v_account_delta + case when v_tx->>'direction'='inflow' then v_amount else -v_amount end;
    end if;
  end loop;

  if v_import_type='bank_account' then
    if v_closing_balance is not null then
      if exists (
        select 1
        from public.account_balance_snapshots existing_snapshot
        join public.statement_imports existing_import on existing_import.id=existing_snapshot.import_id
        where existing_snapshot.account_id=v_account_id
          and existing_snapshot.observed_on=v_latest_date
          and existing_import.status='COMPLETED'
      ) then
        if exists (
          select 1
          from public.account_balance_snapshots existing_snapshot
          join public.statement_imports existing_import on existing_import.id=existing_snapshot.import_id
          where existing_snapshot.account_id=v_account_id
            and existing_snapshot.observed_on=v_latest_date
            and existing_import.status='COMPLETED'
            and round(existing_snapshot.observed_balance,2)=round(v_closing_balance,2)
        ) then
          -- Aynı gün ve aynı bakiye
        else
          raise exception 'Bu hesap için % tarihinde farklı bir kapanış bakiyesi zaten içe aktarılmış.', v_latest_date;
        end if;
      else
        insert into public.account_balance_snapshots(user_id,account_id,import_id,observed_on,observed_balance,applied)
        values(v_user_id,v_account_id,v_import_id,v_latest_date,v_closing_balance,false);
      end if;
    end if;

    select row_to_json(a)::jsonb into v_snapshot from public.accounts a where id=v_account_id;
    update public.statement_imports
    set snapshot_data=jsonb_set(coalesce(snapshot_data,'{}'::jsonb),'{previous_account_state}',
      jsonb_build_object('account_id',v_account_id,'balance',v_snapshot->'balance'))
    where id=v_import_id;

    if v_closing_balance is not null then
      if not exists (
        select 1 from public.account_balance_snapshots s
        where s.account_id=v_account_id and s.observed_on > v_latest_date
      ) then
        update public.accounts
        set balance=v_closing_balance,
            balance_as_of=case when balance_as_of is null or v_latest_date >= balance_as_of then v_latest_date else balance_as_of end,
            updated_at=now()
        where id=v_account_id;
        update public.account_balance_snapshots
        set applied=true
        where import_id=v_import_id and account_id=v_account_id;
        insert into public.financial_effects(user_id,import_id,entity_type,entity_id,metric,delta)
        values(v_user_id,v_import_id,'account',v_account_id,'balance',v_closing_balance - coalesce((v_snapshot->>'balance')::numeric, 0));
      end if;
    else
      if v_account_delta <> 0 then
        update public.accounts set balance=balance+v_account_delta,updated_at=now() where id=v_account_id;
        insert into public.financial_effects(user_id,import_id,entity_type,entity_id,metric,delta)
        values(v_user_id,v_import_id,'account',v_account_id,'balance',v_account_delta);
      end if;
    end if;
  else
    select row_to_json(c)::jsonb into v_snapshot from public.credit_cards c where id=v_card_id;
    update public.statement_imports
    set snapshot_data=jsonb_set(coalesce(snapshot_data,'{}'::jsonb),'{previous_card_state}',
      jsonb_build_object(
        'card_id',v_card_id,
        'current_debt',v_snapshot->'current_debt',
        'statement_debt',v_snapshot->'statement_debt',
        'minimum_payment',v_snapshot->'minimum_payment',
        'interest_fees',v_snapshot->'interest_fees',
        'statement_date',v_snapshot->'statement_date',
        'due_date',v_snapshot->'due_date'
      ))
    where id=v_import_id;

    if v_statement_debt is not null and v_statement_date is not null then
      insert into public.card_statements(card_id,statement_date,due_date,period_debt,minimum,interest_fees,spending,cash_advance,import_id)
      values(
        v_card_id,v_statement_date,nullif(p_payload->>'due_date','')::date,v_statement_debt,v_minimum,v_interest,
        coalesce(nullif(p_payload->>'spending','')::numeric,0),coalesce(nullif(p_payload->>'cash_advance','')::numeric,0),v_import_id
      );

      if not exists (
        select 1 from public.card_statements cs
        where cs.card_id=v_card_id and cs.statement_date > v_statement_date
      ) then
        update public.credit_cards set
          statement_date=v_statement_date,
          due_date=nullif(p_payload->>'due_date','')::date,
          statement_debt=v_statement_debt,
          current_debt=v_statement_debt,
          minimum_payment=v_minimum,
          interest_fees=v_interest,
          updated_at=now()
        where id=v_card_id;
        insert into public.financial_effects(user_id,import_id,entity_type,entity_id,metric,delta)
        values(v_user_id,v_import_id,'card',v_card_id,'current_debt',v_statement_debt - coalesce((v_snapshot->>'current_debt')::numeric, 0));
      end if;
    end if;
  end if;

  update public.statement_imports set
    status='COMPLETED',
    total_transactions=v_inserted,
    total_amount=(select coalesce(sum(amount),0) from public.transactions where import_id=v_import_id),
    raw_text=jsonb_build_object(
      'parser_version',p_payload->>'parser_version',
      'status','COMPLETED',
      'file_hash',p_payload->>'file_hash',
      'import_type',v_import_type,
      'inserted_transactions',v_inserted,
      'skipped_duplicates',v_skipped
    )::text
  where id=v_import_id;

  return jsonb_build_object(
    'success',true,
    'import_id',v_import_id,
    'inserted_transactions',v_inserted,
    'skipped_duplicates',v_skipped
  );
exception when others then
  raise;
end;
$$;

revoke all on function public.fn_commit_statement_import_atomic(jsonb) from public, anon;
grant execute on function public.fn_commit_statement_import_atomic(jsonb) to authenticated;

notify pgrst, 'reload schema';
