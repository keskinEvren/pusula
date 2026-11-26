import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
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
    'record_entity_payment_fifo',
    {
      title: 'Kuruma Toplu Ödeme / Tahsilat (FIFO)',
      description:
        'Aynı kişi veya kurum altındaki açık alacaklara ya da borçlara, en eski kayıttan başlayarak (FIFO) tek seferde atomik ödeme veya tahsilat uygular.',
      inputSchema: z.object({
        person_or_entity: z.string().min(1).max(160),
        type: z.enum(['Tahsilat', 'Borç Ödemesi']),
        amount: z.number().positive(),
        description: z.string().min(1).max(240),
        date: z.string().optional(),
        account_id: z.string().uuid().nullable().optional().describe('Banka hesabına işlenmeyecekse null bırakılabilir'),
        account_name: z.string().optional(),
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
}
