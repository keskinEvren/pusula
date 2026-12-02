import { describe, it, expect } from 'vitest'
import {
  calculateGoalProgress,
  getNextGoalStep,
  isGoalTargetReached,
  isMeasurableGoal,
  summarizeYearlyGoals,
  formatGoalNumber,
} from '@/lib/goals-engine'
import type { YearlyGoal } from '@/types/database'

function makeGoal(overrides: Partial<YearlyGoal> = {}): YearlyGoal {
  return {
    id: 'goal-1',
    user_id: 'user-1',
    year: 2026,
    title: 'Test Hedefi',
    category: 'İş & Ürün',
    quarter: 'Yıl Boyu',
    target_value: 10,
    current_value: 0,
    start_value: null,
    direction: 'increase',
    unit: 'Adet',
    status: 'Aktif',
    project_id: null,
    note: null,
    sort_order: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('goals-engine', () => {
  describe('calculateGoalProgress', () => {
    it('normal ilerleme yüzdesini tam sayı olarak hesaplar', () => {
      expect(calculateGoalProgress({ current_value: 3, target_value: 10, status: 'Aktif' })).toBe(30)
      expect(calculateGoalProgress({ current_value: 1, target_value: 3, status: 'Aktif' })).toBe(33)
    })

    it('hedef aşımında 100 ile sınırlar', () => {
      expect(calculateGoalProgress({ current_value: 15, target_value: 10, status: 'Aktif' })).toBe(100)
    })

    it('durum Tamamlandı ise mevcut değerden bağımsız 100 döner', () => {
      expect(calculateGoalProgress({ current_value: 0, target_value: 10, status: 'Tamamlandı' })).toBe(100)
    })

    it('sıfır/negatif hedef veya negatif mevcut değerde güvenli 0 döner', () => {
      expect(calculateGoalProgress({ current_value: 5, target_value: 0, status: 'Aktif' })).toBe(0)
      expect(calculateGoalProgress({ current_value: -2, target_value: 10, status: 'Aktif' })).toBe(0)
    })

    it('azaltma (decrease) hedeflerinde başlangıç değerinden hedefe ilerlemeyi doğru hesaplar', () => {
      expect(
        calculateGoalProgress({
          direction: 'decrease',
          start_value: 95,
          current_value: 91.2,
          target_value: 87,
          status: 'Aktif',
        })
      ).toBe(48)
      expect(
        calculateGoalProgress({
          direction: 'decrease',
          start_value: null,
          current_value: 91.2,
          target_value: 87,
          status: 'Aktif',
        })
      ).toBe(0)
      expect(
        calculateGoalProgress({
          direction: 'decrease',
          start_value: 95,
          current_value: 87,
          target_value: 87,
          status: 'Aktif',
        })
      ).toBe(100)
      expect(
        calculateGoalProgress({
          direction: 'decrease',
          start_value: 95,
          current_value: 97,
          target_value: 87,
          status: 'Aktif',
        })
      ).toBe(0)
    })
  })

  describe('isGoalTargetReached', () => {
    it('artırma ve azaltma hedeflerinde hedefe ulaşımı doğru kontrol eder', () => {
      expect(isGoalTargetReached({ current_value: 10, target_value: 10, direction: 'increase' })).toBe(true)
      expect(isGoalTargetReached({ current_value: 9, target_value: 10, direction: 'increase' })).toBe(false)
      expect(isGoalTargetReached({ current_value: 91.2, target_value: 87, direction: 'decrease' })).toBe(false)
      expect(isGoalTargetReached({ current_value: 87, target_value: 87, direction: 'decrease' })).toBe(true)
      expect(isGoalTargetReached({ current_value: 85, target_value: 87, direction: 'decrease' })).toBe(true)
    })
  })

  describe('getNextGoalStep', () => {
    it('yüzde için 10, kilo için 0.5, adet için 1, para birimleri için ölçekli adım önerir', () => {
      expect(getNextGoalStep('%', 100)).toBe(10)
      expect(getNextGoalStep('Kilo', 87)).toBe(0.5)
      expect(getNextGoalStep('kg', 87)).toBe(0.5)
      expect(getNextGoalStep('Kitap', 12)).toBe(1)
      expect(getNextGoalStep('₺', 50000)).toBe(1000)
      expect(getNextGoalStep('USD', 200000)).toBe(10000)
      expect(getNextGoalStep('₺', 500)).toBe(50)
    })
  })

  describe('summarizeYearlyGoals', () => {
    it('seçili yıla göre filtreler ve durum/kategori özetini hesaplar', () => {
      const goals: YearlyGoal[] = [
        makeGoal({ id: '1', year: 2026, category: 'Finans', current_value: 50, target_value: 100, status: 'Aktif' }),
        makeGoal({ id: '2', year: 2026, category: 'İş & Ürün', current_value: 2, target_value: 2, status: 'Tamamlandı' }),
        makeGoal({ id: '3', year: 2026, category: 'Sağlık', current_value: 0, target_value: 10, status: 'Ertelendi' }),
        makeGoal({ id: '4', year: 2025, category: 'Finans', current_value: 10, target_value: 10, status: 'Tamamlandı' }),
      ]

      const summary = summarizeYearlyGoals(goals, 2026)
      expect(summary.total).toBe(3)
      expect(summary.active).toBe(1)
      expect(summary.completed).toBe(1)
      expect(summary.deferred).toBe(1)
      expect(summary.averageProgress).toBe(50) // (50 + 100 + 0) / 3
      expect(summary.byCategory.Finans).toEqual({ total: 1, completed: 0 })
      expect(summary.byCategory['İş & Ürün']).toEqual({ total: 1, completed: 1 })
    })

    it('boş listede 0 değerleri döner', () => {
      const summary = summarizeYearlyGoals([], 2026)
      expect(summary.total).toBe(0)
      expect(summary.averageProgress).toBe(0)
    })
  })

  describe('isMeasurableGoal', () => {
    it('tekil hedeflerde false, sayısal hedeflerde true döner', () => {
      expect(isMeasurableGoal({ target_value: 1, unit: 'Adet' })).toBe(false)
      expect(isMeasurableGoal({ target_value: 1, unit: '' })).toBe(false)
      expect(isMeasurableGoal({ target_value: 12, unit: 'Adet' })).toBe(true)
      expect(isMeasurableGoal({ target_value: 800000, unit: '₺' })).toBe(true)
      expect(isMeasurableGoal({ target_value: 1, unit: '%' })).toBe(true)
    })
  })

  describe('formatGoalNumber', () => {
    it('sayıyı Türkçe formata göre biçimlendirir', () => {
      expect(formatGoalNumber(12)).toBe('12')
      expect(formatGoalNumber(12.5)).toBe('12,5')
      expect(formatGoalNumber(Number.NaN)).toBe('0')
    })
  })
})
