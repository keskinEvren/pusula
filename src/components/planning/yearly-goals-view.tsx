'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Target,
  Plus,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Edit2,
  Trash2,
  FolderKanban,
  PauseCircle,
  RotateCcw,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { isMissingRelationError, requireMutationData } from '@/lib/supabase/mutation'
import {
  GOAL_CATEGORIES,
  GOAL_QUARTERS,
  GOAL_STATUSES,
  GOAL_UNIT_PRESETS,
  calculateGoalProgress,
  formatGoalNumber,
  getNextGoalStep,
  summarizeYearlyGoals,
  type GoalCategory,
  type GoalQuarter,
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
  quarter: GoalQuarter
  current_value: string
  target_value: string
  unit: string
  status: GoalStatus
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
    quarter: 'Yıl Boyu',
    current_value: '0',
    target_value: '1',
    unit: 'Adet',
    status: 'Aktif',
    project_id: '',
    note: '',
  }
}

export function YearlyGoalsView({ goals, projects, onRefresh }: YearlyGoalsViewProps) {
  const { toast } = useToast()
  const currentYear = new Date().getFullYear()
  const [selectedYear, setSelectedYear] = useState<number>(currentYear)
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | GoalCategory>('ALL')
  const [statusFilter, setStatusFilter] = useState<'ALL' | GoalStatus>('ALL')

  // Create / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingGoal, setEditingGoal] = useState<YearlyGoal | null>(null)
  const [form, setForm] = useState<GoalFormState>(() => buildEmptyForm(currentYear))
  const [submitting, setSubmitting] = useState(false)

  // Quick Value Edit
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
      .filter((g) => (statusFilter === 'ALL' ? true : g.status === statusFilter))
      .sort((a, b) => {
        const order = { Aktif: 0, Tamamlandı: 1, Ertelendi: 2 }
        const diff = order[a.status] - order[b.status]
        if (diff !== 0) return diff
        return a.created_at.localeCompare(b.created_at)
      })
  }, [goals, selectedYear, categoryFilter, statusFilter])

  const openCreateModal = () => {
    setEditingGoal(null)
    setForm(buildEmptyForm(selectedYear))
    setIsModalOpen(true)
  }

  const openEditModal = (goal: YearlyGoal) => {
    setEditingGoal(goal)
    setForm({
      year: goal.year,
      title: goal.title,
      category: goal.category,
      quarter: goal.quarter,
      current_value: String(goal.current_value),
      target_value: String(goal.target_value),
      unit: goal.unit || 'Adet',
      status: goal.status,
      project_id: goal.project_id || '',
      note: goal.note || '',
    })
    setIsModalOpen(true)
  }

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) {
      toast.warning('Lütfen bir hedef başlığı girin.')
      return
    }
    const targetNum = Number(form.target_value)
    const currentNum = Number(form.current_value)
    if (!Number.isFinite(targetNum) || targetNum <= 0) {
      toast.warning('Hedef değer sıfırdan büyük olmalıdır.')
      return
    }
    if (!Number.isFinite(currentNum) || currentNum < 0) {
      toast.warning('Mevcut değer negatif olamaz.')
      return
    }

    const effectiveStatus: GoalStatus =
      form.status === 'Aktif' && currentNum >= targetNum ? 'Tamamlandı' : form.status

    setSubmitting(true)
    try {
      const supabase = createClient()
      const payload = {
        year: form.year,
        title: form.title.trim(),
        category: form.category,
        quarter: form.quarter,
        target_value: targetNum,
        current_value: currentNum,
        unit: form.unit.trim() || 'Adet',
        status: effectiveStatus,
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
        toast.success('Yıllık hedef güncellendi.')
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

  const handleQuickIncrement = async (goal: YearlyGoal) => {
    const step = getNextGoalStep(goal.unit, Number(goal.target_value))
    const nextValue = Math.round((Number(goal.current_value) + step) * 100) / 100
    const nextStatus: GoalStatus =
      nextValue >= Number(goal.target_value) ? 'Tamamlandı' : goal.status === 'Ertelendi' ? 'Aktif' : goal.status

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

  const handleToggleComplete = async (goal: YearlyGoal) => {
    const nextStatus: GoalStatus = goal.status === 'Tamamlandı' ? 'Aktif' : 'Tamamlandı'
    const nextValue =
      nextStatus === 'Tamamlandı' && Number(goal.current_value) < Number(goal.target_value)
        ? Number(goal.target_value)
        : Number(goal.current_value)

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
      toast.success(nextStatus === 'Tamamlandı' ? `"${goal.title}" tamamlandı!` : `"${goal.title}" tekrar aktife alındı.`)
      await onRefresh()
    } catch (err: any) {
      toast.error(err?.message || 'Durum güncellenemedi.')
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
    <div className="space-y-5">
      {/* Header & Year Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card border border-border rounded-xl p-4 shadow-xs">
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

          <div className="h-5 w-px bg-border hidden sm:block" />

          <div className="flex items-center gap-2 flex-wrap text-xs">
            <Badge variant="outline" className="font-mono border-primary/25 text-primary">
              {summary.completed} / {summary.total} Tamamlandı
            </Badge>
            <Badge variant="outline" className="font-mono">
              Ort. %{summary.averageProgress}
            </Badge>
            {summary.active > 0 && (
              <span className="text-muted-foreground">{summary.active} aktif hedef</span>
            )}
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={openCreateModal}
          className="gap-1.5 text-xs font-semibold min-h-[36px] shrink-0"
        >
          <Plus className="h-4 w-4" />
          Yeni Hedef Ekle
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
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

        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | GoalStatus)}
          className="text-xs h-8 w-full sm:w-40"
          aria-label="Duruma göre filtrele"
        >
          <option value="ALL">Tüm Durumlar</option>
          {GOAL_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </Select>
      </div>

      {/* Goals Grid */}
      {filteredGoals.length === 0 ? (
        <Card className="border-dashed border-border bg-card/40">
          <CardContent className="p-8 text-center space-y-3">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Target className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                {selectedYear} yılı için henüz somut hedef yok
              </p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Sayısal hedefi ve birimi olan somut hedefler ekleyin (ör. &ldquo;12 kitap oku&rdquo;, &ldquo;2 SaaS ürünü yayına al&rdquo;, &ldquo;100.000 ₺ birikim&rdquo;).
              </p>
            </div>
            <Button type="button" size="sm" onClick={openCreateModal} className="gap-1.5 text-xs">
              <Plus className="h-3.5 w-3.5" />
              İlk {selectedYear} Hedefini Ekle
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredGoals.map((goal) => {
            const pct = calculateGoalProgress(goal)
            const linkedProject = goal.project_id ? projectMap.get(goal.project_id) : undefined
            const step = getNextGoalStep(goal.unit, Number(goal.target_value))
            const isCompleted = goal.status === 'Tamamlandı'
            const isDeferred = goal.status === 'Ertelendi'
            const isBusy = busyGoalId === goal.id

            return (
              <Card
                key={goal.id}
                className={cn(
                  'border-border bg-card shadow-xs transition-colors',
                  isCompleted && 'border-emerald-500/30 bg-emerald-950/10',
                  isDeferred && 'opacity-70'
                )}
              >
                <CardContent className="p-4 space-y-3">
                  {/* Top Row: Badges & Actions */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium',
                          CATEGORY_BADGE_STYLE[goal.category]
                        )}
                      >
                        {goal.category}
                      </span>
                      <Badge variant="outline" className="text-[11px] font-mono px-1.5 py-0">
                        {goal.quarter}
                      </Badge>
                      {isCompleted && (
                        <Badge variant="success" className="text-[11px] px-1.5 py-0 gap-1">
                          <CheckCircle2 className="h-3 w-3" />
                          Tamamlandı
                        </Badge>
                      )}
                      {isDeferred && (
                        <Badge variant="muted" className="text-[11px] px-1.5 py-0 gap-1">
                          <PauseCircle className="h-3 w-3" />
                          Ertelendi
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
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

                  {/* Title & Note */}
                  <div className="space-y-1">
                    <h3
                      className={cn(
                        'text-sm font-semibold text-foreground leading-snug',
                        isCompleted && 'line-through decoration-emerald-500/60 text-muted-foreground'
                      )}
                    >
                      {goal.title}
                    </h3>
                    {goal.note && (
                      <p className="text-xs text-muted-foreground line-clamp-2">{goal.note}</p>
                    )}
                    {linkedProject && (
                      <Link
                        href={`/projects/${linkedProject.slug}`}
                        className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline pt-0.5"
                      >
                        <FolderKanban className="h-3 w-3" />
                        <span>{linkedProject.name}</span>
                      </Link>
                    )}
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-foreground font-semibold">
                        {formatGoalNumber(goal.current_value)} / {formatGoalNumber(goal.target_value)} {goal.unit}
                      </span>
                      <span
                        className={cn(
                          'font-bold',
                          isCompleted ? 'text-emerald-400' : 'text-primary'
                        )}
                      >
                        %{pct}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all duration-300',
                          isCompleted ? 'bg-emerald-500' : 'bg-primary'
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => handleQuickIncrement(goal)}
                      className="h-7 px-2.5 text-xs font-mono gap-1"
                    >
                      <Plus className="h-3 w-3" />
                      {formatGoalNumber(step)} {goal.unit}
                    </Button>

                    <Button
                      type="button"
                      variant={isCompleted ? 'ghost' : 'outline'}
                      size="sm"
                      disabled={isBusy}
                      onClick={() => handleToggleComplete(goal)}
                      className={cn(
                        'h-7 px-2.5 text-xs gap-1',
                        !isCompleted && 'border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10'
                      )}
                    >
                      {isCompleted ? (
                        <>
                          <RotateCcw className="h-3 w-3" />
                          Aktife Al
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3 w-3" />
                          Tamamla
                        </>
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingGoal ? 'Yıllık Hedefi Düzenle' : `${selectedYear} Yılına Somut Hedef Ekle`}
        description="Ölçülebilir bir hedef, birim ve çeyrek belirleyin."
        size="lg"
      >
        <form onSubmit={handleSaveGoal} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor="goal-title" className="text-xs font-semibold text-muted-foreground">
              Hedef Başlığı
            </label>
            <Input
              id="goal-title"
              required
              placeholder="Örn: 2 yeni mikro-SaaS ürünü yayına al"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              className="text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
              <label htmlFor="goal-quarter" className="text-xs font-semibold text-muted-foreground">
                Dönem / Vade
              </label>
              <Select
                id="goal-quarter"
                value={form.quarter}
                onChange={(e) => setForm((f) => ({ ...f, quarter: e.target.value as GoalQuarter }))}
                className="text-xs"
              >
                {GOAL_QUARTERS.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="goal-current" className="text-xs font-semibold text-muted-foreground">
                Mevcut Değer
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
              <label htmlFor="goal-target" className="text-xs font-semibold text-muted-foreground">
                Hedef Değer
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
              <label htmlFor="goal-unit" className="text-xs font-semibold text-muted-foreground">
                Birim
              </label>
              <Input
                id="goal-unit"
                required
                placeholder="Adet, %, ₺, Kitap..."
                value={form.unit}
                onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                className="text-xs"
              />
            </div>
          </div>

          {/* Quick Unit Chips */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-muted-foreground mr-1">Hazır birimler:</span>
            {GOAL_UNIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setForm((f) => ({ ...f, unit: preset }))}
                className={cn(
                  'px-2 py-0.5 rounded text-[11px] border transition-colors',
                  form.unit === preset
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-muted/40 text-muted-foreground border-border hover:text-foreground'
                )}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
              <label htmlFor="goal-status" className="text-xs font-semibold text-muted-foreground">
                Durum
              </label>
              <Select
                id="goal-status"
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as GoalStatus }))}
                className="text-xs"
              >
                {GOAL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="goal-note" className="text-xs font-semibold text-muted-foreground">
              Kısa Not / Ölçüt (Opsiyonel)
            </label>
            <Textarea
              id="goal-note"
              rows={2}
              placeholder="Başarı kriteri veya kilometre taşı notu..."
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              className="text-xs min-h-[64px]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
              İptal
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Kaydediliyor...' : editingGoal ? 'Güncelle' : 'Hedefi Kaydet'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirm */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteGoal}
        title="Yıllık Hedefi Sil"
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
