'use client'

import { useEffect, useState } from 'react'
import { Check, CheckCircle2, Feather, Loader2, Moon, Plus, Sparkles, Target } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/lib/toast-context'
import { formatDateToYmd, addDays } from '@/lib/routines-engine'
import { countWords, JOURNAL_MOODS, type JournalMood } from '@/lib/journal-engine'
import type { Project, Routine, RoutineLog } from '@/types/database'

interface EveningCheckinModalProps {
  isOpen: boolean
  onClose: () => void
  projects?: Project[]
}

type RoutineActionStatus = 'completed' | 'micro_dose' | 'skipped'

export function EveningCheckinModal({ isOpen, onClose, projects = [] }: EveningCheckinModalProps) {
  const { toast } = useToast()
  const todayStr = formatDateToYmd(new Date())
  const tomorrowStr = formatDateToYmd(addDays(new Date(), 1))

  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [routines, setRoutines] = useState<Routine[]>([])
  const [routineStatuses, setRoutineStatuses] = useState<Record<string, RoutineActionStatus | null>>({})

  // Adım 2: Günlük özeti
  const [mood, setMood] = useState<JournalMood>('calm')
  const [journalTitle, setJournalTitle] = useState('')
  const [journalContent, setJournalContent] = useState('')

  // Adım 3: Yarının 1-3 odağı
  const [tomorrowTasks, setTomorrowTasks] = useState<Array<{ title: string; project_id: string }>>([
    { title: '', project_id: '' },
  ])

  useEffect(() => {
    if (!isOpen) return
    let active = true

    async function load() {
      setLoading(true)
      try {
        const supabase = createClient()
        const [{ data: rData }, { data: lData }] = await Promise.all([
          supabase.from('routines').select('*').eq('is_active', true).order('order_index', { ascending: true }),
          supabase.from('routine_logs').select('*').eq('log_date', todayStr),
        ])

        if (!active) return
        const validRoutines = (rData || []) as Routine[]
        setRoutines(validRoutines)

        const statusMap: Record<string, RoutineActionStatus | null> = {}
        for (const r of validRoutines) {
          const existing = (lData || []).find((l: RoutineLog) => l.routine_id === r.id)
          if (existing && (existing.status === 'completed' || existing.status === 'micro_dose' || existing.status === 'skipped')) {
            statusMap[r.id] = existing.status
          } else {
            statusMap[r.id] = null
          }
        }
        setRoutineStatuses(statusMap)
      } catch (err) {
        console.error('Evening check-in load error:', err)
      } finally {
        if (active) setLoading(false)
      }
    }

    load()
    return () => {
      active = false
    }
  }, [isOpen, todayStr])

  const setRoutineChoice = (routineId: string, nextStatus: RoutineActionStatus) => {
    setRoutineStatuses((prev) => ({
      ...prev,
      [routineId]: prev[routineId] === nextStatus ? null : nextStatus,
    }))
  }

  const addTomorrowSlot = () => {
    if (tomorrowTasks.length >= 3) return
    setTomorrowTasks((prev) => [...prev, { title: '', project_id: '' }])
  }

  const updateTomorrowSlot = (idx: number, field: 'title' | 'project_id', value: string) => {
    setTomorrowTasks((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)))
  }

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)

    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (!user) {
        toast.error('Oturum açılmamış.')
        setSaving(false)
        return
      }

      let savedActionsCount = 0

      // 1. Rutin kayıtları (seçilenler upsert)
      const selectedRoutineEntries = Object.entries(routineStatuses).filter(
        (entry): entry is [string, RoutineActionStatus] => entry[1] !== null
      )
      if (selectedRoutineEntries.length > 0) {
        const nowIso = new Date().toISOString()
        const rows = selectedRoutineEntries.map(([routineId, status]) => ({
          user_id: user.id,
          routine_id: routineId,
          log_date: todayStr,
          status,
          duration_minutes: 0,
          completed_at: nowIso,
        }))

        const { error: rErr } = await supabase
          .from('routine_logs')
          .upsert(rows, { onConflict: 'routine_id,log_date' })
        if (rErr) throw rErr
        savedActionsCount += rows.length
        window.dispatchEvent(new Event('pusula:routines-changed'))
      }

      // 2. Seyir defteri (not doluysa)
      const cleanContent = journalContent.trim()
      if (cleanContent) {
        const title = journalTitle.trim() || `Gün Sonu Kapanışı (${todayStr})`
        const { error: jErr } = await supabase.from('journal_entries').insert({
          user_id: user.id,
          entry_date: todayStr,
          title,
          content: cleanContent,
          mood,
          template_type: 'freeform',
          tags: ['gun-sonu'],
          word_count: countWords(cleanContent),
        })
        if (jErr) throw jErr
        savedActionsCount += 1
      }

      // 3. Yarının odağı (boş olmayan satırlar)
      const validTasks = tomorrowTasks.filter((t) => t.title.trim().length > 0)
      if (validTasks.length > 0) {
        const agendaRows = validTasks.map((t) => ({
          user_id: user.id,
          title: t.title.trim(),
          plan_date: tomorrowStr,
          project_id: t.project_id || null,
          status: 'planned' as const,
        }))
        const { error: aErr } = await supabase.from('agenda_items').insert(agendaRows)
        if (aErr) throw aErr
        savedActionsCount += agendaRows.length
      }

      if (savedActionsCount === 0) {
        toast.info('Kaydedilecek bir değişiklik seçilmedi.')
        setSaving(false)
        return
      }

      toast.success('Gün sonu kapanışı kaydedildi! İyi dinlenmeler.')
      setJournalTitle('')
      setJournalContent('')
      setTomorrowTasks([{ title: '', project_id: '' }])
      onClose()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Gün sonu kapanışı kaydedilemedi.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="30 Saniyelik Gün Sonu Check-in"
      description="Rutinlerini mühürle, 1 cümle not bırak ve yarının odağını netleştir."
      size="xl"
    >
      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>Bugünün rutinleri yükleniyor...</span>
        </div>
      ) : (
        <form onSubmit={handleSaveAll} className="space-y-5">
          {/* 1. Bugünün Rutinleri */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span>1. Bugünün Rutinleri ({todayStr})</span>
              </div>
              <Badge variant="outline" className="text-[10px]">
                {Object.values(routineStatuses).filter((s) => s === 'completed' || s === 'micro_dose').length}/
                {routines.length}
              </Badge>
            </div>

            {routines.length === 0 ? (
              <div className="p-3 rounded-xl border border-dashed border-border text-xs text-muted-foreground">
                Henüz aktif rutin tanımlanmamış.
              </div>
            ) : (
              <div className="space-y-2">
                {routines.map((r) => {
                  const current = routineStatuses[r.id]
                  return (
                    <div
                      key={r.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl border border-border/60 bg-muted/20"
                    >
                      <div className="flex items-center gap-2 text-xs font-medium">
                        <span>{r.icon}</span>
                        <span>{r.title}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant={current === 'completed' ? 'default' : 'outline'}
                          onClick={() => setRoutineChoice(r.id, 'completed')}
                          className="h-7 text-[11px] px-2.5 gap-1"
                        >
                          <Check className="h-3 w-3" />
                          Yaptım
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={current === 'micro_dose' ? 'secondary' : 'outline'}
                          onClick={() => setRoutineChoice(r.id, 'micro_dose')}
                          className="h-7 text-[11px] px-2.5 gap-1"
                        >
                          <Sparkles className="h-3 w-3" />
                          Mikro
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={current === 'skipped' ? 'destructive' : 'outline'}
                          onClick={() => setRoutineChoice(r.id, 'skipped')}
                          className="h-7 text-[11px] px-2"
                        >
                          Atla
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* 2. 1 Cümle Seyir Defteri */}
          <div className="space-y-2.5 pt-2 border-t border-border/50">
            <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <Feather className="h-4 w-4 text-purple-400" />
              <span>2. Günün Notu (Opsiyonel)</span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Object.values(JOURNAL_MOODS).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setMood(m.key)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                    mood === m.key
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border/60 bg-muted/20 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <Input
              placeholder={`Başlık (boş bırakılırsa: Gün Sonu Kapanışı)`}
              value={journalTitle}
              onChange={(e) => setJournalTitle(e.target.value)}
              className="text-xs h-8"
            />
            <Textarea
              rows={2}
              placeholder="Bugün nasıl geçti? Tek cümle bile yeterli..."
              value={journalContent}
              onChange={(e) => setJournalContent(e.target.value)}
              className="text-xs"
            />
          </div>

          {/* 3. Yarının Odağı */}
          <div className="space-y-2.5 pt-2 border-t border-border/50">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Target className="h-4 w-4 text-amber-400" />
                <span>3. Yarının Odağı ({tomorrowStr})</span>
              </div>
              {tomorrowTasks.length < 3 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={addTomorrowSlot}
                  className="h-7 text-[11px] gap-1"
                >
                  <Plus className="h-3 w-3" />
                  Görev Ekle ({tomorrowTasks.length}/3)
                </Button>
              )}
            </div>

            <div className="space-y-2">
              {tomorrowTasks.map((task, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    placeholder={`Yarının ${idx + 1}. odağı (opsiyonel)`}
                    value={task.title}
                    onChange={(e) => updateTomorrowSlot(idx, 'title', e.target.value)}
                    className="sm:col-span-2 text-xs h-8"
                  />
                  <Select
                    value={task.project_id}
                    onChange={(e) => updateTomorrowSlot(idx, 'project_id', e.target.value)}
                    className="text-xs h-8"
                    aria-label="Proje seç"
                  >
                    <option value="">Genel / Projesiz</option>
                    {projects
                      .filter((p) => p.status !== 'Arşiv')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </Select>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving} className="text-xs">
              Vazgeç
            </Button>
            <Button type="submit" disabled={saving} className="text-xs gap-1.5">
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{saving ? 'Kaydediliyor...' : 'Günü Kapat & Kaydet'}</span>
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
