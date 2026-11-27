'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import {
  Building2,
  Plus,
  Wallet,
  TrendingUp,
  Edit,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { formatCurrency } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Modal } from '@/components/ui/modal'
import { PageHeader } from '@/components/layout/page-header'
import { FinanceHubTabs } from '@/components/layout/finance-hub-tabs'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/lib/toast-context'
import {
  matchesEntityScope,
  round2,
  type EntityScope,
  type EntityScopeFilter,
} from '@/lib/finance-engine'
import {
  ENTITY_SCOPE_OPTIONS,
  EntityScopeBadge,
  EntityScopeFilterControl,
} from '@/components/ui/entity-scope-badge'
import type { Account } from '@/types/database'

type AccountType = 'vadesiz' | 'vadeli' | 'doviz' | 'kasa' | 'diger'

function formatAccountType(type: string): string {
  switch (type) {
    case 'vadesiz':
      return 'Vadesiz Hesap'
    case 'vadeli':
      return 'Vadeli / Katılım'
    case 'doviz':
      return 'Döviz / Altın'
    case 'kasa':
      return 'Nakit Kasa'
    default:
      return type ? `${type} hesabı` : 'Hesap'
  }
}

export default function AccountsPage() {
  const { toast } = useToast()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)

  // Add / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingAccount, setEditingAccount] = useState<Account | null>(null)
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('vadesiz')
  const [entityScope, setEntityScope] = useState<EntityScope>('personal')
  const [scopeFilter, setScopeFilter] = useState<EntityScopeFilter>('all')
  const [balance, setBalance] = useState('')
  const [saving, setSaving] = useState(false)

  const [deleteTargetAccount, setDeleteTargetAccount] = useState<Account | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  useEffect(() => {
    loadData()

    const handleTxCreated = () => {
      loadData()
    }
    window.addEventListener('pusula:transaction-created', handleTxCreated)
    return () => {
      window.removeEventListener('pusula:transaction-created', handleTxCreated)
    }
  }, [])

  async function loadData() {
    setLoading(true)
    const supabase = createClient()
    const { data: accs, error: accountError } = await supabase
      .from('accounts')
      .select('*')
      .order('created_at', { ascending: true })

    if (accountError) toast.error('Hesap verileri yüklenemedi. Lütfen tekrar deneyin.')

    if (accs) setAccounts(accs)
    setLoading(false)
  }

  const handleOpenAddModal = () => {
    setEditingAccount(null)
    setName('')
    setType('vadesiz')
    setEntityScope(scopeFilter === 'startup' || scopeFilter === 'shared' ? scopeFilter : 'personal')
    setBalance('')
    setIsModalOpen(true)
  }

  const handleOpenEditModal = (acc: Account) => {
    setEditingAccount(acc)
    setName(acc.name)
    setType((acc.type === 'vadesiz' || acc.type === 'vadeli' || acc.type === 'doviz' || acc.type === 'kasa' ? acc.type : 'diger') as AccountType)
    setEntityScope(acc.entity_scope || 'personal')
    setBalance(acc.balance.toString())
    setIsModalOpen(true)
  }

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (!user) {
        toast.error('Oturum bilgisi bulunamadı.')
        return
      }

      const numericBalance = parseFloat(balance.replace(',', '.')) || 0

      const accountPayload = {
        name,
        type,
        entity_scope: entityScope,
        balance: numericBalance,
      }

      if (editingAccount) {
        const { error } = await supabase
          .from('accounts')
          .update(accountPayload)
          .eq('id', editingAccount.id)

        if (error) throw error
        toast.success('Hesap başarıyla güncellendi.')
      } else {
        const { error } = await supabase.from('accounts').insert({
          user_id: user.id,
          ...accountPayload,
        })

        if (error) throw error
        toast.success('Hesap başarıyla eklendi.')
      }

      setIsModalOpen(false)
      loadData()
    } catch (err: any) {
      toast.error(err?.message || 'Hesap kaydedilirken bir hata oluştu.')
    } finally {
      setSaving(false)
    }
  }

  const confirmDeleteAccount = async () => {
    if (!deleteTargetAccount) return
    setIsDeleting(true)
    try {
      const supabase = createClient()
      const { error } = await supabase.from('accounts').delete().eq('id', deleteTargetAccount.id)
      if (error) throw error
      toast.success('Hesap silindi.')
      setDeleteTargetAccount(null)
      loadData()
    } catch (err: any) {
      toast.error(err?.message || 'Hesap silinirken bir hata oluştu.')
    } finally {
      setIsDeleting(false)
    }
  }

  const filteredAccounts = useMemo(
    () => accounts.filter((acc) => matchesEntityScope(acc.entity_scope, scopeFilter)),
    [accounts, scopeFilter]
  )

  const summary = useMemo(() => {
    let totalCash = 0
    let liquidCash = 0
    let savingsCash = 0

    for (const acc of filteredAccounts) {
      const bal = round2(Number(acc.balance || 0))
      totalCash = round2(totalCash + bal)
      const accType = (acc.type || '').toLowerCase()
      if (accType === 'vadesiz' || accType === 'kasa' || accType === 'nakit') {
        liquidCash = round2(liquidCash + bal)
      }
      if (accType === 'vadeli' || accType === 'doviz') {
        savingsCash = round2(savingsCash + bal)
      }
    }

    return { totalCash, liquidCash, savingsCash }
  }, [filteredAccounts])

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-16 rounded-xl bg-card/60 border border-border/40" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-card/60 border border-border/40" />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-card/60 border border-border/40" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <FinanceHubTabs group="assets" />
      <PageHeader
        title="Banka Hesapları & Kasalar"
        description="Vadesiz banka hesaplarınızı, vadeli/katılım hesaplarınızı, döviz/altın ve nakit kasalarınızı yönetin."
        actions={
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <Link href="/import?mode=bank_account" className="w-full sm:w-auto">
              <Button variant="outline" className="w-full sm:w-auto gap-2">
                <UploadCloud className="h-4 w-4" />
                <span>Hesap Özeti İçe Aktar</span>
              </Button>
            </Link>
            <Button onClick={handleOpenAddModal} className="w-full sm:w-auto gap-2 shadow-md">
              <Plus className="h-4 w-4" />
              Hesap / Kasa Ekle
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <EntityScopeFilterControl value={scopeFilter} onChange={setScopeFilter} />
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Toplam Nakit & Mevduat
            </CardTitle>
            <Wallet className="h-4 w-4 text-success" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-foreground">
              {formatCurrency(summary.totalCash)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {filteredAccounts.length} aktif hesap ve kasa üzerinden
            </p>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Vadesiz & Anlık Likit
            </CardTitle>
            <Building2 className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-foreground">
              {formatCurrency(summary.liquidCash)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Vadesiz banka hesapları ve nakit kasalar
            </p>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Vadeli, Katılım & Döviz
            </CardTitle>
            <TrendingUp className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-foreground">
              {formatCurrency(summary.savingsCash)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Vadeli / katılım ve döviz kasaları
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Accounts Grid */}
      <div>
        <h2 className="text-lg font-bold text-foreground mb-4">Hesaplarınız</h2>
        {filteredAccounts.length === 0 ? (
          <div className="p-8 text-center rounded-xl border border-border/60 bg-card">
            <Building2 className="h-8 w-8 text-muted-foreground/60 mx-auto mb-2" />
            <p className="text-sm font-semibold text-foreground">
              {accounts.length === 0 ? 'Henüz hesap veya kasa bulunmuyor' : 'Bu kapsamda hesap bulunmuyor'}
            </p>
            <p className="text-xs text-muted-foreground mt-1 mb-4">
              Vadesiz banka hesaplarınızı, vadeli/katılım hesaplarınızı ve nakit kasalarınızı ekleyerek başlayın.
            </p>
            <Button onClick={handleOpenAddModal} size="sm" className="gap-2">
              <Plus className="h-4 w-4" /> Hesap / Kasa Ekle
            </Button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredAccounts.map((acc) => (
              <Card
                key={acc.id}
                className="border-border bg-card shadow-sm hover:border-primary/50 transition-all flex flex-col justify-between"
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                          acc.type === 'vadeli'
                            ? 'bg-amber-500/10 text-amber-500'
                            : acc.type === 'kasa'
                            ? 'bg-emerald-500/10 text-emerald-500'
                            : 'bg-primary/10 text-primary'
                        }`}
                      >
                        {acc.type === 'vadeli' ? (
                          <TrendingUp className="h-5 w-5" />
                        ) : acc.type === 'kasa' ? (
                          <Wallet className="h-5 w-5" />
                        ) : (
                          <Building2 className="h-5 w-5" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <CardTitle className="text-base font-semibold leading-tight">{acc.name}</CardTitle>
                          <EntityScopeBadge scope={acc.entity_scope} />
                        </div>
                        <CardDescription className="text-xs">
                          {formatAccountType(acc.type)}
                        </CardDescription>
                      </div>
                    </div>

                    <Badge
                      variant={acc.balance > 0 ? 'success' : acc.balance < 0 ? 'destructive' : 'outline'}
                      className="text-xs shrink-0"
                    >
                      {acc.balance > 0 ? 'Aktif' : acc.balance < 0 ? 'KMH' : '0,00 TL'}
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="pt-0 space-y-3 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-2xl font-bold font-mono text-foreground">
                      {formatCurrency(acc.balance)}
                    </div>
                    {acc.balance_as_of && (
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Son ekstre bakiyesi: {acc.balance_as_of}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-end gap-2 border-t border-border pt-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleOpenEditModal(acc)}
                      className="h-9 px-3 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <Edit className="h-3.5 w-3.5 mr-1.5" />
                      Düzenle
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleteTargetAccount(acc)}
                      className="h-9 px-3 text-xs text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                      Sil
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Hesap Ekle / Düzenle Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingAccount ? 'Hesabı Düzenle' : 'Yeni Hesap / Kasa Ekle'}
        description="Vadesiz, vadeli/katılım veya nakit kasa hesabınızı tanımlayın."
      >
        <form onSubmit={handleSaveAccount} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <label htmlFor="account-name-input" className="text-xs font-semibold text-foreground cursor-pointer">
              Hesap / Banka Adı
            </label>
            <Input
              id="account-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Örn: Vakıf Katılım Vadesiz, Ziraat Bankası"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="account-type-select" className="text-xs font-semibold text-foreground cursor-pointer">
                Hesap Türü
              </label>
              <Select
                id="account-type-select"
                value={type}
                onChange={(e) => setType(e.target.value as AccountType)}
              >
                <option value="vadesiz">Vadesiz TL</option>
                <option value="vadeli">Vadeli / Katılım</option>
                <option value="doviz">Döviz / Altın</option>
                <option value="kasa">Fiziki Nakit Kasa</option>
                <option value="diger">Diğer</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="account-balance-input" className="text-xs font-semibold text-foreground cursor-pointer">
                Mevcut Bakiye (₺)
              </label>
              <Input
                id="account-balance-input"
                type="number"
                step="0.01"
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                placeholder="0.00"
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="account-scope-select" className="text-xs font-semibold text-foreground cursor-pointer">
              Kapsam (Kişisel / Startup / Ortak)
            </label>
            <Select
              id="account-scope-select"
              value={entityScope}
              onChange={(e) => setEntityScope(e.target.value as EntityScope)}
            >
              {ENTITY_SCOPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
              İptal
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Kaydediliyor...' : 'Kaydet'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Ortak Onay Dialog'u */}
      <ConfirmDialog
        isOpen={Boolean(deleteTargetAccount)}
        onClose={() => setDeleteTargetAccount(null)}
        onConfirm={confirmDeleteAccount}
        title="Hesabı Sil"
        description={
          deleteTargetAccount
            ? `"${deleteTargetAccount.name}" hesabını kalıcı olarak silmek istediğinizden emin misiniz?`
            : ''
        }
        confirmLabel="Hesabı Sil"
        variant="destructive"
        isLoading={isDeleting}
      />
    </div>
  )
}
