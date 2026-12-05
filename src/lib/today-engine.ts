import type {
  AgendaItem,
  JournalEntry,
  Project,
  Routine,
  RoutineLog,
  Transaction,
} from '@/types/database'
import {
  addDays,
  calculateDailyCompletion,
  formatDateToYmd,
  getRoutineStartDate,
  isRoutineScheduledForDate,
  parseYmdToDate,
  type TimeBlock,
} from '@/lib/routines-engine'

const TIME_BLOCK_ORDER: Record<TimeBlock, number> = {
  all_day: 0,
  morning: 1,
  afternoon: 2,
  evening: 3,
  night: 4,
}

export interface TodayAgendaSummary {
  overdue: AgendaItem[]
  todayItems: AgendaItem[]
  todayPending: AgendaItem[]
  todayCompleted: AgendaItem[]
  totalToday: number
  completedToday: number
  progressPercent: number
}

export interface TodayRoutinesSummary {
  activeForToday: Routine[]
  completedIds: string[]
  frozenIds: string[]
  totalDue: number
  completedCount: number
  bonusCompletedCount: number
  progressPercent: number
  isFrozenDay: boolean
}

export interface TodaySnapshot {
  todayStr: string
  agenda: TodayAgendaSummary
  routines: TodayRoutinesSummary
  workbenchProjects: Project[]
  todayJournal: JournalEntry | null
  dailyScore: {
    completed: number
    total: number
    percent: number
  }
}

export interface BuildTodaySnapshotInput {
  todayStr: string
  agendaItems: AgendaItem[]
  routines: Routine[]
  routineLogs: RoutineLog[]
  projects: Project[]
  journalEntries: JournalEntry[]
}

export function formatTodayHeaderDate(ymd: string): string {
  try {
    const parts = ymd.split('-').map(Number)
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
      return ymd
    }
    const [y, m, d] = parts
    const date = new Date(y, m - 1, d)
    if (Number.isNaN(date.getTime())) return ymd
    return new Intl.DateTimeFormat('tr-TR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date)
  } catch {
    return ymd
  }
}

function comparePlanTimeAsc(a: string | null | undefined, b: string | null | undefined): number {
  if (a && b) return a.localeCompare(b)
  if (a && !b) return -1
  if (!a && b) return 1
  return 0
}

export function isWorkbenchProjectStatus(status: Project['status']): boolean {
  return status === 'Planlama' || status === 'Geliştirmede'
}

export function isRoutineLogDoneStatus(status: RoutineLog['status']): boolean {
  return status === 'completed' || status === 'micro_dose' || status === 'kintsugi_repaired'
}

export function buildTodaySnapshot({
  todayStr,
  agendaItems,
  routines,
  routineLogs,
  projects,
  journalEntries,
}: BuildTodaySnapshotInput): TodaySnapshot {
  // 1. Agenda: Overdue vs Today
  const overdue = agendaItems
    .filter(
      (item) =>
        item.plan_date !== null &&
        item.plan_date < todayStr &&
        item.status !== 'completed' &&
        item.status !== 'cancelled'
    )
    .sort((a, b) => {
      const dateCmp = (a.plan_date || '').localeCompare(b.plan_date || '')
      if (dateCmp !== 0) return dateCmp
      return comparePlanTimeAsc(a.plan_time, b.plan_time)
    })

  const todayItems = agendaItems
    .filter((item) => item.plan_date === todayStr && item.status !== 'cancelled')
    .sort((a, b) => {
      const aDone = a.status === 'completed' ? 1 : 0
      const bDone = b.status === 'completed' ? 1 : 0
      if (aDone !== bDone) return aDone - bDone

      const timeCmp = comparePlanTimeAsc(a.plan_time, b.plan_time)
      if (timeCmp !== 0) return timeCmp

      return (a.created_at || '').localeCompare(b.created_at || '')
    })

  const todayPending = todayItems.filter((item) => item.status !== 'completed')
  const todayCompleted = todayItems.filter((item) => item.status === 'completed')
  const totalToday = todayItems.length
  const completedToday = todayCompleted.length
  const agendaPercent = totalToday > 0 ? Math.round((completedToday / totalToday) * 100) : 0

  // 2. Routines: Active & scheduled for todayStr, sorted by time block & order_index
  const activeForToday = routines
    .filter(
      (r) =>
        r.is_active &&
        getRoutineStartDate(r) <= todayStr &&
        isRoutineScheduledForDate(r, todayStr)
    )
    .sort((a, b) => {
      const blockCmp = TIME_BLOCK_ORDER[a.time_block] - TIME_BLOCK_ORDER[b.time_block]
      if (blockCmp !== 0) return blockCmp
      return a.order_index - b.order_index
    })

  const todayLogs = routineLogs.filter((l) => l.log_date === todayStr)
  const completedIds = Array.from(
    new Set(todayLogs.filter((l) => isRoutineLogDoneStatus(l.status)).map((l) => l.routine_id))
  )
  const frozenIds = Array.from(
    new Set(todayLogs.filter((l) => l.status === 'frozen').map((l) => l.routine_id))
  )

  const routineSummary = calculateDailyCompletion(routines, routineLogs, todayStr)

  // 3. Workbench Projects (Planlama or Geliştirmede), newest updated first
  const workbenchProjects = projects
    .filter((p) => isWorkbenchProjectStatus(p.status))
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))

  // 4. Today's Journal Entry (most recently updated daily note, excluding weekly_retro)
  const matchingJournals = journalEntries
    .filter((j) => j.entry_date === todayStr && j.template_type !== 'weekly_retro')
    .sort((a, b) => (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || ''))
  const todayJournal = matchingJournals[0] ?? null

  // 5. Combined Daily Score
  const combinedTotal = totalToday + routineSummary.totalActive
  const combinedCompleted = completedToday + routineSummary.completedCount
  const combinedPercent = combinedTotal > 0 ? Math.round((combinedCompleted / combinedTotal) * 100) : 0

  return {
    todayStr,
    agenda: {
      overdue,
      todayItems,
      todayPending,
      todayCompleted,
      totalToday,
      completedToday,
      progressPercent: agendaPercent,
    },
    routines: {
      activeForToday,
      completedIds,
      frozenIds,
      totalDue: routineSummary.totalActive,
      completedCount: routineSummary.completedCount,
      bonusCompletedCount: routineSummary.bonusCompletedCount,
      progressPercent: routineSummary.percent,
      isFrozenDay: routineSummary.isFrozenDay,
    },
    workbenchProjects,
    todayJournal,
    dailyScore: {
      completed: combinedCompleted,
      total: combinedTotal,
      percent: combinedPercent,
    },
  }
}

// ---------------------------------------------------------------------------
// Haftalık Kapanış (Weekly Review) Motoru
// ---------------------------------------------------------------------------

const TURKISH_WEEKDAYS_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt']

function round2Local(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100
}

export interface WeeklyDayPoint {
  date: string
  dayLabel: string
  tasksCompleted: number
  routinePercent: number
  routineCompleted: number
  routineTotal: number
}

export interface WeeklyProjectBreakdown {
  projectId: string
  projectName: string
  expense: number
  income: number
  net: number
}

export interface WeeklyReviewSnapshot {
  startDate: string
  endDate: string
  days: WeeklyDayPoint[]
  tasks: {
    completedCount: number
    totalScheduled: number
    completionPercent: number
  }
  routines: {
    completedCount: number
    totalDue: number
    averagePercent: number
  }
  finance: {
    personalExpense: number
    personalIncome: number
    startupExpense: number
    startupIncome: number
    totalExpense: number
    totalIncome: number
    projectBreakdown: WeeklyProjectBreakdown[]
  }
  existingWeeklyRetro: JournalEntry | null
}

export interface BuildWeeklyReviewInput {
  todayStr: string
  agendaItems: AgendaItem[]
  routines: Routine[]
  routineLogs: RoutineLog[]
  transactions: Transaction[]
  projects: Project[]
  journalEntries: JournalEntry[]
}

export function buildWeeklyReviewSnapshot({
  todayStr,
  agendaItems,
  routines,
  routineLogs,
  transactions,
  projects,
  journalEntries,
}: BuildWeeklyReviewInput): WeeklyReviewSnapshot {
  const endDateObj = parseYmdToDate(todayStr)
  const startDateObj = addDays(endDateObj, -6)
  const startDate = formatDateToYmd(startDateObj)

  const days: WeeklyDayPoint[] = []
  let weeklyRoutineCompleted = 0
  let weeklyRoutineDue = 0

  for (let offset = 0; offset < 7; offset++) {
    const dObj = addDays(startDateObj, offset)
    const dStr = formatDateToYmd(dObj)
    const dayLabel = TURKISH_WEEKDAYS_SHORT[dObj.getDay()] || ''

    const dayTasksCompleted = agendaItems.filter(
      (item) => item.plan_date === dStr && item.status === 'completed'
    ).length

    const dayRoutine = calculateDailyCompletion(routines, routineLogs, dStr)
    weeklyRoutineCompleted += dayRoutine.completedCount
    weeklyRoutineDue += dayRoutine.totalActive

    days.push({
      date: dStr,
      dayLabel,
      tasksCompleted: dayTasksCompleted,
      routinePercent: dayRoutine.percent,
      routineCompleted: dayRoutine.completedCount,
      routineTotal: dayRoutine.totalActive,
    })
  }

  // 1. 7-day tasks summary (scheduled within [startDate, todayStr], excluding cancelled)
  const weekAgenda = agendaItems.filter(
    (item) =>
      item.plan_date !== null &&
      item.plan_date >= startDate &&
      item.plan_date <= todayStr &&
      item.status !== 'cancelled'
  )
  const weekTasksCompleted = weekAgenda.filter((item) => item.status === 'completed').length
  const weekTasksTotal = weekAgenda.length
  const weekTasksPercent =
    weekTasksTotal > 0 ? Math.round((weekTasksCompleted / weekTasksTotal) * 100) : 0

  // 2. 7-day routines average
  const routineAveragePercent =
    weeklyRoutineDue > 0 ? Math.round((weeklyRoutineCompleted / weeklyRoutineDue) * 100) : 0

  // 3. 7-day Personal vs Startup (İş) finance pulse
  let personalExpense = 0
  let personalIncome = 0
  let startupExpense = 0
  let startupIncome = 0

  const projectMap = new Map(projects.map((p) => [p.id, p]))
  const projectTotals = new Map<string, { expense: number; income: number }>()

  for (const tx of transactions) {
    if (!tx.date || tx.date < startDate || tx.date > todayStr) continue
    const amt = Number(tx.amount) || 0
    if (amt <= 0) continue

    const isExpense = tx.type === 'Harcama'
    const isIncome = tx.type === 'Gelir' || tx.type === 'Tahsilat'
    if (!isExpense && !isIncome) continue

    if (tx.analysis_group === 'Kişisel') {
      if (isExpense) personalExpense += amt
      if (isIncome) personalIncome += amt
    } else if (tx.analysis_group === 'İş') {
      if (isExpense) startupExpense += amt
      if (isIncome) startupIncome += amt
    }

    if (tx.project_id) {
      const current = projectTotals.get(tx.project_id) || { expense: 0, income: 0 }
      if (isExpense) current.expense += amt
      if (isIncome) current.income += amt
      projectTotals.set(tx.project_id, current)
    }
  }

  const projectBreakdown: WeeklyProjectBreakdown[] = Array.from(projectTotals.entries())
    .map(([projectId, sums]) => {
      const expense = round2Local(sums.expense)
      const income = round2Local(sums.income)
      return {
        projectId,
        projectName: projectMap.get(projectId)?.name || 'Proje',
        expense,
        income,
        net: round2Local(income - expense),
      }
    })
    .sort((a, b) => b.expense + b.income - (a.expense + a.income))

  // 4. Most recent weekly retro within this 7-day window
  const matchingRetros = journalEntries
    .filter(
      (j) =>
        j.template_type === 'weekly_retro' &&
        j.entry_date >= startDate &&
        j.entry_date <= todayStr
    )
    .sort((a, b) =>
      (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '')
    )

  const roundedPersonalExpense = round2Local(personalExpense)
  const roundedPersonalIncome = round2Local(personalIncome)
  const roundedStartupExpense = round2Local(startupExpense)
  const roundedStartupIncome = round2Local(startupIncome)

  return {
    startDate,
    endDate: todayStr,
    days,
    tasks: {
      completedCount: weekTasksCompleted,
      totalScheduled: weekTasksTotal,
      completionPercent: weekTasksPercent,
    },
    routines: {
      completedCount: weeklyRoutineCompleted,
      totalDue: weeklyRoutineDue,
      averagePercent: routineAveragePercent,
    },
    finance: {
      personalExpense: roundedPersonalExpense,
      personalIncome: roundedPersonalIncome,
      startupExpense: roundedStartupExpense,
      startupIncome: roundedStartupIncome,
      totalExpense: round2Local(roundedPersonalExpense + roundedStartupExpense),
      totalIncome: round2Local(roundedPersonalIncome + roundedStartupIncome),
      projectBreakdown,
    },
    existingWeeklyRetro: matchingRetros[0] ?? null,
  }
}
