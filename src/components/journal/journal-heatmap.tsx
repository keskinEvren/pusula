'use client'

import { useMemo } from 'react'
import { Calendar, PenLine, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  buildJournalHeatmap,
  parseLocalYmd,
  type JournalMetrics,
} from '@/lib/journal-engine'
import type { JournalEntry } from '@/types/database'

interface JournalHeatmapProps {
  entries: JournalEntry[]
  metrics: JournalMetrics
  todayStr: string
  selectedDate: string | null
  onSelectDate: (dateStr: string) => void
  onClearDate: () => void
  onWriteForDate: (dateStr: string) => void
}

const LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-muted/40 hover:bg-muted/70',
  1: 'bg-primary/25 hover:bg-primary/40',
  2: 'bg-primary/45 hover:bg-primary/60',
  3: 'bg-primary/70 hover:bg-primary/85',
  4: 'bg-primary hover:bg-primary/90',
}

const trShortMonthFormatter = new Intl.DateTimeFormat('tr-TR', { month: 'short' })
const trFullDateFormatter = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const trShortDateFormatter = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

function formatReadableDate(dateStr: string, short = false): string {
  const d = parseLocalYmd(dateStr)
  if (Number.isNaN(d.getTime())) return dateStr
  return short ? trShortDateFormatter.format(d) : trFullDateFormatter.format(d)
}

export function JournalHeatmap({
  entries,
  metrics,
  todayStr,
  selectedDate,
  onSelectDate,
  onClearDate,
  onWriteForDate,
}: JournalHeatmapProps) {
  const weeks = useMemo(() => buildJournalHeatmap(entries, todayStr, 52), [entries, todayStr])

  const monthLabels = useMemo(() => {
    const labels: Array<{ weekIndex: number; label: string }> = []
    let lastMonthKey = ''

    weeks.forEach((week, idx) => {
      // Hafta içinde ayın ilk günlerinden biri veya ilk hafta ise ay etiketini göster
      const firstDay = week[0]
      if (!firstDay) return
      const targetDay = week.find((d) => d.dateStr.endsWith('-01')) || (idx === 0 ? firstDay : null)
      if (!targetDay) return
      const monthKey = targetDay.dateStr.slice(0, 7)
      if (monthKey === lastMonthKey) return
      lastMonthKey = monthKey
      const parsed = parseLocalYmd(targetDay.dateStr)
      if (!Number.isNaN(parsed.getTime())) {
        const raw = trShortMonthFormatter.format(parsed)
        labels.push({
          weekIndex: idx,
          label: raw.charAt(0).toLocaleUpperCase('tr-TR') + raw.slice(1),
        })
      }
    })

    return labels
  }, [weeks])

  const monthLabelByWeek = useMemo(() => {
    const map = new Map<number, string>()
    for (const item of monthLabels) {
      map.set(item.weekIndex, item.label)
    }
    return map
  }, [monthLabels])

  return (
    <Card className="border-border/70 bg-card/80">
      <CardContent className="p-4 sm:p-5 space-y-3">
        {/* Üst Başlık & Kompakt İstatistikler */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="font-semibold text-foreground flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-primary" />
              Son 1 Yıl
            </span>
            <span className="text-muted-foreground tabular-nums">
              {metrics.totalEntries} kayıt · {metrics.totalWords.toLocaleString('tr-TR')} kelime
              {metrics.writingStreak > 0 ? ` · ${metrics.writingStreak} gün seri` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {selectedDate ? (
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-primary/10 border border-primary/30 px-2 py-0.5 text-[11px] font-medium text-primary">
                  <span>{formatReadableDate(selectedDate, true)}</span>
                  <button
                    type="button"
                    onClick={onClearDate}
                    className="hover:text-foreground transition-colors"
                    aria-label="Tarih filtresini temizle"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onWriteForDate(selectedDate)}
                  className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground"
                >
                  <PenLine className="h-3 w-3" />
                  <span>Bu güne yaz</span>
                </Button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>Az</span>
                <span className="h-2.5 w-2.5 rounded-[2px] bg-muted/40" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-primary/25" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-primary/45" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-primary/70" />
                <span className="h-2.5 w-2.5 rounded-[2px] bg-primary" />
                <span>Çok</span>
              </div>
            )}
          </div>
        </div>

        {/* 52 Haftalık Izgara */}
        <div className="overflow-x-auto pb-1">
          <div className="inline-flex flex-col gap-1 min-w-full">
            {/* Ay Etiketleri */}
            <div className="flex items-center gap-[3px] pl-6 h-4">
              {weeks.map((_, weekIdx) => {
                const label = monthLabelByWeek.get(weekIdx)
                return (
                  <div key={weekIdx} className="w-[11px] shrink-0 relative">
                    {label && (
                      <span className="absolute left-0 top-0 text-[10px] text-muted-foreground whitespace-nowrap">
                        {label}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="flex items-start gap-1.5">
              {/* Gün Etiketleri */}
              <div className="flex flex-col gap-[3px] pr-1 text-[10px] text-muted-foreground/70 select-none shrink-0">
                <span className="h-[11px] leading-[11px]">Pzt</span>
                <span className="h-[11px] leading-[11px] opacity-0">Sal</span>
                <span className="h-[11px] leading-[11px]">Çar</span>
                <span className="h-[11px] leading-[11px] opacity-0">Per</span>
                <span className="h-[11px] leading-[11px]">Cum</span>
                <span className="h-[11px] leading-[11px] opacity-0">Cmt</span>
                <span className="h-[11px] leading-[11px] opacity-0">Paz</span>
              </div>

              {/* Hücreler */}
              <div className="flex gap-[3px]">
                {weeks.map((week, weekIdx) => (
                  <div key={weekIdx} className="flex flex-col gap-[3px]">
                    {week.map((day) => {
                      const isSelected = selectedDate === day.dateStr
                      const isToday = day.dateStr === todayStr
                      const tooltip = day.isFuture
                        ? formatReadableDate(day.dateStr)
                        : day.count > 0
                          ? `${formatReadableDate(day.dateStr)} · ${day.count} kayıt (${day.wordCount} kelime)`
                          : `${formatReadableDate(day.dateStr)} · Kayıt yok`

                      return (
                        <button
                          key={day.dateStr}
                          type="button"
                          disabled={day.isFuture}
                          onClick={() => onSelectDate(day.dateStr)}
                          title={tooltip}
                          aria-label={tooltip}
                          className={[
                            'h-[11px] w-[11px] rounded-[2px] transition-all',
                            day.isFuture
                              ? 'bg-transparent cursor-default'
                              : LEVEL_CLASSES[day.level],
                            isSelected
                              ? 'ring-2 ring-foreground ring-offset-1 ring-offset-background'
                              : isToday
                                ? 'ring-1 ring-primary/70'
                                : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        />
                      )
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
