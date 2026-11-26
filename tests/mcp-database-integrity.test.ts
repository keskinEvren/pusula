import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const userA = '11111111-1111-4111-8111-111111111111'
const userB = '99999999-9999-4999-8999-999999999999'
const accA = '22222222-2222-4222-8222-222222222222'
const accA2 = '33333333-3333-4333-8333-333333333333'
const accB = '44444444-4444-4444-8444-444444444444'

describe('MCP migrations (033, 034), RLS isolation and atomic RPC bridge', () => {
  let db: PGlite

  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      create schema auth;
      create role anon;
      create role authenticated;
      create table auth.users (
        id uuid primary key,
        email text,
        raw_user_meta_data jsonb default '{}',
        created_at timestamptz default now()
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated, anon;
      grant execute on function auth.uid() to authenticated, anon;
    `)

    const dir = fileURLToPath(new URL('../supabase/migrations/', import.meta.url))
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      await db.exec(readFileSync(dir + file, 'utf8').replace(/^\uFEFF/, ''))
    }

    await db.exec(`
      grant usage on schema public to authenticated, anon;
      grant select, insert, update, delete on all tables in schema public to authenticated, anon;
      insert into auth.users(id, email) values
        ('${userA}', 'a@example.test'),
        ('${userB}', 'b@example.test');
      insert into public.accounts(id, user_id, name, balance) values
        ('${accA}', '${userA}', 'Vadesiz A', 2000),
        ('${accA2}', '${userA}', 'Birikim A', 500),
        ('${accB}', '${userB}', 'Vadesiz B', 3000);
    `)
  }, 60000)

  afterAll(async () => {
    await db?.close()
  })

  async function asUser(id: string) {
    await db.exec(`reset role; set request.jwt.claim.sub = '${id}'; set role authenticated;`)
  }

  it('defaults max_single_tx_amount to 100000.00 and isolates settings/tokens/idempotency via RLS', async () => {
    await asUser(userA)
    await db.query('insert into public.mcp_user_settings(user_id) values ($1)', [userA])
    const settingsRes = await db.query<{ max_single_tx_amount: string }>(
      'select max_single_tx_amount from public.mcp_user_settings where user_id = $1',
      [userA]
    )
    expect(settingsRes.rows[0].max_single_tx_amount).toBe('100000.00')

    await db.query(
      `insert into public.mcp_api_tokens(user_id, name, token_prefix, token_hash, scopes)
       values ($1, 'Cursor', 'psl_mcp_12345678', 'hash_a', array['read'])`,
      [userA]
    )

    await asUser(userB)
    const tokensSeenByB = await db.query('select id from public.mcp_api_tokens')
    expect(tokensSeenByB.rows).toEqual([])
    await expect(
      db.query(
        `insert into public.mcp_api_tokens(user_id, name, token_prefix, token_hash, scopes)
         values ($1, 'Forged', 'psl_mcp_0000', 'hash_forged', array['read'])`,
        [userA]
      )
    ).rejects.toThrow(/row-level security/)
  })

  it('forbids anon and authenticated roles from calling fn_mcp_invoke_atomic directly', async () => {
    await db.exec("reset role; set request.jwt.claim.sub = ''; set role anon;")
    await expect(
      db.query('select public.fn_mcp_invoke_atomic($1, $2, $3)', [userA, 'fn_record_expense_atomic', '{}'])
    ).rejects.toThrow(/permission denied/)

    await asUser(userA)
    await expect(
      db.query('select public.fn_mcp_invoke_atomic($1, $2, $3)', [userA, 'fn_record_expense_atomic', '{}'])
    ).rejects.toThrow(/permission denied/)
  })

  it('executes expense, income, transfer, and idea promotion atomically via fn_mcp_invoke_atomic without leaking jwt claims', async () => {
    await db.exec("reset role; set request.jwt.claim.sub = '';")

    const expenseRes = await db.query<{ result: { success: boolean; transaction_id: string } }>(
      'select public.fn_mcp_invoke_atomic($1, $2, $3::jsonb) as result',
      [
        userA,
        'fn_record_expense_atomic',
        JSON.stringify({
          date: '2026-11-26',
          amount: 250.5,
          description: 'Kahve',
          analysis_group: 'Kişisel',
          account_id: accA,
        }),
      ]
    )
    expect(expenseRes.rows[0].result.success).toBe(true)

    const incomeRes = await db.query<{ result: { success: boolean } }>(
      'select public.fn_mcp_invoke_atomic($1, $2, $3::jsonb) as result',
      [
        userA,
        'fn_record_income_atomic',
        JSON.stringify({
          date: '2026-11-26',
          amount: 500,
          description: 'Freelance',
          analysis_group: 'İş',
          account_id: accA,
        }),
      ]
    )
    expect(incomeRes.rows[0].result.success).toBe(true)

    const transferRes = await db.query<{ result: { success: boolean } }>(
      'select public.fn_mcp_invoke_atomic($1, $2, $3::jsonb) as result',
      [
        userA,
        'fn_record_transfer_atomic',
        JSON.stringify({
          date: '2026-11-26',
          amount: 300,
          description: 'Birikim Aktarımı',
          source_account_id: accA,
          target_account_id: accA2,
        }),
      ]
    )
    expect(transferRes.rows[0].result.success).toBe(true)

    // 2000 - 250.50 + 500 - 300 = 1949.50; 500 + 300 = 800.00
    const balA = await db.query<{ balance: string }>('select balance from public.accounts where id = $1', [accA])
    const balA2 = await db.query<{ balance: string }>('select balance from public.accounts where id = $1', [accA2])
    expect(balA.rows[0].balance).toBe('1949.50')
    expect(balA2.rows[0].balance).toBe('800.00')

    // Ensure auth.uid() is clean after bridge execution
    const subAfter = await db.query<{ sub: string | null }>("select nullif(current_setting('request.jwt.claim.sub', true), '') as sub")
    expect(subAfter.rows[0].sub).toBeNull()

    // Record project-attributed expense via bridge
    const projId = '66666666-6666-4666-8666-666666666666'
    await db.query(
      "insert into public.projects(id, user_id, name, slug, status, project_type) values ($1, $2, 'Pusula MCP', 'pusula-mcp', 'Geliştirmede', 'saas')",
      [projId, userA]
    )
    const projExpenseRes = await db.query<{ result: { success: boolean; transaction_id: string } }>(
      'select public.fn_mcp_invoke_atomic($1, $2, $3::jsonb) as result',
      [
        userA,
        'fn_record_expense_atomic',
        JSON.stringify({
          date: '2026-11-26',
          amount: 100,
          description: 'MCP Sunucu',
          analysis_group: 'İş',
          account_id: accA,
          project_id: projId,
        }),
      ]
    )
    expect(projExpenseRes.rows[0].result.success).toBe(true)
    const txProj = await db.query<{ project_id: string | null }>(
      'select project_id from public.transactions where id = $1',
      [projExpenseRes.rows[0].result.transaction_id]
    )
    expect(txProj.rows[0].project_id).toBe(projId)
  })
})
