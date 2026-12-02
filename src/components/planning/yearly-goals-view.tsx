'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Target,
  Plus,
  Minus,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Circle,
  Edit2,
  Trash2,
  FolderKanban,
  SlidersHorizontal,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { isMissingRelationError, requireMutationData } from '@/lib/supabase/mutation'
import {
  GOAL_CATEGORIES,
  calculateGoalProgress,
  formatGoalNumber,
  getNextGoalStep,
  isGoalTargetReached,
  isMeasurableGoal,
  summarizeYearlyGoals,
  type GoalCategory,
  type GoalDirection,
  type GoalStatus,
} from '@/lib/goals-engine'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/ui/modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/lib/toast-context'
import { cn } from '@/lib/utils'
import type { Project, YearlyGoal } from '@/types/database'

interface YearlyGoalsViewProps {
  goals: YearlyGoal[]
  projects: Project[]
  onRefresh: () => Promise<void>
}

interface GoalFormState {
  year: number
  title: string
  category: GoalCategory
  hasMetric: boolean
  direction: GoalDirection
  start_value: string
  current_value: string
  target_value: string
  unit: string
  project_id: string
  note: string
}

const CATEGORY_BADGE_STYLE: Record<GoalCategory, string> = {
  Finans: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  'İş & Ürün': 'border-primary/30 bg-primary/10 text-primary',
  Sağlık: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
  Kişisel: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  Öğrenme: 'border-sky-500/30 bg-sky-500/10 text-sky-400',
}

function buildEmptyForm(year: number): GoalFormState {
  return {
    year,
    title: '',
    category: 'İş & Ürün',
    hasMetric: false,
    direction: 'increase',
    start_value: '',
    current_value: '0',
    target_value: '100',
    unit: '₺',
    project_id: '',
    note: '',
  }
}

export function YearlyGoalsView({ goals, projects, onRefresh }: YearlyGoalsViewProps) {
  const { toast } = useToast()
  const currentYear = new Date().getFullYear()
  const [selectedYear, setSelectedYear] = useState<number>(currentYear)
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | GoalCategory>('ALL')

  // Inline Quick Add State
  const [quickTitle, setQuickTitle] = useState('')
  const [quickCategory, setQuickCategory] = useState<GoalCategory>('İş & Ürün')
  const [quickSubmitting, setQuickSubmitting] = useState(false)

  // Compact Create / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingGoal, setEditingGoal] = useState<YearlyGoal | null>(null)
  const [form, setForm] = useState<GoalFormState>(() => buildEmptyForm(currentYear))
  const [submitting, setSubmitting] = useState(false)

  // Quick Row Action
  const [busyGoalId, setBusyGoalId] = useState<string | null>(null)

  // Delete Confirm
  const [deleteTarget, setDeleteTarget] = useState<YearlyGoal | null>(null)
  const [deleting, setDeleting] = useState(false)

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])

  const summary = useMemo(
    () => summarizeYearlyGoals(goals, selectedYear),
    [goals, selectedYear]
  )

  const filteredGoals = useMemo(() => {
    return goals
      .filter((g) => g.year === selectedYear)
      .filter((g) => (categoryFilter === 'ALL' ? true : g.category === categoryFilter))
      .sort((a, b) => {
        const aDone = a.status === 'Tamamlandı' ? 1 : 0
        const bDone = b.status === 'Tamamlandı' ? 1 : 0
        if (aDone !== bDone) return aDone - bDone
        return a.created_at.localeCompare(b.created_at)
      })
  }, [goals, selectedYear, categoryFilter])

  const openCreateModal = () => {
    setEditingGoal(null)
    setForm(buildEmptyForm(selectedYear))
    setIsModalOpen(true)
  }

  const openEditModal = (goal: YearlyGoal) => {
    const measurable = isMeasurableGoal(goal)
    const dir: GoalDirection = goal.direction === 'decrease' ? 'decrease' : 'increase'
    setEditingGoal(goal)
    setForm({
      year: goal.year,
      title: goal.title,
      category: goal.category,
      hasMetric: measurable,
      direction: dir,
      start_value:
        goal.start_value != null
          ? String(goal.start_value)
          : dir === 'decrease'
            ? String(goal.current_value)
            : '',
      current_value: measurable ? String(goal.current_value) : '0',
      target_value: measurable ? String(goal.target_value) : '100',
      unit: measurable ? goal.unit : '₺',
      project_id: goal.project_id || '',
      note: goal.note || '',
    })
    setIsModalOpen(true)
  }

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!quickTitle.trim()) return

    setQuickSubmitting(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum bulunamadı.')

      const result = await supabase
        .from('yearly_goals')
        .insert({
          user_id: user.id,
          year: selectedYear,
          title: quickTitle.trim(),
          category: quickCategory,
          quarter: 'Yıl Boyu',
          target_value: 1,
          current_value: 0,
          unit: 'Adet',
          status: 'Aktif',
        })
        .select('id')
        .single()

      if (result.error && isMissingRelationError(result.error)) {
        toast.error('yearly_goals tablosu henüz oluşturulmamış (042_yearly_goals.sql migrasyonunu çalıştırın).')
        return
      }
      requireMutationData(result, 'Hedef eklenemedi.')
      setQuickTitle('')
      toast.success(`${selectedYear} hedefine eklendi.`)
      await onRefresh()
    } catch (err: any) {
      toast.error(err?.message || 'Hedef eklenemedi.')
    } finally {
      setQuickSubmitting(false)
    }
  }

  const handleSaveModalGoal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) {
      toast.warning('Lütfen bir hedef başlığı girin.')
      return
    }

    let targetNum = 1
    let currentNum = editingGoal?.status === 'Tamamlandı' ? 1 : 0
    let startNum: number | null = null
    let unitStr = 'Adet'
    const nextDirection: GoalDirection = form.hasMetric ? form.direction : 'increase'

    if (form.hasMetric) {
      targetNum = Number(form.target_value)
      currentNum = Number(form.current_value)
      unitStr = form.unit.trim() || 'Adet'
      if (!Number.isFinite(targetNum) || targetNum <= 0) {
        toast.warning('Hedef değer sıfırdan büyük olmalıdır.')
        return
      }
      if (!Number.isFinite(currentNum) || currentNum < 0) {
        toast.warning('Mevcut değer negatif olamaz.')
        return
      }
      if (nextDirection === 'decrease') {
        const parsedStart = form.start_value.trim() !== '' ? Number(form.start_value) : currentNum
        if (!Number.isFinite(parsedStart) || parsedStart < 0) {
          toast.warning('Başlangıç değeri negatif olamaz.')
          return
        }
        startNum = parsedStart
      }
    }

    const nextStatus: GoalStatus =
      form.hasMetric && isGoalTargetReached({ current_value: currentNum, target_value: targetNum, direction: nextDirection })
        ? 'Tamamlandı'
        : editingGoal?.status === 'Tamamlandı' && !form.hasMetric
        ? 'Tamamlandı'
        : 'Aktif'

    setSubmitting(true)
    try {
      const supabase = createClient()
      const payload = {
        year: form.year,
        title: form.title.trim(),
        category: form.category,
        quarter: editingGoal?.quarter || ('Yıl Boyu' as const),
        target_value: targetNum,
        current_value: currentNum,
        start_value: startNum,
        direction: nextDirection,
        unit: unitStr,
        status: nextStatus,
        project_id: form.project_id || null,
        note: form.note.trim() || null,
        updated_at: new Date().toISOString(),
      }

      if (editingGoal) {
        const result = await supabase
          .from('yearly_goals')
          .update(payload)
          .eq('id', editingGoal.id)
          .select('id')
          .single()
        if (result.error && isMissingRelationError(result.error)) {
          toast.error('yearly_goals tablosu henüz oluşturulmamış (042_yearly_goals.sql migrasyonunu çalıştırın).')
          return
        }
        requireMutationData(result, 'Hedef güncellenemedi.')
        toast.success('Hedef güncellendi.')
      } else {
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user) throw new Error('Oturum bulunamadı.')

        const result = await supabase
          .from('yearly_goals')
          .insert({
            ...payload,
            user_id: user.id,
          })
          .select('id')
          .single()
        if (result.error && isMissingRelationError(result.error)) {
          toast.error('yearly_goals tablosu henüz oluşturulmamış (042_yearly_goals.sql migrasyonunu çalıştırın).')
          return
        }
        requireMutationData(result, 'Hedef eklenemedi.')
        toast.success(`${form.year} hedefi eklendi!`)
      }

      setIsModalOpen(false)
      setSelectedYear(form.year)
      await onRefresh()
    } catch (err: any) {
      toast.error(err?.message || 'Hedef kaydedilirken bir hata oluştu.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleToggleComplete = async (goal: YearlyGoal) => {
    const nextStatus: GoalStatus = goal.status === 'Tamamlandı' ? 'Aktif' : 'Tamamlandı'
    const measurable = isMeasurableGoal(goal)
    const isDecrease = goal.direction === 'decrease'
    let nextValue: number

    if (nextStatus === 'Tamamlandı') {
      nextValue = isDecrease
        ? Math.min(Number(goal.current_value), Number(goal.target_value))
        : Math.max(Number(goal.current_value), Number(goal.target_value))
    } else if (measurable) {
      if (isDecrease) {
        nextValue =
          Number(goal.current_value) <= Number(goal.target_value)
            ? goal.start_value != null
              ? Number(goal.start_value)
              : Number(goal.current_value)
            : Number(goal.current_value)
      } else {
        nextValue =
          Number(goal.current_value) >= Number(goal.target_value)
            ? 0
            : Number(goal.current_value)
      }
    } else {
      nextValue = 0
    }

    setBusyGoalId(goal.id)
    try {
      const supabase = createClient()
      const result = await supabase
        .from('yearly_goals')
        .update({
          status: nextStatus,
          current_value: nextValue,
          updated_at: new Date().toISOString(),
        })
        .eq('id', goal.id)
        .select('id')
        .single()
      requireMutationData(result, 'Hedef durumu güncellenemedi.')
      if (nextStatus === 'Tamamlandı') {
        toast.success(`"${goal.title}" tamamlandı!`)
      }
      await onRefresh()
    } catch (err: any) {
      toast.error(err?.message || 'Durum güncellenemedi.')
    } finally {
      setBusyGoalId(null)
    }
  }

  const handleQuickStep = async (goal: YearlyGoal) => {
    const step = getNextGoalStep(goal.unit, Number(goal.target_value))
    const isDecrease = goal.direction === 'decrease'
    const nextValue = isDecrease
      ? Math.max(0, Math.round((Number(goal.current_value) - step) * 100) / 100)
      : Math.round((Number(goal.current_value) + step) * 100) / 100
    const nextStatus: GoalStatus = isGoalTargetReached({
      current_value: nextValue,
      target_value: Number(goal.target_value),
      direction: goal.direction,
    })
      ? 'Tamamlandı'
      : 'Aktif'

    setBusyGoalId(goal.id)
    try {
      const supabase = createClient()
      const result = await supabase
        .from('yearly_goals')
        .update({
          current_value: nextValue,
          status: nextStatus,
          updated_at: new Date().toISOString(),
        })
        .eq('id', goal.id)
        .select('id')
        .single()
      requireMutationData(result, 'İlerleme güncellenemedi.')
      if (nextStatus === 'Tamamlandı' && goal.status !== 'Tamamlandı') {
        toast.success(`"${goal.title}" hedefine ulaşıldı!`)
      } else if (isDecrease) {
        toast.success(`-${formatGoalNumber(step)} ${goal.unit} düşüldü`)
      } else {
        toast.success(`+${formatGoalNumber(step)} ${goal.unit} eklendi`)
      }
      await onRefresh()
    } catch (err: any) {
      toast.error(err?.message || 'İlerleme güncellenemedi.')
    } finally {
      setBusyGoalId(null)
    }
  }

  const handleDeleteGoal = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const supabase = createClient()
      const result = await supabase
        .from('yearly_goals')
        .delete()
        .eq('id', deleteTarget.id)
        .select('id')
        .single()
      requireMutationData(result, 'Hedef silinemedi.')
      toast.success(`"${deleteTarget.title}" silindi.`)
      setDeleteTarget(null)
      await onRefresh()
    } catch (err: any) {
      toast.error(err?.message || 'Hedef silinirken hata oluştu.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Year Bar + Inline Quick Add */}
      <Card className="border-border bg-card shadow-xs">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setSelectedYear((y) => y - 1)}
                  aria-label="Önceki Yıl"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-lg font-bold font-mono px-2 min-w-[68px] text-center text-foreground">
                  {selectedYear}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setSelectedYear((y) => y + 1)}
                  aria-label="Sonraki Yıl"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>

              <Badge variant="outline" className="text-xs font-mono border-primary/25 text-primary">
                {summary.completed} / {summary.total} tamamlandı
              </Badge>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openCreateModal}
              className="gap-1.5 text-xs h-8"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Ölçütlü / Detaylı Ekle
            </Button>
          </div>

          <form onSubmit={handleQuickAdd} className="flex flex-col sm:flex-row gap-2">
            <Input
              placeholder={`${selectedYear} bitmeden neyi başarmak istiyorsun? (Örn: Hızır Global alacağını tahsil et)`}
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              className="text-xs flex-1"
              aria-label="Hızlı yıllık hedef başlığı"
            />
            <Select
              value={quickCategory}
              onChange={(e) => setQuickCategory(e.target.value as GoalCategory)}
              className="text-xs w-full sm:w-36"
              aria-label="Hedef alanı"
            >
              {GOAL_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
            <Button
              type="submit"
              size="sm"
              disabled={quickSubmitting || !quickTitle.trim()}
              className="gap-1.5 text-xs font-semibold shrink-0"
            >
              <Plus className="h-4 w-4" />
              {quickSubmitting ? 'Ekleniyor...' : 'Ekle'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Category Filter Pills */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => setCategoryFilter('ALL')}
          className={cn(
            'px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border',
            categoryFilter === 'ALL'
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-card text-muted-foreground border-border hover:text-foreground'
          )}
        >
          Tümü ({summary.total})
        </button>
        {GOAL_CATEGORIES.map((cat) => {
          const count = summary.byCategory[cat]?.total || 0
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={cn(
                'px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border',
                categoryFilter === cat
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card text-muted-foreground border-border hover:text-foreground'
              )}
            >
              {cat} {count > 0 ? `(${count})` : ''}
            </button>
          )
        })}
      </div>

      {/* Vertical Goal List */}
      {filteredGoals.length === 0 ? (
        <Card className="border-dashed border-border bg-card/40">
          <CardContent className="p-8 text-center space-y-2.5">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Target className="h-5 w-5" />
            </div>
            <p className="text-sm font-semibold text-foreground">
              {selectedYear} yılı için henüz hedef yok
            </p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Tekil kapanışları üstteki kutudan 3 saniyede ekleyin; &ldquo;Araba al&rdquo; gibi büyük hedefler için isterseniz sayısal ölçüt tanımlayın.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="divide-y divide-border/50 rounded-xl border border-border bg-card shadow-xs overflow-hidden">
          {filteredGoals.map((goal) => {
            const measurable = isMeasurableGoal(goal)
            const isDecrease = goal.direction === 'decrease'
            const pct = measurable ? calculateGoalProgress(goal) : 0
            const linkedProject = goal.project_id ? projectMap.get(goal.project_id) : undefined
            const step = measurable ? getNextGoalStep(goal.unit, Number(goal.target_value)) : 1
            const isCompleted = goal.status === 'Tamamlandı'
            const isBusy = busyGoalId === goal.id
            const remainingToReduce =
              isDecrease && !isCompleted && Number(goal.current_value) > Number(goal.target_value)
                ? Math.round((Number(goal.current_value) - Number(goal.target_value)) * 100) / 100
                : 0

            return (
              <div
                key={goal.id}
                className={cn(
                  'p-3.5 sm:px-4 transition-colors hover:bg-muted/20',
                  isCompleted && 'bg-emerald-950/10 opacity-75'
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleComplete(goal)}
                      className={cn(
                        'mt-0.5 shrink-0 transition-colors',
                        isCompleted
                          ? 'text-emerald-400 hover:text-emerald-300'
                          : 'text-muted-foreground hover:text-primary'
                      )}
                      aria-label={isCompleted ? `${goal.title} hedefini aktife al` : `${goal.title} hedefini tamamla`}
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="h-5 w-5" />
                      ) : (
                        <Circle className="h-5 w-5" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={cn(
                            'text-sm font-semibold text-foreground leading-snug',
                            isCompleted && 'line-through text-muted-foreground'
                          )}
                        >
                          {goal.title}
                        </span>
                        <span
                          className={cn(
                            'inline-flex items-center rounded border px-1.5 py-0 text-[11px] font-medium',
                            CATEGORY_BADGE_STYLE[goal.category]
                          )}
                        >
                          {goal.category}
                        </span>
                        {linkedProject && (
                          <Link
                            href={`/projects/${linkedProject.slug}`}
                            className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                          >
                            <FolderKanban className="h-3 w-3" />
                            <span>{linkedProject.name}</span>
                          </Link>
                        )}
                      </div>

                      {goal.note && (
                        <p className="text-xs text-muted-foreground">{goal.note}</p>
                      )}

                      {measurable && (
                        <div className="pt-1.5 space-y-1 max-w-xl">
                          <div className="flex items-center justify-between text-xs font-mono">
                            <span className="text-foreground/90 font-medium">
                              {isDecrease ? (
                                <>
                                  {formatGoalNumber(goal.current_value)} → {formatGoalNumber(goal.target_value)} {goal.unit}
                                  {remainingToReduce > 0 && (
                                    <span className="text-muted-foreground font-normal ml-1.5">
                                      ({formatGoalNumber(remainingToReduce)} {goal.unit} kaldı)
                                    </span>
                                  )}
                                </>
                              ) : (
                                <>
                                  {formatGoalNumber(goal.current_value)} / {formatGoalNumber(goal.target_value)} {goal.unit}
                                </>
                              )}
                            </span>
                            <span className={cn('font-bold', isCompleted ? 'text-emerald-400' : 'text-primary')}>
                              %{pct}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                            <div
                              className={cn(
                                'h-full rounded-full transition-all duration-300',
                                isCompleted ? 'bg-emerald-500' : 'bg-primary'
                              )}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {measurable && !isCompleted && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => handleQuickStep(goal)}
                        className="h-7 px-2 text-[11px] font-mono gap-1 mr-1"
                        title={
                          isDecrease
                            ? `-${formatGoalNumber(step)} ${goal.unit} düş`
                            : `+${formatGoalNumber(step)} ${goal.unit} ekle`
                        }
                      >
                        {isDecrease ? <Minus className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                        {formatGoalNumber(step)} {goal.unit}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      onClick={() => openEditModal(goal)}
                      title="Düzenle"
                      aria-label={`${goal.title} hedefini düzenle`}
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => setDeleteTarget(goal)}
                      title="Sil"
                      aria-label={`${goal.title} hedefini sil`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Compact Create / Edit Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingGoal ? 'Hedefi Düzenle' : `${selectedYear} Yılına Hedef Ekle`}
        description="Başlık ve alanı belirleyin; büyük hedefler için isterseniz sayısal ölçüt açın."
        size="md"
      >
        <form onSubmit={handleSaveModalGoal} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor="goal-title" className="text-xs font-semibold text-muted-foreground">
              Hedef
            </label>
            <Input
              id="goal-title"
              required
              placeholder="Örn: Araba al veya Hızır Global alacağını tahsil et"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              className="text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="goal-category" className="text-xs font-semibold text-muted-foreground">
                Alan
              </label>
              <Select
                id="goal-category"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as GoalCategory }))}
                className="text-xs"
              >
                {GOAL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <label htmlFor="goal-year" className="text-xs font-semibold text-muted-foreground">
                Yıl
              </label>
              <Input
                id="goal-year"
                type="number"
                min={2020}
                max={2100}
                required
                value={form.year}
                onChange={(e) => setForm((f) => ({ ...f, year: Number(e.target.value) || currentYear }))}
                className="text-xs font-mono"
              />
            </div>
          </div>

          {/* Optional Metric Toggle */}
          <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <div>
                <div className="text-xs font-semibold text-foreground">Sayısal ölçüt ekle</div>
                <div className="text-[11px] text-muted-foreground">
                  Birikim, kitap sayısı veya km gibi ilerleme çubuğu takibi gerekiyorsa açın.
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.hasMetric}
                onChange={(e) => setForm((f) => ({ ...f, hasMetric: e.target.checked }))}
                className="h-4 w-4 rounded border-border accent-primary cursor-pointer"
              />
            </label>

            {form.hasMetric && (
              <div className="space-y-3 pt-2 border-t border-border/50">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">Hedef yönü</span>
                  <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, direction: 'increase' }))}
                      className={cn(
                        'px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                        form.direction === 'increase'
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      Artır (↑)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          direction: 'decrease',
                          start_value: f.start_value || f.current_value,
                        }))
                      }
                      className={cn(
                        'px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                        form.direction === 'decrease'
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      Azalt (↓)
                    </button>
                  </div>
                </div>

                <div
                  className={cn(
                    'grid gap-2',
                    form.direction === 'decrease' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                  )}
                >
                  {form.direction === 'decrease' && (
                    <div className="space-y-1">
                      <label htmlFor="goal-start" className="text-[11px] font-medium text-muted-foreground">
                        Başlangıç
                      </label>
                      <Input
                        id="goal-start"
                        type="number"
                        step="any"
                        min={0}
                        placeholder="Örn: 95"
                        value={form.start_value}
                        onChange={(e) => setForm((f) => ({ ...f, start_value: e.target.value }))}
                        className="text-xs font-mono"
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <label htmlFor="goal-current" className="text-[11px] font-medium text-muted-foreground">
                      Mevcut
                    </label>
                    <Input
                      id="goal-current"
                      type="number"
                      step="any"
                      min={0}
                      required
                      value={form.current_value}
                      onChange={(e) => setForm((f) => ({ ...f, current_value: e.target.value }))}
                      className="text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="goal-target" className="text-[11px] font-medium text-muted-foreground">
                      Hedef
                    </label>
                    <Input
                      id="goal-target"
                      type="number"
                      step="any"
                      min={0.01}
                      required
                      value={form.target_value}
                      onChange={(e) => setForm((f) => ({ ...f, target_value: e.target.value }))}
                      className="text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="goal-unit" className="text-[11px] font-medium text-muted-foreground">
                      Birim
                    </label>
                    <Input
                      id="goal-unit"
                      required
                      placeholder="₺, Kilo, Kitap..."
                      value={form.unit}
                      onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                      className="text-xs"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="goal-project" className="text-xs font-semibold text-muted-foreground">
              Bağlı Proje (Opsiyonel)
            </label>
            <Select
              id="goal-project"
              value={form.project_id}
              onChange={(e) => setForm((f) => ({ ...f, project_id: e.target.value }))}
              className="text-xs"
            >
              <option value="">Proje bağımsız</option>
              {projects
                .filter((p) => p.status !== 'Arşiv')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </div>

          <div className="space-y-1">
            <label htmlFor="goal-note" className="text-xs font-semibold text-muted-foreground">
              Kısa Not (Opsiyonel)
            </label>
            <Textarea
              id="goal-note"
              rows={2}
              placeholder="Örn: Önce borçları sıfırla, sonra 400k peşinat biriktir..."
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              className="text-xs min-h-[60px]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
              İptal
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Kaydediliyor...' : editingGoal ? 'Kaydet' : 'Hedefi Ekle'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirm */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteGoal}
        title="Hedefi Sil"
        description={
          deleteTarget ? (
            <span>
              <strong>&quot;{deleteTarget.title}&quot;</strong> hedefini silmek istediğinizden emin misiniz?
            </span>
          ) : (
            ''
          )
        }
        confirmLabel="Sil"
        variant="destructive"
        isLoading={deleting}
      />
    </div>
  )
}
