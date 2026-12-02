import type { YearlyGoal } from '@/types/database'

export type GoalCategory = YearlyGoal['category']
export type GoalQuarter = YearlyGoal['quarter']
export type GoalStatus = YearlyGoal['status']
export type GoalDirection = YearlyGoal['direction']

export const GOAL_CATEGORIES: GoalCategory[] = [
  'Finans',
  'İş & Ürün',
  'Sağlık',
  'Kişisel',
  'Öğrenme',
]

export const GOAL_QUARTERS: GoalQuarter[] = ['Yıl Boyu', 'Q1', 'Q2', 'Q3', 'Q4']

export const GOAL_STATUSES: GoalStatus[] = ['Aktif', 'Tamamlandı', 'Ertelendi']

export const GOAL_UNIT_PRESETS: string[] = [
  'Adet',
  '%',
  '₺',
  'USD',
  'Saat',
  'Km',
  'Kitap',
  'Gün',
]

/**
 * Hedef değerine ulaşılıp ulaşılmadığını yön (increase / decrease) bilgisine göre kontrol eder.
 */
export function isGoalTargetReached(
  goal: Pick<YearlyGoal, 'current_value' | 'target_value'> & {
    direction?: GoalDirection | null
  }
): boolean {
  const target = Number(goal.target_value)
  const current = Number(goal.current_value)
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(current)) return false
  if (goal.direction === 'decrease') {
    return current <= target
  }
  return current >= target
}

/**
 * Hedef ilerleme yüzdesini 0-100 arasında tam sayı olarak hesaplar.
 * Durum 'Tamamlandı' ise her zaman 100 döner.
 * Azaltma (decrease) hedeflerinde başlangıç değerinden hedefe inişi hesaplar.
 */
export function calculateGoalProgress(
  goal: Pick<YearlyGoal, 'current_value' | 'target_value' | 'status'> & {
    direction?: GoalDirection | null
    start_value?: number | null
  }
): number {
  if (goal.status === 'Tamamlandı') return 100
  const target = Number(goal.target_value)
  const current = Number(goal.current_value)
  if (!Number.isFinite(target) || target <= 0) return 0
  if (!Number.isFinite(current) || current < 0) return 0

  if (goal.direction === 'decrease') {
    if (current <= target) return 100
    const start =
      goal.start_value != null && Number.isFinite(Number(goal.start_value))
        ? Number(goal.start_value)
        : current
    if (start <= target) return 0
    const gained = Math.round((start - current) * 100)
    const span = Math.round((start - target) * 100)
    if (span <= 0) return 0
    return Math.min(100, Math.max(0, Math.round((gained / span) * 100)))
  }

  if (current <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((current / target) * 100)))
}

/**
 * Birim ve hedef büyüklüğüne göre hızlı adım önerir.
 */
export function getNextGoalStep(unit: string, targetValue: number): number {
  const normalized = (unit || '').trim().toLowerCase()
  const target = Number(targetValue)
  if (normalized === '%') return 10
  if (normalized === 'kg' || normalized === 'kilo') return 0.5
  if (normalized === '₺' || normalized === 'tl' || normalized === 'try' || normalized === 'usd' || normalized === 'eur') {
    if (!Number.isFinite(target) || target <= 0) return 100
    if (target >= 100000) return 10000
    if (target >= 10000) return 1000
    if (target >= 1000) return 100
    return Math.max(1, Math.round(target / 10))
  }
  return 1
}

export interface YearlyGoalsSummary {
  total: number
  completed: number
  active: number
  deferred: number
  averageProgress: number
  byCategory: Record<GoalCategory, { total: number; completed: number }>
}

/**
 * Seçilen yılın hedefleri için özet istatistikleri hesaplar.
 */
export function summarizeYearlyGoals(goals: YearlyGoal[], year: number): YearlyGoalsSummary {
  const yearGoals = goals.filter((g) => g.year === year)
  const byCategory: Record<GoalCategory, { total: number; completed: number }> = {
    Finans: { total: 0, completed: 0 },
    'İş & Ürün': { total: 0, completed: 0 },
    Sağlık: { total: 0, completed: 0 },
    Kişisel: { total: 0, completed: 0 },
    Öğrenme: { total: 0, completed: 0 },
  }

  let completed = 0
  let active = 0
  let deferred = 0
  let progressSum = 0

  for (const goal of yearGoals) {
    if (goal.status === 'Tamamlandı') completed++
    else if (goal.status === 'Ertelendi') deferred++
    else active++

    progressSum += calculateGoalProgress(goal)

    if (byCategory[goal.category]) {
      byCategory[goal.category].total++
      if (goal.status === 'Tamamlandı') {
        byCategory[goal.category].completed++
      }
    }
  }

  return {
    total: yearGoals.length,
    completed,
    active,
    deferred,
    averageProgress: yearGoals.length > 0 ? Math.round(progressSum / yearGoals.length) : 0,
    byCategory,
  }
}

/**
 * Hedefin sayısal ilerleme barı gösterip göstermeyeceğini belirler.
 * Tekil ("yapıldı / yapılmadı") hedefler (target=1, unit='Adet') sade tikli satır olarak kalır.
 */
export function isMeasurableGoal(
  goal: Pick<YearlyGoal, 'target_value' | 'unit'>
): boolean {
  const target = Number(goal.target_value)
  const unit = (goal.unit || '').trim()
  if (Number.isFinite(target) && target > 1) return true
  if (unit !== '' && unit !== 'Adet') return true
  return false
}

/**
 * Sayıyı okunaklı biçimde formatlar (tam sayıysa küsüratsız, değilse en fazla 2 ondalık).
 */
export function formatGoalNumber(val: number): string {
  const num = Number(val)
  if (!Number.isFinite(num)) return '0'
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(num)
}
