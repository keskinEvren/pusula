import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { AgendaItemUpdate } from '@/types/database'
import { countWords } from '@/lib/journal-engine'
import { withMcpAudit } from '../audit'
import { getTodayIstanbulYmd, invokeAtomicRpc } from '../finance-guardrails'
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
    'create_idea',
    {
      title: 'Yeni Fikir Ekle',
      description: 'Fikir havuzuna yeni bir fikir kaydı ekler.',
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        description: z.string().max(10000).optional(),
        status: z.enum(['inbox', 'maybe', 'decided', 'killed']).optional(),
        score: z.number().int().min(1).max(10).optional(),
        tags: z.array(z.string().max(40)).max(20).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'create_idea', scope: 'write:life', input: args, entityType: 'idea' },
        async () => {
          const { data, error } = await ctx.supabase
            .from('ideas')
            .insert({
              user_id: ctx.userId,
              title: args.title.trim(),
              description: args.description ?? null,
              status: args.status ?? 'inbox',
              score: args.score ?? null,
              tags: args.tags ?? null,
            })
            .select()
            .single()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          return { result: mcpOk({ success: true, idea: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'update_idea',
    {
      title: 'Fikri Güncelle',
      description: 'Mevcut bir fikrin başlık, açıklama, durum, puan veya etiketlerini günceller (silmez).',
      inputSchema: z.object({
        id: z.string().uuid(),
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(10000).nullable().optional(),
        status: z.enum(['inbox', 'maybe', 'decided', 'killed']).optional(),
        score: z.number().int().min(1).max(10).nullable().optional(),
        tags: z.array(z.string().max(40)).max(20).nullable().optional(),
      }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'update_idea', scope: 'write:life', input: args, entityType: 'idea' },
        async () => {
          const { id, ...fields } = args
          const { data, error } = await ctx.supabase
            .from('ideas')
            .update({
              ...fields,
              updated_at: new Date().toISOString(),
            })
            .eq('id', id)
            .eq('user_id', ctx.userId)
            .select()
            .maybeSingle()

          if (error) return { result: mcpErr(error.message), errorMessage: error.message }
          if (!data) return { result: mcpErr('Fikir bulunamadı.'), errorMessage: 'Fikir bulunamadı.' }
          return { result: mcpOk({ success: true, idea: data }), entityId: data.id }
        }
      )
  )

  server.registerTool(
    'create_project',
    {
      title: 'Yeni Proje Oluştur',
      description: 'Proje portföyüne yeni bir proje ekler.',
      inputSchema: z.object({
        name: z.string().min(1).max(160),
        slug: z.string().min(1).max(100).optional(),
        summary: z.string().max(400).optional().describe('Projenin 1-2 cümlelik kısa özeti'),
        next_action: z.string().max(240).optional().describe('Projede atılacak bir sonraki somut adım'),
        description: z.string().max(20000).optional(),
        status: z.enum(['Planlama', 'Geliştirmede', 'Canlı', 'Arşiv']).optional(),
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
      description: 'Mevcut bir projenin durumunu, açıklamasını veya bağlantılarını günceller.',
      inputSchema: z.object({
        id: z.string().uuid(),
        name: z.string().min(1).max(160).optional(),
        summary: z.string().max(400).nullable().optional().describe('Projenin 1-2 cümlelik kısa özeti'),
        next_action: z.string().max(240).nullable().optional().describe('Projede atılacak bir sonraki somut adım'),
        description: z.string().max(20000).nullable().optional(),
        status: z.enum(['Planlama', 'Geliştirmede', 'Canlı', 'Arşiv']).optional(),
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
    'promote_idea_to_project',
    {
      title: 'Fikri Projeye Dönüştür',
      description: 'Mevcut bir fikri atomik RPC ile yeni bir projeye terfi ettirir.',
      inputSchema: z.object({
        idea_id: z.string().uuid(),
        slug: z.string().min(1).max(100).optional(),
      }),
      annotations: { destructiveHint: false },
    },
    async (args) =>
      withMcpAudit(
        ctx,
        { toolName: 'promote_idea_to_project', scope: 'write:life', input: args, entityType: 'project' },
        async () => {
          const { data: idea } = await ctx.supabase
            .from('ideas')
            .select('id, title')
            .eq('id', args.idea_id)
            .eq('user_id', ctx.userId)
            .maybeSingle()

          if (!idea) {
            return { result: mcpErr('Fikir bulunamadı.'), errorMessage: 'Fikir bulunamadı.' }
          }

          const slug = args.slug ? toSlug(args.slug) : toSlug(idea.title)
          const rpcRes = await invokeAtomicRpc(ctx, 'fn_promote_idea_to_project_atomic', {
            idea_id: args.idea_id,
            slug,
          })

          if (!rpcRes.success) {
            const msg = rpcRes.error || 'Fikir projeye dönüştürülemedi.'
            return { result: mcpErr(msg), errorMessage: msg }
          }

          return {
            result: mcpOk(rpcRes),
            entityId: typeof rpcRes.project_id === 'string' ? rpcRes.project_id : null,
          }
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
}
