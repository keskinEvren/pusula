'use client'

import { useEffect, useState } from 'react'
import { Activity, Link2Off, Loader2, RefreshCw, Shield } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/select'
import { useToast } from '@/lib/toast-context'

interface AuditLogRow {
  id: string
  auth_method: 'pat' | 'oauth'
  tool_name: string
  scope_used: string
  status: 'success' | 'error' | 'denied'
  entity_type: string | null
  entity_id: string | null
  error_message: string | null
  duration_ms: number
  created_at: string
}

interface OAuthGrantItem {
  client: {
    id: string
    name: string
  }
  scopes: string[]
  granted_at: string
}

export function McpAuditAndGrants() {
  const { toast } = useToast()
  const [logs, setLogs] = useState<AuditLogRow[]>([])
  const [loadingLogs, setLoadingLogs] = useState(true)
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'denied' | 'error'>('all')

  const [grants, setGrants] = useState<OAuthGrantItem[]>([])
  const [grantsUnavailable, setGrantsUnavailable] = useState(false)
  const [loadingGrants, setLoadingGrants] = useState(true)
  const [revokingClientId, setRevokingClientId] = useState<string | null>(null)

  useEffect(() => {
    loadLogs(statusFilter)
  }, [statusFilter])

  useEffect(() => {
    loadOAuthGrants()
  }, [])

  async function loadLogs(filter: typeof statusFilter) {
    setLoadingLogs(true)
    try {
      const qs = filter === 'all' ? '?limit=30' : `?limit=30&status=${filter}`
      const res = await fetch(`/api/mcp/audit${qs}`)
      if (res.ok) {
        const d = await res.json()
        setLogs(d.logs || [])
      }
    } catch (err) {
      console.error('Error loading MCP audit logs:', err)
    } finally {
      setLoadingLogs(false)
    }
  }

  async function loadOAuthGrants() {
    setLoadingGrants(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase.auth.oauth.listGrants()
      if (error) {
        setGrantsUnavailable(true)
      } else {
        setGrants((data || []) as OAuthGrantItem[])
        setGrantsUnavailable(false)
      }
    } catch {
      setGrantsUnavailable(true)
    } finally {
      setLoadingGrants(false)
    }
  }

  const handleRevokeGrant = async (clientId: string, clientName: string) => {
    setRevokingClientId(clientId)
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.oauth.revokeGrant({ clientId })
      if (error) {
        toast.error(error.message || 'OAuth izni iptal edilemedi.')
        return
      }
      setGrants((prev) => prev.filter((g) => g.client.id !== clientId))
      toast.success(`"${clientName}" uygulamasının OAuth erişimi iptal edildi.`)
    } catch {
      toast.error('Bağlantı hatası.')
    } finally {
      setRevokingClientId(null)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Bağlı OAuth 2.1 İstemcileri */}
      <Card className="border-border/60 bg-card/60 shadow-sm">
        <CardHeader className="p-4 border-b border-border/40">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <span>Bağlı OAuth 2.1 Uygulamaları</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Tarayıcı onayıyla bağlanan ajan istemcileri.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 space-y-3">
          {loadingGrants ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Kontrol ediliyor...</span>
            </div>
          ) : grantsUnavailable ? (
            <div className="p-3 rounded-xl border border-dashed border-border text-[11px] text-muted-foreground leading-relaxed">
              Supabase OAuth 2.1 Server henüz proje panelinde aktif değil veya bağlı OAuth uygulaması bulunmuyor.
              PAT anahtarlarını yukarıdan hemen kullanabilirsiniz.
            </div>
          ) : grants.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
              Henüz OAuth 2.1 ile yetkilendirilmiş uygulama yok.
            </div>
          ) : (
            <div className="space-y-2">
              {grants.map((g) => (
                <div
                  key={g.client.id}
                  className="p-3 rounded-xl border border-border/60 bg-muted/20 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="space-y-1">
                    <div className="font-semibold">{g.client.name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      Onay: {new Date(g.granted_at).toLocaleDateString('tr-TR')}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={revokingClientId === g.client.id}
                    onClick={() => handleRevokeGrant(g.client.id, g.client.name)}
                    className="h-7 text-[11px] text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 gap-1"
                  >
                    <Link2Off className="h-3.5 w-3.5" />
                    <span>Kaldır</span>
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Agent İşlem Geçmişi (Audit Log) */}
      <Card className="lg:col-span-2 border-border/60 bg-card/60 shadow-sm overflow-hidden">
        <CardHeader className="p-4 border-b border-border/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" />
              <span>Agent İşlem Geçmişi (Audit Log)</span>
            </CardTitle>
            <CardDescription className="text-xs">
              MCP üzerinden yapılan son okuma, yazma ve engellenen erişim denemeleri.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="h-8 text-xs w-32"
              aria-label="Audit log durum filtresi"
            >
              <option value="all">Tümü</option>
              <option value="success">Başarılı</option>
              <option value="denied">Reddedildi</option>
              <option value="error">Hata</option>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => loadLogs(statusFilter)}
              disabled={loadingLogs}
              className="h-8 text-xs gap-1"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
              <span>Yenile</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loadingLogs ? (
            <div className="p-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>İşlem geçmişi yükleniyor...</span>
            </div>
          ) : logs.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              Henüz kaydedilmiş MCP ajan işlemi bulunmuyor.
            </div>
          ) : (
            <div className="divide-y divide-border/40 max-h-96 overflow-y-auto">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-muted/20"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <code className="font-mono font-semibold text-foreground">{log.tool_name}</code>
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {log.scope_used}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {log.auth_method}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={
                          log.status === 'success'
                            ? 'border-emerald-500/40 text-emerald-400 text-[10px]'
                            : log.status === 'denied'
                              ? 'border-amber-500/40 text-amber-400 text-[10px]'
                              : 'border-rose-500/40 text-rose-400 text-[10px]'
                        }
                      >
                        {log.status === 'success' ? 'Başarılı' : log.status === 'denied' ? 'Reddedildi' : 'Hata'}
                      </Badge>
                    </div>
                    {log.error_message && (
                      <div className="text-[11px] text-rose-400">{log.error_message}</div>
                    )}
                    {!log.error_message && log.entity_type && (
                      <div className="text-[11px] text-muted-foreground">
                        Hedef: {log.entity_type} {log.entity_id ? `(${log.entity_id.slice(0, 8)}...)` : ''}
                      </div>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground shrink-0 text-right">
                    <div>{new Date(log.created_at).toLocaleString('tr-TR')}</div>
                    <div className="font-mono">{log.duration_ms} ms</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
