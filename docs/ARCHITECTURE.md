# Pusula — Sistem Mimarisi, Domain Modeli ve Akışlar

Bu doküman, Pusula'nın uygulama modüllerini, veri varlıklarını, türetilen finansal metrikleri ve temel sistem akışlarını tanımlar.

---

## 1. Uygulama Katmanları & Navigasyon Yapısı

Uygulama kenar menüsü (`src/components/layout/sidebar.tsx`) ve finans hub sekmeleri (`src/components/layout/finance-hub-tabs.tsx`) 5 ana grup altında düzenlenmiştir:

| Grup | Modül / Hub | Rotalar | Sorumluluk |
| :--- | :--- | :--- | :--- |
| **Genel** | Bugün | `/today` | Günlük odak skoru, ajanda, rutinler, hızlı günlük notu, tezgâhtaki projeler, 30 sn akşam check-in ve haftalık kapanış |
| | Genel Bakış | `/` | Kişisel / Startup kapsamlı Net Varlık, aylık gelir-gider dengesi, 30 günlük nakit akışı radarı ve 6 aylık planlı yük |
| **Finans** | Hareketler | `/transactions`, `/import`, `/imports` | İmleç tabanlı işlem defteri, 10 kategorili aylık harcama matrisi, istemci taraflı ekstre içe aktarma ve geri alma geçmişi |
| | Varlıklar | `/accounts`, `/cards`, `/investments` | Banka/nakit hesaplar, kredi kartları ve ekstre trendleri, altın/döviz/hisse/fon/kripto yatırımları |
| | Bütçe | `/incomes`, `/subscriptions`, `/debts` | Sabit/değişken gelirler, abonelikler ve yenileme günleri, çoklu döviz/altın borç-alacak ve FIFO/taksit yönetimi |
| **Çalışma** | Projeler | `/projects`, `/projects/[slug]` | Tezgâh (maks. 2 aktif proje), Fikir Havuzu (`Fikir` durumu), Markdown şartname ve proje bazlı finansal özet |
| | Ajanda | `/agenda` | Aylık takvim, günlük odak, görev havuzu, Pomodoro/kronometre zamanlayıcı ve Yıllık Hedefler (`yearly_goals`) |
| **Kişisel** | Rutinler | `/routines` | Zaman bloklu alışkanlıklar, 5 log durumu, 30 günlük tutarlılık ve seri (streak) takibi |
| | Günlük | `/journal` | XSS korumalı Markdown seyir defteri, ruh hali etiketleri ve şablonlar |
| **Sistem** | Veri & Yedekleme | `/vault` | `life.md` AI bağlam üretimi ve tam JSON yedekleme / geri yükleme / defter birleştirme |
| | Ayarlar | `/settings` | Profil, MCP sunucu ayarları, PAT erişim anahtarları, OAuth kapsamları ve MCP denetim kayıtları |

---

## 2. Varlık İlişki Diyagramı (Entity Relationship)

```mermaid
erDiagram
    PROFILES ||--o{ ACCOUNTS : "sahiptir"
    PROFILES ||--o{ CREDIT_CARDS : "sahiptir"
    PROFILES ||--o{ TRANSACTIONS : "kaydeder"
    PROFILES ||--o{ STATEMENT_IMPORTS : "yükler"
    PROFILES ||--o{ MERCHANT_MAPPINGS : "tanımlar"
    PROFILES ||--o{ DEBTS : "takip eder"
    PROFILES ||--o{ INCOMES : "beyan eder"
    PROFILES ||--o{ SUBSCRIPTIONS : "yönetir"
    PROFILES ||--o{ INVESTMENTS : "tutar"
    PROFILES ||--o{ PROJECTS : "geliştirir"
    PROFILES ||--o{ AGENDA_ITEMS : "planlar"
    PROFILES ||--o{ YEARLY_GOALS : "hedefler"
    PROFILES ||--o{ ROUTINES : "kurar"
    PROFILES ||--o{ JOURNAL_ENTRIES : "yazar"
    PROFILES ||--o{ MCP_API_TOKENS : "oluşturur"
    PROFILES ||--o{ MCP_AUDIT_LOGS : "denetler"
    PROFILES ||--|| MCP_USER_SETTINGS : "yapılandırır"

    ACCOUNTS ||--o{ ACCOUNT_BALANCE_SNAPSHOTS : "bakiye anlık görüntüsü"
    CREDIT_CARDS ||--o{ CARD_STATEMENTS : "ekstre geçmişi"
    STATEMENT_IMPORTS ||--o{ TRANSACTIONS : "kaynak ekstre"
    STATEMENT_IMPORTS ||--o{ FINANCIAL_EFFECTS : "etki izi"
    DEBTS ||--o{ DEBT_INSTALLMENTS : "taksit planı"
    ROUTINES ||--o{ ROUTINE_LOGS : "günlük kayıt"
    PROJECTS ||--o{ AGENDA_ITEMS : "odak görevi"
    PROJECTS ||--o{ YEARLY_GOALS : "hedef bağlantısı"
    PROJECTS ||--o{ TRANSACTIONS : "opsiyonel atıf"
    PROJECTS ||--o{ SUBSCRIPTIONS : "opsiyonel atıf"
    PROJECTS ||--o{ INCOMES : "opsiyonel atıf"
```

---

## 3. Temel Sistem Dinamikleri

### A. Ekstre İçe Aktarma & Atomik Geri Alma (`import-service.ts`)
1. Kullanıcı tarayıcıda PDF, CSV veya XLSX dosyasını seçer (`src/lib/parser/*`).
2. Ayrıştırıcı Türkçe karakter restorasyonu, sütun hizalama, taksit yakalama, işyeri eşleştirme ve kredi/banka uzlaştırması uygular.
3. Onay ekranında tam hareket aktarımı veya özet ekstre (`summary_only`) modu seçilir ve `fn_commit_statement_import_atomic` RPC'si idempotent (`file_hash` / `idempotency_key`) biçimde çalışır:
   - `statement_imports` kaydı oluşturulur.
   - Seçilen `transactions` satırları yazılır.
   - Kart ekstresi ise `card_statements` ve `credit_cards` güncellenir; banka hesabı ise `account_balance_snapshots` (`observed_balance`) ve `accounts.balance` güncellenir.
   - Tüm bakiye/borç değişimleri geri alınabilirlik için `financial_effects` tablosuna işlenir.
4. Geri alma istendiğinde `rollback_statement_import` RPC'si ilgili içe aktarımın hareketlerini ve `financial_effects` etkilerini tersine çevirir.

### B. Kapsam Ayrımı (`entity_scope`) & Çoklu Birimli Borç/Alacak (`debts`)
- **Kapsam (`EntityScope`):** `accounts`, `credit_cards`, `debts`, `incomes`, `subscriptions` ve `investments` tabloları `personal`, `startup` ve `shared` kapsamlarını taşır. Genel Bakış ekranında net varlık hem toplam hem de `Kişisel` / `Startup` olarak filtrelenebilir.
- **Borç/Alacak Birimleri:** `TRY`, `USD`, `EUR`, `GRAM_ALTIN` ve `CEYREK_ALTIN` desteklenir. Canlı piyasa kurları (`/api/market-prices`) üzerinden `convertDebtAmountToTry` ile TRY karşılığı hesaplanır.
- **FIFO Toplu Ödeme / Tahsilat:** Aynı kişi veya kurum altındaki açık `TRY` kayıtları için `fn_record_entity_fifo_payment_atomic` en eski kayıttan başlayarak tek işlemde kapatma yapar.

### C. 10 Kategorili Harcama Taksonomisi & Aylık Matris (`spending-categories.ts`)
- Harcamalar 10 standart kategoride izlenir: `Market`, `Yeme & İçme`, `Alışveriş & Giyim`, `Ev & Faturalar`, `Ulaşım`, `Sağlık & Bakım`, `Abonelikler`, `Eğitim & Gelişim`, `Eğlence & Seyahat`, `Finansman & Diğer`.
- `buildMonthlySpendingMatrix` fonksiyonu son N ayın kategori bazlı harcamalarını, aylık ortalamalarını, son ay payını ve önceki aya göre yüzde değişimini hesaplar (`Kart Ödemesi`, `Transfer`, `Gelir`, `Tahsilat`, `Borç Ödemesi` ve `Hariç` grubu matrise dahil edilmez).
- `merchant-suggestions.ts` kategorisiz veya eşleşmemiş işyeri satırlarını gruplayarak tek tıkla kalıcı `merchant_mappings` kuralı önerir.

### D. Proje Tezgâhı, Odak Kapasitesi & Sıfır-Yan-Etkili Atıf
- Projeler `Fikir`, `Planlama`, `Geliştirmede`, `Canlı`, `Arşiv` durumlarına sahiptir.
- `Planlama` ve `Geliştirmede` durumundaki toplam proje sayısı 2'ye ulaştığında **Focus Gate** uyarısı devreye girer.
- `transactions`, `subscriptions` ve `incomes` kayıtlarındaki opsiyonel `project_id` sütunu yalnızca proje kârlılık/maliyet görünümü içindir; proje silindiğinde `ON DELETE SET NULL` uygulanır ve bakiye yan etkisi oluşturmaz.

### E. Veri & Yedekleme (`/vault`) & AI Bağlamı (`life.md`)
- `vault-engine.ts` 19 tablodaki tüm kullanıcı verisini tek JSON manifesti (`PusulaVaultData`) olarak dışa aktarır.
- Geri yüklemede `fn_restore_vault_replace_atomic` (tam değiştirme) veya `fn_merge_vault_import_ledger_atomic` (defter birleştirme) RPC'leri kullanılır.
- `life-md-engine.ts` ise seçilen modülleri LLM asistanlarına aktarılmak üzere yapılandırılmış `life.md` dokümanına dönüştürür; aynı motor MCP kaynağı (`pusula://context/life-md`) tarafından da kullanılır.

---

## 4. Depolanan Veri vs. Türetilen Metrikler (`finance-engine.ts`)

1. **Net Varlık (Net Worth):**
   $$\text{Net Varlık} = \sum \text{Accounts.balance} + \sum \text{Investments} + \sum \text{Debts(Alacak).remaining}_{\text{TRY}} - \left( \sum \text{CreditCards.current\_debt} + \sum \text{Debts(Borç).remaining}_{\text{TRY}} \right)$$
2. **Aylık Gelir & Gider Dengesi:**
   $$\text{Kalan Net Marj} = \text{Aylık Beyan Edilen Gelir} - \text{Sabit Yük (Abonelik + Bu Ayın Taksitleri)} - \text{Bu Ayki Harcama Yükü}$$
3. **30 Günlük Nakit Akışı Radarı & 6 Aylık Planlı Yük:**
   - Önümüzdeki 30 günün beklenen gelirleri, kart son ödemeleri, abonelik yenilemeleri ve borç taksitleri günlük/özet akış olarak projekte edilir.
   - Gelecek 6 ay için aktif abonelikler + kredi kartı taksitleri + `debt_installments` planı birleştirilir.
