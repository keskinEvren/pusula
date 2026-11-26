'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Banknote,
  Building2,
  CalendarClock,
  CreditCard,
  HandCoins,
  TrendingUp,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface HubTab {
  href: string
  label: string
  icon: React.ComponentType<{ className?: string }>
}

const HUB_TABS: Record<'assets' | 'commitments', HubTab[]> = {
  assets: [
    { href: '/accounts', label: 'Hesaplar', icon: Building2 },
    { href: '/cards', label: 'Kredi Kartları', icon: CreditCard },
    { href: '/investments', label: 'Yatırımlar', icon: TrendingUp },
  ],
  commitments: [
    { href: '/incomes', label: 'Gelirler', icon: Banknote },
    { href: '/subscriptions', label: 'Abonelikler', icon: CalendarClock },
    { href: '/debts', label: 'Borç & Alacak', icon: HandCoins },
  ],
}

export function FinanceHubTabs({ group }: { group: 'assets' | 'commitments' }) {
  const pathname = usePathname()
  const tabs = HUB_TABS[group]

  return (
    <nav
      aria-label={group === 'assets' ? 'Varlıklar Sekmeleri' : 'Taahhütler Sekmeleri'}
      className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-border/60 bg-card/60 p-1 w-fit max-w-full"
    >
      {tabs.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`)
        const Icon = tab.icon
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors min-h-[34px]',
              active
                ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{tab.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
