import type { Json } from '@/types/database'
import { round2 } from '@/lib/finance-engine'
import type { McpAuthContext } from './types'

export function getTodayIstanbulYmd(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(now)
}

export function validateFinanceDate(
  dateStr: string,
  now = new Date()
): { ok: true; date: string } | { ok: false; error: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { ok: false, error: 'Tarih YYYY-AA-GG formatında olmalıdır (ör. 2026-11-26).' }
  }

  const parsed = new Date(`${dateStr}T12:00:00Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateStr) {
    return { ok: false, error: `Geçersiz takvim tarihi: ${dateStr}` }
  }

  const todayYmd = getTodayIstanbulYmd(now)
  const todayMs = new Date(`${todayYmd}T12:00:00Z`).getTime()
  const diffDays = (parsed.getTime() - todayMs) / (1000 * 60 * 60 * 24)

  if (diffDays < -365) {
    return { ok: false, error: 'MCP üzerinden 365 günden daha eski finansal işlem girilemez.' }
  }
  if (diffDays > 7) {
    return { ok: false, error: 'MCP üzerinden bugünden 7 günden daha ileri tarihli işlem girilemez.' }
  }

  return { ok: true, date: dateStr }
}

export function validateFinanceAmount(
  ctx: McpAuthContext,
  amount: number
): { ok: true; amount: number } | { ok: false; error: string } {
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Tutar sıfırdan büyük geçerli bir sayı olmalıdır.' }
  }
  const rounded = round2(amount)
  if (rounded <= 0) {
    return { ok: false, error: 'Tutar kuruş hassasiyetinde sıfırdan büyük olmalıdır.' }
  }
  if (rounded > ctx.settings.maxSingleTxAmount) {
    return {
      ok: false,
      error:
        `Tutar (${rounded} TL), tekil MCP işlem limitinizi (${ctx.settings.maxSingleTxAmount} TL) aşıyor. ` +
        'Bu işlemi Pusula web arayüzünden onaylayın veya Ayarlar sayfasından limitinizi güncelleyin.',
    }
  }
  return { ok: true, amount: rounded }
}

export async function checkIdempotency(
  ctx: McpAuthContext,
  idempotencyKey: string | undefined,
  toolName: string
): Promise<Record<string, unknown> | null> {
  const key = idempotencyKey?.trim()
  if (!key) return null

  const client = ctx.adminSupabase || ctx.supabase
  const { data } = await client
    .from('mcp_idempotency_keys')
    .select('tool_name, response_payload')
    .eq('user_id', ctx.userId)
    .eq('idempotency_key', key)
    .maybeSingle()

  if (!data) return null
  if (data.tool_name !== toolName) {
    throw new Error(`Bu idempotency_key başka bir araç (${data.tool_name}) için zaten kullanılmış.`)
  }

  const payload =
    data.response_payload && typeof data.response_payload === 'object' && !Array.isArray(data.response_payload)
      ? (data.response_payload as Record<string, unknown>)
      : { result: data.response_payload }

  return {
    ...payload,
    idempotent_replay: true,
  }
}

export async function storeIdempotency(
  ctx: McpAuthContext,
  idempotencyKey: string | undefined,
  toolName: string,
  payload: Record<string, unknown>
): Promise<void> {
  const key = idempotencyKey?.trim()
  if (!key) return

  const client = ctx.adminSupabase || ctx.supabase
  await client.from('mcp_idempotency_keys').upsert(
    {
      user_id: ctx.userId,
      idempotency_key: key,
      tool_name: toolName,
      response_payload: payload as Json,
    },
    { onConflict: 'user_id,idempotency_key', ignoreDuplicates: true }
  )
}

export type AllowedAtomicRpcName =
  | 'fn_promote_idea_to_project_atomic'
  | 'fn_record_expense_atomic'
  | 'fn_record_income_atomic'
  | 'fn_record_payment_atomic'
  | 'fn_record_transfer_atomic'
  | 'fn_record_entity_fifo_payment_atomic'

export async function invokeAtomicRpc(
  ctx: McpAuthContext,
  rpcName: AllowedAtomicRpcName,
  args: Record<string, unknown>
): Promise<{ success: boolean; error?: string; [key: string]: unknown }> {
  if (ctx.authMethod === 'pat' || ctx.adminSupabase) {
    const client = ctx.adminSupabase || ctx.supabase
    const { data, error } = await client.rpc('fn_mcp_invoke_atomic', {
      p_user_id: ctx.userId,
      p_rpc_name: rpcName,
      p_args: args as Json,
    })

    if (error) {
      return { success: false, error: error.message }
    }
    return (data as { success: boolean; error?: string; [key: string]: unknown }) || {
      success: false,
      error: 'RPC boş yanıt döndü.',
    }
  }

  // OAuth 2.1 modunda kullanıcı JWT'si doğrudan auth.uid() sağlar
  let rpcResult: { data: unknown; error: { message: string } | null }
  switch (rpcName) {
    case 'fn_promote_idea_to_project_atomic':
      rpcResult = await ctx.supabase.rpc('fn_promote_idea_to_project_atomic', {
        p_user_id: ctx.userId,
        p_idea_id: String(args.idea_id),
        p_slug: String(args.slug),
      })
      break
    case 'fn_record_expense_atomic':
      rpcResult = await ctx.supabase.rpc('fn_record_expense_atomic', {
        p_user_id: ctx.userId,
        p_date: String(args.date),
        p_amount: Number(args.amount),
        p_description: String(args.description),
        p_analysis_group: (args.analysis_group as string) || 'Kişisel',
        p_merchant: (args.merchant as string | null) ?? null,
        p_account_id: (args.account_id as string | null) ?? null,
        p_card_id: (args.card_id as string | null) ?? null,
      })
      break
    case 'fn_record_income_atomic':
      rpcResult = await ctx.supabase.rpc('fn_record_income_atomic', {
        p_user_id: ctx.userId,
        p_date: String(args.date),
        p_amount: Number(args.amount),
        p_description: String(args.description),
        p_account_id: String(args.account_id),
        p_merchant: (args.merchant as string | null) ?? null,
        p_analysis_group: (args.analysis_group as string) || 'Kişisel',
      })
      break
    case 'fn_record_payment_atomic':
      rpcResult = await ctx.supabase.rpc('fn_record_payment_atomic', {
        p_user_id: ctx.userId,
        p_date: String(args.date),
        p_amount: Number(args.amount),
        p_description: String(args.description),
        p_type: args.type as 'Kart Ödemesi' | 'Borç Ödemesi' | 'Tahsilat',
        p_account_id: (args.account_id as string | null) ?? null,
        p_target_id: String(args.target_id),
      })
      break
    case 'fn_record_transfer_atomic':
      rpcResult = await ctx.supabase.rpc('fn_record_transfer_atomic', {
        p_user_id: ctx.userId,
        p_date: String(args.date),
        p_amount: Number(args.amount),
        p_description: String(args.description),
        p_source_account_id: String(args.source_account_id),
        p_target_account_id: String(args.target_account_id),
      })
      break
    case 'fn_record_entity_fifo_payment_atomic':
      rpcResult = await ctx.supabase.rpc('fn_record_entity_fifo_payment_atomic', {
        p_user_id: ctx.userId,
        p_date: String(args.date),
        p_amount: Number(args.amount),
        p_description: String(args.description),
        p_type: args.type as 'Borç Ödemesi' | 'Tahsilat',
        p_person_or_entity: String(args.person_or_entity),
        p_account_id: (args.account_id as string | null) ?? null,
      })
      break
  }

  if (rpcResult.error) {
    return { success: false, error: rpcResult.error.message }
  }
  return (rpcResult.data as { success: boolean; error?: string; [key: string]: unknown }) || {
    success: false,
    error: 'RPC boş yanıt döndü.',
  }
}

export async function resolveAccountOrCard(
  ctx: McpAuthContext,
  opts: {
    accountId?: string
    cardId?: string
    accountName?: string
    cardName?: string
    allowAccount?: boolean
    allowCard?: boolean
  }
): Promise<
  | { ok: true; accountId: string | null; cardId: string | null; resolvedLabel: string }
  | { ok: false; error: string }
> {
  const allowAccount = opts.allowAccount ?? true
  const allowCard = opts.allowCard ?? true

  if (opts.accountId && opts.cardId) {
    return { ok: false, error: 'Aynı işlemde hem account_id hem card_id birlikte verilemez.' }
  }

  if (opts.accountId) {
    if (!allowAccount) return { ok: false, error: 'Bu işlem için banka/nakit hesabı kullanılamaz.' }
    const { data } = await ctx.supabase
      .from('accounts')
      .select('id, name')
      .eq('id', opts.accountId)
      .eq('user_id', ctx.userId)
      .maybeSingle()
    if (!data) return { ok: false, error: `Belirtilen hesap bulunamadı (id: ${opts.accountId}).` }
    return { ok: true, accountId: data.id, cardId: null, resolvedLabel: data.name }
  }

  if (opts.cardId) {
    if (!allowCard) return { ok: false, error: 'Bu işlem için kredi kartı kullanılamaz.' }
    const { data } = await ctx.supabase
      .from('credit_cards')
      .select('id, bank, card_name')
      .eq('id', opts.cardId)
      .eq('user_id', ctx.userId)
      .maybeSingle()
    if (!data) return { ok: false, error: `Belirtilen kredi kartı bulunamadı (id: ${opts.cardId}).` }
    return { ok: true, accountId: null, cardId: data.id, resolvedLabel: `${data.bank} ${data.card_name}` }
  }

  if (opts.accountName) {
    if (!allowAccount) return { ok: false, error: 'Bu işlem için banka/nakit hesabı kullanılamaz.' }
    const { data: accounts } = await ctx.supabase
      .from('accounts')
      .select('id, name, type, balance')
      .eq('user_id', ctx.userId)

    const list = accounts || []
    const needle = opts.accountName.trim().toLocaleLowerCase('tr-TR')
    const exact = list.filter((a) => a.name.toLocaleLowerCase('tr-TR') === needle)
    const matches = exact.length > 0 ? exact : list.filter((a) => a.name.toLocaleLowerCase('tr-TR').includes(needle))

    if (matches.length === 1) {
      return { ok: true, accountId: matches[0].id, cardId: null, resolvedLabel: matches[0].name }
    }
    if (matches.length > 1) {
      const options = matches.map((m) => `${m.name} (id: ${m.id})`).join(', ')
      return { ok: false, error: `Birden fazla hesap eşleşti, lütfen netleştirin: ${options}` }
    }
    const available = list.map((m) => `${m.name} (id: ${m.id})`).join(', ') || 'Kayıtlı hesap yok'
    return { ok: false, error: `'${opts.accountName}' ile eşleşen hesap bulunamadı. Mevcut hesaplar: ${available}` }
  }

  if (opts.cardName) {
    if (!allowCard) return { ok: false, error: 'Bu işlem için kredi kartı kullanılamaz.' }
    const { data: cards } = await ctx.supabase
      .from('credit_cards')
      .select('id, bank, card_name, last_four')
      .eq('user_id', ctx.userId)

    const list = cards || []
    const needle = opts.cardName.trim().toLocaleLowerCase('tr-TR')
    const fullLabel = (c: { bank: string; card_name: string }) => `${c.bank} ${c.card_name}`.toLocaleLowerCase('tr-TR')
    const exact = list.filter(
      (c) => c.card_name.toLocaleLowerCase('tr-TR') === needle || fullLabel(c) === needle
    )
    const matches =
      exact.length > 0
        ? exact
        : list.filter(
            (c) =>
              fullLabel(c).includes(needle) ||
              (c.last_four ? c.last_four.includes(needle) : false)
          )

    if (matches.length === 1) {
      return {
        ok: true,
        accountId: null,
        cardId: matches[0].id,
        resolvedLabel: `${matches[0].bank} ${matches[0].card_name}`,
      }
    }
    if (matches.length > 1) {
      const options = matches.map((c) => `${c.bank} ${c.card_name} (id: ${c.id})`).join(', ')
      return { ok: false, error: `Birden fazla kart eşleşti, lütfen netleştirin: ${options}` }
    }
    const available = list.map((c) => `${c.bank} ${c.card_name} (id: ${c.id})`).join(', ') || 'Kayıtlı kart yok'
    return { ok: false, error: `'${opts.cardName}' ile eşleşen kart bulunamadı. Mevcut kartlar: ${available}` }
  }

  return { ok: false, error: 'Hedef hesap veya kart belirtilmelidir (id veya ad).' }
}

export async function enrichMerchantAndGroup(
  ctx: McpAuthContext,
  description: string,
  explicitMerchant?: string,
  explicitGroup?: 'Kişisel' | 'İş' | 'Finansman' | 'Hariç'
): Promise<{
  merchant: string | null
  analysisGroup: 'Kişisel' | 'İş' | 'Finansman' | 'Hariç'
}> {
  if (explicitMerchant && explicitGroup) {
    return { merchant: explicitMerchant, analysisGroup: explicitGroup }
  }

  const { data: mappings } = await ctx.supabase
    .from('merchant_mappings')
    .select('raw_pattern, merchant_name, default_group')
    .eq('user_id', ctx.userId)

  const upperDesc = description.toLocaleUpperCase('tr-TR')
  const matched = (mappings || []).find((m) =>
    upperDesc.includes(m.raw_pattern.trim().toLocaleUpperCase('tr-TR'))
  )

  return {
    merchant: explicitMerchant ?? matched?.merchant_name ?? null,
    analysisGroup: explicitGroup ?? matched?.default_group ?? 'Kişisel',
  }
}
