import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  formatDateToYmd,
  parseYmdToDate,
  addDays,
  getCurrentTimeBlock,
  filterRoutinesByTimeBlock,
  calculateStreak,
  calculateDailyCompletion,
  generateWeeklyDaySummaries,
  generateMonthCalendar,
  generateConstellationGraph,
  TIME_BLOCK_META,
  INITIAL_SAMPLE_ROUTINES,
  getDailyCompletionStatus,
  DAILY_COMPLETION_META,
  getRoutineStartDate,
  calculateRoutineConsistency,
  getIsoWeekday,
  getRoutineScheduledDays,
  isRoutineScheduledForDate,
  formatRoutineScheduleLabel,
} from '@/lib/routines-engine'
import { Routine, RoutineLog } from '@/types/database'

// Mock supabase to ensure no real DB connection
vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn(),
}))

describe('Routines Engine Tests', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // Fixtures
  const createRoutine = (overrides?: Partial<Routine>): Routine => ({
    id: 'r1',
    user_id: 'u1',
    title: 'Test Routine',
    icon: '🚀',
    time_block: 'morning',
    frequency: 'daily',
    target_days: [1, 2, 3, 4, 5, 6, 7],
    target_duration_minutes: 15,
    minimum_effective_dose: 'Just do it',
    identity_persona: 'Tester',
    is_active: true,
    is_optional: false,
    order_index: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  })

  const createLog = (overrides?: Partial<RoutineLog>): RoutineLog => ({
    id: 'l1',
    routine_id: 'r1',
    user_id: 'u1',
    log_date: '2026-09-15',
    status: 'completed',
    duration_minutes: 15,
    note: null,
    completed_at: '2026-09-15T00:00:00Z',
    ...overrides,
  })

  describe('formatDateToYmd', () => {
    it('1. Date objesini YYYY-MM-DD formatına dönüştürmeli', () => {
      const date = new Date(2026, 8, 15) // 8 = Eylül
      expect(formatDateToYmd(date)).toBe('2026-09-15')
    })
  })

  describe('parseYmdToDate', () => {
    it('2. YYYY-MM-DD formatındaki stringi Date objesine dönüştürmeli', () => {
      const date = parseYmdToDate('2026-09-15')
      expect(date.getFullYear()).toBe(2026)
      expect(date.getMonth()).toBe(8)
      expect(date.getDate()).toBe(15)
    })
  })

  describe('addDays', () => {
    it('3. Belirtilen tarihe pozitif ve negatif gün ofseti ekleyebilmeli', () => {
      const baseDate = new Date(2026, 8, 15)
      
      const plus2 = addDays(baseDate, 2)
      expect(plus2.getDate()).toBe(17)
      
      const minus3 = addDays(baseDate, -3)
      expect(minus3.getDate()).toBe(12)
    })
  })

  describe('getCurrentTimeBlock', () => {
    it('4. Saat bazlı doğru zaman dilimini (morning, afternoon, evening, night) döndürmeli', () => {
      vi.setSystemTime(new Date('2026-09-15T08:00:00'))
      expect(getCurrentTimeBlock()).toBe('morning')
      
      vi.setSystemTime(new Date('2026-09-15T14:00:00'))
      expect(getCurrentTimeBlock()).toBe('afternoon')
      
      vi.setSystemTime(new Date('2026-09-15T20:00:00'))
      expect(getCurrentTimeBlock()).toBe('evening')
      
      vi.setSystemTime(new Date('2026-09-15T03:00:00'))
      expect(getCurrentTimeBlock()).toBe('night')
    })
  })

  describe('filterRoutinesByTimeBlock', () => {
    it('5. İnaktifleri hariç tutarak sabah rutinlerini filtrelemeli ve sıralamalı', () => {
      const routines = [
        createRoutine({ id: 'r1', time_block: 'morning', order_index: 2, is_active: true }),
        createRoutine({ id: 'r2', time_block: 'morning', order_index: 1, is_active: true }),
        createRoutine({ id: 'r3', time_block: 'morning', order_index: 3, is_active: false }),
        createRoutine({ id: 'r4', time_block: 'afternoon', order_index: 0, is_active: true }),
      ]
      
      const filtered = filterRoutinesByTimeBlock(routines, 'morning')
      expect(filtered).toHaveLength(2)
      expect(filtered[0].id).toBe('r2')
      expect(filtered[1].id).toBe('r1')
    })

    it('5b. targetDateStr verildiğinde başlangıç tarihi gelecekte olan rutinleri filtrelemeli', () => {
      const routines = [
        createRoutine({ id: 'r1', time_block: 'morning', created_at: '2026-09-20T00:00:00Z' }),
        createRoutine({ id: 'r2', time_block: 'morning', created_at: '2026-09-26T00:00:00Z' }),
      ]

      // 2026-09-24 tarihinde r2 henüz başlamadı -> sadece r1 listelenmeli
      const filtered = filterRoutinesByTimeBlock(routines, 'morning', '2026-09-24')
      expect(filtered).toHaveLength(1)
      expect(filtered[0].id).toBe('r1')

      // 2026-09-26 tarihinde r2 başladı -> iki rutin de listelenmeli
      const onStart = filterRoutinesByTimeBlock(routines, 'morning', '2026-09-26')
      expect(onStart).toHaveLength(2)
    })

    it('6. Boş liste verildiğinde boş dönmeli', () => {
      expect(filterRoutinesByTimeBlock([], 'morning')).toEqual([])
    })
  })

  describe('calculateStreak', () => {
    const refDate = '2026-09-15'

    it('7. 5 ardışık gün loglandığında streak=5 olmalı', () => {
      const logs = [
        createLog({ log_date: '2026-09-15' }),
        createLog({ log_date: '2026-09-14' }),
        createLog({ log_date: '2026-09-13' }),
        createLog({ log_date: '2026-09-12' }),
        createLog({ log_date: '2026-09-11' }),
      ]
      
      const result = calculateStreak('r1', logs, refDate)
      expect(result.currentStreak).toBe(5)
    })

    it('8. 1 günlük kaçırma durumunda (Never Miss Twice) isCracked=true dönmeli ve streak sıfırlanmamalı', () => {
      const logs = [
        createLog({ log_date: '2026-09-13' }),
        createLog({ log_date: '2026-09-12' }),
      ]
      
      const result = calculateStreak('r1', logs, refDate)
      expect(result.isCracked).toBe(true)
      expect(result.currentStreak).toBe(2)
    })

    it('9. 2 ardışık kaçırma durumunda streak=0 olmalı', () => {
      const logs = [
        createLog({ log_date: '2026-09-12' }),
      ]
      
      const result = calculateStreak('r1', logs, refDate)
      expect(result.currentStreak).toBe(0)
    })

    it('10. Kaçırmadan sonra geri dönüşte isKintsugi=true dönmeli', () => {
      const logs = [
        createLog({ log_date: '2026-09-15' }),
        createLog({ log_date: '2026-09-13' }),
      ]
      
      const result = calculateStreak('r1', logs, refDate)
      expect(result.isKintsugi).toBe(true)
      expect(result.currentStreak).toBe(2)
    })

    it('11. Hiç log yoksa streak=0 olmalı', () => {
      const result = calculateStreak('r1', [], refDate)
      expect(result.currentStreak).toBe(0)
    })
  })

  describe('calculateDailyCompletion', () => {
    it('12. 3 rutinden 2si tamamlandığında tamamlanma oranı yaklaşık %67 olmalı', () => {
      const routines = [
        createRoutine({ id: 'r1' }),
        createRoutine({ id: 'r2' }),
        createRoutine({ id: 'r3' }),
      ]
      const logs = [
        createLog({ routine_id: 'r1' }),
        createLog({ routine_id: 'r2' }),
      ]
      
      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.completedCount).toBe(2)
      expect(result.percent).toBe(67)
      expect(result.isPerfectDay).toBe(false)
    })

    it('13. micro_dose logları da tamamlanmış sayılmalı', () => {
      const routines = [createRoutine({ id: 'r1' })]
      const logs = [createLog({ routine_id: 'r1', status: 'micro_dose' })]
      
      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.completedCount).toBe(1)
    })

    it('14. Tüm aktif rutinler tamamlandığında isPerfectDay=true dönmeli', () => {
      const routines = [createRoutine({ id: 'r1' })]
      const logs = [createLog({ routine_id: 'r1' })]
      
      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.isPerfectDay).toBe(true)
    })

    it('14a. %100 tamamlama durumunda status=completed dönmeli', () => {
      const routines = [createRoutine({ id: 'r1' }), createRoutine({ id: 'r2' })]
      const logs = [createLog({ routine_id: 'r1' }), createLog({ routine_id: 'r2' })]
      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.percent).toBe(100)
      expect(result.status).toBe('completed')
      expect(result.isPerfectDay).toBe(true)
    })

    it('14b. %50–99 tamamlama durumunda status=partial dönmeli', () => {
      const routines = [createRoutine({ id: 'r1' }), createRoutine({ id: 'r2' })]
      const logs = [createLog({ routine_id: 'r1' })]
      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.percent).toBe(50)
      expect(result.status).toBe('partial')
      expect(result.isPerfectDay).toBe(false)
    })

    it('14c. En az bir rutin yapıldığında %1–49 tamamlama durumunda status=insufficient dönmeli', () => {
      const routines = [createRoutine({ id: 'r1' }), createRoutine({ id: 'r2' }), createRoutine({ id: 'r3' })]
      const logs = [createLog({ routine_id: 'r1' })]
      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.percent).toBe(33)
      expect(result.status).toBe('insufficient')
      expect(result.isPerfectDay).toBe(false)
    })

    it('14d. Hiçbir rutin yapılmamışsa (%0) gün status=none dönmeli ve Yetersiz sayılmamalı', () => {
      const routines = [createRoutine({ id: 'r1' }), createRoutine({ id: 'r2' })]
      const zeroResult = calculateDailyCompletion(routines, [], '2026-09-15')
      expect(zeroResult.percent).toBe(0)
      expect(zeroResult.completedCount).toBe(0)
      expect(zeroResult.status).toBe('none')
      expect(zeroResult.isPerfectDay).toBe(false)
    })

    it('14e. Rutin başlangıç tarihinden önceki günler için rutin denominatora dahil edilmemeli', () => {
      // r1 2026-09-10'da başladı, r2 2026-09-20'de başladı
      const routines = [
        createRoutine({ id: 'r1', created_at: '2026-09-10T00:00:00Z' }),
        createRoutine({ id: 'r2', created_at: '2026-09-20T00:00:00Z' }),
      ]

      // 2026-09-05: Henüz hiçbir rutin başlamadı -> totalActive = 0, status = none
      const beforeAll = calculateDailyCompletion(routines, [], '2026-09-05')
      expect(beforeAll.totalActive).toBe(0)
      expect(beforeAll.status).toBe('none')

      // 2026-09-15: Yalnızca r1 aktif, r2 henüz başlamadı (denominator = 1)
      const logs = [createLog({ routine_id: 'r1', log_date: '2026-09-15' })]
      const mid = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(mid.totalActive).toBe(1)
      expect(mid.completedCount).toBe(1)
      expect(mid.percent).toBe(100)
      expect(mid.status).toBe('completed')
      expect(mid.isPerfectDay).toBe(true)

      // 2026-09-25: İki rutin de aktif (denominator = 2)
      const later = calculateDailyCompletion(routines, logs, '2026-09-25')
      expect(later.totalActive).toBe(2)
      expect(later.completedCount).toBe(0)
      expect(later.status).toBe('none')
    })

    it('14f. Dondurulan (frozen) rutin paydadan düşülmeli ve kalanlar üzerinden %100 hesaplanabilmeli', () => {
      const routines = [
        createRoutine({ id: 'r1' }),
        createRoutine({ id: 'r2' }),
        createRoutine({ id: 'r3' }),
      ]

      // r3 donduruldu, r1 ve r2 tamamlandı
      const logs = [
        createLog({ id: 'l1', routine_id: 'r1', log_date: '2026-09-15', status: 'completed' }),
        createLog({ id: 'l2', routine_id: 'r2', log_date: '2026-09-15', status: 'completed' }),
        createLog({ id: 'l3', routine_id: 'r3', log_date: '2026-09-15', status: 'frozen' }),
      ]

      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.totalActive).toBe(2)
      expect(result.completedCount).toBe(2)
      expect(result.percent).toBe(100)
      expect(result.status).toBe('completed')
      expect(result.isPerfectDay).toBe(true)
      expect(result.frozenCount).toBe(1)
      expect(result.isFrozenDay).toBe(false)
    })

    it('14g. Tüm aktif rutinler dondurulduğunda gün "Mola / Donduruldu" nötr kalmalı', () => {
      const routines = [
        createRoutine({ id: 'r1' }),
        createRoutine({ id: 'r2' }),
      ]

      // İki rutin de donduruldu
      const logs = [
        createLog({ id: 'l1', routine_id: 'r1', log_date: '2026-09-15', status: 'frozen' }),
        createLog({ id: 'l2', routine_id: 'r2', log_date: '2026-09-15', status: 'frozen' }),
      ]

      const result = calculateDailyCompletion(routines, logs, '2026-09-15')
      expect(result.totalActive).toBe(0)
      expect(result.completedCount).toBe(0)
      expect(result.percent).toBe(0)
      expect(result.status).toBe('none')
      expect(result.isPerfectDay).toBe(false)
      expect(result.frozenCount).toBe(2)
      expect(result.isFrozenDay).toBe(true)
    })

    it('14h. Dondurulan rutin streak serisini bozmadan korumalı', () => {
      // Dün ve önceki gün tamamlandı, bugün donduruldu
      const logs = [
        createLog({ id: 'l1', routine_id: 'r1', log_date: '2026-09-13', status: 'completed' }),
        createLog({ id: 'l2', routine_id: 'r1', log_date: '2026-09-14', status: 'completed' }),
        createLog({ id: 'l3', routine_id: 'r1', log_date: '2026-09-15', status: 'frozen' }),
      ]

      const streak = calculateStreak('r1', logs, '2026-09-15')
      expect(streak.currentStreak).toBe(3)
      expect(streak.isCracked).toBe(false)
    })
  })

  describe('getDailyCompletionStatus', () => {
    it('sınır değeri: %100 completed olmalı', () => {
      expect(getDailyCompletionStatus(100, 1)).toBe('completed')
      expect(getDailyCompletionStatus(105, 1)).toBe('completed')
    })

    it('sınır değeri: %99 partial olmalı', () => {
      expect(getDailyCompletionStatus(99, 1)).toBe('partial')
    })

    it('sınır değeri: %50 partial olmalı', () => {
      expect(getDailyCompletionStatus(50, 1)).toBe('partial')
    })

    it('sınır değeri: %49 insufficient olmalı (en az 1 rutin yapıldığında)', () => {
      expect(getDailyCompletionStatus(49, 1)).toBe('insufficient')
    })

    it('sınır değeri: %1 insufficient olmalı (en az 1 rutin yapıldığında)', () => {
      expect(getDailyCompletionStatus(1, 1)).toBe('insufficient')
    })

    it('sınır değeri: %0 ve aktivite yoksa none olmalı', () => {
      expect(getDailyCompletionStatus(0, 0)).toBe('none')
      expect(getDailyCompletionStatus(0)).toBe('none')
      expect(getDailyCompletionStatus(49, 0)).toBe('none')
      expect(getDailyCompletionStatus(-10, 0)).toBe('none')
    })
  })

  describe('getRoutineStartDate', () => {
    it('created_at tarihini YYYY-MM-DD olarak almalı', () => {
      const routine = createRoutine({ created_at: '2026-09-10T14:30:00Z' })
      expect(getRoutineStartDate(routine)).toBe('2026-09-10')
    })

    it('explicit start_date varsa created_at yerine onu önceliklendirmeli', () => {
      const routine = { ...createRoutine({ created_at: '2026-09-10T14:30:00Z' }), start_date: '2026-09-01' }
      expect(getRoutineStartDate(routine)).toBe('2026-09-01')
    })
  })

  describe('DAILY_COMPLETION_META', () => {
    it('3 seviyenin Türkçe etiketlerini ve stillerini doğru içermeli', () => {
      expect(DAILY_COMPLETION_META.completed.label).toBe('Tamamlandı')
      expect(DAILY_COMPLETION_META.partial.label).toBe('Kısmi')
      expect(DAILY_COMPLETION_META.insufficient.label).toBe('Yetersiz')
      expect(DAILY_COMPLETION_META.none.label).toBe('Aktivite Yok')

      expect(DAILY_COMPLETION_META.completed.color).toContain('emerald')
      expect(DAILY_COMPLETION_META.partial.color).toContain('amber')
      expect(DAILY_COMPLETION_META.insufficient.color).toContain('rose')
      expect(DAILY_COMPLETION_META.none.color).toContain('muted')
    })
  })

  describe('generateWeeklyDaySummaries', () => {
    it('15. Seçili tarihe göre 7 günlük doğru tarih şeridini üretmeli', () => {
      vi.setSystemTime(new Date('2026-09-15T12:00:00'))
      const routines = [createRoutine({ id: 'r1' })]
      const logs: RoutineLog[] = []
      
      const summaries = generateWeeklyDaySummaries('2026-09-15', routines, logs)
      
      expect(summaries).toHaveLength(7)
      expect(summaries[0].date).toBe('2026-09-14')
      expect(summaries[1].date).toBe('2026-09-15')
      expect(summaries[1].isSelected).toBe(true)
      expect(summaries[1].isToday).toBe(true)
    })
  })

  describe('generateMonthCalendar', () => {
    it('16. Aylık takvim grid boyutunu ve taşan günleri doğru hesaplamalı (ör. 28-31 gün + padding)', () => {
      vi.setSystemTime(new Date('2026-09-15T12:00:00'))
      const routines: Routine[] = []
      const logs: RoutineLog[] = []
      
      const days = generateMonthCalendar(2026, 8, routines, logs)
      expect(days.length).toBeGreaterThanOrEqual(30)
      
      expect(days[0].date).toBe('2026-08-31')
      expect(days[0].isCurrentMonth).toBe(false)
      
      expect(days[1].date).toBe('2026-09-01')
      expect(days[1].isCurrentMonth).toBe(true)
    })

    it('17. Tamamlanmış günler için hasCompleted ve isPerfect durumlarını doğru işaretlemeli', () => {
      vi.setSystemTime(new Date('2026-09-15T12:00:00'))
      const routines = [createRoutine({ id: 'r1' }), createRoutine({ id: 'r2' })]
      const logs = [
        createLog({ routine_id: 'r1', log_date: '2026-09-01' }),
        createLog({ routine_id: 'r2', log_date: '2026-09-01' }),
        createLog({ routine_id: 'r1', log_date: '2026-09-02' }),
      ]
      
      const days = generateMonthCalendar(2026, 8, routines, logs)
      
      const sep1 = days.find((d) => d.date === '2026-09-01')
      expect(sep1?.hasCompleted).toBe(true)
      expect(sep1?.isPerfect).toBe(true)
      expect(sep1?.status).toBe('completed')
      expect(sep1?.totalRoutines).toBe(2)
      
      const sep2 = days.find((d) => d.date === '2026-09-02')
      expect(sep2?.hasCompleted).toBe(true)
      expect(sep2?.isPerfect).toBe(false)
      expect(sep2?.status).toBe('partial') // 1 out of 2 = 50% -> partial
      expect(sep2?.totalRoutines).toBe(2)
    })
  })

  describe('generateConstellationGraph', () => {
    it('18. Grafikteki node sayısı aktif rutin sayısına eşit olmalı', () => {
      const routines = [
        createRoutine({ id: 'r1' }),
        createRoutine({ id: 'r2' }),
        createRoutine({ id: 'r3', is_active: false })
      ]
      const graph = generateConstellationGraph(routines, [], '2026-09-15')
      
      expect(graph.nodes).toHaveLength(2)
      expect(graph.edges).toHaveLength(1)
    })

    it('19. Tamamlanmış node\'lar arasındaki edge (bağlantı) isActive=true olmalı', () => {
      const routines = [
        createRoutine({ id: 'r1', order_index: 0 }),
        createRoutine({ id: 'r2', order_index: 1 }),
        createRoutine({ id: 'r3', order_index: 2 })
      ]
      const logs = [
        createLog({ routine_id: 'r1', log_date: '2026-09-15' }),
        createLog({ routine_id: 'r2', log_date: '2026-09-15' })
      ]
      
      const graph = generateConstellationGraph(routines, logs, '2026-09-15')
      
      const r1r2 = graph.edges.find((e) => e.fromId === 'node-r1' && e.toId === 'node-r2')
      const r2r3 = graph.edges.find((e) => e.fromId === 'node-r2' && e.toId === 'node-r3')
      
      expect(r1r2?.isActive).toBe(true)
      expect(r2r3?.isActive).toBe(false)
    })

    it('19b. Başlangıç tarihi gelecekte olan rutinleri takımyıldız grafiğine dahil etmemeli', () => {
      const routines = [
        createRoutine({ id: 'r1', created_at: '2026-09-20T00:00:00Z' }),
        createRoutine({ id: 'r2', created_at: '2026-09-26T00:00:00Z' }),
      ]

      // 24 Eylül'de sadece r1 düğümü olmalı
      const graph24 = generateConstellationGraph(routines, [], '2026-09-24')
      expect(graph24.nodes).toHaveLength(1)
      expect(graph24.nodes[0].routineId).toBe('r1')

      // 26 Eylül'de iki rutin de düğüm olarak yer almalı
      const graph26 = generateConstellationGraph(routines, [], '2026-09-26')
      expect(graph26.nodes).toHaveLength(2)
    })
  })

  describe('Constants', () => {
    it('20. TIME_BLOCK_META 5 zaman dilimini doğru metadatalarla içermeli', () => {
      expect(TIME_BLOCK_META.all_day).toBeDefined()
      expect(TIME_BLOCK_META.morning).toBeDefined()
      expect(TIME_BLOCK_META.afternoon).toBeDefined()
      expect(TIME_BLOCK_META.evening).toBeDefined()
      expect(TIME_BLOCK_META.night).toBeDefined()

      expect(TIME_BLOCK_META.all_day.label).toBe('Tüm Gün')
      expect(TIME_BLOCK_META.all_day.icon).toBeDefined()
      expect(TIME_BLOCK_META.all_day.timeRange).toBeDefined()

      expect(TIME_BLOCK_META.morning.label).toBeDefined()
      expect(TIME_BLOCK_META.morning.icon).toBeDefined()
      expect(TIME_BLOCK_META.morning.timeRange).toBeDefined()
    })

    it('21. INITIAL_SAMPLE_ROUTINES geçerli başlangıç rutin verilerini (id, time_block) barındırmalı', () => {
      expect(INITIAL_SAMPLE_ROUTINES.length).toBeGreaterThan(0)
      INITIAL_SAMPLE_ROUTINES.forEach((r) => {
        expect(r.id).toBeDefined()
        expect(['all_day', 'morning', 'afternoon', 'evening', 'night']).toContain(r.time_block)
        expect(r.title).toBeDefined()
        expect(r.is_active).toBe(true)
      })
    })
  })

  describe('calculateRoutineConsistency', () => {
    it('22. Aktif rutinler için 30 günlük tutarlılığı başlangıç tarihi ve dondurulan günlere göre hesaplar', () => {
      const routines = [
        createRoutine({ id: 'r-new', time_block: 'morning', created_at: '2026-09-11T00:00:00Z' }),
        createRoutine({ id: 'r-old', time_block: 'evening', created_at: '2026-08-01T00:00:00Z' }),
      ]
      // Reference: 2026-09-15
      // r-new started 2026-09-11 -> 5 days (11,12,13,14,15). 14th is frozen -> 4 eligible days, 2 completed -> %50
      const logs = [
        createLog({ id: 'l1', routine_id: 'r-new', log_date: '2026-09-11', status: 'completed' }),
        createLog({ id: 'l2', routine_id: 'r-new', log_date: '2026-09-14', status: 'frozen' }),
        createLog({ id: 'l3', routine_id: 'r-new', log_date: '2026-09-15', status: 'micro_dose' }),
        // r-old: 30 eligible days, 3 completed -> %10
        createLog({ id: 'l4', routine_id: 'r-old', log_date: '2026-09-13', status: 'completed' }),
        createLog({ id: 'l5', routine_id: 'r-old', log_date: '2026-09-14', status: 'completed' }),
        createLog({ id: 'l6', routine_id: 'r-old', log_date: '2026-09-15', status: 'completed' }),
      ]

      const summary = calculateRoutineConsistency(routines, logs, '2026-09-15', 30)
      expect(summary.items).toHaveLength(2)
      const newItem = summary.items.find((i) => i.routineId === 'r-new')!
      const oldItem = summary.items.find((i) => i.routineId === 'r-old')!

      expect(newItem.eligibleDays).toBe(4)
      expect(newItem.completedDays).toBe(2)
      expect(newItem.consistencyRate).toBe(50)

      expect(oldItem.eligibleDays).toBe(30)
      expect(oldItem.completedDays).toBe(3)
      expect(oldItem.consistencyRate).toBe(10)

      expect(summary.overallRate).toBe(30)
      expect(summary.bestStreak).toBe(3)
    })

    it('23. Aktif rutin yoksa boş özet döner', () => {
      const summary = calculateRoutineConsistency([], [], '2026-09-15', 30)
      expect(summary).toEqual({ items: [], overallRate: 0, bestStreak: 0 })
    })
  })

  describe('Weekly & Custom Day Scheduling', () => {
    it('24. isRoutineScheduledForDate daily, weekdays, weekends ve custom Pazar günlerini doğru kontrol eder', () => {
      const daily = createRoutine({ frequency: 'daily', target_days: [1, 2, 3, 4, 5, 6, 7] })
      const weekdays = createRoutine({ frequency: 'weekdays', target_days: [1, 2, 3, 4, 5] })
      const weekends = createRoutine({ frequency: 'weekends', target_days: [6, 7] })
      const sundayOnly = createRoutine({ frequency: 'custom', target_days: [7] })

      // 2026-12-01 = Salı (2), 2026-11-29 = Pazar (7), 2026-11-28 = Cumartesi (6)
      expect(getIsoWeekday('2026-12-01')).toBe(2)
      expect(getIsoWeekday('2026-11-29')).toBe(7)
      expect(getRoutineScheduledDays(sundayOnly)).toEqual([7])
      expect(formatRoutineScheduleLabel(sundayOnly)).toBe('Paz')
      expect(formatRoutineScheduleLabel(weekdays)).toBe('Hafta İçi')

      expect(isRoutineScheduledForDate(daily, '2026-12-01')).toBe(true)
      expect(isRoutineScheduledForDate(weekdays, '2026-12-01')).toBe(true)
      expect(isRoutineScheduledForDate(weekdays, '2026-11-29')).toBe(false)
      expect(isRoutineScheduledForDate(weekends, '2026-11-28')).toBe(true)
      expect(isRoutineScheduledForDate(weekends, '2026-12-01')).toBe(false)
      expect(isRoutineScheduledForDate(sundayOnly, '2026-12-01')).toBe(false)
      expect(isRoutineScheduledForDate(sundayOnly, '2026-11-29')).toBe(true)
    })

    it('25. Pazar rutini Salı günü günlük tamamlama paydasına ve zaman bloğuna girmez, Pazar günü girer', () => {
      const routines = [
        createRoutine({ id: 'r-daily', time_block: 'evening', frequency: 'daily', created_at: '2026-11-01T00:00:00Z' }),
        createRoutine({ id: 'r-sunday', time_block: 'evening', frequency: 'custom', target_days: [7], created_at: '2026-11-01T00:00:00Z' }),
      ]
      const logs = [
        createLog({ id: 'l1', routine_id: 'r-daily', log_date: '2026-12-01', status: 'completed' }),
      ]

      expect(filterRoutinesByTimeBlock(routines, 'evening', '2026-12-01').map((r) => r.id)).toEqual(['r-daily'])
      expect(filterRoutinesByTimeBlock(routines, 'evening', '2026-11-29').map((r) => r.id)).toEqual(['r-daily', 'r-sunday'])

      const tuesdayCompletion = calculateDailyCompletion(routines, logs, '2026-12-01')
      expect(tuesdayCompletion.totalActive).toBe(1)
      expect(tuesdayCompletion.percent).toBe(100)

      const sundayCompletion = calculateDailyCompletion(routines, [], '2026-11-29')
      expect(sundayCompletion.totalActive).toBe(2)
      expect(sundayCompletion.percent).toBe(0)
    })

    it('26. Pazar rutini 3 Pazar üst üste yapıldığında aradaki günler seriyi kırmaz (Salı günü bile seri 3 kalır)', () => {
      const sundayRoutine = createRoutine({
        id: 'r-sunday',
        frequency: 'custom',
        target_days: [7],
        created_at: '2026-11-01T00:00:00Z',
      })
      const logs = [
        createLog({ id: 'l1', routine_id: 'r-sunday', log_date: '2026-11-15', status: 'completed' }),
        createLog({ id: 'l2', routine_id: 'r-sunday', log_date: '2026-11-22', status: 'completed' }),
        createLog({ id: 'l3', routine_id: 'r-sunday', log_date: '2026-11-29', status: 'completed' }),
      ]

      const onSunday = calculateStreak('r-sunday', logs, '2026-11-29', sundayRoutine)
      expect(onSunday.currentStreak).toBe(3)
      expect(onSunday.longestStreak).toBe(3)

      const onTuesday = calculateStreak('r-sunday', logs, '2026-12-01', sundayRoutine)
      expect(onTuesday.currentStreak).toBe(3)
      expect(onTuesday.longestStreak).toBe(3)
    })

    it('27. calculateRoutineConsistency yalnızca planlı günleri eligibleDays sayar', () => {
      const sundayRoutine = createRoutine({
        id: 'r-sunday',
        frequency: 'custom',
        target_days: [7],
        created_at: '2026-11-01T00:00:00Z',
      })
      // 2026-11-02 (Pzt) .. 2026-12-01 (Sal) = 30 günde 4 Pazar var: 8, 15, 22, 29 Kasım
      const logs = [
        createLog({ id: 'l1', routine_id: 'r-sunday', log_date: '2026-11-15', status: 'completed' }),
        createLog({ id: 'l2', routine_id: 'r-sunday', log_date: '2026-11-22', status: 'completed' }),
        createLog({ id: 'l3', routine_id: 'r-sunday', log_date: '2026-11-29', status: 'completed' }),
      ]

      const summary = calculateRoutineConsistency([sundayRoutine], logs, '2026-12-01', 30)
      expect(summary.items[0].eligibleDays).toBe(4)
      expect(summary.items[0].completedDays).toBe(3)
      expect(summary.items[0].consistencyRate).toBe(75)
      expect(summary.items[0].currentStreak).toBe(3)
    })
  })

  describe('İsteğe Bağlı (Bonus) Rutinler (is_optional)', () => {
    it('28. yapılmayan isteğe bağlı rutin günlük oranı düşürmez ve Kusursuz Gün durumunu bozmaz', () => {
      const routines = [
        createRoutine({ id: 'r-req', is_optional: false }),
        createRoutine({ id: 'r-opt', title: 'Cumartesi Bonus', is_optional: true }),
      ]
      const logs = [
        createLog({ id: 'l1', routine_id: 'r-req', log_date: '2026-12-05', status: 'completed' }),
      ]

      const completion = calculateDailyCompletion(routines, logs, '2026-12-05')
      expect(completion.totalActive).toBe(1)
      expect(completion.completedCount).toBe(1)
      expect(completion.optionalCount).toBe(1)
      expect(completion.bonusCompletedCount).toBe(0)
      expect(completion.percent).toBe(100)
      expect(completion.isPerfectDay).toBe(true)
      expect(completion.status).toBe('completed')
    })

    it('29. tamamlanan isteğe bağlı rutin bonusCompletedCount değerini artırır', () => {
      const routines = [
        createRoutine({ id: 'r-req', is_optional: false }),
        createRoutine({ id: 'r-opt', title: 'Cumartesi Bonus', is_optional: true }),
      ]
      const logs = [
        createLog({ id: 'l1', routine_id: 'r-req', log_date: '2026-12-05', status: 'completed' }),
        createLog({ id: 'l2', routine_id: 'r-opt', log_date: '2026-12-05', status: 'micro_dose' }),
      ]

      const completion = calculateDailyCompletion(routines, logs, '2026-12-05')
      expect(completion.totalActive).toBe(1)
      expect(completion.completedCount).toBe(1)
      expect(completion.bonusCompletedCount).toBe(1)
      expect(completion.percent).toBe(100)
      expect(completion.isPerfectDay).toBe(true)
    })

    it('30. yalnızca isteğe bağlı rutin bulunan günde 0 vs 1 tamamlanma doğru hesaplanır', () => {
      const routines = [
        createRoutine({ id: 'r-opt', title: 'Sadece Bonus', is_optional: true }),
      ]

      const noneDone = calculateDailyCompletion(routines, [], '2026-12-05')
      expect(noneDone.totalActive).toBe(0)
      expect(noneDone.optionalCount).toBe(1)
      expect(noneDone.bonusCompletedCount).toBe(0)
      expect(noneDone.percent).toBe(0)
      expect(noneDone.isPerfectDay).toBe(false)
      expect(noneDone.status).toBe('none')

      const oneDone = calculateDailyCompletion(
        routines,
        [createLog({ id: 'l1', routine_id: 'r-opt', log_date: '2026-12-05', status: 'completed' })],
        '2026-12-05'
      )
      expect(oneDone.totalActive).toBe(0)
      expect(oneDone.optionalCount).toBe(1)
      expect(oneDone.bonusCompletedCount).toBe(1)
      expect(oneDone.percent).toBe(100)
      expect(oneDone.isPerfectDay).toBe(true)
      expect(oneDone.status).toBe('completed')
    })

    it('31. calculateRoutineConsistency overallRate hesabında isteğe bağlı rutinleri dışlar', () => {
      const routines = [
        createRoutine({
          id: 'r-req',
          title: 'Zorunlu',
          is_optional: false,
          created_at: '2026-11-30T00:00:00Z',
        }),
        createRoutine({
          id: 'r-opt',
          title: 'Bonus',
          is_optional: true,
          created_at: '2026-11-30T00:00:00Z',
        }),
      ]
      // 2026-11-30 .. 2026-12-01 = 2 eligible day
      const logs = [
        createLog({ id: 'l1', routine_id: 'r-req', log_date: '2026-11-30', status: 'completed' }),
        createLog({ id: 'l2', routine_id: 'r-req', log_date: '2026-12-01', status: 'completed' }),
      ]

      const summary = calculateRoutineConsistency(routines, logs, '2026-12-01', 30)
      expect(summary.overallRate).toBe(100)
      const optItem = summary.items.find((i) => i.routineId === 'r-opt')
      expect(optItem?.isOptional).toBe(true)
      expect(optItem?.consistencyRate).toBe(0)
    })

    it('32. filterRoutinesByTimeBlock all_day zaman dilimindeki rutinleri doğru filtreler', () => {
      const routines = [
        createRoutine({ id: 'r-allday', title: 'Temiz Beslen', time_block: 'all_day', order_index: 0 }),
        createRoutine({ id: 'r-morning', title: 'Sabah Tartı', time_block: 'morning', order_index: 1 }),
      ]
      expect(filterRoutinesByTimeBlock(routines, 'all_day', '2026-12-05').map((r) => r.id)).toEqual([
        'r-allday',
      ])
      expect(filterRoutinesByTimeBlock(routines, 'morning', '2026-12-05').map((r) => r.id)).toEqual([
        'r-morning',
      ])
    })
  })
})
