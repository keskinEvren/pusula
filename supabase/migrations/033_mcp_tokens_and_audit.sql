-- ==============================================================================
-- 🧭 PUSULA — Migration 033: MCP API Tokens, Audit Logs & Atomic RPC Bridge
-- ==============================================================================
-- Faz 1: Kişisel Erişim Anahtarları (PAT), Denetim Günlüğü (Audit) ve
-- mevcut atomik RPC'leri service_role köprüsü üzerinden güvenle çağıran sarmalayıcı.

-- 1. MCP Kişisel Erişim Anahtarları (PAT)
create table if not exists public.mcp_api_tokens (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  name text not null check (char_length(trim(name)) between 1 and 80),
  token_prefix text not null,
  token_hash text not null unique,
  scopes text[] not null default '{read}'
    check (
      cardinality(scopes) > 0
      and scopes <@ array['read', 'write:life', 'write:finance']::text[]
    ),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz default now() not null
);

create index if not exists idx_mcp_api_tokens_user
  on public.mcp_api_tokens(user_id, created_at desc);

alter table public.mcp_api_tokens enable row level security;

drop policy if exists "Users can manage own mcp_api_tokens" on public.mcp_api_tokens;
create policy "Users can manage own mcp_api_tokens"
  on public.mcp_api_tokens for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.mcp_api_tokens to authenticated;

-- 2. MCP Denetim Günlüğü (Audit Logs — Kullanıcılar yalnızca okuyabilir)
create table if not exists public.mcp_audit_logs (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  auth_method text not null check (auth_method in ('pat', 'oauth')),
  token_id uuid references public.mcp_api_tokens(id) on delete set null,
  client_info text,
  tool_name text not null,
  scope_used text not null,
  status text not null check (status in ('success', 'error', 'denied')),
  input_summary jsonb not null default '{}'::jsonb,
  entity_type text,
  entity_id text,
  error_message text,
  duration_ms integer not null default 0,
  created_at timestamptz default now() not null
);

create index if not exists idx_mcp_audit_logs_user_created
  on public.mcp_audit_logs(user_id, created_at desc);

alter table public.mcp_audit_logs enable row level security;

drop policy if exists "Users can view own mcp_audit_logs" on public.mcp_audit_logs;
create policy "Users can view own mcp_audit_logs"
  on public.mcp_audit_logs for select
  to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.mcp_audit_logs to authenticated;

-- 3. Atomik RPC Köprüsü (Yalnızca sunucu / service_role tarafından çağrılabilir)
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

  -- Mevcut atomik RPC'lerin içindeki auth.uid() doğrulamasını yalnızca bu işlem süresince besle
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

revoke all on function public.fn_mcp_invoke_atomic(uuid, text, jsonb) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.fn_mcp_invoke_atomic(uuid, text, jsonb) to service_role';
  end if;
end $$;

notify pgrst, 'reload schema';
