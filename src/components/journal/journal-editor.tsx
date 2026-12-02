'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Calendar,
  Check,
  Loader2,
  Pin,
  Save,
  Slash,
  Tag,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  countWords,
  filterSlashCommands,
  getSlashCommandText,
  type JournalSlashCommand,
} from '@/lib/journal-engine'
import type { JournalEntry } from '@/types/database'

export interface JournalDraftPayload {
  id?: string
  entry_date: string
  title: string
  content: string
  tags: string[]
  pinned: boolean
}

interface JournalEditorProps {
  entry: JournalEntry | null
  initialDate: string
  onSave: (draft: JournalDraftPayload, options?: { silent?: boolean }) => Promise<JournalEntry | null>
  onDelete?: (id: string) => void
  onBack: () => void
}

interface SlashMenuState {
  query: string
  triggerIndex: number
  caretIndex: number
}

function serializeDraft(d: Omit<JournalDraftPayload, 'id'>): string {
  return JSON.stringify({
    entry_date: d.entry_date,
    title: d.title,
    content: d.content,
    tags: d.tags,
    pinned: d.pinned,
  })
}

export function JournalEditor({
  entry,
  initialDate,
  onSave,
  onDelete,
  onBack,
}: JournalEditorProps) {
  const initialSnapshot = useMemo(
    () => ({
      entry_date: entry?.entry_date || initialDate,
      title: entry?.title || '',
      content: entry?.content || '',
      tags: entry?.tags || [],
      pinned: entry?.pinned || false,
    }),
    [entry, initialDate]
  )

  const [savedId, setSavedId] = useState<string | undefined>(entry?.id)
  const [entryDate, setEntryDate] = useState(initialSnapshot.entry_date)
  const [title, setTitle] = useState(initialSnapshot.title)
  const [content, setContent] = useState(initialSnapshot.content)
  const [tags, setTags] = useState<string[]>(initialSnapshot.tags)
  const [pinned, setPinned] = useState(initialSnapshot.pinned)
  const [tagInput, setTagInput] = useState('')

  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [lastSavedSerialized, setLastSavedSerialized] = useState(() =>
    serializeDraft(initialSnapshot)
  )

  // Slash komut menüsü durumu
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null)
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null)

  const currentSerialized = useMemo(
    () =>
      serializeDraft({
        entry_date: entryDate,
        title,
        content,
        tags,
        pinned,
      }),
    [entryDate, title, content, tags, pinned]
  )

  const isDirty = currentSerialized !== lastSavedSerialized
  const hasContent = Boolean(title.trim() || content.trim())
  const wordCount = useMemo(() => countWords(content), [content])

  const filteredCommands = useMemo(
    () => (slashMenu ? filterSlashCommands(slashMenu.query) : []),
    [slashMenu]
  )

  const slashMenuTop = useMemo(() => {
    if (!slashMenu) return 32
    const lineIndex = content.slice(0, slashMenu.triggerIndex).split('\n').length - 1
    return Math.min(Math.max(28, (lineIndex + 1) * 24 + 8), 280)
  }, [slashMenu, content])

  // Yeni entry seçildiğinde editör durumunu sıfırla
  useEffect(() => {
    const snap = {
      entry_date: entry?.entry_date || initialDate,
      title: entry?.title || '',
      content: entry?.content || '',
      tags: entry?.tags || [],
      pinned: entry?.pinned || false,
    }
    setSavedId(entry?.id)
    setEntryDate(snap.entry_date)
    setTitle(snap.title)
    setContent(snap.content)
    setTags(snap.tags)
    setPinned(snap.pinned)
    setTagInput('')
    setSaveStatus('idle')
    setLastSavedSerialized(serializeDraft(snap))
    setSlashMenu(null)
  }, [entry, initialDate])

  // Yazmaya başlandığında odak ver
  useEffect(() => {
    if (!entry) {
      const t = setTimeout(() => textareaRef.current?.focus(), 60)
      return () => clearTimeout(t)
    }
  }, [entry])

  // Güncel draft değerlerine async fonksiyonlardan erişmek için ref
  const latestStateRef = useRef({
    savedId,
    entryDate,
    title,
    content,
    tags,
    pinned,
    isDirty,
    hasContent,
  })
  latestStateRef.current = {
    savedId,
    entryDate,
    title,
    content,
    tags,
    pinned,
    isDirty,
    hasContent,
  }

  const performSave = useCallback(
    async (options: { silent?: boolean } = {}): Promise<boolean> => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }

      if (inFlightSaveRef.current) {
        return inFlightSaveRef.current
      }

      const snap = latestStateRef.current
      if (!snap.hasContent) return true

      const payload: JournalDraftPayload = {
        id: snap.savedId,
        entry_date: snap.entryDate,
        title: snap.title,
        content: snap.content,
        tags: snap.tags,
        pinned: snap.pinned,
      }
      const sentSerialized = serializeDraft(payload)

      setSaveStatus('saving')
      const promise = (async () => {
        const persisted = await onSave(payload, options)
        if (persisted) {
          setSavedId(persisted.id)
          setLastSavedSerialized(sentSerialized)
          setSaveStatus('saved')
          return true
        }
        setSaveStatus('error')
        return false
      })().finally(() => {
        inFlightSaveRef.current = null
      })

      inFlightSaveRef.current = promise
      return promise
    },
    [onSave]
  )

  // Otomatik kaydetme (1.2 saniye gecikmeli)
  useEffect(() => {
    if (!isDirty || !hasContent || saveStatus === 'saving' || saveStatus === 'error') {
      return
    }
    autoSaveTimerRef.current = setTimeout(() => {
      void performSave({ silent: true })
    }, 1200)

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
    }
  }, [isDirty, hasContent, saveStatus, currentSerialized, performSave])

  // Ctrl+S / Cmd+S kısayolu
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void performSave({ silent: false })
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [performSave])

  // Sekme gizlenince otomatik kaydet + sayfa kapanırken uyar
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        const s = latestStateRef.current
        if (s.isDirty && s.hasContent) {
          void performSave({ silent: true })
        }
      }
    }

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const s = latestStateRef.current
      if (s.isDirty && s.hasContent) {
        e.preventDefault()
        e.returnValue = ''
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [performSave])

  // Bileşen unmount olurken bekleyen değişikliği sessizce kaydetmeye çalış
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
      }
      const s = latestStateRef.current
      if (s.isDirty && s.hasContent) {
        void onSave(
          {
            id: s.savedId,
            entry_date: s.entryDate,
            title: s.title,
            content: s.content,
            tags: s.tags,
            pinned: s.pinned,
          },
          { silent: true }
        )
      }
    }
  }, [onSave])

  const handleBackClick = async () => {
    if (isDirty && hasContent) {
      const ok = await performSave({ silent: true })
      if (!ok) return
    }
    onBack()
  }

  const updateSlashDetection = (nextContent: string, caret: number | null) => {
    if (caret === null) {
      setSlashMenu(null)
      return
    }
    const beforeCaret = nextContent.slice(0, caret)
    const match = beforeCaret.match(/(?:^|[\s\n])(\/([^\s/]*))$/)
    if (match) {
      const fullSlashToken = match[1]
      const query = match[2]
      const triggerIndex = caret - fullSlashToken.length
      setSlashMenu({ query, triggerIndex, caretIndex: caret })
      setSlashSelectedIndex(0)
    } else {
      setSlashMenu(null)
    }
  }

  const insertSlashCommand = (cmd: JournalSlashCommand) => {
    if (!slashMenu) return
    const inserted = getSlashCommandText(cmd)
    const before = content.slice(0, slashMenu.triggerIndex)
    const after = content.slice(slashMenu.caretIndex)
    const nextContent = `${before}${inserted}${after}`

    setContent(nextContent)
    setSaveStatus('idle')
    setSlashMenu(null)

    // İmleci ilk boş satıra (veya saat damgasının sonuna) yerleştir
    let targetOffset = before.length + inserted.length
    if (!cmd.isDynamicTime) {
      const firstNewline = inserted.indexOf('\n')
      if (firstNewline !== -1) {
        targetOffset = before.length + firstNewline + 1
      }
    }

    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(targetOffset, targetOffset)
    })
  }

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!slashMenu || filteredCommands.length === 0) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSlashSelectedIndex((prev) => (prev + 1) % filteredCommands.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSlashSelectedIndex((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length)
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      const chosen = filteredCommands[slashSelectedIndex] || filteredCommands[0]
      if (chosen) insertSlashCommand(chosen)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setSlashMenu(null)
    }
  }

  const handleAddTag = () => {
    const clean = tagInput.trim().replace(/^#/, '')
    if (!clean) return
    if (!tags.includes(clean)) {
      setTags((prev) => [...prev, clean])
      setSaveStatus('idle')
    }
    setTagInput('')
  }

  const handleRemoveTag = (target: string) => {
    setTags((prev) => prev.filter((t) => t !== target))
    setSaveStatus('idle')
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      {/* Tek Satır Sade Üst Çubuk */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleBackClick}
          className="gap-1.5 text-xs text-muted-foreground hover:text-foreground px-2"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Arşive Dön</span>
        </Button>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 bg-card border border-border px-2.5 py-1 rounded-lg text-xs">
            <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="date"
              value={entryDate}
              onChange={(e) => {
                setEntryDate(e.target.value)
                setSaveStatus('idle')
              }}
              aria-label="Kayıt Tarihi"
              className="bg-transparent text-foreground outline-none text-xs"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setPinned((p) => !p)
              setSaveStatus('idle')
            }}
            className={`p-1.5 rounded-lg border text-xs transition-colors ${
              pinned
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                : 'border-border text-muted-foreground hover:bg-muted'
            }`}
            title="Başa Tuttur"
            aria-label="Başa Tuttur"
          >
            <Pin className={`h-3.5 w-3.5 ${pinned ? 'fill-amber-400' : ''}`} />
          </button>

          {savedId && onDelete && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onDelete(savedId)}
              className="h-8 w-8 p-0 text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10"
              title="Kaydı Sil"
              aria-label="Kaydı Sil"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}

          {/* Durum Göstergesi */}
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-muted-foreground min-w-[78px] justify-end">
            {saveStatus === 'saving' && (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Kaydediliyor</span>
              </>
            )}
            {saveStatus === 'saved' && !isDirty && (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                <span>Kaydedildi</span>
              </>
            )}
            {saveStatus === 'error' && (
              <span className="text-rose-400">Kaydedilemedi</span>
            )}
            {isDirty && saveStatus !== 'saving' && saveStatus !== 'error' && (
              <span>Bekliyor...</span>
            )}
          </span>

          <Button
            type="button"
            size="sm"
            onClick={() => void performSave({ silent: false })}
            disabled={saveStatus === 'saving' || !hasContent}
            className="gap-1.5 h-8 text-xs font-semibold"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Kaydet</span>
          </Button>
        </div>
      </div>

      {/* Odaklı Yazı Masası */}
      <Card className="border-border/70 bg-card/85 shadow-sm overflow-visible">
        <div className="p-5 sm:p-8 flex flex-col space-y-4">
          <Input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              setSaveStatus('idle')
            }}
            placeholder="Başlık..."
            aria-label="Günün Başlığı"
            className="text-xl sm:text-2xl font-bold border-none shadow-none focus-visible:ring-0 px-0 bg-transparent placeholder:text-muted-foreground/40 h-auto py-1"
          />

          <div className="relative flex-1">
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => {
                const val = e.target.value
                setContent(val)
                setSaveStatus('idle')
                updateSlashDetection(val, e.target.selectionStart)
              }}
              onKeyDown={handleTextareaKeyDown}
              onClick={(e) => {
                const target = e.currentTarget
                updateSlashDetection(target.value, target.selectionStart)
              }}
              placeholder="Düşüncelerini yaz, yapı eklemek için / kullan..."
              aria-label="Günlük İçeriği"
              rows={18}
              className="w-full min-h-[380px] bg-transparent text-foreground/90 font-sans text-sm sm:text-base leading-relaxed resize-y outline-none border-none placeholder:text-muted-foreground/40"
            />

            {/* Notion Tarzı "/" Komut Menüsü */}
            {slashMenu && (
              <div
                role="listbox"
                aria-label="Yazı şablonları"
                style={{ top: `${slashMenuTop}px` }}
                className="absolute left-0 w-full max-w-sm rounded-xl border border-border bg-popover text-popover-foreground shadow-xl p-1.5 z-30"
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <Slash className="h-3 w-3" />
                    Yapı Ekle
                  </span>
                  <span>↑↓ seç · Enter ekle</span>
                </div>

                {filteredCommands.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-muted-foreground">
                    Eşleşen komut yok.
                  </div>
                ) : (
                  <div className="space-y-0.5 mt-0.5">
                    {filteredCommands.map((cmd, idx) => {
                      const active = idx === slashSelectedIndex
                      return (
                        <button
                          key={cmd.command}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseDown={(e) => {
                            e.preventDefault()
                            insertSlashCommand(cmd)
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors flex items-center justify-between gap-3 ${
                            active
                              ? 'bg-primary/15 text-foreground'
                              : 'hover:bg-muted/60 text-foreground/90'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{cmd.label}</div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              {cmd.description}
                            </div>
                          </div>
                          <code className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                            /{cmd.command}
                          </code>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sade Alt Satır: Etiketler + Kelime Sayısı */}
          <div className="pt-3 border-t border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Tag className="h-3.5 w-3.5 text-muted-foreground/60" />
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-muted text-[11px] text-foreground/80"
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    className="hover:text-rose-400"
                    aria-label={`Etiketi kaldır: ${tag}`}
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleAddTag()
                  }
                }}
                placeholder="+ etiket"
                aria-label="Yeni etiket ekle"
                className="bg-transparent text-[11px] w-20 outline-none text-foreground/80 placeholder:text-muted-foreground/50"
              />
            </div>

            <div className="flex items-center gap-3 self-end sm:self-auto text-[11px] tabular-nums">
              <span className="hidden sm:inline text-muted-foreground/70">
                / komutlar · Ctrl+S kaydet
              </span>
              <span className="font-mono">{wordCount} kelime</span>
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}
