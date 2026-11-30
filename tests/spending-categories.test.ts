import { describe, it, expect, vi } from 'vitest'
import { matchMerchant } from '@/lib/parser/merchant-matcher'
import {
  buildMonthlySpendingMatrix,
  groupUncategorizedMerchants,
  normalizeMerchantKey,
} from '@/lib/spending-categories'

vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn(),
}))

describe('spending-categories & Turkish POS classification', () => {
  describe('normalizeMerchantKey', () => {
    it('taksit, tarih ve ödeme aracısı eklerini temizleyip aynı işyerini tek anahtarda birleştirir', () => {
      const k1 = normalizeMerchantKey(
        'Sonradan Taksit MUHAMMED ABAC 2. Taksit 16.300,00 TL İşlemin 2/3 Taksidi'
      )
      const k2 = normalizeMerchantKey(
        'Sonradan Taksit MUHAMMED ABAC 3. Taksit 15.000,00 TL İşlemin 3/3 Taksidi'
      )
      expect(k1).toBe('MUHAMMED ABAC')
      expect(k2).toBe('MUHAMMED ABAC')

      expect(normalizeMerchantKey('20/09 MAVİ JEANS ÜMRANİY 03.Tak İİİSTANBUL 1.259,98 TL İşlemin 3/4 Taksidi')).toBe(
        'MAVİ JEANS ÜMRANİY'
      )
      expect(normalizeMerchantKey('YEMEKPAY/YEMEK SEPET İİİSTANBUL TR')).toBe('YEMEK SEPET')
      expect(normalizeMerchantKey('HEPSİPAY /HEPSİPAY HEP İİİSTANBUL TR')).toBe('HEP')
      expect(normalizeMerchantKey('P \u0010 DEM AKASYA')).toBe('P DEM AKASYA')
    })
  })

  describe('matchMerchant category resolution', () => {
    it('gerçek PDF font bozulmaları ve Türkiye markalarını doğru kategorize eder', () => {
      expect(matchMerchant('  R   N ECZANES   ').category).toBe('Sağlık & Bakım')
      expect(matchMerchant('ATASUN OPTIK-AKASYA ISTANBUL TR').category).toBe('Sağlık & Bakım')
      expect(matchMerchant('P   DEM AKASYA').category).toBe('Yeme & İçme')
      expect(matchMerchant('P \u0010 DEM AKASYA').category).toBe('Yeme & İçme')
      expect(matchMerchant('YEMEKPAY/YEMEK SEPET İİİSTANBUL TR').category).toBe('Yeme & İçme')
      expect(matchMerchant('385-EMAAR-BUFE').category).toBe('Yeme & İçme')
      expect(matchMerchant('TT MOBİL FATURA öDEME-5071102287').category).toBe('Ev & Faturalar')
      expect(matchMerchant('GOOGLE *GOOGLE*ONE 01M').category).toBe('Abonelikler')
      expect(matchMerchant('MICROSOFT*STORE').category).toBe('Abonelikler')
      expect(matchMerchant('www.idefix.com ISTANBUL TR').category).toBe('Alışveriş & Giyim')
      expect(matchMerchant('HEPSİPAY /HEPSİPAY HEP İİİSTANBUL TR').category).toBe('Alışveriş & Giyim')
      expect(matchMerchant('DERIMOD AKASYA ISTANBUL TR').category).toBe('Alışveriş & Giyim')
      expect(matchMerchant('GENCALLAR GİYİM İİİSTANBUL').category).toBe('Alışveriş & Giyim')
      expect(matchMerchant('20/09 MAVİ JEANS ÜMRANİY 03.Tak').category).toBe('Alışveriş & Giyim')
      expect(matchMerchant('E/   İİSTANBUL   N   VERS   T').category).toBe('Eğitim & Gelişim')
      expect(matchMerchant('Sonradan Taksit E/ÖLÇME SEÇME 4. Taksit').category).toBe('Eğitim & Gelişim')
      expect(matchMerchant('NKOLAY/TARIM KRED   P').category).toBe('Market')
      expect(matchMerchant('Game//Masterpass 34 TR').category).toBe('Eğlence & Seyahat')
      expect(matchMerchant('Alı   veri   faizi').category).toBe('Finansman & Diğer')
    })

    it('kullanıcı kuralındaki default_category yerleşik kuralları ezer', () => {
      const rules = [
        {
          id: 'r1',
          user_id: 'u1',
          raw_pattern: 'MUHAMMED ABAC',
          merchant_name: 'Muhammed Abac Eczanesi',
          default_group: 'Kişisel' as const,
          default_category: 'Sağlık & Bakım',
          created_at: '2026-11-30T00:00:00Z',
        },
      ]
      const res = matchMerchant('Sonradan Taksit MUHAMMED ABAC 2. Taksit', rules)
      expect(res.merchant).toBe('Muhammed Abac Eczanesi')
      expect(res.category).toBe('Sağlık & Bakım')
    })

    it('tanınmayan şahıs/mekan isimlerinde null döner', () => {
      expect(matchMerchant('NEVMEKAN KUZGUNCUK').category).toBeNull()
      expect(matchMerchant('CAHIT UGURLU').category).toBeNull()
    })
  })

  describe('buildMonthlySpendingMatrix', () => {
    it('iadeleri düşer, transfer ve kart ödemelerini dışlar, kart/grup filtresi uygular', () => {
      const txs = [
        { id: '1', date: '2026-11-05', type: 'Harcama', amount: 1200, analysis_group: 'Kişisel', category: 'Market', card_id: 'c1', account_id: null },
        { id: '2', date: '2026-11-10', type: 'İade', amount: 200, analysis_group: 'Kişisel', category: 'Market', card_id: 'c1', account_id: null },
        { id: '3', date: '2026-10-15', type: 'Harcama', amount: 500, analysis_group: 'İş', category: 'Abonelikler', card_id: 'c1', account_id: null },
        { id: '4', date: '2026-11-12', type: 'Kart Ödemesi', amount: 5000, analysis_group: 'Hariç', category: null, card_id: 'c1', account_id: null },
        { id: '5', date: '2026-11-14', type: 'Harcama', amount: 300, analysis_group: 'Kişisel', category: null, card_id: null, account_id: 'a1' },
      ]

      const cardsOnly = buildMonthlySpendingMatrix(txs, {
        months: 3,
        referenceDate: '2026-11-30',
        sourceFilter: 'cards',
      })

      expect(cardsOnly.months).toEqual(['2026-09', '2026-10', '2026-11'])
      expect(cardsOnly.totalsByMonth).toEqual({
        '2026-09': 0,
        '2026-10': 500,
        '2026-11': 1000,
      })
      expect(cardsOnly.grandTotal).toBe(1500)
      expect(cardsOnly.uncategorizedCount).toBe(0)
      const marketRow = cardsOnly.rows.find((r) => r.category === 'Market')!
      expect(marketRow.byMonth['2026-11']).toBe(1000)
      expect(marketRow.total).toBe(1000)
    })

    it('Finansman & Diğer açıkça atandığında kategorisiz sayılmaz, null olduğunda kategorisiz sayılır', () => {
      const res = buildMonthlySpendingMatrix(
        [
          { id: '1', date: '2026-11-05', type: 'Finansman/Masraf', amount: 150, analysis_group: 'Finansman', category: 'Finansman & Diğer', card_id: 'c1', account_id: null },
          { id: '2', date: '2026-11-06', type: 'Harcama', amount: 250, analysis_group: 'Kişisel', category: null, card_id: 'c1', account_id: null },
        ],
        { months: 1, referenceDate: '2026-11-30', sourceFilter: 'all' }
      )
      expect(res.uncategorizedCount).toBe(1)
      const finRow = res.rows.find((r) => r.category === 'Finansman & Diğer')!
      expect(finRow.total).toBe(400)
    })
  })

  describe('groupUncategorizedMerchants', () => {
    it('farklı taksitlerdeki aynı kategorisiz işyerini tek grupta toplar ve Finansman & Diğer atananları dışlar', () => {
      const groups = groupUncategorizedMerchants([
        {
          id: 't1',
          type: 'Harcama',
          amount: 5433,
          analysis_group: 'Kişisel',
          category: null,
          description: 'Sonradan Taksit MUHAMMED ABAC 2. Taksit 16.300,00 TL İşlemin 2/3 Taksidi',
          merchant: 'Sonradan Taksit MUHAMMED ABAC 2. Taksit 16.300,00 TL İşlemin 2/3 Taksidi',
        },
        {
          id: 't2',
          type: 'Harcama',
          amount: 5000,
          analysis_group: 'Kişisel',
          category: null,
          description: 'Sonradan Taksit MUHAMMED ABAC 3. Taksit 15.000,00 TL İşlemin 3/3 Taksidi',
          merchant: 'Sonradan Taksit MUHAMMED ABAC 3. Taksit 15.000,00 TL İşlemin 3/3 Taksidi',
        },
        {
          id: 't3',
          type: 'Harcama',
          amount: 364,
          analysis_group: 'Kişisel',
          category: 'Market',
          description: 'FILE NAZENIN/USKUDAR',
          merchant: 'File Market',
        },
        {
          id: 't4',
          type: 'Finansman/Masraf',
          amount: 211,
          analysis_group: 'Finansman',
          category: 'Finansman & Diğer',
          description: 'Alışveriş faizi',
          merchant: 'Banka Faiz / Masraf',
        },
      ])

      expect(groups).toHaveLength(1)
      expect(groups[0].key).toBe('MUHAMMED ABAC')
      expect(groups[0].count).toBe(2)
      expect(groups[0].totalAmount).toBe(10433)
      expect(groups[0].transactionIds).toEqual(['t1', 't2'])
    })
  })
})
