import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  calculateNetWorth,
  calculatePortfolioMetrics,
  calculateScopedNetWorth,
} from '@/lib/finance-engine'
import { generateLifeMarkdown } from '@/lib/life-md-engine'
import {
  calculateGoalProgress,
  isMeasurableGoal,
  summarizeYearlyGoals,
} from '@/lib/goals-engine'
import {
  getRoutineStartDate,
  isRoutineScheduledForDate,
} from '@/lib/routines-engine'
import {
  buildMonthlySpendingMatrix,
  groupUncategorizedMerchants,
} from '@/lib/spending-categories'
import type { PusulaVaultData } from '@/lib/vault-engine'
import { hasMcpScope } from '../auth'
import { withMcpAudit } from '../audit'
import { getTodayIstanbulYmd } from '../finance-guardrails'
import { mcpErr, mcpOk, type McpAuthContext } from '../types'

interface DebtSummaryCandidate {
  id: string
  type: string
  person_or_entity: string
  remaining: number
  currency?: string | null
  status: string
  entity_scope?: string | null
}

function extractUnconvertedForeignDebts(debts: DebtSummaryCandidate[]) {
  return debts
    .filter(
      (d) =>
        d.status !== 'Kapatıldı' &&
        Number(d.remaining || 0) > 0 &&
        (d.currency || 'TRY') !== 'TRY'
    )
    .map((d) => ({
      id: d.id,
      type: d.type,
      person_or_entity: d.person_or_entity,
      remaining: d.remaining,
      currency: d.currency,
      entity_scope: d.entity_scope ?? 'personal',
    }))
}

const FOREIGN_DEBTS_WARNING =
  'Döviz/altın cinsinden açık borç veya alacaklar canlı kur çevirimi olmadan ham tutar üzerinden özetlenmiştir; TRY karşılıklarını ayrı değerlendirin.'

async function loadNonSensitiveVaultData(ctx: McpAuthContext): Promise<PusulaVaultData> {
  const uid = ctx.userId
  const [
    accountsRes,
    cardsRes,
    txsRes,
    debtsRes,
    installmentsRes,
    subsRes,
    incomesRes,
    mappingsRes,
    investmentsRes,
    projectsRes,
    yearlyGoalsRes,
    agendaRes,
    routinesRes,
    routineLogsRes,
    journalRes,
  ] = await Promise.all([
    ctx.supabase.from('accounts').select('*').eq('user_id', uid),
    ctx.supabase.from('credit_cards').select('*').eq('user_id', uid),
    ctx.supabase.from('transactions').select('*').eq('user_id', uid).order('date', { ascending: false }).limit(500),
    ctx.supabase.from('debts').select('*').eq('user_id', uid),
    ctx.supabase.from('debt_installments').select('*').eq('user_id', uid).order('due_date', { ascending: true }),
    ctx.supabase.from('subscriptions').select('*').eq('user_id', uid),
    ctx.supabase.from('incomes').select('*').eq('user_id', uid),
    ctx.supabase.from('merchant_mappings').select('*').eq('user_id', uid),
    ctx.supabase.from('investments').select('*').eq('user_id', uid),
    ctx.supabase.from('projects').select('*').eq('user_id', uid).order('updated_at', { ascending: false }),
    ctx.supabase
      .from('yearly_goals')
      .select('*')
      .eq('user_id', uid)
      .order('year', { ascending: false })
      .order('sort_order', { ascending: true }),
    ctx.supabase.from('agenda_items').select('*').eq('user_id', uid).order('plan_date', { ascending: true }),
    ctx.supabase.from('routines').select('*').eq('user_id', uid).order('order_index', { ascending: true }),
    ctx.supabase.from('routine_logs').select('*').eq('user_id', uid).order('log_date', { ascending: false }).limit(500),
    ctx.supabase.from('journal_entries').select('*').eq('user_id', uid).order('entry_date', { ascending: false }).limit(100),
  ])

  const cards = cardsRes.data || []
  const cardIds = cards.map((c) => c.id)
  const statementsRes =
    cardIds.length > 0
      ? await ctx.supabase.from('card_statements').select('*').in('card_id', cardIds)
      : { data: [] }

  return {
    accounts: accountsRes.data || [],
    credit_cards: cards,
    card_statements: statementsRes.data || [],
    transactions: txsRes.data || [],
    debts: debtsRes.data || [],
    debt_installments: installmentsRes.data || [],
    subscriptions: subsRes.data || [],
    incomes: incomesRes.data || [],
    merchant_mappings: mappingsRes.data || [],
    investments: investmentsRes.data || [],
    projects: projectsRes.data || [],
    yearly_goals: yearlyGoalsRes.data || [],
    agenda_items: agendaRes.data || [],
    routines: routinesRes.data || [],
    routine_logs: routineLogsRes.data || [],
    journal_entries: journalRes.data || [],
    statement_imports: [],
    account_balance_snapshots: [],
    financial_effects: [],
  }
}

export function registerReadTools(server: McpServer, ctx: McpAuthContext) {
  // Resource: pusula://context/life-md
  server.registerResource(
    'life_md_context',
    'pusula://context/life-md',
    {
      title: 'Pusula Life.md Bağlam Raporu',
      description: 'Kullanıcının finansal ve üretkenlik durumunun Markdown özeti (şifre kasası hariç).',
      mimeType: 'text/markdown',
    },
    async (uri) => {
      if (!hasMcpScope(ctx, 'read')) {
        throw new Error("Yetki reddedildi: 'pusula://context/life-md' kaynağı 'read' izni gerektirir.")
      }
      const vault = await loadNonSensitiveVaultData(ctx)
      const result = generateLifeMarkdown(vault)
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: result.markdown,
          },
        ],
      }
    }
  )

  server.registerTool(
    'get_cockpit_summary',
    {
      title: 'Kokpit Özeti',
      description:
        'Kullanıcının güncel net varlık, hazır nakit, kart borcu, bugünkü ajanda maddeleri, rutin ilerlemesi ve yaklaşan ödemelerinin özetini döner.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      withMcpAudit(ctx, { toolName: 'get_cockpit_summary', scope: 'read', entityType: 'cockpit' }, async () => {
        const today = getTodayIstanbulYmd()
        const in14Days = new Date(`${today}T12:00:00Z`)
        in14Days.setUTCDate(in14Days.getUTCDate() + 14)
        const horizonYmd = in14Days.toISOString().slice(0, 10)
        const uid = ctx.userId

        const [
          accountsRes,
          debtsRes,
          cardsRes,
          investmentsRes,
          agendaRes,
          routinesRes,
          logsRes,
          installmentsRes,
          projectsRes,
        ] = await Promise.all([
          ctx.supabase.from('accounts').select('id, name, type, balance, entity_scope').eq('user_id', uid),
          ctx.supabase.from('debts').select('id, type, person_or_entity, remaining, currency, status, entity_scope').eq('user_id', uid),
          ctx.supabase
            .from('credit_cards')
            .select('id, bank, card_name, current_debt, statement_debt, minimum_payment, due_date, entity_scope')
            .eq('user_id', uid),
          ctx.supabase.from('investments').select('quantity, current_price, entity_scope').eq('user_id', uid),
          ctx.supabase
            .from('agenda_items')
            .select('id, title, plan_date, plan_time, status, project_id')
            .eq('user_id', uid)
            .eq('plan_date', today)
            .order('plan_time', { ascending: true }),
          ctx.supabase
            .from('routines')
            .select('id, title, time_block, frequency, target_days, is_active, is_optional, created_at')
            .eq('user_id', uid)
            .eq('is_active', true),
          ctx.supabase.from('routine_logs').select('routine_id, status').eq('user_id', uid).eq('log_date', today),
          ctx.supabase
            .from('debt_installments')
            .select('id, debt_id, installment_no, due_date, amount, status')
            .eq('user_id', uid)
            .eq('status', 'Bekliyor')
            .lte('due_date', horizonYmd)
            .order('due_date', { ascending: true }),
          ctx.supabase
            .from('projects')
            .select('id, name, slug, status, summary, next_action')
            .eq('user_id', uid)
            .in('status', ['Planlama', 'Geliştirmede', 'Canlı'])
            .order('updated_at', { ascending: false })
            .limit(8),
        ])

        const accounts = accountsRes.data || []
        const debts = debtsRes.data || []
        const cards = cardsRes.data || []
        const investments = investmentsRes.data || []
        const scopedNetWorth = calculateScopedNetWorth(accounts, debts, cards, investments)
        const netWorth = scopedNetWorth.all
        const unconvertedForeignDebts = extractUnconvertedForeignDebts(debts)

        const routineLogsMap = new Map((logsRes.data || []).map((l) => [l.routine_id, l.status]))
        const routines = (routinesRes.data || [])
          .filter((r) => getRoutineStartDate(r) <= today && isRoutineScheduledForDate(r, today))
          .map((r) => ({
            id: r.id,
            title: r.title,
            time_block: r.time_block,
            is_optional: Boolean(r.is_optional),
            today_status: routineLogsMap.get(r.id) || 'pending',
          }))

        const upcomingCardDueDates = cards
          .filter((c) => c.due_date && c.due_date >= today && c.due_date <= horizonYmd && Number(c.current_debt) > 0)
          .map((c) => ({
            card_id: c.id,
            card: `${c.bank} ${c.card_name}`,
            due_date: c.due_date,
            current_debt: c.current_debt,
            minimum_payment: c.minimum_payment,
          }))

        return {
          result: mcpOk({
            date: today,
            net_worth: netWorth,
            net_worth_by_scope: {
              personal: scopedNetWorth.personal,
              startup: scopedNetWorth.startup,
              shared: scopedNetWorth.shared,
            },
            today_agenda: agendaRes.data || [],
            today_routines: {
              total: routines.length,
              completed: routines.filter((r) => r.today_status !== 'pending' && r.today_status !== 'skipped').length,
              items: routines,
            },
            upcoming_payments: {
              credit_cards: upcomingCardDueDates,
              debt_installments: installmentsRes.data || [],
            },
            active_projects: projectsRes.data || [],
            ...(unconvertedForeignDebts.length > 0
              ? {
                  foreign_currency_debts_note: FOREIGN_DEBTS_WARNING,
                  unconverted_foreign_debts: unconvertedForeignDebts,
                }
              : {}),
          }),
        }
      })
  )

  server.registerTool(
    'get_life_markdown',
    {
      title: 'Life.md Bağlam Raporu Getir',
      description: 'Seçilen modüllere göre Pusula Life.md Markdown özetini üretir (şifre kasası hiçbir zaman dahil edilmez).',
      inputSchema: z.object({
        executiveSummary: z.boolean().optional(),
        yearlyGoals: z.boolean().optional(),
        projectsAndIdeas: z.boolean().optional(),
        projectAndIdeaDocs: z.boolean().optional(),
        routinesAndAgenda: z.boolean().optional(),
        journal: z.boolean().optional(),
        financialOverview: z.boolean().optional(),
        transactions: z.boolean().optional(),
        compactProjects: z.boolean().optional().describe('True ise projelerin uzun dokümantasyonunu gizleyip özet ve sıradaki adımı gösterir'),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'get_life_markdown', scope: 'read', input: args, entityType: 'life_md' },
        async () => {
          const vault = await loadNonSensitiveVaultData(ctx)
          const { compactProjects, ...sectionArgs } = args
          const hasExplicitSections = Object.values(sectionArgs).some((v) => typeof v === 'boolean')
          const result = generateLifeMarkdown(
            vault,
            hasExplicitSections || typeof compactProjects === 'boolean'
              ? {
                  ...(hasExplicitSections ? { includeSections: sectionArgs } : {}),
                  ...(typeof compactProjects === 'boolean' ? { compactProjects } : {}),
                }
              : undefined
          )
          return {
            result: mcpOk({
              stats: result.stats,
              markdown: result.markdown,
            }),
          }
        }
      )
  )

  server.registerTool(
    'list_projects_and_ideas',
    {
      title: 'Projeler ve Fikirleri Listele',
      description: 'Kullanıcının projelerini (Fikir aşaması dahil) opsiyonel durum ve tür filtreleriyle listeler.',
      inputSchema: z.object({
        project_status: z.enum(['Fikir', 'Planlama', 'Geliştirmede', 'Canlı', 'Arşiv']).optional(),
        project_type: z.enum(['saas', 'workplace', 'client', 'internal']).optional(),
        query: z.string().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'list_projects_and_ideas', scope: 'read', input: args, entityType: 'project' },
        async () => {
          let projectsQ = ctx.supabase
            .from('projects')
            .select('*')
            .eq('user_id', ctx.userId)
            .order('updated_at', { ascending: false })
          if (args.project_status) projectsQ = projectsQ.eq('status', args.project_status)
          if (args.project_type) projectsQ = projectsQ.eq('project_type', args.project_type)

          const pRes = await projectsQ
          if (pRes.error) return { result: mcpErr(pRes.error.message), errorMessage: pRes.error.message }

          const needle = args.query?.trim().toLocaleLowerCase('tr-TR')
          const projects = (pRes.data || []).filter((p) =>
            needle ? `${p.name} ${p.description || ''}`.toLocaleLowerCase('tr-TR').includes(needle) : true
          )

          return { result: mcpOk({ projects }) }
        }
      )
  )

  server.registerTool(
    'list_agenda_and_routines',
    {
      title: 'Ajanda ve Rutinleri Listele',
      description: 'Tarih aralığına göre ajanda görevlerini (opsiyonel backlog dahil) ve belirtilen günün rutin durumlarını döner.',
      inputSchema: z.object({
        start_date: z.string().optional().describe('YYYY-AA-GG başlangıç tarihi (varsayılan bugün)'),
        end_date: z.string().optional().describe('YYYY-AA-GG bitiş tarihi (varsayılan başlangıç ile aynı)'),
        include_backlog: z.boolean().optional().describe('Tarihsiz backlog görevlerini dahil et'),
        routine_date: z.string().optional().describe('Rutin kayıtları için YYYY-AA-GG tarihi (varsayılan bugün)'),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'list_agenda_and_routines', scope: 'read', input: args, entityType: 'agenda_routines' },
        async () => {
          const today = getTodayIstanbulYmd()
          const startDate = args.start_date || today
          const endDate = args.end_date || startDate
          const routineDate = args.routine_date || today

          const [agendaRes, backlogRes, routinesRes, logsRes] = await Promise.all([
            ctx.supabase
              .from('agenda_items')
              .select('*')
              .eq('user_id', ctx.userId)
              .gte('plan_date', startDate)
              .lte('plan_date', endDate)
              .order('plan_date', { ascending: true })
              .order('plan_time', { ascending: true }),
            args.include_backlog
              ? ctx.supabase
                  .from('agenda_items')
                  .select('*')
                  .eq('user_id', ctx.userId)
                  .is('plan_date', null)
                  .order('created_at', { ascending: false })
              : Promise.resolve({ data: [], error: null }),
            ctx.supabase
              .from('routines')
              .select('*')
              .eq('user_id', ctx.userId)
              .eq('is_active', true)
              .order('order_index', { ascending: true }),
            ctx.supabase
              .from('routine_logs')
              .select('*')
              .eq('user_id', ctx.userId)
              .eq('log_date', routineDate),
          ])

          if (agendaRes.error) return { result: mcpErr(agendaRes.error.message), errorMessage: agendaRes.error.message }
          if (routinesRes.error) return { result: mcpErr(routinesRes.error.message), errorMessage: routinesRes.error.message }

          const logByRoutine = new Map((logsRes.data || []).map((l) => [l.routine_id, l]))
          const routines = (routinesRes.data || []).map((r) => ({
            ...r,
            scheduled_for_date: getRoutineStartDate(r) <= routineDate && isRoutineScheduledForDate(r, routineDate),
            log: logByRoutine.get(r.id) || null,
          }))

          return {
            result: mcpOk({
              agenda_range: { start_date: startDate, end_date: endDate },
              agenda_items: agendaRes.data || [],
              backlog_items: backlogRes.data || [],
              routine_date: routineDate,
              routines,
            }),
          }
        }
      )
  )

  server.registerTool(
    'list_journal_entries',
    {
      title: 'Seyir Defteri Kayıtlarını Listele',
      description: 'Tarih, ruh hali (mood), etiket veya metin aramasıyla günlük kayıtlarını getirir.',
      inputSchema: z.object({
        start_date: z.string().optional(),
        end_date: z.string().optional(),
        mood: z.enum(['high_energy', 'calm', 'low_energy', 'stormy', 'reflective']).optional(),
        tag: z.string().optional(),
        query: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'list_journal_entries', scope: 'read', input: args, entityType: 'journal_entries' },
        async () => {
          let q = ctx.supabase
            .from('journal_entries')
            .select('*')
            .eq('user_id', ctx.userId)
            .order('entry_date', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(args.limit || 20)

          if (args.start_date) q = q.gte('entry_date', args.start_date)
          if (args.end_date) q = q.lte('entry_date', args.end_date)
          if (args.mood) q = q.eq('mood', args.mood)
          if (args.tag) q = q.contains('tags', [args.tag])

          const { data, error } = await q
          if (error) return { result: mcpErr(error.message), errorMessage: error.message }

          const needle = args.query?.trim().toLocaleLowerCase('tr-TR')
          const entries = (data || []).filter((e) =>
            needle ? `${e.title} ${e.content}`.toLocaleLowerCase('tr-TR').includes(needle) : true
          )

          return { result: mcpOk({ count: entries.length, entries }) }
        }
      )
  )

  server.registerTool(
    'get_financial_overview',
    {
      title: 'Finansal Genel Bakış',
      description:
        'Hesaplar, kredi kartları, açık borç/alacaklar, bekleyen taksitler, abonelikler, gelir kalemleri ve yatırım portföy özetini döner.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      withMcpAudit(
        ctx,
        { toolName: 'get_financial_overview', scope: 'read', entityType: 'finance_overview' },
        async () => {
          const uid = ctx.userId
          const [accountsRes, cardsRes, debtsRes, installmentsRes, subsRes, incomesRes, investmentsRes] =
            await Promise.all([
              ctx.supabase.from('accounts').select('*').eq('user_id', uid).order('name', { ascending: true }),
              ctx.supabase.from('credit_cards').select('*').eq('user_id', uid).order('card_name', { ascending: true }),
              ctx.supabase.from('debts').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
              ctx.supabase
                .from('debt_installments')
                .select('*')
                .eq('user_id', uid)
                .eq('status', 'Bekliyor')
                .order('due_date', { ascending: true }),
              ctx.supabase.from('subscriptions').select('*').eq('user_id', uid).order('service', { ascending: true }),
              ctx.supabase.from('incomes').select('*').eq('user_id', uid).order('title', { ascending: true }),
              ctx.supabase.from('investments').select('*').eq('user_id', uid).order('name', { ascending: true }),
            ])

          const accounts = accountsRes.data || []
          const cards = cardsRes.data || []
          const debts = debtsRes.data || []
          const investments = investmentsRes.data || []
          const unconvertedForeignDebts = extractUnconvertedForeignDebts(debts)

          return {
            result: mcpOk({
              net_worth: calculateNetWorth(accounts, debts, cards, investments),
              portfolio_metrics: calculatePortfolioMetrics(investments),
              accounts,
              credit_cards: cards,
              debts,
              pending_debt_installments: installmentsRes.data || [],
              subscriptions: subsRes.data || [],
              incomes: incomesRes.data || [],
              investments,
              ...(unconvertedForeignDebts.length > 0
                ? {
                    foreign_currency_debts_note: FOREIGN_DEBTS_WARNING,
                    unconverted_foreign_debts: unconvertedForeignDebts,
                  }
                : {}),
            }),
          }
        }
      )
  )

  server.registerTool(
    'list_yearly_goals',
    {
      title: 'Yıllık Hedefleri Listele',
      description:
        'Seçilen yıl, kategori veya duruma göre somut yıllık hedefleri ve ilerleme özetini döner.',
      inputSchema: z.object({
        year: z.number().int().min(2020).max(2100).optional(),
        category: z.enum(['Finans', 'İş & Ürün', 'Sağlık', 'Kişisel', 'Öğrenme']).optional(),
        status: z.enum(['Aktif', 'Tamamlandı', 'Ertelendi']).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'list_yearly_goals', scope: 'read', input: args, entityType: 'yearly_goals' },
        async () => {
          let q = ctx.supabase
            .from('yearly_goals')
            .select('*')
            .eq('user_id', ctx.userId)
            .order('year', { ascending: false })
            .order('created_at', { ascending: true })

          if (args.year !== undefined) q = q.eq('year', args.year)
          if (args.category) q = q.eq('category', args.category)
          if (args.status) q = q.eq('status', args.status)

          const { data, error } = await q
          if (error) return { result: mcpErr(error.message), errorMessage: error.message }

          const rows = data || []
          const goals = rows.map((g) => ({
            ...g,
            is_measurable: isMeasurableGoal(g),
            progress_percent: calculateGoalProgress(g),
          }))

          return {
            result: mcpOk({
              count: goals.length,
              summary: args.year !== undefined ? summarizeYearlyGoals(rows, args.year) : undefined,
              goals,
            }),
          }
        }
      )
  )

  server.registerTool(
    'list_uncategorized_merchants',
    {
      title: 'Kategorisiz İşyerlerini Listele',
      description:
        'Harcama kategorisi atanmamış işlemleri normalize edilmiş işyeri bazında gruplayarak döner.',
      inputSchema: z.object({
        months: z.number().int().min(1).max(24).optional(),
        card_id: z.string().uuid().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'list_uncategorized_merchants', scope: 'read', input: args, entityType: 'transactions' },
        async () => {
          const months = args.months ?? 12
          const now = new Date()
          const start = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1)
          const startYmd = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`

          let q = ctx.supabase
            .from('transactions')
            .select('id, type, amount, analysis_group, category, description, merchant, card_id, date')
            .eq('user_id', ctx.userId)
            .gte('date', startYmd)
            .order('date', { ascending: false })
            .limit(2000)

          if (args.card_id) q = q.eq('card_id', args.card_id)

          const { data, error } = await q
          if (error) return { result: mcpErr(error.message), errorMessage: error.message }

          const groups = groupUncategorizedMerchants(data || [])
          return {
            result: mcpOk({
              group_count: groups.length,
              total_uncategorized_transactions: groups.reduce((s, g) => s + g.count, 0),
              groups,
            }),
          }
        }
      )
  )

  server.registerTool(
    'get_monthly_spending_matrix',
    {
      title: 'Aylık Harcama Matrisi Getir',
      description:
        'Son N ay için 13 harcama kategorisi bazında aylık toplamları, ortalamayı ve son ay payını döner.',
      inputSchema: z.object({
        months: z.number().int().min(1).max(12).optional(),
        source: z.enum(['all', 'cards', 'accounts']).optional(),
        card_id: z.string().uuid().optional(),
        analysis_group: z.enum(['all', 'Kişisel', 'İş']).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'get_monthly_spending_matrix', scope: 'read', input: args, entityType: 'transactions' },
        async () => {
          const months = args.months ?? 6
          const now = new Date()
          const start = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1)
          const startYmd = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`

          const { data, error } = await ctx.supabase
            .from('transactions')
            .select('id, date, type, amount, analysis_group, category, card_id, account_id')
            .eq('user_id', ctx.userId)
            .gte('date', startYmd)
            .order('date', { ascending: false })
            .limit(3000)

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }

          const sourceFilter = args.card_id || args.source || 'cards'
          const matrix = buildMonthlySpendingMatrix(data || [], {
            months,
            sourceFilter,
            groupFilter: args.analysis_group || 'all',
          })

          return { result: mcpOk(matrix) }
        }
      )
  )
}
