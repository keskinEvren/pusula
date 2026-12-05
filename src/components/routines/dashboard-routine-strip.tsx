'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import {
  Orbit,
  Check,
  ChevronRight,
  Moon,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { requireMutationData } from '@/lib/supabase/mutation'
import { DynamicIcon } from '@/components/ui/icon-picker'
import { useToast } from '@/lib/toast-context'
import type { Routine, RoutineLog } from '@/types/database'
import {
  getCurrentTimeBlock,
  TIME_BLOCK_META,
  formatDateToYmd,
  getDailyCompletionStatus,
  DAILY_COMPLETION_META,
  getRoutineStartDate,
} from '@/lib/routines-engine'

export function DashboardRoutineStrip({
  onOpenEveningCheckin,
}: {
  onOpenEveningCheckin?: () => void
} = {}) {
  const { toast } = useToast()
  const [routines, setRoutines] = useState<Routine[]>([])
  const [logs, setLogs] = useState<RoutineLog[]>([])
  const [isLoaded, setIsLoaded] = useState(false)

  const todayStr = formatDateToYmd(new Date())
  const currentBlock = getCurrentTimeBlock()
  const blockMeta = TIME_BLOCK_META[currentBlock]

  useEffect(() => {
    async function loadData() {
      const supabase = createClient()

      try {
        const [{ data: rData, error: rError }, { data: lData, error: lError }] = await Promise.all([
          supabase
            .from('routines')
            .select('*')
            .eq('is_active', true)
            .order('order_index', { ascending: true }),
          supabase
            .from('routine_logs')
            .select('*')
            .eq('log_date', todayStr),
        ])

        if (rError) throw rError
        if (lError) throw lError

        setRoutines((rData || []) as Routine[])
        setLogs((lData || []) as RoutineLog[])
      } catch (err) {
        console.error('Dashboard routine strip load error:', err)
        setRoutines([])
        setLogs([])
      } finally {
        setIsLoaded(true)
      }
    }

    loadData()
    const handleReload = () => loadData()
    window.addEventListener('pusula:routines-changed', handleReload)
    return () => {
      window.removeEventListener('pusula:routines-changed', handleReload)
    }
  }, [todayStr])

  const activeTodayRoutines = routines.filter((r) => r.is_active && getRoutineStartDate(r) <= todayStr)
  const currentBlockRoutines = activeTodayRoutines.filter(
    (r) => r.time_block === currentBlock || r.time_block === 'all_day'
  )
  const displayRoutines = currentBlockRoutines.length > 0 ? currentBlockRoutines : activeTodayRoutines.slice(0, 4)

  const frozenRoutineIds = new Set(
    logs.filter((l) => l.log_date === todayStr && l.status === 'frozen').map((l) => l.routine_id)
  )
  const actionableRoutines = displayRoutines.filter((r) => !frozenRoutineIds.has(r.id))
  const isFrozenDay = displayRoutines.length > 0 && actionableRoutines.length === 0

  const completedCount = actionableRoutines.filter((r) =>
    logs.some((l) => l.routine_id === r.id && l.log_date === todayStr && (l.status === 'completed' || l.status === 'micro_dose' || l.status === 'kintsugi_repaired'))
  ).length
  const totalCount = actionableRoutines.length
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0
  const completionStatus = getDailyCompletionStatus(percent, completedCount)
  const statusMeta = DAILY_COMPLETION_META[completionStatus]

  async function handleToggle(routineId: string) {
    const existingLog = logs.find(
      (l) => l.routine_id === routineId && l.log_date === todayStr
    )

    const supabase = createClient()
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum bulunamadı.')

      if (existingLog) {
        if (existingLog.status === 'frozen') {
          const updated = requireMutationData(
            await supabase
              .from('routine_logs')
              .update({ status: 'completed', completed_at: new Date().toISOString() })
              .eq('id', existingLog.id)
              .select('*')
              .single(),
            'Rutin durumu güncellenemedi.'
          )
          setLogs((prev) => prev.map((l) => (l.id === existingLog.id ? (updated as RoutineLog) : l)))
          return
        }

        requireMutationData(
          await supabase.from('routine_logs').delete().eq('id', existingLog.id).select('id').single(),
          'Rutin kaydının silindiği doğrulanamadı.'
        )
        setLogs((prev) => prev.filter((l) => l.id !== existingLog.id))
        return
      }

      const newLog = {
        user_id: user.id,
        routine_id: routineId,
        log_date: todayStr,
        status: 'completed' as const,
        note: null,
        duration_minutes: 0,
        completed_at: new Date().toISOString(),
      }

      const saved = requireMutationData(
        await supabase.from('routine_logs').insert([newLog]).select('*').single(),
        'Rutin tamamlaması backend tarafından doğrulanamadı.'
      )
      setLogs((prev) => [saved as RoutineLog, ...prev])
    } catch (err: any) {
      toast.error(err.message || 'Rutin durumu güncellenemedi.')
    }
  }

  if (!isLoaded || displayRoutines.length === 0) {
    return null
  }

  return (
    <div className="rounded-xl border border-border/60 bg-gradient-to-r from-card via-card/80 to-card/60 p-2.5 sm:p-3 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        {/* Sol Taraf: Aktif Zaman Bloğu ve İlerleme */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted/60 text-xs font-semibold">
            <DynamicIcon name={blockMeta.icon} className="h-3.5 w-3.5 text-primary" />
            <span className="text-foreground">{blockMeta.label.split(' ')[0]}</span>
            <span className="text-[10px] text-muted-foreground font-normal">
              ({completedCount}/{totalCount})
            </span>
          </div>

          {isFrozenDay ? (
            <div className="flex items-center gap-1.5 text-xs text-sky-400 font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_#38bdf8]" />
              <span>Mola Günü</span>
            </div>
          ) : (
            <div className="hidden md:flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotColor}`} />
              <span className={`font-semibold ${statusMeta.color}`}>%{percent}</span>
              <span className="text-[11px] text-muted-foreground font-medium">({statusMeta.label})</span>
            </div>
          )}
        </div>

        {/* Orta Taraf: Hızlı Tikleme Hapları (Chips) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 flex-1 justify-start sm:justify-center">
          {displayRoutines.map((routine) => {
            const routineLog = logs.find(
              (l) => l.routine_id === routine.id && l.log_date === todayStr
            )
            const isFrozen = routineLog?.status === 'frozen'
            const isDone = !!routineLog && !isFrozen

            return (
              <button
                key={routine.id}
                type="button"
                onClick={() => handleToggle(routine.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-all shrink-0 border ${
                  isFrozen
                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/30'
                    : isDone
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                    : 'bg-background/60 text-foreground/80 border-border/80 hover:bg-muted'
                }`}
                title={isFrozen ? 'Donduruldu / Mola (Tamamlamak için tıkla)' : undefined}
              >
                <span
                  className={`h-4 w-4 rounded flex items-center justify-center text-[10px] transition-colors ${
                    isFrozen
                      ? 'bg-sky-500/20 text-sky-400'
                      : isDone
                      ? 'bg-emerald-500 text-black'
                      : 'border border-muted-foreground/40'
                  }`}
                >
                  {isFrozen ? '🧊' : isDone ? <Check className="h-3 w-3 stroke-[3]" /> : null}
                </span>
                <DynamicIcon name={routine.icon} className="h-3.5 w-3.5 shrink-0" />
                <span className={`truncate max-w-[120px] ${isDone ? 'line-through opacity-70' : ''}`}>
                  {routine.title}
                </span>
              </button>
            )
          })}
        </div>

        {/* Sağ Taraf: Gün Sonu Check-in & Rutinler Linki */}
        <div className="flex items-center justify-end gap-3 shrink-0 pl-1">
          {onOpenEveningCheckin && (
            <button
              type="button"
              onClick={onOpenEveningCheckin}
              className="flex items-center gap-1 text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors"
            >
              <Moon className="h-3.5 w-3.5" />
              <span>Gün Sonu Check-in</span>
            </button>
          )}
          <Link
            href="/routines"
            className="flex items-center gap-1 text-xs font-semibold text-primary hover:text-primary/80 transition-colors"
          >
            <Orbit className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Rutinler & Takvim</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  )
}
