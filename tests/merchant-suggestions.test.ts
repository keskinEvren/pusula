import { describe, it, expect } from 'vitest'
import { suggestMerchantMappingsFromTransactions } from '@/lib/merchant-suggestions'

describe('suggestMerchantMappingsFromTransactions', () => {
  it('mevcut kurallarda olmayan tekrarlayan harcamalardan işyeri kuralı önerir', () => {
    const txs = [
      { description: 'CURSOR AI *MONTHLY 20 USD', merchant: null, amount: 700, analysis_group: 'İş' as const, type: 'Harcama' as const },
      { description: 'CURSOR AI RENEWAL 1234', merchant: null, amount: 710, analysis_group: 'İş' as const, type: 'Harcama' as const },
      { description: 'MIGROS TICARET IST POS 01', merchant: null, amount: 450, analysis_group: 'Kişisel' as const, type: 'Harcama' as const },
      { description: 'MIGROS TICARET IST POS 99', merchant: null, amount: 620, analysis_group: 'Kişisel' as const, type: 'Harcama' as const },
      { description: 'TEK SEFERLIK KAFE', merchant: null, amount: 150, analysis_group: 'Kişisel' as const, type: 'Harcama' as const },
      { description: 'YEMEKSEPETI 123', merchant: null, amount: 300, analysis_group: 'Kişisel' as const, type: 'Harcama' as const },
      { description: 'YEMEKSEPETI 456', merchant: null, amount: 280, analysis_group: 'Kişisel' as const, type: 'Harcama' as const },
    ]

    const existing = [{ raw_pattern: 'YEMEKSEPETI' }]

    const suggestions = suggestMerchantMappingsFromTransactions(txs, existing, 2, 5)
    expect(suggestions).toHaveLength(2)
    expect(suggestions.map((s) => s.rawPattern)).not.toContain('YEMEKSEPETI')
    expect(suggestions[0]).toMatchObject({
      rawPattern: 'CURSOR AI',
      suggestedGroup: 'İş',
      occurrenceCount: 2,
    })
    expect(suggestions[1]).toMatchObject({
      rawPattern: 'MIGROS TICARET',
      suggestedGroup: 'Kişisel',
      occurrenceCount: 2,
    })
  })
})
