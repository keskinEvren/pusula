import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  authenticateMcpRequest,
  checkMcpRateLimit,
  generateMcpToken,
  hashMcpToken,
  resetMcpRateLimitForTests,
} from '@/lib/mcp/auth'
import { validateFinanceAmount, validateFinanceDate } from '@/lib/mcp/finance-guardrails'
import { createPusulaMcpServer } from '@/lib/mcp/server'
import type { McpAuthContext } from '@/lib/mcp/types'

const { createAdminClientMock } = vi.hoisted(() => ({
  createAdminClientMock: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: createAdminClientMock,
}))

function buildMockAdminSupabase(options: {
  tokenRow?: Record<string, unknown> | null
  settingsRow?: Record<string, unknown> | null
  idempotencyRow?: Record<string, unknown> | null
  accounts?: Array<Record<string, unknown>>
  cards?: Array<Record<string, unknown>>
  rpcResult?: Record<string, unknown>
  debtRow?: Record<string, unknown>
  installmentInsertError?: string
}) {
  const insertedAudits: Array<Record<string, unknown>> = []
  const insertedProjects: Array<Record<string, unknown>> = []
  const insertedGoals: Array<Record<string, unknown>> = []
  const insertedRoutines: Array<Record<string, unknown>> = []
  const insertedAccounts: Array<Record<string, unknown>> = []
  const insertedIncomes: Array<Record<string, unknown>> = []
  const insertedInvestments: Array<Record<string, unknown>> = []
  const insertedCards: Array<Record<string, unknown>> = []
  const updatedRows: Array<{ table: string; filters: Record<string, unknown>; row: Record<string, unknown> }> = []
  const insertedIdempotency: Array<Record<string, unknown>> = []
  const insertedDebts: Array<Record<string, unknown>> = []
  const insertedInstallments: Array<Record<string, unknown>> = []
  const deletedRows: Array<{ table: string; filters: Record<string, unknown> }> = []
  let rpcCalls = 0

  function makeQueryBuilder(table: string) {
    const filters: Record<string, unknown> = {}
    let deleting = false
    let debtUpdate: Record<string, unknown> | undefined
    let currentUpdate: Record<string, unknown> | undefined
    const builder: any = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters[col] = val
        return builder
      },
      in: () => builder,
      is: () => builder,
      gte: () => builder,
      lte: () => builder,
      order: () => builder,
      limit: () => builder,
      insert: (row: Record<string, unknown> | Record<string, unknown>[]) => {
        if (Array.isArray(row)) {
          if (table !== 'debt_installments') throw new Error(`Unexpected bulk insert into ${table}`)
          return {
            select: async () => {
              if (options.installmentInsertError) return { data: null, error: { message: options.installmentInsertError } }
              insertedInstallments.push(...row)
              return { data: row, error: null }
            },
          }
        }
        if (table === 'mcp_audit_logs') insertedAudits.push(row)
        if (table === 'projects') insertedProjects.push(row)
        if (table === 'yearly_goals') insertedGoals.push(row)
        if (table === 'routines') insertedRoutines.push(row)
        if (table === 'accounts') insertedAccounts.push(row)
        if (table === 'incomes') insertedIncomes.push(row)
        if (table === 'investments') insertedInvestments.push(row)
        if (table === 'credit_cards') insertedCards.push(row)
        if (table === 'debts') insertedDebts.push(row)
        return {
          select: () => ({
            single: async () => ({
              data: { id: 'new-id-1', ...row },
              error: null,
            }),
          }),
          then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
        }
      },
      upsert: (row: Record<string, unknown>) => {
        if (table === 'mcp_idempotency_keys') insertedIdempotency.push(row)
        return Promise.resolve({ data: row, error: null })
      },
      update: (row: Record<string, unknown>) => {
        currentUpdate = row
        if (table === 'debts') debtUpdate = row
        return builder
      },
      delete: () => {
        deleting = true
        return builder
      },
      single: async () => {
        const debt = insertedDebts[0]
        if (table === 'debts' && debtUpdate && filters.id === 'new-id-1' && filters.user_id === debt?.user_id) {
          return { data: { id: filters.id, ...debt, ...debtUpdate }, error: null }
        }
        throw new Error(`Unexpected single row query for ${table}`)
      },
      maybeSingle: async () => {
        if (currentUpdate) {
          updatedRows.push({ table, filters: { ...filters }, row: currentUpdate })
          return { data: { id: filters.id || 'updated-id-1', user_id: filters.user_id, ...currentUpdate }, error: null }
        }
        if (table === 'mcp_api_tokens') return { data: options.tokenRow ?? null, error: null }
        if (table === 'mcp_user_settings') return { data: options.settingsRow ?? null, error: null }
        if (table === 'mcp_idempotency_keys') return { data: options.idempotencyRow ?? null, error: null }
        if (table === 'debts') {
          const row = options.debtRow
          return { data: row && row.id === filters.id && row.user_id === filters.user_id ? row : null, error: null }
        }
        if (table === 'accounts') {
          const match = (options.accounts || []).find((a) => a.id === filters.id)
          return { data: match ?? null, error: null }
        }
        return { data: null, error: null }
      },
      then: (resolve: (v: unknown) => void) => {
        if (deleting) deletedRows.push({ table, filters: { ...filters } })
        if (table === 'accounts') return resolve({ data: options.accounts || [], error: null })
        if (table === 'credit_cards') return resolve({ data: options.cards || [], error: null })
        return resolve({ data: [], error: null })
      },
    }
    return builder
  }

  return {
    insertedAudits,
    insertedProjects,
    insertedGoals,
    insertedRoutines,
    insertedAccounts,
    insertedIncomes,
    insertedInvestments,
    insertedCards,
    updatedRows,
    insertedIdempotency,
    insertedDebts,
    insertedInstallments,
    deletedRows,
    getRpcCalls: () => rpcCalls,
    client: {
      from: (table: string) => makeQueryBuilder(table),
      rpc: async () => {
        rpcCalls += 1
        return { data: options.rpcResult ?? { success: true, transaction_id: 'tx-1' }, error: null }
      },
    },
  }
}

describe('MCP auth, guardrails, and HTTP transport', () => {
  beforeEach(() => {
    resetMcpRateLimitForTests()
    createAdminClientMock.mockReset()
  })

  it('generates prefixed tokens and hashes them deterministically', () => {
    const { rawToken, tokenPrefix, tokenHash } = generateMcpToken()
    expect(rawToken.startsWith('psl_mcp_')).toBe(true)
    expect(tokenPrefix).toBe(rawToken.slice(0, 16))
    expect(tokenHash).toBe(hashMcpToken(rawToken))
    expect(tokenHash).toHaveLength(64)
  })

  it('enforces per-user sliding rate limit', () => {
    const now = 1_000_000
    expect(checkMcpRateLimit('u1', 2, now).allowed).toBe(true)
    expect(checkMcpRateLimit('u1', 2, now + 100).allowed).toBe(true)
    expect(checkMcpRateLimit('u1', 2, now + 200).allowed).toBe(false)
    expect(checkMcpRateLimit('u1', 2, now + 61_000).allowed).toBe(true)
  })

  it('enforces 100k default transaction cap and date bounds', () => {
    const mockCtx = {
      settings: { maxSingleTxAmount: 100000 },
    } as McpAuthContext

    expect(validateFinanceAmount(mockCtx, 0).ok).toBe(false)
    expect(validateFinanceAmount(mockCtx, 100000).ok).toBe(true)
    expect(validateFinanceAmount(mockCtx, 100000.01).ok).toBe(false)

    const fixedNow = new Date('2026-11-26T10:00:00Z')
    expect(validateFinanceDate('2026-11-26', fixedNow).ok).toBe(true)
    expect(validateFinanceDate('2025-10-01', fixedNow).ok).toBe(false)
    expect(validateFinanceDate('2026-12-15', fixedNow).ok).toBe(false)
  })

  it('rejects missing bearer, revoked PAT, expired PAT, and Kill-Switch disabled state', async () => {
    const missing = await authenticateMcpRequest(new Request('http://localhost/api/mcp', { method: 'POST' }))
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.status).toBe(401)

    const { rawToken } = generateMcpToken()

    createAdminClientMock.mockReturnValue(
      buildMockAdminSupabase({
        tokenRow: {
          id: 'tok-1',
          user_id: 'user-1',
          scopes: ['read'],
          expires_at: null,
          revoked_at: '2026-11-20T00:00:00Z',
        },
      }).client
    )
    const revoked = await authenticateMcpRequest(
      new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawToken}` },
      })
    )
    expect(revoked.ok).toBe(false)
    if (!revoked.ok) expect(revoked.status).toBe(401)

    createAdminClientMock.mockReturnValue(
      buildMockAdminSupabase({
        tokenRow: {
          id: 'tok-2',
          user_id: 'user-1',
          scopes: ['read'],
          expires_at: '2025-01-01T00:00:00Z',
          revoked_at: null,
        },
      }).client
    )
    const expired = await authenticateMcpRequest(
      new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawToken}` },
      })
    )
    expect(expired.ok).toBe(false)
    if (!expired.ok) expect(expired.status).toBe(401)

    createAdminClientMock.mockReturnValue(
      buildMockAdminSupabase({
        tokenRow: {
          id: 'tok-3',
          user_id: 'user-1',
          scopes: ['read'],
          expires_at: null,
          revoked_at: null,
        },
        settingsRow: {
          mcp_enabled: false,
          max_single_tx_amount: 100000,
          rate_limit_per_min: 30,
          oauth_scopes: ['read'],
        },
      }).client
    )
    const killSwitched = await authenticateMcpRequest(
      new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawToken}` },
      })
    )
    expect(killSwitched.ok).toBe(false)
    if (!killSwitched.ok) expect(killSwitched.status).toBe(403)
  })

  it('serves /api/mcp over Streamable HTTP, enforces scopes, logs audit, and replays idempotency keys', async () => {
    const { POST } = await import('@/app/api/mcp/route')
    const { GET: getDiscovery } = await import('@/app/.well-known/oauth-protected-resource/route')

    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://demo.supabase.co'
    process.env.NEXT_PUBLIC_APP_URL = 'https://pusula.test'

    // 1. OAuth Protected Resource Discovery
    const discRes = await getDiscovery(new Request('https://pusula.test/.well-known/oauth-protected-resource'))
    expect(discRes.status).toBe(200)
    const discJson = await discRes.json()
    expect(discJson.resource).toBe('https://pusula.test/api/mcp')
    expect(discJson.authorization_servers).toEqual(['https://demo.supabase.co/auth/v1'])

    // 2. Unauthorized emits WWW-Authenticate resource_metadata challenge
    const unauthRes = await POST(new Request('https://pusula.test/api/mcp', { method: 'POST' }))
    expect(unauthRes.status).toBe(401)
    expect(unauthRes.headers.get('www-authenticate')).toContain(
      'resource_metadata="https://pusula.test/.well-known/oauth-protected-resource"'
    )

    // 3. Read-only token denied on write tool and audited
    const { rawToken } = generateMcpToken()
    const readMock = buildMockAdminSupabase({
      tokenRow: {
        id: 'tok-read',
        user_id: 'user-1',
        scopes: ['read'],
        expires_at: null,
        revoked_at: null,
      },
    })
    createAdminClientMock.mockReturnValue(readMock.client)

    const deniedRes = await POST(
      new Request('https://pusula.test/api/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'create_project',
            arguments: { name: 'İzinsiz Proje' },
          },
        }),
      })
    )
    expect(deniedRes.status).toBe(200)
    const deniedPayload = await deniedRes.json()
    expect(deniedPayload.result.isError).toBe(true)
    expect(deniedPayload.result.content[0].text).toContain('Yetki reddedildi')
    expect(readMock.insertedProjects).toHaveLength(0)
    expect(readMock.insertedAudits[0]?.status).toBe('denied')

    // 4. Idempotency replay skips atomic RPC execution
    const financeMock = buildMockAdminSupabase({
      tokenRow: {
        id: 'tok-fin',
        user_id: 'user-1',
        scopes: ['read', 'write:finance'],
        expires_at: null,
        revoked_at: null,
      },
      idempotencyRow: {
        tool_name: 'record_expense',
        response_payload: { success: true, transaction_id: 'tx-existing', amount: 150 },
      },
    })
    createAdminClientMock.mockReturnValue(financeMock.client)

    const replayRes = await POST(
      new Request('https://pusula.test/api/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'record_expense',
            arguments: {
              amount: 150,
              description: 'Kahve',
              account_name: 'Vadesiz',
              idempotency_key: 'idem-abc-1',
            },
          },
        }),
      })
    )
    const replayPayload = await replayRes.json()
    const parsedBody = JSON.parse(replayPayload.result.content[0].text)
    expect(parsedBody.idempotent_replay).toBe(true)
    expect(parsedBody.transaction_id).toBe('tx-existing')
    expect(financeMock.getRpcCalls()).toBe(0)

    // 5. MCP workflow prompts list & get
    const promptsListRes = await POST(
      new Request('https://pusula.test/api/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'prompts/list',
          params: {},
        }),
      })
    )
    const promptsListJson = await promptsListRes.json()
    const promptNames = (promptsListJson.result?.prompts || []).map((p: { name: string }) => p.name)
    expect(promptNames).toEqual(
      expect.arrayContaining(['sabah_brifingi', 'aksam_kapanisi', 'haftalik_finans_denetimi'])
    )

    const promptGetRes = await POST(
      new Request('https://pusula.test/api/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'prompts/get',
          params: { name: 'aksam_kapanisi', arguments: { day_summary: 'Harika gündü' } },
        }),
      })
    )
    const promptGetJson = await promptGetRes.json()
    expect(promptGetJson.result?.messages?.[0]?.content?.text).toContain('Harika gündü')
  }, 15000)
})

describe('MCP debt tools', () => {
  const userId = 'user-1'
  const debtId = '3bcc5425-7735-4696-9518-c1fd028137d9'
  const paidAt = '2026-11-06T14:28:24.157+00:00'
  let client: Client
  let db: ReturnType<typeof buildMockAdminSupabase>

  function parseSuccess(response: Awaited<ReturnType<Client['callTool']>>) {
    expect(response.isError).toBeFalsy()
    const block = Array.isArray(response.content) ? response.content[0] : undefined
    if (block?.type !== 'text') throw new Error('Expected an MCP text response')
    return JSON.parse(block.text)
  }

  async function connect(
    options: Parameters<typeof buildMockAdminSupabase>[0] = {},
    scopes: McpAuthContext['scopes'] = ['read', 'write:finance']
  ) {
    db = buildMockAdminSupabase(options)
    const supabase = db.client as unknown as McpAuthContext['supabase']
    const server = createPusulaMcpServer({
      userId,
      authMethod: 'pat',
      tokenId: null,
      clientInfo: 'test-client',
      scopes,
      supabase,
      adminSupabase: supabase,
      settings: { mcpEnabled: true, maxSingleTxAmount: 1, rateLimitPerMin: 30, oauthScopes: scopes },
    })
    client = new Client({ name: 'test-client', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    return async () => {
      await client.close()
      await server.close()
    }
  }

  it('creates a gold debt with rounded totals and paid and pending installments', async ({ onTestFinished }) => {
    onTestFinished(await connect())
    const response = await client.callTool({
      name: 'create_debt',
      arguments: {
        type: 'Borç',
        person_or_entity: ' Altın Günü ',
        currency: 'GRAM_ALTIN',
        installments: [
          { due_date: '2026-10-05', amount: 2.125, status: 'Ödendi', paid_at: paidAt },
          { due_date: '2027-02-05', amount: 3.125, paid_at: paidAt, note: 'Son taksit' },
        ],
        idempotency_key: 'gold-debt',
      },
    })

    const debt = {
      user_id: userId, type: 'Borç', person_or_entity: 'Altın Günü', category: 'Genel',
      currency: 'GRAM_ALTIN', entity_scope: 'personal', description: null,
      principal: 5.25, past_payments: 2.13, remaining: 3.12, status: 'Açık',
    }
    const installments = [
      { debt_id: 'new-id-1', user_id: userId, installment_no: 1, due_date: '2026-10-05', amount: 2.13, status: 'Ödendi', paid_at: paidAt, note: null },
      { debt_id: 'new-id-1', user_id: userId, installment_no: 2, due_date: '2027-02-05', amount: 3.13, status: 'Bekliyor', paid_at: null, note: 'Son taksit' },
    ]
    const payload = { success: true, debt: { id: 'new-id-1', ...debt }, installments }
    expect(parseSuccess(response)).toEqual(payload)
    expect(db.insertedDebts).toEqual([debt])
    expect(db.insertedInstallments).toEqual(installments)
    expect(db.insertedIdempotency).toEqual([{
      user_id: userId, idempotency_key: 'gold-debt', tool_name: 'create_debt', response_payload: payload,
    }])
    expect(db.insertedAudits).toMatchObject([{ status: 'success', entity_type: 'debt', entity_id: 'new-id-1' }])
  })

  it('cleans up the new debt if inserting its installments fails', async ({ onTestFinished }) => {
    onTestFinished(await connect({ installmentInsertError: 'Invalid installment' }))
    const response = await client.callTool({
      name: 'create_debt',
      arguments: {
        type: 'Borç', person_or_entity: 'Altın Günü', currency: 'GRAM_ALTIN', idempotency_key: 'gold-debt',
        installments: [{ due_date: '2026-10-05', amount: 2 }],
      },
    })

    expect(response).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Invalid installment' }] })
    expect(db.deletedRows).toEqual([{ table: 'debts', filters: { id: 'new-id-1', user_id: userId } }])
    expect(db.insertedIdempotency).toEqual([])
  })

  it('deletes the user’s installments before deleting the debt', async ({ onTestFinished }) => {
    const existing = { id: debtId, user_id: userId, type: 'Borç', currency: 'TRY' }
    onTestFinished(await connect({ debtRow: existing }))
    const response = await client.callTool({ name: 'delete_debt', arguments: { id: debtId } })

    const payload = { success: true, deleted_id: debtId, deleted_debt: existing }
    expect(parseSuccess(response)).toEqual(payload)
    expect(db.deletedRows).toEqual([
      { table: 'debt_installments', filters: { debt_id: debtId, user_id: userId } },
      { table: 'debts', filters: { id: debtId, user_id: userId } },
    ])
    expect(db.insertedAudits).toMatchObject([{ status: 'success', entity_type: 'debt', entity_id: debtId }])
  })

  it('returns not found without deleting rows when the debt is not owned by the user', async ({ onTestFinished }) => {
    onTestFinished(await connect({ debtRow: { id: debtId, user_id: 'user-2' } }))
    const response = await client.callTool({ name: 'delete_debt', arguments: { id: debtId } })

    expect(response).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Borç/alacak kaydı bulunamadı.' }],
    })
    expect(db.deletedRows).toEqual([])
    expect(db.insertedAudits).toMatchObject([{ status: 'error', entity_type: 'debt' }])
  })

  it('registers and executes list_yearly_goals and upsert_yearly_goal via Pusula MCP', async ({ onTestFinished }) => {
    onTestFinished(await connect({}, ['read', 'write:finance', 'write:life']))
    const { tools } = await client.listTools()
    const toolNames = tools.map((t) => t.name)
    expect(toolNames).toContain('list_yearly_goals')
    expect(toolNames).toContain('upsert_yearly_goal')

    const createRes = await client.callTool({
      name: 'upsert_yearly_goal',
      arguments: {
        title: 'Araba al',
        year: 2027,
        category: 'Finans',
        target_value: 800000,
        current_value: 0,
        unit: '₺',
        note: 'Gelir çeşitlendirme + birikimle finanse edilecek',
      },
    })

    const created = parseSuccess(createRes) as { success: boolean; goal: Record<string, unknown> }
    expect(created.success).toBe(true)
    expect(created.goal.title).toBe('Araba al')
    expect(created.goal.year).toBe(2027)
    expect(created.goal.target_value).toBe(800000)
    expect(created.goal.unit).toBe('₺')
    expect(db.insertedGoals).toHaveLength(1)

    const listRes = await client.callTool({
      name: 'list_yearly_goals',
      arguments: { year: 2027 },
    })
    const listed = parseSuccess(listRes) as { count: number; goals: unknown[] }
    expect(listed.count).toBe(0)
    expect(listed.goals).toEqual([])
  })

  it('registers list_uncategorized_merchants, get_monthly_spending_matrix, and apply_merchant_category_rule via Pusula MCP', async ({ onTestFinished }) => {
    onTestFinished(await connect({}, ['read', 'write:finance']))
    const { tools } = await client.listTools()
    const toolNames = tools.map((t) => t.name)
    expect(toolNames).toContain('list_uncategorized_merchants')
    expect(toolNames).toContain('get_monthly_spending_matrix')
    expect(toolNames).toContain('apply_merchant_category_rule')

    const matrixRes = await client.callTool({
      name: 'get_monthly_spending_matrix',
      arguments: { months: 6, source: 'cards' },
    })
    const matrix = parseSuccess(matrixRes) as { months: string[]; rows: unknown[] }
    expect(matrix.months).toHaveLength(6)
    expect(matrix.rows.length).toBe(10)

    const ruleRes = await client.callTool({
      name: 'apply_merchant_category_rule',
      arguments: {
        raw_pattern: 'NEVMEKAN',
        merchant_name: 'Nevmekan Kuzguncuk',
        category: 'Yeme & İçme',
      },
    })
    const applied = parseSuccess(ruleRes) as { success: boolean; category: string; raw_pattern: string }
    expect(applied.success).toBe(true)
    expect(applied.category).toBe('Yeme & İçme')
    expect(applied.raw_pattern).toBe('NEVMEKAN')
  })

  it('registers and executes upsert_routine, upsert_account, upsert_income, upsert_investment, upsert_credit_card, and update_debt with scope enforcement', async ({ onTestFinished }) => {
    const existingDebt = {
      id: debtId,
      user_id: userId,
      type: 'Alacak',
      person_or_entity: 'Hızır Global AŞ',
      category: 'Maaş',
      entity_scope: 'personal',
      principal: 100000,
      past_payments: 20000,
      remaining: 80000,
      status: 'Açık',
    }

    onTestFinished(await connect({ debtRow: existingDebt }, ['read']))
    const { tools } = await client.listTools()
    const toolNames = tools.map((t) => t.name)
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'upsert_routine',
        'upsert_account',
        'upsert_income',
        'upsert_investment',
        'upsert_credit_card',
        'update_debt',
      ])
    )

    const deniedRoutine = await client.callTool({
      name: 'upsert_routine',
      arguments: { title: 'İzinsiz Rutin' },
    })
    expect(deniedRoutine.isError).toBe(true)

    const closeFull = await connect(
      { debtRow: existingDebt },
      ['read', 'write:life', 'write:finance']
    )
    onTestFinished(closeFull)

    const routineRes = parseSuccess(
      await client.callTool({
        name: 'upsert_routine',
        arguments: {
          title: 'Haftalık Finans Kontrolü',
          time_block: 'evening',
          frequency: 'custom',
          target_days: [7],
          target_duration_minutes: 10,
          identity_persona: 'Cash Maker Evren',
          is_optional: true,
        },
      })
    ) as { success: boolean; routine: Record<string, unknown> }
    expect(routineRes.success).toBe(true)
    expect(routineRes.routine.target_days).toEqual([7])
    expect(routineRes.routine.is_optional).toBe(true)
    expect(db.insertedRoutines).toHaveLength(1)

    const accRes = parseSuccess(
      await client.callTool({
        name: 'upsert_account',
        arguments: { name: 'Vakıf Katılım', balance: 85000.456 },
      })
    ) as { success: boolean; account: Record<string, unknown> }
    expect(accRes.success).toBe(true)
    expect(accRes.account.balance).toBe(85000.46)
    expect(db.insertedAccounts).toHaveLength(1)

    const incRes = parseSuccess(
      await client.callTool({
        name: 'upsert_income',
        arguments: { title: 'Maaş', amount: 55000, payday: 5 },
      })
    ) as { success: boolean; income: Record<string, unknown> }
    expect(incRes.success).toBe(true)
    expect(incRes.income.amount).toBe(55000)
    expect(db.insertedIncomes).toHaveLength(1)

    const invRes = parseSuccess(
      await client.callTool({
        name: 'upsert_investment',
        arguments: { name: 'Gram Altın', symbol: 'XAU', category: 'Emtia', quantity: 10, unit_cost: 2900, current_price: 3100 },
      })
    ) as { success: boolean; investment: Record<string, unknown> }
    expect(invRes.success).toBe(true)
    expect(invRes.investment.last_price_updated_at).toBeTruthy()
    expect(db.insertedInvestments).toHaveLength(1)

    const cardRes = parseSuccess(
      await client.callTool({
        name: 'upsert_credit_card',
        arguments: { bank: 'Enpara', card_name: 'Kredi Kartı', last_four: '2039', current_debt: 10305.16 },
      })
    ) as { success: boolean; credit_card: Record<string, unknown> }
    expect(cardRes.success).toBe(true)
    expect(cardRes.credit_card.current_debt).toBe(10305.16)
    expect(db.insertedCards).toHaveLength(1)

    const debtRes = parseSuccess(
      await client.callTool({
        name: 'update_debt',
        arguments: { id: debtId, past_payments: 100000 },
      })
    ) as { success: boolean; debt: Record<string, unknown> }
    expect(debtRes.success).toBe(true)
    expect(debtRes.debt.remaining).toBe(0)
    expect(debtRes.debt.status).toBe('Kapatıldı')
  })
})
