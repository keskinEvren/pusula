import type { Json } from '@/types/database'
import { hasMcpScope } from './auth'
import { mcpErr, type McpAuthContext, type McpScope } from './types'

const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'secret',
  'encrypted_payload',
  'encryption_iv',
  'encryption_salt',
  'authorization',
])

export function sanitizeInputSummary(input: Record<string, unknown> | undefined): Json {
  if (!input || typeof input !== 'object') return {}
  const summary: Record<string, Json> = {}

  for (const [key, val] of Object.entries(input)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) continue
    if (val === undefined) continue
    if (val === null || typeof val === 'number' || typeof val === 'boolean') {
      summary[key] = val
    } else if (typeof val === 'string') {
      summary[key] = val.length > 180 ? `${val.slice(0, 177)}...` : val
    } else if (Array.isArray(val)) {
      summary[key] = val.slice(0, 10).map((item) =>
        typeof item === 'string' && item.length > 60 ? `${item.slice(0, 57)}...` : (item as Json)
      )
    } else {
      summary[key] = '[object]'
    }
  }

  return summary
}

async function writeAuditLog(
  ctx: McpAuthContext,
  entry: {
    toolName: string
    scopeUsed: McpScope
    status: 'success' | 'error' | 'denied'
    inputSummary: Json
    entityType?: string | null
    entityId?: string | null
    errorMessage?: string | null
    durationMs: number
  }
) {
  const writer = ctx.adminSupabase
  if (!writer) return

  try {
    await writer.from('mcp_audit_logs').insert({
      user_id: ctx.userId,
      auth_method: ctx.authMethod,
      token_id: ctx.tokenId,
      client_info: ctx.clientInfo,
      tool_name: entry.toolName,
      scope_used: entry.scopeUsed,
      status: entry.status,
      input_summary: entry.inputSummary,
      entity_type: entry.entityType || null,
      entity_id: entry.entityId || null,
      error_message: entry.errorMessage ? entry.errorMessage.slice(0, 500) : null,
      duration_ms: Math.max(0, Math.round(entry.durationMs)),
    })
  } catch (err) {
    console.error('MCP audit log write failed:', err)
  }
}

export interface AuditedToolOutcome {
  result: ReturnType<typeof mcpErr> | { content: Array<{ type: 'text'; text: string }>; isError?: boolean }
  entityType?: string | null
  entityId?: string | null
  errorMessage?: string | null
}

export async function withMcpAudit(
  ctx: McpAuthContext,
  meta: {
    toolName: string
    scope: McpScope
    input?: Record<string, unknown>
    entityType?: string
  },
  handler: () => Promise<AuditedToolOutcome>
) {
  const startedAt = Date.now()
  const inputSummary = sanitizeInputSummary(meta.input)

  if (!hasMcpScope(ctx, meta.scope)) {
    const errorMessage = `Yetki reddedildi: '${meta.toolName}' aracı '${meta.scope}' izni gerektirir.`
    await writeAuditLog(ctx, {
      toolName: meta.toolName,
      scopeUsed: meta.scope,
      status: 'denied',
      inputSummary,
      entityType: meta.entityType || null,
      errorMessage,
      durationMs: Date.now() - startedAt,
    })
    return mcpErr(errorMessage)
  }

  try {
    const outcome = await handler()
    const isError = Boolean(outcome.result.isError)
    await writeAuditLog(ctx, {
      toolName: meta.toolName,
      scopeUsed: meta.scope,
      status: isError ? 'error' : 'success',
      inputSummary,
      entityType: outcome.entityType ?? meta.entityType ?? null,
      entityId: outcome.entityId ?? null,
      errorMessage: isError ? outcome.errorMessage || outcome.result.content[0]?.text || 'İşlem başarısız' : null,
      durationMs: Date.now() - startedAt,
    })
    return outcome.result
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Beklenmeyen MCP araç hatası.'
    await writeAuditLog(ctx, {
      toolName: meta.toolName,
      scopeUsed: meta.scope,
      status: 'error',
      inputSummary,
      entityType: meta.entityType || null,
      errorMessage: message,
      durationMs: Date.now() - startedAt,
    })
    return mcpErr(message)
  }
}
