# Pusula — Veritabanı Şeması ve Güvenlik Politikaları

Bu doküman, Pusula'nın Supabase (PostgreSQL) veritabanındaki **24 tabloyu**, **Satır Düzeyi Güvenlik (RLS)** politikalarını, **11 atomik PL/pgSQL RPC** yordamını ve migrasyon yapısını tanımlar. Referans kaynak: [`src/types/database.ts`](../src/types/database.ts).

---

## 1. Tablolar ve RLS Politikaları

Tüm kullanıcı tabloları `auth.users(id) ON DELETE CASCADE` ile ilişkilendirilmiştir ve `SELECT / INSERT / UPDATE / DELETE` işlemleri `auth.uid() = user_id` (veya `profiles` için `auth.uid() = id`) politikasıyla izole edilir.

| Kategori | Tablo Adı | Açıklama |
| :--- | :--- | :--- |
| **Kimlik** | `profiles` | Kullanıcı profili, ad ve temel para birimi tercihi |
| **Finans** | `accounts` | Vadesiz banka, nakit kasa ve yatırım hesapları (`entity_scope`, `balance_as_of`) |
| | `account_balance_snapshots` | Banka ekstresinden okunan gözlemlenmiş bakiye (`observed_balance`) anlık görüntüleri |
| | `financial_effects` | İçe aktarmaların hesap, kart ve borç metriklerine uyguladığı geri alınabilir delta izleri (`APPLIED` / `REVERSED`) |
| | `credit_cards` | Kredi kartları, dönem/güncel borç, asgari ödeme, kesim ve son ödeme tarihleri (`entity_scope`) |
| | `card_statements` | Kart bazlı aylık ekstre geçmişi ve dönem değişim trendleri (`prev_debt`, `change_amount`, `change_pct`) |
| | `transactions` | Konsolide işlem defteri (`type`, `analysis_group`, `category`, `merchant`, `recurrence`, `project_id`, parmak izi sütunları) |
| | `statement_imports` | Ekstre içe aktarım üst verisi, dosya hash'i, idempotency anahtarı ve durum (`COMMITTED`, `ROLLED_BACK` vb.) |
| | `merchant_mappings` | Kullanıcının tanımladığı işyeri deseni → normalize ad, grup ve varsayılan harcama kategorisi kuralları |
| | `debts` | Şahsi/kurumsal borç ve alacaklar (`TRY`, `USD`, `EUR`, `GRAM_ALTIN`, `CEYREK_ALTIN`, `entity_scope`) |
| | `debt_installments` | Borç/alacak kayıtlarına bağlı vadeli taksit planları (`Bekliyor`, `Ödendi`) |
| | `incomes` | Sabit ve değişken gelir beyanları (`entity_scope`, opsiyonel `project_id`) |
| | `subscriptions` | Düzenli abonelikler ve sabit giderler (`renewal_day`, `payment_card_id`, `entity_scope`, opsiyonel `project_id`) |
| | `investments` | Altın, döviz, hisse, fon ve kripto portföy varlıkları (`quantity`, `unit_cost`, `current_price`, `entity_scope`) |
| **Çalışma & Yaşam** | `projects` | Proje çalışma masası ve fikir havuzu (`status`: `Fikir`, `Planlama`, `Geliştirmede`, `Canlı`, `Arşiv`; `summary`, `next_action`) |
| | `agenda_items` | Günlük/aylık planlama maddeleri, görev havuzu ve Pomodoro/kronometre süreleri |
| | `yearly_goals` | Yıllık hedefler (`Finans`, `İş & Ürün`, `Sağlık`, `Kişisel`, `Öğrenme`; tekil veya ölçütlü ilerleme) |
| | `routines` | Günlük/haftalık alışkanlıklar (`time_block`, `frequency`, `minimum_effective_dose`) |
| | `routine_logs` | Rutinlerin günlük kayıtları (`completed`, `micro_dose`, `kintsugi_repaired`, `skipped`, `frozen`) |
| | `journal_entries` | Markdown destekli seyir defteri kayıtları (`mood`, `template_type`, `tags`, `pinned`) |
| **MCP & Güvenlik** | `mcp_api_tokens` | SHA-256 hash'li kişisel MCP erişim anahtarları (`psl_mcp_...`), kapsamlar (`read`, `write:life`, `write:finance`) |
| | `mcp_audit_logs` | Her MCP araç çağrısının durum, kapsam, süre ve özet denetim kaydı |
| | `mcp_idempotency_keys` | Tekrarlı finansal MCP çağrılarını koruyan idempotency yanıt önbelleği |
| | `mcp_user_settings` | MCP kill-switch (`mcp_enabled`), tekil işlem limiti (`max_single_tx_amount`), hız sınırı ve OAuth kapsamları |

---

## 2. Atomik Veritabanı RPC Fonksiyonları

Çok adımlı finansal mutasyonlar ve yedek geri yüklemeleri yarış durumlarını (race condition) ve kısmi yazmaları önlemek için `SECURITY DEFINER` (`set search_path = public, pg_temp`) PL/pgSQL RPC'leri üzerinden yürütülür:

1. `fn_commit_statement_import_atomic(p_payload jsonb)` — Ekstre içe aktarımını, işlemleri, kart/hesap güncellemelerini ve `financial_effects` izlerini tek transaction içinde kaydeder.
2. `rollback_statement_import(p_import_id uuid, p_user_id uuid)` — Bir içe aktarıma ait işlemleri temizler ve ilgili `financial_effects` kayıtlarını tersine çevirir.
3. `fn_record_expense_atomic(...)` — Hesap bakiyesi veya kredi kartı borcu ile birlikte harcama kaydını (opsiyonel `project_id` atfıyla) atomik olarak işler.
4. `fn_record_income_atomic(...)` — Hesap bakiyesini artırarak gelir hareketini atomik olarak kaydeder.
5. `fn_record_payment_atomic(...)` — `Kart Ödemesi`, `Borç Ödemesi` veya `Tahsilat` işlemini hedef kart/borç ve opsiyonel banka hesabıyla tutarlı biçimde uygular.
6. `fn_record_entity_fifo_payment_atomic(...)` — Aynı kişi/kurum altındaki açık TRY borç veya alacakları en eski kayıttan başlayarak (FIFO) toplu kapatır.
7. `fn_record_transfer_atomic(...)` — Kaynak ve hedef hesap bakiyelerini tek işlemde günceller.
8. `fn_delete_transaction_atomic(...)` — İşlemi silerken ilişkili hesap bakiyesi veya kart borcu etkisini geri alır.
9. `fn_mcp_invoke_atomic(p_user_id uuid, p_rpc_name text, p_args jsonb)` — PAT ile kimlik doğrulanan MCP finans araçlarının `auth.uid()` bağlamında güvenli biçimde atomik RPC çalıştırmasını sağlar.
10. `fn_restore_vault_replace_atomic(p_data jsonb)` — Yedek JSON verisinden kullanıcının tüm modüllerini atomik olarak geri yükler.
11. `fn_merge_vault_import_ledger_atomic(p_data jsonb)` — Yedek verisindeki ekstre ve hareket defterini mevcut verilerle güvenli biçimde birleştirir.

---

## 3. SQL Migrasyonları

Tüm veritabanı şema evrimi [`supabase/migrations/`](../supabase/migrations/) dizininde `001_initial_schema.sql` ile `044_simplify_spending_categories.sql` arasında yer alan **45 adet SQL migrasyon dosyası** ile yönetilir (`002` numaralı iki dosya dahil: `002_financial_bridge.sql` ve `002_import_batch_and_rollback.sql`).

### Öne Çıkan Şema Dönüm Noktaları
- `032_drop_legacy_bridge_columns.sql`: Eski çapraz köprü sütunlarının temizlenmesi.
- `033`–`034`: MCP token, audit, idempotency, user settings tabloları ve `fn_mcp_invoke_atomic`.
- `036_entity_scope_and_schema_cleanup.sql`: Kullanılmayan eski tabloların kaldırılması ve 6 finansal tabloya `entity_scope` eklenmesi.
- `037_merge_ideas_and_project_attribution.sql`: Fikirlerin `projects` (`status = 'Fikir'`) içine alınması ve sıfır-yan-etkili `project_id` atıf sütunu.
- `038_debt_currencies.sql` & `040_harden_fifo_scope_and_currency.sql`: Çoklu döviz/altın borçlar ve kapsam/para birimi sertleştirmeleri.
- `039_fix_bank_import_and_drop_yield.sql`: Banka `observed_balance` snapshot onarımı ve eski getiri sütunlarının kaldırılması.
- `042_yearly_goals.sql`: Yıllık hedefler tablosu.
- `043_transaction_categories.sql` & `044_simplify_spending_categories.sql`: 10 kategorili harcama taksonomisi.
