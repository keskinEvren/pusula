'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Settings,
  Plus,
  Trash2,
  Building2,
  Wallet,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Bell,
  BellRing,
  Smartphone,
  Mail,
  Sun,
  Moon,
  Loader2,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { formatCurrency } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Modal } from '@/components/ui/modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { PageHeader } from '@/components/layout/page-header'
import { McpSettingsCard } from '@/components/settings/mcp-settings-card'
import { McpAuditAndGrants } from '@/components/settings/mcp-audit-and-grants'
import { useToast } from '@/lib/toast-context'
import {
  isPushSupported,
  subscribeBrowserToPush,
  unsubscribeBrowserFromPush,
  getCurrentPushSubscription,
} from '@/lib/push-client'
import {
  suggestMerchantMappingsFromTransactions,
  type MerchantRuleSuggestion,
} from '@/lib/merchant-suggestions'
import type { Account, MerchantMapping, NotificationPreference } from '@/types/database'

export default function SettingsPage() {
  const { toast } = useToast()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [mappings, setMappings] = useState<MerchantMapping[]>([])
  const [suggestions, setSuggestions] = useState<MerchantRuleSuggestion[]>([])
  const [addingSuggestionPattern, setAddingSuggestionPattern] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  // Bildirimler & Tetikleyiciler Durumu
  const [notificationPref, setNotificationPref] = useState<NotificationPreference | null>(null)
  const [deviceCount, setDeviceCount] = useState<number>(0)
  const [vapidPublicKey, setVapidPublicKey] = useState<string>('')
  const [isSubscribedDevice, setIsSubscribedDevice] = useState<boolean>(false)
  const [pushSupported, setPushSupported] = useState<boolean>(false)
  const [emailInput, setEmailInput] = useState<string>('')
  const [savingEmail, setSavingEmail] = useState<boolean>(false)
  const [togglingPush, setTogglingPush] = useState<boolean>(false)
  const [testingMode, setTestingMode] = useState<'morning' | 'evening' | null>(null)

  // Silme Onay Modalları
  const [accountToDelete, setAccountToDelete] = useState<{ id: string; name: string } | null>(null)
  const [mappingToDelete, setMappingToDelete] = useState<{ id: string; pattern: string } | null>(null)

  // Account Modal
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false)
  const [accountForm, setAccountForm] = useState({
    name: '',
    type: 'vadesiz',
    balance: '',
    note: '',
  })

  // Mapping Modal
  const [isMappingModalOpen, setIsMappingModalOpen] = useState(false)
  const [mappingForm, setMappingForm] = useState({
    raw_pattern: '',
    merchant_name: '',
    default_group: 'Kişisel' as 'Kişisel' | 'İş' | 'Finansman' | 'Hariç',
  })

  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    loadSettingsData()
    loadNotificationSettings()
  }, [])

  async function loadSettingsData() {
    setLoading(true)
    try {
      const supabase = createClient()
      const [{ data: aData }, { data: mData }, { data: txData }] = await Promise.all([
        supabase.from('accounts').select('*').order('created_at', { ascending: false }),
        supabase.from('merchant_mappings').select('*').order('created_at', { ascending: false }),
        supabase
          .from('transactions')
          .select('description, merchant, amount, analysis_group, type')
          .order('date', { ascending: false })
          .limit(200),
      ])

      if (aData) setAccounts(aData)
      if (mData) setMappings(mData)
      setSuggestions(suggestMerchantMappingsFromTransactions(txData || [], mData || []))
    } catch (err) {
      console.error('Error loading settings:', err)
    } finally {
      setLoading(false)
    }
  }

  async function loadNotificationSettings() {
    const supported = isPushSupported()
    setPushSupported(supported)
    try {
      const res = await fetch('/api/notifications/preferences')
      if (res.ok) {
        const data = await res.json()
        if (data.preferences) {
          setNotificationPref(data.preferences)
          setEmailInput(data.preferences.email || '')
        }
        setDeviceCount(data.deviceCount || 0)
        if (data.vapidPublicKey) {
          setVapidPublicKey(data.vapidPublicKey)
        }
      }

      if (supported) {
        const sub = await getCurrentPushSubscription()
        setIsSubscribedDevice(!!sub)
      }
    } catch (err) {
      console.error('Error loading notification preferences:', err)
    }
  }

  const handleTogglePush = async () => {
    if (!vapidPublicKey) {
      toast.error('VAPID anahtarı yapılandırılmamış.')
      return
    }
    setTogglingPush(true)
    try {
      if (isSubscribedDevice) {
        const res = await unsubscribeBrowserFromPush()
        if (res.success) {
          setIsSubscribedDevice(false)
          setDeviceCount((prev) => Math.max(0, prev - 1))
          toast.success('Bu cihaz için push bildirimleri kapatıldı.')
        } else {
          toast.error(res.error || 'Abonelik iptal edilemedi.')
        }
      } else {
        const res = await subscribeBrowserToPush(vapidPublicKey)
        if (res.success) {
          setIsSubscribedDevice(true)
          setDeviceCount((prev) => prev + 1)
          toast.success('Bu cihazda Web Push bildirimleri başarıyla etkinleştirildi!')
        } else {
          toast.error(res.error || 'Bildirim izni alınamadı.')
        }
      }
    } catch (err: any) {
      toast.error(err?.message || 'İşlem başarısız.')
    } finally {
      setTogglingPush(false)
    }
  }

  const handleUpdatePrefToggle = async (key: keyof NotificationPreference, value: boolean) => {
    if (!notificationPref) return
    const prev = { ...notificationPref }
    setNotificationPref({ ...notificationPref, [key]: value })

    try {
      const res = await fetch('/api/notifications/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: value }),
      })
      if (!res.ok) {
        setNotificationPref(prev)
        toast.error('Tercih kaydedilemedi.')
      } else {
        toast.success('Tercih güncellendi.')
      }
    } catch {
      setNotificationPref(prev)
      toast.error('Bağlantı hatası.')
    }
  }

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingEmail(true)
    try {
      const res = await fetch('/api/notifications/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailInput }),
      })
      if (res.ok) {
        const data = await res.json()
        if (data.preferences) setNotificationPref(data.preferences)
        toast.success('Bildirim e-posta adresi kaydedildi.')
      } else {
        toast.error('E-posta kaydedilemedi.')
      }
    } catch {
      toast.error('Bağlantı hatası.')
    } finally {
      setSavingEmail(false)
    }
  }

  const handleTestNotification = async (mode: 'morning' | 'evening') => {
    setTestingMode(mode)
    try {
      const res = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      })
      const data = await res.json()
      if (res.ok && data.success) {
        const emailMsg = data.emailResult?.attempted
          ? (data.emailResult.success ? 'E-posta yollandı' : `E-posta: ${data.emailResult.error}`)
          : 'E-posta atlandı'
        const pushMsg = data.pushResult?.attempted
          ? (data.pushResult.success ? `${data.pushResult.sentCount} cihaza iletildi` : `Push: ${data.pushResult.error}`)
          : 'Push atlandı'
        toast.success(`${mode === 'morning' ? 'Sabah Brifingi' : 'Akşam Kapanışı'} test bildirimi iletildi! (${emailMsg} • ${pushMsg})`)
      } else {
        toast.error(data.error || 'Test bildirimi gönderilemedi.')
      }
    } catch (err: any) {
      toast.error(err?.message || 'İstek zaman aşımına uğradı.')
    } finally {
      setTestingMode(null)
    }
  }

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış')

      const { data, error } = await supabase
        .from('accounts')
        .insert({
          user_id: user.id,
          name: accountForm.name,
          type: accountForm.type,
          balance: parseFloat(accountForm.balance || '0'),
          note: accountForm.note || null,
        })
        .select()
        .single()

      if (error) throw error
      if (data) {
        setAccounts([data, ...accounts])
        setIsAccountModalOpen(false)
        setAccountForm({ name: '', type: 'vadesiz', balance: '', note: '' })
        toast.success('Hesap başarıyla eklendi.')
      }
    } catch (err: any) {
      toast.error(err.message || 'Hesap eklenemedi')
    } finally {
      setSubmitting(false)
    }
  }

  const handleUpdateAccountBalance = async (id: string, newBalance: number) => {
    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('accounts')
        .update({ balance: newBalance })
        .eq('id', id)
      if (error) throw error
      setAccounts((prev) =>
        prev.map((a) => (a.id === id ? { ...a, balance: newBalance } : a))
      )
      toast.success('Hesap bakiyesi güncellendi.')
    } catch (err: any) {
      toast.error(err.message || 'Bakiye güncellenemedi')
    }
  }

  const confirmDeleteAccount = async () => {
    if (!accountToDelete) return
    const id = accountToDelete.id
    try {
      const supabase = createClient()
      const { error } = await supabase.from('accounts').delete().eq('id', id)
      if (error) throw error
      setAccounts(accounts.filter((a) => a.id !== id))
      toast.success('Hesap silindi.')
    } catch (err: any) {
      toast.error(err.message || 'Silinemedi')
    } finally {
      setAccountToDelete(null)
    }
  }

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış')

      const { data, error } = await supabase
        .from('merchant_mappings')
        .insert({
          user_id: user.id,
          raw_pattern: mappingForm.raw_pattern,
          merchant_name: mappingForm.merchant_name,
          default_group: mappingForm.default_group,
        })
        .select()
        .single()

      if (error) throw error
      if (data) {
        setMappings([data, ...mappings])
        setIsMappingModalOpen(false)
        setMappingForm({
          raw_pattern: '',
          merchant_name: '',
          default_group: 'Kişisel',
        })
        toast.success('Eşleştirme kuralı eklendi.')
      }
    } catch (err: any) {
      toast.error(err.message || 'Kural eklenemedi')
    } finally {
      setSubmitting(false)
    }
  }

  const handleQuickAcceptSuggestion = async (suggestion: MerchantRuleSuggestion) => {
    setAddingSuggestionPattern(suggestion.rawPattern)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw new Error('Oturum açılmamış')

      const { data, error } = await supabase
        .from('merchant_mappings')
        .insert({
          user_id: user.id,
          raw_pattern: suggestion.rawPattern,
          merchant_name: suggestion.suggestedMerchantName,
          default_group: suggestion.suggestedGroup,
        })
        .select()
        .single()

      if (error) throw error
      if (data) {
        setMappings((prev) => [data, ...prev])
        setSuggestions((prev) => prev.filter((s) => s.rawPattern !== suggestion.rawPattern))
        toast.success(`"${suggestion.rawPattern}" kuralı eklendi.`)
      }
    } catch (err: any) {
      toast.error(err.message || 'Önerilen kural eklenemedi')
    } finally {
      setAddingSuggestionPattern(null)
    }
  }

  const confirmDeleteMapping = async () => {
    if (!mappingToDelete) return
    const id = mappingToDelete.id
    try {
      const supabase = createClient()
      const { error } = await supabase.from('merchant_mappings').delete().eq('id', id)
      if (error) throw error
      setMappings(mappings.filter((m) => m.id !== id))
      toast.success('Kural silindi.')
    } catch (err: any) {
      toast.error(err.message || 'Silinemedi')
    } finally {
      setMappingToDelete(null)
    }
  }

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 w-48 bg-muted/60 rounded-lg" />
        <div className="h-20 bg-muted/20 rounded-xl border border-border/40" />
        <div className="h-48 bg-muted/20 rounded-xl border border-border/40" />
        <div className="h-64 bg-muted/20 rounded-xl border border-border/40" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Top PageHeader */}
      <PageHeader
        title="Ayarlar & Kurallar"
        description="Banka/nakit hesap özetiniz ve otomatik ekstre işyeri eşleştirme kurallarınız."
        actions={
          <Link href="/accounts">
            <Button variant="outline" size="sm" className="gap-2 text-xs h-9">
              <Building2 className="h-4 w-4 text-primary" />
              Banka & Kasaları Yönet
            </Button>
          </Link>
        }
      />

      {/* Kişisel Kasa & Veri Bağımsızlığı Köprüsü */}
      <Card className="border-emerald-500/30 bg-emerald-500/5 shadow-sm">
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-400 shrink-0">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-foreground flex items-center gap-2">
                <span>Kişisel Kasa & Veri Bağımsızlığı (Offline Vault)</span>
                <Badge variant="outline" className="border-emerald-500/40 text-emerald-400 bg-emerald-500/10 text-[11px]">
                  Güvenli Yedek
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Tüm finansal hareketlerinizi, yatırımlarınızı, hayallerinizi ve seyir defterinizi tek tıkla JSON veya AES-256 şifreli olarak yedekleyin veya geri yükleyin.
              </p>
            </div>
          </div>
          <Link href="/vault" className="shrink-0">
            <Button size="sm" className="gap-1.5 text-xs font-semibold">
              <ShieldCheck className="h-4 w-4" />
              <span>Kasaya Git →</span>
            </Button>
          </Link>
        </CardContent>
      </Card>

      {/* 🔔 BİLDİRİMLER & GÜNLÜK TETİKLEYİCİLER */}
      <Card className="border-border/60 bg-card/60 shadow-sm overflow-hidden">
        <CardHeader className="p-4 sm:p-5 border-b border-border/40 bg-muted/10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 shrink-0">
                <BellRing className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold flex items-center gap-2">
                  <span>Bildirimler & Günlük Tetikleyiciler</span>
                  <Badge variant="outline" className="border-amber-500/40 text-amber-400 bg-amber-500/10 text-[11px]">
                    PWA Push + E-posta
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground mt-0.5">
                  Sabah odak brifingi, akşam streak koruması ve finansal olay alarmları.
                </CardDescription>
              </div>
            </div>

            {/* Test Butonları */}
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleTestNotification('morning')}
                disabled={testingMode !== null}
                className="text-xs h-8 gap-1.5 border-amber-500/30 hover:bg-amber-500/10 hover:text-amber-300"
              >
                {testingMode === 'morning' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sun className="h-3.5 w-3.5 text-amber-400" />}
                <span>Sabahı Test Et</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleTestNotification('evening')}
                disabled={testingMode !== null}
                className="text-xs h-8 gap-1.5 border-emerald-500/30 hover:bg-emerald-500/10 hover:text-emerald-300"
              >
                {testingMode === 'evening' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Moon className="h-3.5 w-3.5 text-emerald-400" />}
                <span>Akşamı Test Et</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5 space-y-5">
          {/* Cihaz Push Durumu Bloğu */}
          <div className="p-4 rounded-xl border border-border/60 bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-background border border-border/80 text-primary shrink-0">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-semibold flex items-center gap-2">
                  <span>Bu Cihazda Web Push Bildirimleri</span>
                  {!pushSupported ? (
                    <Badge variant="outline" className="border-rose-500/40 text-rose-400 bg-rose-500/10 text-[10px]">
                      Desteklenmiyor
                    </Badge>
                  ) : isSubscribedDevice ? (
                    <Badge variant="outline" className="border-emerald-500/40 text-emerald-400 bg-emerald-500/10 text-[10px]">
                      ✓ Bu Cihazda Aktif
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-muted-foreground/40 text-muted-foreground bg-muted/20 text-[10px]">
                      Kapalı
                    </Badge>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {deviceCount > 0
                    ? `Hesabınıza bağlı ${deviceCount} kayıtlı cihaz bulunuyor.`
                    : 'Henüz kayıtlı cihaz bulunmuyor. Kilit ekranı bildirimleri için etkinleştirin.'}
                </p>
              </div>
            </div>

            {pushSupported && (
              <Button
                size="sm"
                variant={isSubscribedDevice ? 'outline' : 'default'}
                onClick={handleTogglePush}
                disabled={togglingPush}
                className="text-xs h-8 shrink-0 gap-1.5"
              >
                {togglingPush ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isSubscribedDevice ? (
                  'Bu Cihazda Kapat'
                ) : (
                  <>
                    <Bell className="h-3.5 w-3.5" />
                    <span>Bu Cihazda Bildirimleri Aç</span>
                  </>
                )}
              </Button>
            )}
          </div>

          {/* E-posta Adresi ve Kanal Ayarı */}
          <div className="p-4 rounded-xl border border-border/60 bg-muted/20 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Mail className="h-4 w-4 text-primary" />
                <div>
                  <div className="text-xs font-semibold">HTML E-posta Bildirimleri</div>
                  <div className="text-[11px] text-muted-foreground">Koyu tema zengin bülten formatında e-posta teslimatı</div>
                </div>
              </div>

              <input
                type="checkbox"
                checked={notificationPref?.email_enabled ?? true}
                onChange={(e) => handleUpdatePrefToggle('email_enabled', e.target.checked)}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
              />
            </div>

            <form onSubmit={handleSaveEmail} className="flex gap-2 pt-1">
              <Input
                type="email"
                placeholder="ornek@gmail.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                className="text-xs h-8"
              />
              <Button type="submit" size="sm" disabled={savingEmail} className="text-xs h-8 shrink-0">
                {savingEmail ? 'Kaydediliyor...' : 'E-postayı Kaydet'}
              </Button>
            </form>
          </div>

          {/* Modül & Tetikleyici Zamanlamaları */}
          <div className="space-y-3">
            <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Otomatik Tetikleyici Modülleri
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Sabah Brifingi */}
              <div className="p-3.5 rounded-xl border border-border/50 bg-background/50 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sun className="h-4 w-4 text-amber-400" />
                    <span className="text-xs font-semibold">Sabah Brifingi</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={notificationPref?.morning_enabled ?? true}
                    onChange={(e) => handleUpdatePrefToggle('morning_enabled', e.target.checked)}
                    className="h-4 w-4 rounded border-border text-amber-500 focus:ring-amber-500 cursor-pointer"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Her gün 08:30&apos;da bugünün odak görevleri, sabah rutinleri ve ekstre kesim alarmları.
                </p>
              </div>

              {/* Akşam Kapanışı */}
              <div className="p-3.5 rounded-xl border border-border/50 bg-background/50 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Moon className="h-4 w-4 text-emerald-400" />
                    <span className="text-xs font-semibold">Akşam Kapanışı</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={notificationPref?.evening_enabled ?? true}
                    onChange={(e) => handleUpdatePrefToggle('evening_enabled', e.target.checked)}
                    className="h-4 w-4 rounded border-border text-emerald-500 focus:ring-emerald-500 cursor-pointer"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Her akşam 21:30&apos;da tamamlanmamış rutinler ve Seri (Streak) koruma uyarısı.
                </p>
              </div>

              {/* Haftalık Finans */}
              <div className="p-3.5 rounded-xl border border-border/50 bg-background/50 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Wallet className="h-4 w-4 text-blue-400" />
                    <span className="text-xs font-semibold">Haftalık Finans</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={notificationPref?.weekly_finance_enabled ?? true}
                    onChange={(e) => handleUpdatePrefToggle('weekly_finance_enabled', e.target.checked)}
                    className="h-4 w-4 rounded border-border text-blue-500 focus:ring-blue-500 cursor-pointer"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Pazartesi sabahları nakit, kart borcu ve net varlık değişimi durum özeti.
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 🤖 YAPAY ZEKA & ÖZEL MCP ERİŞİMİ */}
      <McpSettingsCard />
      <McpAuditAndGrants />

      {/* Accounts Overview */}
      <Card className="border-border bg-card shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Wallet className="h-5 w-5 text-primary" />
              Banka & Nakit Hesapları ({accounts.length})
            </CardTitle>
            <CardDescription>
              Hesaplarınızı yönetmek, bakiye güncellemek ve transfer yapmak için{' '}
              <Link href="/accounts" className="text-primary hover:underline font-medium">
                Banka & Kasalar
              </Link>{' '}
              sayfasını kullanın.
            </CardDescription>
          </div>
          <Link href="/accounts">
            <Button size="sm" variant="outline" className="gap-1.5 text-xs">
              <Building2 className="h-3.5 w-3.5 text-primary" />
              Kasalar Sayfası →
            </Button>
          </Link>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-3">
            {accounts.map((acc) => (
              <div
                key={acc.id}
                className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-2 flex flex-col justify-between"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-bold text-sm text-foreground">{acc.name}</div>
                    <div className="text-[11px] text-muted-foreground uppercase">{acc.type}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAccountToDelete({ id: acc.id, name: acc.name })}
                    className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-lg text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center transition-colors"
                    aria-label={`${acc.name} hesabını sil`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div>
                  <label htmlFor={`acc-balance-${acc.id}`} className="text-[11px] text-muted-foreground font-medium block mb-1">
                    Güncel Bakiye
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id={`acc-balance-${acc.id}`}
                      type="number"
                      step="0.01"
                      defaultValue={acc.balance}
                      onBlur={(e) =>
                        handleUpdateAccountBalance(acc.id, parseFloat(e.target.value || '0'))
                      }
                      className="h-8 font-mono text-xs font-bold"
                    />
                    <span className="text-xs text-muted-foreground">TL</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {accounts.length === 0 && (
            <div className="p-8 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
              Kayıtlı hesap bulunmuyor.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Auto Merchant Mappings */}
      <Card className="border-border bg-card shadow-sm overflow-hidden">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              Otomatik İşyeri Eşleştirme Kuralları ({mappings.length})
            </CardTitle>
            <CardDescription>
              Ekstre yüklendiğinde belirli ifadeleri otomatik işyeri ve projeye atar.
            </CardDescription>
          </div>
          <Button onClick={() => setIsMappingModalOpen(true)} size="sm" variant="outline" className="gap-2 text-xs">
            <Plus className="h-4 w-4" />
            Yeni Kural Tanımla
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {suggestions.length > 0 && (
            <div className="p-4 border-b border-border bg-primary/5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-primary flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Son Harcamalardan Önerilen Kurallar (1-Tıkla Ekle)</span>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {suggestions.length} öneri
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {suggestions.map((sug) => (
                  <div
                    key={sug.rawPattern}
                    className="flex items-center justify-between gap-2 rounded-lg border border-primary/20 bg-card px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-foreground truncate">
                        {sug.rawPattern} → {sug.suggestedMerchantName}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {sug.occurrenceCount} işlem • {sug.suggestedGroup}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={addingSuggestionPattern === sug.rawPattern}
                      onClick={() => handleQuickAcceptSuggestion(sug)}
                      className="h-7 text-[11px] px-2.5 shrink-0 border-primary/30 text-primary hover:bg-primary/10"
                    >
                      {addingSuggestionPattern === sug.rawPattern ? 'Ekleniyor...' : 'Kural Ekle'}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs" aria-label="Otomatik işyeri eşleştirme kuralları tablosu">
              <thead className="bg-muted/40 border-b border-border uppercase font-semibold text-muted-foreground">
                <tr>
                  <th scope="col" className="p-3">Ekstrede Geçen Metin</th>
                  <th scope="col" className="p-3">Dönüştürülecek İşyeri</th>
                  <th scope="col" className="p-3">Varsayılan Grup</th>
                  <th scope="col" className="p-3 text-center">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 font-mono">
                {mappings.map((m) => {
                  return (
                    <tr key={m.id} className="hover:bg-muted/30 transition-colors font-sans">
                      <td className="p-3 font-mono font-semibold text-foreground">
                        {m.raw_pattern}
                      </td>
                      <td className="p-3 text-foreground font-medium">
                        {m.merchant_name}
                      </td>
                      <td className="p-3">
                        <Badge
                          variant={
                            m.default_group === 'İş'
                              ? 'primary'
                              : m.default_group === 'Finansman'
                              ? 'destructive'
                              : m.default_group === 'Hariç'
                              ? 'outline'
                              : 'secondary'
                          }
                          className="text-[11px]"
                        >
                          {m.default_group}
                        </Badge>
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => setMappingToDelete({ id: m.id, pattern: m.raw_pattern })}
                          className="h-8 w-8 min-h-[32px] min-w-[32px] rounded-lg text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 inline-flex items-center justify-center transition-colors"
                          aria-label={`${m.raw_pattern} kuralını sil`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })}

                {mappings.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-8 text-center text-xs text-muted-foreground font-sans">
                      Henüz özel işyeri kuralı eklenmedi.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards View */}
          <div className="md:hidden divide-y divide-border/60">
            {mappings.map((m) => {
              return (
                <div key={m.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-bold text-foreground bg-muted/50 px-2 py-0.5 rounded border border-border/50">
                        {m.raw_pattern}
                      </span>
                      <div className="text-sm font-medium text-foreground mt-1.5">
                        → {m.merchant_name}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMappingToDelete({ id: m.id, pattern: m.raw_pattern })}
                      className="h-9 w-9 min-h-[36px] min-w-[36px] rounded-lg text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center shrink-0 transition-colors"
                      aria-label={`${m.raw_pattern} kuralını sil`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <Badge
                      variant={
                        m.default_group === 'İş'
                          ? 'primary'
                          : m.default_group === 'Finansman'
                          ? 'destructive'
                          : m.default_group === 'Hariç'
                          ? 'outline'
                          : 'secondary'
                      }
                      className="text-[11px]"
                    >
                      {m.default_group}
                    </Badge>
                  </div>
                </div>
              )
            })}

            {mappings.length === 0 && (
              <div className="p-8 text-center text-xs text-muted-foreground">
                Henüz özel işyeri kuralı eklenmedi.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Add Account Modal */}
      <Modal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        title="Yeni Hesap Ekle"
        description="Likit nakit veya vadesiz banka hesabınızı tanımlayın."
        size="lg"
      >
        <form onSubmit={handleAddAccount} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor="settings-acc-name" className="text-xs font-semibold text-muted-foreground">Hesap Adı</label>
            <Input
              id="settings-acc-name"
              required
              placeholder="Örn: Garanti Vadesiz, Enpara Günlük, Nakit Kasa"
              value={accountForm.name}
              onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
              className="text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="settings-acc-type" className="text-xs font-semibold text-muted-foreground">Hesap Türü</label>
              <Select
                id="settings-acc-type"
                value={accountForm.type}
                onChange={(e) => setAccountForm({ ...accountForm, type: e.target.value })}
                className="text-xs"
              >
                <option value="vadesiz">Vadesiz Hesap</option>
                <option value="gunluk_birikim">Günlük Birikim Hesabı</option>
                <option value="vadeli">Vadeli Mevduat</option>
                <option value="nakit">Nakit Cüzdan</option>
                <option value="yatırım">Yatırım Hesabı</option>
              </Select>
            </div>

            <div className="space-y-1">
              <label htmlFor="settings-acc-balance" className="text-xs font-semibold text-muted-foreground">Mevcut Bakiye</label>
              <Input
                id="settings-acc-balance"
                type="number"
                step="0.01"
                prefix="₺"
                required
                placeholder="0.00"
                value={accountForm.balance}
                onChange={(e) => setAccountForm({ ...accountForm, balance: e.target.value })}
                className="text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setIsAccountModalOpen(false)}>
              İptal
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Ekleniyor...' : 'Hesabı Ekle'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Mapping Modal */}
      <Modal
        isOpen={isMappingModalOpen}
        onClose={() => setIsMappingModalOpen(false)}
        title="Yeni Eşleştirme Kuralı"
        description="Ekstrelerde geçen bir kelime kalıbını otomatik olarak normalize edin."
        size="lg"
      >
        <form onSubmit={handleAddMapping} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor="settings-map-pattern" className="text-xs font-semibold text-muted-foreground">Ekstredeki Ham İfade (Regex/Kalıp)</label>
            <Input
              id="settings-map-pattern"
              required
              placeholder="Örn: AMAZON.COM, HOSTINGER, CURSOR"
              value={mappingForm.raw_pattern}
              onChange={(e) => setMappingForm({ ...mappingForm, raw_pattern: e.target.value })}
              className="text-xs uppercase font-mono"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="settings-map-merchant" className="text-xs font-semibold text-muted-foreground">Dönüştürülecek Temiz İşyeri Adı</label>
            <Input
              id="settings-map-merchant"
              required
              placeholder="Örn: Amazon Web Hizmetleri"
              value={mappingForm.merchant_name}
              onChange={(e) => setMappingForm({ ...mappingForm, merchant_name: e.target.value })}
              className="text-xs"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="settings-map-group" className="text-xs font-semibold text-muted-foreground">Varsayılan Grup</label>
            <Select
              id="settings-map-group"
              value={mappingForm.default_group}
              onChange={(e) =>
                setMappingForm({
                  ...mappingForm,
                  default_group: e.target.value as any,
                })
              }
              className="text-xs"
            >
              <option value="Kişisel">Kişisel</option>
              <option value="İş">İş</option>
              <option value="Finansman">Finansman</option>
              <option value="Hariç">Hariç</option>
            </Select>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setIsMappingModalOpen(false)}>
              İptal
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Kaydediliyor...' : 'Kuralı Kaydet'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Hesap Silme Onay Modalı */}
      <ConfirmDialog
        isOpen={!!accountToDelete}
        onClose={() => setAccountToDelete(null)}
        onConfirm={confirmDeleteAccount}
        title="Hesabı Sil"
        description={`"${accountToDelete?.name}" hesabını silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`}
        confirmLabel="Hesabı Sil"
        variant="destructive"
      />

      {/* Kural Silme Onay Modalı */}
      <ConfirmDialog
        isOpen={!!mappingToDelete}
        onClose={() => setMappingToDelete(null)}
        onConfirm={confirmDeleteMapping}
        title="Eşleştirme Kuralını Sil"
        description={`"${mappingToDelete?.pattern}" ifadesine ait eşleştirme kuralını silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`}
        confirmLabel="Kuralı Sil"
        variant="destructive"
      />
    </div>
  )
}
