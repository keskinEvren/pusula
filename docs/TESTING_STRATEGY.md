# Pusula — Test Stratejisi ve Kalite Güvencesi

Pusula, finansal hesaplamalar, atomik PostgreSQL RPC'leri, MCP güvenlik korkulukları ve Türkçe ekstre ayrıştırma motoru için çok katmanlı bir otomatik test mimarisi kullanır.

---

## 1. Test Katmanları

```text
         ┌────────────────────────────────────────┐
         │       Playwright E2E & UI Doğrulama    │  tests/e2e/qa.spec.ts + mock-supabase.mjs
         ├────────────────────────────────────────┤
         │  Gerçek PostgreSQL (PGlite) DB & RLS   │  001 -> 044 migrasyon + RPC + güvenlik
         ├────────────────────────────────────────┤
         │    MCP Sunucu, Parser & Saf Motorlar   │  Vitest birim & entegrasyon testleri
         └────────────────────────────────────────┘
```

### A. Saf Motorlar & İş Mantığı (`tests/*.test.ts`)
- **Finans Motoru (`tests/finance-engine.test.ts`):** Net varlık, kapsam ayrımı (`personal` / `startup` / `shared`), çoklu döviz/altın borç dönüşümleri, ekstre trendleri, aylık bütçe dengesi ve 6 aylık nakit yükü.
- **Harcama Kategorileri (`tests/spending-categories.test.ts`, `tests/merchant-suggestions.test.ts`):** 10 kategorili matris, iade/hariç filtrelemesi ve otomatik işyeri kural önerileri.
- **Günlük & Planlama Motorları (`tests/today-engine.test.ts`, `tests/goals-engine.test.ts`, `tests/routines-engine.test.ts`, `tests/journal-engine.test.ts`, `tests/life-md-engine.test.ts`):** Bugün özeti, yıllık hedefler, 30 günlük rutin tutarlılığı, `life.md` derlemesi ve HTML sanitizasyonu (`tests/sanitize-html.test.ts`).
- **Yedekleme & Kimlik İzolasyonu (`tests/vault-engine.test.ts`, `tests/import-identity.test.ts`, `tests/import-service.test.ts`, `tests/user-cache.test.ts`):** Yedek manifesti, parmak izi tekilleştirme ve kullanıcı bazlı önbellek izolasyonu.

### B. Gerçek PostgreSQL Migrasyon, RLS ve RPC Bütünlüğü (`@electric-sql/pglite`)
- `tests/database-integrity.test.ts`: Tüm `supabase/migrations/` dosyalarını gerçek gömülü Postgres (`PGlite`) üzerinde sırayla çalıştırır; atomik ödeme, ekstre commit, rollback, snapshot ve bakiye tutarlılığını doğrular.
- `tests/mcp-database-integrity.test.ts`: `fn_mcp_invoke_atomic` yetki/izolasyon kontrollerini, FIFO borç ödemeyi ve MCP tablolarını test eder.
- `tests/security-migrations.test.ts` & `tests/ux-improvements-db.test.ts`: RLS politikaları, `entity_scope` kısıtlamaları, `project_id` atıf bütünlüğü ve `yearly_goals` şemasını doğrular.

### C. MCP Sunucu Testleri (`tests/mcp-server.test.ts`)
- Streamable HTTP (`/api/mcp`) uç noktası, PAT/OAuth kapsam kontrolleri (`read`, `write:life`, `write:finance`), tekil işlem tutar limiti, tarih aralığı korkuluğu, idempotency replay ve audit logging doğrulaması.

### D. Ekstre Ayrıştırıcı Paketi (`tests/parser/*.test.ts` — 9 Dosya)
- `statement-parser.test.ts`, `bank-account-parser.test.ts`, `csv-excel-parser.test.ts`, `axess-decoder.test.ts`, `turkish-cleaner.test.ts`, `merchant-matcher.test.ts`, `reconciler.test.ts`, `ziraat-cards.test.ts`, `utils.test.ts`.

### E. Uçtan Uca QA & Tarayıcı Testleri (`tests/e2e/qa.spec.ts`)
- Yerel `tests/e2e/mock-supabase.mjs` fixture sunucusuyla dış ağ trafiğini engelleyerek tüm rotalarda auth koruması, masaüstü/tablet/mobil (`1440px`, `768px`, `390px`) render ve taşma kontrolü, hesap/proje/işlem CRUD akışları ve hata senaryoları doğrulanır.

---

## 2. Doğrulama Komutları

```bash
# Tüm birim, parser, MCP ve PGlite veritabanı testleri
npm test

# Tip denetimi (TypeScript)
npm run typecheck

# Kod kalitesi (0 uyarı toleransı)
npm run lint

# Playwright E2E testi (yerel mock fixture ile)
npx playwright test
```
