import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const userA = '11111111-1111-4111-8111-111111111111'
const userB = '99999999-9999-4999-8999-999999999999'
const accA = '22222222-2222-4222-8222-222222222222'
const debt1 = '33333333-3333-4333-8333-333333333331'
const debt2 = '33333333-3333-4333-8333-333333333332'
const debtOtherUser = '44444444-4444-4444-8444-444444444441'

describe('Migration 035: projects/subscriptions fields & FIFO entity debt payment RPC', () => {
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
        ('${accA}', '${userA}', 'Vadesiz A', 1000);
      insert into public.debts(id, user_id, type, category, person_or_entity, description, principal, past_payments, remaining, status, created_at) values
        ('${debt1}', '${userA}', 'Alacak', 'Maaş', 'Hızır Global AŞ', 'Mart Maaşı', 10000, 0, 8700, 'Açık', '2026-09-01T10:00:00Z'),
        ('${debt2}', '${userA}', 'Alacak', 'Maaş', 'Hızır Global AŞ', 'Nisan Maaşı', 63300, 0, 63300, 'Açık', '2026-09-02T10:00:00Z'),
        ('${debtOtherUser}', '${userB}', 'Alacak', 'Maaş', 'Hızır Global AŞ', 'Başka Kullanıcı', 50000, 0, 50000, 'Açık', '2026-09-01T10:00:00Z');
    `)
  }, 60000)

  afterAll(async () => {
    await db?.close()
  })

  async function asUser(id: string) {
    await db.exec(`reset role; set request.jwt.claim.sub = '${id}'; set role authenticated;`)
  }

  it('adds summary/next_action on projects and renewal_day constraint on subscriptions', async () => {
    await asUser(userA)
    await db.query(
      "insert into public.projects(user_id, slug, name, summary, next_action) values ($1, 'p1', 'Proje 1', 'Kısa özet', 'API yaz')",
      [userA]
    )
    const proj = await db.query<{ summary: string; next_action: string }>(
      "select summary, next_action from public.projects where slug = 'p1'"
    )
    expect(proj.rows[0]).toEqual({ summary: 'Kısa özet', next_action: 'API yaz' })

    await expect(
      db.query("insert into public.subscriptions(user_id, service, renewal_day) values ($1, 'Test', 32)", [userA])
    ).rejects.toThrow()

    await db.query("insert into public.subscriptions(user_id, service, renewal_day) values ($1, 'Test', 15)", [userA])
  })

  it('allocates partial entity collections in FIFO order without touching account when account_id is null', async () => {
    await asUser(userA)
    const res = await db.query<{
      result: {
        success: boolean
        transaction_id: string | null
        total_applied: number
        allocations: Array<{ debt_id: string; deducted: number; remaining_after: number }>
      }
    }>(
      'select public.fn_record_entity_fifo_payment_atomic($1, $2, $3, $4, $5, $6, $7) as result',
      [userA, 'hızır global aş', 'Tahsilat', 28000, '2026-11-26', 'Toplu Tahsilat', null]
    )

    expect(res.rows[0].result.success).toBe(true)
    expect(res.rows[0].result.transaction_id).toBeNull()
    expect(res.rows[0].result.total_applied).toBe(28000)
    expect(res.rows[0].result.allocations).toEqual([
      { debt_id: debt1, description: 'Mart Maaşı', deducted: 8700, remaining_after: 0 },
      { debt_id: debt2, description: 'Nisan Maaşı', deducted: 19300, remaining_after: 44000 },
    ])

    const d1 = await db.query<{ remaining: string; status: string }>(
      'select remaining, status from public.debts where id = $1',
      [debt1]
    )
    const d2 = await db.query<{ remaining: string; status: string }>(
      'select remaining, status from public.debts where id = $1',
      [debt2]
    )
    const acc = await db.query<{ balance: string }>(
      'select balance from public.accounts where id = $1',
      [accA]
    )

    expect(d1.rows[0]).toEqual({ remaining: '0.00', status: 'Kapatıldı' })
    expect(d2.rows[0]).toEqual({ remaining: '44000.00', status: 'Açık' })
    expect(acc.rows[0].balance).toBe('1000.00')

    await asUser(userB)
    const other = await db.query<{ remaining: string }>(
      'select remaining from public.debts where id = $1',
      [debtOtherUser]
    )
    expect(other.rows[0].remaining).toBe('50000.00')
  })

  it('rejects overpayment exceeding entity total remaining and allows account-linked FIFO via MCP bridge', async () => {
    await asUser(userA)
    const over = await db.query<{ result: { success: boolean; error: string } }>(
      'select public.fn_record_entity_fifo_payment_atomic($1, $2, $3, $4, $5, $6, $7) as result',
      [userA, 'Hızır Global AŞ', 'Tahsilat', 999999, '2026-11-26', 'Fazla', null]
    )
    expect(over.rows[0].result.success).toBe(false)
    expect(over.rows[0].result.error).toContain('aşamaz')

    await db.exec("reset role; set request.jwt.claim.sub = '';")
    const bridge = await db.query<{ result: { success: boolean; transaction_id: string } }>(
      'select public.fn_mcp_invoke_atomic($1, $2, $3::jsonb) as result',
      [
        userA,
        'fn_record_entity_fifo_payment_atomic',
        JSON.stringify({
          person_or_entity: 'Hızır Global AŞ',
          type: 'Tahsilat',
          amount: 4000,
          date: '2026-11-26',
          description: 'Bankaya Tahsilat',
          account_id: accA,
        }),
      ]
    )
    expect(bridge.rows[0].result.success).toBe(true)
    expect(bridge.rows[0].result.transaction_id).toBeTruthy()
    const acc = await db.query<{ balance: string }>(
      'select balance from public.accounts where id = $1',
      [accA]
    )
    expect(acc.rows[0].balance).toBe('5000.00')
  })
})
