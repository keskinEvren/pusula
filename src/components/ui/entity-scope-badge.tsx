'use client'

import * as React from 'react'
import { Building2, Layers, Rocket, User } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { SegmentedControl, type SegmentedOption } from '@/components/ui/segmented-control'
import { cn } from '@/lib/utils'
import {
  ENTITY_SCOPE_LABELS,
  type EntityScope,
  type EntityScopeFilter,
} from '@/lib/finance-engine'

export const ENTITY_SCOPE_OPTIONS: Array<{ value: EntityScope; label: string }> = [
  { value: 'personal', label: 'Kişisel' },
  { value: 'startup', label: 'Startup' },
  { value: 'shared', label: 'Ortak' },
]

export function EntityScopeBadge({
  scope,
  className,
}: {
  scope?: EntityScope | string | null
  className?: string
}) {
  const normalized: EntityScope =
    scope === 'startup' || scope === 'shared' ? scope : 'personal'

  const variant =
    normalized === 'startup'
      ? 'primary'
      : normalized === 'shared'
      ? 'warning'
      : 'muted'

  return (
    <Badge
      variant={variant}
      className={cn('text-[10px] px-2 py-0 h-5 font-medium', className)}
    >
      {ENTITY_SCOPE_LABELS[normalized]}
    </Badge>
  )
}

export function EntityScopeFilterControl({
  value,
  onChange,
  includeShared = true,
  className,
}: {
  value: EntityScopeFilter
  onChange: (value: EntityScopeFilter) => void
  includeShared?: boolean
  className?: string
}) {
  const options: SegmentedOption<EntityScopeFilter>[] = [
    {
      value: 'all',
      label: 'Tümü',
      icon: <Layers className="h-3.5 w-3.5" />,
    },
    {
      value: 'personal',
      label: 'Kişisel',
      icon: <User className="h-3.5 w-3.5" />,
    },
    {
      value: 'startup',
      label: 'Startup',
      icon: <Rocket className="h-3.5 w-3.5" />,
    },
  ]

  if (includeShared) {
    options.push({
      value: 'shared',
      label: 'Ortak',
      icon: <Building2 className="h-3.5 w-3.5" />,
    })
  }

  return (
    <SegmentedControl
      options={options}
      value={value}
      onChange={onChange}
      size="sm"
      fullWidth={false}
      className={className}
    />
  )
}
