import { describe, it, expect } from 'vitest'
import { groupDebtsByEntity, previewFifoAllocation } from '@/lib/debt-utils'
import type { Debt } from '@/types/database'

function makeDebt(partial: Partial<Debt> & { id: string; person_or_entity: string; type: 'Borç' | 'Alacak' }): Debt {
  return {
    user_id: 'u1',
    entity_scope: partial.entity_scope ?? 'personal',
    category: 'Ticari',
    description: null,
    principal: partial.principal ?? 1000,
    past_payments: partial.past_payments ?? 0,
    remaining: partial.remaining ?? 1000,
    status: partial.status ?? 'Açık',
    created_at: partial.created_at ?? '2026-11-01T00:00:00Z',
    updated_at: partial.updated_at ?? '2026-11-01T00:00:00Z',
    ...partial,
  }
}

describe('groupDebtsByEntity & previewFifoAllocation', () => {
  it('aynı kurumun borç ve alacaklarını büyük/küçük harf duyarsız gruplar ve net pozisyonu hesaplar', () => {
    const items: Debt[] = [
      makeDebt({
        id: 'd1',
        type: 'Alacak',
        person_or_entity: 'Hızır Global AŞ',
        principal: 10000,
        remaining: 7000,
        created_at: '2026-10-01T00:00:00Z',
      }),
      makeDebt({
        id: 'd2',
        type: 'Alacak',
        person_or_entity: '  hızır global aş ',
        principal: 5000,
        remaining: 5000,
        created_at: '2026-11-01T00:00:00Z',
      }),
      makeDebt({
        id: 'd3',
        type: 'Borç',
        person_or_entity: 'Hızır Global AŞ',
        principal: 3000,
        remaining: 2500,
        created_at: '2026-11-05T00:00:00Z',
      }),
      makeDebt({
        id: 'd4',
        type: 'Borç',
        person_or_entity: 'Gencallar',
        principal: 4000,
        remaining: 4000,
      }),
    ]

    const groups = groupDebtsByEntity(items)
    expect(groups).toHaveLength(2)

    const hizir = groups.find((g) => g.entityName.toLowerCase().includes('hızır'))
    expect(hizir).toBeDefined()
    expect(hizir!.totalReceivableRemaining).toBe(12000)
    expect(hizir!.totalDebtRemaining).toBe(2500)
    expect(hizir!.netPosition).toBe(9500)
    expect(hizir!.openReceivableCount).toBe(2)
    expect(hizir!.openDebtCount).toBe(1)
  })

  it('previewFifoAllocation en eski kayıttan başlayarak tahsilatı dağıtır ve taşmayı raporlar', () => {
    const items: Debt[] = [
      makeDebt({
        id: 'd-new',
        type: 'Alacak',
        person_or_entity: 'Hızır Global',
        description: 'Kasım Hakediş',
        principal: 5000,
        remaining: 5000,
        created_at: '2026-11-10T00:00:00Z',
      }),
      makeDebt({
        id: 'd-old',
        type: 'Alacak',
        person_or_entity: 'Hızır Global',
        description: 'Ekim Hakediş',
        principal: 4000,
        remaining: 3000,
        created_at: '2026-10-05T00:00:00Z',
      }),
    ]

    const preview = previewFifoAllocation(items, 'hızır global', 'Tahsilat', 6500)
    expect(preview.totalAllocated).toBe(6500)
    expect(preview.unappliedOverflow).toBe(0)
    expect(preview.allocations).toHaveLength(2)
    expect(preview.allocations[0]).toMatchObject({
      debtId: 'd-old',
      appliedAmount: 3000,
      afterRemaining: 0,
      willClose: true,
    })
    expect(preview.allocations[1]).toMatchObject({
      debtId: 'd-new',
      appliedAmount: 3500,
      afterRemaining: 1500,
      willClose: false,
    })

    const overflowPreview = previewFifoAllocation(items, 'Hızır Global', 'Tahsilat', 10000)
    expect(overflowPreview.totalAllocated).toBe(8000)
    expect(overflowPreview.unappliedOverflow).toBe(2000)
  })

  it('previewFifoAllocation döviz/altın kayıtlarını atlar ve entity_scope filtresine uyar', () => {
    const items: Debt[] = [
      makeDebt({
        id: 'd-usd',
        type: 'Alacak',
        person_or_entity: 'Global Partner',
        description: 'USD Fatura',
        currency: 'USD',
        entity_scope: 'startup',
        principal: 1000,
        remaining: 1000,
        created_at: '2026-10-01T00:00:00Z',
      }),
      makeDebt({
        id: 'd-personal-try',
        type: 'Alacak',
        person_or_entity: 'Global Partner',
        description: 'Kişisel TRY Alacak',
        currency: 'TRY',
        entity_scope: 'personal',
        principal: 4000,
        remaining: 4000,
        created_at: '2026-10-02T00:00:00Z',
      }),
      makeDebt({
        id: 'd-startup-try',
        type: 'Alacak',
        person_or_entity: 'Global Partner',
        description: 'Girişim TRY Alacak',
        currency: 'TRY',
        entity_scope: 'startup',
        principal: 3000,
        remaining: 3000,
        created_at: '2026-10-03T00:00:00Z',
      }),
    ]

    const startupOnly = previewFifoAllocation(items, 'Global Partner', 'Tahsilat', 5000, 'startup')
    expect(startupOnly.allocations).toHaveLength(1)
    expect(startupOnly.allocations[0].debtId).toBe('d-startup-try')
    expect(startupOnly.totalAllocated).toBe(3000)
    expect(startupOnly.unappliedOverflow).toBe(2000)

    const allScopesTry = previewFifoAllocation(items, 'Global Partner', 'Tahsilat', 5000, 'all')
    expect(allScopesTry.allocations.map((a) => a.debtId)).toEqual(['d-personal-try', 'd-startup-try'])
    expect(allScopesTry.totalAllocated).toBe(5000)
  })
})
