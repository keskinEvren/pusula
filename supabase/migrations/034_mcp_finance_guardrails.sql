-- ==============================================================================
-- 🧭 PUSULA — Migration 034: MCP Finance Guardrails, Idempotency & Settings
-- ==============================================================================
-- Faz 2 & Faz 3: Mükerrer işlem engelleme (idempotency), tekil işlem tutar
-- tavanı (varsayılan 100.000 TL), Kill-Switch ve OAuth yetki tavanı.

-- 1. İdempotensi Anahtarları (Agent retry'larında mükerrer finansal kaydı önler)
create table if not exists public.mcp_idempotency_keys (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  idempotency_key text not null check (char_length(trim(idempotency_key)) between 1 and 128),
  tool_name text not null,
  response_payload jsonb not null,
  created_at timestamptz default now() not null,
  unique (user_id, idempotency_key)
);

create index if not exists idx_mcp_idempotency_user_created
  on public.mcp_idempotency_keys(user_id, created_at desc);

alter table public.mcp_idempotency_keys enable row level security;

drop policy if exists "Users can manage own mcp_idempotency_keys" on public.mcp_idempotency_keys;
create policy "Users can manage own mcp_idempotency_keys"
  on public.mcp_idempotency_keys for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, delete on public.mcp_idempotency_keys to authenticated;

-- 2. Kullanıcı MCP Güvenlik Ayarları (Kill-Switch, 100k limit, OAuth scope tavanı)
create table if not exists public.mcp_user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mcp_enabled boolean not null default true,
  max_single_tx_amount numeric(14, 2) not null default 100000.00 check (max_single_tx_amount >= 0),
  rate_limit_per_min integer not null default 30 check (rate_limit_per_min >= 1 and rate_limit_per_min <= 300),
  oauth_scopes text[] not null default '{read,write:life}'
    check (
      oauth_scopes <@ array['read', 'write:life', 'write:finance']::text[]
    ),
  updated_at timestamptz default now() not null
);

alter table public.mcp_user_settings enable row level security;

drop policy if exists "Users can manage own mcp_user_settings" on public.mcp_user_settings;
create policy "Users can manage own mcp_user_settings"
  on public.mcp_user_settings for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.mcp_user_settings to authenticated;

notify pgrst, 'reload schema';
