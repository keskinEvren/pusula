import { describe, it, expect } from 'vitest'
import {
  buildTodaySnapshot,
  buildWeeklyReviewSnapshot,
  formatTodayHeaderDate,
} from '@/lib/today-engine'
import type {
  AgendaItem,
  JournalEntry,
  Project,
  Routine,
  RoutineLog,
  Transaction,
} from '@/types/database'

const TODAY = '2026-11-26'

function makeAgenda(overrides: Partial<AgendaItem> & { id: string; title: string }): AgendaItem {
  return {
    user_id: 'u1',
    plan_date: TODAY,
    plan_time: null,
    project_id: null,
    status: 'planned',
    duration_seconds: 0,
    timer_mode: 'stopwatch',
    pomodoro_target_minutes: null,
    notes: null,
    completed_at: null,
    is_late_completed: false,
    created_at: '2026-11-26T08:00:00Z',
    updated_at: '2026-11-26T08:00:00Z',
    ...overrides,
  }
}

function makeRoutine(overrides: Partial<Routine> & { id: string; title: string }): Routine {
  return {
    user_id: 'u1',
    icon: 'sparkles',
    time_block: 'morning',
    frequency: 'daily',
    target_days: [1, 2, 3, 4, 5, 6, 7],
    target_duration_minutes: 15,
    minimum_effective_dose: null,
    identity_persona: null,
    is_active: true,
    is_optional: false,
    order_index: 0,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  }
}

function makeProject(overrides: Partial<Project> & { id: string; name: string; status: Project['status'] }): Project {
  return {
    user_id: 'u1',
    slug: overrides.name.toLowerCase().replace(/\s+/g, '-'),
    summary: null,
    next_action: null,
    description: null,
    project_type: 'saas',
    repo_url: null,
    live_url: null,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-20T00:00:00Z',
    ...overrides,
  }
}

function makeTx(
  overrides: Partial<Transaction> & { id: string; date: string; type: Transaction['type']; amount: number; description: string }
): Transaction {
  return {
    user_id: 'u1',
    account_or_card: 'Banka',
    analysis_group: 'Kişisel',
    merchant: null,
    recurrence: null,
    statement_date: null,
    card_id: null,
    account_id: 'acc-1',
    import_id: null,
    source_bank: null,
    source_account_ref: null,
    source_external_id: null,
    source_fingerprint: null,
    weak_fingerprint: null,
    fingerprint_strength: null,
    classification_status: 'CONFIRMED',
    classification_confidence: null,
    classification_reason: {},
    import_row_index: null,
    project_id: null,
    created_at: '2026-11-26T10:00:00Z',
    updated_at: '2026-11-26T10:00:00Z',
    ...overrides,
  }
}

describe('today-engine', () => {
  it('gecikmiş, bugünkü, gelecekteki ve iptal edilmiş ajanda görevlerini doğru ayrıştırır ve sıralar', () => {
    const agendaItems: AgendaItem[] = [
      makeAgenda({ id: 'overdue-1', title: 'Dünkü iş', plan_date: '2026-11-25', plan_time: '14:00' }),
      makeAgenda({ id: 'overdue-done', title: 'Dün bitmiş', plan_date: '2026-11-25', status: 'completed' }),
      makeAgenda({ id: 'today-done', title: 'Bugün bitti', plan_date: TODAY, plan_time: '09:00', status: 'completed' }),
      makeAgenda({ id: 'today-late', title: 'Bugün akşam', plan_date: TODAY, plan_time: '18:00', status: 'planned' }),
      makeAgenda({ id: 'today-early', title: 'Bugün sabah', plan_date: TODAY, plan_time: '10:00', status: 'planned' }),
      makeAgenda({ id: 'today-notime', title: 'Saatsiz görev', plan_date: TODAY, plan_time: null, status: 'in_progress' }),
      makeAgenda({ id: 'today-cancel', title: 'İptal', plan_date: TODAY, status: 'cancelled' }),
      makeAgenda({ id: 'future', title: 'Yarın', plan_date: '2026-11-27', status: 'planned' }),
      makeAgenda({ id: 'backlog', title: 'Tarihsiz', plan_date: null, status: 'planned' }),
    ]

    const snap = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems,
      routines: [],
      routineLogs: [],
      projects: [],
      journalEntries: [],
    })

    expect(snap.agenda.overdue.map((i) => i.id)).toEqual(['overdue-1'])
    expect(snap.agenda.todayItems.map((i) => i.id)).toEqual([
      'today-early',
      'today-late',
      'today-notime',
      'today-done',
    ])
    expect(snap.agenda.todayPending.map((i) => i.id)).toEqual([
      'today-early',
      'today-late',
      'today-notime',
    ])
    expect(snap.agenda.todayCompleted.map((i) => i.id)).toEqual(['today-done'])
    expect(snap.agenda.totalToday).toBe(4)
    expect(snap.agenda.completedToday).toBe(1)
    expect(snap.agenda.progressPercent).toBe(25)
  })

  it('rutin başlangıç tarihi, tamamlananlar (completed/micro_dose/kintsugi_repaired) ve dondurulmuş günleri doğru hesaplar', () => {
    const routines: Routine[] = [
      makeRoutine({ id: 'r-eve', title: 'Akşam Kitap', time_block: 'evening', order_index: 0 }),
      makeRoutine({ id: 'r-morn', title: 'Sabah Koşu', time_block: 'morning', order_index: 1 }),
      makeRoutine({ id: 'r-morn-kint', title: 'Esnetme', time_block: 'morning', order_index: 2 }),
      makeRoutine({ id: 'r-frozen', title: 'Soğuk Duş', time_block: 'afternoon', order_index: 0 }),
      makeRoutine({ id: 'r-future', title: 'Gelecek Rutin', created_at: '2026-12-01T00:00:00Z' }),
      makeRoutine({ id: 'r-inactive', title: 'Pasif Rutin', is_active: false }),
    ]

    const routineLogs: RoutineLog[] = [
      {
        id: 'l1',
        user_id: 'u1',
        routine_id: 'r-morn',
        log_date: TODAY,
        status: 'micro_dose',
        note: null,
        duration_minutes: 5,
        completed_at: '2026-11-26T07:00:00Z',
      },
      {
        id: 'l2',
        user_id: 'u1',
        routine_id: 'r-morn-kint',
        log_date: TODAY,
        status: 'kintsugi_repaired',
        note: null,
        duration_minutes: 10,
        completed_at: '2026-11-26T08:00:00Z',
      },
      {
        id: 'l3',
        user_id: 'u1',
        routine_id: 'r-frozen',
        log_date: TODAY,
        status: 'frozen',
        note: null,
        duration_minutes: 0,
        completed_at: '2026-11-26T08:30:00Z',
      },
      {
        id: 'l-old',
        user_id: 'u1',
        routine_id: 'r-eve',
        log_date: '2026-11-25',
        status: 'completed',
        note: null,
        duration_minutes: 20,
        completed_at: '2026-11-25T21:00:00Z',
      },
    ]

    const snap = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [],
      routines,
      routineLogs,
      projects: [],
      journalEntries: [],
    })

    expect(snap.routines.activeForToday.map((r) => r.id)).toEqual([
      'r-morn',
      'r-morn-kint',
      'r-frozen',
      'r-eve',
    ])
    expect(snap.routines.completedIds).toEqual(['r-morn', 'r-morn-kint'])
    expect(snap.routines.frozenIds).toEqual(['r-frozen'])
    // r-frozen excluded from actionable denominator => 3 actionable, 2 completed => 67%
    expect(snap.routines.totalDue).toBe(3)
    expect(snap.routines.completedCount).toBe(2)
    expect(snap.routines.progressPercent).toBe(67)
    expect(snap.routines.isFrozenDay).toBe(false)
  })

  it('yalnızca tezgâhtaki projeleri (Planlama / Geliştirmede) seçer ve güncel olana göre sıralar', () => {
    const projects: Project[] = [
      makeProject({ id: 'p-idea', name: 'Fikir', status: 'Fikir' }),
      makeProject({ id: 'p-live', name: 'Canlı', status: 'Canlı' }),
      makeProject({ id: 'p-arch', name: 'Arşiv', status: 'Arşiv' }),
      makeProject({ id: 'p-plan', name: 'Pusula', status: 'Planlama', updated_at: '2026-11-24T10:00:00Z' }),
      makeProject({ id: 'p-dev', name: 'Kısmet', status: 'Geliştirmede', updated_at: '2026-11-26T12:00:00Z' }),
    ]

    const snap = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [],
      routines: [],
      routineLogs: [],
      projects,
      journalEntries: [],
    })

    expect(snap.workbenchProjects.map((p) => p.id)).toEqual(['p-dev', 'p-plan'])
  })

  it('bugünün günlük kaydını seçer ve birleşik dailyScore yüzdesini hesaplar', () => {
    const journalEntries: JournalEntry[] = [
      {
        id: 'j-old',
        user_id: 'u1',
        entry_date: '2026-11-25',
        title: 'Dün',
        content: 'Dün metni',
        mood: 'calm',
        template_type: 'freeform',
        tags: [],
        weather_note: null,
        pinned: false,
        word_count: 2,
        created_at: '2026-11-25T20:00:00Z',
        updated_at: '2026-11-25T20:00:00Z',
      },
      {
        id: 'j-today-new',
        user_id: 'u1',
        entry_date: TODAY,
        title: 'Bugün Son Not',
        content: 'Odaklı bir gün',
        mood: 'high_energy',
        template_type: 'freeform',
        tags: [],
        weather_note: null,
        pinned: false,
        word_count: 3,
        created_at: '2026-11-26T10:00:00Z',
        updated_at: '2026-11-26T18:00:00Z',
      },
    ]

    const snap = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [
        makeAgenda({ id: 'a1', title: 'Görev 1', status: 'completed' }),
        makeAgenda({ id: 'a2', title: 'Görev 2', status: 'planned' }),
      ],
      routines: [
        makeRoutine({ id: 'r1', title: 'Rutin 1' }),
        makeRoutine({ id: 'r2', title: 'Rutin 2', order_index: 1 }),
      ],
      routineLogs: [
        {
          id: 'l1',
          user_id: 'u1',
          routine_id: 'r1',
          log_date: TODAY,
          status: 'completed',
          note: null,
          duration_minutes: 15,
          completed_at: '2026-11-26T08:00:00Z',
        },
      ],
      projects: [],
      journalEntries,
    })

    expect(snap.todayJournal?.id).toBe('j-today-new')
    expect(snap.dailyScore).toEqual({ completed: 2, total: 4, percent: 50 })

    const emptySnap = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [],
      routines: [],
      routineLogs: [],
      projects: [],
      journalEntries: [],
    })
    expect(emptySnap.todayJournal).toBeNull()
    expect(emptySnap.dailyScore).toEqual({ completed: 0, total: 0, percent: 0 })
    expect(formatTodayHeaderDate(TODAY)).toContain('2026')
  })

  it('bugün yalnızca weekly_retro kaydı varsa todayJournal değerini null döndürür', () => {
    const retroOnlySnap = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [],
      routines: [],
      routineLogs: [],
      projects: [],
      journalEntries: [
        {
          id: 'j-weekly-today',
          user_id: 'u1',
          entry_date: TODAY,
          title: 'Haftalık Retro',
          content: 'Haftanın özeti',
          mood: 'reflective',
          template_type: 'weekly_retro',
          tags: [],
          weather_note: null,
          pinned: false,
          word_count: 2,
          created_at: '2026-11-26T20:00:00Z',
          updated_at: '2026-11-26T20:00:00Z',
        },
      ],
    })

    expect(retroOnlySnap.todayJournal).toBeNull()
  })

  it('haftalık kapanış özetini (7 günlük görev, rutin, Kişisel/Startup finans ve retro) doğru hesaplar', () => {
    const agendaItems: AgendaItem[] = [
      makeAgenda({ id: 'a-w1', title: 'Pazartesi', plan_date: '2026-11-23', status: 'completed' }),
      makeAgenda({ id: 'a-w2', title: 'Perşembe 1', plan_date: TODAY, status: 'completed' }),
      makeAgenda({ id: 'a-w3', title: 'Perşembe 2', plan_date: TODAY, status: 'planned' }),
      makeAgenda({ id: 'a-old', title: '8 gün önce', plan_date: '2026-11-18', status: 'completed' }),
    ]

    const routines: Routine[] = [
      makeRoutine({ id: 'r1', title: 'Sabah Okuma', created_at: '2026-11-01T00:00:00Z' }),
    ]
    const routineLogs: RoutineLog[] = [
      {
        id: 'rl1',
        user_id: 'u1',
        routine_id: 'r1',
        log_date: TODAY,
        status: 'completed',
        note: null,
        duration_minutes: 15,
        completed_at: '2026-11-26T08:00:00Z',
      },
      {
        id: 'rl2',
        user_id: 'u1',
        routine_id: 'r1',
        log_date: '2026-11-24',
        status: 'micro_dose',
        note: null,
        duration_minutes: 5,
        completed_at: '2026-11-24T08:00:00Z',
      },
    ]

    const projects: Project[] = [
      makeProject({ id: 'p-saas', name: 'Pusula SaaS', status: 'Geliştirmede' }),
    ]

    const transactions: Transaction[] = [
      makeTx({
        id: 't1',
        date: TODAY,
        type: 'Harcama',
        description: 'Cloudflare',
        amount: 450,
        analysis_group: 'İş',
        merchant: 'Cloudflare',
        project_id: 'p-saas',
      }),
      makeTx({
        id: 't2',
        date: '2026-11-22',
        type: 'Gelir',
        description: 'İlk Abonelik',
        amount: 1200,
        analysis_group: 'İş',
        project_id: 'p-saas',
      }),
      makeTx({
        id: 't3',
        date: '2026-11-21',
        account_or_card: 'Kart',
        type: 'Harcama',
        description: 'Market',
        amount: 320.5,
        analysis_group: 'Kişisel',
        merchant: 'Migros',
        card_id: 'c-1',
        account_id: null,
      }),
      makeTx({
        id: 't-outside',
        date: '2026-11-19',
        type: 'Harcama',
        description: 'Eski harcama',
        amount: 9999,
        analysis_group: 'Kişisel',
      }),
    ]

    const journalEntries: JournalEntry[] = [
      {
        id: 'j-retro-old',
        user_id: 'u1',
        entry_date: '2026-11-18',
        title: 'Eski Retro',
        content: 'Eski',
        mood: 'calm',
        template_type: 'weekly_retro',
        tags: [],
        weather_note: null,
        pinned: false,
        word_count: 1,
        created_at: '2026-11-18T20:00:00Z',
        updated_at: '2026-11-18T20:00:00Z',
      },
      {
        id: 'j-retro-cur',
        user_id: 'u1',
        entry_date: '2026-11-25',
        title: 'Bu Haftanın Retrospektifi',
        content: 'Güzel ilerleme',
        mood: 'reflective',
        template_type: 'weekly_retro',
        tags: [],
        weather_note: null,
        pinned: false,
        word_count: 2,
        created_at: '2026-11-25T20:00:00Z',
        updated_at: '2026-11-25T21:00:00Z',
      },
    ]

    const weekly = buildWeeklyReviewSnapshot({
      todayStr: TODAY,
      agendaItems,
      routines,
      routineLogs,
      transactions,
      projects,
      journalEntries,
    })

    expect(weekly.startDate).toBe('2026-11-20')
    expect(weekly.endDate).toBe('2026-11-26')
    expect(weekly.days).toHaveLength(7)
    expect(weekly.tasks).toEqual({
      completedCount: 2,
      totalScheduled: 3,
      completionPercent: 67,
    })
    expect(weekly.routines).toEqual({
      completedCount: 2,
      totalDue: 7,
      averagePercent: 29,
    })
    expect(weekly.finance.personalExpense).toBe(320.5)
    expect(weekly.finance.startupExpense).toBe(450)
    expect(weekly.finance.startupIncome).toBe(1200)
    expect(weekly.finance.totalExpense).toBe(770.5)
    expect(weekly.finance.projectBreakdown).toEqual([
      {
        projectId: 'p-saas',
        projectName: 'Pusula SaaS',
        expense: 450,
        income: 1200,
        net: 750,
      },
    ])
    expect(weekly.existingWeeklyRetro?.id).toBe('j-retro-cur')
  })

  it('özel günlü (Pazar) rutini hafta içi Bugün listesine almaz, Pazar günü alır', () => {
    const routines: Routine[] = [
      makeRoutine({ id: 'r-daily', title: 'Günlük Rutin', frequency: 'daily' }),
      makeRoutine({
        id: 'r-sunday',
        title: 'Haftalık Finans Kontrolü',
        frequency: 'custom',
        target_days: [7],
      }),
    ]

    // 2026-11-26 = Perşembe
    const thursdaySnap = buildTodaySnapshot({
      todayStr: '2026-11-26',
      agendaItems: [],
      routines,
      routineLogs: [],
      projects: [],
      journalEntries: [],
    })
    expect(thursdaySnap.routines.activeForToday.map((r) => r.id)).toEqual(['r-daily'])
    expect(thursdaySnap.routines.totalDue).toBe(1)

    // 2026-11-29 = Pazar
    const sundaySnap = buildTodaySnapshot({
      todayStr: '2026-11-29',
      agendaItems: [],
      routines,
      routineLogs: [],
      projects: [],
      journalEntries: [],
    })
    expect(sundaySnap.routines.activeForToday.map((r) => r.id)).toEqual(['r-daily', 'r-sunday'])
    expect(sundaySnap.routines.totalDue).toBe(2)
  })

  it('isteğe bağlı rutinler yapılmadığında dailyScore oranını düşürmez ve yapıldığında bonusCompletedCount artırır', () => {
    const routines: Routine[] = [
      makeRoutine({ id: 'r-req', title: 'Zorunlu Rutin', is_optional: false }),
      makeRoutine({ id: 'r-opt', title: 'Bonus Rutin', is_optional: true }),
    ]

    const logsReqOnly: RoutineLog[] = [
      {
        id: 'l1',
        user_id: 'u1',
        routine_id: 'r-req',
        log_date: TODAY,
        status: 'completed',
        duration_minutes: 15,
        note: null,
        completed_at: '2026-11-26T09:00:00Z',
      },
    ]

    const snapReqOnly = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [],
      routines,
      routineLogs: logsReqOnly,
      projects: [],
      journalEntries: [],
    })
    expect(snapReqOnly.routines.totalDue).toBe(1)
    expect(snapReqOnly.routines.completedCount).toBe(1)
    expect(snapReqOnly.routines.bonusCompletedCount).toBe(0)
    expect(snapReqOnly.routines.progressPercent).toBe(100)
    expect(snapReqOnly.dailyScore).toEqual({ completed: 1, total: 1, percent: 100 })

    const logsWithBonus: RoutineLog[] = [
      ...logsReqOnly,
      {
        id: 'l2',
        user_id: 'u1',
        routine_id: 'r-opt',
        log_date: TODAY,
        status: 'completed',
        duration_minutes: 55,
        note: null,
        completed_at: '2026-11-26T10:00:00Z',
      },
    ]

    const snapWithBonus = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [],
      routines,
      routineLogs: logsWithBonus,
      projects: [],
      journalEntries: [],
    })
    expect(snapWithBonus.routines.totalDue).toBe(1)
    expect(snapWithBonus.routines.completedCount).toBe(1)
    expect(snapWithBonus.routines.bonusCompletedCount).toBe(1)
    expect(snapWithBonus.dailyScore).toEqual({ completed: 1, total: 1, percent: 100 })
  })

  it('all_day rutinlerini activeForToday içinde sabah ve diğer zaman bloklarının önünde sıralar', () => {
    const routines: Routine[] = [
      makeRoutine({ id: 'r-eve', title: 'Akşam Kreatin', time_block: 'evening', order_index: 0 }),
      makeRoutine({ id: 'r-morn', title: 'Sabah Tartı', time_block: 'morning', order_index: 0 }),
      makeRoutine({ id: 'r-all', title: 'Temiz Beslen', time_block: 'all_day', order_index: 5 }),
      makeRoutine({ id: 'r-aft', title: 'Öğle Yürüyüş', time_block: 'afternoon', order_index: 0 }),
    ]

    const snap = buildTodaySnapshot({
      todayStr: TODAY,
      agendaItems: [],
      routines,
      routineLogs: [],
      projects: [],
      journalEntries: [],
    })

    expect(snap.routines.activeForToday.map((r) => r.id)).toEqual([
      'r-all',
      'r-morn',
      'r-aft',
      'r-eve',
    ])
  })
})
