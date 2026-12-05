'use client'

import { useState, useEffect, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  Orbit,
  Plus,
  Sparkles,
  Flame,
  Battery,
  BatteryCharging,
  Calendar as CalendarIcon,
  Edit2,
  Trash2,
  RotateCcw,
  AlertTriangle,
  FileText,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  Target,
  Snowflake,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { requireMutationData } from '@/lib/supabase/mutation'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Modal } from '@/components/ui/modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DynamicIcon, IconPicker } from '@/components/ui/icon-picker'
import { PageHeader } from '@/components/layout/page-header'
import { RoutineConsistencyCard } from '@/components/routines/routine-consistency-card'
import { useToast } from '@/lib/toast-context'
import type { Routine, RoutineLog } from '@/types/database'
import {
  TimeBlock,
  TIME_BLOCK_META,
  getCurrentTimeBlock,
  filterRoutinesByTimeBlock,
  calculateStreak,
  calculateDailyCompletion,
  calculateRoutineConsistency,
  generateWeeklyDaySummaries,
  generateMonthCalendar,
  formatDateToYmd,
  parseYmdToDate,
  DAILY_COMPLETION_META,
  getRoutineStartDate,
  getRoutineScheduledDays,
  isRoutineScheduledForDate,
  formatRoutineScheduleLabel,
} from '@/lib/routines-engine'

const SCHEDULE_PRESETS: Array<{ id: Routine['frequency']; label: string; days: number[] }> = [
  { id: 'daily', label: 'Her Gün', days: [1, 2, 3, 4, 5, 6, 7] },
  { id: 'weekdays', label: 'Hafta İçi', days: [1, 2, 3, 4, 5] },
  { id: 'weekends', label: 'Hafta Sonu', days: [6, 7] },
  { id: 'custom', label: 'Özel Günler', days: [] },
]

const WEEKDAY_BUTTONS: Array<{ day: number; label: string }> = [
  { day: 1, label: 'Pzt' },
  { day: 2, label: 'Sal' },
  { day: 3, label: 'Çar' },
  { day: 4, label: 'Per' },
  { day: 5, label: 'Cum' },
  { day: 6, label: 'Cmt' },
  { day: 7, label: 'Paz' },
]

function inferFrequencyFromDays(days: number[]): Routine['frequency'] {
  const sorted = [...days].sort((a, b) => a - b)
  if (sorted.length === 7) return 'daily'
  if (sorted.length === 5 && sorted.every((d, i) => d === i + 1)) return 'weekdays'
  if (sorted.length === 2 && sorted[0] === 6 && sorted[1] === 7) return 'weekends'
  return 'custom'
}

function notifyRoutinesChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('pusula:routines-changed'))
  }
}

function RoutinesPageContent() {
  const { toast } = useToast()
  const searchParams = useSearchParams()
  const todayStr = formatDateToYmd(new Date())

  const [selectedDate, setSelectedDate] = useState<string>(todayStr)
  const [routines, setRoutines] = useState<Routine[]>([])
  const [routineLogs, setRoutineLogs] = useState<RoutineLog[]>([])
  const [isLoading, setIsLoading] = useState(true)

  // Düşük Enerji Modu (Minimum Etkili Doz Toggle)
  const [isLowBattery, setIsLowBattery] = useState(false)

  // Aylık takvim navigasyonu
  const [calendarMonthDate, setCalendarMonthDate] = useState(new Date())

  // Mobil takvim & tutarlılık aç/kapa
  const [showInsightsOnMobile, setShowInsightsOnMobile] = useState(false)
  const [showOtherDaysRoutines, setShowOtherDaysRoutines] = useState(false)

  // Modal Durumları
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null)
  const [routineToDelete, setRoutineToDelete] = useState<{ id: string; title: string } | null>(null)

  // Not Ekleme Modalı
  const [noteRoutine, setNoteRoutine] = useState<Routine | null>(null)
  const [noteInput, setNoteInput] = useState('')

  // Form State
  const [formData, setFormData] = useState({
    title: '',
    icon: 'sun',
    time_block: 'morning' as TimeBlock,
    frequency: 'daily' as Routine['frequency'],
    target_days: [1, 2, 3, 4, 5, 6, 7] as number[],
    target_duration_minutes: 15,
    minimum_effective_dose: '',
    is_optional: false,
    start_date: formatDateToYmd(new Date()),
  })

  useEffect(() => {
    loadData()
  }, [])

  async function loadData() {
    setIsLoading(true)
    try {
      const supabase = createClient()
      const [{ data: dbRoutines, error: rError }, { data: dbLogs, error: lError }] = await Promise.all([
        supabase.from('routines').select('*').order('order_index', { ascending: true }),
        supabase.from('routine_logs').select('*'),
      ])

      if (rError) throw rError
      if (lError) throw lError

      setRoutines((dbRoutines || []) as Routine[])
      setRoutineLogs((dbLogs || []) as RoutineLog[])
    } catch (err: any) {
      console.error('Routines load error:', err)
      toast.error(err?.message || 'Rutinler yüklenemedi.')
    } finally {
      setIsLoading(false)
    }
  }

  // URL'de ?new=true varsa otomatik modal aç
  useEffect(() => {
    if (searchParams.get('new') === 'true') {
      handleOpenCreateModal()
    }
  }, [searchParams])

  // -------------------------------------------------------------------------
  // Rutin Tamamlama / Geri Alma
  // -------------------------------------------------------------------------
  async function handleToggleRoutine(routineId: string, customStatus?: 'completed' | 'micro_dose' | 'frozen') {
    const statusToSet = customStatus || (isLowBattery ? 'micro_dose' : 'completed')
    const existingLog = routineLogs.find(
      (l) => l.routine_id === routineId && l.log_date === selectedDate
    )

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum bulunamadı.')

      if (existingLog) {
        if (existingLog.status === statusToSet) {
          requireMutationData(
            await supabase.from('routine_logs').delete().eq('id', existingLog.id).select('id').single(),
            'Rutin kaydının silindiği doğrulanamadı.'
          )
          setRoutineLogs((prev) => prev.filter((l) => l.id !== existingLog.id))
          notifyRoutinesChanged()
          return
        }

        const updated = requireMutationData(
          await supabase
            .from('routine_logs')
            .update({ status: statusToSet, completed_at: new Date().toISOString() })
            .eq('id', existingLog.id)
            .select('*')
            .single(),
          'Rutin durumu güncellenemedi.'
        )
        setRoutineLogs((prev) =>
          prev.map((l) => (l.id === existingLog.id ? (updated as RoutineLog) : l))
        )
        notifyRoutinesChanged()
        return
      }

      const newLog = {
        user_id: user.id,
        routine_id: routineId,
        log_date: selectedDate,
        status: statusToSet,
        note: null,
        duration_minutes: 0,
        completed_at: new Date().toISOString(),
      }

      const saved = requireMutationData(
        await supabase.from('routine_logs').insert([newLog]).select('*').single(),
        'Rutin tamamlaması backend tarafından doğrulanamadı.'
      )
      setRoutineLogs((prev) => [saved as RoutineLog, ...prev])
      notifyRoutinesChanged()
    } catch (err: any) {
      toast.error(err.message || 'Rutin durumu güncellenemedi.')
    }
  }

  // -------------------------------------------------------------------------
  // Not Kaydetme
  // -------------------------------------------------------------------------
  async function handleSaveNote() {
    if (!noteRoutine) return
    const log = routineLogs.find(
      (l) => l.routine_id === noteRoutine.id && l.log_date === selectedDate
    )

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum bulunamadı.')

      if (log) {
        requireMutationData(
          await supabase.from('routine_logs').update({ note: noteInput }).eq('id', log.id).select('id').single(),
          'Rutin notu backend tarafından doğrulanamadı.'
        )
        setRoutineLogs((prev) => prev.map((l) => (l.id === log.id ? { ...l, note: noteInput } : l)))
      } else {
        const newLog = {
          user_id: user.id,
          routine_id: noteRoutine.id,
          log_date: selectedDate,
          status: isLowBattery ? ('micro_dose' as const) : ('completed' as const),
          note: noteInput,
          duration_minutes: 0,
          completed_at: new Date().toISOString(),
        }
        const saved = requireMutationData(
          await supabase.from('routine_logs').insert([newLog]).select('*').single(),
          'Rutin notu backend tarafından doğrulanamadı.'
        )
        setRoutineLogs((prev) => [saved as RoutineLog, ...prev])
      }
      notifyRoutinesChanged()
      setNoteRoutine(null)
      setNoteInput('')
    } catch (err: any) {
      toast.error(err.message || 'Rutin notu kaydedilemedi.')
    }
  }

  // -------------------------------------------------------------------------
  // Form / CRUD
  // -------------------------------------------------------------------------
  function handleOpenCreateModal() {
    setEditingRoutine(null)
    setFormData({
      title: '',
      icon: 'sun',
      time_block: getCurrentTimeBlock(),
      frequency: 'daily',
      target_days: [1, 2, 3, 4, 5, 6, 7],
      target_duration_minutes: 15,
      minimum_effective_dose: '',
      is_optional: false,
      start_date: selectedDate || formatDateToYmd(new Date()),
    })
    setIsFormOpen(true)
  }

  function handleOpenEditModal(r: Routine) {
    setEditingRoutine(r)
    const scheduledDays = getRoutineScheduledDays(r)
    setFormData({
      title: r.title,
      icon: r.icon,
      time_block: r.time_block as TimeBlock,
      frequency: inferFrequencyFromDays(scheduledDays),
      target_days: scheduledDays,
      target_duration_minutes: r.target_duration_minutes || 15,
      minimum_effective_dose: r.minimum_effective_dose || '',
      is_optional: Boolean(r.is_optional),
      start_date: getRoutineStartDate(r),
    })
    setIsFormOpen(true)
  }

  async function handleSaveRoutine(e: React.FormEvent) {
    e.preventDefault()
    if (!formData.title.trim()) return

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        toast.error('Buluta kaydedilemedi: Oturum açık değil!')
        return
      }

      const startDateIso = formData.start_date
        ? new Date(formData.start_date + 'T00:00:00Z').toISOString()
        : (editingRoutine?.created_at || new Date().toISOString())

      const normalizedDays =
        formData.target_days.length > 0 ? [...formData.target_days].sort((a, b) => a - b) : [1, 2, 3, 4, 5, 6, 7]

      const routinePayload = {
        user_id: user.id,
        title: formData.title.trim(),
        icon: formData.icon || 'sparkles',
        time_block: formData.time_block,
        frequency: inferFrequencyFromDays(normalizedDays),
        target_days: normalizedDays,
        target_duration_minutes: Number(formData.target_duration_minutes) || 15,
        minimum_effective_dose: formData.minimum_effective_dose.trim() || null,
        is_optional: formData.is_optional,
        is_active: editingRoutine?.is_active ?? true,
        updated_at: new Date().toISOString(),
      }

      if (editingRoutine) {
        const { data: updData, error: updErr } = await supabase
          .from('routines')
          .update({
            ...routinePayload,
            created_at: startDateIso,
          })
          .eq('id', editingRoutine.id)
          .select('*')
          .single()

        if (updErr) throw updErr
        if (!updData) throw new Error('Rutin güncellemesi backend tarafından doğrulanamadı.')
        setRoutines((prev) => prev.map((r) => (r.id === editingRoutine.id ? (updData as Routine) : r)))
        toast.success('Rutin güncellendi!')
      } else {
        const { data: insData, error: insErr } = await supabase
          .from('routines')
          .insert([{
            ...routinePayload,
            order_index: routines.length,
            created_at: startDateIso,
          }])
          .select('*')
          .single()

        if (insErr) throw insErr
        if (!insData) throw new Error('Rutin eklemesi backend tarafından doğrulanamadı.')
        setRoutines((prev) => [...prev, insData as Routine])
        toast.success('Yeni rutin eklendi!')
      }

      notifyRoutinesChanged()
      setIsFormOpen(false)
      setEditingRoutine(null)
    } catch (err: any) {
      console.error('Save routine error:', err)
      toast.error(err?.message || 'Rutin kaydedilemedi.')
    }
  }

  async function confirmDeleteRoutine() {
    if (!routineToDelete) return
    const routineId = routineToDelete.id

    try {
      const supabase = createClient()
      const result = await supabase.from('routines').delete().eq('id', routineId).select('id').single()
      requireMutationData(result, 'Rutin silme işlemi backend tarafından doğrulanamadı.')

      setRoutines((prev) => prev.filter((r) => r.id !== routineId))
      setRoutineLogs((prev) => prev.filter((l) => l.routine_id !== routineId))
      notifyRoutinesChanged()
      toast.success('Rutin silindi.')
      setRoutineToDelete(null)
    } catch (err: any) {
      console.error('Delete routine error:', err)
      toast.error(err?.message || 'Rutin silinemedi.')
    }
  }

  // -------------------------------------------------------------------------
  // Veri ve Metrik Hesaplamaları
  // -------------------------------------------------------------------------
  const dailyCompletion = calculateDailyCompletion(routines, routineLogs, selectedDate)
  const weeklyDays = generateWeeklyDaySummaries(selectedDate, routines, routineLogs)
  const consistencySummary = calculateRoutineConsistency(routines, routineLogs, todayStr, 30)

  const calYear = calendarMonthDate.getFullYear()
  const calMonth = calendarMonthDate.getMonth()
  const monthCalendarDays = generateMonthCalendar(calYear, calMonth, routines, routineLogs)
  const monthName = calendarMonthDate.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })

  const timeBlocks: TimeBlock[] = ['all_day', 'morning', 'afternoon', 'evening', 'night']

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Rutinler yükleniyor">
        <div className="flex flex-col gap-2">
          <div className="h-8 w-64 bg-muted rounded" />
          <div className="h-4 w-96 bg-muted/60 rounded" />
        </div>
        <div className="h-20 bg-card border border-border rounded-xl" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="h-24 bg-card border border-border rounded-xl" />
            <div className="h-64 bg-card border border-border rounded-xl" />
          </div>
          <div className="lg:col-span-5 space-y-4">
            <div className="h-80 bg-card border border-border rounded-xl" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* 1. Üst Başlık & Kontroller */}
      <PageHeader
        title="Rutinler & Alışkanlıklar"
        description="Günlük alışkanlıklarınızı takip edin, aylık ritminizi ve 30 günlük tutarlılığınızı izleyin."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setIsLowBattery(!isLowBattery)}
              role="switch"
              aria-checked={isLowBattery}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-all min-h-[36px] ${
                isLowBattery
                  ? 'bg-amber-500/10 text-amber-400 border-amber-500/30 shadow-sm'
                  : 'bg-card text-muted-foreground border-border hover:bg-muted'
              }`}
              title="Enerjinizin düşük olduğu günlerde rutinleri 2 dakikalık mikro versiyonuna çevirir."
            >
              {isLowBattery ? (
                <BatteryCharging className="h-4 w-4 text-amber-400" />
              ) : (
                <Battery className="h-4 w-4" />
              )}
              <span>{isLowBattery ? 'Düşük Enerji Modu Aktif' : 'Düşük Enerji Modu'}</span>
            </button>

            <Button onClick={handleOpenCreateModal} className="gap-2 min-h-[36px]">
              <Plus className="h-4 w-4" />
              <span>Yeni Rutin</span>
            </Button>
          </div>
        }
      />

      {/* 2. Haftalık Gün Şeridi */}
      <Card className="border-border/60 bg-card/40 backdrop-blur-sm">
        <CardContent className="p-3">
          <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1 sm:pb-0">
            <div className="flex items-center gap-1 text-xs text-muted-foreground shrink-0 pr-2 border-r border-border/50">
              <CalendarIcon className="h-4 w-4 text-primary" />
              <span className="font-medium hidden sm:inline">Haftalık Akış:</span>
            </div>

            <div className="flex items-center gap-2 flex-1 justify-between">
              {weeklyDays.map((day) => {
                const isSelected = day.isSelected
                const isToday = day.isToday
                const hasRoutines = day.totalRoutines > 0
                const isFutureWithoutLogs = day.date > todayStr && day.completedCount === 0
                const isEvaluated = hasRoutines && !isFutureWithoutLogs && day.status !== 'none'
                const statusMeta = DAILY_COMPLETION_META[day.status]

                return (
                  <button
                    key={day.date}
                    onClick={() => setSelectedDate(day.date)}
                    className={`flex flex-col items-center justify-center py-2 px-3 sm:px-4 rounded-xl transition-all min-w-[58px] sm:min-w-[70px] ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-md ring-2 ring-primary/40'
                        : isToday
                        ? 'bg-muted/80 text-foreground border border-primary/50'
                        : 'bg-background/40 hover:bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span className="text-[11px] font-semibold uppercase tracking-wider opacity-80">
                      {day.dayName}
                    </span>
                    <span className="text-sm sm:text-base font-bold my-0.5">
                      {day.dayNumber}
                    </span>
                    <div className="flex items-center gap-1">
                      {day.isFrozenDay ? (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_#38bdf8]"
                          title={`Mola / Donduruldu (${day.frozenCount || 0} Rutin)`}
                        />
                      ) : isEvaluated ? (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotColor}`}
                          title={`${statusMeta.label} (%${day.completionRate})`}
                        />
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/30" />
                      )}
                    </div>
                  </button>
                )
              })}
            </div>

            {selectedDate !== todayStr && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedDate(todayStr)}
                className="shrink-0 text-xs gap-1 ml-2"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Bugüne Dön</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 3. İki Sütunlu Ana Gövde */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* SOL SÜTUN: GÜNLÜK RUTİN LİSTESİ */}
        <div className="lg:col-span-7 space-y-6">
          {/* Canlı Günlük İlerleme Özeti */}
          {(() => {
            const hasActiveRoutines = dailyCompletion.totalActive > 0 || dailyCompletion.bonusCompletedCount > 0
            const dailyMeta = DAILY_COMPLETION_META[dailyCompletion.status]

            return (
              <Card className="border-border/60 bg-gradient-to-r from-card to-card/50 overflow-hidden relative">
                <div
                  className={`absolute bottom-0 left-0 top-0 transition-all duration-500 ${
                    dailyCompletion.isFrozenDay
                      ? 'bg-sky-500/15'
                      : !hasActiveRoutines || dailyCompletion.status === 'none'
                      ? 'bg-primary/5'
                      : dailyCompletion.status === 'completed'
                      ? 'bg-emerald-500/15'
                      : dailyCompletion.status === 'partial'
                      ? 'bg-amber-500/15'
                      : 'bg-rose-500/10'
                  }`}
                  style={{ width: dailyCompletion.isFrozenDay ? '100%' : `${dailyCompletion.percent}%` }}
                />
                <CardContent className="p-4 relative z-10 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {parseYmdToDate(selectedDate).toLocaleDateString('tr-TR', {
                          weekday: 'long',
                          day: 'numeric',
                          month: 'long',
                        })}
                      </span>
                      {dailyCompletion.isFrozenDay ? (
                        <Badge
                          variant="outline"
                          className="border-sky-500/40 text-sky-400 bg-sky-500/10 gap-1 text-[11px] font-medium"
                        >
                          <Snowflake className="h-3 w-3" />
                          Mola / Donduruldu
                        </Badge>
                      ) : (
                        hasActiveRoutines && (
                          <Badge
                            variant="outline"
                            className={`${dailyMeta.badgeClass} gap-1 text-[11px] font-medium`}
                          >
                            {dailyCompletion.status !== 'none' && (
                              <span className={`h-1.5 w-1.5 rounded-full ${dailyMeta.dotColor.split(' ')[0]}`} />
                            )}
                            {dailyMeta.label}
                          </Badge>
                        )
                      )}
                      {dailyCompletion.isPerfectDay && (
                        <Badge variant="outline" className="border-emerald-500/40 text-emerald-400 bg-emerald-500/10 gap-1 text-[11px]">
                          <Sparkles className="h-3 w-3" /> Kusursuz Gün
                        </Badge>
                      )}
                      {dailyCompletion.bonusCompletedCount > 0 && (
                        <Badge variant="outline" className="border-violet-500/40 bg-violet-500/10 text-violet-400 text-[11px]">
                          +{dailyCompletion.bonusCompletedCount} Bonus
                        </Badge>
                      )}
                    </div>
                    {dailyCompletion.isFrozenDay ? (
                      <div className="text-xl font-bold mt-0.5 flex items-baseline gap-2">
                        <span className="text-sky-400">Mola Günü</span>
                        <span className="text-xs font-normal text-muted-foreground">
                          ({dailyCompletion.frozenCount} Rutin Donduruldu)
                        </span>
                      </div>
                    ) : (
                      <div className="text-xl font-bold mt-0.5 flex items-baseline gap-2">
                        <span className={hasActiveRoutines && dailyCompletion.status !== 'none' ? dailyMeta.color : 'text-muted-foreground'}>
                          %{dailyCompletion.percent}
                        </span>
                        {hasActiveRoutines && (
                          <span className="text-sm font-semibold text-muted-foreground">
                            {dailyMeta.label}
                          </span>
                        )}
                        <span className="text-xs font-normal text-muted-foreground">
                          ({dailyCompletion.completedCount}/{dailyCompletion.totalActive} Rutin{dailyCompletion.frozenCount > 0 ? `, ${dailyCompletion.frozenCount} mola` : ''})
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground justify-end">
                      <Flame className="h-4 w-4 text-amber-500" />
                      <span className="font-semibold text-foreground font-mono">
                        30g: %{consistencySummary.overallRate}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {dailyCompletion.isFrozenDay
                        ? 'Seri korundu'
                        : consistencySummary.bestStreak > 0
                        ? `En iyi seri: ${consistencySummary.bestStreak} gün`
                        : `${Math.max(0, dailyCompletion.totalActive - dailyCompletion.completedCount)} adım kaldı`}
                    </span>
                  </div>
                </CardContent>
              </Card>
            )
          })()}

          {/* Düşük Pil Uyarısı */}
          {isLowBattery && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300 flex items-center gap-2">
              <BatteryCharging className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                <strong>Düşük Enerji Modu:</strong> Yoğun hedefler yerine 2 dakikalık <em>Minimum Etkili Dozları</em> uygulayarak devamlılığı koruyabilirsiniz.
              </span>
            </div>
          )}

          {/* Zaman Dilimlerine Göre Gruplu Rutinler */}
          {timeBlocks.map((block) => {
            const blockMeta = TIME_BLOCK_META[block]
            const blockRoutines = filterRoutinesByTimeBlock(routines, block, selectedDate)

            if (blockRoutines.length === 0) return null

            return (
              <div key={block} className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="p-1 rounded-md bg-muted/70 text-foreground border border-border/50">
                      <DynamicIcon name={blockMeta.icon} className="h-4 w-4" />
                    </span>
                    <h3 className="text-sm font-semibold text-foreground tracking-wide">
                      {blockMeta.label}
                    </h3>
                    <span className="text-xs text-muted-foreground font-normal">
                      ({blockMeta.timeRange})
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground font-mono">
                    {
                      blockRoutines.filter((r) =>
                        routineLogs.some(
                          (l) => l.routine_id === r.id && l.log_date === selectedDate && (l.status === 'completed' || l.status === 'micro_dose' || l.status === 'kintsugi_repaired')
                        )
                      ).length
                    }
                    /{blockRoutines.length}
                  </span>
                </div>

                <div className="space-y-2">
                  {blockRoutines.map((routine) => {
                    const todayLog = routineLogs.find(
                      (l) => l.routine_id === routine.id && l.log_date === selectedDate
                    )
                    const isFrozen = todayLog?.status === 'frozen'
                    const isCompleted = !!todayLog && !isFrozen
                    const streak = calculateStreak(routine.id, routineLogs, selectedDate, routine)
                    const scheduleLabel = formatRoutineScheduleLabel(routine)

                    return (
                      <div
                        key={routine.id}
                        className={`group relative flex items-center justify-between p-3.5 rounded-xl border transition-all duration-200 ${
                          isFrozen
                            ? 'bg-sky-500/5 border-sky-500/30'
                            : isCompleted
                            ? todayLog?.status === 'micro_dose'
                              ? 'bg-amber-500/5 border-amber-500/30'
                              : 'bg-emerald-500/5 border-emerald-500/30'
                            : 'bg-card/70 border-border/70 hover:border-border'
                        }`}
                      >
                        {/* Sol Taraf: Tik Butonu ve Bilgiler */}
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => handleToggleRoutine(routine.id)}
                            className={`shrink-0 h-7 w-7 rounded-lg flex items-center justify-center transition-all ${
                              isFrozen
                                ? 'bg-sky-500/20 text-sky-400 border border-sky-500/40 hover:bg-sky-500/30'
                                : isCompleted
                                ? todayLog?.status === 'micro_dose'
                                  ? 'bg-amber-500 text-black shadow-[0_0_8px_rgba(245,158,11,0.5)]'
                                  : 'bg-emerald-500 text-black shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                                : 'border-2 border-muted-foreground/30 hover:border-primary text-transparent'
                            }`}
                            title={isFrozen ? 'Donduruldu / Mola (Normal tamamlamak için tıkla)' : undefined}
                          >
                            {isFrozen ? (
                              <Snowflake className="h-4 w-4 text-sky-400" />
                            ) : (
                              <Check className="h-4 w-4 stroke-[3]" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="p-1 rounded-md bg-muted/60 text-foreground border border-border/40 shrink-0">
                                <DynamicIcon name={routine.icon} className="h-3.5 w-3.5" />
                              </span>
                              <span
                                className={`text-sm font-semibold truncate ${
                                  isFrozen
                                    ? 'text-sky-300/90'
                                    : isCompleted
                                    ? 'text-muted-foreground line-through'
                                    : 'text-foreground'
                                }`}
                              >
                                {routine.title}
                              </span>

                              {routine.is_optional && (
                                <Badge
                                  variant="outline"
                                  className="text-[11px] px-1.5 py-0 border-violet-500/40 bg-violet-500/10 text-violet-400"
                                >
                                  Bonus
                                </Badge>
                              )}

                              {isFrozen && (
                                <Badge
                                  variant="outline"
                                  className="text-[11px] px-1.5 py-0 border-sky-500/40 bg-sky-500/10 text-sky-400 gap-0.5"
                                >
                                  <Snowflake className="h-3 w-3" />
                                  Mola
                                </Badge>
                              )}

                              {streak.currentStreak > 0 && (
                                <Badge
                                  variant="outline"
                                  className="text-[11px] px-1.5 py-0 border-amber-500/40 bg-amber-500/10 text-amber-400 gap-0.5 font-mono"
                                >
                                  <Flame className="h-3 w-3" />
                                  {streak.currentStreak}g
                                </Badge>
                              )}

                              {!routine.is_optional && streak.isCracked && !isCompleted && !isFrozen && (
                                <Badge
                                  variant="outline"
                                  className="text-[11px] px-1.5 py-0 border-rose-500/40 bg-rose-500/10 text-rose-400 gap-0.5"
                                  title="Dün kaçırıldı; bugün yaparsan seri devam eder."
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  Seri riskte
                                </Badge>
                              )}

                              {scheduleLabel !== 'Her Gün' && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] px-1.5 py-0 border-border/70 bg-muted/40 text-muted-foreground"
                                >
                                  {scheduleLabel}
                                </Badge>
                              )}
                            </div>

                            <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                              {isLowBattery && routine.minimum_effective_dose ? (
                                <span className="text-amber-400/90 font-medium inline-flex items-center gap-1">
                                  <Target className="h-3 w-3" /> Mikro: {routine.minimum_effective_dose}
                                </span>
                              ) : (
                                <span>{routine.target_duration_minutes || 15} dk</span>
                              )}

                              {todayLog?.note && (
                                <>
                                  <span>•</span>
                                  <span className="italic text-muted-foreground/80 truncate max-w-[200px]">
                                    &ldquo;{todayLog.note}&rdquo;
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Sağ Taraf: Hızlı Araçlar (Mola, Not, Düzenle, Sil) */}
                        <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleRoutine(routine.id, 'frozen')}
                            className={`h-8 w-8 min-h-[32px] min-w-[32px] rounded-md transition-colors flex items-center justify-center ${
                              isFrozen
                                ? 'bg-sky-500/20 text-sky-400 border border-sky-500/40'
                                : 'hover:bg-muted text-muted-foreground hover:text-foreground'
                            }`}
                            aria-label={`"${routine.title}" rutinini bugün için dondur`}
                            title={isFrozen ? 'Dondurmayı Kaldır (Aktife Al)' : 'Bugün Dondur / Mola'}
                          >
                            <Snowflake className="h-4 w-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setNoteRoutine(routine)
                              setNoteInput(todayLog?.note || '')
                            }}
                            className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center"
                            aria-label={`"${routine.title}" için not ekle`}
                            title="Bugün için not ekle"
                          >
                            <FileText className="h-4 w-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(routine)}
                            className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center"
                            aria-label={`"${routine.title}" rutinini düzenle`}
                            title="Rutini Düzenle"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => setRoutineToDelete({ id: routine.id, title: routine.title })}
                            className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-md hover:bg-rose-500/10 text-muted-foreground hover:text-rose-400 flex items-center justify-center"
                            aria-label={`"${routine.title}" rutinini sil`}
                            title="Rutini Sil"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}

          {/* Yaklaşan / İleri Tarihli Rutinler */}
          {(() => {
            const upcomingRoutines = routines.filter((r) => r.is_active && getRoutineStartDate(r) > selectedDate)
            if (upcomingRoutines.length === 0) return null

            return (
              <div className="space-y-3 pt-4 border-t border-border/40">
                <div className="flex items-center gap-2">
                  <CalendarIcon className="h-4 w-4 text-primary/80" />
                  <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Yaklaşan / İleri Tarihli Rutinler ({upcomingRoutines.length})
                  </h4>
                </div>

                <div className="space-y-2">
                  {upcomingRoutines.map((routine) => {
                    const startDate = getRoutineStartDate(routine)
                    return (
                      <div
                        key={routine.id}
                        className="group flex items-center justify-between p-3 rounded-xl border border-dashed border-border/80 bg-muted/10 opacity-75 hover:opacity-100 transition-all"
                      >
                        <div className="flex items-center gap-3">
                          <span className="p-1 rounded-md bg-muted/60 text-foreground border border-border/40 shrink-0">
                            <DynamicIcon name={routine.icon} className="h-4 w-4" />
                          </span>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-foreground/90">{routine.title}</span>
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 border-primary/30 text-primary bg-primary/5"
                              >
                                {parseYmdToDate(startDate).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}&apos;da başlayacak
                              </Badge>
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              {TIME_BLOCK_META[routine.time_block as TimeBlock]?.label} • {routine.target_duration_minutes || 15} dk
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(routine)}
                            className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center"
                            aria-label={`"${routine.title}" rutinini düzenle`}
                            title="Rutini Düzenle"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRoutineToDelete({ id: routine.id, title: routine.title })}
                            className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-md hover:bg-rose-500/10 text-muted-foreground hover:text-rose-400 flex items-center justify-center"
                            aria-label={`"${routine.title}" rutinini sil`}
                            title="Rutini Sil"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })()}

          {/* Diğer Günlerin Rutinleri (Seçili günde planlı olmayan aktif rutinler) */}
          {(() => {
            const otherDayRoutines = routines.filter(
              (r) =>
                r.is_active &&
                getRoutineStartDate(r) <= selectedDate &&
                !isRoutineScheduledForDate(r, selectedDate)
            )
            if (otherDayRoutines.length === 0) return null

            return (
              <div className="pt-3 border-t border-border/40">
                <button
                  type="button"
                  onClick={() => setShowOtherDaysRoutines((prev) => !prev)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-border/60 bg-muted/20 hover:bg-muted/40 text-xs font-medium text-muted-foreground transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground/80" />
                    <span>Diğer Günlerin Rutinleri ({otherDayRoutines.length})</span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${showOtherDaysRoutines ? 'rotate-180' : ''}`}
                  />
                </button>

                {showOtherDaysRoutines && (
                  <div className="space-y-2 mt-2.5">
                    {otherDayRoutines.map((routine) => (
                      <div
                        key={routine.id}
                        className="group flex items-center justify-between p-3 rounded-xl border border-border/60 bg-card/40 opacity-80 hover:opacity-100 transition-all"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="p-1.5 rounded-md bg-muted/60 text-foreground border border-border/40 shrink-0">
                            <DynamicIcon name={routine.icon} className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-foreground/90 truncate">
                                {routine.title}
                              </span>
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 border-primary/30 text-primary bg-primary/5"
                              >
                                {formatRoutineScheduleLabel(routine)}
                              </Badge>
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              {TIME_BLOCK_META[routine.time_block as TimeBlock]?.label} •{' '}
                              {routine.target_duration_minutes || 15} dk
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(routine)}
                            className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center"
                            aria-label={`"${routine.title}" rutinini düzenle`}
                            title="Rutini Düzenle"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRoutineToDelete({ id: routine.id, title: routine.title })}
                            className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-md hover:bg-rose-500/10 text-muted-foreground hover:text-rose-400 flex items-center justify-center"
                            aria-label={`"${routine.title}" rutinini sil`}
                            title="Rutini Sil"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })()}

          {routines.length === 0 && (
            <Card className="border-dashed border-border p-8 text-center">
              <Orbit className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
              <h4 className="text-sm font-semibold">Henüz Bir Rutin Eklenmedi</h4>
              <p className="text-xs text-muted-foreground mt-1 mb-4">
                Günün ritmini yakalamak için ilk alışkanlığını oluşturabilirsin.
              </p>
              <Button size="sm" onClick={handleOpenCreateModal}>
                + İlk Rutinini Ekle
              </Button>
            </Card>
          )}
        </div>

        {/* Mobile Toggle for Calendar & Consistency */}
        <div className="lg:hidden">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowInsightsOnMobile(!showInsightsOnMobile)}
            className="w-full flex items-center justify-between text-xs min-h-[38px] border-border/80"
          >
            <span className="flex items-center gap-2">
              <CalendarIcon className="h-4 w-4 text-primary" />
              <span>Aylık Takvim &amp; Tutarlılık</span>
            </span>
            <span className="text-[11px] font-medium text-muted-foreground">
              {showInsightsOnMobile ? 'Gizle ▲' : 'Göster ▼'}
            </span>
          </Button>
        </div>

        {/* SAĞ SÜTUN: AYLIK RİTİM TAKVİMİ + 30 GÜNLÜK TUTARLILIK */}
        <div className={`lg:col-span-5 space-y-6 ${showInsightsOnMobile ? 'block' : 'hidden lg:block'}`}>
          {/* AYLIK RİTİM TAKVİMİ */}
          <Card className="border-border/60 bg-card/60 backdrop-blur-sm">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <CalendarIcon className="h-4 w-4 text-primary" />
                  <span className="text-sm font-semibold capitalize">
                    {monthName}
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonthDate(new Date(calYear, calMonth - 1, 1))
                    }
                    className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground"
                    title="Önceki Ay"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarMonthDate(new Date())}
                    className="text-[11px] font-medium px-2 py-0.5 rounded hover:bg-muted text-muted-foreground"
                  >
                    Bugün
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonthDate(new Date(calYear, calMonth + 1, 1))
                    }
                    className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground"
                    title="Sonraki Ay"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted-foreground uppercase tracking-wider pb-1 border-b border-border/50">
                <span>Pzt</span>
                <span>Sal</span>
                <span>Çar</span>
                <span>Per</span>
                <span>Cum</span>
                <span>Cmt</span>
                <span>Paz</span>
              </div>

              <div className="grid grid-cols-7 gap-1">
                {monthCalendarDays.map((day, idx) => {
                  const isSelected = day.date === selectedDate
                  const isFutureWithoutLogs = day.date > todayStr && !day.hasCompleted
                  const isEvaluated =
                    day.totalRoutines > 0 &&
                    !isFutureWithoutLogs &&
                    day.hasCompleted &&
                    day.status !== 'none' &&
                    (day.isCurrentMonth || day.hasCompleted)
                  const statusMeta = DAILY_COMPLETION_META[day.status]

                  return (
                    <button
                      key={`cal-${day.date}-${idx}`}
                      onClick={() => setSelectedDate(day.date)}
                      className={`h-9 flex flex-col items-center justify-center rounded-lg text-xs transition-all relative ${
                        isSelected
                          ? 'bg-primary text-primary-foreground font-bold shadow-sm'
                          : day.isToday
                          ? 'border border-primary/60 text-foreground font-semibold bg-muted/30'
                          : day.isCurrentMonth
                          ? 'text-foreground/90 hover:bg-muted/70'
                          : 'text-muted-foreground/30 hover:bg-muted/40'
                      }`}
                    >
                      <span className="text-[11px] leading-none">{day.dayNumber}</span>

                      <div className="mt-1 flex items-center justify-center">
                        {day.isFrozenDay ? (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_#38bdf8]"
                            title={`Mola / Donduruldu (${day.frozenCount || 0} Rutin)`}
                          />
                        ) : isEvaluated ? (
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotColor}`}
                            title={`${statusMeta.label} (%${day.completionRate})`}
                          />
                        ) : null}
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-2 border-t border-border/40 flex-wrap gap-1.5">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_4px_#10b981]" />
                  Tamamlandı (%100)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_4px_#f59e0b]" />
                  Kısmi (%50–99)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-rose-400 shadow-[0_0_4px_#f43f5e]" />
                  Yetersiz (%1–49)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_4px_#38bdf8]" />
                  Mola
                </span>
              </div>
            </CardContent>
          </Card>

          {/* 30 GÜNLÜK RUTİN TUTARLILIK ÖZETİ */}
          <RoutineConsistencyCard summary={consistencySummary} />
        </div>
      </div>

      {/* 4. Rutin Ekleme / Düzenleme Modalı */}
      <Modal
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        title={editingRoutine ? 'Rutini Düzenle' : 'Yeni Rutin Ekle'}
      >
        <form onSubmit={handleSaveRoutine} className="space-y-3">
          <div className="flex gap-3">
            <div className="w-36 shrink-0">
              <label className="text-xs font-semibold block mb-1 text-muted-foreground">İkon</label>
              <IconPicker
                value={formData.icon}
                onChange={(iconKey) => setFormData({ ...formData, icon: iconKey })}
              />
            </div>
            <div className="flex-1">
              <label htmlFor="routine-form-title" className="text-xs font-semibold block mb-1 text-muted-foreground">Rutin Başlığı</label>
              <Input
                id="routine-form-title"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                placeholder="Örn: 90 dk Kesintisiz Kod / Deep Work"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="routine-form-timeblock" className="text-xs font-semibold block mb-1 text-muted-foreground">Zaman Dilimi</label>
              <Select
                id="routine-form-timeblock"
                value={formData.time_block}
                onChange={(e) =>
                  setFormData({ ...formData, time_block: e.target.value as TimeBlock })
                }
              >
                <option value="all_day">Tüm Gün (Gün Boyu)</option>
                <option value="morning">Sabah (06:00 - 12:00)</option>
                <option value="afternoon">Gün İçi (12:00 - 18:00)</option>
                <option value="evening">Akşam (18:00 - 00:00)</option>
                <option value="night">Gece (00:00 - 06:00)</option>
              </Select>
            </div>

            <div>
              <label htmlFor="routine-form-duration" className="text-xs font-semibold block mb-1 text-muted-foreground">Hedef Süre</label>
              <Input
                id="routine-form-duration"
                type="number"
                min="1"
                max="240"
                suffix="dk"
                value={formData.target_duration_minutes}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    target_duration_minutes: Number(e.target.value),
                  })
                }
                placeholder="15"
              />
            </div>

            <div>
              <label htmlFor="routine-form-startdate" className="text-xs font-semibold block mb-1 text-muted-foreground">Başlangıç Tarihi</label>
              <Input
                id="routine-form-startdate"
                type="date"
                value={formData.start_date}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    start_date: e.target.value,
                  })
                }
                required
              />
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-muted-foreground">Sıklık & Planlı Günler</span>
              <div className="flex items-center gap-1 flex-wrap">
                {SCHEDULE_PRESETS.map((preset) => {
                  const isActivePreset = formData.frequency === preset.id
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        if (preset.id === 'custom') {
                          setFormData((prev) => ({ ...prev, frequency: 'custom' }))
                          return
                        }
                        setFormData((prev) => ({
                          ...prev,
                          frequency: preset.id,
                          target_days: [...preset.days],
                        }))
                      }}
                      className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                        isActivePreset
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-background/70 text-muted-foreground hover:text-foreground border border-border/60'
                      }`}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 pt-1">
              {WEEKDAY_BUTTONS.map(({ day, label }) => {
                const selected = formData.target_days.includes(day)
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      setFormData((prev) => {
                        const exists = prev.target_days.includes(day)
                        if (exists && prev.target_days.length === 1) {
                          return prev
                        }
                        const nextDays = exists
                          ? prev.target_days.filter((d) => d !== day)
                          : [...prev.target_days, day].sort((a, b) => a - b)
                        return {
                          ...prev,
                          target_days: nextDays,
                          frequency: inferFrequencyFromDays(nextDays),
                        }
                      })
                    }}
                    aria-pressed={selected}
                    className={`h-8 rounded-md text-xs font-semibold transition-all border ${
                      selected
                        ? 'bg-primary/20 border-primary text-primary'
                        : 'bg-background/50 border-border/60 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <label htmlFor="routine-form-med" className="text-xs font-semibold block mb-1 text-muted-foreground">
              Düşük Enerji Hedefi — Mikro Doz (Opsiyonel)
            </label>
            <Input
              id="routine-form-med"
              value={formData.minimum_effective_dose}
              onChange={(e) =>
                setFormData({ ...formData, minimum_effective_dose: e.target.value })
              }
              placeholder="Zor günlerde: 1 sayfa oku / 2 dk esne / 1 satır kod yaz"
            />
          </div>

          <label
            htmlFor="routine-form-optional"
            className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-background/40 p-3 cursor-pointer hover:border-violet-500/40 transition-colors"
          >
            <input
              id="routine-form-optional"
              type="checkbox"
              checked={formData.is_optional}
              onChange={(e) =>
                setFormData({ ...formData, is_optional: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-border accent-violet-500 cursor-pointer"
            />
            <div className="space-y-0.5">
              <span className="text-xs font-semibold text-foreground block">
                İsteğe Bağlı (Bonus) Rutin
              </span>
              <span className="text-[11px] text-muted-foreground block">
                Yapılmadığında günlük tamamlanma oranını ve seriyi düşürmez; yapıldığında bonus olarak kaydedilir.
              </span>
            </div>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-border/50">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsFormOpen(false)}
            >
              Vazgeç
            </Button>
            <Button type="submit">
              {editingRoutine ? 'Değişiklikleri Kaydet' : 'Rutini Oluştur'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* 5. Hızlı Not Ekleme Modalı */}
      <Modal
        isOpen={!!noteRoutine}
        onClose={() => setNoteRoutine(null)}
        title={`Günün Notu: ${noteRoutine?.title || ''}`}
        size="sm"
      >
        <div className="space-y-4">
          <label htmlFor="routine-note-input" className="text-xs text-muted-foreground block">
            {selectedDate} tarihi için kısa bir ölçüm veya not ekleyin (Örn: &ldquo;24 sayfa okundu&rdquo;).
          </label>
          <Input
            id="routine-note-input"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Notunu yaz..."
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setNoteRoutine(null)}>
              İptal
            </Button>
            <Button onClick={handleSaveNote}>Notu Kaydet</Button>
          </div>
        </div>
      </Modal>

      {/* 6. Rutin Silme Onay Modalı */}
      <ConfirmDialog
        isOpen={!!routineToDelete}
        onClose={() => setRoutineToDelete(null)}
        onConfirm={confirmDeleteRoutine}
        title="Rutini Sil"
        description={`"${routineToDelete?.title}" adlı rutini silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`}
        confirmLabel="Rutini Sil"
        variant="destructive"
      />
    </div>
  )
}

export default function RoutinesPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-muted-foreground text-sm">
          Rutinler yükleniyor...
        </div>
      }
    >
      <RoutinesPageContent />
    </Suspense>
  )
}
