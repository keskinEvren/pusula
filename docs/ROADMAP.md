# Pusula — Geliştirme Yol Haritası (Roadmap)

---

## Tamamlanan Aşamalar

### Aşama 1 — Çekirdek Mimari & Veri Güvenliği
- [x] Next.js 16 (App Router), React 19, TypeScript ve Supabase PostgreSQL altyapısı.
- [x] Çok kullanıcılı RLS izolasyonu, atomik PL/pgSQL RPC yordamları ve `PGlite` tabanlı gerçek SQL migrasyon test süiti (`001`–`044`, 45 dosya).
- [x] Kuruş hassasiyetli finans motoru (`finance-engine.ts`), oturum koruma katmanı (`src/proxy.ts`) ve kullanıcı bazlı yerel önbellek izolasyonu.

### Aşama 2 — İstemci Taraflı Ekstre Ayrıştırma & Atomik İçe Aktarım
- [x] Tarayıcı belleğinde PDF (`pdfjs-dist`), CSV ve XLSX (`xlsx`) ayrıştırma.
- [x] Türkçe karakter restorasyonu (`turkish-cleaner.ts`) ve Akbank Axess Type3 glif dekoderi (`axess-decoder.ts`).
- [x] Vadesiz hesap ekstrelerinde `observed_balance` anlık görüntüsü ve akıllı nakit uzlaştırma (`reconciler.ts`).
- [x] Parmak izi tekilleştirme (`import-identity.ts`), `financial_effects` izleme ve atomik geri alma (`rollback_statement_import`).

### Aşama 3 — Kapsamlı Finans & Bütçe Yönetimi
- [x] Kişisel / Startup / Ortak kapsam ayrımı (`entity_scope`) ile Net Varlık takibi.
- [x] **Varlıklar Hub'ı:** Hesaplar (`/accounts`), Kredi Kartları & Ekstre Trendleri (`/cards`), Yatırımlar & Canlı Kur API'si (`/investments`, `/api/market-prices`).
- [x] **Bütçe Hub'ı:** Sabit/Değişken Gelirler (`/incomes`), Abonelikler & Yenileme Günü (`/subscriptions`), Çoklu Döviz/Altın Borç-Alacak & FIFO Toplu Ödeme (`/debts`).
- [x] 30 günlük nakit akışı radarı, 6 aylık planlı yük projeksiyonu, 10 kategorili aylık harcama matrisi ve otomatik işyeri kuralı önerileri.

### Aşama 4 — Çalışma Masası, Günlük Odak & Yaşam Katmanı
- [x] **Bugün (`/today`):** Günlük odak skoru, ajanda görevleri, rutinler, hızlı not, 30 saniyelik akşam check-in modalı ve haftalık kapanış görünümü.
- [x] **Projeler (`/projects`):** Tezgâh odak sınırı (maks. 2 aktif proje), Fikir Havuzu (`Fikir` durumu), Markdown şartname, `summary` / `next_action` ve opsiyonel `project_id` atıfı.
- [x] **Ajanda & Hedefler (`/agenda`):** Aylık takvim, Pomodoro/kronometre zamanlayıcı ve Yıllık Hedefler (`yearly_goals`).
- [x] **Rutinler (`/routines`) & Günlük (`/journal`):** 30 günlük tutarlılık görünümü, 5 log durumu ve XSS korumalı Markdown seyir defteri.
- [x] **Veri & Yedekleme (`/vault`):** Tam JSON yedekleme/geri yükleme/defter birleştirme ve `life.md` AI bağlam üreticisi.

### Aşama 5 — Özel MCP Sunucusu & OAuth 2.1 Entegrasyonu
- [x] Streamable HTTP MCP sunucusu (`/api/mcp`), `/.well-known/oauth-protected-resource` keşfi ve `/auth/oauth/consent` yetkilendirme ekranı.
- [x] 25 araç (`read`, `write:life`, `write:finance`), `pusula://context/life-md` kaynağı ve 3 hazır iş akışı promptu.
- [x] PAT (SHA-256) + OAuth 2.1, kill-switch, hız sınırı, tekil tutar korkuluğu, idempotency ve tam denetim günlüğü (`mcp_audit_logs`).

---

## Gelecek Planları

- [ ] **Finansal Mutabakat Kontrolü:** Hesap bakiyesi, kart ekstresi ve işlem defteri arasındaki olası sapmaları listeleyen salt okunur denetim görünümü.
- [ ] **Toplu İşlem Düzenleme & Bölme:** Tek bir banka/kart hareketini birden fazla harcama kategorisine veya projeye bölme.
- [ ] **Portfolyo Demo Modu:** Gerçek Supabase bağlantısı gerektirmeden anonim örnek veriyle canlı önizleme modu.
