'use client'

import { Flame, TrendingUp } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { DynamicIcon } from '@/components/ui/icon-picker'
import { cn } from '@/lib/utils'
import type { RoutineConsistencySummary } from '@/lib/routines-engine'

interface RoutineConsistencyCardProps {
  summary: RoutineConsistencySummary
}

export function RoutineConsistencyCard({ summary }: RoutineConsistencyCardProps) {
  return (
    <Card className="border-border/60 bg-card/60 backdrop-blur-sm">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <TrendingUp className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">30 Günlük Tutarlılık</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="text-[11px] font-mono border-primary/25 text-primary">
              Ort. %{summary.overallRate}
            </Badge>
            {summary.bestStreak > 0 && (
              <Badge variant="outline" className="text-[11px] font-mono border-amber-500/30 text-amber-400 gap-1">
                <Flame className="h-3 w-3" />
                En iyi: {summary.bestStreak}g
              </Badge>
            )}
          </div>
        </div>

        {summary.items.length === 0 ? (
          <p className="text-xs text-muted-foreground py-3 text-center">
            Aktif rutin eklediğinizde 30 günlük tutarlılık oranları burada görünür.
          </p>
        ) : (
          <div className="space-y-2.5">
            {summary.items.map((item) => (
              <div key={item.routineId} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="p-1 rounded bg-muted/60 text-foreground border border-border/40 shrink-0">
                      <DynamicIcon name={item.icon} className="h-3 w-3" />
                    </span>
                    <span className="font-medium text-foreground truncate">{item.title}</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                    {item.currentStreak > 0 && (
                      <span className="text-amber-400 font-semibold">{item.currentStreak}g</span>
                    )}
                    <span className="text-muted-foreground">
                      {item.completedDays}/{item.eligibleDays}
                    </span>
                    <span
                      className={cn(
                        'font-bold min-w-[34px] text-right',
                        item.consistencyRate >= 80
                          ? 'text-emerald-400'
                          : item.consistencyRate >= 50
                          ? 'text-amber-400'
                          : 'text-muted-foreground'
                      )}
                    >
                      %{item.consistencyRate}
                    </span>
                  </div>
                </div>

                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      item.consistencyRate >= 80
                        ? 'bg-emerald-500'
                        : item.consistencyRate >= 50
                        ? 'bg-amber-500'
                        : 'bg-primary/70'
                    )}
                    style={{ width: `${item.consistencyRate}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
