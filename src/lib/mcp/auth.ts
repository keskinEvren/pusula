import { createHash, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  DEFAULT_MAX_SINGLE_TX_AMOUNT,
  DEFAULT_OAUTH_SCOPES,
  DEFAULT_RATE_LIMIT_PER_MIN,
  sanitizeMcpScopes,
  type McpAuthContext,
  type McpScope,
  type McpUserSettingsResolved,
} from './types'

export const MCP_TOKEN_PREFIX = 'psl_mcp_'

export type McpAuthResult =
  | { ok: true; ctx: McpAuthContext }
  | { ok: false; status: 401 | 403 | 429 | 500; error: string }

interface RateBucket {
  count: number
  resetAt: number
}

const rateLimitStore = new Map<string, RateBucket>()

export function resetMcpRateLimitForTests() {
  rateLimitStore.clear()
}

export function checkMcpRateLimit(
  userId: string,
  maxPerMin: number,
  now = Date.now()
): { allowed: boolean; remaining: number; resetAt: number } {
  const limit = Math.max(1, maxPerMin)
  const existing = rateLimitStore.get(userId)

  if (!existing || existing.resetAt <= now) {
    // Periodic cleanup of expired entries
    if (rateLimitStore.size > 500) {
      for (const [key, bucket] of rateLimitStore.entries()) {
        if (bucket.resetAt <= now) rateLimitStore.delete(key)
      }
    }
    const nextBucket: RateBucket = { count: 1, resetAt: now + 60_000 }
    rateLimitStore.set(userId, nextBucket)
    return { allowed: true, remaining: limit - 1, resetAt: nextBucket.resetAt }
  }

  if (existing.count >= limit) {
    return { allowed: false, remaining: 0, resetAt: existing.resetAt }
  }

  existing.count += 1
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
  }
}

export function hashMcpToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

export function generateMcpToken(): {
  rawToken: string
  tokenPrefix: string
  tokenHash: string
} {
  const secretHex = randomBytes(24).toString('hex')
  const rawToken = `${MCP_TOKEN_PREFIX}${secretHex}`
  return {
    rawToken,
    tokenPrefix: rawToken.slice(0, 16),
    tokenHash: hashMcpToken(rawToken),
  }
}

export function hasMcpScope(ctx: McpAuthContext, required: McpScope): boolean {
  return ctx.scopes.includes(required)
}

function tryCreateAdminClient() {
  try {
    return createAdminClient()
  } catch {
    return null
  }
}

function parseJwtPayloadScopes(token: string): McpScope[] | null {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      scope?: string
      scp?: string | string[]
    }
    const rawScopes = Array.isArray(payload.scp)
      ? payload.scp
      : typeof payload.scope === 'string'
        ? payload.scope.split(/\s+/)
        : typeof payload.scp === 'string'
          ? payload.scp.split(/\s+/)
          : []
    const matched = rawScopes.filter(
      (s): s is McpScope => s === 'read' || s === 'write:life' || s === 'write:finance'
    )
    return matched.length > 0 ? Array.from(new Set(matched)) : null
  } catch {
    return null
  }
}

async function resolveUserSettings(
  client: ReturnType<typeof createClient<Database>>,
  userId: string
): Promise<McpUserSettingsResolved> {
  const { data } = await client
    .from('mcp_user_settings')
    .select('mcp_enabled, max_single_tx_amount, rate_limit_per_min, oauth_scopes')
    .eq('user_id', userId)
    .maybeSingle()

  if (!data) {
    return {
      mcpEnabled: true,
      maxSingleTxAmount: DEFAULT_MAX_SINGLE_TX_AMOUNT,
      rateLimitPerMin: DEFAULT_RATE_LIMIT_PER_MIN,
      oauthScopes: DEFAULT_OAUTH_SCOPES,
    }
  }

  return {
    mcpEnabled: data.mcp_enabled ?? true,
    maxSingleTxAmount: Number(data.max_single_tx_amount ?? DEFAULT_MAX_SINGLE_TX_AMOUNT),
    rateLimitPerMin: Number(data.rate_limit_per_min ?? DEFAULT_RATE_LIMIT_PER_MIN),
    oauthScopes: sanitizeMcpScopes(data.oauth_scopes, DEFAULT_OAUTH_SCOPES),
  }
}

export async function authenticateMcpRequest(request: Request): Promise<McpAuthResult> {
  const authHeader = request.headers.get('authorization') || ''
  const match = authHeader.match(/^Bearer\s+(.+)$/i)
  const rawToken = match?.[1]?.trim()

  if (!rawToken) {
    return {
      ok: false,
      status: 401,
      error: 'Authorization Bearer anahtarı gerekli.',
    }
  }

  const clientInfo = request.headers.get('user-agent')?.slice(0, 120) || null
  const adminSupabase = tryCreateAdminClient()

  // 1. Kişisel Erişim Anahtarı (PAT: psl_mcp_...)
  if (rawToken.startsWith(MCP_TOKEN_PREFIX)) {
    if (!adminSupabase) {
      return {
        ok: false,
        status: 500,
        error: 'Sunucu yapılandırma hatası: SUPABASE_SERVICE_ROLE_KEY eksik.',
      }
    }

    const tokenHash = hashMcpToken(rawToken)
    const { data: tokenRow, error: tokenErr } = await adminSupabase
      .from('mcp_api_tokens')
      .select('id, user_id, scopes, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle()

    if (tokenErr || !tokenRow) {
      return { ok: false, status: 401, error: 'Geçersiz MCP erişim anahtarı.' }
    }

    if (tokenRow.revoked_at) {
      return { ok: false, status: 401, error: 'Bu MCP erişim anahtarı iptal edilmiş.' }
    }

    if (tokenRow.expires_at && new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      return { ok: false, status: 401, error: 'Bu MCP erişim anahtarının süresi dolmuş.' }
    }

    const settings = await resolveUserSettings(adminSupabase, tokenRow.user_id)
    if (!settings.mcpEnabled) {
      return {
        ok: false,
        status: 403,
        error: 'MCP ajan erişimi kullanıcı tarafından geçici olarak durdurulmuş (Kill-Switch).',
      }
    }

    const rate = checkMcpRateLimit(tokenRow.user_id, settings.rateLimitPerMin)
    if (!rate.allowed) {
      return {
        ok: false,
        status: 429,
        error: 'Dakikalık MCP istek limiti aşıldı. Lütfen kısa süre sonra tekrar deneyin.',
      }
    }

    // Son kullanım zamanını arka planda güncelle
    void adminSupabase
      .from('mcp_api_tokens')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', tokenRow.id)
      .then(() => undefined, () => undefined)

    return {
      ok: true,
      ctx: {
        userId: tokenRow.user_id,
        authMethod: 'pat',
        tokenId: tokenRow.id,
        clientInfo,
        scopes: sanitizeMcpScopes(tokenRow.scopes, ['read']),
        supabase: adminSupabase,
        adminSupabase,
        settings,
      },
    }
  }

  // 2. OAuth 2.1 JWT Doğrulaması (Faz 3)
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      status: 500,
      error: 'Sunucu Supabase ortam değişkenleri eksik.',
    }
  }

  const userClient = createClient<Database>(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${rawToken}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser(rawToken)

  if (userError || !user) {
    return {
      ok: false,
      status: 401,
      error: 'Geçersiz veya süresi dolmuş OAuth erişim anahtarı.',
    }
  }

  const settings = await resolveUserSettings(adminSupabase || userClient, user.id)
  if (!settings.mcpEnabled) {
    return {
      ok: false,
      status: 403,
      error: 'MCP ajan erişimi kullanıcı tarafından geçici olarak durdurulmuş (Kill-Switch).',
    }
  }

  const rate = checkMcpRateLimit(user.id, settings.rateLimitPerMin)
  if (!rate.allowed) {
    return {
      ok: false,
      status: 429,
      error: 'Dakikalık MCP istek limiti aşıldı.',
    }
  }

  const jwtScopes = parseJwtPayloadScopes(rawToken)
  const effectiveScopes = jwtScopes
    ? settings.oauthScopes.filter((s) => jwtScopes.includes(s))
    : settings.oauthScopes

  return {
    ok: true,
    ctx: {
      userId: user.id,
      authMethod: 'oauth',
      tokenId: null,
      clientInfo,
      scopes: effectiveScopes,
      supabase: userClient,
      adminSupabase,
      settings,
    },
  }
}
