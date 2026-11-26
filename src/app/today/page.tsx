'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CalendarPlus,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  FolderKanban,
  Loader2,
  Moon,
  Orbit,
  Pause,
  Play,
  Plus,
  Rocket,
  Save,
  Sparkles,
  Sun,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { requireMutationData } from '@/lib/supabase/mutation'
import { PageHeader } from '@/components/layout/page-header'
import { EveningCheckinModal } from '@/components/modals/evening-checkin-modal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  countWords,
  JOURNAL_MOODS,
  JOURNAL_TEMPLATES,
  type JournalMood,
} from '@/lib/journal-engine'
import {
  addDays,
  formatDateToYmd,
  parseYmdToDate,
  TIME_BLOCK_META,
} from '@/lib/routines-engine'
import { useTimer } from '@/lib/timer-context'
import {
  buildTodaySnapshot,
  buildWeeklyReviewSnapshot,
  formatTodayHeaderDate,
} from '@/lib/today-engine'
import { useToast } from '@/lib/toast-context'
import { cn, formatCurrency } from '@/lib/utils'
import type {
  AgendaItem,
  JournalEntry,
  Project,
  Routine,
  RoutineLog,
  Transaction,
} from '@/types/database'

const MOOD_LIST = Object.values(JOURNAL_MOODS)

function getSupabaseErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message
  }
  return fallback
}

export default function TodayPage() {
  const { toast } = useToast()
  const {
    activeTimer,
    isRunning,
    elapsedSeconds,
    remainingSeconds,
    timerMode,
    startTimer,
    pauseTimer,
    resumeTimer,
    formatTime,
  } = useTimer()

  const todayStr = formatDateToYmd(new Date())
  const weekStartStr = formatDateToYmd(addDays(parseYmdToDate(todayStr), -6))

  const [activeView, setActiveView] = useState<'today' | 'weekly'>('today')
  const [loading, setLoading] = useState(true)
  const [agendaItems, setAgendaItems] = useState<AgendaItem[]>([])
  const [routines, setRoutines] = useState<Routine[]>([])
  const [routineLogs, setRoutineLogs] = useState<RoutineLog[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])

  // Quick Task Form State
  const [quickTitle, setQuickTitle] = useState('')
  const [quickProjectId, setQuickProjectId] = useState('')
  const [quickSubmitting, setQuickSubmitting] = useState(false)
  const [addingNextActionId, setAddingNextActionId] = useState<string | null>(null)

  // Quick Journal State
  const [journalTitle, setJournalTitle] = useState('')
  const [journalContent, setJournalContent] = useState('')
  const [journalMood, setJournalMood] = useState<JournalMood>('calm')
  const [journalSaving, setJournalSaving] = useState(false)

  // Weekly Review State
  const [nextActionDrafts, setNextActionDrafts] = useState<Record<string, string>>({})
  const [savingNextActionId, setSavingNextActionId] = useState<string | null>(null)
  const [retroTitle, setRetroTitle] = useState(`Haftalık Kapanış (${weekStartStr} – ${todayStr})`)
  const [retroContent, setRetroContent] = useState(JOURNAL_TEMPLATES.weekly_retro.content)
  const [retroMood, setRetroMood] = useState<JournalMood>('reflective')
  const [retroSaving, setRetroSaving] = useState(false)

  // Evening Check-in Modal
  const [isEveningCheckinOpen, setIsEveningCheckinOpen] = useState(false)

  const snapshot = useMemo(
    () =>
      buildTodaySnapshot({
        todayStr,
        agendaItems,
        routines,
        routineLogs,
        projects,
        journalEntries,
      }),
    [todayStr, agendaItems, routines, routineLogs, projects, journalEntries]
  )

  const weeklySnapshot = useMemo(
    () =>
      buildWeeklyReviewSnapshot({
        todayStr,
        agendaItems,
        routines,
        routineLogs,
        transactions,
        projects,
        journalEntries,
      }),
    [todayStr, agendaItems, routines, routineLogs, transactions, projects, journalEntries]
  )

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])

  const loadTodayData = useCallback(async () => {
    try {
      const supabase = createClient()
      const [agendaRes, routinesRes, logsRes, projectsRes, journalRes, txRes] = await Promise.all([
        supabase
          .from('agenda_items')
          .select('*')
          .lte('plan_date', todayStr)
          .order('plan_date', { ascending: true }),
        supabase
          .from('routines')
          .select('*')
          .eq('is_active', true)
          .order('order_index', { ascending: true }),
        supabase
          .from('routine_logs')
          .select('*')
          .gte('log_date', weekStartStr)
          .lte('log_date', todayStr),
        supabase.from('projects').select('*').order('updated_at', { ascending: false }),
        supabase
          .from('journal_entries')
          .select('*')
          .gte('entry_date', weekStartStr)
          .lte('entry_date', todayStr)
          .order('updated_at', { ascending: false })
          .limit(25),
        supabase
          .from('transactions')
          .select('*')
          .gte('date', weekStartStr)
          .lte('date', todayStr)
          .order('date', { ascending: false }),
      ])

      const loadedAgenda = (agendaRes.data || []) as AgendaItem[]
      const loadedRoutines = (routinesRes.data || []) as Routine[]
      const loadedLogs = (logsRes.data || []) as RoutineLog[]
      const loadedProjects = (projectsRes.data || []) as Project[]
      const loadedJournals = (journalRes.data || []) as JournalEntry[]
      const loadedTransactions = (txRes.data || []) as Transaction[]

      setAgendaItems(loadedAgenda)
      setRoutines(loadedRoutines)
      setRoutineLogs(loadedLogs)
      setProjects(loadedProjects)
      setJournalEntries(loadedJournals)
      setTransactions(loadedTransactions)

      // Initialize workbench next_action drafts
      const drafts: Record<string, string> = {}
      for (const p of loadedProjects) {
        if (p.status === 'Planlama' || p.status === 'Geliştirmede') {
          drafts[p.id] = p.next_action || ''
        }
      }
      setNextActionDrafts(drafts)

      // Preload today's freeform/daily journal note
      const existingTodayJournal =
        loadedJournals.find(
          (j) => j.entry_date === todayStr && j.template_type !== 'weekly_retro'
        ) ??
        loadedJournals.find((j) => j.entry_date === todayStr) ??
        null
      if (existingTodayJournal) {
        setJournalTitle(existingTodayJournal.title)
        setJournalContent(existingTodayJournal.content)
        setJournalMood(existingTodayJournal.mood as JournalMood)
      }

      // Preload this week's weekly_retro if present
      const existingRetro = loadedJournals.find(
        (j) =>
          j.template_type === 'weekly_retro' &&
          j.entry_date >= weekStartStr &&
          j.entry_date <= todayStr
      )
      if (existingRetro) {
        setRetroTitle(existingRetro.title)
        setRetroContent(existingRetro.content)
        setRetroMood(existingRetro.mood as JournalMood)
      }
    } catch (err) {
      console.error('Today data load error:', err)
      toast.error(getSupabaseErrorMessage(err, 'Günlük veriler yüklenemedi.'))
    } finally {
      setLoading(false)
    }
  }, [todayStr, weekStartStr, toast])

  useEffect(() => {
    void loadTodayData()
    const handleRoutinesChanged = () => {
      void loadTodayData()
    }
    window.addEventListener('pusula:routines-changed', handleRoutinesChanged)
    return () => {
      window.removeEventListener('pusula:routines-changed', handleRoutinesChanged)
    }
  }, [loadTodayData])

  const handleQuickAddAgenda = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanTitle = quickTitle.trim()
    if (!cleanTitle) return

    setQuickSubmitting(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış.')

      const inserted = requireMutationData(
        await supabase
          .from('agenda_items')
          .insert({
            user_id: user.id,
            title: cleanTitle,
            plan_date: todayStr,
            status: 'planned',
            project_id: quickProjectId || null,
            timer_mode: 'stopwatch',
            duration_seconds: 0,
          })
          .select()
          .single(),
        'Görev eklenemedi.'
      )

      setAgendaItems((prev) => [...prev, inserted as AgendaItem])
      setQuickTitle('')
      setQuickProjectId('')
      toast.success('Bugünün ajandasına eklendi.')
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Görev eklenemedi.'))
    } finally {
      setQuickSubmitting(false)
    }
  }

  const handleToggleAgendaComplete = async (item: AgendaItem) => {
    const isNowComplete = item.status !== 'completed'
    const nextStatus: AgendaItem['status'] = isNowComplete ? 'completed' : 'planned'
    const completedAt = isNowComplete ? new Date().toISOString() : null
    const isLateCompleted = isNowComplete && Boolean(item.plan_date && item.plan_date < todayStr)

    try {
      const supabase = createClient()
      const updated = requireMutationData(
        await supabase
          .from('agenda_items')
          .update({
            status: nextStatus,
            completed_at: completedAt,
            is_late_completed: isLateCompleted,
            updated_at: new Date().toISOString(),
          })
          .eq('id', item.id)
          .select()
          .single(),
        'Görev durumu güncellenemedi.'
      )

      setAgendaItems((prev) => prev.map((a) => (a.id === item.id ? (updated as AgendaItem) : a)))
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Görev durumu güncellenemedi.'))
    }
  }

  const handleMoveOverdueToToday = async (item: AgendaItem) => {
    try {
      const supabase = createClient()
      const updated = requireMutationData(
        await supabase
          .from('agenda_items')
          .update({
            plan_date: todayStr,
            updated_at: new Date().toISOString(),
          })
          .eq('id', item.id)
          .select()
          .single(),
        'Görev bugüne taşınamadı.'
      )

      setAgendaItems((prev) => prev.map((a) => (a.id === item.id ? (updated as AgendaItem) : a)))
      toast.success(`"${item.title}" bugüne taşındı.`)
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Görev bugüne taşınamadı.'))
    }
  }

  const handleAddProjectNextActionToToday = async (project: Project) => {
    const actionTitle = project.next_action?.trim()
    if (!actionTitle) return

    setAddingNextActionId(project.id)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış.')

      const inserted = requireMutationData(
        await supabase
          .from('agenda_items')
          .insert({
            user_id: user.id,
            title: actionTitle,
            plan_date: todayStr,
            project_id: project.id,
            status: 'planned',
            timer_mode: 'stopwatch',
            duration_seconds: 0,
          })
          .select()
          .single(),
        'Sıradaki adım eklenemedi.'
      )

      setAgendaItems((prev) => [...prev, inserted as AgendaItem])
      toast.success(`"${actionTitle}" bugünün görevlerine eklendi.`)
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Görev eklenemedi.'))
    } finally {
      setAddingNextActionId(null)
    }
  }

  const handleToggleRoutine = async (routine: Routine) => {
    const existingLog = routineLogs.find(
      (l) => l.routine_id === routine.id && l.log_date === todayStr
    )

    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış.')

      const isAlreadyDone =
        existingLog &&
        (existingLog.status === 'completed' ||
          existingLog.status === 'micro_dose' ||
          existingLog.status === 'kintsugi_repaired')

      if (isAlreadyDone && existingLog) {
        const { error } = await supabase.from('routine_logs').delete().eq('id', existingLog.id)
        if (error) throw error
        setRoutineLogs((prev) => prev.filter((l) => l.id !== existingLog.id))
      } else {
        const nowIso = new Date().toISOString()
        const upserted = requireMutationData(
          await supabase
            .from('routine_logs')
            .upsert(
              {
                user_id: user.id,
                routine_id: routine.id,
                log_date: todayStr,
                status: 'completed',
                duration_minutes: routine.target_duration_minutes || 0,
                completed_at: nowIso,
              },
              { onConflict: 'routine_id,log_date' }
            )
            .select()
            .single(),
          'Rutin kaydedilemedi.'
        )

        setRoutineLogs((prev) => {
          const withoutCurrent = prev.filter(
            (l) => !(l.routine_id === routine.id && l.log_date === todayStr)
          )
          return [...withoutCurrent, upserted as RoutineLog]
        })
      }

      window.dispatchEvent(new Event('pusula:routines-changed'))
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Rutin güncellenemedi.'))
    }
  }

  const handleSaveQuickJournal = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanContent = journalContent.trim()
    if (!cleanContent) {
      toast.error('Lütfen günlük notunuza kısa bir şeyler yazın.')
      return
    }

    const cleanTitle = journalTitle.trim() || `${todayStr} Gün Özeti`
    const wordCount = countWords(cleanContent)

    setJournalSaving(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış.')

      const existing =
        journalEntries.find(
          (j) => j.entry_date === todayStr && j.template_type !== 'weekly_retro'
        ) ??
        journalEntries.find((j) => j.entry_date === todayStr) ??
        null

      if (existing) {
        const updated = requireMutationData(
          await supabase
            .from('journal_entries')
            .update({
              title: cleanTitle,
              content: cleanContent,
              mood: journalMood,
              word_count: wordCount,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existing.id)
            .select()
            .single(),
          'Günlük güncellenemedi.'
        )

        setJournalEntries((prev) =>
          prev.map((j) => (j.id === existing.id ? (updated as JournalEntry) : j))
        )
        toast.success('Bugünün günlük notu güncellendi.')
      } else {
        const inserted = requireMutationData(
          await supabase
            .from('journal_entries')
            .insert({
              user_id: user.id,
              entry_date: todayStr,
              title: cleanTitle,
              content: cleanContent,
              mood: journalMood,
              template_type: 'freeform',
              tags: [],
              pinned: false,
              word_count: wordCount,
            })
            .select()
            .single(),
          'Günlük kaydedilemedi.'
        )

        setJournalEntries((prev) => [inserted as JournalEntry, ...prev])
        toast.success('Bugünün günlük notu kaydedildi.')
      }
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Günlük kaydedilemedi.'))
    } finally {
      setJournalSaving(false)
    }
  }

  const handleUpdateProjectNextAction = async (projectId: string) => {
    const nextAction = (nextActionDrafts[projectId] || '').trim() || null
    setSavingNextActionId(projectId)
    try {
      const supabase = createClient()
      const updated = requireMutationData(
        await supabase
          .from('projects')
          .update({
            next_action: nextAction,
            updated_at: new Date().toISOString(),
          })
          .eq('id', projectId)
          .select()
          .single(),
        'Sıradaki adım güncellenemedi.'
      )

      setProjects((prev) => prev.map((p) => (p.id === projectId ? (updated as Project) : p)))
      toast.success('Proje sıradaki adımı güncellendi.')
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Sıradaki adım güncellenemedi.'))
    } finally {
      setSavingNextActionId(null)
    }
  }

  const handleSaveWeeklyRetro = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanContent = retroContent.trim()
    if (!cleanContent) {
      toast.error('Lütfen haftalık değerlendirme metnini doldurun.')
      return
    }

    const cleanTitle = retroTitle.trim() || `Haftalık Kapanış (${weekStartStr} – ${todayStr})`
    const wordCount = countWords(cleanContent)

    setRetroSaving(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış.')

      const existingRetro =
        journalEntries.find(
          (j) =>
            j.template_type === 'weekly_retro' &&
            j.entry_date >= weekStartStr &&
            j.entry_date <= todayStr
        ) ?? null

      if (existingRetro) {
        const updated = requireMutationData(
          await supabase
            .from('journal_entries')
            .update({
              title: cleanTitle,
              content: cleanContent,
              mood: retroMood,
              word_count: wordCount,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existingRetro.id)
            .select()
            .single(),
          'Haftalık retro güncellenemedi.'
        )

        setJournalEntries((prev) =>
          prev.map((j) => (j.id === existingRetro.id ? (updated as JournalEntry) : j))
        )
        toast.success('Haftalık kapanış retrospektifi güncellendi.')
      } else {
        const inserted = requireMutationData(
          await supabase
            .from('journal_entries')
            .insert({
              user_id: user.id,
              entry_date: todayStr,
              title: cleanTitle,
              content: cleanContent,
              mood: retroMood,
              template_type: 'weekly_retro',
              tags: ['haftalık-kapanış'],
              pinned: false,
              word_count: wordCount,
            })
            .select()
            .single(),
          'Haftalık retro kaydedilemedi.'
        )

        setJournalEntries((prev) => [inserted as JournalEntry, ...prev])
        toast.success('Haftalık kapanış seyir defterine kaydedildi!')
      }
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err, 'Haftalık retro kaydedilemedi.'))
    } finally {
      setRetroSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-16 rounded-xl bg-card/60 border border-border/40" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-card/60 border border-border/40" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-80 rounded-xl bg-card/60 border border-border/40" />
          <div className="lg:col-span-5 h-80 rounded-xl bg-card/60 border border-border/40" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bugün"
        description={formatTodayHeaderDate(todayStr)}
        badge={
          <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary gap-1">
            <Sun className="h-3 w-3" />
            <span>%{snapshot.dailyScore.percent} Günlük Odak</span>
          </Badge>
        }
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsEveningCheckinOpen(true)}
              className="flex-1 sm:flex-initial gap-2 h-9 text-xs border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-300"
            >
              <Moon className="h-4 w-4" />
              Gün Sonu Check-in
            </Button>
            <Link href="/agenda" className="flex-1 sm:flex-initial">
              <Button variant="outline" className="w-full sm:w-auto gap-2 h-9 text-xs">
                <CalendarCheck className="h-4 w-4" />
                Ajanda
              </Button>
            </Link>
          </>
        }
      />

      {/* Bugün | Haftalık Kapanış Tab Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-xl border border-border/60 bg-card/60 p-1">
          <button
            type="button"
            onClick={() => setActiveView('today')}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors',
              activeView === 'today'
                ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
            )}
          >
            <Sun className="h-3.5 w-3.5" />
            <span>Bugün</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveView('weekly')}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors',
              activeView === 'weekly'
                ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
            )}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Haftalık Kapanış</span>
          </button>
        </div>

        {activeView === 'weekly' && (
          <span className="text-xs text-muted-foreground">
            Dönem: {weeklySnapshot.startDate} – {weeklySnapshot.endDate} (Son 7 Gün)
          </span>
        )}
      </div>

      {activeView === 'today' ? (
        <>
          {/* 3-Card Daily Summary Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="border-border/60 bg-card/60">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Bugünün Görevleri</p>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tabular-nums text-foreground">
                      {snapshot.agenda.completedToday} / {snapshot.agenda.totalToday}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      (%{snapshot.agenda.progressPercent})
                    </span>
                  </div>
                  {snapshot.agenda.overdue.length > 0 && (
                    <Badge
                      variant="outline"
                      className="text-[11px] border-amber-500/40 bg-amber-500/10 text-amber-400 gap-1"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      {snapshot.agenda.overdue.length} gecikmiş görev
                    </Badge>
                  )}
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
                  <CalendarCheck className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-border/60 bg-card/60">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Günlük Rutinler</p>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tabular-nums text-foreground">
                      {snapshot.routines.completedCount} / {snapshot.routines.totalDue}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      (%{snapshot.routines.progressPercent})
                    </span>
                  </div>
                  {snapshot.routines.isFrozenDay && (
                    <Badge
                      variant="outline"
                      className="text-[11px] border-sky-500/40 bg-sky-500/10 text-sky-400"
                    >
                      Dondurulmuş Gün
                    </Badge>
                  )}
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 shrink-0">
                  <Orbit className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-border/60 bg-card/60">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Tezgâh Odağı</p>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tabular-nums text-foreground">
                      {snapshot.workbenchProjects.length} / 2
                    </span>
                    <Link
                      href="/projects"
                      className="text-xs text-primary hover:underline inline-flex items-center gap-0.5"
                    >
                      Projeler <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Focus Gate aktif kapasite</p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-400 shrink-0">
                  <Rocket className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Main 2-Column Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Agenda & Workbench Projects */}
            <div className="lg:col-span-7 space-y-6">
              <Card className="border-border/60 bg-card/70">
                <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <CalendarCheck className="h-4 w-4 text-primary" />
                      <span>Bugünün Görevleri</span>
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Hızlı ekle, odak sayacını başlat veya gecikenleri kurtar
                    </CardDescription>
                  </div>
                  <Link
                    href="/agenda"
                    className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>Tüm Ajanda</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardHeader>

                <CardContent className="space-y-4">
                  {/* Inline Quick-Add Form */}
                  <form onSubmit={handleQuickAddAgenda} className="flex flex-col sm:flex-row gap-2">
                    <Input
                      value={quickTitle}
                      onChange={(e) => setQuickTitle(e.target.value)}
                      placeholder="Bugün tamamlanacak somut bir adım ekle..."
                      className="flex-1 h-9 text-sm"
                    />
                    <Select
                      value={quickProjectId}
                      onChange={(e) => setQuickProjectId(e.target.value)}
                      className="sm:w-44 h-9 text-xs"
                      aria-label="Proje Seç"
                    >
                      <option value="">Proje (Opsiyonel)</option>
                      {projects
                        .filter((p) => p.status !== 'Arşiv')
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </Select>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={quickSubmitting || !quickTitle.trim()}
                      className="h-9 px-3.5 gap-1.5 shrink-0"
                    >
                      {quickSubmitting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      <span>Ekle</span>
                    </Button>
                  </form>

                  {/* Overdue Rescue Box */}
                  {snapshot.agenda.overdue.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>Gecikmiş Görevler ({snapshot.agenda.overdue.length})</span>
                        </div>
                        <span className="text-[11px] text-amber-300/80">
                          Bugüne çek veya tamamla
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {snapshot.agenda.overdue.map((item) => {
                          const linkedProject = item.project_id
                            ? projectMap.get(item.project_id)
                            : undefined
                          return (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-card/70 px-2.5 py-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => handleToggleAgendaComplete(item)}
                                  className="text-amber-400 hover:text-emerald-400 transition-colors shrink-0"
                                  aria-label={`${item.title} tamamla`}
                                >
                                  <Circle className="h-4 w-4" />
                                </button>
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-foreground truncate">
                                    {item.title}
                                  </p>
                                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                                    <span>{item.plan_date}</span>
                                    {linkedProject && (
                                      <span className="text-primary/90 truncate">
                                        • {linkedProject.name}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleMoveOverdueToToday(item)}
                                className="h-7 px-2.5 text-[11px] border-amber-500/40 text-amber-300 hover:bg-amber-500/15 shrink-0 gap-1"
                              >
                                <CalendarPlus className="h-3 w-3" />
                                <span>Bugüne Taşı</span>
                              </Button>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {/* Today's Agenda List */}
                  {snapshot.agenda.todayItems.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border/60 py-8 px-4 text-center space-y-1.5">
                      <Sparkles className="h-6 w-6 text-muted-foreground/50 mx-auto" />
                      <p className="text-sm font-medium text-muted-foreground">
                        Bugün için planlanmış görev yok.
                      </p>
                      <p className="text-xs text-muted-foreground/75">
                        Yukarıdan ekleyebilir veya tezgâhtaki projenin sıradaki adımını bugüne çekebilirsin.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {snapshot.agenda.todayItems.map((item) => {
                        const isDone = item.status === 'completed'
                        const linkedProject = item.project_id
                          ? projectMap.get(item.project_id)
                          : undefined
                        const isThisActive = activeTimer?.itemId === item.id
                        const isThisRunning = isThisActive && isRunning

                        return (
                          <div
                            key={item.id}
                            className={cn(
                              'flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 transition-colors',
                              isThisActive
                                ? 'border-primary/50 bg-primary/5'
                                : isDone
                                ? 'border-border/40 bg-muted/20 opacity-75'
                                : 'border-border/60 bg-card/80 hover:border-border'
                            )}
                          >
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => handleToggleAgendaComplete(item)}
                                className={cn(
                                  'mt-0.5 shrink-0 transition-colors',
                                  isDone
                                    ? 'text-emerald-400 hover:text-emerald-300'
                                    : 'text-muted-foreground hover:text-primary'
                                )}
                                aria-label={isDone ? `${item.title} geri al` : `${item.title} tamamla`}
                              >
                                {isDone ? (
                                  <CheckCircle2 className="h-4 w-4" />
                                ) : (
                                  <Circle className="h-4 w-4" />
                                )}
                              </button>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={cn(
                                    'text-sm font-medium leading-snug break-words',
                                    isDone ? 'line-through text-muted-foreground' : 'text-foreground'
                                  )}
                                >
                                  {item.title}
                                </p>
                                <div className="flex flex-wrap items-center gap-2 mt-1">
                                  {item.plan_time && (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                      <Clock className="h-3 w-3" />
                                      {item.plan_time}
                                    </span>
                                  )}
                                  {linkedProject && (
                                    <Link href={`/projects/${linkedProject.slug}`}>
                                      <Badge
                                        variant="secondary"
                                        className="text-[11px] px-1.5 py-0 font-medium hover:bg-primary/15"
                                      >
                                        {linkedProject.name}
                                      </Badge>
                                    </Link>
                                  )}
                                  {isThisActive && (
                                    <Badge
                                      variant="outline"
                                      className="text-[11px] px-1.5 py-0 border-primary/40 text-primary tabular-nums"
                                    >
                                      {timerMode === 'pomodoro'
                                        ? formatTime(remainingSeconds)
                                        : formatTime(elapsedSeconds)}
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </div>

                            {!isDone && (
                              <Button
                                type="button"
                                size="sm"
                                variant={isThisRunning ? 'default' : 'ghost'}
                                onClick={() => {
                                  if (isThisRunning) {
                                    void pauseTimer()
                                  } else if (isThisActive) {
                                    resumeTimer()
                                  } else {
                                    void startTimer(item, linkedProject?.name || null)
                                  }
                                }}
                                className="h-8 px-2.5 gap-1 text-xs shrink-0"
                                title={
                                  isThisRunning ? 'Odak sayacını duraklat' : 'Odak sayacını başlat'
                                }
                              >
                                {isThisRunning ? (
                                  <>
                                    <Pause className="h-3.5 w-3.5" />
                                    <span className="hidden sm:inline">Duraklat</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="h-3.5 w-3.5" />
                                    <span className="hidden sm:inline">Odaklan</span>
                                  </>
                                )}
                              </Button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Workbench Projects Card */}
              <Card className="border-border/60 bg-card/70">
                <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <FolderKanban className="h-4 w-4 text-amber-400" />
                      <span>Tezgâhtaki Projeler</span>
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Planlama ve geliştirme aşamasındaki aktif projelerinizin sıradaki adımı
                    </CardDescription>
                  </div>
                  <Link
                    href="/projects"
                    className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>Projeler</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardHeader>

                <CardContent>
                  {snapshot.workbenchProjects.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border/60 py-6 px-4 text-center space-y-2">
                      <p className="text-sm font-medium text-muted-foreground">
                        Şu an tezgâhta aktif projeniz yok.
                      </p>
                      <Link href="/projects">
                        <Button size="sm" variant="outline" className="text-xs">
                          Fikir Havuzundan Tezgâha Al
                        </Button>
                      </Link>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {snapshot.workbenchProjects.map((project) => {
                        const hasNextAction = Boolean(project.next_action?.trim())
                        const isAdding = addingNextActionId === project.id

                        return (
                          <div
                            key={project.id}
                            className="rounded-xl border border-border/60 bg-background/40 p-3.5 flex flex-col justify-between gap-3"
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <Link
                                  href={`/projects/${project.slug}`}
                                  className="text-sm font-semibold text-foreground hover:text-primary transition-colors truncate"
                                >
                                  {project.name}
                                </Link>
                                <Badge variant="outline" className="text-[11px] shrink-0">
                                  {project.status}
                                </Badge>
                              </div>
                              {hasNextAction ? (
                                <p className="text-xs text-muted-foreground line-clamp-2">
                                  <span className="font-semibold text-foreground/80">
                                    Sıradaki Adım:{' '}
                                  </span>
                                  {project.next_action}
                                </p>
                              ) : (
                                <p className="text-xs text-muted-foreground/70 italic">
                                  Sıradaki adım henüz tanımlanmamış.
                                </p>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1">
                              {hasNextAction ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={isAdding}
                                  onClick={() => handleAddProjectNextActionToToday(project)}
                                  className="w-full h-8 text-xs gap-1.5"
                                >
                                  {isAdding ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Plus className="h-3.5 w-3.5" />
                                  )}
                                  <span>Bugüne Görev Ekle</span>
                                </Button>
                              ) : (
                                <Link href={`/projects/${project.slug}`} className="w-full">
                                  <Button size="sm" variant="outline" className="w-full h-8 text-xs">
                                    Adım Belirle
                                  </Button>
                                </Link>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Right Column: Daily Routines & Quick Journal */}
            <div className="lg:col-span-5 space-y-6">
              <Card className="border-border/60 bg-card/70">
                <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Orbit className="h-4 w-4 text-emerald-400" />
                      <span>Bugünün Rutinleri</span>
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Tek tıkla bugünün zincirini mühürle
                    </CardDescription>
                  </div>
                  <Link
                    href="/routines"
                    className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>Rutinleri Yönet</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardHeader>

                <CardContent>
                  {snapshot.routines.activeForToday.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border/60 py-6 px-4 text-center space-y-2">
                      <p className="text-sm font-medium text-muted-foreground">
                        Aktif günlük rutininiz bulunmuyor.
                      </p>
                      <Link href="/routines?new=true">
                        <Button size="sm" variant="outline" className="text-xs">
                          İlk Rutini Oluştur
                        </Button>
                      </Link>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {snapshot.routines.activeForToday.map((routine) => {
                        const isCompleted = snapshot.routines.completedIds.includes(routine.id)
                        const isFrozen = snapshot.routines.frozenIds.includes(routine.id)
                        const blockMeta = TIME_BLOCK_META[routine.time_block]

                        return (
                          <button
                            key={routine.id}
                            type="button"
                            onClick={() => handleToggleRoutine(routine)}
                            className={cn(
                              'w-full flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-all',
                              isCompleted
                                ? 'border-emerald-500/40 bg-emerald-500/10'
                                : isFrozen
                                ? 'border-sky-500/30 bg-sky-500/5 opacity-80'
                                : 'border-border/60 bg-card/80 hover:border-border hover:bg-muted/30'
                            )}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={cn(
                                  'flex h-5 w-5 items-center justify-center rounded-md border shrink-0 transition-colors',
                                  isCompleted
                                    ? 'border-emerald-500 bg-emerald-500 text-emerald-950'
                                    : 'border-muted-foreground/40 bg-background/60'
                                )}
                              >
                                {isCompleted && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                              </span>
                              <div className="min-w-0">
                                <p
                                  className={cn(
                                    'text-sm font-medium truncate',
                                    isCompleted
                                      ? 'text-emerald-200 line-through'
                                      : 'text-foreground'
                                  )}
                                >
                                  {routine.title}
                                </p>
                                <div className="flex items-center gap-2 text-[11px] text-muted-foreground mt-0.5">
                                  <span className={cn('px-1.5 py-0 rounded border', blockMeta.color)}>
                                    {blockMeta.label.split(' ')[0]}
                                  </span>
                                  {routine.target_duration_minutes && (
                                    <span>{routine.target_duration_minutes} dk</span>
                                  )}
                                  {isFrozen && <span className="text-sky-400">Donduruldu</span>}
                                </div>
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Quick Journal Card */}
              <Card className="border-border/60 bg-card/70">
                <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <BookOpen className="h-4 w-4 text-sky-400" />
                      <span>Günün Hızlı Notu</span>
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Bugüne ait ruh halini ve kısa muhasebeni kaydet
                    </CardDescription>
                  </div>
                  <Link
                    href="/journal"
                    className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>Seyir Defteri</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardHeader>

                <CardContent>
                  <form onSubmit={handleSaveQuickJournal} className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {MOOD_LIST.map((m) => {
                        const active = journalMood === m.key
                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => setJournalMood(m.key)}
                            className={cn(
                              'rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
                              active
                                ? m.color
                                : 'border-border/60 bg-background/50 text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {m.label.split(' / ')[0]}
                          </button>
                        )
                      })}
                    </div>

                    <Input
                      value={journalTitle}
                      onChange={(e) => setJournalTitle(e.target.value)}
                      placeholder={`Başlık (opsiyonel — varsayılan: ${todayStr} Gün Özeti)`}
                      className="h-9 text-xs"
                    />

                    <Textarea
                      value={journalContent}
                      onChange={(e) => setJournalContent(e.target.value)}
                      placeholder="Bugün nasıl geçti, neyi ilerlettin veya zihninde ne var?"
                      rows={4}
                      className="text-sm resize-y"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground">
                        {countWords(journalContent)} kelime
                        {snapshot.todayJournal ? ' • Bugünkü kayıt düzenleniyor' : ''}
                      </span>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={journalSaving || !journalContent.trim()}
                        className="h-8 px-3.5 gap-1.5 text-xs"
                      >
                        {journalSaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        <span>{snapshot.todayJournal ? 'Güncelle' : 'Kaydet'}</span>
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      ) : (
        /* Weekly Review Panel */
        <div className="space-y-6">
          {/* 3-Card Weekly Summary Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="border-border/60 bg-card/60">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">7 Günlük Görevler</p>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tabular-nums text-foreground">
                      {weeklySnapshot.tasks.completedCount} / {weeklySnapshot.tasks.totalScheduled}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      (%{weeklySnapshot.tasks.completionPercent})
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Son 7 gündeki planlı işler</p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-border/60 bg-card/60">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">7 Günlük Rutinler</p>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tabular-nums text-foreground">
                      %{weeklySnapshot.routines.averagePercent}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      ({weeklySnapshot.routines.completedCount} / {weeklySnapshot.routines.totalDue})
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Haftalık tutarlılık ortalaması</p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 shrink-0">
                  <Orbit className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-border/60 bg-card/60">
              <CardContent className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    7 Günlük Finansal Nabız
                  </p>
                  <div className="flex items-baseline gap-2">
                    <span className="text-xl font-bold tabular-nums text-rose-400">
                      -{formatCurrency(weeklySnapshot.finance.totalExpense)}
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-emerald-400">
                      +{formatCurrency(weeklySnapshot.finance.totalIncome)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Kişisel + Startup (İş) toplamı</p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-400 shrink-0">
                  <Wallet className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 7-Day Daily Progress Strip */}
          <Card className="border-border/60 bg-card/70">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Son 7 Gün Ritmi</CardTitle>
              <CardDescription className="text-xs">
                Günlük tamamlanan görev ve rutin yoğunluğu
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
                {weeklySnapshot.days.map((day) => {
                  const isToday = day.date === todayStr
                  return (
                    <div
                      key={day.date}
                      className={cn(
                        'rounded-xl border p-3 space-y-1.5',
                        isToday
                          ? 'border-primary/50 bg-primary/10'
                          : 'border-border/60 bg-background/40'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-foreground">{day.dayLabel}</span>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {day.date.slice(5)}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Görev:{' '}
                        <span className="font-semibold text-foreground">{day.tasksCompleted}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Rutin:{' '}
                        <span
                          className={cn(
                            'font-semibold',
                            day.routinePercent >= 80
                              ? 'text-emerald-400'
                              : day.routinePercent >= 40
                              ? 'text-amber-400'
                              : 'text-muted-foreground'
                          )}
                        >
                          %{day.routinePercent}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Personal vs Startup Finance Pulse & Workbench Next Action */}
            <div className="lg:col-span-6 space-y-6">
              <Card className="border-border/60 bg-card/70">
                <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">Kişisel vs Startup (İş) 7 Günlük Özet</CardTitle>
                    <CardDescription className="text-xs">
                      Haftalık harcama ve gelir dağılımı
                    </CardDescription>
                  </div>
                  <Link
                    href="/transactions"
                    className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>Hareketler</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-border/60 bg-background/40 p-3.5 space-y-2">
                      <span className="text-xs font-semibold text-muted-foreground">Kişisel</span>
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <TrendingDown className="h-3.5 w-3.5" /> Harcama
                        </span>
                        <span className="font-bold tabular-nums">
                          {formatCurrency(weeklySnapshot.finance.personalExpense)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <TrendingUp className="h-3.5 w-3.5" /> Gelir
                        </span>
                        <span className="font-bold tabular-nums">
                          {formatCurrency(weeklySnapshot.finance.personalIncome)}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/60 bg-background/40 p-3.5 space-y-2">
                      <span className="text-xs font-semibold text-amber-400">Startup / İş</span>
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <TrendingDown className="h-3.5 w-3.5" /> Harcama
                        </span>
                        <span className="font-bold tabular-nums">
                          {formatCurrency(weeklySnapshot.finance.startupExpense)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <TrendingUp className="h-3.5 w-3.5" /> Gelir
                        </span>
                        <span className="font-bold tabular-nums">
                          {formatCurrency(weeklySnapshot.finance.startupIncome)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {weeklySnapshot.finance.projectBreakdown.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-muted-foreground">
                        Proje Bazlı 7 Günlük Kırılım
                      </p>
                      <div className="space-y-1.5">
                        {weeklySnapshot.finance.projectBreakdown.map((item) => (
                          <div
                            key={item.projectId}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/30 px-3 py-2 text-xs"
                          >
                            <span className="font-medium text-foreground truncate">
                              {item.projectName}
                            </span>
                            <div className="flex items-center gap-3 tabular-nums shrink-0">
                              <span className="text-rose-400">-{formatCurrency(item.expense)}</span>
                              <span className="text-emerald-400">+{formatCurrency(item.income)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Inline Workbench next_action Updater */}
              <Card className="border-border/60 bg-card/70">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <FolderKanban className="h-4 w-4 text-amber-400" />
                    <span>Gelecek Haftanın Proje Adımları</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Tezgâhtaki projelerin bir sonraki somut adımını doğrudan güncelleyin
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-3">
                  {snapshot.workbenchProjects.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Tezgâhta aktif proje bulunmuyor.
                    </p>
                  ) : (
                    snapshot.workbenchProjects.map((project) => {
                      const isSaving = savingNextActionId === project.id
                      return (
                        <div
                          key={project.id}
                          className="rounded-xl border border-border/60 bg-background/40 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Link
                              href={`/projects/${project.slug}`}
                              className="text-xs font-semibold text-foreground hover:text-primary"
                            >
                              {project.name}
                            </Link>
                            <Badge variant="outline" className="text-[11px]">
                              {project.status}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-2">
                            <Input
                              value={nextActionDrafts[project.id] ?? project.next_action ?? ''}
                              onChange={(e) =>
                                setNextActionDrafts((prev) => ({
                                  ...prev,
                                  [project.id]: e.target.value,
                                }))
                              }
                              placeholder="Örn: Stripe webhook testlerini çalıştır"
                              className="h-8 text-xs flex-1"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isSaving}
                              onClick={() => handleUpdateProjectNextAction(project.id)}
                              className="h-8 px-3 text-xs gap-1 shrink-0"
                            >
                              {isSaving ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Save className="h-3 w-3" />
                              )}
                              <span>Kaydet</span>
                            </Button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Right: 1-Click Weekly Retro Journal */}
            <div className="lg:col-span-6">
              <Card className="border-border/60 bg-card/70">
                <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-primary" />
                      <span>Haftalık Retro Günlüğü</span>
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Seyir Defteri&apos;ne `Haftalık Kapanış` şablonuyla kaydedilir
                    </CardDescription>
                  </div>
                  <Link
                    href="/journal"
                    className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>Günlükler</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </CardHeader>

                <CardContent>
                  <form onSubmit={handleSaveWeeklyRetro} className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {MOOD_LIST.map((m) => {
                        const active = retroMood === m.key
                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => setRetroMood(m.key)}
                            className={cn(
                              'rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
                              active
                                ? m.color
                                : 'border-border/60 bg-background/50 text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {m.label.split(' / ')[0]}
                          </button>
                        )
                      })}
                    </div>

                    <Input
                      value={retroTitle}
                      onChange={(e) => setRetroTitle(e.target.value)}
                      placeholder="Haftalık Kapanış Başlığı"
                      className="h-9 text-xs"
                    />

                    <Textarea
                      value={retroContent}
                      onChange={(e) => setRetroContent(e.target.value)}
                      rows={11}
                      className="text-sm font-mono leading-relaxed resize-y"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground">
                        {countWords(retroContent)} kelime
                        {weeklySnapshot.existingWeeklyRetro
                          ? ' • Bu haftanın retrosu düzenleniyor'
                          : ''}
                      </span>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={retroSaving || !retroContent.trim()}
                        className="h-8 px-4 gap-1.5 text-xs"
                      >
                        {retroSaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {weeklySnapshot.existingWeeklyRetro
                            ? 'Retroyu Güncelle'
                            : 'Retroyu Kaydet'}
                        </span>
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      )}

      <EveningCheckinModal
        isOpen={isEveningCheckinOpen}
        onClose={() => {
          setIsEveningCheckinOpen(false)
          void loadTodayData()
        }}
        projects={projects}
      />
    </div>
  )
}
