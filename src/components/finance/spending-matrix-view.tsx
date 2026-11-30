'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Sparkles,
  Grid3X3,
  AlertCircle,
  Check,
  Loader2,
  BookmarkPlus,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { isMissingRelationError } from '@/lib/supabase/mutation'
import { matchMerchant } from '@/lib/parser/merchant-matcher'
import {
  SPENDING_CATEGORIES,
  SPENDING_CATEGORY_STYLES,
  buildMonthlySpendingMatrix,
  groupUncategorizedMerchants,
  isSpendingTransaction,
  normalizeMerchantKey,
  normalizeSpendingCategory,
  type SpendingCategory,
  type UncategorizedMerchantGroup,
} from '@/lib/spending-categories'
import { formatCurrency, formatDate, formatMonthYear, cn } from '@/lib/utils'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/select'
import { Modal } from '@/components/ui/modal'
import { useToast } from '@/lib/toast-context'
import type { Account, CreditCard, MerchantMapping, Transaction } from '@/types/database'

interface SpendingMatrixViewProps {
  initialCardId?: string | null
  cards: CreditCard[]
  accounts: Account[]
  onTransactionsMutated?: () => void
}

function formatShortMonthHeader(ym: string): string {
  try {
    const [y, m] = ym.split('-').map(Number)
    return new Intl.DateTimeFormat('tr-TR', { month: 'short', year: '2-digit' }).format(
      new Date(y, m - 1, 1)
    )
  } catch {
    return ym
  }
}

export function SpendingMatrixView({
  initialCardId,
  cards,
  accounts,
  onTransactionsMutated,
}: SpendingMatrixViewProps) {
  const { toast } = useToast()
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [mappings, setMappings] = useState<MerchantMapping[]>([])
  const [loading, setLoading] = useState(true)
  const [schemaMissing, setSchemaMissing] = useState(false)

  const [monthsCount, setMonthsCount] = useState<6 | 12>(6)
  const [sourceFilter, setSourceFilter] = useState<string>(initialCardId || 'cards')
  const [groupFilter, setGroupFilter] = useState<'all' | 'Kişisel' | 'İş'>('all')

  const [autoClassifying, setAutoClassifying] = useState(false)
  const [groupSelections, setGroupSelections] = useState<Record<string, SpendingCategory>>({})
  const [savingGroupKey, setSavingGroupKey] = useState<string | null>(null)
  const [showAllUncategorized, setShowAllUncategorized] = useState(false)

  // Drill-down modal state
  const [drillCell, setDrillCell] = useState<{
    category: SpendingCategory
    month: string
  } | null>(null)
  const [busyTxId, setBusyTxId] = useState<string | null>(null)

  useEffect(() => {
    if (initialCardId) {
      setSourceFilter(initialCardId)
    }
  }, [initialCardId])

  const loadMatrixData = useCallback(async () => {
    setLoading(true)
    try {
      const supabase = createClient()
      const now = new Date()
      const start = new Date(now.getFullYear(), now.getMonth() - 11, 1)
      const startYmd = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`

      const [{ data: txData, error: txErr }, { data: mapData, error: mapErr }] = await Promise.all([
        supabase
          .from('transactions')
          .select('*')
          .gte('date', startYmd)
          .order('date', { ascending: false })
          .limit(3000),
        supabase.from('merchant_mappings').select('*').order('created_at', { ascending: false }),
      ])

      if (txErr) {
        if (txErr.message?.includes('category') && isMissingRelationError(txErr)) {
          setSchemaMissing(true)
        } else {
          throw txErr
        }
      }
      if (mapErr && mapErr.message?.includes('default_category')) {
        setSchemaMissing(true)
      }

      setTransactions((txData || []) as Transaction[])
      setMappings((mapData || []) as MerchantMapping[])
    } catch (err: any) {
      console.error('SpendingMatrix load error:', err)
      toast.error(err?.message || 'Harcama matrisi yüklenemedi.')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    loadMatrixData()
  }, [loadMatrixData])

  const matrix = useMemo(
    () =>
      buildMonthlySpendingMatrix(transactions, {
        months: monthsCount,
        sourceFilter,
        groupFilter,
      }),
    [transactions, monthsCount, sourceFilter, groupFilter]
  )

  const filteredSourceTransactions = useMemo(() => {
    const monthSet = new Set(matrix.months)
    return transactions.filter((tx) => {
      if (!isSpendingTransaction(tx)) return false
      if (!monthSet.has((tx.date || '').slice(0, 7))) return false
      if (sourceFilter === 'cards' && !tx.card_id) return false
      if (sourceFilter === 'accounts' && !tx.account_id) return false
      if (
        sourceFilter !== 'all' &&
        sourceFilter !== 'cards' &&
        sourceFilter !== 'accounts' &&
        tx.card_id !== sourceFilter &&
        tx.account_id !== sourceFilter
      ) {
        return false
      }
      if (groupFilter !== 'all' && tx.analysis_group !== groupFilter) return false
      return true
    })
  }, [transactions, matrix.months, sourceFilter, groupFilter])

  const uncategorizedGroups = useMemo(
    () => groupUncategorizedMerchants(filteredSourceTransactions),
    [filteredSourceTransactions]
  )

  const uncategorizedCandidatesCount = useMemo(
    () =>
      filteredSourceTransactions.filter((tx) => {
        if (normalizeSpendingCategory(tx.category) && tx.category !== 'Diğer') return false
        const match = matchMerchant(tx.description || tx.merchant || '', mappings)
        return Boolean(match.category)
      }).length,
    [filteredSourceTransactions, mappings]
  )

  const handleAutoClassifyExisting = async () => {
    setAutoClassifying(true)
    try {
      const supabase = createClient()
      const targets = filteredSourceTransactions.filter(
        (tx) => !normalizeSpendingCategory(tx.category) || tx.category === 'Diğer'
      )

      const groupedByCategory = new Map<SpendingCategory, string[]>()
      for (const tx of targets) {
        const match = matchMerchant(tx.description || tx.merchant || '', mappings)
        if (match.category && match.category !== 'Diğer') {
          const arr = groupedByCategory.get(match.category) || []
          arr.push(tx.id)
          groupedByCategory.set(match.category, arr)
        }
      }

      if (groupedByCategory.size === 0) {
        toast.info('Otomatik eşleşebilecek yeni harcama bulunamadı. Kalanları aşağıdan kurala bağlayabilirsiniz.')
        return
      }

      let updatedCount = 0
      for (const [category, ids] of groupedByCategory.entries()) {
        for (let i = 0; i < ids.length; i += 200) {
          const chunk = ids.slice(i, i + 200)
          const { error } = await supabase
            .from('transactions')
            .update({ category })
            .in('id', chunk)
          if (error) throw error
          updatedCount += chunk.length
        }
      }

      toast.success(`${updatedCount} hareket otomatik olarak kategorize edildi!`)
      await loadMatrixData()
      onTransactionsMutated?.()
    } catch (err: any) {
      if (err?.message?.includes('category')) {
        setSchemaMissing(true)
        toast.error('transactions.category sütunu eksik. Lütfen 043_transaction_categories.sql migrasyonunu çalıştırın.')
      } else {
        toast.error(err?.message || 'Otomatik sınıflandırma başarısız.')
      }
    } finally {
      setAutoClassifying(false)
    }
  }

  const upsertCategoryMappingRule = async (
    rawPattern: string,
    merchantName: string,
    defaultGroup: 'Kişisel' | 'İş' | 'Finansman',
    category: SpendingCategory
  ) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) throw new Error('Oturum bulunamadı.')

    const normalizedPattern = rawPattern.trim().toLocaleUpperCase('tr-TR')
    const existing = mappings.find(
      (m) => (m.raw_pattern || '').trim().toLocaleUpperCase('tr-TR') === normalizedPattern
    )

    if (existing) {
      const { error } = await supabase
        .from('merchant_mappings')
        .update({
          merchant_name: merchantName,
          default_category: category,
        })
        .eq('id', existing.id)
      if (error) throw error
    } else {
      const { error } = await supabase.from('merchant_mappings').insert({
        user_id: user.id,
        raw_pattern: normalizedPattern,
        merchant_name: merchantName,
        default_group: defaultGroup,
        default_category: category,
      })
      if (error) throw error
    }
  }

  const handleApplyGroupRule = async (group: UncategorizedMerchantGroup) => {
    const selectedCategory = groupSelections[group.key]
    if (!selectedCategory) {
      toast.warning('Lütfen önce bir kategori seçin.')
      return
    }

    setSavingGroupKey(group.key)
    try {
      const supabase = createClient()
      for (let i = 0; i < group.transactionIds.length; i += 200) {
        const chunk = group.transactionIds.slice(i, i + 200)
        const { error } = await supabase
          .from('transactions')
          .update({ category: selectedCategory, merchant: group.displayName })
          .in('id', chunk)
        if (error) throw error
      }

      await upsertCategoryMappingRule(
        group.key,
        group.displayName,
        group.analysisGroup,
        selectedCategory
      )

      toast.success(
        `"${group.displayName}" (${group.count} işlem) → ${selectedCategory} olarak kaydedildi ve kural eklendi.`
      )
      await loadMatrixData()
      onTransactionsMutated?.()
    } catch (err: any) {
      toast.error(err?.message || 'Kural uygulanamadı.')
    } finally {
      setSavingGroupKey(null)
    }
  }

  const handleUpdateSingleTxCategory = async (tx: Transaction, nextCategory: SpendingCategory) => {
    setBusyTxId(tx.id)
    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('transactions')
        .update({ category: nextCategory })
        .eq('id', tx.id)
      if (error) throw error

      setTransactions((prev) =>
        prev.map((item) => (item.id === tx.id ? { ...item, category: nextCategory } : item))
      )
      toast.success(`Kategori güncellendi: ${nextCategory}`)
      onTransactionsMutated?.()
    } catch (err: any) {
      toast.error(err?.message || 'Kategori güncellenemedi.')
    } finally {
      setBusyTxId(null)
    }
  }

  const handleSaveRuleFromTx = async (tx: Transaction, category: SpendingCategory) => {
    const key = normalizeMerchantKey(tx.description, tx.merchant)
    if (!key) return
    setBusyTxId(tx.id)
    try {
      const groupVal: 'Kişisel' | 'İş' | 'Finansman' =
        tx.analysis_group === 'İş' || tx.analysis_group === 'Finansman'
          ? tx.analysis_group
          : 'Kişisel'
      await upsertCategoryMappingRule(key, tx.merchant || key, groupVal, category)

      const matchingIds = transactions
        .filter((t) => normalizeMerchantKey(t.description, t.merchant) === key)
        .map((t) => t.id)

      if (matchingIds.length > 0) {
        const supabase = createClient()
        await supabase
          .from('transactions')
          .update({ category })
          .in('id', matchingIds)
      }

      toast.success(`"${key}" için kalıcı kural kaydedildi (${matchingIds.length} işlem güncellendi).`)
      await loadMatrixData()
      onTransactionsMutated?.()
    } catch (err: any) {
      toast.error(err?.message || 'Kural kaydedilemedi.')
    } finally {
      setBusyTxId(null)
    }
  }

  const drillTransactions = useMemo(() => {
    if (!drillCell) return []
    return filteredSourceTransactions.filter((tx) => {
      const m = (tx.date || '').slice(0, 7)
      const cat = normalizeSpendingCategory(tx.category) || 'Diğer'
      return m === drillCell.month && cat === drillCell.category
    })
  }, [drillCell, filteredSourceTransactions])

  const cardMap = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-16 rounded-xl bg-card/60 border border-border/40" />
        <div className="h-96 rounded-xl bg-card/60 border border-border/40" />
      </div>
    )
  }

  const visibleUncategorized = showAllUncategorized
    ? uncategorizedGroups
    : uncategorizedGroups.slice(0, 6)

  return (
    <div className="space-y-5">
      {schemaMissing && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-200 flex items-start gap-3">
          <AlertCircle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong>Veritabanı migrasyonu gerekli:</strong> Kategori kaydı için Supabase SQL Editor üzerinden{' '}
            <code className="px-1 py-0.5 rounded bg-black/30 font-mono">043_transaction_categories.sql</code>{' '}
            dosyasını çalıştırın.
          </div>
        </div>
      )}

      {/* Filter & Action Toolbar */}
      <Card className="border-border bg-card p-4 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
              {([6, 12] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMonthsCount(m)}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-semibold transition-colors',
                    monthsCount === m
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  Son {m} Ay
                </button>
              ))}
            </div>

            <Select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="text-xs font-semibold w-full sm:w-56"
              aria-label="Harcama Kaynağı"
            >
              <option value="cards">Sadece Kredi Kartları</option>
              <option value="all">Tüm Harcamalar (Kart + Banka)</option>
              <option value="accounts">Sadece Banka Hesapları</option>
              {cards.length > 0 && (
                <optgroup label="Tekil Kredi Kartları">
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.bank} - {c.card_name} {c.last_four ? `(${c.last_four})` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>

            <Select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value as 'all' | 'Kişisel' | 'İş')}
              className="text-xs w-full sm:w-36"
              aria-label="Grup Filtresi"
            >
              <option value="all">Tüm Gruplar</option>
              <option value="Kişisel">Kişisel</option>
              <option value="İş">İş (SaaS)</option>
            </Select>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="outline" className="text-xs font-mono">
              {matrix.months.length} Ay Toplamı: {formatCurrency(matrix.grandTotal)}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant={uncategorizedCandidatesCount > 0 ? 'default' : 'outline'}
              disabled={autoClassifying}
              onClick={handleAutoClassifyExisting}
              className="gap-1.5 text-xs font-semibold"
            >
              {autoClassifying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                Geçmişi Otomatik Sınıflandır
                {uncategorizedCandidatesCount > 0 ? ` (${uncategorizedCandidatesCount})` : ''}
              </span>
            </Button>
          </div>
        </div>
      </Card>

      {/* Uncategorized Merchants Quick-Clean Queue */}
      {uncategorizedGroups.length > 0 && (
        <Card className="border-amber-500/30 bg-amber-500/5 shadow-sm">
          <CardHeader className="pb-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-amber-400" />
                  <span>
                    Kategorisiz İşyerleri ({uncategorizedGroups.length} işyeri · {matrix.uncategorizedCount} işlem)
                  </span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Bir kez kategori seçip kural kaydettiğinizde benzer tüm geçmiş ve gelecek hareketler otomatik sınıflanır.
                </CardDescription>
              </div>
              {uncategorizedGroups.length > 6 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowAllUncategorized((v) => !v)}
                  className="text-xs h-7"
                >
                  {showAllUncategorized ? 'Daha Az Göster' : `Tümünü Göster (${uncategorizedGroups.length})`}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {visibleUncategorized.map((group) => {
              const selectedCat = groupSelections[group.key] || ''
              const isSaving = savingGroupKey === group.key
              return (
                <div
                  key={group.key}
                  className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 rounded-lg border border-border/60 bg-card/80 p-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-foreground">{group.displayName}</span>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {group.count} işlem
                      </Badge>
                      <span className="font-mono font-bold text-foreground">
                        {formatCurrency(group.totalAmount)}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                      Örnek: {group.sampleDescription}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Select
                      value={selectedCat}
                      onChange={(e) =>
                        setGroupSelections((prev) => ({
                          ...prev,
                          [group.key]: e.target.value as SpendingCategory,
                        }))
                      }
                      className="text-xs h-8 w-48"
                      aria-label={`${group.displayName} kategorisi`}
                    >
                      <option value="">Kategori seç...</option>
                      {SPENDING_CATEGORIES.filter((c) => c !== 'Diğer').map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isSaving || !selectedCat}
                      onClick={() => handleApplyGroupRule(group)}
                      className="h-8 text-xs gap-1 shrink-0"
                    >
                      {isSaving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      <span>Uygula &amp; Kural Kaydet</span>
                    </Button>
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}

      {/* Monthly Category × Month Matrix Table */}
      <Card className="border-border bg-card shadow-sm overflow-hidden">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Grid3X3 className="h-4 w-4 text-primary" />
                <span>Aylık Harcama Matrisi</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Herhangi bir hücreye tıklayarak o ay ve kategorideki işlemleri görüntüleyip düzenleyebilirsiniz.
              </CardDescription>
            </div>
            <div className="text-xs text-muted-foreground font-mono">
              Aylık Ort: <strong className="text-foreground">{formatCurrency(matrix.averageMonthlyTotal)}</strong>
            </div>
          </div>
        </CardHeader>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 border-b border-border uppercase font-semibold text-muted-foreground">
              <tr>
                <th scope="col" className="p-3 sticky left-0 bg-muted/60 backdrop-blur-sm min-w-[190px]">
                  Kategori
                </th>
                {matrix.months.map((m) => (
                  <th key={m} scope="col" className="p-3 text-right whitespace-nowrap font-mono">
                    {formatShortMonthHeader(m)}
                  </th>
                ))}
                <th scope="col" className="p-3 text-right whitespace-nowrap">
                  Ort.
                </th>
                <th scope="col" className="p-3 text-right whitespace-nowrap">
                  Toplam
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-border/40">
              {matrix.rows.map((row) => (
                <tr key={row.category} className="hover:bg-muted/20 transition-colors">
                  <td className="p-3 sticky left-0 bg-card/95 backdrop-blur-sm">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
                        SPENDING_CATEGORY_STYLES[row.category]
                      )}
                    >
                      {row.category}
                    </span>
                  </td>

                  {matrix.months.map((m) => {
                    const val = row.byMonth[m] || 0
                    return (
                      <td key={m} className="p-2 text-right font-mono whitespace-nowrap">
                        {val !== 0 ? (
                          <button
                            type="button"
                            onClick={() => setDrillCell({ category: row.category, month: m })}
                            className="px-2 py-1 rounded-md hover:bg-primary/15 hover:text-primary transition-colors text-foreground font-medium tabular-nums"
                            title={`${row.category} (${formatMonthYear(m)}) işlemlerini gör`}
                          >
                            {formatCurrency(val)}
                          </button>
                        ) : (
                          <span className="text-muted-foreground/35 px-2">—</span>
                        )}
                      </td>
                    )
                  })}

                  <td className="p-3 text-right font-mono text-muted-foreground whitespace-nowrap tabular-nums">
                    {row.average !== 0 ? formatCurrency(row.average) : '—'}
                  </td>
                  <td className="p-3 text-right font-mono font-bold text-foreground whitespace-nowrap tabular-nums">
                    {row.total !== 0 ? formatCurrency(row.total) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>

            <tfoot className="bg-muted/40 border-t-2 border-border font-mono font-bold">
              <tr>
                <td className="p-3 font-sans uppercase text-muted-foreground sticky left-0 bg-muted/60">
                  Aylık Toplam
                </td>
                {matrix.months.map((m) => (
                  <td key={m} className="p-3 text-right text-foreground whitespace-nowrap tabular-nums">
                    {formatCurrency(matrix.totalsByMonth[m] || 0)}
                  </td>
                ))}
                <td className="p-3 text-right text-primary whitespace-nowrap tabular-nums">
                  {formatCurrency(matrix.averageMonthlyTotal)}
                </td>
                <td className="p-3 text-right text-primary whitespace-nowrap tabular-nums">
                  {formatCurrency(matrix.grandTotal)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Cell Drill-Down Modal */}
      <Modal
        isOpen={!!drillCell}
        onClose={() => setDrillCell(null)}
        title={
          drillCell
            ? `${drillCell.category} • ${formatMonthYear(drillCell.month)}`
            : ''
        }
        description={`${drillTransactions.length} hareket listeleniyor. Satır içinden kategori değiştirip kurala bağlayabilirsiniz.`}
        size="xl"
      >
        <div className="space-y-2.5 max-h-[65vh] overflow-y-auto pr-1">
          {drillTransactions.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">
              Bu hücrede hareket bulunamadı.
            </p>
          ) : (
            drillTransactions.map((tx) => {
              const currentCat = normalizeSpendingCategory(tx.category) || 'Diğer'
              const card = tx.card_id ? cardMap.get(tx.card_id) : undefined
              const account = tx.account_id ? accountMap.get(tx.account_id) : undefined
              const sourceLabel = card
                ? `${card.bank} ${card.card_name}`
                : account
                ? account.name
                : tx.account_or_card || '—'
              const isBusy = busyTxId === tx.id

              return (
                <div
                  key={tx.id}
                  className="rounded-lg border border-border/60 bg-muted/20 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-muted-foreground">{formatDate(tx.date)}</span>
                      <span className="font-semibold text-foreground">{tx.merchant || tx.description}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {sourceLabel}
                      </Badge>
                    </div>
                    {tx.description && tx.description !== tx.merchant && (
                      <p className="text-[11px] text-muted-foreground truncate">{tx.description}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <span className="font-mono font-bold text-foreground">
                      {tx.type === 'İade' ? '+' : '−'}
                      {formatCurrency(Math.abs(Number(tx.amount || 0)))}
                    </span>
                    <Select
                      value={currentCat}
                      disabled={isBusy}
                      onChange={(e) =>
                        handleUpdateSingleTxCategory(tx, e.target.value as SpendingCategory)
                      }
                      className="text-xs h-8 w-44"
                      aria-label="İşlem kategorisi"
                    >
                      {SPENDING_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => handleSaveRuleFromTx(tx, currentCat)}
                      className="h-8 px-2 text-[11px] gap-1"
                      title="Bu işyeri için kalıcı kural kaydet ve benzer tüm işlemleri güncelle"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      Kural
                    </Button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </Modal>
    </div>
  )
}
