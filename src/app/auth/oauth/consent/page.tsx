'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Bot,
  CheckCircle2,
  Compass,
  ExternalLink,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  read: 'Finans özetleri, projeler, fikirler, ajanda, rutinler ve günlük kayıtlarını okuma',
  'write:life': 'Fikir, proje, ajanda görevi, rutin durumu ve günlük girdisi oluşturma/güncelleme',
  'write:finance': 'Atomik RPC üzerinden harcama, gelir, ödeme, transfer ve abonelik işleme',
}

export default function OAuthConsentPage() {
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null)
  const [oauthCeiling, setOauthCeiling] = useState<string[]>(['read', 'write:life'])

  useEffect(() => {
    let active = true
    async function load() {
      const params = new URLSearchParams(window.location.search)
      const authorizationId = params.get('authorization_id')

      if (!authorizationId) {
        if (active) {
          setError('Eksik authorization_id parametresi. İsteği MCP istemcinizden yeniden başlatın.')
          setLoading(false)
        }
        return
      }

      try {
        const supabase = createClient()
        const [authRes, settingsRes] = await Promise.all([
          supabase.auth.oauth.getAuthorizationDetails(authorizationId),
          fetch('/api/mcp/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ])

        if (!active) return

        if (settingsRes?.settings?.oauth_scopes) {
          setOauthCeiling(settingsRes.settings.oauth_scopes)
        }

        if (authRes.error || !authRes.data) {
          setError(authRes.error?.message || 'Yetkilendirme detayları alınamadı.')
          setLoading(false)
          return
        }

        if (!('authorization_id' in authRes.data)) {
          window.location.href = authRes.data.redirect_url
          return
        }

        setDetails(authRes.data)
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : 'OAuth yetkilendirme ekranı yüklenemedi.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    load()
    return () => {
      active = false
    }
  }, [])

  const handleDecision = async (decision: 'approve' | 'deny') => {
    if (!details) return
    setSubmitting(decision)
    setError(null)
    try {
      const supabase = createClient()
      const res =
        decision === 'approve'
          ? await supabase.auth.oauth.approveAuthorization(details.authorization_id, {
              skipBrowserRedirect: true,
            })
          : await supabase.auth.oauth.denyAuthorization(details.authorization_id, {
              skipBrowserRedirect: true,
            })

      if (res.error || !res.data?.redirect_url) {
        setError(res.error?.message || 'Yetkilendirme yanıtı işlenemedi.')
        setSubmitting(null)
        return
      }

      window.location.href = res.data.redirect_url
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.')
      setSubmitting(null)
    }
  }

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
      <div className="w-full max-w-lg space-y-4">
        <div className="flex items-center justify-center gap-2 text-primary font-bold text-lg">
          <Compass className="h-5 w-5" />
          <span>Pusula MCP Yetkilendirmesi</span>
        </div>

        <Card className="border-border/70 bg-card shadow-lg">
          <CardHeader className="border-b border-border/50 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
                <Bot className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base">
                  {details ? `${details.client.name} erişim istiyor` : 'OAuth 2.1 İzin Onayı'}
                </CardTitle>
                <CardDescription className="text-xs">
                  {details?.user?.email
                    ? `${details.user.email} hesabınız adına Pusula MCP sunucusuna bağlantı`
                    : 'Harici MCP istemcisi bağlantı doğrulaması'}
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-5 space-y-4">
            {loading && (
              <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <span>Yetkilendirme isteği doğrulanıyor...</span>
              </div>
            )}

            {!loading && error && (
              <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-300 space-y-2">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>Yetkilendirme Hatası</span>
                </div>
                <p>{error}</p>
                <Link href="/settings" className="inline-flex items-center gap-1 text-primary hover:underline">
                  Ayarlar sayfasına dön
                </Link>
              </div>
            )}

            {!loading && details && (
              <>
                <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">İstemci Uygulama</span>
                    <span className="font-semibold text-foreground">{details.client.name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground shrink-0">Dönüş Adresi</span>
                    <span className="font-mono text-[11px] truncate text-foreground/80">
                      {details.redirect_uri}
                    </span>
                  </div>
                  {details.client.uri && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Web Sitesi</span>
                      <a
                        href={details.client.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline truncate"
                      >
                        {details.client.uri}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-foreground">
                    Bu Bağlantıya Verilecek Pusula Yetkileri (Ayarlar Tavanınız)
                  </div>
                  <div className="space-y-1.5">
                    {oauthCeiling.map((scope) => (
                      <div
                        key={scope}
                        className="flex items-start gap-2.5 p-2.5 rounded-lg border border-border/50 bg-background/60 text-xs"
                      >
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {scope}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-1">
                            {SCOPE_DESCRIPTIONS[scope] || scope}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 flex items-start gap-2.5 text-xs">
                  <Lock className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-muted-foreground leading-relaxed">
                    <span className="font-semibold text-emerald-300">Şifre Kasası İzolasyonu: </span>
                    <code>credentials</code> tablonuzdaki şifreler ve yıkıcı silme işlemleri hiçbir MCP ajanına açılmaz.
                    İsterseniz{' '}
                    <Link href="/settings" className="text-primary hover:underline">
                      Ayarlar → MCP
                    </Link>{' '}
                    üzerinden yetki tavanını değiştirebilir veya erişimi tek tıkla iptal edebilirsiniz.
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border/50">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleDecision('deny')}
                    disabled={submitting !== null}
                    className="gap-1.5 text-xs"
                  >
                    {submitting === 'deny' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-rose-400" />
                    )}
                    Reddet
                  </Button>
                  <Button
                    type="button"
                    onClick={() => handleDecision('approve')}
                    disabled={submitting !== null}
                    className="gap-1.5 text-xs"
                  >
                    {submitting === 'approve' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    Erişime İzin Ver
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
