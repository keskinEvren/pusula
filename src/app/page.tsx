'use client'

import { useEffect, useState, useMemo } from 'react'
import Link from 'next/link'
import {
  Wallet,
  CreditCard,
  Building2,
  HandCoins,
  TrendingUp,
  AlertTriangle,
  Receipt,
  Plus,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  Zap,
  Layers,
  ArrowUpRight,
  ArrowDownLeft,
  Banknote,
  Moon,
  CalendarClock,
  Sun,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { PageHeader } from '@/components/layout/page-header'
import { DashboardRoutineStrip } from '@/components/routines/dashboard-routine-strip'
import { EveningCheckinModal } from '@/components/modals/evening-checkin-modal'

import {
  calculateNetWorth,
  calculateScopedNetWorth,
  convertDebtAmountToTry,
  matchesEntityScope,
  matchesTransactionScope,
  projectSixMonthCashLoad,
  calculateIncomeMetrics,
  calculateSubscriptionEquivalent,
  calculateSpendingBreakdown,
  calculateMonthlyBudgetBalance,
  calculate30DayCashflowRadar,
  detectStaleCardStatements,
  round2,
  type EntityScope,
  type EntityScopeFilter,
} from '@/lib/finance-engine'
import { EntityScopeFilterControl } from '@/components/ui/entity-scope-badge'
import { formatCurrency, formatDate, cn } from '@/lib/utils'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import type {
  Account,
  CreditCard as CardType,
  Debt,
  DebtInstallment,
  Transaction,
  Subscription,
  Project,
  Investment,
  Income,
} from '@/types/database'

export default function DashboardPage() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [cards, setCards] = useState<CardType[]>([])
  const [debts, setDebts] = useState<Debt[]>([])
  const [debtInstallments, setDebtInstallments] = useState<DebtInstallment[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [investments, setInvestments] = useState<Investment[]>([])
  const [incomes, setIncomes] = useState<Income[]>([])
  const [cardTxActivity, setCardTxActivity] = useState<Array<{ card_id: string | null; date: string | null }>>([])
  const [cardStatementActivity, setCardStatementActivity] = useState<
    Array<{ card_id: string | null; statement_date?: string | null; created_at?: string | null }>
  >([])
  const [marketRates, setMarketRates] = useState<Record<string, number>>({ USD: 35.0, EUR: 38.0 })
  const [scopeFilter, setScopeFilter] = useState<EntityScopeFilter>('all')
  const [loading, setLoading] = useState(true)
  const [isEveningCheckinOpen, setIsEveningCheckinOpen] = useState(false)

  useEffect(() => {
    async function loadDashboardData() {
      try {
        const supabase = createClient()
        const now = new Date()
        const startOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
        const [
          { data: accs },
          { data: crds },
          { data: dbts },
          { data: txs },
          { data: subs },
          { data: prjs },
          invsRes,
          incsRes,
          instsRes,
          cardTxRes,
          cardStatementsRes,
          statementImportsRes,
        ] = await Promise.all([
          supabase.from('accounts').select('*'),
          supabase.from('credit_cards').select('*'),
          supabase.from('debts').select('*').eq('status', 'Açık'),
          supabase.from('transactions').select('*').gte('date', startOfMonth).order('date', { ascending: false }),
          supabase.from('subscriptions').select('*').eq('status', 'Aktif'),
          supabase.from('projects').select('*'),
          supabase.from('investments').select('*'),
          supabase.from('incomes').select('*'),
          supabase.from('debt_installments').select('*').eq('status', 'Bekliyor'),
          supabase
            .from('transactions')
            .select('card_id, date')
            .not('card_id', 'is', null)
            .order('date', { ascending: false })
            .limit(1000),
          supabase.from('card_statements').select('card_id, statement_date, created_at'),
          supabase
            .from('statement_imports')
            .select('card_id, statement_date, created_at, status')
            .not('card_id', 'is', null),
        ])

        if (accs) setAccounts(accs)
        if (crds) setCards(crds)
        if (dbts) setDebts(dbts)
        if (txs) setTransactions(txs)
        if (subs) setSubscriptions(subs)
        if (prjs) setProjects(prjs)
        if (instsRes?.data) setDebtInstallments(instsRes.data)
        if (invsRes?.data) setInvestments(invsRes.data)
        if (incsRes?.data) setIncomes(incsRes.data)
        if (cardTxRes?.data) setCardTxActivity(cardTxRes.data)
        const validImports = (statementImportsRes?.data || []).filter(
          (imp) => imp.status !== 'ROLLED_BACK' && imp.status !== 'FAILED'
        )
        setCardStatementActivity([...(cardStatementsRes?.data || []), ...validImports])
      } catch (err) {
        console.error('Error loading dashboard:', err)
      } finally {
        setLoading(false)
      }
    }

    loadDashboardData()
    fetch('/api/market-prices')
      .then((res) => res.json())
      .then((data) => {
        if (data?.baseRates && typeof data.baseRates === 'object') {
          setMarketRates((prev) => ({ ...prev, ...data.baseRates }))
        }
      })
      .catch(() => {})

    const handleRefresh = () => {
      loadDashboardData()
      fetch('/api/market-prices')
        .then((res) => res.json())
        .then((data) => {
          if (data?.baseRates && typeof data.baseRates === 'object') {
            setMarketRates((prev) => ({ ...prev, ...data.baseRates }))
          }
        })
        .catch(() => {})
    }
    window.addEventListener('pusula:transaction-created', handleRefresh)
    window.addEventListener('pusula:incomes-changed', handleRefresh)
    return () => {
      window.removeEventListener('pusula:transaction-created', handleRefresh)
      window.removeEventListener('pusula:incomes-changed', handleRefresh)
    }
  }, [])

  // 0. Scope Partitioning (Kişisel / Startup / Ortak)
  const hasSharedScope = useMemo(
    () =>
      accounts.some((a) => a.entity_scope === 'shared') ||
      cards.some((c) => c.entity_scope === 'shared') ||
      debts.some((d) => d.entity_scope === 'shared') ||
      investments.some((i) => i.entity_scope === 'shared') ||
      incomes.some((inc) => inc.entity_scope === 'shared') ||
      subscriptions.some((s) => s.entity_scope === 'shared'),
    [accounts, cards, debts, investments, incomes, subscriptions]
  )

  const hasNonPersonalScope = useMemo(
    () =>
      accounts.some((a) => a.entity_scope && a.entity_scope !== 'personal') ||
      cards.some((c) => c.entity_scope && c.entity_scope !== 'personal') ||
      debts.some((d) => d.entity_scope && d.entity_scope !== 'personal') ||
      investments.some((i) => i.entity_scope && i.entity_scope !== 'personal') ||
      incomes.some((inc) => inc.entity_scope && inc.entity_scope !== 'personal') ||
      subscriptions.some((s) => s.entity_scope && s.entity_scope !== 'personal'),
    [accounts, cards, debts, investments, incomes, subscriptions]
  )

  const scopedAccounts = useMemo(
    () => accounts.filter((a) => matchesEntityScope(a.entity_scope, scopeFilter)),
    [accounts, scopeFilter]
  )
  const scopedCards = useMemo(
    () => cards.filter((c) => matchesEntityScope(c.entity_scope, scopeFilter)),
    [cards, scopeFilter]
  )
  const scopedDebts = useMemo(
    () => debts.filter((d) => matchesEntityScope(d.entity_scope, scopeFilter)),
    [debts, scopeFilter]
  )
  const scopedDebtInstallments = useMemo(() => {
    const scopedDebtIds = new Set(scopedDebts.map((d) => d.id))
    return debtInstallments.filter((inst) => scopedDebtIds.has(inst.debt_id))
  }, [debtInstallments, scopedDebts])
  const scopedInvestments = useMemo(
    () => investments.filter((inv) => matchesEntityScope(inv.entity_scope, scopeFilter)),
    [investments, scopeFilter]
  )
  const scopedIncomes = useMemo(
    () => incomes.filter((inc) => matchesEntityScope(inc.entity_scope, scopeFilter)),
    [incomes, scopeFilter]
  )
  const scopedSubscriptions = useMemo(
    () => subscriptions.filter((s) => matchesEntityScope(s.entity_scope, scopeFilter)),
    [subscriptions, scopeFilter]
  )

  const accountScopeMap = useMemo(
    () => new Map<string, EntityScope>(accounts.map((a) => [a.id, a.entity_scope || 'personal'])),
    [accounts]
  )
  const cardScopeMap = useMemo(
    () => new Map<string, EntityScope>(cards.map((c) => [c.id, c.entity_scope || 'personal'])),
    [cards]
  )
  const scopedTransactions = useMemo(
    () =>
      transactions.filter((t) =>
        matchesTransactionScope(t, scopeFilter, accountScopeMap, cardScopeMap)
      ),
    [transactions, scopeFilter, accountScopeMap, cardScopeMap]
  )
  const scopedCardTxActivity = useMemo(() => {
    const allowedCardIds = new Set(scopedCards.map((c) => c.id))
    return cardTxActivity.filter((tx) => tx.card_id && allowedCardIds.has(tx.card_id))
  }, [cardTxActivity, scopedCards])
  const scopedCardStatementActivity = useMemo(() => {
    const allowedCardIds = new Set(scopedCards.map((c) => c.id))
    return cardStatementActivity.filter((st) => st.card_id && allowedCardIds.has(st.card_id))
  }, [cardStatementActivity, scopedCards])

  const scopedNetWorthSummary = useMemo(
    () => calculateScopedNetWorth(accounts, debts, cards, investments, marketRates),
    [accounts, debts, cards, investments, marketRates]
  )

  // 1. Calculations via Pure Financial Engine
  const { totalCash, totalReceivables, totalInvestments, totalCardDebt, totalOtherDebt, totalDebt, netWorth } =
    useMemo(
      () => calculateNetWorth(scopedAccounts, scopedDebts, scopedCards, scopedInvestments, marketRates),
      [scopedAccounts, scopedDebts, scopedCards, scopedInvestments, marketRates]
    )

  // 2. Active Subscriptions & 6-Month Combined Projection (Read-Only)
  const activeSubs = useMemo(
    () => scopedSubscriptions.filter((s) => s.status === 'Aktif' && s.decision !== 'İptal Et'),
    [scopedSubscriptions]
  )

  // Strictly filter installments to debt obligations ('Borç') and convert non-TRY amounts to TRY via marketRates
  const pendingDebtInstallments = useMemo(() => {
    const debtMap = new Map(scopedDebts.map((d) => [d.id, d]))
    return scopedDebtInstallments
      .filter((inst) => debtMap.get(inst.debt_id)?.type === 'Borç')
      .map((inst) => ({
        ...inst,
        amount: convertDebtAmountToTry(inst.amount, debtMap.get(inst.debt_id)?.currency, marketRates),
      }))
  }, [scopedDebtInstallments, scopedDebts, marketRates])

  const cashForecast = useMemo(
    () => projectSixMonthCashLoad(activeSubs, pendingDebtInstallments, 6, marketRates),
    [activeSubs, pendingDebtInstallments, marketRates]
  )

  // 3. Monthly Income & Budget Balance (Clean Separation & Double-Counting Guard)
  const incomeMetrics = useMemo(() => calculateIncomeMetrics(scopedIncomes, marketRates), [scopedIncomes, marketRates])

  // Declared recurring subscriptions load
  const fixedMonthlyExpenses = useMemo(() => {
    return round2(
      activeSubs.reduce((sum, s) => {
        const cur = (s.currency || 'TRY').toUpperCase()
        const rate = marketRates[cur] || 1
        const eq = calculateSubscriptionEquivalent(s.amount, s.period, cur, rate)
        return sum + eq.monthly
      }, 0)
    )
  }, [activeSubs, marketRates])

  // Current month's pending debt installments load
  const currentMonthDebtLoad = useMemo(() => {
    const now = new Date()
    const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    return round2(
      pendingDebtInstallments
        .filter((inst) => (inst.due_date || '').startsWith(currentYM))
        .reduce((sum, inst) => sum + Number(inst.amount || 0), 0)
    )
  }, [pendingDebtInstallments])

  // Total fixed monthly commitments (Subscriptions + Scheduled Debt Installments)
  const totalFixedCommitments = useMemo(
    () => round2(fixedMonthlyExpenses + currentMonthDebtLoad),
    [fixedMonthlyExpenses, currentMonthDebtLoad]
  )

  // Transactions belonging to current month, excluding already declared subscriptions and debt payments to prevent double-counting
  const currentMonthConsumption = useMemo(() => {
    const now = new Date()
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const activeSubNames = new Set(activeSubs.map((s) => s.service.trim().toLowerCase()))

    const monthTxs = scopedTransactions.filter((t) => {
      if (!(t.date || '').startsWith(ym)) return false
      // Exclude debt payments (already tracked under debts / debt_installments)
      if (t.type === 'Borç Ödemesi') return false
      // Exclude explicit recurring charges
      if (t.recurrence) return false
      // Exclude transactions matching active subscription services
      const merch = (t.merchant || '').trim().toLowerCase()
      const desc = (t.description || '').trim().toLowerCase()
      if (activeSubNames.has(merch) || activeSubNames.has(desc)) return false
      return true
    })

    return calculateSpendingBreakdown(monthTxs).totalConsumption
  }, [scopedTransactions, activeSubs])

  // If card debt is used as fallback, deduct card-billed subscriptions so they aren't double-counted
  const cardSubsEquivalent = useMemo(() => {
    return round2(
      activeSubs
        .filter((s) => s.payment_method?.toLowerCase().includes('kart'))
        .reduce((sum, s) => {
          const cur = (s.currency || 'TRY').toUpperCase()
          const rate = marketRates[cur] || 1
          return sum + calculateSubscriptionEquivalent(s.amount, s.period, cur, rate).monthly
        }, 0)
    )
  }, [activeSubs, marketRates])

  const adjustedCardDebt = useMemo(
    () => round2(Math.max(0, totalCardDebt - cardSubsEquivalent)),
    [totalCardDebt, cardSubsEquivalent]
  )

  // Güncel harcama / kart yükü: Bu ay harcama kaydı varsa onu, yoksa net değişken kart borcunu baz alır
  const currentVariableLoad = useMemo(
    () => (currentMonthConsumption > 0 ? currentMonthConsumption : adjustedCardDebt),
    [currentMonthConsumption, adjustedCardDebt]
  )
  const currentVariableLoadLabel =
    currentMonthConsumption > 0 ? 'Bu Ayki Harcama Yükü' : 'Güncel Kart Dönem Yükü'

  const budgetBalance = useMemo(
    () =>
      calculateMonthlyBudgetBalance(
        incomeMetrics.totalMonthlyIncome,
        totalFixedCommitments,
        currentVariableLoad
      ),
    [incomeMetrics.totalMonthlyIncome, totalFixedCommitments, currentVariableLoad]
  )

  const cashflowRadar = useMemo(
    () =>
      calculate30DayCashflowRadar({
        cards: scopedCards,
        installments: scopedDebtInstallments,
        debts: scopedDebts,
        subscriptions: activeSubs,
        incomes: scopedIncomes,
        marketRates,
      }),
    [scopedCards, scopedDebtInstallments, scopedDebts, activeSubs, scopedIncomes, marketRates]
  )

  const staleCardAlerts = useMemo(
    () =>
      detectStaleCardStatements(
        scopedCards,
        scopedCardTxActivity,
        undefined,
        30,
        scopedCardStatementActivity
      ),
    [scopedCards, scopedCardTxActivity, scopedCardStatementActivity]
  )

  // 7. Capacity rule (Active planning + dev >= 2)
  const activeDevProjects = projects.filter(
    (p) => p.status === 'Planlama' || p.status === 'Geliştirmede'
  )
  const isCapacityFull = activeDevProjects.length >= 2

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-16 rounded-xl bg-card/60 border border-border/40" />
        <div className="h-24 rounded-xl bg-card/60 border border-border/40" />
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-card/60 border border-border/40" />
          ))}
        </div>
        <div className="h-44 rounded-xl bg-card/60 border border-border/40" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="h-48 rounded-xl bg-card/60 border border-border/40" />
          <div className="h-48 rounded-xl bg-card/60 border border-border/40" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Top Welcome & Quick Actions */}
      <PageHeader
        title="Genel Bakış"
        description="Finansal durumunuz, yaklaşan ödemeleriniz ve aktif projeleriniz"
        actions={
          <>
            <Link href="/today" className="flex-1 sm:flex-initial">
              <Button
                variant="outline"
                className="w-full sm:w-auto gap-2 h-9 text-xs border-amber-500/30 text-amber-400 hover:bg-amber-500/10 hover:text-amber-300"
              >
                <Sun className="h-4 w-4" />
                Bugün
              </Button>
            </Link>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsEveningCheckinOpen(true)}
              className="flex-1 sm:flex-initial gap-2 h-9 text-xs border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-300"
            >
              <Moon className="h-4 w-4" />
              Gün Sonu Check-in
            </Button>
            <Link href="/import" className="flex-1 sm:flex-initial">
              <Button className="w-full sm:w-auto gap-2 shadow-sm h-9 text-xs font-semibold">
                <Receipt className="h-4 w-4" />
                Ekstre İçe Aktar
              </Button>
            </Link>
            <Link href="/transactions?new=true" className="flex-1 sm:flex-initial">
              <Button variant="outline" className="w-full sm:w-auto gap-2 h-9 text-xs">
                <Plus className="h-4 w-4" />
                Hareket Ekle
              </Button>
            </Link>
          </>
        }
      />

      {/* 3-Saniyelik Günlük Rutin Şeridi */}
      <DashboardRoutineStrip onOpenEveningCheckin={() => setIsEveningCheckinOpen(true)} />

      {/* Focus Gate Capacity Warning */}
      {isCapacityFull && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-300 shadow-sm flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 flex-shrink-0 text-amber-400 mt-0.5" />
          <div className="flex-1">
            <div className="font-semibold text-sm">
              Aktif Proje Sınırı ({activeDevProjects.length}/2 Proje)
            </div>
            <div className="mt-0.5 text-xs text-amber-200/80">
              Şu anda aynı anda <strong>{activeDevProjects.map((p) => p.name).join(', ')}</strong> projelerini geliştiriyorsunuz. 
              Odak kuralınız gereği yeni bir projeye başlamadan önce mevcut projelerden birini tamamlayın veya arşivleyin.
            </div>
          </div>
          <Link href="/projects">
            <Button size="sm" variant="outline" className="text-xs border-amber-500/40 hover:bg-amber-500/20 text-amber-200">
              Projeleri Gör
            </Button>
          </Link>
        </div>
      )}

      {/* Kapsam Filtresi (Tümü / Kişisel / Startup / Ortak) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <EntityScopeFilterControl
          value={scopeFilter}
          onChange={setScopeFilter}
          includeShared={hasSharedScope}
        />

        {scopeFilter === 'all' && hasNonPersonalScope && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card px-2.5 py-1">
              <span className="text-muted-foreground">Kişisel Net:</span>
              <span className="font-mono font-semibold text-foreground">
                {formatCurrency(scopedNetWorthSummary.personal.netWorth)}
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1">
              <span className="text-primary">Startup Net:</span>
              <span className="font-mono font-semibold text-primary">
                {formatCurrency(scopedNetWorthSummary.startup.netWorth)}
              </span>
            </div>
            {hasSharedScope && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-warning/30 bg-warning/5 px-2.5 py-1">
                <span className="text-warning">Ortak Net:</span>
                <span className="font-mono font-semibold text-warning">
                  {formatCurrency(scopedNetWorthSummary.shared.netWorth)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Linear Tarzı Konsolide KPI Şeridi */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-border rounded-xl border border-border bg-card shadow-sm">
        {/* 1. Net Varlık */}
        <div className="p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Net Varlık</span>
            <span className={`h-2 w-2 rounded-full ${netWorth >= 0 ? 'bg-success' : 'bg-destructive'}`} />
          </div>
          <div className="mt-3">
            <div className={`text-2xl font-semibold tracking-tight tabular-nums ${netWorth >= 0 ? 'text-foreground' : 'text-destructive'}`}>
              {formatCurrency(netWorth)}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              (Nakit + Alacak + Portföy) − Borç
            </div>
          </div>
        </div>

        {/* 2. Hazır Nakit */}
        <Link href="/accounts" className="p-4 sm:p-5 flex flex-col justify-between group hover:bg-accent/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground group-hover:text-foreground">
            <span>Hazır Nakit</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {formatCurrency(totalCash)}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {scopedAccounts.length} banka ve kasa
            </div>
          </div>
        </Link>

        {/* 3. Portföy */}
        <Link href="/investments" className="p-4 sm:p-5 flex flex-col justify-between group hover:bg-accent/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground group-hover:text-foreground">
            <span>Yatırımlar & Portföy</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {formatCurrency(totalInvestments)}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {scopedInvestments.length} varlık kalemi
            </div>
          </div>
        </Link>

        {/* 4. Kredi Kartı Borçları */}
        <Link href="/cards" className="p-4 sm:p-5 flex flex-col justify-between group hover:bg-accent/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground group-hover:text-foreground">
            <span>Kredi Kartı Borçları</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold tracking-tight text-destructive tabular-nums">
              {formatCurrency(totalCardDebt)}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {scopedCards.length} kart borcu
            </div>
          </div>
        </Link>

        {/* 5. Alacaklar */}
        <Link href="/debts" className="p-4 sm:p-5 flex flex-col justify-between group hover:bg-accent/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground group-hover:text-foreground">
            <span>Bekleyen Alacaklar</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </div>
          <div className="mt-3">
            <div className="text-2xl font-semibold tracking-tight text-success tabular-nums">
              {formatCurrency(totalReceivables)}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              Bekleyen tahsilatlar
            </div>
          </div>
        </Link>
      </div>

      {/* Aylık Gelir & Gider Dengesi Kartı */}
      <Card className="border-border bg-card shadow-sm overflow-hidden">
        <CardHeader className="pb-3 border-b border-border/50">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 shrink-0">
                <Banknote className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-base">Aylık Gelir & Gider Dengesi</CardTitle>
                <CardDescription className="text-xs">
                  Beyan edilen aylık gelir kapasiteniz, sabit abonelik yükünüz ve güncel harcama marjınız
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {incomeMetrics.activeCount === 0 ? (
                <Link href="/incomes?new=true">
                  <Button size="sm" className="h-8 text-xs gap-1.5">
                    <Plus className="h-3.5 w-3.5" />
                    Aylık Gelir Tanımla
                  </Button>
                </Link>
              ) : (
                <Link href="/incomes">
                  <Button variant="ghost" size="sm" className="h-8 text-xs">
                    Gelirleri Yönet ({incomeMetrics.activeCount}) →
                  </Button>
                </Link>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5 space-y-4">
          {incomeMetrics.activeCount === 0 ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-dashed border-border bg-muted/15 p-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-foreground">
                  Henüz aylık gelir kalemi tanımlamadınız
                </div>
                <p className="text-xs text-muted-foreground">
                  Maaş, freelance veya proje gelirlerinizi beyan ederek sabit giderleriniz düşüldükten sonra kalan serbest bütçenizi ve net marjınızı takip edin.
                </p>
              </div>
              <Link href="/incomes?new=true" className="shrink-0">
                <Button size="sm" variant="outline" className="gap-1.5 text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  Gelir Ekle
                </Button>
              </Link>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-0 sm:divide-x divide-border/60">
                {/* 1. Aylık Net Gelir */}
                <div className="sm:pr-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    1. Aylık Net Gelir
                  </div>
                  <div className="mt-1 text-xl font-semibold tracking-tight text-success tabular-nums">
                    {formatCurrency(budgetBalance.monthlyIncome)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    Sabit: {formatCurrency(incomeMetrics.fixedMonthlyIncome)}
                    {incomeMetrics.variableMonthlyIncome > 0 &&
                      ` • Değişken: ${formatCurrency(incomeMetrics.variableMonthlyIncome)}`}
                  </div>
                </div>

                {/* 2. Sabit Giderler & Borç Taksitleri */}
                <div className="sm:px-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    2. Sabit Yük & Borç Taksitleri
                  </div>
                  <div className="mt-1 text-xl font-semibold tracking-tight text-foreground tabular-nums">
                    − {formatCurrency(budgetBalance.fixedExpenses)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    Abonelik: {formatCurrency(fixedMonthlyExpenses)}
                    {currentMonthDebtLoad > 0 && ` • Taksit: ${formatCurrency(currentMonthDebtLoad)}`}
                  </div>
                </div>

                {/* 3. Serbest Bütçe (Gelir - Sabit Giderler) */}
                <div className="sm:px-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    3. Serbest Bütçe (Kalan Kapasite)
                  </div>
                  <div
                    className={cn(
                      'mt-1 text-xl font-semibold tracking-tight tabular-nums',
                      budgetBalance.disposableBudget >= 0 ? 'text-foreground' : 'text-destructive'
                    )}
                  >
                    {formatCurrency(budgetBalance.disposableBudget)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    Sabit yük sonrası kullanılabilir bütçe
                  </div>
                </div>

                {/* 4. Güncel Harcama / Kart Yükü Sonrası Net Marj */}
                <div className="sm:pl-4">
                  <div className="text-[11px] font-medium text-muted-foreground flex items-center justify-between">
                    <span>4. Kalan Net Marj</span>
                    <Badge
                      variant={
                        budgetBalance.netMargin >= 0
                          ? budgetBalance.totalUsedRatioPct >= 85
                            ? 'secondary'
                            : 'success'
                          : 'destructive'
                      }
                      className="text-[10px] px-1.5 py-0"
                    >
                      %{budgetBalance.totalUsedRatioPct} Kullanım
                    </Badge>
                  </div>
                  <div
                    className={cn(
                      'mt-1 text-xl font-semibold tracking-tight tabular-nums',
                      budgetBalance.netMargin >= 0 ? 'text-emerald-400' : 'text-destructive'
                    )}
                  >
                    {formatCurrency(budgetBalance.netMargin)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {currentVariableLoadLabel}: − {formatCurrency(budgetBalance.currentVariableLoad)}
                  </div>
                </div>
              </div>

              {/* Görsel Bütçe Dağılım Çubuğu */}
              {budgetBalance.monthlyIncome > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden flex">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{
                        width: `${Math.min(100, budgetBalance.fixedRatioPct)}%`,
                      }}
                      title={`Sabit Giderler: %${budgetBalance.fixedRatioPct}`}
                    />
                    <div
                      className={cn(
                        'h-full transition-all',
                        budgetBalance.netMargin < 0 ? 'bg-destructive' : 'bg-amber-400'
                      )}
                      style={{
                        width: `${Math.max(
                          0,
                          Math.min(100 - Math.min(100, budgetBalance.fixedRatioPct), budgetBalance.variableRatioPct)
                        )}%`,
                      }}
                      title={`${currentVariableLoadLabel}: %${budgetBalance.variableRatioPct}`}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <div className="flex items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-primary" />
                        Sabit Giderler (%{budgetBalance.fixedRatioPct})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={cn(
                            'h-2 w-2 rounded-full',
                            budgetBalance.netMargin < 0 ? 'bg-destructive' : 'bg-amber-400'
                          )}
                        />
                        {currentVariableLoadLabel} (%{budgetBalance.variableRatioPct})
                      </span>
                    </div>
                    <span>
                      Yıllık Gelir Kapasitesi:{' '}
                      <strong className="text-foreground">
                        {formatCurrency(incomeMetrics.totalYearlyIncome)}
                      </strong>
                    </span>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Stale Credit Card Statement Nudge */}
      {staleCardAlerts.length > 0 && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-foreground">
                Güncel Ekstre Eksikliği ({staleCardAlerts.length} kart)
              </div>
              <p className="text-xs text-muted-foreground">
                {staleCardAlerts
                  .slice(0, 3)
                  .map((a) =>
                    a.daysSinceLastActivity !== null
                      ? `${a.bank} ${a.cardName} (${a.daysSinceLastActivity} gündür hareket yok)`
                      : `${a.bank} ${a.cardName} (ekstre yüklenmemiş)`
                  )
                  .join(' • ')}
              </p>
            </div>
          </div>
          <Link href="/import" className="shrink-0">
            <Button size="sm" variant="outline" className="text-xs h-8 gap-1.5 border-amber-500/40 hover:bg-amber-500/15">
              <Receipt className="h-3.5 w-3.5" />
              Ekstre İçe Aktar
            </Button>
          </Link>
        </div>
      )}

      {/* 30-Day Cashflow Radar */}
      <Card className="border-border bg-card shadow-sm">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-primary" />
                <span>30 Günlük Nakit Akışı Radarı</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Önümüzdeki 30 gün içindeki beklenen gelirler, kart son ödemeleri, taksitler ve yenileme günü tanımlı abonelikler
              </CardDescription>
            </div>
            <div className="flex items-center gap-2 flex-wrap font-mono text-xs">
              <Badge variant="success" className="font-mono">
                Giriş: +{formatCurrency(cashflowRadar.totalInflow)}
              </Badge>
              <Badge variant="destructive" className="font-mono">
                Çıkış: -{formatCurrency(cashflowRadar.totalOutflow)}
              </Badge>
              <Badge
                variant={cashflowRadar.netCashflow >= 0 ? 'secondary' : 'destructive'}
                className="font-mono"
              >
                Net: {cashflowRadar.netCashflow >= 0 ? '+' : ''}
                {formatCurrency(cashflowRadar.netCashflow)}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-3">
          {cashflowRadar.events.length === 0 ? (
            <div className="py-4 text-center text-xs text-muted-foreground">
              Önümüzdeki 30 gün için planlı ödeme veya tahsilat kaydı görünmüyor. Aboneliklere yenileme günü ekleyerek radarı zenginleştirebilirsiniz.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {cashflowRadar.events.slice(0, 9).map((ev) => (
                <div
                  key={ev.id}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs',
                    ev.urgent
                      ? 'border-rose-500/40 bg-rose-500/5'
                      : 'border-border/60 bg-muted/20'
                  )}
                >
                  <div className="min-w-0">
                    <div className="font-medium text-foreground truncate">{ev.label}</div>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      {formatDate(ev.date)}
                    </div>
                  </div>
                  <span
                    className={cn(
                      'font-mono font-bold shrink-0',
                      ev.direction === 'inflow' ? 'text-emerald-400' : 'text-rose-400'
                    )}
                  >
                    {ev.direction === 'inflow' ? '+' : '-'}
                    {formatCurrency(ev.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        {/* 6-Month Cash Load Forecast */}
        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base">6 Aylık Planlı Nakit Yükü Projeksiyonu</CardTitle>
                <CardDescription className="text-xs">
                  Aktif abonelikler ve bekleyen borç taksitlerinin gelecek 6 aydaki seyri
                </CardDescription>
              </div>
              <Link href="/subscriptions">
                <Button variant="ghost" size="sm" className="text-xs">
                  Yönet →
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {(() => {
              const maxVal = Math.max(...cashForecast, 1)
              const now = new Date()
              return (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 sm:gap-0 sm:divide-x divide-border/50 py-1">
                  {cashForecast.map((val, idx) => {
                    const targetDate = new Date(now.getFullYear(), now.getMonth() + idx, 1)
                    const monthLabel = targetDate.toLocaleDateString('tr-TR', { month: 'short' })
                    const pct = Math.round((val / maxVal) * 100)
                    return (
                      <div
                        key={idx}
                        className="flex flex-col items-center justify-between p-2 sm:px-2 text-center bg-muted/15 sm:bg-transparent rounded-xl sm:rounded-none gap-1.5"
                      >
                        <div className="flex items-center gap-1">
                          <span className="text-xs font-semibold capitalize text-foreground">
                            {monthLabel}
                          </span>
                          {idx === 0 && (
                            <span className="text-[10px] font-medium px-1 rounded bg-primary/15 text-primary">
                              Bu Ay
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-bold tabular-nums text-foreground truncate w-full font-mono">
                          {formatCurrency(val)}
                        </span>
                        <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden mt-1">
                          <div
                            className={cn(
                              'h-full transition-all rounded-full',
                              val > 0 ? (pct > 75 ? 'bg-destructive' : 'bg-primary') : 'bg-muted'
                            )}
                            style={{ width: `${Math.max(val > 0 ? 8 : 0, pct)}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })()}
          </CardContent>
        </Card>

        {/* Active Projects Quick Summary */}
        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base">Aktif Projeler</CardTitle>
                <CardDescription className="text-xs">
                  Geliştirilmekte olan projeler ve bütçe sınırları
                </CardDescription>
              </div>
              <Link href="/projects">
                <Button variant="ghost" size="sm" className="text-xs">
                  Tüm Projeler →
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {projects.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground font-sans">
                Henüz aktif bir proje yok. Yeni bir fikir ekleyin veya proje başlatın.
              </div>
            ) : (
              <div className="divide-y divide-border/50 -my-2">
                {projects.slice(0, 3).map((prj) => (
                  <Link key={prj.id} href={`/projects/${prj.slug}`} className="block">
                    <div className="flex items-center justify-between py-2.5 px-1 hover:bg-muted/20 transition-colors cursor-pointer rounded-lg">
                      <div>
                        <div className="text-xs font-semibold text-foreground">{prj.name}</div>
                        <div className="text-[11px] text-muted-foreground capitalize mt-0.5">
                          {prj.status} • {prj.project_type || 'Proje'}
                        </div>
                      </div>
                      <Badge variant="outline" className="text-[11px] font-mono">
                        {prj.status}
                      </Badge>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <EveningCheckinModal
        isOpen={isEveningCheckinOpen}
        onClose={() => setIsEveningCheckinOpen(false)}
        projects={projects}
      />
    </div>
  )
}
