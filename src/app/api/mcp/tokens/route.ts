import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { isMissingRelationError } from '@/lib/supabase/mutation'
import { generateMcpToken } from '@/lib/mcp/auth'

const CreateTokenSchema = z.object({
  name: z.string().trim().min(1, 'Anahtar adı zorunludur.').max(80),
  scopes: z
    .array(z.enum(['read', 'write:life', 'write:finance']))
    .min(1, 'En az bir yetki seçilmelidir.'),
  expires_in_days: z.number().int().min(1).max(365).nullable().optional(),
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
      .from('mcp_api_tokens')
      .select('id, name, token_prefix, scopes, last_used_at, expires_at, revoked_at, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('MCP tokens GET error:', error)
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

    return NextResponse.json({ tokens: data || [] })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'İç sunucu hatası' },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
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
    const parsed = CreateTokenSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Geçersiz istek verisi' },
        { status: 400 }
      )
    }

    const uniqueScopes = Array.from(new Set(parsed.data.scopes))
    const { rawToken, tokenPrefix, tokenHash } = generateMcpToken()

    const expiresAt = parsed.data.expires_in_days
      ? new Date(Date.now() + parsed.data.expires_in_days * 86_400_000).toISOString()
      : null

    const { data, error } = await supabase
      .from('mcp_api_tokens')
      .insert({
        user_id: user.id,
        name: parsed.data.name,
        token_prefix: tokenPrefix,
        token_hash: tokenHash,
        scopes: uniqueScopes,
        expires_at: expiresAt,
      })
      .select('id, name, token_prefix, scopes, last_used_at, expires_at, revoked_at, created_at')
      .single()

    if (error) {
      console.error('MCP tokens GET error:', error)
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

    return NextResponse.json({ token: rawToken, record: data }, { status: 201 })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'İç sunucu hatası' },
      { status: 500 }
    )
  }
}
