import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { isMissingRelationError } from '@/lib/supabase/mutation'
import {
  DEFAULT_MAX_SINGLE_TX_AMOUNT,
  DEFAULT_OAUTH_SCOPES,
  DEFAULT_RATE_LIMIT_PER_MIN,
} from '@/lib/mcp/types'

const UpdateSettingsSchema = z.object({
  mcp_enabled: z.boolean().optional(),
  max_single_tx_amount: z.number().min(0).max(100_000_000).optional(),
  rate_limit_per_min: z.number().int().min(1).max(300).optional(),
  oauth_scopes: z.array(z.enum(['read', 'write:life', 'write:finance'])).min(1).optional(),
})

export async function GET() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Yetkisiz erişim' }, { status: 401 })
    }

    const { data, error } = await supabase
      .from('mcp_user_settings')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle()

    if (error) {
      console.error('MCP settings GET error:', error)
      if (isMissingRelationError(error)) {
        return NextResponse.json(
          {
            code: 'MCP_MIGRATION_REQUIRED',
            error: 'MCP tabloları (033/034 migration) bağlı Supabase projesinde henüz oluşturulmamış.',
          },
          { status: 503 }
        )
      }
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({
      settings: data || {
        user_id: user.id,
        mcp_enabled: true,
        max_single_tx_amount: DEFAULT_MAX_SINGLE_TX_AMOUNT,
        rate_limit_per_min: DEFAULT_RATE_LIMIT_PER_MIN,
        oauth_scopes: DEFAULT_OAUTH_SCOPES,
        updated_at: new Date().toISOString(),
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'İç sunucu hatası' },
      { status: 500 }
    )
  }
}

export async function PUT(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Yetkisiz erişim' }, { status: 401 })
    }

    const json = await request.json().catch(() => null)
    const parsed = UpdateSettingsSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Geçersiz ayar verisi' },
        { status: 400 }
      )
    }

    const { data: existing } = await supabase
      .from('mcp_user_settings')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle()

    const payload = {
      user_id: user.id,
      mcp_enabled: parsed.data.mcp_enabled ?? existing?.mcp_enabled ?? true,
      max_single_tx_amount:
        parsed.data.max_single_tx_amount ??
        existing?.max_single_tx_amount ??
        DEFAULT_MAX_SINGLE_TX_AMOUNT,
      rate_limit_per_min:
        parsed.data.rate_limit_per_min ??
        existing?.rate_limit_per_min ??
        DEFAULT_RATE_LIMIT_PER_MIN,
      oauth_scopes: parsed.data.oauth_scopes
        ? Array.from(new Set(parsed.data.oauth_scopes))
        : existing?.oauth_scopes ?? DEFAULT_OAUTH_SCOPES,
      updated_at: new Date().toISOString(),
    }

    const { data, error } = await supabase
      .from('mcp_user_settings')
      .upsert(payload, { onConflict: 'user_id' })
      .select()
      .single()

    if (error) {
      console.error('MCP settings GET error:', error)
      if (isMissingRelationError(error)) {
        return NextResponse.json(
          {
            code: 'MCP_MIGRATION_REQUIRED',
            error: 'MCP tabloları (033/034 migration) bağlı Supabase projesinde henüz oluşturulmamış.',
          },
          { status: 503 }
        )
      }
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, settings: data })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'İç sunucu hatası' },
      { status: 500 }
    )
  }
}
