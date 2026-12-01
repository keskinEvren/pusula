# Pusula — Custom MCP Sunucusu ve OAuth 2.1 Spesifikasyonu

Pusula, yapay zekâ asistanlarının (Claude, ChatGPT, IDE ajanları vb.) kullanıcının yaşam, proje ve finans verilerine kontrollü biçimde erişebilmesi için `@modelcontextprotocol/sdk` tabanlı **Streamable HTTP MCP sunucusu** sunar.

---

## 1. Uç Noktalar ve Keşif (Discovery)

| Uç Nokta | Dosya | Görev |
| :--- | :--- | :--- |
| `/api/mcp` | `src/app/api/mcp/route.ts` | `GET`, `POST`, `DELETE`, `OPTIONS` destekli Streamable HTTP MCP sunucusu |
| `/.well-known/oauth-protected-resource` | `src/app/.well-known/oauth-protected-resource/route.ts` | RFC 9728 OAuth Protected Resource metadata keşfi (`read`, `write:life`, `write:finance`) |
| `/auth/oauth/consent` | `src/app/auth/oauth/consent/page.tsx` | OAuth 2.1 istemci yetkilendirme ve kapsam onay ekranı |
| `/api/mcp/settings` | `src/app/api/mcp/settings/route.ts` | Kill-switch (`mcp_enabled`), işlem limiti ve OAuth kapsam ayarları |
| `/api/mcp/tokens` | `src/app/api/mcp/tokens/route.ts` | Kişisel erişim anahtarı (`psl_mcp_...`) oluşturma, listeleme ve iptal (`[id]/route.ts`) |
| `/api/mcp/audit` | `src/app/api/mcp/audit/route.ts` | Son MCP araç çağrılarının denetim günlüğü |

---

## 2. Kimlik Doğrulama & Güvenlik Korkulukları (`src/lib/mcp/auth.ts`, `finance-guardrails.ts`)

1. **Çift Kimlik Doğrulama Modeli:**
   - **Kişisel Erişim Anahtarı (PAT):** `psl_mcp_` ön ekli token'lar yalnızca SHA-256 hash (`token_hash`) olarak `mcp_api_tokens` tablosunda saklanır.
   - **OAuth 2.1 Bearer JWT:** Supabase Auth JWT doğrulaması ve kullanıcının `mcp_user_settings.oauth_scopes` izni kesiştirilerek yetki belirlenir.
2. **Kapsam İzolasyonu (Scopes):**
   - `read` — Salt okunur sorgular ve `life.md` kaynağı.
   - `write:life` — Proje, ajanda, rutin, günlük ve yıllık hedef yazma işlemleri.
   - `write:finance` — Harcama, gelir, ödeme, transfer, abonelik, borç ve işyeri kuralı işlemleri.
3. **Finansal Güvenlik Korkulukları (`finance-guardrails.ts`):**
   - **Kill-Switch:** Kullanıcı Ayarlar'dan MCP erişimini tek tıkla durdurabilir (`mcp_enabled = false` ➔ HTTP 403).
   - **Hız Sınırı:** Kullanıcı başına dakikalık istek sınırı (`rate_limit_per_min` ➔ HTTP 429).
   - **Tekil İşlem Limiti:** `max_single_tx_amount` üzerindeki tutarlar MCP üzerinden reddedilir; web arayüzünden onaylanması gerekir.
   - **Tarih Penceresi:** MCP üzerinden 365 günden eski veya bugünden 7 günden ileri tarihli finansal işlem kaydedilemez.
   - **İdempotency:** Finans yazma araçları `idempotency_key` parametresini `mcp_idempotency_keys` tablosunda saklayarak tekrarlı çağrılarda çift kayıt oluşmasını önler.
   - **Atomik RPC Zorunluluğu:** Tüm bakiye/borç/kart mutasyonları `fn_mcp_invoke_atomic` veya kullanıcı JWT'si ile atomik PL/pgSQL RPC'lerine yönlendirilir.
   - **Denetim Kaydı (`audit.ts`):** Her araç çağrısı süre, kapsam, durum (`success` / `error` / `denied`) ve özetle `mcp_audit_logs` tablosuna yazılır. Şifre/özel token bilgileri hiçbir MCP yanıtına dahil edilmez.

---

## 3. Kayıtlı Araçlar (31 Araç), Kaynaklar ve Promptlar

### A. Salt Okunur Araçlar & Kaynak (`read` kapsamı — 9 Araç + 1 Kaynak)
- **Kaynak:** `pusula://context/life-md` (`life_md_context`) — Güncel finans ve üretkenlik durumunun Markdown özeti.
- `get_cockpit_summary`: Net varlık, hazır nakit, kart borcu, bugünkü ajanda, rutin ilerlemesi ve yaklaşan ödemeler.
- `get_life_markdown`: Seçilen modüllere göre yapılandırılmış `life.md` çıktısı (kompakt mod destekli).
- `list_projects_and_ideas`: Projeler ve `Fikir` aşamasındaki kayıtlar (durum/tür filtreli).
- `list_agenda_and_routines`: Tarih aralığına göre ajanda görevleri (opsiyonel backlog) ve günlük rutin durumları.
- `list_journal_entries`: Tarih, ruh hali, etiket veya metin aramasıyla seyir defteri kayıtları.
- `get_financial_overview`: Hesaplar, kartlar, açık borç/alacaklar, bekleyen taksitler, abonelikler, gelirler ve yatırımlar.
- `list_yearly_goals`: Yıl, kategori ve duruma göre yıllık hedefler ve ilerleme özeti.
- `list_uncategorized_merchants`: Harcama kategorisi atanmamış işlemleri normalize işyeri bazında gruplar.
- `get_monthly_spending_matrix`: Son N ay için harcama kategorileri matrisi, ortalamalar ve son ay payları.

### B. Yaşam & Çalışma Yazma Araçları (`write:life` kapsamı — 7 Araç)
- `create_project`: Proje portföyüne veya fikir havuzuna yeni kayıt ekler (`summary`, `next_action`, `status`).
- `update_project`: Mevcut proje/fikrin durum, özet, sonraki adım veya bağlantılarını günceller.
- `upsert_agenda_item`: Ajanda/odak görevi ekler veya günceller.
- `upsert_routine`: Yeni rutin oluşturur veya mevcut rutini düzenler/pasife alır (`time_block`, `frequency`, `target_days`, `identity_persona`).
- `log_routine_status`: Belirli bir gün için rutin durumunu (`completed`, `micro_dose`, `kintsugi_repaired`, `skipped`, `frozen`) kaydeder.
- `save_journal_entry`: Yeni günlük girdisi oluşturur veya günceller.
- `upsert_yearly_goal`: Tekil tikli veya sayısal ölçütlü yıllık hedef ekler ya da günceller.

### C. Finans Araçları (`list_transactions` `read`, diğer 14 araç `write:finance` — 15 Araç)
- `list_transactions`: Tarih, hesap/kart, tür, grup veya işyeri filtresiyle hareket listesi.
- `record_expense`: Hesap veya kredi kartından atomik harcama kaydeder (opsiyonel `project_id`).
- `record_income`: Banka veya nakit hesaba atomik gelir kaydeder.
- `record_payment`: Kredi kartı ödemesi, borç ödemesi veya alacak tahsilatı kaydeder.
- `record_transfer`: İki hesap arasında atomik para transferi kaydeder.
- `upsert_account`: Banka/nakit hesabı oluşturur veya bakiye/kapsam/notunu manuel günceller.
- `upsert_income`: Aylık veya periyodik düzenli gelir tanımı ekler/günceller.
- `upsert_investment`: Altın, döviz, fon, hisse veya kripto yatırım varlığı ekler/günceller.
- `upsert_credit_card`: Kredi kartı ekler veya güncel borç/ekstre/tarih bilgilerini manuel düzeltir.
- `upsert_subscription`: Yeni abonelik tanımlar veya mevcut aboneliği günceller.
- `create_debt`: Çoklu döviz/altın destekli (`TRY`, `USD`, `EUR`, `GRAM_ALTIN`, `CEYREK_ALTIN`) ve opsiyonel taksit planlı borç/alacak oluşturur.
- `update_debt`: Mevcut borç/alacak kaydını silmeden düzenler (kalan bakiye ve `Kapatıldı` durumu tutarlı güncellenir).
- `delete_debt`: Borç/alacak kaydını bağlı taksitleriyle siler.
- `record_entity_payment_fifo`: Aynı kişi/kurum altındaki açık `TRY` kayıtlarına FIFO toplu ödeme veya tahsilat uygular.
- `apply_merchant_category_rule`: İşyeri deseni için kalıcı `merchant_mappings` kuralı kaydeder ve geçmiş hareketlere uygular.

### D. Hazır İş Akışı Promptları (`src/lib/mcp/prompts.ts`)
- `sabah_brifingi`: Bugünün görevleri, aktif projelerin `next_action` adımları ve önümüzdeki 14 günün kritik ödemeleri.
- `aksam_kapanisi`: 30 saniyelik etkileşimli akşam check-in'i (rutin + günlük + yarının odağı).
- `haftalik_finans_denetimi`: Net varlık, kart son ödemeleri, borç/alacak bakiyeleri ve eksik kategorili işyeri denetimi.
