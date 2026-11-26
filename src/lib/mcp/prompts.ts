import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

export function registerPrompts(server: McpServer) {
  server.registerPrompt(
    'sabah_brifingi',
    {
      title: 'Sabah Brifingi',
      description: 'Bugünün ajanda maddelerini, aktif projelerin sıradaki adımlarını ve yaklaşan ödemeleri özetler.',
      argsSchema: {
        focus_note: z.string().optional().describe('Bugün için özel odak veya enerji notu'),
      },
    },
    async ({ focus_note }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              'Pusula üzerinden sabah brifingimi hazırla:\n' +
              '1. `get_cockpit_summary` ve `list_projects_and_ideas` araçlarını çağır.\n' +
              '2. Bugünkü ajanda görevlerimi, aktif projelerimin `next_action` adımlarını ve önümüzdeki 14 günün kritik ödemelerini kısa ve net maddelerle özetle.\n' +
              '3. Varsa bugünün en önemli 3 odağını öner.' +
              (focus_note ? `\n\nBugünkü notum: ${focus_note}` : ''),
          },
        },
      ],
    })
  )

  server.registerPrompt(
    'aksam_kapanisi',
    {
      title: 'Akşam Kapanışı (30 sn Check-in)',
      description: 'Günün rutinlerini işaretlemek, seyir defterine özet yazmak ve yarının odağını planlamak için etkileşimli akış.',
      argsSchema: {
        day_summary: z.string().optional().describe('Bugün neler yaptığının kısa özeti'),
      },
    },
    async ({ day_summary }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              'Pusula üzerinden 30 saniyelik akşam kapanışımı yapalım:\n' +
              '1. Önce `list_agenda_and_routines` ile bugünün rutin durumunu ve tamamlanmamış görevlerini çek.\n' +
              '2. Bana tek mesajda en fazla 3 kısa soru sor (hangi rutinleri yaptım, günün 1 cümlelik özeti/ruh hali, yarının 1-3 odağı).\n' +
              '3. Onayımı aldıktan sonra `log_routine_status`, `save_journal_entry` ve `upsert_agenda_item` araçlarıyla hepsini kaydet.' +
              (day_summary ? `\n\nGünün özeti: ${day_summary}` : ''),
          },
        },
      ],
    })
  )

  server.registerPrompt(
    'haftalik_finans_denetimi',
    {
      title: 'Haftalık Finans Denetimi',
      description: 'Net varlık, borç/alacak dengesi, abonelikler ve son hareketleri tarayarak aksiyon listesi çıkarır.',
      argsSchema: {},
    },
    async () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              'Pusula verilerimle haftalık finans denetimi yap:\n' +
              '1. `get_financial_overview` ve `list_transactions` (son 50 hareket) araçlarını çağır.\n' +
              '2. Net varlık, yaklaşan kart son ödeme tarihleri, açık borç/alacak bakiyeleri ve aktif abonelik yükünü analiz et.\n' +
              '3. Ekstresi güncellenmemiş kartlar, işyeri kuralı eksik harcamalar ve bu hafta aksiyon almam gereken 3 finansal adımı listele.',
          },
        },
      ],
    })
  )
}
