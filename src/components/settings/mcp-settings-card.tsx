'use client'

import { useEffect, useState } from 'react'
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Power,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Modal } from '@/components/ui/modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/lib/toast-context'

type McpScope = 'read' | 'write:life' | 'write:finance'

interface TokenRecord {
  id: string
  name: string
  token_prefix: string
  scopes: McpScope[]
  last_used_at: string | null
  expires_at: string | null
  revoked_at: string | null
  created_at: string
}

interface McpSettingsData {
  mcp_enabled: boolean
  max_single_tx_amount: number
  rate_limit_per_min: number
  oauth_scopes: McpScope[]
}

const SCOPE_META: Array<{ id: McpScope; label: string; desc: string }> = [
  { id: 'read', label: 'read', desc: 'Finans özeti, projeler, fikirler, ajanda, rutinler ve günlük okuma' },
  { id: 'write:life', label: 'write:life', desc: 'Fikir, proje, ajanda, rutin ve günlük oluşturma/güncelleme' },
  { id: 'write:finance', label: 'write:finance', desc: 'Atomik RPC ile harcama, gelir, ödeme, transfer ve abonelik işleme' },
]

export function McpSettingsCard() {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [tokens, setTokens] = useState<TokenRecord[]>([])
  const [settings, setSettings] = useState<McpSettingsData>({
    mcp_enabled: true,
    max_single_tx_amount: 100000,
    rate_limit_per_min: 30,
    oauth_scopes: ['read', 'write:life'],
  })
  const [savingSettings, setSavingSettings] = useState(false)

  // Token oluşturma modalı
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [tokenName, setTokenName] = useState('')
  const [tokenScopes, setTokenScopes] = useState<McpScope[]>(['read', 'write:life'])
  const [expiresInDays, setExpiresInDays] = useState<string>('90')

  // Tek seferlik üretilen token gösterimi
  const [revealedToken, setRevealedToken] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<'token' | 'pat-json' | 'oauth-json' | null>(null)

  // İptal onay diyaloğu
  const [tokenToRevoke, setTokenToRevoke] = useState<TokenRecord | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [setupError, setSetupError] = useState<string | null>(null)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)

  const mcpEndpointUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/mcp` : 'https://pusula.app/api/mcp'

  useEffect(() => {
    loadMcpData()
  }, [])

  async function loadMcpData() {
    setLoading(true)
    setSetupError(null)
    try {
      const [tokensRes, settingsRes] = await Promise.all([
        fetch('/api/mcp/tokens'),
        fetch('/api/mcp/settings'),
      ])
      if (tokensRes.ok) {
        const d = await tokensRes.json()
        setTokens(d.tokens || [])
      } else {
        const errBody = await tokensRes.json().catch(() => null)
        if (errBody?.error) setSetupError(errBody.error)
      }
      if (settingsRes.ok) {
        const d = await settingsRes.json()
        if (d.settings) {
          setSettings({
            mcp_enabled: Boolean(d.settings.mcp_enabled),
            max_single_tx_amount: Number(d.settings.max_single_tx_amount ?? 100000),
            rate_limit_per_min: Number(d.settings.rate_limit_per_min ?? 30),
            oauth_scopes: d.settings.oauth_scopes || ['read', 'write:life'],
          })
        }
      } else {
        const errBody = await settingsRes.json().catch(() => null)
        if (errBody?.error) setSetupError((prev) => prev || errBody.error)
      }
    } catch (err) {
      console.error('Error loading MCP settings:', err)
    } finally {
      setLoading(false)
    }
  }

  const copyText = async (text: string, which: 'token' | 'pat-json' | 'oauth-json') => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(which)
      toast.success('Panoya kopyalandı.')
      setTimeout(() => setCopiedKey(null), 2000)
    } catch {
      toast.error('Panoya kopyalanamadı.')
    }
  }

  const handleToggleKillSwitch = async () => {
    const nextEnabled = !settings.mcp_enabled
    setSavingSettings(true)
    try {
      const res = await fetch('/api/mcp/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcp_enabled: nextEnabled }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || 'Durum güncellenemedi.')
        return
      }
      setSettings((prev) => ({ ...prev, mcp_enabled: nextEnabled }))
      toast.success(
        nextEnabled
          ? 'MCP ajan erişimi yeniden etkinleştirildi.'
          : 'Acil Durum Kill-Switch aktif: Tüm MCP erişimi durduruldu.'
      )
    } catch {
      toast.error('Bağlantı hatası.')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleSaveGuardrails = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingSettings(true)
    setSettingsError(null)
    try {
      const res = await fetch('/api/mcp/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = data.error || 'Ayarlar kaydedilemedi.'
        setSettingsError(msg)
        toast.error(msg)
        return
      }
      toast.success('MCP güvenlik limitleri ve OAuth tavanı kaydedildi.')
    } catch {
      const msg = 'Bağlantı hatası.'
      setSettingsError(msg)
      toast.error(msg)
    } finally {
      setSavingSettings(false)
    }
  }

  const toggleTokenScope = (scope: McpScope) => {
    setTokenScopes((prev) =>
      prev.includes(scope)
        ? prev.length > 1
          ? prev.filter((s) => s !== scope)
          : prev
        : [...prev, scope]
    )
  }

  const toggleOauthScope = (scope: McpScope) => {
    setSettings((prev) => {
      const exists = prev.oauth_scopes.includes(scope)
      if (exists && prev.oauth_scopes.length <= 1) return prev
      return {
        ...prev,
        oauth_scopes: exists
          ? prev.oauth_scopes.filter((s) => s !== scope)
          : [...prev.oauth_scopes, scope],
      }
    })
  }

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreating(true)
    setCreateError(null)
    try {
      const res = await fetch('/api/mcp/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: tokenName.trim(),
          scopes: tokenScopes,
          expires_in_days: expiresInDays === 'never' ? null : Number(expiresInDays),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = data.error || 'Anahtar oluşturulamadı.'
        setCreateError(msg)
        toast.error(msg)
        return
      }
      setTokens((prev) => [data.record, ...prev])
      setRevealedToken(data.token)
      setIsCreateOpen(false)
      setTokenName('')
      setSetupError(null)
      toast.success('Yeni MCP erişim anahtarı oluşturuldu.')
    } catch {
      const msg = 'Bağlantı hatası.'
      setCreateError(msg)
      toast.error(msg)
    } finally {
      setCreating(false)
    }
  }

  const handleRevokeToken = async () => {
    if (!tokenToRevoke) return
    setRevoking(true)
    try {
      const res = await fetch(`/api/mcp/tokens/${tokenToRevoke.id}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || 'Anahtar iptal edilemedi.')
        return
      }
      setTokens((prev) =>
        prev.map((t) => (t.id === tokenToRevoke.id ? { ...t, revoked_at: data.revoked_at } : t))
      )
      toast.success(`"${tokenToRevoke.name}" anahtarı iptal edildi.`)
    } catch {
      toast.error('Bağlantı hatası.')
    } finally {
      setRevoking(false)
      setTokenToRevoke(null)
    }
  }

  const patSnippet = JSON.stringify(
    {
      mcpServers: {
        pusula: {
          url: mcpEndpointUrl,
          headers: {
            Authorization: `Bearer ${revealedToken || 'psl_mcp_BURAYA_ANAHTARINIZI_YAZIN'}`,
          },
        },
      },
    },
    null,
    2
  )

  const oauthSnippet = JSON.stringify(
    {
      mcpServers: {
        pusula: {
          url: mcpEndpointUrl,
        },
      },
    },
    null,
    2
  )

  return (
    <>
      <Card className="border-border/60 bg-card/60 shadow-sm overflow-hidden">
        <CardHeader className="p-4 sm:p-5 border-b border-border/40 bg-muted/10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-primary/10 text-primary shrink-0">
                <Bot className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold flex items-center gap-2 flex-wrap">
                  <span>Yapay Zeka &amp; MCP Ajan Erişimi</span>
                  <Badge
                    variant="outline"
                    className={
                      settings.mcp_enabled
                        ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10 text-[11px]'
                        : 'border-rose-500/40 text-rose-400 bg-rose-500/10 text-[11px]'
                    }
                  >
                    {settings.mcp_enabled ? 'Aktif' : 'Kill-Switch Kapalı'}
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground mt-0.5">
                  Cursor, Claude veya Antigravity ajanlarını profilinize bağlayın. Şifre kasası ve silme işlemleri kapalıdır.
                </CardDescription>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant={settings.mcp_enabled ? 'outline' : 'destructive'}
                onClick={handleToggleKillSwitch}
                disabled={savingSettings || loading}
                className="text-xs h-8 gap-1.5"
              >
                <Power className="h-3.5 w-3.5" />
                <span>{settings.mcp_enabled ? 'Erişimi Durdur (Kill-Switch)' : 'Erişimi Yeniden Aç'}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setCreateError(null)
                  setIsCreateOpen(true)
                }}
                className="text-xs h-8 gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Yeni MCP Anahtarı</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5 space-y-5">
          {setupError && (
            <div role="alert" className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200 flex items-start gap-2.5">
              <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-rose-300">MCP Veritabanı Kurulumu Gerekli</div>
                <p>{setupError}</p>
                <p className="text-[11px] text-rose-200/80">
                  Supabase Dashboard → SQL Editor içinde <code>033_mcp_tokens_and_audit.sql</code> ve{' '}
                  <code>034_mcp_finance_guardrails.sql</code> dosyalarını çalıştırın.
                </p>
              </div>
            </div>
          )}

          {/* Tek Seferlik Token Uyarısı */}
          {revealedToken && (
            <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-300 flex items-center gap-2">
                  <KeyRound className="h-4 w-4" />
                  <span>Yeni Erişim Anahtarınız (Güvenlik nedeniyle yalnızca bir kez gösterilir)</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-[11px]"
                  onClick={() => setRevealedToken(null)}
                >
                  Gizle
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Input readOnly value={revealedToken} className="font-mono text-xs h-8 bg-background/80" />
                <Button
                  type="button"
                  size="sm"
                  onClick={() => copyText(revealedToken, 'token')}
                  className="h-8 text-xs gap-1.5 shrink-0"
                >
                  {copiedKey === 'token' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>Kopyala</span>
                </Button>
              </div>
            </div>
          )}

          {/* Güvenlik Limitleri & OAuth 2.1 Yetki Tavanı */}
          <form
            onSubmit={handleSaveGuardrails}
            className="p-4 rounded-xl border border-border/60 bg-muted/20 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-foreground flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" />
                <span>Güvenlik Korkulukları &amp; OAuth 2.1 İzin Tavanı</span>
              </div>
              <Button type="submit" size="sm" disabled={savingSettings || loading} className="text-xs h-8">
                {savingSettings ? 'Kaydediliyor...' : 'Limitleri Kaydet'}
              </Button>
            </div>

            {settingsError && (
              <div role="alert" className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-300">
                {settingsError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="mcp-max-tx" className="text-[11px] font-semibold text-muted-foreground">
                  Tekil Finansal İşlem Tavanı (TL)
                </label>
                <Input
                  id="mcp-max-tx"
                  type="number"
                  min={0}
                  step="100"
                  value={settings.max_single_tx_amount}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      max_single_tx_amount: Math.max(0, Number(e.target.value || 0)),
                    }))
                  }
                  className="h-8 font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Bu tutarın üzerindeki harcama/gelir/transfer talepleri agent tarafından işlenmez.
                </p>
              </div>

              <div className="space-y-1">
                <label htmlFor="mcp-rate-limit" className="text-[11px] font-semibold text-muted-foreground">
                  Dakikalık İstek Limiti
                </label>
                <Input
                  id="mcp-rate-limit"
                  type="number"
                  min={1}
                  max={300}
                  value={settings.rate_limit_per_min}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      rate_limit_per_min: Math.min(300, Math.max(1, Number(e.target.value || 30))),
                    }))
                  }
                  className="h-8 font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Döngüye giren ajanların veritabanını yormasını engeller (varsayılan 30/dk).
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-muted-foreground">
                OAuth 2.1 Tek Tıkla Bağlantı Yetki Tavanı
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {SCOPE_META.map((scope) => {
                  const checked = settings.oauth_scopes.includes(scope.id)
                  return (
                    <label
                      key={scope.id}
                      className="flex items-start gap-2 p-2.5 rounded-lg border border-border/60 bg-background/50 cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOauthScope(scope.id)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-border text-primary cursor-pointer"
                      />
                      <div>
                        <div className="font-mono font-semibold text-[11px]">{scope.label}</div>
                        <div className="text-[11px] text-muted-foreground leading-snug">{scope.desc}</div>
                      </div>
                    </label>
                  )
                })}
              </div>
            </div>
          </form>

          {/* Bağlantı Şablonları (.mcp.json) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl border border-border/60 bg-muted/20 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">PAT ile Bağlantı (.mcp.json)</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => copyText(patSnippet, 'pat-json')}
                  className="h-7 text-[11px] gap-1"
                >
                  {copiedKey === 'pat-json' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  Kopyala
                </Button>
              </div>
              <pre className="p-2.5 rounded-lg bg-background/80 border border-border/50 text-[11px] font-mono overflow-x-auto text-muted-foreground">
                {patSnippet}
              </pre>
            </div>

            <div className="p-3.5 rounded-xl border border-border/60 bg-muted/20 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">OAuth 2.1 Tek Tıkla Bağlantı (Faz 3)</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => copyText(oauthSnippet, 'oauth-json')}
                  className="h-7 text-[11px] gap-1"
                >
                  {copiedKey === 'oauth-json' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  Kopyala
                </Button>
              </div>
              <pre className="p-2.5 rounded-lg bg-background/80 border border-border/50 text-[11px] font-mono overflow-x-auto text-muted-foreground">
                {oauthSnippet}
              </pre>
            </div>
          </div>

          {/* Aktif / Geçmiş PAT Listesi */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Kişisel MCP Erişim Anahtarları ({tokens.length})
            </div>

            {loading ? (
              <div className="py-6 flex items-center justify-center text-xs text-muted-foreground gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Anahtarlar yükleniyor...</span>
              </div>
            ) : tokens.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
                Henüz MCP erişim anahtarı oluşturmadınız.
              </div>
            ) : (
              <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-background/40">
                {tokens.map((t) => {
                  const isExpired = Boolean(t.expires_at && new Date(t.expires_at).getTime() <= Date.now())
                  const isRevoked = Boolean(t.revoked_at)
                  return (
                    <div
                      key={t.id}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-foreground">{t.name}</span>
                          <code className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                            {t.token_prefix}...
                          </code>
                          {isRevoked ? (
                            <Badge variant="outline" className="border-rose-500/40 text-rose-400 text-[10px]">
                              İptal Edildi
                            </Badge>
                          ) : isExpired ? (
                            <Badge variant="outline" className="border-amber-500/40 text-amber-400 text-[10px]">
                              Süresi Doldu
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="border-emerald-500/40 text-emerald-400 text-[10px]">
                              Aktif
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {t.scopes.map((s) => (
                            <Badge key={s} variant="secondary" className="font-mono text-[10px]">
                              {s}
                            </Badge>
                          ))}
                          <span className="text-[11px] text-muted-foreground ml-1">
                            Son kullanım:{' '}
                            {t.last_used_at ? new Date(t.last_used_at).toLocaleString('tr-TR') : 'Henüz kullanılmadı'}
                          </span>
                        </div>
                      </div>

                      {!isRevoked && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setTokenToRevoke(t)}
                          className="h-8 text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 gap-1 shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>İptal Et</span>
                        </Button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/5 flex items-start gap-2.5 text-[11px] text-muted-foreground">
            <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Güvenlik gereği <strong>Şifre Kasası (credentials)</strong> ve yıkıcı silme / kasa ezme işlemleri MCP
              katmanına hiçbir yetkiyle açılmaz.
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Yeni Token Oluşturma Modalı */}
      <Modal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Yeni MCP Erişim Anahtarı Oluştur"
        description="Harici yapay zeka ajanınızın hangi yetkilere sahip olacağını seçin."
        size="lg"
      >
        <form onSubmit={handleCreateToken} className="space-y-4">
          {createError && (
            <div role="alert" className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-300">
              {createError}
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="mcp-token-name" className="text-xs font-semibold text-muted-foreground">
              Anahtar Adı
            </label>
            <Input
              id="mcp-token-name"
              required
              placeholder="Örn: Evren Cursor, Claude Masaüstü"
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              className="text-xs"
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-muted-foreground">Yetki Kapsamları</div>
            <div className="space-y-2">
              {SCOPE_META.map((scope) => (
                <label
                  key={scope.id}
                  className="flex items-start gap-2.5 p-2.5 rounded-lg border border-border/60 bg-muted/20 cursor-pointer text-xs"
                >
                  <input
                    type="checkbox"
                    checked={tokenScopes.includes(scope.id)}
                    onChange={() => toggleTokenScope(scope.id)}
                    className="mt-0.5 h-4 w-4 rounded border-border text-primary cursor-pointer"
                  />
                  <div>
                    <div className="font-mono font-bold">{scope.label}</div>
                    <div className="text-[11px] text-muted-foreground">{scope.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="mcp-token-expiry" className="text-xs font-semibold text-muted-foreground">
              Geçerlilik Süresi
            </label>
            <Select
              id="mcp-token-expiry"
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
              className="text-xs"
            >
              <option value="30">30 Gün</option>
              <option value="90">90 Gün (Önerilen)</option>
              <option value="365">1 Yıl</option>
              <option value="never">Süresiz</option>
            </Select>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)}>
              İptal
            </Button>
            <Button type="submit" disabled={creating || !tokenName.trim()}>
              {creating ? 'Oluşturuluyor...' : 'Anahtarı Oluştur'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={!!tokenToRevoke}
        onClose={() => setTokenToRevoke(null)}
        onConfirm={handleRevokeToken}
        isLoading={revoking}
        title="MCP Anahtarını İptal Et"
        description={`"${tokenToRevoke?.name}" anahtarını kalıcı olarak iptal etmek istediğinize emin misiniz? Bu anahtarı kullanan ajanlar anında erişimi kaybeder.`}
        confirmLabel="Anahtarı İptal Et"
        variant="destructive"
      />
    </>
  )
}
