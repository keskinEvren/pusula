import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

export type McpScope = 'read' | 'write:life' | 'write:finance'

export const ALL_MCP_SCOPES: McpScope[] = ['read', 'write:life', 'write:finance']

export const DEFAULT_MAX_SINGLE_TX_AMOUNT = 100000
export const DEFAULT_RATE_LIMIT_PER_MIN = 30
export const DEFAULT_OAUTH_SCOPES: McpScope[] = ['read', 'write:life']

export interface McpUserSettingsResolved {
  mcpEnabled: boolean
  maxSingleTxAmount: number
  rateLimitPerMin: number
  oauthScopes: McpScope[]
}

export interface McpAuthContext {
  userId: string
  authMethod: 'pat' | 'oauth'
  tokenId: string | null
  clientInfo: string | null
  scopes: McpScope[]
  supabase: SupabaseClient<Database>
  adminSupabase: SupabaseClient<Database> | null
  settings: McpUserSettingsResolved
}

export function mcpOk(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  }
}

export function mcpErr(message: string) {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: message,
      },
    ],
  }
}

export function sanitizeMcpScopes(input: unknown, fallback: McpScope[] = ['read']): McpScope[] {
  if (!Array.isArray(input)) return fallback
  const valid = input.filter((item): item is McpScope =>
    item === 'read' || item === 'write:life' || item === 'write:finance'
  )
  return valid.length > 0 ? Array.from(new Set(valid)) : fallback
}
