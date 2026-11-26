import type { MerchantMapping, Transaction } from '@/types/database'

export type SuggestedAnalysisGroup = 'Kişisel' | 'İş' | 'Finansman' | 'Hariç'

export interface MerchantRuleSuggestion {
  rawPattern: string
  suggestedMerchantName: string
  suggestedGroup: SuggestedAnalysisGroup
  occurrenceCount: number
  totalAmount: number
  sampleDescription: string
}

const NOISE_WORDS = new Set([
  'POS',
  'TR',
  'US',
  'UK',
  'NL',
  'IE',
  'AS',
  'AŞ',
  'CO',
  'IST',
  'ISTANBUL',
  'ANKARA',
  'IZMIR',
  'PAY',
  'ODEME',
  'SATIS',
  'TAKSIT',
  'ONLINE',
  'SUBE',
  'BANK',
  'CARD',
  'KART',
  'ALISVERIS',
])

function extractCandidatePattern(text: string): { pattern: string; label: string } | null {
  const cleaned = text
    .toUpperCase()
    .replace(/\d{2,}/g, ' ')
    .replace(/[^A-ZÇĞİÖŞÜ0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleaned) return null

  const tokens = cleaned
    .split(' ')
    .filter((t) => t.length >= 2 && !NOISE_WORDS.has(t))

  if (tokens.length === 0) return null

  // İlk anlamlı 1-2 kelimeyi pattern olarak al
  const selected = tokens.slice(0, Math.min(2, tokens.length))
  const pattern = selected.join(' ').trim()
  if (pattern.length < 4) return null

  const label = selected
    .map((w) => w.charAt(0) + w.slice(1).toLocaleLowerCase('tr-TR'))
    .join(' ')

  return { pattern, label }
}

/**
 * Tekrarlayan ve henüz merchant_mappings kuralı ile eşleşmemiş işlemlerden
 * 1-tıkla eklenebilecek otomatik işyeri eşleştirme kuralı önerileri üretir.
 */
export function suggestMerchantMappingsFromTransactions(
  transactions: Array<Pick<Transaction, 'description' | 'merchant' | 'amount' | 'analysis_group' | 'type'>>,
  existingMappings: Array<Pick<MerchantMapping, 'raw_pattern'>>,
  minOccurrences = 2,
  maxSuggestions = 8
): MerchantRuleSuggestion[] {
  const existingPatterns = existingMappings
    .map((m) => (m.raw_pattern || '').trim().toUpperCase())
    .filter(Boolean)

  const buckets = new Map<
    string,
    {
      rawPattern: string
      suggestedMerchantName: string
      groupCounts: Record<SuggestedAnalysisGroup, number>
      occurrenceCount: number
      totalAmount: number
      sampleDescription: string
    }
  >()

  for (const tx of transactions || []) {
    if (!tx) continue
    if (tx.type === 'Transfer' || tx.type === 'Kart Ödemesi') continue

    const baseText = (tx.merchant && tx.merchant.trim()) || (tx.description && tx.description.trim()) || ''
    if (!baseText) continue

    const upperBase = baseText.toUpperCase()
    if (existingPatterns.some((pat) => upperBase.includes(pat))) {
      continue
    }

    const extracted = extractCandidatePattern(baseText)
    if (!extracted) continue

    if (existingPatterns.some((pat) => extracted.pattern.includes(pat) || pat.includes(extracted.pattern))) {
      continue
    }

    const group: SuggestedAnalysisGroup =
      tx.analysis_group === 'İş' || tx.analysis_group === 'Finansman' || tx.analysis_group === 'Hariç'
        ? tx.analysis_group
        : 'Kişisel'

    let bucket = buckets.get(extracted.pattern)
    if (!bucket) {
      bucket = {
        rawPattern: extracted.pattern,
        suggestedMerchantName: extracted.label,
        groupCounts: {
          Kişisel: 0,
          İş: 0,
          Finansman: 0,
          Hariç: 0,
        },
        occurrenceCount: 0,
        totalAmount: 0,
        sampleDescription: baseText,
      }
      buckets.set(extracted.pattern, bucket)
    }

    bucket.occurrenceCount += 1
    bucket.totalAmount = Math.round((bucket.totalAmount + Math.abs(Number(tx.amount || 0))) * 100) / 100
    bucket.groupCounts[group] += 1
  }

  return Array.from(buckets.values())
    .filter((b) => b.occurrenceCount >= minOccurrences)
    .map((b) => {
      const topGroup = (Object.entries(b.groupCounts).sort((a, c) => c[1] - a[1])[0]?.[0] ||
        'Kişisel') as SuggestedAnalysisGroup
      return {
        rawPattern: b.rawPattern,
        suggestedMerchantName: b.suggestedMerchantName,
        suggestedGroup: topGroup,
        occurrenceCount: b.occurrenceCount,
        totalAmount: b.totalAmount,
        sampleDescription: b.sampleDescription,
      }
    })
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount || b.totalAmount - a.totalAmount)
    .slice(0, maxSuggestions)
}
