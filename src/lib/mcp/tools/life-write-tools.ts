import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { AgendaItemUpdate, Database, YearlyGoalUpdate } from '@/types/database'

type RoutineUpdate = Database['public']['Tables']['routines']['Update']
import { countWords } from '@/lib/journal-engine'
import { withMcpAudit } from '../audit'
import { getTodayIstanbulYmd } from '../finance-guardrails'
import { mcpErr, mcpOk, type McpAuthContext } from '../types'

function toSlug(input: string): string {
  const trMap: Record<string, string> = {
    ç: 'c',
    ğ: 'g',
    ı: 'i',
    ö: 'o',
    ş: 's',
    ü: 'u',
    Ç: 'c',
    Ğ: 'g',
    İ: 'i',
    Ö: 'o',
    Ş: 's',
    Ü: 'u',
  }
  const normalized = input
    .split('')
    .map((ch) => trMap[ch] ?? ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return normalized || `proje-${Date.now().toString(36)}`
}

export function registerLifeWriteTools(server: McpServer, ctx: McpAuthContext) {
  server.registerTool(
    'create_project',
    {
      title: 'Yeni Proje Oluştur',
      description: 'Proje portföyüne veya fikir havuzuna yeni bir kayıt ekler.',
      inputSchema: z.object({
        name: z.string().min(1).max(160),
        slug: z.string().min(1).max(100).optional(),
        summary: z.string().max(400).optional().describe('Projenin 1-2 cümlelik kısa özeti'),
        next_action: z.string().max(240).optional().describe('Projede atılacak bir sonraki somut adım'),
        description: z.string().max(20000).optional(),
        status: z.enum(['Fikir', 'Planlama', 'Geliştirmede', 'Canlı', 'Arşiv']).optional(),
        project_type: z.enum(['saas', 'workplace', 'client', 'internal']).optional(),
        repo_url: z.string().max(500).optional(),
        live_url: z.string().max(500).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'create_project', scope: 'write:life', input: args, entityType: 'project' },
        async () => {
          const baseSlug = args.slug ? toSlug(args.slug) : toSlug(args.name)
          const { data: existing } = await ctx.supabase
            .from('projects')
            .select('id')
            .eq('user_id', ctx.userId)
            .eq('slug', baseSlug)
            .maybeSingle()

          const finalSlug = existing ? `${baseSlug}-${Date.now().toString(36).slice(-4)}` : baseSlug

          const { data, error } = await ctx.supabase
            .from('projects')
            .insert({
              user_id: ctx.userId,
              name: args.name.trim(),
              slug: finalSlug,
              summary: args.summary?.trim() || null,
              next_action: args.next_action?.trim() || null,
              description: args.description ?? null,
              status: args.status ?? 'Planlama',
              project_type: args.project_type ?? 'saas',
              repo_url: args.repo_url ?? null,
              live_url: args.live_url ?? null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, project: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'update_project',
    {
      title: 'Projeyi Güncelle',
      description: 'Mevcut bir projenin veya fikrin durumunu, açıklamasını ya da bağlantılarını günceller.',
      inputSchema: z.object({
        id: z.string().uuid(),
        name: z.string().min(1).max(160).optional(),
        summary: z.string().max(400).nullable().optional().describe('Projenin 1-2 cümlelik kısa özeti'),
        next_action: z.string().max(240).nullable().optional().describe('Projede atılacak bir sonraki somut adım'),
        description: z.string().max(20000).nullable().optional(),
        status: z.enum(['Fikir', 'Planlama', 'Geliştirmede', 'Canlı', 'Arşiv']).optional(),
        project_type: z.enum(['saas', 'workplace', 'client', 'internal']).optional(),
        repo_url: z.string().max(500).nullable().optional(),
        live_url: z.string().max(500).nullable().optional(),
      }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'update_project', scope: 'write:life', input: args, entityType: 'project' },
        async () => {
          const { id, ...fields } = args
          const { data, error } = await ctx.supabase
            .from('projects')
            .update({
              ...fields,
              updated_at: new Date().toISOString(),
            })
            .eq('id', id)
            .eq('user_id', ctx.userId)
            .select()
            .maybeSingle()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          if (!data) return { result: mcpErr('Proje bulunamadı.'), errorMessage: 'Proje bulunamadı.' }
          return { result: mcpOk({ success: true, project: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'upsert_agenda_item',
    {
      title: 'Ajanda Görevi Ekle veya Güncelle',
      description: 'Yeni bir ajanda/odak görevi ekler veya id verilmişse durum, tarih, saat ve notunu günceller.',
      inputSchema: z.object({
        id: z.string().uuid().optional().describe('Varsa mevcut görevi günceller, yoksa yeni oluşturur'),
        title: z.string().min(1).max(240).optional(),
        plan_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        plan_time: z.string().max(10).nullable().optional(),
        project_id: z.string().uuid().nullable().optional(),
        status: z.enum(['planned', 'in_progress', 'completed', 'missed', 'cancelled']).optional(),
        timer_mode: z.enum(['stopwatch', 'pomodoro']).optional(),
        pomodoro_target_minutes: z.number().int().min(5).max(180).nullable().optional(),
        notes: z.string().max(5000).nullable().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_agenda_item', scope: 'write:life', input: args, entityType: 'agenda_item' },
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
            const updatePayload: AgendaItemUpdate = { updated_at: nowIso }
            if (args.title !== undefined) updatePayload.title = args.title.trim()
            if (args.plan_date !== undefined) updatePayload.plan_date = args.plan_date
            if (args.plan_time !== undefined) updatePayload.plan_time = args.plan_time
            if (args.project_id !== undefined) updatePayload.project_id = args.project_id
            if (args.status !== undefined) {
              updatePayload.status = args.status
              updatePayload.completed_at = args.status === 'completed' ? nowIso : null
            }
            if (args.timer_mode !== undefined) updatePayload.timer_mode = args.timer_mode
            if (args.pomodoro_target_minutes !== undefined) {
              updatePayload.pomodoro_target_minutes = args.pomodoro_target_minutes
            }
            if (args.notes !== undefined) updatePayload.notes = args.notes

            const { data, error } = await ctx.supabase
              .from('agenda_items')
              .update(updatePayload)
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Ajanda öğesi bulunamadı.'), errorMessage: 'Ajanda öğesi bulunamadı.' }
            return { result: mcpOk({ success: true, agenda_item: data }), entityId: data.id }
          }

          if (!args.title) {
            return { result: mcpErr('Yeni ajanda öğesi için title zorunludur.'), errorMessage: 'title zorunludur.' }
          }

          const { data, error } = await ctx.supabase
            .from('agenda_items')
            .insert({
              user_id: ctx.userId,
              title: args.title.trim(),
              plan_date: args.plan_date === undefined ? getTodayIstanbulYmd() : args.plan_date,
              plan_time: args.plan_time ?? null,
              project_id: args.project_id ?? null,
              status: args.status ?? 'planned',
              timer_mode: args.timer_mode ?? 'stopwatch',
              pomodoro_target_minutes: args.pomodoro_target_minutes ?? 25,
              notes: args.notes ?? null,
              completed_at: args.status === 'completed' ? nowIso : null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, agenda_item: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'upsert_routine',
    {
      title: 'Rutin Ekle veya Güncelle',
      description:
        'Yeni bir günlük/haftalık rutin oluşturur ya da id verilmişse mevcut rutini günceller veya pasife alır.',
      inputSchema: z.object({
        id: z.string().uuid().optional().describe('Varsa mevcut rutini günceller, yoksa yeni oluşturur'),
        title: z.string().min(1).max(160).optional(),
        icon: z.string().max(40).optional(),
        time_block: z.enum(['all_day', 'morning', 'afternoon', 'evening', 'night']).optional(),
        frequency: z.enum(['daily', 'weekdays', 'weekends', 'custom']).optional(),
        target_days: z
          .array(z.number().int().min(1).max(7))
          .max(7)
          .nullable()
          .optional()
          .describe('ISO gün numaraları (1=Pzt ... 7=Paz)'),
        target_duration_minutes: z.number().int().min(0).max(600).nullable().optional(),
        minimum_effective_dose: z.string().max(300).nullable().optional(),
        identity_persona: z.string().max(120).nullable().optional(),
        is_active: z.boolean().optional(),
        is_optional: z
          .boolean()
          .optional()
          .describe('İsteğe bağlı (bonus) rutin mi? true ise yapılmadığında günlük oranı düşürmez.'),
        order_index: z.number().int().min(0).max(1000).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_routine', scope: 'write:life', input: args, entityType: 'routine' },
        async () => {
          const nowIso = new Date().toISOString()

          if (args.id) {
            const updatePayload: RoutineUpdate = { updated_at: nowIso }
            if (args.title !== undefined) updatePayload.title = args.title.trim()
            if (args.icon !== undefined) updatePayload.icon = args.icon.trim() || 'sparkles'
            if (args.time_block !== undefined) updatePayload.time_block = args.time_block
            if (args.frequency !== undefined) updatePayload.frequency = args.frequency
            if (args.target_days !== undefined) updatePayload.target_days = args.target_days
            if (args.target_duration_minutes !== undefined) {
              updatePayload.target_duration_minutes = args.target_duration_minutes
            }
            if (args.minimum_effective_dose !== undefined) {
              updatePayload.minimum_effective_dose = args.minimum_effective_dose?.trim() || null
            }
            if (args.identity_persona !== undefined) {
              updatePayload.identity_persona = args.identity_persona?.trim() || null
            }
            if (args.is_active !== undefined) updatePayload.is_active = args.is_active
            if (args.is_optional !== undefined) updatePayload.is_optional = args.is_optional
            if (args.order_index !== undefined) updatePayload.order_index = args.order_index

            const { data, error } = await ctx.supabase
              .from('routines')
              .update(updatePayload)
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Rutin bulunamadı.'), errorMessage: 'Rutin bulunamadı.' }
            return { result: mcpOk({ success: true, routine: data }), entityId: data.id }
          }

          if (!args.title?.trim()) {
            return { result: mcpErr('Yeni rutin için title zorunludur.'), errorMessage: 'title zorunludur.' }
          }

          const freq = args.frequency ?? 'daily'
          const defaultTargetDays =
            freq === 'weekdays'
              ? [1, 2, 3, 4, 5]
              : freq === 'weekends'
                ? [6, 7]
                : [1, 2, 3, 4, 5, 6, 7]

          const { data, error } = await ctx.supabase
            .from('routines')
            .insert({
              user_id: ctx.userId,
              title: args.title.trim(),
              icon: args.icon?.trim() || 'sparkles',
              time_block: args.time_block ?? 'morning',
              frequency: freq,
              target_days: args.target_days === undefined ? defaultTargetDays : args.target_days,
              target_duration_minutes: args.target_duration_minutes ?? null,
              minimum_effective_dose: args.minimum_effective_dose?.trim() || null,
              identity_persona: args.identity_persona?.trim() || null,
              is_active: args.is_active ?? true,
              is_optional: args.is_optional ?? false,
              order_index: args.order_index ?? 0,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, routine: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'log_routine_status',
    {
      title: 'Rutin Durumunu İşaretle',
      description: 'Belirli bir gün için bir rutinin durumunu (completed, micro_dose, kintsugi_repaired, skipped, frozen) kaydeder.',
      inputSchema: z.object({
        routine_id: z.string().uuid(),
        log_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        status: z.enum(['completed', 'micro_dose', 'kintsugi_repaired', 'skipped', 'frozen']).optional(),
        duration_minutes: z.number().int().min(0).max(600).optional(),
        note: z.string().max(1000).optional(),
      }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'log_routine_status', scope: 'write:life', input: args, entityType: 'routine_log' },
        async () => {
          const { data: routine } = await ctx.supabase
            .from('routines')
            .select('id, title')
            .eq('id', args.routine_id)
            .eq('user_id', ctx.userId)
            .maybeSingle()

          if (!routine) {
            return { result: mcpErr('Rutin bulunamadı.'), errorMessage: 'Rutin bulunamadı.' }
          }

          const logDate = args.log_date || getTodayIstanbulYmd()
          const { data, error } = await ctx.supabase
            .from('routine_logs')
            .upsert(
              {
                user_id: ctx.userId,
                routine_id: args.routine_id,
                log_date: logDate,
                status: args.status ?? 'completed',
                duration_minutes: args.duration_minutes ?? 0,
                note: args.note ?? null,
                completed_at: new Date().toISOString(),
              },
              { onConflict: 'routine_id,log_date' }
            )
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, routine_title: routine.title, log: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'save_journal_entry',
    {
      title: 'Seyir Defteri Girdisi Kaydet',
      description: 'Yeni bir seyir defteri (günlük) kaydı oluşturur veya id verilirse mevcut kaydı günceller.',
      inputSchema: z.object({
        id: z.string().uuid().optional(),
        entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        title: z.string().min(1).max(200),
        content: z.string().min(1).max(50000),
        mood: z.enum(['high_energy', 'calm', 'low_energy', 'stormy', 'reflective']).optional(),
        template_type: z.enum(['freeform', 'stoic', 'gratitude_victory', 'weekly_retro']).optional(),
        tags: z.array(z.string().max(40)).max(20).optional(),
        weather_note: z.string().max(120).nullable().optional(),
        pinned: z.boolean().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'save_journal_entry', scope: 'write:life', input: args, entityType: 'journal_entry' },
        async () => {
          const wordCount = countWords(args.content)
          const nowIso = new Date().toISOString()

          if (args.id) {
            const { data, error } = await ctx.supabase
              .from('journal_entries')
              .update({
                title: args.title.trim(),
                content: args.content,
                entry_date: args.entry_date,
                mood: args.mood,
                template_type: args.template_type,
                tags: args.tags,
                weather_note: args.weather_note,
                pinned: args.pinned,
                word_count: wordCount,
                updated_at: nowIso,
              })
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Günlük kaydı bulunamadı.'), errorMessage: 'Günlük kaydı bulunamadı.' }
            return { result: mcpOk({ success: true, entry: data }), entityId: data.id }
          }

          const { data, error } = await ctx.supabase
            .from('journal_entries')
            .insert({
              user_id: ctx.userId,
              entry_date: args.entry_date || getTodayIstanbulYmd(),
              title: args.title.trim(),
              content: args.content,
              mood: args.mood ?? 'calm',
              template_type: args.template_type ?? 'freeform',
              tags: args.tags ?? [],
              weather_note: args.weather_note ?? null,
              pinned: args.pinned ?? false,
              word_count: wordCount,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, entry: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'upsert_yearly_goal',
    {
      title: 'Yıllık Hedef Ekle veya Güncelle',
      description:
        'Yıllık hedef ekler (tekil tikli hedef veya sayısal ölçütlü hedef) ya da id verilmişse mevcut hedefi günceller.',
      inputSchema: z.object({
        id: z.string().uuid().optional().describe('Varsa mevcut hedefi günceller, yoksa yeni oluşturur'),
        title: z.string().min(1).max(240).optional(),
        year: z.number().int().min(2020).max(2100).optional(),
        category: z.enum(['Finans', 'İş & Ürün', 'Sağlık', 'Kişisel', 'Öğrenme']).optional(),
        target_value: z
          .number()
          .positive()
          .optional()
          .describe('Tekil hedeflerde 1 bırakın; sayısal hedeflerde hedef değeri girin (ör. 800000)'),
        current_value: z.number().min(0).optional(),
        unit: z
          .string()
          .min(1)
          .max(40)
          .optional()
          .describe('Tekil hedeflerde Adet; sayısal hedeflerde ₺, USD, Kanal, Kitap vb.'),
        status: z.enum(['Aktif', 'Tamamlandı', 'Ertelendi']).optional(),
        project_id: z.string().uuid().nullable().optional(),
        note: z.string().max(2000).nullable().optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'upsert_yearly_goal', scope: 'write:life', input: args, entityType: 'yearly_goal' },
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
            const updatePayload: YearlyGoalUpdate = { updated_at: nowIso }
            if (args.title !== undefined) updatePayload.title = args.title.trim()
            if (args.year !== undefined) updatePayload.year = args.year
            if (args.category !== undefined) updatePayload.category = args.category
            if (args.target_value !== undefined) updatePayload.target_value = args.target_value
            if (args.current_value !== undefined) updatePayload.current_value = args.current_value
            if (args.unit !== undefined) updatePayload.unit = args.unit.trim() || 'Adet'
            if (args.status !== undefined) updatePayload.status = args.status
            if (args.project_id !== undefined) updatePayload.project_id = args.project_id
            if (args.note !== undefined) updatePayload.note = args.note

            const { data, error } = await ctx.supabase
              .from('yearly_goals')
              .update(updatePayload)
              .eq('id', args.id)
              .eq('user_id', ctx.userId)
              .select()
              .maybeSingle()

            if (error) return { result: mcpErr(error.message), errorMessage: error.message }
            if (!data) return { result: mcpErr('Yıllık hedef bulunamadı.'), errorMessage: 'Yıllık hedef bulunamadı.' }
            return { result: mcpOk({ success: true, goal: data }), entityId: data.id }
          }

          if (!args.title?.trim()) {
            return { result: mcpErr('Yeni yıllık hedef için title zorunludur.'), errorMessage: 'title zorunludur.' }
          }

          const defaultYear = Number(getTodayIstanbulYmd().slice(0, 4))
          const targetValue = args.target_value ?? 1
          const currentValue = args.current_value ?? 0
          const derivedStatus =
            args.status ?? (targetValue > 1 && currentValue >= targetValue ? 'Tamamlandı' : 'Aktif')

          const { data, error } = await ctx.supabase
            .from('yearly_goals')
            .insert({
              user_id: ctx.userId,
              title: args.title.trim(),
              year: args.year ?? defaultYear,
              category: args.category ?? 'İş & Ürün',
              quarter: 'Yıl Boyu',
              target_value: targetValue,
              current_value: currentValue,
              unit: args.unit?.trim() || 'Adet',
              status: derivedStatus,
              project_id: args.project_id ?? null,
              note: args.note ?? null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, goal: data }), entityId: data.id }
        }
      )
  )
}
