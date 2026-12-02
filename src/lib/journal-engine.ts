import { JournalEntry, Routine, RoutineLog, Transaction } from '@/types/database'
import { formatLocalDateInput } from './utils'

export type JournalMood = 'high_energy' | 'calm' | 'low_energy' | 'stormy' | 'reflective'
export type JournalTemplateType = 'freeform' | 'stoic' | 'gratitude_victory' | 'weekly_retro'

export interface MoodMeta {
  key: JournalMood
  label: string
  icon: string
  color: string
}

export const JOURNAL_MOODS: Record<JournalMood, MoodMeta> = {
  high_energy: {
    key: 'high_energy',
    label: 'Yüksek Enerji / Coşkulu',
    icon: 'zap',
    color: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
  },
  calm: {
    key: 'calm',
    label: 'Sakin & Dengeli',
    icon: 'waves',
    color: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
  },
  low_energy: {
    key: 'low_energy',
    label: 'Düşük Enerji / Yorgun',
    icon: 'cloud-rain',
    color: 'text-slate-400 bg-slate-500/10 border-slate-500/30',
  },
  stormy: {
    key: 'stormy',
    label: 'Fırtınalı / Stresli',
    icon: 'wind',
    color: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
  },
  reflective: {
    key: 'reflective',
    label: 'Derin & Düşünceli',
    icon: 'sparkles',
    color: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
  },
}

export interface TemplateMeta {
  key: JournalTemplateType
  title: string
  description: string
  icon: string
  content: string
}

export const JOURNAL_TEMPLATES: Record<JournalTemplateType, TemplateMeta> = {
  freeform: {
    key: 'freeform',
    title: 'Serbest Akış',
    description: 'Zihninden geçen her şeyi filtresiz dök.',
    icon: 'feather',
    content: '',
  },
  stoic: {
    key: 'stoic',
    title: 'Stoik Akşam Muhasebesi',
    description: 'Marcus Aurelius felsefesiyle günü tarafsızca gözden geçir.',
    icon: 'landmark',
    content: `### 🏛️ 1. Kontrol Çemberi
Bugün doğrudan kontrolümde olan neyi iyi yönettim?

### 🌊 2. Metanet ve Tepki
Neyi daha sakin ve olgunlukla karşılayabilirdim? Zihnimi gereksiz yere ne çeldi?

### 🧭 3. Yarının Rotası
Yarın güne hangi erdem, niyet ve odakla başlayacağım?`,
  },
  gratitude_victory: {
    key: 'gratitude_victory',
    title: '3 Şükran & Günün Zaferi',
    description: 'Günün küçük güzelliklerini ve tekil zaferini mühürle.',
    icon: 'award',
    content: `### 🙏 1. Üç Şükran Detayı
1. 
2. 
3. 

### 🏆 2. Günün Tekil Zaferi
Bugün büyük ya da küçük hangi engeli aştım veya neyi başardım?

### 💡 3. Günün Hatırası
Bugünden geleceğe bir anı kalsaydı bu ne olurdu?`,
  },
  weekly_retro: {
    key: 'weekly_retro',
    title: 'Haftalık Kapanış & Rota Tayini',
    description: 'Haftayı arkana al ve gelecek haftanın odağını belirle.',
    icon: 'compass',
    content: `Bu hafta öne çıkanlar:\n\n\nÖğrendiğim / fark ettiğim:\n\n\nGelecek haftanın odağı:\n`,
  },
}

// ---------------------------------------------------------------------------
// Kelime ve Okuma Süresi Hesaplayıcı
// ---------------------------------------------------------------------------

export function countWords(text: string): number {
  if (!text) return 0
  // Markdown başlıklarını ve boşlukları ayıkla
  const clean = text.replace(/[#*`_~[\]()-]/g, ' ').trim()
  if (!clean) return 0
  return clean.split(/\s+/).filter(Boolean).length
}

export function calculateReadingTimeMinutes(wordCount: number): number {
  if (wordCount <= 0) return 0
  // Ortalama okuma hızı dakikada 200 kelime
  return Math.max(1, Math.ceil(wordCount / 200))
}

// ---------------------------------------------------------------------------
// Arama ve Filtreleme
// ---------------------------------------------------------------------------

export interface FilterJournalOptions {
  mood?: string
  query?: string
  templateType?: string
  pinnedOnly?: boolean
  tag?: string
  date?: string
}

export function filterJournalEntries(
  entries: JournalEntry[],
  options: FilterJournalOptions = {}
): JournalEntry[] {
  let result = [...entries]

  // Sabitlenenleri en başa al, sonra tarihe göre yeniden eskiye
  result.sort((a, b) => {
    if (a.pinned && !b.pinned) return -1
    if (!a.pinned && b.pinned) return 1
    const dateCmp = b.entry_date.localeCompare(a.entry_date)
    if (dateCmp !== 0) return dateCmp
    return (b.updated_at || '').localeCompare(a.updated_at || '')
  })

  if (options.pinnedOnly) {
    result = result.filter((e) => e.pinned)
  }

  if (options.date) {
    result = result.filter((e) => e.entry_date === options.date)
  }

  if (options.tag) {
    const targetTag = options.tag.toLocaleLowerCase('tr-TR')
    result = result.filter((e) =>
      (e.tags || []).some((t) => t.toLocaleLowerCase('tr-TR') === targetTag)
    )
  }

  if (options.mood && options.mood !== 'all') {
    result = result.filter((e) => e.mood === options.mood)
  }

  if (options.templateType && options.templateType !== 'all') {
    result = result.filter((e) => e.template_type === options.templateType)
  }

  if (options.query && options.query.trim()) {
    const q = options.query.toLocaleLowerCase('tr-TR').trim()
    result = result.filter(
      (e) =>
        e.title.toLocaleLowerCase('tr-TR').includes(q) ||
        e.content.toLocaleLowerCase('tr-TR').includes(q) ||
        (e.tags || []).some((t) => t.toLocaleLowerCase('tr-TR').includes(q))
    )
  }

  return result
}

// ---------------------------------------------------------------------------
// Seyir Defteri Metrikleri
// ---------------------------------------------------------------------------

export interface JournalMetrics {
  totalEntries: number
  totalWords: number
  avgWordsPerEntry: number
  writingStreak: number
  mostFrequentMood: JournalMood | null
  totalReadingTimeMinutes: number
}

export function calculateJournalMetrics(
  entries: JournalEntry[],
  referenceDateStr: string = formatLocalDateInput()
): JournalMetrics {
  const totalEntries = entries.length
  if (totalEntries === 0) {
    return {
      totalEntries: 0,
      totalWords: 0,
      avgWordsPerEntry: 0,
      writingStreak: 0,
      mostFrequentMood: null,
      totalReadingTimeMinutes: 0,
    }
  }

  const totalWords = entries.reduce((acc, e) => acc + (e.word_count || countWords(e.content)), 0)
  const avgWordsPerEntry = Math.round(totalWords / totalEntries)
  const totalReadingTimeMinutes = calculateReadingTimeMinutes(totalWords)

  // En sık görülen ruh hali
  const moodCounts = new Map<JournalMood, number>()
  for (const entry of entries) {
    moodCounts.set(entry.mood, (moodCounts.get(entry.mood) || 0) + 1)
  }

  let mostFrequentMood: JournalMood | null = null
  let maxCount = 0
  moodCounts.forEach((count, mood) => {
    if (count > maxCount) {
      maxCount = count
      mostFrequentMood = mood
    }
  })

  // Yazma serisi (Writing streak) hesabı
  const uniqueDates = Array.from(new Set(entries.map((e) => e.entry_date))).sort((a, b) =>
    b.localeCompare(a)
  )

  let writingStreak = 0
  const dateSet = new Set(uniqueDates)

  // Referans tarihten geriye doğru say (yerel tarih parse ederek UTC kaymasını önle)
  let check = parseLocalYmd(referenceDateStr)
  const todayStr = referenceDateStr

  // Eğer bugün yazıldıysa streak 1'den başlar, yazılmadıysa dünden sayarız
  if (dateSet.has(todayStr)) {
    writingStreak = 1
    check.setDate(check.getDate() - 1)
  } else {
    // Dün yazılmış mı?
    const yesterday = new Date(check)
    yesterday.setDate(yesterday.getDate() - 1)
    const yStr = formatLocalDateInput(yesterday)
    if (dateSet.has(yStr)) {
      check = yesterday
    } else {
      check = new Date(0) // Streak bozulmuş
    }
  }

  if (check.getTime() > 0) {
    while (true) {
      const dStr = formatLocalDateInput(check)
      if (dateSet.has(dStr)) {
        if (dStr !== todayStr) writingStreak++
        check.setDate(check.getDate() - 1)
      } else {
        break
      }
    }
  }

  return {
    totalEntries,
    totalWords,
    avgWordsPerEntry,
    writingStreak,
    mostFrequentMood,
    totalReadingTimeMinutes,
  }
}

// ---------------------------------------------------------------------------
// Günün Akıllı Bağlamı (Smart Day Context Ribbon)
// ---------------------------------------------------------------------------

export interface DayContextSummary {
  dateStr: string
  routinesCompleted: number
  routinesTotal: number
  totalSpent: number
  txCount: number
  summaryText: string
}

export function buildDayContextSummary(
  dateStr: string,
  routines: Routine[] = [],
  routineLogs: RoutineLog[] = [],
  transactions: Transaction[] = []
): DayContextSummary {
  const activeRoutines = routines.filter((r) => r.is_active)
  const dayLogs = routineLogs.filter(
    (l) =>
      l.log_date === dateStr &&
      (l.status === 'completed' || l.status === 'micro_dose' || l.status === 'kintsugi_repaired')
  )
  const completedCount = dayLogs.length
  const totalRoutines = activeRoutines.length

  // Günün harcamaları (Tüketim olanlar, transfer veya yatırıma aktarılan hariçler değil)
  const dayTxs = transactions.filter(
    (t) =>
      t.date === dateStr &&
      (t.type === 'Harcama' || t.amount < 0) &&
      t.type !== 'Gelir' &&
      t.type !== 'Tahsilat' &&
      t.type !== 'Transfer' &&
      t.type !== 'Kart Ödemesi' &&
      t.analysis_group !== 'Hariç'
  )

  const totalSpent = Math.round(
    dayTxs.reduce((sum, t) => sum + Math.abs(t.amount), 0)
  )
  const txCount = dayTxs.length

  const parts: string[] = []
  if (totalRoutines > 0) {
    parts.push(`✨ ${completedCount}/${totalRoutines} Rutin`)
  }
  if (txCount > 0) {
    parts.push(`💳 ${totalSpent.toLocaleString('tr-TR')} ₺ Harcama (${txCount} işlem)`)
  } else {
    parts.push(`💳 Harcama yok (Sıfır Tüketim)`)
  }

  const summaryText = parts.join(' • ')

  return {
    dateStr,
    routinesCompleted: completedCount,
    routinesTotal: totalRoutines,
    totalSpent,
    txCount,
    summaryText,
  }
}

// ---------------------------------------------------------------------------
// Başlangıç İlham Kayıtları (Seed Journal Entries)
// ---------------------------------------------------------------------------

export const INITIAL_SAMPLE_JOURNAL_ENTRIES: JournalEntry[] = [
  {
    id: 'sample-entry-1',
    user_id: 'local',
    entry_date: formatLocalDateInput(),
    title: 'Sakin Bir Sabah, Rüzgar Dindi',
    content: `Bugün erken uyandım. Şafak vakti bir bardak su içip gökyüzüne baktığımda zihnimdeki karmaşanın durulduğunu hissettim.

Pusula üzerinde çalışırken fark ettiğim şey şu: Bir ürün sadece özellikleri için değil, kullanıcısına hissettirdiği sükunet için inşa edilir.

Marcus Aurelius'un dediği gibi: "Ruh, düşündüğü şeylerin rengine boyanır." Zihnimi aceleyle değil, derin çalışma ve sabırla beslemek istiyorum. Bugün tek bir hedefe kilitlendim ve onu tamamladım.`,
    mood: 'calm',
    template_type: 'stoic',
    tags: ['Zihin', 'Felsefe', 'Sabah'],
    weather_note: 'Açık, Serin Rüzgar',
    pinned: true,
    word_count: 82,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'sample-entry-2',
    user_id: 'local',
    entry_date: formatLocalDateInput(new Date(Date.now() - 24 * 60 * 60 * 1000)),
    title: 'Fırtınalı Bir Gün ve Kintsugi',
    content: `Dün planladığım hiçbir şey vaktinde gitmedi. Sabah kodu derlerken çıkan beklenmedik hatalar ve gelen bir fatura enerjimi emdi.

Eski ben olsaydım "bugün mahvoldu" diyip tüm rutinleri bırakırdım. Ama Pusula'daki Kintsugi prensibini hatırladım: Kırılan şey atılmaz, altınla onarılır.

Akşam masayı 5 dakika topladım, minimum dozda esnedim ve günü korudum. Kusursuz olmak zorunda değilim; dayanıklı olmak zorundayım.`,
    mood: 'reflective',
    template_type: 'freeform',
    tags: ['Dayanıklılık', 'Kintsugi', 'Öğrenme'],
    weather_note: 'Bulutlu',
    pinned: false,
    word_count: 73,
    created_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 'sample-entry-3',
    user_id: 'local',
    entry_date: formatLocalDateInput(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)),
    title: '3 Şükran ve Büyük İvme',
    content: `### 🙏 1. Üç Şükran Detayı
1. Çalışma masamın üzerine vuran ikindi güneşi ve sessizlik.
2. Sıcak bir fincan filtre kahve eşliğinde kesintisiz 90 dakika kod yazabilmek.
3. Kendi zamanımın efendisi olma yolunda her gün bir taş daha koyabilmek.

### 🏆 2. Günün Tekil Zaferi
Yatırımlar ve portföy modülünü DCA kademeli alım formülüyle kuruşu kuruşuna tamamladım.

### 💡 3. Günün Hatırası
Üretmenin verdiği doyum, tüketmenin verdiği geçici heyecandan her zaman daha derindir.`,
    mood: 'high_energy',
    template_type: 'gratitude_victory',
    tags: ['Şükran', 'Zafer', 'Üretim'],
    weather_note: 'Güneşli',
    pinned: false,
    word_count: 85,
    created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  },
]

// ---------------------------------------------------------------------------
// Yerel Tarih Yardımcısı (UTC kaymasını önler)
// ---------------------------------------------------------------------------

export function parseLocalYmd(ymd: string): Date {
  const parts = (ymd || '').split('-').map(Number)
  const y = parts[0]
  const m = parts[1]
  const d = parts[2]
  if (!y || !m || !d) return new Date(NaN)
  return new Date(y, m - 1, d, 0, 0, 0, 0)
}

function subtractMonthsClamped(base: Date, months: number): Date {
  const targetYear = base.getFullYear()
  const targetMonthIndex = base.getMonth() - months
  const firstOfTarget = new Date(targetYear, targetMonthIndex, 1, 0, 0, 0, 0)
  const lastDayOfTarget = new Date(
    firstOfTarget.getFullYear(),
    firstOfTarget.getMonth() + 1,
    0
  ).getDate()
  const clampedDay = Math.min(base.getDate(), lastDayOfTarget)
  return new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth(), clampedDay, 0, 0, 0, 0)
}

// ---------------------------------------------------------------------------
// Notion Tarzı "/" Komutları
// ---------------------------------------------------------------------------

export interface JournalSlashCommand {
  command: string
  label: string
  description: string
  insertText: string
  isDynamicTime?: boolean
}

export const JOURNAL_SLASH_COMMANDS: JournalSlashCommand[] = [
  {
    command: 'gun',
    label: 'Gün Sonu',
    description: 'Akılda kalan, takılan ve yarına not',
    insertText: 'Bugün akılda kalan:\n\n\nTakılan / yoran:\n\n\nYarına not:\n',
  },
  {
    command: 'karar',
    label: 'Karar Notu',
    description: 'Bir kararı, nedenini ve vazgeçileni kaydet',
    insertText: 'Karar:\n\n\nNeden:\n\n\nVazgeçtiğim / Risk:\n',
  },
  {
    command: 'dugum',
    label: 'Kafa Netleştirme',
    description: 'Takıldığın bir konuyu yazarak çöz',
    insertText: 'Mesele ne:\n\n\nNet olan:\n\n\nİlk küçük adım:\n',
  },
  {
    command: 'hafta',
    label: 'Haftalık Özet',
    description: 'Haftayı değerlendir ve odağı belirle',
    insertText: 'Bu hafta öne çıkanlar:\n\n\nÖğrendiğim / fark ettiğim:\n\n\nGelecek haftanın odağı:\n',
  },
  {
    command: 'saat',
    label: 'Saat Damgası',
    description: 'Anlık saati satıra ekle',
    insertText: '',
    isDynamicTime: true,
  },
]

export function getSlashCommandText(cmd: JournalSlashCommand, now: Date = new Date()): string {
  if (cmd.isDynamicTime) {
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    return `[${hh}:${mm}] `
  }
  return cmd.insertText
}

export function filterSlashCommands(query: string): JournalSlashCommand[] {
  const q = query.toLocaleLowerCase('tr-TR').trim()
  if (!q) return JOURNAL_SLASH_COMMANDS
  return JOURNAL_SLASH_COMMANDS.filter(
    (c) =>
      c.command.toLocaleLowerCase('tr-TR').includes(q) ||
      c.label.toLocaleLowerCase('tr-TR').includes(q) ||
      c.description.toLocaleLowerCase('tr-TR').includes(q)
  )
}

// ---------------------------------------------------------------------------
// Aktivite Haritası (Heatmap)
// ---------------------------------------------------------------------------

export interface HeatmapDay {
  dateStr: string
  count: number
  wordCount: number
  level: 0 | 1 | 2 | 3 | 4
  isFuture: boolean
}

export type HeatmapWeek = HeatmapDay[]

function getWordLevel(count: number, wordCount: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0
  if (wordCount >= 350) return 4
  if (wordCount >= 150) return 3
  if (wordCount >= 50) return 2
  return 1
}

export function buildJournalHeatmap(
  entries: JournalEntry[],
  referenceDateStr: string = formatLocalDateInput(),
  weeks: number = 52
): HeatmapWeek[] {
  const safeWeeks = Math.max(1, weeks)
  const dayStats = new Map<string, { count: number; wordCount: number }>()

  for (const entry of entries) {
    const prev = dayStats.get(entry.entry_date) || { count: 0, wordCount: 0 }
    const words = entry.word_count || countWords(entry.content)
    dayStats.set(entry.entry_date, {
      count: prev.count + 1,
      wordCount: prev.wordCount + words,
    })
  }

  const refDate = parseLocalYmd(referenceDateStr)
  // Pazartesi = 0 ... Pazar = 6
  const refDayIndex = (refDate.getDay() + 6) % 7
  const currentWeekMonday = new Date(refDate)
  currentWeekMonday.setDate(refDate.getDate() - refDayIndex)

  const startMonday = new Date(currentWeekMonday)
  startMonday.setDate(currentWeekMonday.getDate() - (safeWeeks - 1) * 7)

  const grid: HeatmapWeek[] = []
  for (let w = 0; w < safeWeeks; w++) {
    const week: HeatmapDay[] = []
    for (let d = 0; d < 7; d++) {
      const cellDate = new Date(startMonday)
      cellDate.setDate(startMonday.getDate() + w * 7 + d)
      const dateStr = formatLocalDateInput(cellDate)
      const isFuture = dateStr > referenceDateStr
      const stat = dayStats.get(dateStr) || { count: 0, wordCount: 0 }
      week.push({
        dateStr,
        count: stat.count,
        wordCount: stat.wordCount,
        level: isFuture ? 0 : getWordLevel(stat.count, stat.wordCount),
        isFuture,
      })
    }
    grid.push(week)
  }

  return grid
}

// ---------------------------------------------------------------------------
// Geçmişte Bugün (On This Day)
// ---------------------------------------------------------------------------

export interface OnThisDayItem {
  entry: JournalEntry
  label: string
}

export function getOnThisDayEntries(
  entries: JournalEntry[],
  referenceDateStr: string = formatLocalDateInput()
): OnThisDayItem[] {
  const refDate = parseLocalYmd(referenceDateStr)
  if (Number.isNaN(refDate.getTime())) return []

  const refMonth = refDate.getMonth() + 1
  const refDay = refDate.getDate()
  const refYear = refDate.getFullYear()

  const monthMilestones = [
    { months: 1, label: '1 ay önce' },
    { months: 3, label: '3 ay önce' },
    { months: 6, label: '6 ay önce' },
  ].map((m) => ({
    dateStr: formatLocalDateInput(subtractMonthsClamped(refDate, m.months)),
    label: m.label,
  }))

  const seenIds = new Set<string>()
  const results: Array<OnThisDayItem & { orderWeight: number }> = []

  for (const entry of entries) {
    if (!entry.entry_date || entry.entry_date >= referenceDateStr) continue
    if (seenIds.has(entry.id)) continue

    const monthMatch = monthMilestones.find((m) => m.dateStr === entry.entry_date)
    if (monthMatch) {
      seenIds.add(entry.id)
      const weight = parseInt(monthMatch.label, 10)
      results.push({ entry, label: monthMatch.label, orderWeight: weight })
      continue
    }

    const entryDate = parseLocalYmd(entry.entry_date)
    if (
      !Number.isNaN(entryDate.getTime()) &&
      entryDate.getFullYear() < refYear &&
      entryDate.getMonth() + 1 === refMonth &&
      entryDate.getDate() === refDay
    ) {
      const yearsAgo = refYear - entryDate.getFullYear()
      seenIds.add(entry.id)
      results.push({
        entry,
        label: `${yearsAgo} yıl önce`,
        orderWeight: yearsAgo * 12,
      })
    }
  }

  results.sort((a, b) => a.orderWeight - b.orderWeight)
  return results.map(({ entry, label }) => ({ entry, label }))
}

// ---------------------------------------------------------------------------
// Zaman Tüneli (Ay Ay Gruplama, Etiketler & Temiz Özet)
// ---------------------------------------------------------------------------

export interface JournalMonthGroup {
  monthKey: string
  monthLabel: string
  entries: JournalEntry[]
}

const trMonthYearFormatter = new Intl.DateTimeFormat('tr-TR', {
  month: 'long',
  year: 'numeric',
})

export function groupJournalEntriesByMonth(entries: JournalEntry[]): JournalMonthGroup[] {
  const sorted = [...entries].sort((a, b) => {
    const dateCmp = b.entry_date.localeCompare(a.entry_date)
    if (dateCmp !== 0) return dateCmp
    return (b.updated_at || '').localeCompare(a.updated_at || '')
  })

  const groupsMap = new Map<string, JournalEntry[]>()
  for (const entry of sorted) {
    const monthKey = (entry.entry_date || '').slice(0, 7) || '0000-00'
    const list = groupsMap.get(monthKey)
    if (list) list.push(entry)
    else groupsMap.set(monthKey, [entry])
  }

  return Array.from(groupsMap.entries()).map(([monthKey, groupEntries]) => {
    let monthLabel = monthKey
    const [y, m] = monthKey.split('-').map(Number)
    if (y && m) {
      const raw = trMonthYearFormatter.format(new Date(y, m - 1, 1))
      monthLabel = raw.charAt(0).toLocaleUpperCase('tr-TR') + raw.slice(1)
    }
    return {
      monthKey,
      monthLabel,
      entries: groupEntries,
    }
  })
}

export function extractAllJournalTags(entries: JournalEntry[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    for (const rawTag of entry.tags || []) {
      const tag = rawTag.trim()
      if (!tag) continue
      counts.set(tag, (counts.get(tag) || 0) + 1)
    }
  }

  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'tr-TR'))
}

export function stripJournalFormatting(text: string): string {
  if (!text) return ''
  return text
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_`~>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
