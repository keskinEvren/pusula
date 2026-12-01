import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { round2 } from '@/lib/finance-engine'
import {
  SPENDING_CATEGORIES,
  normalizeMerchantKey,
  type SpendingCategory,
} from '@/lib/spending-categories'
import type { Database } from '@/types/database'
import { withMcpAudit } from '../audit'
import {
  checkIdempotency,
  enrichMerchantAndGroup,
  getTodayIstanbulYmd,
  invokeAtomicRpc,
  resolveAccountOrCard,
  storeIdempotency,
  validateFinanceAmount,
  validateFinanceDate,
} from '../finance-guardrails'
import { mcpErr, mcpOk, type McpAuthContext } from '../types'

const AnalysisGroupSchema = z.enum(['Kişisel', 'İş', 'Finansman', 'Hariç'])
const EntityScopeSchema = z.enum(['personal', 'startup', 'shared'])
const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

type AccountUpdate = Database['public']['Tables']['accounts']['Update']
type IncomeUpdate = Database['public']['Tables']['incomes']['Update']
type InvestmentUpdate = Database['public']['Tables']['investments']['Update']
type CreditCardUpdate = Database['public']['Tables']['credit_cards']['Update']
type DebtUpdate = Database['public']['Tables']['debts']['Update']

export function registerFinanceTools(server: McpServer, ctx: McpAuthContext) {
  server.registerTool(
    'list_transactions',
    {
      title: 'Finansal Hareketleri Listele',
      description: 'Tarih aralığı, hesap, kart, işlem türü, grup veya işyeri filtresiyle finansal hareketleri listeler.',
      inputSchema: z.object({
        start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        account_id: z.string().uuid().optional(),
        card_id: z.string().uuid().optional(),
        type: z
          .enum([
            'Harcama',
            'Kart Ödemesi',
            'Gelir',
            'Tahsilat',
            'Finansman/Masraf',
            'İade',
            'Borç Ödemesi',
            'Nakit Avans',
            'Transfer',
          ])
          .optional(),
        analysis_group: AnalysisGroupSchema.optional(),
        project_id: z.string().uuid().optional(),
        query: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'list_transactions', scope: 'read', input: args, entityType: 'transaction' },
        async () => {
          let q = ctx.supabase
            .from('transactions')
            .select('id, date, type, description, merchant, amount, analysis_group, account_id, card_id, project_id, account_or_card, recurrence')
            .eq('user_id', ctx.userId)
            .order('date', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(args.limit || 40)

          if (args.start_date) q = q.gte('date', args.start_date)
          if (args.end_date) q = q.lte('date', args.end_date)
          if (args.account_id) q = q.eq('account_id', args.account_id)
          if (args.card_id) q = q.eq('card_id', args.card_id)
          if (args.project_id) q = q.eq('project_id', args.project_id)
          if (args.type) q = q.eq('type', args.type)
          if (args.analysis_group) q = q.eq('analysis_group', args.analysis_group)

          const { data, error } = await q
          if (error) return { result: mcpErr(error.message), errorMessage: error.message }

          const needle = args.query?.trim().toLocaleLowerCase('tr-TR')
          const transactions = (data || []).filter((t) =>
            needle ? `${t.description} ${t.merchant || ''}`.toLocaleLowerCase('tr-TR').includes(needle) : true
          )

          return { result: mcpOk({ count: transactions.length, transactions }) }
        }
      )
  )

  server.registerTool(
    'record_expense',
    {
      title: 'Harcama Kaydet (Atomik)',
      description:
        'Bir banka/nakit hesabından veya kredi kartından atomik harcama kaydeder ve bakiyeyi/kart borcunu günceller.',
      inputSchema: z.object({
        amount: z.number().positive(),
        description: z.string().min(1).max(240),
        date: z.string().optional().describe('YYYY-AA-GG (varsayılan bugün)'),
        account_id: z.string().uuid().optional(),
        account_name: z.string().optional(),
        card_id: z.string().uuid().optional(),
        card_name: z.string().optional(),
        merchant: z.string().max(120).optional(),
        analysis_group: AnalysisGroupSchema.optional(),
        project_id: z.string().uuid().optional().describe('Harcamanın ilişkili olduğu proje/startup ID'),
        idempotency_key: z.string().max(128).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'record_expense', scope: 'write:finance', input: args, entityType: 'transaction' },
        async () => {
          const cached = await checkIdempotency(ctx, args.idempotency_key, 'record_expense')
          if (cached) return { result: mcpOk(cached) }

          const amountCheck = validateFinanceAmount(ctx, args.amount)
          if (!amountCheck.ok) return { result: mcpErr(amountCheck.error), errorMessage: amountCheck.error }

          const dateCheck = validateFinanceDate(args.date || getTodayIstanbulYmd())
          if (!dateCheck.ok) return { result: mcpErr(dateCheck.error), errorMessage: dateCheck.error }

          const target = await resolveAccountOrCard(ctx, {
            accountId: args.account_id,
            cardId: args.card_id,
            accountName: args.account_name,
            cardName: args.card_name,
          })
          if (!target.ok) return { result: mcpErr(target.error), errorMessage: target.error }

          const enriched = await enrichMerchantAndGroup(
            ctx,
            args.description,
            args.merchant,
            args.analysis_group
          )

          const rpcRes = await invokeAtomicRpc(ctx, 'fn_record_expense_atomic', {
            date: dateCheck.date,
            amount: amountCheck.amount,
            description: args.description.trim(),
            analysis_group: enriched.analysisGroup,
            merchant: enriched.merchant,
            account_id: target.accountId,
            card_id: target.cardId,
            project_id: args.project_id ?? null,
          })

          if (!rpcRes.success) {
            const msg = rpcRes.error || 'Harcama kaydedilemedi.'
            return { result: mcpErr(msg), errorMessage: msg }
          }

          const payload = {
            ...rpcRes,
            resolved_target: target.resolvedLabel,
            amount: amountCheck.amount,
            date: dateCheck.date,
            analysis_group: enriched.analysisGroup,
            merchant: enriched.merchant,
          }
          await storeIdempotency(ctx, args.idempotency_key, 'record_expense', payload)

          return {
            result: mcpOk(payload),
            entityId: typeof rpcRes.transaction_id === 'string' ? rpcRes.transaction_id : null,
          }
        }
      )
  )

  server.registerTool(
    'record_income',
    {
      title: 'Gelir Kaydet (Atomik)',
      description: 'Belirtilen banka veya nakit hesabına atomik gelir kaydeder ve hesap bakiyesini artırır.',
      inputSchema: z.object({
        amount: z.number().positive(),
        description: z.string().min(1).max(240),
        date: z.string().optional(),
        account_id: z.string().uuid().optional(),
        account_name: z.string().optional(),
        merchant: z.string().max(120).optional(),
        analysis_group: AnalysisGroupSchema.optional(),
        project_id: z.string().uuid().optional().describe('Gelirin ilişkili olduğu proje/startup ID'),
        idempotency_key: z.string().max(128).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'record_income', scope: 'write:finance', input: args, entityType: 'transaction' },
        async () => {
          const cached = await checkIdempotency(ctx, args.idempotency_key, 'record_income')
          if (cached) return { result: mcpOk(cached) }

          const amountCheck = validateFinanceAmount(ctx, args.amount)
          if (!amountCheck.ok) return { result: mcpErr(amountCheck.error), errorMessage: amountCheck.error }

          const dateCheck = validateFinanceDate(args.date || getTodayIstanbulYmd())
          if (!dateCheck.ok) return { result: mcpErr(dateCheck.error), errorMessage: dateCheck.error }

          const target = await resolveAccountOrCard(ctx, {
            accountId: args.account_id,
            accountName: args.account_name,
            allowCard: false,
          })
          if (!target.ok) return { result: mcpErr(target.error), errorMessage: target.error }

          const enriched = await enrichMerchantAndGroup(
            ctx,
            args.description,
            args.merchant,
            args.analysis_group
          )

          const rpcRes = await invokeAtomicRpc(ctx, 'fn_record_income_atomic', {
            date: dateCheck.date,
            amount: amountCheck.amount,
            description: args.description.trim(),
            analysis_group: enriched.analysisGroup,
            merchant: enriched.merchant,
            account_id: target.accountId,
            project_id: args.project_id ?? null,
          })

          if (!rpcRes.success) {
            const msg = rpcRes.error || 'Gelir kaydedilemedi.'
            return { result: mcpErr(msg), errorMessage: msg }
          }

          const payload = {
            ...rpcRes,
            resolved_account: target.resolvedLabel,
            amount: amountCheck.amount,
            date: dateCheck.date,
          }
          await storeIdempotency(ctx, args.idempotency_key, 'record_income', payload)

          return {
            result: mcpOk(payload),
            entityId: typeof rpcRes.transaction_id === 'string' ? rpcRes.transaction_id : null,
          }
        }
      )
  )

  server.registerTool(
    'record_payment',
    {
      title: 'Kart Ödemesi, Borç Ödemesi veya Tahsilat Kaydet (Atomik)',
      description: 'Kredi kartı ödemesi, borç ödemesi veya alacak tahsilatı kaydeder.',
      inputSchema: z.object({
        type: z.enum(['Kart Ödemesi', 'Borç Ödemesi', 'Tahsilat']),
        target_id: z.string().uuid().describe('Kart Ödemesi için credit_cards.id, diğerleri için debts.id'),
        amount: z.number().positive(),
        description: z.string().min(1).max(240),
        date: z.string().optional(),
        account_id: z.string().uuid().nullable().optional().describe('Ödeme/tahsilat bir banka hesabından geçmiyorsa null bırakılabilir'),
        account_name: z.string().optional(),
        idempotency_key: z.string().max(128).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'record_payment', scope: 'write:finance', input: args, entityType: 'payment' },
        async () => {
          const cached = await checkIdempotency(ctx, args.idempotency_key, 'record_payment')
          if (cached) return { result: mcpOk(cached) }

          const amountCheck = validateFinanceAmount(ctx, args.amount)
          if (!amountCheck.ok) return { result: mcpErr(amountCheck.error), errorMessage: amountCheck.error }

          const dateCheck = validateFinanceDate(args.date || getTodayIstanbulYmd())
          if (!dateCheck.ok) return { result: mcpErr(dateCheck.error), errorMessage: dateCheck.error }

          let resolvedAccountId: string | null = null
          if (args.account_id || args.account_name) {
            const acc = await resolveAccountOrCard(ctx, {
              accountId: args.account_id ?? undefined,
              accountName: args.account_name,
              allowCard: false,
            })
            if (!acc.ok) return { result: mcpErr(acc.error), errorMessage: acc.error }
            resolvedAccountId = acc.accountId
          }

          const rpcRes = await invokeAtomicRpc(ctx, 'fn_record_payment_atomic', {
            date: dateCheck.date,
            amount: amountCheck.amount,
            description: args.description.trim(),
            type: args.type,
            account_id: resolvedAccountId,
            target_id: args.target_id,
          })

          if (!rpcRes.success) {
            const msg = rpcRes.error || 'Ödeme kaydedilemedi.'
            return { result: mcpErr(msg), errorMessage: msg }
          }

          const payload = { ...rpcRes, type: args.type, amount: amountCheck.amount, date: dateCheck.date }
          await storeIdempotency(ctx, args.idempotency_key, 'record_payment', payload)

          return {
            result: mcpOk(payload),
            entityId: typeof rpcRes.transaction_id === 'string' ? rpcRes.transaction_id : args.target_id,
          }
        }
      )
  )

  server.registerTool(
    'record_transfer',
    {
      title: 'Hesaplar Arası Transfer Kaydet (Atomik)',
      description: 'Kullanıcının iki hesabı arasında atomik para transferi kaydeder.',
      inputSchema: z.object({
        source_account_id: z.string().uuid().optional(),
        source_account_name: z.string().optional(),
        target_account_id: z.string().uuid().optional(),
        target_account_name: z.string().optional(),
        amount: z.number().positive(),
        description: z.string().min(1).max(240).optional(),
        date: z.string().optional(),
        idempotency_key: z.string().max(128).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'record_transfer', scope: 'write:finance', input: args, entityType: 'transfer' },
        async () => {
          const cached = await checkIdempotency(ctx, args.idempotency_key, 'record_transfer')
          if (cached) return { result: mcpOk(cached) }

          const amountCheck = validateFinanceAmount(ctx, args.amount)
          if (!amountCheck.ok) return { result: mcpErr(amountCheck.error), errorMessage: amountCheck.error }

          const dateCheck = validateFinanceDate(args.date || getTodayIstanbulYmd())
          if (!dateCheck.ok) return { result: mcpErr(dateCheck.error), errorMessage: dateCheck.error }

          const src = await resolveAccountOrCard(ctx, {
            accountId: args.source_account_id,
            accountName: args.source_account_name,
            allowCard: false,
          })
          if (!src.ok) return { result: mcpErr(`Kaynak hesap hatası: ${src.error}`), errorMessage: src.error }

          const dst = await resolveAccountOrCard(ctx, {
            accountId: args.target_account_id,
            accountName: args.target_account_name,
            allowCard: false,
          })
          if (!dst.ok) return { result: mcpErr(`Hedef hesap hatası: ${dst.error}`), errorMessage: dst.error }

          const rpcRes = await invokeAtomicRpc(ctx, 'fn_record_transfer_atomic', {
            date: dateCheck.date,
            amount: amountCheck.amount,
            description: args.description?.trim() || `${src.resolvedLabel} → ${dst.resolvedLabel}`,
            source_account_id: src.accountId,
            target_account_id: dst.accountId,
          })

          if (!rpcRes.success) {
            const msg = rpcRes.error || 'Transfer kaydedilemedi.'
            return { result: mcpErr(msg), errorMessage: msg }
          }

          const payload = {
            ...rpcRes,
            source: src.resolvedLabel,
            target: dst.resolvedLabel,
            amount: amountCheck.amount,
            date: dateCheck.date,
          }
          await storeIdempotency(ctx, args.idempotency_key, 'record_transfer', payload)

          return {
            result: mcpOk(payload),
            entityId: typeof rpcRes.transaction_id === 'string' ? rpcRes.transaction_id : null,
          }
        }
      )
  )

  server.registerTool(
    'upsert_subscription',
    {
      title: 'Abonelik Ekle veya Güncelle',
      description: 'Yeni abonelik tanımlar veya id verilmişse mevcut aboneliğin tutar, karar ve durumunu günceller (silmez).',
      inputSchema: z.object({
        id: z.string().uuid().optional(),
        service: z.string().min(1).max(140).optional(),
        group_type: z.enum(['Kişisel', 'İş']).optional(),
        model: z.string().max(60).optional(),
        amount: z.number().min(0).optional(),
        currency: z.string().max(10).optional(),
        period: z.string().max(40).optional(),
        end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        decision: z.enum(['Devam', 'İptal Et', 'Kararsız']).optional(),
        payment_method: z.string().max(120).nullable().optional(),
        status: z.enum(['Aktif', 'İptal', 'Donduruldu']).optional(),
        strategic_tag: z.enum(['Vazgeçilmez', 'Esnek', 'Tek Seferlik', 'İptal']).nullable().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_subscription', scope: 'write:finance', input: args, entityType: 'subscription' },
        async () => {
          if (args.amount !== undefined && args.amount > ctx.settings.maxSingleTxAmount) {
            const msg = `Abonelik tutarı tekil işlem limitini (${ctx.settings.maxSingleTxAmount} TL) aşıyor.`
            return { result: mcpErr(msg), errorMessage: msg }
          }

          if (args.id) {
            const { id, ...fields } = args
            const { data, error } = await ctx.supabase
              .from('subscriptions')
              .update({
                ...fields,
                updated_at: new Date().toISOString(),
              })
              .eq('id', id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Abonelik bulunamadı.'), errorMessage: 'Abonelik bulunamadı.' }
            return { result: mcpOk({ success: true, subscription: data }), entityId: data.id }
          }

          if (!args.service) {
            return { result: mcpErr('Yeni abonelik için service adı zorunludur.'), errorMessage: 'service zorunludur.' }
          }

          const { data, error } = await ctx.supabase
            .from('subscriptions')
            .insert({
              user_id: ctx.userId,
              service: args.service.trim(),
              group_type: args.group_type ?? 'İş',
              model: args.model ?? 'Tekrarlayan',
              amount: args.amount ?? 0,
              currency: args.currency ?? 'TRY',
              period: args.period ?? 'Aylık',
              end_date: args.end_date ?? null,
              decision: args.decision ?? 'Devam',
              payment_method: args.payment_method ?? null,
              status: args.status ?? 'Aktif',
              strategic_tag: args.strategic_tag ?? null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, subscription: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'create_debt',
    {
      title: 'Borç veya Alacak Oluştur',
      description: 'İsteğe bağlı para birimi ve taksit planıyla borç veya alacak kaydı oluşturur.',
      annotations: { destructiveHint: false },
      inputSchema: z.object({
        type: z.enum(['Borç', 'Alacak']),
        person_or_entity: z.string().min(1).max(160),
        category: z.string().min(1).max(80).optional(),
        description: z.string().max(500).nullable().optional(),
        entity_scope: z.enum(['personal', 'startup', 'shared']).optional(),
        currency: z.enum(['TRY', 'USD', 'EUR', 'GRAM_ALTIN', 'CEYREK_ALTIN']).optional(),
        principal: z.number().positive().optional(),
        past_payments: z.number().min(0).optional(),
        installments: z.array(z.object({
          installment_no: z.number().int().positive().optional(),
          due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          amount: z.number().positive(),
          status: z.enum(['Bekliyor', 'Ödendi']).optional(),
          paid_at: z.string().nullable().optional(),
          note: z.string().max(300).nullable().optional(),
        })).optional(),
        idempotency_key: z.string().max(128).optional(),
      }),
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'create_debt', scope: 'write:finance', input: args, entityType: 'debt' },
        async () => {
          const cached = await checkIdempotency(ctx, args.idempotency_key, 'create_debt')
          if (cached) return { result: mcpOk(cached) }

          const installments = args.installments ?? []
          if (args.principal === undefined && installments.length === 0) {
            return { result: mcpErr('Taksit planı yoksa ana para (principal) zorunludur.') }
          }

          const currency = args.currency ?? 'TRY'
          const principal = round2(args.principal ?? installments.reduce((sum, inst) => sum + inst.amount, 0))
          if (!Number.isFinite(principal) || principal <= 0) {
            return { result: mcpErr('Ana para sıfırdan büyük geçerli bir tutar olmalıdır.') }
          }
          if (currency === 'TRY') {
            const amountCheck = validateFinanceAmount(ctx, principal)
            if (!amountCheck.ok) return { result: mcpErr(amountCheck.error) }
          }

          const pastPayments = round2(args.past_payments ?? installments.reduce(
            (sum, inst) => sum + (inst.status === 'Ödendi' ? inst.amount : 0), 0
          ))
          if (!Number.isFinite(pastPayments) || pastPayments < 0) {
            return { result: mcpErr('Geçmiş ödemeler sıfır veya daha büyük geçerli bir tutar olmalıdır.') }
          }

          const remaining = round2(Math.max(0, principal - pastPayments))
          const totals = {
            principal,
            past_payments: pastPayments,
            remaining,
            status: remaining <= 0 ? 'Kapatıldı' : 'Açık',
          } as const
          const { data: createdDebt, error } = await ctx.supabase
            .from('debts')
            .insert({
              user_id: ctx.userId,
              type: args.type,
              person_or_entity: args.person_or_entity.trim(),
              category: (args.category ?? 'Genel').trim(),
              description: args.description ?? null,
              entity_scope: args.entity_scope ?? 'personal',
              currency,
              ...totals,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message) }

          let debt = createdDebt
          let insertedInstallments: Database['public']['Tables']['debt_installments']['Row'][] = []
          if (installments.length > 0) {
            const rows = installments.map((inst, idx) => ({
              debt_id: createdDebt.id,
              user_id: ctx.userId,
              installment_no: inst.installment_no ?? idx + 1,
              due_date: inst.due_date,
              amount: round2(inst.amount),
              status: inst.status ?? 'Bekliyor',
              paid_at: inst.status === 'Ödendi' ? (inst.paid_at ?? new Date().toISOString()) : null,
              note: inst.note ?? null,
            }))
            const rollback = async (message: string) => {
              const { error: rollbackError } = await ctx.supabase
                .from('debts').delete().eq('id', createdDebt.id).eq('user_id', ctx.userId)
              return rollbackError
                ? { result: mcpErr(`${message} Borç kaydı geri alınamadı: ${rollbackError.message}`), entityId: createdDebt.id }
                : { result: mcpErr(message) }
            }

            const { data, error: installmentError } = await ctx.supabase
              .from('debt_installments').insert(rows).select()
            if (installmentError) return rollback(installmentError.message)
            insertedInstallments = data

            // The installment trigger recomputes totals from the stored schedule.
            const { data: updatedDebt, error: updateError } = await ctx.supabase
              .from('debts').update(totals).eq('id', createdDebt.id).eq('user_id', ctx.userId).select().single()
            if (updateError) return rollback(updateError.message)
            debt = updatedDebt
          }

          const payload = { success: true, debt, installments: insertedInstallments }
          await storeIdempotency(ctx, args.idempotency_key, 'create_debt', payload)
          return { result: mcpOk(payload), entityId: debt.id }
        }
      )
  )

  server.registerTool(
    'delete_debt',
    {
      title: 'Borç veya Alacak Sil',
      description: 'Bir borç veya alacak kaydını bağlı taksitleriyle birlikte siler.',
      annotations: { destructiveHint: true },
      inputSchema: z.object({ id: z.string().uuid() }),
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'delete_debt', scope: 'write:finance', input: args, entityType: 'debt' },
        async () => {
          const { data: existing, error } = await ctx.supabase
            .from('debts').select().eq('id', args.id).eq('user_id', ctx.userId).maybeSingle()
          if (error) return { result: mcpErr(error.message) }
          if (!existing) return { result: mcpErr('Borç/alacak kaydı bulunamadı.') }

          const { error: installmentError } = await ctx.supabase
            .from('debt_installments').delete().eq('debt_id', args.id).eq('user_id', ctx.userId)
          if (installmentError) return { result: mcpErr(installmentError.message), entityId: args.id }

          const { error: deleteError } = await ctx.supabase
            .from('debts').delete().eq('id', args.id).eq('user_id', ctx.userId)
          if (deleteError) return { result: mcpErr(deleteError.message), entityId: args.id }

          return { result: mcpOk({ success: true, deleted_id: args.id, deleted_debt: existing }), entityId: args.id }
        }
      )
  )

  server.registerTool(
    'record_entity_payment_fifo',
    {
      title: 'Kuruma Toplu Ödeme / Tahsilat (FIFO)',
      description:
        'Aynı kişi veya kurum altındaki açık TRY alacaklara ya da borçlara, en eski kayıttan başlayarak (FIFO) tek seferde atomik ödeme veya tahsilat uygular.',
      inputSchema: z.object({
        person_or_entity: z.string().min(1).max(160),
        type: z.enum(['Tahsilat', 'Borç Ödemesi']),
        amount: z.number().positive(),
        description: z.string().min(1).max(240),
        date: z.string().optional(),
        account_id: z.string().uuid().nullable().optional().describe('Banka hesabına işlenmeyecekse null bırakılabilir'),
        account_name: z.string().optional(),
        entity_scope: z.enum(['personal', 'startup', 'shared']).nullable().optional(),
        idempotency_key: z.string().max(128).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'record_entity_payment_fifo', scope: 'write:finance', input: args, entityType: 'debt' },
        async () => {
          const cached = await checkIdempotency(ctx, args.idempotency_key, 'record_entity_payment_fifo')
          if (cached) return { result: mcpOk(cached) }

          const amountCheck = validateFinanceAmount(ctx, args.amount)
          if (!amountCheck.ok) return { result: mcpErr(amountCheck.error), errorMessage: amountCheck.error }

          const dateCheck = validateFinanceDate(args.date || getTodayIstanbulYmd())
          if (!dateCheck.ok) return { result: mcpErr(dateCheck.error), errorMessage: dateCheck.error }

          let resolvedAccountId: string | null = null
          if (args.account_id || args.account_name) {
            const acc = await resolveAccountOrCard(ctx, {
              accountId: args.account_id ?? undefined,
              accountName: args.account_name,
              allowCard: false,
            })
            if (!acc.ok) return { result: mcpErr(acc.error), errorMessage: acc.error }
            resolvedAccountId = acc.accountId
          }

          const rpcRes = await invokeAtomicRpc(ctx, 'fn_record_entity_fifo_payment_atomic', {
            date: dateCheck.date,
            amount: amountCheck.amount,
            description: args.description.trim(),
            type: args.type,
            person_or_entity: args.person_or_entity.trim(),
            account_id: resolvedAccountId,
            entity_scope: args.entity_scope ?? null,
          })

          if (!rpcRes.success) {
            const msg = rpcRes.error || 'Kurum bazlı toplu ödeme/tahsilat kaydedilemedi.'
            return { result: mcpErr(msg), errorMessage: msg }
          }

          const payload = {
            ...rpcRes,
            person_or_entity: args.person_or_entity.trim(),
            type: args.type,
            amount: amountCheck.amount,
            date: dateCheck.date,
          }
          await storeIdempotency(ctx, args.idempotency_key, 'record_entity_payment_fifo', payload)

          return {
            result: mcpOk(payload),
            entityId: typeof rpcRes.transaction_id === 'string' ? rpcRes.transaction_id : null,
          }
        }
      )
  )

  server.registerTool(
    'apply_merchant_category_rule',
    {
      title: 'İşyeri Kategori Kuralı Kaydet ve Uygula',
      description:
        'Bir işyeri deseni için kalıcı harcama kategorisi kuralı kaydeder ve eşleşen geçmiş hareketleri günceller.',
      annotations: { destructiveHint: false },
      inputSchema: z.object({
        raw_pattern: z.string().min(2).max(160),
        merchant_name: z.string().min(1).max(160).optional(),
        category: z.enum(SPENDING_CATEGORIES),
        default_group: z.enum(['Kişisel', 'İş', 'Finansman']).optional(),
        apply_to_existing: z.boolean().optional(),
      }),
    },
    async (args) =>
      withMcpAudit(
        ctx,
        {
          toolName: 'apply_merchant_category_rule',
          scope: 'write:finance',
          input: args,
          entityType: 'merchant_mapping',
        },
        async () => {
          const patternUpper = args.raw_pattern.trim().toLocaleUpperCase('tr-TR')
          const merchantName = (args.merchant_name || args.raw_pattern).trim()
          const defaultGroup = args.default_group || 'Kişisel'
          const category: SpendingCategory = args.category

          const { data: existingList, error: listErr } = await ctx.supabase
            .from('merchant_mappings')
            .select('*')
            .eq('user_id', ctx.userId)

          if (listErr) {
            return { result: mcpErr(listErr.message), errorMessage: listErr.message }
          }

          const existing = (existingList || []).find(
            (m) => (m.raw_pattern || '').trim().toLocaleUpperCase('tr-TR') === patternUpper
          )

          let savedRuleId: string | null = null
          if (existing) {
            const { data: upd, error: updErr } = await ctx.supabase
              .from('merchant_mappings')
              .update({
                merchant_name: merchantName,
                default_group: defaultGroup,
                default_category: category,
              })
              .eq('id', existing.id)
              .eq('user_id', ctx.userId)
              .select('id')
              .single()
            if (updErr) return { result: mcpErr(updErr.message), errorMessage: updErr.message }
            savedRuleId = upd.id
          } else {
            const { data: ins, error: insErr } = await ctx.supabase
              .from('merchant_mappings')
              .insert({
                user_id: ctx.userId,
                raw_pattern: patternUpper,
                merchant_name: merchantName,
                default_group: defaultGroup,
                default_category: category,
              })
              .select('id')
              .single()
            if (insErr) return { result: mcpErr(insErr.message), errorMessage: insErr.message }
            savedRuleId = ins.id
          }

          let updatedTransactionsCount = 0
          if (args.apply_to_existing !== false) {
            const { data: txs, error: txErr } = await ctx.supabase
              .from('transactions')
              .select('id, description, merchant, type, analysis_group')
              .eq('user_id', ctx.userId)
              .limit(3000)

            if (txErr) return { result: mcpErr(txErr.message), errorMessage: txErr.message }

            const matchingIds = (txs || [])
              .filter((t) => {
                if (t.type === 'Transfer' || t.type === 'Kart Ödemesi' || t.analysis_group === 'Hariç') {
                  return false
                }
                const descUpper = (t.description || '').toLocaleUpperCase('tr-TR')
                const merchUpper = (t.merchant || '').toLocaleUpperCase('tr-TR')
                const normKey = normalizeMerchantKey(t.description, t.merchant)
                return (
                  descUpper.includes(patternUpper) ||
                  merchUpper.includes(patternUpper) ||
                  normKey.includes(patternUpper)
                )
              })
              .map((t) => t.id)

            for (let i = 0; i < matchingIds.length; i += 200) {
              const chunk = matchingIds.slice(i, i + 200)
              const { error: patchErr } = await ctx.supabase
                .from('transactions')
                .update({
                  category,
                  ...(args.merchant_name ? { merchant: merchantName } : {}),
                })
                .in('id', chunk)
                .eq('user_id', ctx.userId)
              if (patchErr) return { result: mcpErr(patchErr.message), errorMessage: patchErr.message }
              updatedTransactionsCount += chunk.length
            }
          }

          return {
            result: mcpOk({
              success: true,
              rule_id: savedRuleId,
              raw_pattern: patternUpper,
              merchant_name: merchantName,
              category,
              updated_transactions_count: updatedTransactionsCount,
            }),
            entityId: savedRuleId,
          }
        }
      )
  )

  server.registerTool(
    'upsert_account',
    {
      title: 'Hesap Ekle veya Güncelle',
      description:
        'Yeni banka/nakit hesabı oluşturur veya id verilmişse mevcut hesabın bakiye, kapsam, tür ve notunu manuel günceller.',
      inputSchema: z.object({
        id: z.string().uuid().optional(),
        name: z.string().min(1).max(140).optional(),
        type: z.string().min(1).max(60).optional(),
        entity_scope: EntityScopeSchema.optional(),
        balance: z.number().optional(),
        balance_as_of: IsoDateSchema.nullable().optional(),
        note: z.string().max(500).nullable().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_account', scope: 'write:finance', input: args, entityType: 'account' },
        async () => {
          const nowIso = new Date().toISOString()

          if (args.id) {
            const updatePayload: AccountUpdate = { updated_at: nowIso }
            if (args.name !== undefined) updatePayload.name = args.name.trim()
            if (args.type !== undefined) updatePayload.type = args.type.trim() || 'vadesiz'
            if (args.entity_scope !== undefined) updatePayload.entity_scope = args.entity_scope
            if (args.balance !== undefined) {
              updatePayload.balance = round2(args.balance)
              if (args.balance_as_of === undefined) {
                updatePayload.balance_as_of = getTodayIstanbulYmd()
              }
            }
            if (args.balance_as_of !== undefined) updatePayload.balance_as_of = args.balance_as_of
            if (args.note !== undefined) updatePayload.note = args.note?.trim() || null

            const { data, error } = await ctx.supabase
              .from('accounts')
              .update(updatePayload)
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Hesap bulunamadı.'), errorMessage: 'Hesap bulunamadı.' }
            return { result: mcpOk({ success: true, account: data }), entityId: data.id }
          }

          if (!args.name?.trim()) {
            return { result: mcpErr('Yeni hesap için name zorunludur.'), errorMessage: 'name zorunludur.' }
          }

          const { data, error } = await ctx.supabase
            .from('accounts')
            .insert({
              user_id: ctx.userId,
              name: args.name.trim(),
              type: args.type?.trim() || 'vadesiz',
              entity_scope: args.entity_scope ?? 'personal',
              balance: round2(args.balance ?? 0),
              balance_as_of: args.balance_as_of === undefined ? getTodayIstanbulYmd() : args.balance_as_of,
              note: args.note?.trim() || null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, account: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'upsert_income',
    {
      title: 'Düzenli Gelir Tanımı Ekle veya Güncelle',
      description:
        'Aylık veya periyodik gelir tanımı (maaş, ek mesai, yan gelir vb.) oluşturur ya da id verilmişse günceller.',
      inputSchema: z.object({
        id: z.string().uuid().optional(),
        title: z.string().min(1).max(160).optional(),
        category: z.string().min(1).max(80).optional(),
        income_type: z.enum(['Sabit', 'Değişken']).optional(),
        entity_scope: EntityScopeSchema.optional(),
        project_id: z.string().uuid().nullable().optional(),
        amount: z.number().min(0).optional(),
        currency: z.string().min(1).max(10).optional(),
        period: z.string().min(1).max(40).optional(),
        payday: z.number().int().min(1).max(31).nullable().optional(),
        status: z.enum(['Aktif', 'Pasif']).optional(),
        note: z.string().max(500).nullable().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_income', scope: 'write:finance', input: args, entityType: 'income' },
        async () => {
          if (args.project_id) {
            const { data: project } = await ctx.supabase
              .from('projects')
              .select('id')
              .eq('id', args.project_id)
              .eq('user_id', ctx.userId)
              .maybeSingle()
            if (!project) {
              return { result: mcpErr('Belirtilen proje bulunamadı.'), errorMessage: 'Belirtilen proje bulunamadı.' }
            }
          }

          const nowIso = new Date().toISOString()

          if (args.id) {
            const updatePayload: IncomeUpdate = { updated_at: nowIso }
            if (args.title !== undefined) updatePayload.title = args.title.trim()
            if (args.category !== undefined) updatePayload.category = args.category.trim() || 'Maaş & Ücret'
            if (args.income_type !== undefined) updatePayload.income_type = args.income_type
            if (args.entity_scope !== undefined) updatePayload.entity_scope = args.entity_scope
            if (args.project_id !== undefined) updatePayload.project_id = args.project_id
            if (args.amount !== undefined) updatePayload.amount = round2(args.amount)
            if (args.currency !== undefined) updatePayload.currency = args.currency.trim() || 'TRY'
            if (args.period !== undefined) updatePayload.period = args.period.trim() || 'Aylık'
            if (args.payday !== undefined) updatePayload.payday = args.payday
            if (args.status !== undefined) updatePayload.status = args.status
            if (args.note !== undefined) updatePayload.note = args.note?.trim() || null

            const { data, error } = await ctx.supabase
              .from('incomes')
              .update(updatePayload)
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Gelir tanımı bulunamadı.'), errorMessage: 'Gelir tanımı bulunamadı.' }
            return { result: mcpOk({ success: true, income: data }), entityId: data.id }
          }

          if (!args.title?.trim()) {
            return { result: mcpErr('Yeni gelir tanımı için title zorunludur.'), errorMessage: 'title zorunludur.' }
          }

          const { data, error } = await ctx.supabase
            .from('incomes')
            .insert({
              user_id: ctx.userId,
              title: args.title.trim(),
              category: args.category?.trim() || 'Maaş & Ücret',
              income_type: args.income_type ?? 'Sabit',
              entity_scope: args.entity_scope ?? 'personal',
              project_id: args.project_id ?? null,
              amount: round2(args.amount ?? 0),
              currency: args.currency?.trim() || 'TRY',
              period: args.period?.trim() || 'Aylık',
              payday: args.payday ?? null,
              status: args.status ?? 'Aktif',
              note: args.note?.trim() || null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, income: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'upsert_investment',
    {
      title: 'Yatırım Varlığı Ekle veya Güncelle',
      description:
        'Altın, döviz, fon, hisse veya kripto yatırım varlığı ekler ya da id verilmişse miktar, maliyet ve güncel fiyatı günceller.',
      inputSchema: z.object({
        id: z.string().uuid().optional(),
        name: z.string().min(1).max(160).optional(),
        symbol: z.string().max(30).nullable().optional(),
        category: z.string().min(1).max(80).optional(),
        entity_scope: EntityScopeSchema.optional(),
        institution: z.string().max(120).nullable().optional(),
        quantity: z.number().min(0).optional(),
        unit_cost: z.number().min(0).optional(),
        current_price: z.number().min(0).optional(),
        currency: z.string().min(1).max(10).optional(),
        note: z.string().max(500).nullable().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_investment', scope: 'write:finance', input: args, entityType: 'investment' },
        async () => {
          const nowIso = new Date().toISOString()

          if (args.id) {
            const updatePayload: InvestmentUpdate = { updated_at: nowIso }
            if (args.name !== undefined) updatePayload.name = args.name.trim()
            if (args.symbol !== undefined) updatePayload.symbol = args.symbol?.trim() || null
            if (args.category !== undefined) updatePayload.category = args.category.trim()
            if (args.entity_scope !== undefined) updatePayload.entity_scope = args.entity_scope
            if (args.institution !== undefined) updatePayload.institution = args.institution?.trim() || null
            if (args.quantity !== undefined) updatePayload.quantity = args.quantity
            if (args.unit_cost !== undefined) updatePayload.unit_cost = args.unit_cost
            if (args.current_price !== undefined) {
              updatePayload.current_price = args.current_price
              updatePayload.last_price_updated_at = nowIso
            }
            if (args.currency !== undefined) updatePayload.currency = args.currency.trim() || 'TRY'
            if (args.note !== undefined) updatePayload.note = args.note?.trim() || null

            const { data, error } = await ctx.supabase
              .from('investments')
              .update(updatePayload)
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Yatırım varlığı bulunamadı.'), errorMessage: 'Yatırım varlığı bulunamadı.' }
            return { result: mcpOk({ success: true, investment: data }), entityId: data.id }
          }

          if (!args.name?.trim() || !args.category?.trim()) {
            return {
              result: mcpErr('Yeni yatırım varlığı için name ve category zorunludur.'),
              errorMessage: 'name ve category zorunludur.',
            }
          }

          const unitCost = args.unit_cost ?? 0
          const currentPrice = args.current_price ?? unitCost

          const { data, error } = await ctx.supabase
            .from('investments')
            .insert({
              user_id: ctx.userId,
              name: args.name.trim(),
              symbol: args.symbol?.trim() || null,
              category: args.category.trim(),
              entity_scope: args.entity_scope ?? 'personal',
              institution: args.institution?.trim() || null,
              quantity: args.quantity ?? 0,
              unit_cost: unitCost,
              current_price: currentPrice,
              currency: args.currency?.trim() || 'TRY',
              last_price_updated_at: args.current_price !== undefined ? nowIso : null,
              note: args.note?.trim() || null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, investment: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'upsert_credit_card',
    {
      title: 'Kredi Kartı Ekle veya Güncelle',
      description:
        'Yeni kredi kartı ekler veya id verilmişse kartın güncel borç, ekstre borcu, asgari ödeme, tarih ve notunu manuel günceller.',
      inputSchema: z.object({
        id: z.string().uuid().optional(),
        bank: z.string().min(1).max(100).optional(),
        card_name: z.string().min(1).max(120).optional(),
        last_four: z.string().max(4).nullable().optional(),
        entity_scope: EntityScopeSchema.optional(),
        current_debt: z.number().min(0).optional(),
        statement_debt: z.number().min(0).optional(),
        minimum_payment: z.number().min(0).optional(),
        interest_fees: z.number().min(0).optional(),
        statement_date: IsoDateSchema.nullable().optional(),
        due_date: IsoDateSchema.nullable().optional(),
        status_note: z.string().max(500).nullable().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_credit_card', scope: 'write:finance', input: args, entityType: 'credit_card' },
        async () => {
          const nowIso = new Date().toISOString()

          if (args.id) {
            const updatePayload: CreditCardUpdate = { updated_at: nowIso }
            if (args.bank !== undefined) updatePayload.bank = args.bank.trim()
            if (args.card_name !== undefined) updatePayload.card_name = args.card_name.trim()
            if (args.last_four !== undefined) updatePayload.last_four = args.last_four?.trim() || null
            if (args.entity_scope !== undefined) updatePayload.entity_scope = args.entity_scope
            if (args.current_debt !== undefined) updatePayload.current_debt = round2(args.current_debt)
            if (args.statement_debt !== undefined) updatePayload.statement_debt = round2(args.statement_debt)
            if (args.minimum_payment !== undefined) updatePayload.minimum_payment = round2(args.minimum_payment)
            if (args.interest_fees !== undefined) updatePayload.interest_fees = round2(args.interest_fees)
            if (args.statement_date !== undefined) updatePayload.statement_date = args.statement_date
            if (args.due_date !== undefined) updatePayload.due_date = args.due_date
            if (args.status_note !== undefined) updatePayload.status_note = args.status_note?.trim() || null

            const { data, error } = await ctx.supabase
              .from('credit_cards')
              .update(updatePayload)
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Kredi kartı bulunamadı.'), errorMessage: 'Kredi kartı bulunamadı.' }
            return { result: mcpOk({ success: true, credit_card: data }), entityId: data.id }
          }

          if (!args.bank?.trim() || !args.card_name?.trim()) {
            return {
              result: mcpErr('Yeni kredi kartı için bank ve card_name zorunludur.'),
              errorMessage: 'bank ve card_name zorunludur.',
            }
          }

          const { data, error } = await ctx.supabase
            .from('credit_cards')
            .insert({
              user_id: ctx.userId,
              bank: args.bank.trim(),
              card_name: args.card_name.trim(),
              last_four: args.last_four?.trim() || null,
              entity_scope: args.entity_scope ?? 'personal',
              current_debt: round2(args.current_debt ?? 0),
              statement_debt: round2(args.statement_debt ?? 0),
              minimum_payment: round2(args.minimum_payment ?? 0),
              interest_fees: round2(args.interest_fees ?? 0),
              statement_date: args.statement_date ?? null,
              due_date: args.due_date ?? null,
              status_note: args.status_note?.trim() || null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, credit_card: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'update_debt',
    {
      title: 'Borç veya Alacak Güncelle',
      description:
        'Mevcut bir borç veya alacak kaydının kurum adı, kategori, kapsam, açıklama, tutar veya durumunu silmeden günceller.',
      inputSchema: z.object({
        id: z.string().uuid(),
        person_or_entity: z.string().min(1).max(160).optional(),
        category: z.string().min(1).max(80).optional(),
        entity_scope: EntityScopeSchema.optional(),
        description: z.string().max(500).nullable().optional(),
        status: z.enum(['Açık', 'Kapatıldı']).optional(),
        principal: z.number().positive().optional(),
        past_payments: z.number().min(0).optional(),
        remaining: z.number().min(0).optional(),
      }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'update_debt', scope: 'write:finance', input: args, entityType: 'debt' },
        async () => {
          const { data: existing, error: fetchError } = await ctx.supabase
            .from('debts')
            .select('*')
            .eq('id', args.id)
            .eq('user_id', ctx.userId)
            .maybeSingle()

          if (fetchError) return { result: mcpErr(fetchError.message), errorMessage: fetchError.message }
          if (!existing) {
            return { result: mcpErr('Borç veya alacak kaydı bulunamadı.'), errorMessage: 'Borç veya alacak kaydı bulunamadı.' }
          }

          const nextPrincipal = args.principal !== undefined ? round2(args.principal) : Number(existing.principal)
          const nextPast = args.past_payments !== undefined ? round2(args.past_payments) : Number(existing.past_payments)

          let nextRemaining = Number(existing.remaining)
          if (args.remaining !== undefined) {
            nextRemaining = round2(args.remaining)
          } else if (args.principal !== undefined || args.past_payments !== undefined) {
            nextRemaining = Math.max(0, round2(nextPrincipal - nextPast))
          }

          const updatePayload: DebtUpdate = { updated_at: new Date().toISOString() }
          if (args.person_or_entity !== undefined) updatePayload.person_or_entity = args.person_or_entity.trim()
          if (args.category !== undefined) updatePayload.category = args.category.trim() || 'Genel'
          if (args.entity_scope !== undefined) updatePayload.entity_scope = args.entity_scope
          if (args.description !== undefined) updatePayload.description = args.description?.trim() || null
          if (args.principal !== undefined) updatePayload.principal = nextPrincipal
          if (args.past_payments !== undefined) updatePayload.past_payments = nextPast
          if (args.remaining !== undefined || args.principal !== undefined || args.past_payments !== undefined) {
            updatePayload.remaining = nextRemaining
          }

          if (args.status !== undefined) {
            updatePayload.status = args.status
          } else if (nextRemaining === 0 && (args.remaining !== undefined || args.principal !== undefined || args.past_payments !== undefined)) {
            updatePayload.status = 'Kapatıldı'
          }

          const { data, error } = await ctx.supabase
            .from('debts')
            .update(updatePayload)
            .eq('id', args.id)
            .eq('user_id', ctx.userId)
            .select()
            .maybeSingle()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          if (!data) {
            return { result: mcpErr('Borç veya alacak kaydı güncellenemedi.'), errorMessage: 'Kayıt güncellenemedi.' }
          }
          return { result: mcpOk({ success: true, debt: data }), entityId: data.id }
        }
      )
  )
}
