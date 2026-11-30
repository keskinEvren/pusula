import { round2 } from '@/lib/finance-engine'

export const SPENDING_CATEGORIES = [
  'Süpermarket & Market',
  'Yeme & İçme',
  'Online Abonelik & SaaS',
  'Online Alışveriş & Perakende',
  'Giyim & Aksesuar',
  'Ulaşım & Akaryakıt',
  'Fatura & İletişim',
  'Sağlık & Spor',
  'Eğitim & Sınav',
  'Eğlence & Seyahat',
  'Ev & Kira / Aidat',
  'Finansman & Vergi',
  'Diğer',
] as const

export type SpendingCategory = (typeof SPENDING_CATEGORIES)[number]

export const SPENDING_CATEGORY_STYLES: Record<SpendingCategory, string> = {
  'Süpermarket & Market': 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  'Yeme & İçme': 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  'Online Abonelik & SaaS': 'border-primary/30 bg-primary/10 text-primary',
  'Online Alışveriş & Perakende': 'border-violet-500/30 bg-violet-500/10 text-violet-400',
  'Giyim & Aksesuar': 'border-pink-500/30 bg-pink-500/10 text-pink-400',
  'Ulaşım & Akaryakıt': 'border-sky-500/30 bg-sky-500/10 text-sky-400',
  'Fatura & İletişim': 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400',
  'Sağlık & Spor': 'border-rose-500/30 bg-rose-500/10 text-rose-400',
  'Eğitim & Sınav': 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400',
  'Eğlence & Seyahat': 'border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-400',
  'Ev & Kira / Aidat': 'border-teal-500/30 bg-teal-500/10 text-teal-400',
  'Finansman & Vergi': 'border-orange-500/30 bg-orange-500/10 text-orange-400',
  Diğer: 'border-border bg-muted/40 text-muted-foreground',
}

const VALID_CATEGORY_SET = new Set<string>(SPENDING_CATEGORIES)

export function normalizeSpendingCategory(value: string | null | undefined): SpendingCategory | null {
  if (!value) return null
  const trimmed = value.trim()
  if (VALID_CATEGORY_SET.has(trimmed)) {
    return trimmed as SpendingCategory
  }
  return null
}

/**
 * Ödeme aracısı ön eklerini, taksit ibarelerini, şehir/ülke eklerini ve
 * ekstre tarih ön eklerini temizleyerek aynı işyerinin tüm harcamalarını tek anahtarda toplar.
 */
export function normalizeMerchantKey(
  description?: string | null,
  merchant?: string | null
): string {
  const raw = (merchant && merchant.trim()) || (description && description.trim()) || ''
  if (!raw) return ''

  let cleaned = raw
    // Başta ekstre işlem tarihi: "20/09 MAVİ JEANS..." veya "06/07 IYZICO/..."
    .replace(/^\d{2}\/\d{2}(?:\/\d{2,4})?\s+/i, '')
    // Başta "Sonradan Taksit "
    .replace(/^SONRADAN\s+TAKS[İI]T\s+/i, '')
    // Ödeme aracısı ön ekleri
    .replace(/^(?:IYZICO|İYZİCO)\/(?:DL\s+)?/i, '')
    .replace(/^(?:PARAM|PAYTR|YEMEKPAY|NKOLAY|MOKA|SIPAY|SİPAY)\//i, '')
    .replace(/^(?:HEPS[İI]PAY)\s*\/\s*(?:HEPS[İI]PAY\s+)?/i, '')
    .replace(/^(?:ÖDEAL|ODEAL|DEAL)\/\//i, '')
    .replace(/\/GPAY\.COM\.TR/i, '')
    .replace(/\/\/MASTERPASS\s*\d*/i, '')
    // Sonda taksit ve tutar ekleri
    .replace(/\s+\d+\.\s*TAKS[İI]T\b.*$/i, '')
    .replace(/\s+\d+\.TAK\b.*$/i, '')
    .replace(/\s+\d[\d.,]*\s*TL\s+[İI]ŞLEM[İI]N\s+\d+\/\d+\s+TAKS[İI]D[İI].*$/i, '')
    .replace(/\(\d+\/\d+\)/g, '')
    .replace(/\([^)]*TL[^)]*\)/gi, '')
    // Tekrarlı İİİSTANBUL / şehir ve ülke sonekleri (JS \b non-ASCII İ harfinde çalışmadığı için boşluk sınırı kullanılır)
    .replace(/(?:^|\s)(?:[İI]+STANBUL|ANKARA|[İI]ZM[İI]R)(?=$|\s)/gi, ' ')
    .replace(/\s+TR\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleaned) cleaned = raw.trim()
  return cleaned.toLocaleUpperCase('tr-TR')
}

export function formatMerchantDisplayName(normalizedKey: string): string {
  if (!normalizedKey) return 'Bilinmeyen İşyeri'
  return normalizedKey
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0) + word.slice(1).toLocaleLowerCase('tr-TR'))
    .join(' ')
}

export function isSpendingTransaction(tx: {
  type?: string | null
  analysis_group?: string | null
}): boolean {
  if (!tx) return false
  if (
    tx.type === 'Kart Ödemesi' ||
    tx.type === 'Transfer' ||
    tx.type === 'Gelir' ||
    tx.type === 'Tahsilat' ||
    tx.type === 'Borç Ödemesi'
  ) {
    return false
  }
  if (tx.analysis_group === 'Hariç' || tx.analysis_group === 'Gelir') {
    return false
  }
  return true
}

export interface SpendingMatrixRow {
  category: SpendingCategory
  byMonth: Record<string, number>
  total: number
  average: number
  lastMonthAmount: number
  lastMonthSharePct: number
  prevMonthDeltaPct: number | null
}

export interface MonthlySpendingMatrixResult {
  months: string[] // YYYY-MM ascending (oldest -> latest)
  rows: SpendingMatrixRow[]
  totalsByMonth: Record<string, number>
  grandTotal: number
  averageMonthlyTotal: number
  uncategorizedCount: number
  totalTransactionsCount: number
}

export interface SpendingMatrixTransactionInput {
  id?: string
  date: string
  type?: string | null
  amount: number | null | undefined
  analysis_group?: string | null
  category?: string | null
  card_id?: string | null
  account_id?: string | null
}

export interface SpendingMatrixOptions {
  months?: number
  referenceDate?: string | Date
  sourceFilter?: 'all' | 'cards' | 'accounts' | string // card_id or account_id
  groupFilter?: 'all' | 'Kişisel' | 'İş' | 'Finansman'
}

function buildMonthWindow(monthsCount: number, referenceDate?: string | Date): string[] {
  const safeMonths = Math.min(24, Math.max(1, Math.floor(monthsCount)))
  let refYear: number
  let refMonth: number // 0-indexed

  if (typeof referenceDate === 'string' && /^\d{4}-\d{2}/.test(referenceDate)) {
    const [y, m] = referenceDate.slice(0, 7).split('-').map(Number)
    refYear = y
    refMonth = m - 1
  } else {
    const d = referenceDate instanceof Date ? referenceDate : new Date()
    refYear = d.getFullYear()
    refMonth = d.getMonth()
  }

  const result: string[] = []
  for (let i = safeMonths - 1; i >= 0; i--) {
    const dt = new Date(refYear, refMonth - i, 1)
    result.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`)
  }
  return result
}

export function buildMonthlySpendingMatrix(
  transactions: SpendingMatrixTransactionInput[],
  options: SpendingMatrixOptions = {}
): MonthlySpendingMatrixResult {
  const months = buildMonthWindow(options.months ?? 6, options.referenceDate)
  const monthSet = new Set(months)
  const sourceFilter = options.sourceFilter || 'all'
  const groupFilter = options.groupFilter || 'all'

  const cellMap = new Map<SpendingCategory, Record<string, number>>()
  for (const cat of SPENDING_CATEGORIES) {
    const init: Record<string, number> = {}
    for (const m of months) init[m] = 0
    cellMap.set(cat, init)
  }

  const totalsByMonth: Record<string, number> = {}
  for (const m of months) totalsByMonth[m] = 0

  let uncategorizedCount = 0
  let totalTransactionsCount = 0

  for (const tx of transactions || []) {
    if (!isSpendingTransaction(tx)) continue

    if (sourceFilter === 'cards' && !tx.card_id) continue
    if (sourceFilter === 'accounts' && !tx.account_id) continue
    if (
      sourceFilter !== 'all' &&
      sourceFilter !== 'cards' &&
      sourceFilter !== 'accounts' &&
      tx.card_id !== sourceFilter &&
      tx.account_id !== sourceFilter
    ) {
      continue
    }

    if (groupFilter !== 'all' && tx.analysis_group !== groupFilter) continue

    const monthKey = (tx.date || '').slice(0, 7)
    if (!monthSet.has(monthKey)) continue

    const rawAmount = Number(tx.amount || 0)
    if (!Number.isFinite(rawAmount) || rawAmount === 0) continue

    const isRefund = tx.type === 'İade' || rawAmount < 0
    const signed = isRefund ? -Math.abs(rawAmount) : Math.abs(rawAmount)

    const resolvedCategory = normalizeSpendingCategory(tx.category) || 'Diğer'
    if (!tx.category || resolvedCategory === 'Diğer') {
      uncategorizedCount++
    }
    totalTransactionsCount++

    const row = cellMap.get(resolvedCategory)!
    row[monthKey] = round2((row[monthKey] || 0) + signed)
  }

  // Satır & sütun toplamları (negatif iade fazlasını 0'a clamp etmeden net ama toplamda tutarlı)
  for (const m of months) {
    let monthSum = 0
    for (const cat of SPENDING_CATEGORIES) {
      const row = cellMap.get(cat)!
      row[m] = round2(row[m] || 0)
      monthSum += row[m]
    }
    totalsByMonth[m] = round2(monthSum)
  }

  const lastMonth = months[months.length - 1]
  const prevMonth = months.length >= 2 ? months[months.length - 2] : null
  const lastMonthTotal = totalsByMonth[lastMonth] || 0

  const rows: SpendingMatrixRow[] = SPENDING_CATEGORIES.map((category) => {
    const byMonth = cellMap.get(category)!
    const total = round2(months.reduce((sum, m) => sum + (byMonth[m] || 0), 0))
    const average = round2(total / months.length)
    const lastMonthAmount = round2(byMonth[lastMonth] || 0)
    const prevAmount = prevMonth ? round2(byMonth[prevMonth] || 0) : 0

    const lastMonthSharePct =
      lastMonthTotal > 0 ? round2((lastMonthAmount / lastMonthTotal) * 100) : 0
    const prevMonthDeltaPct =
      prevMonth && prevAmount > 0
        ? round2(((lastMonthAmount - prevAmount) / prevAmount) * 100)
        : null

    return {
      category,
      byMonth,
      total,
      average,
      lastMonthAmount,
      lastMonthSharePct,
      prevMonthDeltaPct,
    }
  })

  // Harcaması olan kategorileri üstte tut (Diğer ve Finansman & Vergi dahil, 0 olanlar en altta)
  rows.sort((a, b) => {
    if (a.total === 0 && b.total !== 0) return 1
    if (b.total === 0 && a.total !== 0) return -1
    return b.total - a.total
  })

  const grandTotal = round2(months.reduce((sum, m) => sum + (totalsByMonth[m] || 0), 0))
  const averageMonthlyTotal = round2(grandTotal / months.length)

  return {
    months,
    rows,
    totalsByMonth,
    grandTotal,
    averageMonthlyTotal,
    uncategorizedCount,
    totalTransactionsCount,
  }
}

export interface UncategorizedMerchantGroup {
  key: string
  displayName: string
  count: number
  totalAmount: number
  sampleDescription: string
  transactionIds: string[]
  analysisGroup: 'Kişisel' | 'İş' | 'Finansman'
}

export function groupUncategorizedMerchants(
  transactions: Array<{
    id: string
    type?: string | null
    amount: number | null | undefined
    analysis_group?: string | null
    category?: string | null
    description?: string | null
    merchant?: string | null
  }>
): UncategorizedMerchantGroup[] {
  const map = new Map<string, UncategorizedMerchantGroup>()

  for (const tx of transactions || []) {
    if (!isSpendingTransaction(tx)) continue
    const cat = normalizeSpendingCategory(tx.category)
    if (cat && cat !== 'Diğer') continue

    const key = normalizeMerchantKey(tx.description, tx.merchant)
    if (!key) continue

    const absAmount = Math.abs(Number(tx.amount || 0))
    const groupVal: 'Kişisel' | 'İş' | 'Finansman' =
      tx.analysis_group === 'İş' || tx.analysis_group === 'Finansman'
        ? tx.analysis_group
        : 'Kişisel'

    let existing = map.get(key)
    if (!existing) {
      existing = {
        key,
        displayName: formatMerchantDisplayName(key),
        count: 0,
        totalAmount: 0,
        sampleDescription: (tx.description || tx.merchant || '').trim(),
        transactionIds: [],
        analysisGroup: groupVal,
      }
      map.set(key, existing)
    }

    existing.count += 1
    existing.totalAmount = round2(existing.totalAmount + absAmount)
    existing.transactionIds.push(tx.id)
  }

  return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount)
}
