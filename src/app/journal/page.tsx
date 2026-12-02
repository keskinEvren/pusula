'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  AlertCircle,
  BookOpen,
  History,
  PenLine,
  Pin,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { PageHeader } from '@/components/layout/page-header'
import { JournalHeatmap } from '@/components/journal/journal-heatmap'
import {
  JournalEditor,
  type JournalDraftPayload,
} from '@/components/journal/journal-editor'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { useToast } from '@/lib/toast-context'
import { formatLocalDateInput, isUUID } from '@/lib/utils'
import {
  calculateJournalMetrics,
  countWords,
  extractAllJournalTags,
  filterJournalEntries,
  getOnThisDayEntries,
  groupJournalEntriesByMonth,
  parseLocalYmd,
  stripJournalFormatting,
} from '@/lib/journal-engine'
import type { JournalEntry } from '@/types/database'

const trDayFormatter = new Intl.DateTimeFormat('tr-TR', { day: '2-digit' })
const trWeekdayFormatter = new Intl.DateTimeFormat('tr-TR', { weekday: 'short' })
const trReadableDateFormatter = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

function formatDayParts(dateStr: string): { day: string; weekday: string } {
  const d = parseLocalYmd(dateStr)
  if (Number.isNaN(d.getTime())) {
    return { day: dateStr.slice(8, 10) || '--', weekday: '' }
  }
  return {
    day: trDayFormatter.format(d),
    weekday: trWeekdayFormatter.format(d),
  }
}

function formatReadableDate(dateStr: string): string {
  const d = parseLocalYmd(dateStr)
  if (Number.isNaN(d.getTime())) return dateStr
  return trReadableDateFormatter.format(d)
}

function JournalPageContent() {
  const searchParams = useSearchParams()
  const { toast } = useToast()
  const todayStr = formatLocalDateInput()

  const [entries, setEntries] = useState<JournalEntry[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [viewMode, setViewMode] = useState<'timeline' | 'editor'>(() =>
    searchParams.get('new') === 'true' ? 'editor' : 'timeline'
  )
  const [activeEntry, setActiveEntry] = useState<JournalEntry | null>(null)
  const [editorInitialDate, setEditorInitialDate] = useState<string>(todayStr)
  const [entryToDelete, setEntryToDelete] = useState<string | null>(null)

  // Filtreler
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [showPinnedOnly, setShowPinnedOnly] = useState(false)

  const entriesRef = useRef<JournalEntry[]>(entries)
  entriesRef.current = entries

  const loadEntries = useCallback(async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('journal_entries')
        .select('*')
        .order('entry_date', { ascending: false })

      if (error) throw error
      setEntries((data || []) as JournalEntry[])
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Günlük kayıtları yüklenemedi.'
      setLoadError(message)
      toast.error(`Günlük yüklenemedi: ${message}`)
    } finally {
      setIsLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void loadEntries()
  }, [loadEntries])

  useEffect(() => {
    if (searchParams.get('new') === 'true') {
      setActiveEntry(null)
      setEditorInitialDate(todayStr)
      setViewMode('editor')
    }
  }, [searchParams, todayStr])

  const openNewEditor = useCallback(
    (dateStr: string = todayStr) => {
      setActiveEntry(null)
      setEditorInitialDate(dateStr)
      setViewMode('editor')
    },
    [todayStr]
  )

  const openEntryEditor = useCallback((entry: JournalEntry) => {
    setActiveEntry(entry)
    setEditorInitialDate(entry.entry_date)
    setViewMode('editor')
  }, [])

  const handleSaveEntry = useCallback(
    async (
      draft: JournalDraftPayload,
      options: { silent?: boolean } = {}
    ): Promise<JournalEntry | null> => {
      const isNew = !draft.id
      try {
        const supabase = createClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user) throw new Error('Oturum açılmamış.')

        const existing = draft.id
          ? entriesRef.current.find((e) => e.id === draft.id)
          : undefined

        const nowIso = new Date().toISOString()
        const entry: JournalEntry = {
          id: draft.id || crypto.randomUUID(),
          user_id: user.id,
          entry_date: draft.entry_date,
          title: draft.title.trim() || `${draft.entry_date} Notu`,
          content: draft.content,
          mood: existing?.mood || 'calm',
          template_type: existing?.template_type || 'freeform',
          tags: draft.tags,
          weather_note: existing?.weather_note ?? null,
          pinned: draft.pinned,
          word_count: countWords(draft.content),
          created_at: existing?.created_at || nowIso,
          updated_at: nowIso,
        }

        const { error } = await supabase.from('journal_entries').upsert(entry)
        if (error) throw error

        setEntries((prev) => {
          const exists = prev.some((item) => item.id === entry.id)
          return exists
            ? prev.map((item) => (item.id === entry.id ? entry : item))
            : [entry, ...prev]
        })
        setActiveEntry(entry)

        if (!options.silent) {
          toast.success(isNew ? 'Yeni kayıt eklendi.' : 'Kayıt güncellendi.')
        }
        return entry
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message ? err.message : 'Bağlantı hatası'
        toast.error(`Kayıt kaydedilemedi: ${message}`)
        return null
      }
    },
    [toast]
  )

  const confirmDeleteEntry = async () => {
    if (!entryToDelete) return
    const id = entryToDelete
    try {
      if (isUUID(id)) {
        const { error } = await createClient()
          .from('journal_entries')
          .delete()
          .eq('id', id)
        if (error) throw error
      }
      setEntries((prev) => prev.filter((e) => e.id !== id))
      if (activeEntry?.id === id) {
        setActiveEntry(null)
        setViewMode('timeline')
      }
      toast.success('Kayıt silindi.')
      setEntryToDelete(null)
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message ? err.message : 'Bağlantı hatası'
      toast.error(`Kayıt silinemedi: ${message}`)
    }
  }

  const metrics = useMemo(
    () => calculateJournalMetrics(entries, todayStr),
    [entries, todayStr]
  )

  const allTags = useMemo(() => extractAllJournalTags(entries), [entries])
  const hasPinnedEntries = useMemo(
    () => entries.some((e) => e.pinned),
    [entries]
  )

  const hasActiveFilter = Boolean(
    searchQuery.trim() || selectedDate || selectedTag || showPinnedOnly
  )

  const onThisDayItems = useMemo(
    () => (hasActiveFilter ? [] : getOnThisDayEntries(entries, todayStr)),
    [entries, todayStr, hasActiveFilter]
  )

  const filteredEntries = useMemo(
    () =>
      filterJournalEntries(entries, {
        query: searchQuery,
        date: selectedDate || undefined,
        tag: selectedTag || undefined,
        pinnedOnly: showPinnedOnly,
      }),
    [entries, searchQuery, selectedDate, selectedTag, showPinnedOnly]
  )

  const monthGroups = useMemo(
    () => groupJournalEntriesByMonth(filteredEntries),
    [filteredEntries]
  )

  const handleHeatmapSelectDate = (dateStr: string) => {
    if (selectedDate === dateStr) {
      setSelectedDate(null)
      return
    }
    const matching = entries.filter((e) => e.entry_date === dateStr)
    if (matching.length === 1) {
      openEntryEditor(matching[0])
      return
    }
    setSelectedDate(dateStr)
  }

  const clearAllFilters = () => {
    setSearchQuery('')
    setSelectedDate(null)
    setSelectedTag(null)
    setShowPinnedOnly(false)
  }

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 w-48 bg-muted/60 rounded-lg" />
        <div className="h-36 bg-muted/30 rounded-xl border border-border/40" />
        <div className="space-y-3">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-24 bg-muted/20 rounded-xl border border-border/40" />
          ))}
        </div>
      </div>
    )
  }

  if (viewMode === 'editor') {
    return (
      <div className="space-y-4">
        <JournalEditor
          entry={activeEntry}
          initialDate={editorInitialDate}
          onSave={handleSaveEntry}
          onDelete={(id) => setEntryToDelete(id)}
          onBack={() => setViewMode('timeline')}
        />

        <ConfirmDialog
          isOpen={!!entryToDelete}
          onClose={() => setEntryToDelete(null)}
          onConfirm={confirmDeleteEntry}
          title="Kaydı Sil"
          description="Bu günlük kaydını silmek istediğinize emin misiniz? Bu işlem geri alınamaz."
          confirmLabel="Kaydı Sil"
          variant="destructive"
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Günlük"
        description="Düşüncelerin, kararların ve kişisel arşivin."
        actions={
          <Button size="sm" onClick={() => openNewEditor(todayStr)} className="gap-2">
            <Plus className="h-4 w-4" />
            <span>Yeni Yazı</span>
          </Button>
        }
      />

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>Kayıtlar yüklenirken sorun oluştu: {loadError}</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadEntries()} className="h-7 text-xs">
            Yeniden Dene
          </Button>
        </div>
      )}

      {/* Aktivite Haritası */}
      <JournalHeatmap
        entries={entries}
        metrics={metrics}
        todayStr={todayStr}
        selectedDate={selectedDate}
        onSelectDate={handleHeatmapSelectDate}
        onClearDate={() => setSelectedDate(null)}
        onWriteForDate={(dateStr) => openNewEditor(dateStr)}
      />

      {/* Geçmişte Bugün */}
      {onThisDayItems.length > 0 && (
        <Card className="border-primary/25 bg-primary/[0.04]">
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-primary">
              <History className="h-3.5 w-3.5" />
              <span>Geçmişte Bugün</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {onThisDayItems.map(({ entry, label }) => {
                const excerpt = stripJournalFormatting(entry.content)
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => openEntryEditor(entry)}
                    className="text-left p-3 rounded-lg border border-border/60 bg-card/80 hover:border-primary/40 hover:bg-card transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground mb-1">
                      <span className="font-medium text-primary">{label}</span>
                      <span>{entry.entry_date}</span>
                    </div>
                    <div className="text-xs font-semibold text-foreground truncate">
                      {entry.title}
                    </div>
                    {excerpt && (
                      <p className="text-[11px] text-muted-foreground line-clamp-2 mt-1">
                        {excerpt}
                      </p>
                    )}
                  </button>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Arama & Etiket Filtre Çubuğu */}
      {entries.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Yazılarda veya etiketlerde ara..."
                aria-label="Yazılarda veya etiketlerde ara"
                className="pl-8 h-9 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label="Aramayı temizle"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {hasPinnedEntries && (
              <Button
                type="button"
                variant={showPinnedOnly ? 'default' : 'outline'}
                size="sm"
                onClick={() => setShowPinnedOnly((p) => !p)}
                className="h-9 text-xs gap-1.5 shrink-0"
              >
                <Pin className="h-3.5 w-3.5" />
                <span>Sabitlenenler</span>
              </Button>
            )}
          </div>

          {allTags.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {allTags.slice(0, 12).map(({ tag, count }) => {
                const active = selectedTag === tag
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setSelectedTag(active ? null : tag)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors shrink-0 ${
                      active
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    #{tag} <span className="opacity-70">({count})</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Ay Ay Gruplanmış Zaman Tüneli */}
      {monthGroups.length > 0 ? (
        <div className="space-y-6">
          {monthGroups.map((group) => (
            <section key={group.monthKey} className="space-y-2.5">
              <div className="flex items-center justify-between border-b border-border/50 pb-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {group.monthLabel}
                </h2>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {group.entries.length} kayıt
                </span>
              </div>

              <div className="space-y-2">
                {group.entries.map((entry) => {
                  const { day, weekday } = formatDayParts(entry.entry_date)
                  const excerpt = stripJournalFormatting(entry.content)
                  const words = entry.word_count || countWords(entry.content)

                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => openEntryEditor(entry)}
                      className="w-full text-left p-4 rounded-xl border border-border/60 bg-card/70 hover:bg-card hover:border-border transition-colors flex items-start gap-4 group"
                    >
                      {/* Sol Tarih Sütunu */}
                      <div className="w-10 shrink-0 text-center pt-0.5">
                        <div className="text-lg font-semibold leading-none text-foreground tabular-nums">
                          {day}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-1 capitalize">
                          {weekday}
                        </div>
                      </div>

                      {/* İçerik */}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {entry.pinned && (
                              <Pin className="h-3.5 w-3.5 text-amber-400 fill-amber-400 shrink-0" />
                            )}
                            <h3 className="text-sm font-semibold text-foreground truncate group-hover:text-primary transition-colors">
                              {entry.title}
                            </h3>
                          </div>
                          <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                            {words} kelime
                          </span>
                        </div>

                        {excerpt && (
                          <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                            {excerpt}
                          </p>
                        )}

                        {entry.tags && entry.tags.length > 0 && (
                          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                            {entry.tags.map((tag) => (
                              <span
                                key={tag}
                                className="text-[11px] px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="p-10 text-center rounded-xl border border-dashed border-border/70 bg-card/40 space-y-3">
          <BookOpen className="h-6 w-6 text-muted-foreground/60 mx-auto" />
          {entries.length === 0 ? (
            <>
              <div className="text-sm font-medium text-foreground">
                Henüz günlük kaydı yok.
              </div>
              <p className="text-xs text-muted-foreground">
                İlk notunu oluşturarak kişisel zaman tünelini başlatabilirsin.
              </p>
              <Button size="sm" onClick={() => openNewEditor(todayStr)} className="gap-1.5">
                <PenLine className="h-3.5 w-3.5" />
                <span>İlk Yazını Başlat</span>
              </Button>
            </>
          ) : selectedDate ? (
            <>
              <div className="text-sm font-medium text-foreground">
                {formatReadableDate(selectedDate)} için kayıt yok.
              </div>
              <div className="flex items-center justify-center gap-2">
                <Button
                  size="sm"
                  onClick={() => openNewEditor(selectedDate)}
                  className="gap-1.5 text-xs"
                >
                  <PenLine className="h-3.5 w-3.5" />
                  <span>Bu Güne Yaz</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedDate(null)}
                  className="text-xs"
                >
                  Tümünü Göster
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="text-sm font-medium text-foreground">
                Filtrelere uyan kayıt bulunamadı.
              </div>
              <Button variant="outline" size="sm" onClick={clearAllFilters} className="text-xs">
                Filtreleri Temizle
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default function JournalPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-muted-foreground text-sm">
          Günlük yükleniyor...
        </div>
      }
    >
      <JournalPageContent />
    </Suspense>
  )
}
