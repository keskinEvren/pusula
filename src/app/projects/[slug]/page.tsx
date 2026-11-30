'use client'

import { useEffect, useState, useMemo, use } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  CalendarClock,
  Github,
  Globe,
  FileText,
  Settings,
  Rocket,
  Briefcase,
  Building2,
  Clock,
  CalendarCheck,
  Trash2,
  Target,
  Check,
  TrendingUp,
  TrendingDown,
  Repeat,
  Plus,
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { requireMutationData } from '@/lib/supabase/mutation'
import { formatCurrency, formatDate, slugify, cn } from '@/lib/utils'
import { calculateProjectFinanceSummary } from '@/lib/finance-engine'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select } from '@/components/ui/select'
import { Modal } from '@/components/ui/modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { PageHeader } from '@/components/layout/page-header'
import { useToast } from '@/lib/toast-context'
import { formatMinutesHours } from '@/lib/timer-context'
import type { Project, AgendaItem, Transaction, Subscription, Income } from '@/types/database'

export default function ProjectDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const router = useRouter()
  const { toast } = useToast()
  const resolvedParams = use(params)
  const slug = resolvedParams.slug

  const [project, setProject] = useState<Project | null>(null)
  const [projectNotes, setProjectNotes] = useState<string>('')
  const [isNotesOpen, setIsNotesOpen] = useState(false)
  const [savingNotes, setSavingNotes] = useState(false)
  const [agendaItems, setAgendaItems] = useState<AgendaItem[]>([])
  const [linkedTransactions, setLinkedTransactions] = useState<Transaction[]>([])
  const [linkedSubscriptions, setLinkedSubscriptions] = useState<Subscription[]>([])
  const [linkedIncomes, setLinkedIncomes] = useState<Income[]>([])
  const [marketRates, setMarketRates] = useState<Record<string, number>>({ USD: 35.0, EUR: 38.0 })
  const [loading, setLoading] = useState(true)

  const [submitting, setSubmitting] = useState(false)

  const [quickNextAction, setQuickNextAction] = useState('')
  const [quickSummary, setQuickSummary] = useState('')
  const [savingQuickMeta, setSavingQuickMeta] = useState(false)

  // Inline task state
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [newTaskDate, setNewTaskDate] = useState('')
  const [addingTask, setAddingTask] = useState(false)
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null)

  // Project Edit Modal State
  const [isProjectEditModalOpen, setIsProjectEditModalOpen] = useState(false)
  const [projectEditForm, setProjectEditForm] = useState({
    name: '',
    slug: '',
    summary: '',
    next_action: '',
    project_type: 'saas' as NonNullable<Project['project_type']>,
    status: 'Planlama' as Project['status'],
    repo_url: '',
    live_url: '',
  })

  // Delete State
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false)
  const [deletingProject, setDeletingProject] = useState(false)

  useEffect(() => {
    loadProjectData()
    fetch('/api/market-prices')
      .then((res) => res.json())
      .then((data) => {
        if (data?.baseRates && typeof data.baseRates === 'object') {
          setMarketRates((prev) => ({ ...prev, ...data.baseRates }))
        }
      })
      .catch(() => {})
  }, [slug])

  async function loadProjectData() {
    setLoading(true)
    try {
      const supabase = createClient()
      const { data: pData } = await supabase
        .from('projects')
        .select('*')
        .eq('slug', slug)
        .single()

      if (pData) {
        setProject(pData)
        setQuickNextAction(pData.next_action || '')
        setQuickSummary(pData.summary || '')
        setProjectNotes(pData.description || '')

        const [agendaRes, txRes, subRes, incRes] = await Promise.all([
          supabase
            .from('agenda_items')
            .select('*')
            .eq('project_id', pData.id)
            .order('plan_date', { ascending: false, nullsFirst: false })
            .order('created_at', { ascending: false }),
          supabase
            .from('transactions')
            .select('*')
            .eq('project_id', pData.id)
            .order('date', { ascending: false }),
          supabase
            .from('subscriptions')
            .select('*')
            .eq('project_id', pData.id),
          supabase
            .from('incomes')
            .select('*')
            .eq('project_id', pData.id),
        ])

        setLinkedTransactions(txRes.data || [])
        setLinkedSubscriptions(subRes.data || [])
        setLinkedIncomes(incRes.data || [])
        setAgendaItems(agendaRes.data || [])
      }
    } catch (err) {
      console.error('Error loading project details:', err)
    } finally {
      setLoading(false)
    }
  }

  const handleSaveProjectNotes = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!project) return
    setSavingNotes(true)
    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('projects')
        .update({ description: projectNotes })
        .eq('id', project.id)

      if (error) throw error
      setProject({ ...project, description: projectNotes })
      toast.success('Proje notları kaydedildi!')
    } catch (err: any) {
      toast.error(err.message || 'Notlar kaydedilemedi')
    } finally {
      setSavingNotes(false)
    }
  }

  const handleAddProjectTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!project || !newTaskTitle.trim()) return
    setAddingTask(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum bulunamadı.')

      const result = await supabase
        .from('agenda_items')
        .insert({
          user_id: user.id,
          title: newTaskTitle.trim(),
          plan_date: newTaskDate || null,
          project_id: project.id,
          status: 'planned',
          timer_mode: 'stopwatch',
          duration_seconds: 0,
          is_late_completed: false,
        })
        .select()
        .single()

      const created = requireMutationData(result, 'Görev eklenemedi.')
      setAgendaItems((prev) => [created, ...prev])
      setNewTaskTitle('')
      setNewTaskDate('')
      toast.success('Projeye görev eklendi!')
    } catch (err: any) {
      toast.error(err?.message || 'Görev eklenemedi.')
    } finally {
      setAddingTask(false)
    }
  }

  const handleToggleTaskStatus = async (task: AgendaItem) => {
    const nextStatus: AgendaItem['status'] = task.status === 'completed' ? 'planned' : 'completed'
    const completedAt = nextStatus === 'completed' ? new Date().toISOString() : null
    setBusyTaskId(task.id)
    try {
      const supabase = createClient()
      const result = await supabase
        .from('agenda_items')
        .update({ status: nextStatus, completed_at: completedAt })
        .eq('id', task.id)
        .select('id')
        .single()
      requireMutationData(result, 'Görev durumu güncellenemedi.')
      setAgendaItems((prev) =>
        prev.map((item) =>
          item.id === task.id ? { ...item, status: nextStatus, completed_at: completedAt } : item
        )
      )
      if (nextStatus === 'completed') toast.success(`"${task.title}" tamamlandı!`)
    } catch (err: any) {
      toast.error(err?.message || 'Görev durumu güncellenemedi.')
    } finally {
      setBusyTaskId(null)
    }
  }

  const handleDeleteProjectTask = async (taskId: string) => {
    setBusyTaskId(taskId)
    try {
      const supabase = createClient()
      const result = await supabase
        .from('agenda_items')
        .delete()
        .eq('id', taskId)
        .select('id')
        .single()
      requireMutationData(result, 'Görev silinemedi.')
      setAgendaItems((prev) => prev.filter((item) => item.id !== taskId))
      toast.success('Görev silindi.')
    } catch (err: any) {
      toast.error(err?.message || 'Görev silinemedi.')
    } finally {
      setBusyTaskId(null)
    }
  }

  const handleOpenProjectEdit = () => {
    if (!project) return
    const pType = (project.project_type || 'saas') as NonNullable<Project['project_type']>

    setProjectEditForm({
      name: project.name,
      slug: project.slug,
      summary: project.summary || '',
      next_action: project.next_action || '',
      project_type: pType,
      status: project.status,
      repo_url: project.repo_url || '',
      live_url: project.live_url || '',
    })
    setIsProjectEditModalOpen(true)
  }

  const handleSaveQuickMeta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!project) return
    setSavingQuickMeta(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('projects')
        .update({
          summary: quickSummary.trim() || null,
          next_action: quickNextAction.trim() || null,
        })
        .eq('id', project.id)
        .select()
        .single()
      if (error) throw error
      if (data) {
        setProject(data)
        toast.success('Sıradaki adım ve kısa özet güncellendi.')
      }
    } catch (err: any) {
      toast.error(err.message || 'Güncellenemedi')
    } finally {
      setSavingQuickMeta(false)
    }
  }

  const handleUpdateProject = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!project) return
    setSubmitting(true)
    try {
      const supabase = createClient()
      const finalSlug = slugify(projectEditForm.slug || projectEditForm.name)
      if (!finalSlug) throw new Error('Geçerli bir URL slug girilmelidir.')

      const isTargetWorkbench = projectEditForm.status === 'Planlama' || projectEditForm.status === 'Geliştirmede'
      const wasOnWorkbench = project.status === 'Planlama' || project.status === 'Geliştirmede'
      if (isTargetWorkbench && !wasOnWorkbench) {
        const { count } = await supabase
          .from('projects')
          .select('id', { count: 'exact', head: true })
          .in('status', ['Planlama', 'Geliştirmede'])
          .neq('id', project.id)
        if ((count || 0) >= 2) {
          toast.error('Tezgâh kapasitesi dolu (maksimum 2 aktif proje). Önce başka bir projeyi Canlıya veya Arşive alın.')
          return
        }
      }

      const { data, error } = await supabase
        .from('projects')
        .update({
          name: projectEditForm.name,
          slug: finalSlug,
          summary: projectEditForm.summary.trim() || null,
          next_action: projectEditForm.next_action.trim() || null,
          project_type: projectEditForm.project_type,
          status: projectEditForm.status,
          repo_url: projectEditForm.repo_url || null,
          live_url: projectEditForm.live_url || null,
        })
        .eq('id', project.id)
        .select()
        .single()

      if (error) throw error
      if (data) {
        const prevSlug = project.slug
        setProject(data)
        setQuickSummary(data.summary || '')
        setQuickNextAction(data.next_action || '')
        setIsProjectEditModalOpen(false)
        toast.success('Proje bilgileri güncellendi!')
        if (data.slug !== prevSlug) {
          router.push(`/projects/${data.slug}`)
        }
      }
    } catch (err: any) {
      toast.error(err.message || 'Proje güncellenemedi')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteProject = async () => {
    if (!project) return
    setDeletingProject(true)
    try {
      const supabase = createClient()
      const { error } = await supabase.from('projects').delete().eq('id', project.id)
      if (error) throw error

      toast.success(`"${project.name}" projesi başarıyla silindi.`)
      setIsDeleteConfirmOpen(false)
      setIsProjectEditModalOpen(false)
      router.push('/projects')
    } catch (err: any) {
      toast.error(err?.message || 'Proje silinirken bir hata oluştu.')
    } finally {
      setDeletingProject(false)
    }
  }

  const financeSummary = useMemo(
    () =>
      calculateProjectFinanceSummary({
        transactions: linkedTransactions,
        subscriptions: linkedSubscriptions,
        incomes: linkedIncomes,
        marketRates,
      }),
    [linkedTransactions, linkedSubscriptions, linkedIncomes, marketRates]
  )

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center text-xs text-muted-foreground animate-pulse">
        Proje detayları yükleniyor...
      </div>
    )
  }

  if (!project) {
    return (
      <div className="space-y-4">
        <Link href="/projects" className="text-xs text-primary hover:underline flex items-center gap-1">
          <ArrowLeft className="h-3.5 w-3.5" /> Projelere Dön
        </Link>
        <Card className="border-border p-8 text-center text-muted-foreground">
          Proje bulunamadı.
        </Card>
      </div>
    )
  }



  // Timeline calculation
  const diffDays = Math.max(1, Math.ceil(Math.abs(Date.now() - new Date(project.created_at).getTime()) / (1000 * 60 * 60 * 24)))
  const timelineStr = diffDays < 30 ? `${diffDays} gündür aktif` : `${Math.floor(diffDays / 30)} ay ${diffDays % 30 > 0 ? `${diffDays % 30} gün` : ''}`

  // Tracked focus time & sorted tasks
  const totalTrackedSeconds = agendaItems.reduce((acc, item) => acc + (item.duration_seconds || 0), 0)
  const openTasks = agendaItems.filter((i) => i.status !== 'completed')
  const completedTasks = agendaItems.filter((i) => i.status === 'completed')
  const sortedTasks = [...openTasks, ...completedTasks]

  return (
    <div className="space-y-6">
      {/* Project Header */}
      <PageHeader
        title={project.name}
        backHref="/projects"
        backLabel="Projeler Panosuna Dön"
        badge={
          <div className="flex items-center gap-2 flex-wrap">
            <Badge
              variant={
                project.status === 'Canlı'
                  ? 'success'
                  : project.status === 'Geliştirmede'
                  ? 'primary'
                  : 'outline'
              }
              className="text-xs"
            >
              {project.status}
            </Badge>
            <span
              className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border font-medium ${
                project.project_type === 'saas'
                  ? 'text-primary border-primary/25 bg-primary/10'
                  : project.project_type === 'internal'
                  ? 'text-muted-foreground border-border/60 bg-muted/30'
                  : 'text-foreground/90 border-border bg-muted/40'
              }`}
            >
              {project.project_type === 'workplace' ? (
                <>
                  <Building2 className="h-3 w-3" />
                  <span>Çalıştığım Firma / İşyeri</span>
                </>
              ) : project.project_type === 'client' ? (
                <>
                  <Briefcase className="h-3 w-3" />
                  <span>Müşteri İşi</span>
                </>
              ) : project.project_type === 'internal' ? (
                <span>Dahili Araç</span>
              ) : (
                <>
                  <Rocket className="h-3 w-3" />
                  <span>Kendi Ürünüm (SaaS)</span>
                </>
              )}
            </span>
            <span
              className="text-xs font-mono text-muted-foreground bg-muted/60 px-2 py-0.5 rounded border border-border/50"
              title={`URL: /projects/${project.slug}`}
            >
              /{project.slug}
            </span>
            <span
              className="text-xs font-mono text-muted-foreground bg-muted/60 px-2 py-0.5 rounded border border-border/50 flex items-center gap-1"
              title={`Başlangıç: ${formatDate(project.created_at)}`}
            >
              <CalendarClock className="h-3 w-3 text-primary" />
              {formatDate(project.created_at)} ({timelineStr})
            </span>
          </div>
        }
        description="Sıradaki adım, proje finansı, görev akışı ve kompakt notlar"
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              onClick={handleOpenProjectEdit}
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs min-h-[36px]"
            >
              <Settings className="h-3.5 w-3.5" />
              Projeyi Düzenle
            </Button>
            <Button
              onClick={() => setIsDeleteConfirmOpen(true)}
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs min-h-[36px] text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30"
              title="Projeyi Sil"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Projeyi Sil</span>
            </Button>
            {project.repo_url && (
              <a
                href={project.repo_url}
                target="_blank"
                rel="noreferrer"
                aria-label="GitHub deposunu yeni sekmede aç"
              >
                <Button variant="outline" size="sm" className="gap-2 text-xs min-h-[36px]">
                  <Github className="h-4 w-4" /> GitHub
                </Button>
              </a>
            )}
            {project.live_url && (
              <a
                href={project.live_url}
                target="_blank"
                rel="noreferrer"
                aria-label="Canlı siteyi yeni sekmede aç"
              >
                <Button variant="outline" size="sm" className="gap-2 text-xs min-h-[36px]">
                  <Globe className="h-4 w-4" /> Canlı Site
                </Button>
              </a>
            )}
          </div>
        }
      />

      {/* 1. Quick Next Action & Summary Strip */}
      <form
        onSubmit={handleSaveQuickMeta}
        className="rounded-xl border border-primary/25 bg-card p-4 shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-primary uppercase tracking-wider">
            <Target className="h-4 w-4" />
            <span>Sıradaki Adım & Kısa Özet</span>
          </div>
          <Button type="submit" size="sm" disabled={savingQuickMeta} className="h-7 text-xs gap-1.5 px-3">
            <Check className="h-3.5 w-3.5" />
            {savingQuickMeta ? 'Kaydediliyor...' : 'Kaydet'}
          </Button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="quick-next-action" className="text-[11px] font-medium text-muted-foreground">
              Sıradaki Somut Adım
            </label>
            <Input
              id="quick-next-action"
              placeholder="Örn: Müşteri teklif PDF şablonunu tamamla"
              value={quickNextAction}
              onChange={(e) => setQuickNextAction(e.target.value)}
              className="text-xs"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="quick-summary" className="text-[11px] font-medium text-muted-foreground">
              Kısa Özet (1–2 cümle)
            </label>
            <Input
              id="quick-summary"
              placeholder="Örn: Kişisel finans ve günlük odak yönetim paneli"
              value={quickSummary}
              onChange={(e) => setQuickSummary(e.target.value)}
              className="text-xs"
            />
          </div>
        </div>
      </form>

      {/* 2. Proje Mini P&L (Sıfır Yan Etkili Atıf Özeti) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Proje Mini P&amp;L (Atıf Özeti)
          </h2>
          <span className="text-[11px] text-muted-foreground">
            {financeSummary.linkedCounts.subscriptions} sabit gider • {financeSummary.linkedCounts.incomes} gelir kaynağı • {financeSummary.linkedCounts.transactions} hareket
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* 1. Aylık Sabit Burn & MRR */}
          <Card className="border-border bg-card shadow-sm">
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Aylık Sabit Burn vs. MRR</span>
                <Repeat className="h-3.5 w-3.5 text-primary" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">SaaS Burn</div>
                  <div className="text-base font-bold font-mono text-rose-400">
                    -{formatCurrency(financeSummary.monthlyRecurringBurn)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] uppercase text-muted-foreground">Düzenli MRR</div>
                  <div className="text-base font-bold font-mono text-emerald-400">
                    +{formatCurrency(financeSummary.monthlyRecurringRevenue)}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-muted-foreground pt-1 border-t border-border/50 flex justify-between">
                <span>Aylık Net Akış:</span>
                <span
                  className={cn(
                    'font-mono font-semibold',
                    financeSummary.monthlyNetRunRate >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  )}
                >
                  {financeSummary.monthlyNetRunRate >= 0 ? '+' : ''}
                  {formatCurrency(financeSummary.monthlyNetRunRate)} / ay
                </span>
              </div>
            </CardContent>
          </Card>

          {/* 2. Doğrudan Harcama vs. Gelir */}
          <Card className="border-border bg-card shadow-sm">
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Doğrudan Harcama vs. Gelir</span>
                <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Toplam Gider</div>
                  <div className="text-base font-bold font-mono text-rose-400">
                    -{formatCurrency(financeSummary.directExpense)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] uppercase text-muted-foreground">Toplam Gelir</div>
                  <div className="text-base font-bold font-mono text-emerald-400">
                    +{formatCurrency(financeSummary.directRevenue)}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-muted-foreground pt-1 border-t border-border/50">
                Hareket kayıtlarındaki bu projeye atfedilen tutarlar
              </div>
            </CardContent>
          </Card>

          {/* 3. Net P&L */}
          <Card className="border-border bg-card shadow-sm">
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Net Kâr / Sübvansiyon</span>
                {financeSummary.netPnL >= 0 ? (
                  <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5 text-rose-400" />
                )}
              </div>
              <div
                className={cn(
                  'text-2xl font-bold font-mono tabular-nums',
                  financeSummary.netPnL >= 0 ? 'text-emerald-400' : 'text-rose-400'
                )}
              >
                {financeSummary.netPnL >= 0 ? '+' : ''}
                {formatCurrency(financeSummary.netPnL)}
              </div>
              <div className="text-[11px] text-muted-foreground pt-1 border-t border-border/50">
                {financeSummary.netPnL >= 0
                  ? 'Proje kendi nakit fazlasını üretiyor.'
                  : 'Kişisel bütçeden sübvanse edilen net tutar.'}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 3. Proje Görevleri & Efor */}
      <Card className="border-border bg-card shadow-sm overflow-hidden">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-border/60">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              <span>Proje Görevleri &amp; Efor</span>
            </CardTitle>
            <CardDescription className="flex items-center gap-2 flex-wrap pt-0.5">
              <span>{openTasks.length} açık</span>
              <span>•</span>
              <span>{completedTasks.length} tamamlandı</span>
              <span>•</span>
              <span className="font-mono text-foreground/80">
                Toplam efor: {formatMinutesHours(totalTrackedSeconds)}
              </span>
            </CardDescription>
          </div>
          <Link href="/agenda">
            <Button size="sm" variant="outline" className="min-h-[32px] text-xs gap-1.5 border-primary/25 text-primary hover:bg-primary/10">
              <CalendarCheck className="h-3.5 w-3.5" />
              <span>Ajandada Aç</span>
            </Button>
          </Link>
        </CardHeader>
        <CardContent className="p-4 space-y-3">
          {/* Inline Quick Task Add */}
          <form onSubmit={handleAddProjectTask} className="flex flex-col sm:flex-row gap-2">
            <Input
              placeholder="Bu projeye hızlı görev ekle..."
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              className="text-xs flex-1"
              aria-label="Yeni proje görevi"
            />
            <Input
              type="date"
              value={newTaskDate}
              onChange={(e) => setNewTaskDate(e.target.value)}
              className="text-xs w-full sm:w-36 font-mono"
              title="Opsiyonel tarih (boş bırakılırsa görev havuzuna gider)"
              aria-label="Görev tarihi"
            />
            <Button
              type="submit"
              size="sm"
              disabled={addingTask || !newTaskTitle.trim()}
              className="gap-1.5 text-xs shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              {addingTask ? 'Ekleniyor...' : 'Görev Ekle'}
            </Button>
          </form>

          {/* Task List */}
          {sortedTasks.length > 0 ? (
            <div className="divide-y divide-border/40 rounded-lg border border-border/50 overflow-hidden bg-card/40">
              {sortedTasks.map((task) => {
                const isDone = task.status === 'completed'
                const isBusy = busyTaskId === task.id
                return (
                  <div
                    key={task.id}
                    className="p-2.5 flex items-center justify-between gap-2 text-xs hover:bg-muted/30 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggleTaskStatus(task)}
                        className={cn(
                          'shrink-0 transition-colors',
                          isDone ? 'text-emerald-400 hover:text-emerald-300' : 'text-muted-foreground hover:text-primary'
                        )}
                        aria-label={isDone ? `${task.title} görevini geri al` : `${task.title} görevini tamamla`}
                      >
                        {isDone ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <Circle className="h-4 w-4" />
                        )}
                      </button>
                      <span
                        className={cn(
                          'font-medium truncate',
                          isDone ? 'line-through text-muted-foreground' : 'text-foreground'
                        )}
                      >
                        {task.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {task.plan_date ? formatDate(task.plan_date) : 'Havuz'}
                      </span>
                      {task.duration_seconds > 0 && (
                        <Badge variant="primary" className="text-[10px] px-1.5 py-0 font-mono">
                          {formatMinutesHours(task.duration_seconds)}
                        </Badge>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={isBusy}
                        onClick={() => handleDeleteProjectTask(task.id)}
                        className="h-6 w-6 text-muted-foreground hover:text-destructive"
                        aria-label={`${task.title} görevini sil`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="p-4 text-center text-xs text-muted-foreground/70 italic border border-dashed border-border/50 rounded-lg">
              Bu projeye bağlı görev yok. Yukarıdan hemen ekleyebilirsiniz.
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. Kompakt Proje Notları (Açılır-Kapanır) */}
      <Card className="border-border bg-card shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setIsNotesOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-3 p-4 text-left hover:bg-muted/20 transition-colors"
          aria-expanded={isNotesOpen}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <FileText className="h-4 w-4 text-primary shrink-0" />
              <span>Proje Notları</span>
              {projectNotes.trim() && (
                <Badge variant="outline" className="text-[10px] font-mono">
                  {projectNotes.trim().length} karakter
                </Badge>
              )}
            </div>
            {!isNotesOpen && (
              <p className="text-xs text-muted-foreground line-clamp-2">
                {projectNotes.trim()
                  ? projectNotes.trim()
                  : 'Henüz not eklenmedi — açmak ve düzenlemek için tıklayın.'}
              </p>
            )}
          </div>
          {isNotesOpen ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
          )}
        </button>

        {isNotesOpen && (
          <form onSubmit={handleSaveProjectNotes} className="p-4 pt-0 space-y-3 border-t border-border/40">
            <Textarea
              rows={7}
              value={projectNotes}
              onChange={(e) => setProjectNotes(e.target.value)}
              placeholder="Kısa teknik notlar, önemli linkler veya hatırlatmalar..."
              className="text-xs min-h-[160px] mt-3"
              aria-label="Proje notları"
            />
            <div className="flex items-center justify-end gap-2">
              <Button type="submit" size="sm" disabled={savingNotes} className="gap-1.5 text-xs">
                <Check className="h-3.5 w-3.5" />
                {savingNotes ? 'Kaydediliyor...' : 'Notu Kaydet'}
              </Button>
            </div>
          </form>
        )}
      </Card>



      {/* Edit Project & Slug Modal */}
      <Modal
        isOpen={isProjectEditModalOpen}
        onClose={() => setIsProjectEditModalOpen(false)}
        title="Projeyi Düzenle"
        description="Proje adını, URL slug adresini, durumunu ve detaylarını güncelleyin."
        size="lg"
      >
        {project && (
          <form onSubmit={handleUpdateProject} className="space-y-4">
            <div className="space-y-1">
              <label htmlFor="proj-edit-name" className="text-xs font-semibold text-muted-foreground">Proje Adı</label>
              <Input
                id="proj-edit-name"
                required
                placeholder="Örn: PusulaOS, KadroPlan"
                value={projectEditForm.name}
                onChange={(e) => {
                  const newName = e.target.value
                  const oldNameSlug = slugify(projectEditForm.name)
                  const currentSlug = projectEditForm.slug
                  setProjectEditForm((prev) => ({
                    ...prev,
                    name: newName,
                    slug: currentSlug === '' || currentSlug === oldNameSlug ? slugify(newName) : prev.slug,
                  }))
                }}
                className="text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="proj-edit-slug" className="text-xs font-semibold text-muted-foreground">URL Slug</label>
                <Input
                  id="proj-edit-slug"
                  required
                  placeholder="proje-adi"
                  prefix="/"
                  value={projectEditForm.slug}
                  onChange={(e) => setProjectEditForm({ ...projectEditForm, slug: slugify(e.target.value) })}
                  className="text-xs font-mono"
                />
                <p className="text-[11px] text-muted-foreground">
                  Link: /projects/{slugify(projectEditForm.slug || projectEditForm.name || 'slug')}
                </p>
              </div>

              <div className="space-y-1">
                <label htmlFor="proj-edit-type" className="text-xs font-semibold text-muted-foreground">Proje Türü</label>
                <Select
                  id="proj-edit-type"
                  value={projectEditForm.project_type}
                  onChange={(e) =>
                    setProjectEditForm({
                      ...projectEditForm,
                      project_type: e.target.value as NonNullable<Project['project_type']>,
                    })
                  }
                  className="text-xs"
                >
                  <option value="saas">Kendi Girişimim / SaaS</option>
                  <option value="workplace">Çalıştığım Firma / İşyerim</option>
                  <option value="client">Müşteri / Kurumsal Web</option>
                  <option value="internal">Dahili Araç / Altyapı</option>
                </Select>
              </div>

              <div className="space-y-1">
                <label htmlFor="proj-edit-status" className="text-xs font-semibold text-muted-foreground">Proje Durumu</label>
                <Select
                  id="proj-edit-status"
                  value={projectEditForm.status}
                  onChange={(e) =>
                    setProjectEditForm({
                      ...projectEditForm,
                      status: e.target.value as Project['status'],
                    })
                  }
                  className="text-xs"
                >
                  <option value="Fikir">Fikir</option>
                  <option value="Planlama">Planlama</option>
                  <option value="Geliştirmede">Geliştirmede</option>
                  <option value="Canlı">Canlı</option>
                  <option value="Arşiv">Arşiv</option>
                </Select>
              </div>
            </div>



            <div className="space-y-1">
              <label htmlFor="proj-edit-summary" className="text-xs font-semibold text-muted-foreground">Kısa Özet</label>
              <Input
                id="proj-edit-summary"
                placeholder="1–2 cümlelik proje özeti"
                value={projectEditForm.summary}
                onChange={(e) => setProjectEditForm({ ...projectEditForm, summary: e.target.value })}
                className="text-xs"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="proj-edit-next" className="text-xs font-semibold text-muted-foreground">Sıradaki Somut Adım</label>
              <Input
                id="proj-edit-next"
                placeholder="Bir sonraki eylem"
                value={projectEditForm.next_action}
                onChange={(e) => setProjectEditForm({ ...projectEditForm, next_action: e.target.value })}
                className="text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="proj-edit-repo" className="text-xs font-semibold text-muted-foreground">GitHub Repo URL</label>
                <Input
                  id="proj-edit-repo"
                  type="url"
                  placeholder="https://github.com/..."
                  value={projectEditForm.repo_url}
                  onChange={(e) => setProjectEditForm({ ...projectEditForm, repo_url: e.target.value })}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="proj-edit-live" className="text-xs font-semibold text-muted-foreground">Canlı Site URL</label>
                <Input
                  id="proj-edit-live"
                  type="url"
                  placeholder="https://..."
                  value={projectEditForm.live_url}
                  onChange={(e) => setProjectEditForm({ ...projectEditForm, live_url: e.target.value })}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => setIsDeleteConfirmOpen(true)}
                className="gap-1.5 text-xs min-h-[36px]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Projeyi Sil</span>
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={() => setIsProjectEditModalOpen(false)}>
                  İptal
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Project Confirm Dialog */}
      <ConfirmDialog
        isOpen={isDeleteConfirmOpen}
        onClose={() => setIsDeleteConfirmOpen(false)}
        onConfirm={handleDeleteProject}
        title="Projeyi Sil"
        description={
          <span>
            <strong>&quot;{project.name}&quot;</strong> projesini kalıcı olarak silmek istediğinizden emin misiniz?
            <br /><br />
            Projeye ait geçmiş harcamalar, abonelikler ve ajanda kayıtları korunur, yalnızca proje bağlantıları kaldırılır.
          </span>
        }
        confirmLabel="Projeyi Sil"
        variant="destructive"
        isLoading={deletingProject}
      />
    </div>
  )
}
