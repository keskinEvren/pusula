# 🧭 Pusula

### Kişisel & Startup Finans, Proje Tezgâhı ve Yaşam İşletim Sistemi

[![Next.js](https://img.shields.io/badge/Next.js-16.3-black?logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-blue?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3.4-38B2AC?logo=tailwind-css)](https://tailwindcss.com/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?logo=supabase)](https://supabase.com/)
[![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP-6366F1)](docs/MCP_SERVER.md)

> Geliştiriciler ve bağımsız kurucular için kişisel/startup finansını, istemci taraflı ekstre ayrıştırmayı, proje tezgâhını, günlük odak akışlarını ve **MCP tabanlı yapay zekâ entegrasyonunu** öngörülebilir, modüler ve atomik yapıda birleştiren yönetim sistemi.

---

## 📸 Arayüz Turu

### Günlük Odak Merkezi (`/today`) & Finans Kokpiti (`/`)
| Günlük Odak (`/today`) | Finans & Varlık Kokpiti (`/`) |
|:---:|:---:|
| ![Bugün Merkezi](docs/screenshots/01_today_hub.png) | ![Genel Bakış Kokpiti](docs/screenshots/02_dashboard_cockpit.png) |

| İşlem Defteri (`/transactions`) | Kredi Kartları & Ekstre Trendi (`/cards`) |
|:---:|:---:|
| ![İşlem Defteri](docs/screenshots/03_transactions.png) | ![Kredi Kartları](docs/screenshots/04_assets_cards.png) |

| Borç, Alacak & FIFO Ödeme (`/debts`) | Proje Tezgâhı & Fikir Havuzu (`/projects`) |
|:---:|:---:|
| ![Borç ve Alacak Yönetimi](docs/screenshots/05_budget_debts.png) | ![Proje Tezgâhı](docs/screenshots/06_projects_workspace.png) |

| Aylık Ajanda & Yıllık Hedefler (`/agenda`) | Mobil Odak Görünümü (`/today`) |
|:---:|:---:|
| ![Ajanda ve Hedefler](docs/screenshots/07_agenda_goals.png) | ![Mobil Bugün Görünümü](docs/screenshots/08_mobile_today.png) |

---

## 🛡️ Mühendislik Öne Çıkanları

- **Bağımsız Modüller & Kapsam Ayrımı (`entity_scope`):** Hesaplar, kredi kartları, borçlar, gelirler, abonelikler ve yatırımlar `personal`, `startup` ve `shared` kapsamlarıyla izlenir. Modüller birbirinin bakiyesini gizli yan etkilerle bozmaz.
- **%100 İstemci Taraflı Ekstre Ayrıştırıcı:** Banka ve kredi kartı ekstreleri (`PDF`, `CSV`, `XLSX`) sunucuya gönderilmeden tarayıcı belleğinde (`pdfjs-dist`, `xlsx`) ayrıştırılır. Akbank Axess Type3 glif dekoderi, Türkçe karakter restorasyonu, `observed_balance` anlık görüntüsü ve parmak izi tekilleştirme içerir.
- **Kuruş Hassasiyetli Finans Motoru & 10 Kategorili Matris:** IEEE-754 kayan nokta sapmalarına karşı sabit kuruş hassasiyeti (`round2`), 10 kategorili aylık harcama matrisi, 30 günlük nakit akışı radarı, 6 aylık yük projeksiyonu ve çoklu döviz/altın birimli (`TRY`, `USD`, `EUR`, `GRAM_ALTIN`, `CEYREK_ALTIN`) FIFO borç kapatma.
- **Özel MCP Sunucusu & OAuth 2.1 (`/api/mcp`):** `@modelcontextprotocol/sdk` tabanlı Streamable HTTP sunucusu; 25 araç, `pusula://context/life-md` kaynağı, 3 hazır iş akışı promptu, PAT (SHA-256) + OAuth 2.1 doğrulama, tekil işlem tutar korkuluğu, idempotency anahtarları ve denetim günlüğü (`mcp_audit_logs`) sunar.
- **Atomik PostgreSQL RPC'leri & PGlite Doğrulaması:** Çok adımlı finansal mutasyonlar ve yedek geri yüklemeleri 11 atomik PL/pgSQL RPC üzerinden çalışır ve tüm 45 SQL migrasyonu gerçek gömülü PostgreSQL (`@electric-sql/pglite`) üzerinde test edilir.

---

## 🧩 Modül Ekosistemi

| Grup | Modül | Rotalar | Açıklama |
| :--- | :--- | :--- | :--- |
| **Genel** | **Bugün** | `/today` | Günlük odak skoru, ajanda görevleri, rutinler, hızlı not, 30 sn akşam check-in ve haftalık kapanış. |
| | **Genel Bakış** | `/` | Kişisel/Startup net varlık, aylık gelir-gider dengesi, 30 günlük nakit radarı ve 6 aylık planlı yük. |
| **Finans** | **Hareketler** | `/transactions`, `/import`, `/imports` | Keyset (imleç) tabanlı işlem defteri, 10 kategorili harcama matrisi, ekstre yükleme ve atomik geri alma. |
| | **Varlıklar** | `/accounts`, `/cards`, `/investments` | Banka/nakit hesaplar, kart limit ve ekstre trendleri, canlı kur destekli yatırım portföyü. |
| | **Bütçe** | `/incomes`, `/subscriptions`, `/debts` | Sabit/değişken gelirler, abonelik yenileme günleri, çoklu birimli borç/alacak ve FIFO toplu ödeme. |
| **Çalışma** | **Projeler** | `/projects`, `/projects/[slug]` | Maks. 2 aktif proje sınırı (Focus Gate), Fikir Havuzu (`Fikir`), Markdown şartname ve opsiyonel finans atfı. |
| | **Ajanda** | `/agenda` | Aylık takvim, günlük odak, görev havuzu, Pomodoro/kronometre zamanlayıcı ve Yıllık Hedefler. |
| **Kişisel** | **Rutinler** | `/routines` | Zaman bloklu alışkanlıklar, 30 günlük tutarlılık görünümü, 5 durumlu log ve seri takibi. |
| | **Günlük** | `/journal` | XSS korumalı Markdown seyir defteri, ruh hali etiketleri ve şablonlar. |
| **Sistem** | **Veri & Yedekleme** | `/vault` | `life.md` AI bağlam üreticisi ve tam JSON yedekleme / geri yükleme / defter birleştirme. |
| | **Ayarlar** | `/settings` | Profil, MCP sunucu yönetimi (kill-switch, limitler, PAT anahtarları, OAuth kapsamları ve audit log). |

---

## 🛠️ Teknoloji Yığını

- **Runtime:** Node.js `>= 20.x` (Önerilen: Node 22 LTS)
- **Frontend:** Next.js `16.3.5` (App Router, Turbopack), React `19`, TypeScript `5.7`, Tailwind CSS `3.4`, Lucide Icons
- **Backend / Veritabanı:** Supabase (PostgreSQL, Auth, Row Level Security, 11 Atomik PL/pgSQL RPC)
- **AI / MCP Entegrasyonu:** `@modelcontextprotocol/sdk` (Streamable HTTP, OAuth 2.1 Discovery, Zod)
- **Ekstre & Doküman İşleme:** `pdfjs-dist` (Client-side PDF), `xlsx` (CSV/Excel), `marked`
- **Test & Kalite:** Vitest (`39` test dosyası, `@electric-sql/pglite` gerçek Postgres testleri dahil) + Playwright E2E (`tests/e2e/qa.spec.ts`)

---

## 🚀 Kurulum ve Başlangıç

### 1. Gereksinimler
- Node.js `v20.0.0` veya üzeri
- Bir Supabase projesi (PostgreSQL veritabanı)

### 2. Ortam Değişkenleri
[`.env.example`](.env.example) dosyasını `.env.local` olarak kopyalayıp kendi proje bilgilerinizle doldurun:

```bash
cp .env.example .env.local
```

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here

# Sunucu / MCP İşlemleri (PAT doğrulama ve atomik MCP çağrıları için)
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here

# Uygulama Baz URL'i (OAuth 2.1 / MCP keşfi için)
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

> **Güvenlik Notu:** `SUPABASE_SERVICE_ROLE_KEY` yalnızca sunucu tarafında (MCP PAT doğrulama akışı) kullanılır; asla istemci koduna veya git geçmişine eklenmemelidir.

### 3. Veritabanı Şeması
[`supabase/migrations/`](supabase/migrations/) dizininde `001` ile `044` arasında sıralanmış **45 adet SQL migrasyon dosyası** yer alır.

```bash
# Supabase CLI ile veritabanına uygulamak için:
supabase db push
```

*(Alternatif olarak Supabase Dashboard → SQL Editor üzerinden dosyaları sırayla çalıştırabilirsiniz.)*

### 4. Çalıştırma ve Doğrulama Komutları
```bash
# Bağımlılıkları yükle
npm install

# Geliştirme sunucusunu başlat (http://localhost:3000)
npm run dev

# Tip denetimi (TypeScript)
npm run typecheck

# ESLint denetimi (0 uyarı)
npm run lint

# Birim, parser, MCP ve PGlite veritabanı testleri
npm test

# Uçtan uca tarayıcı testi (yerel mock fixture ile)
npx playwright test

# Üretim derlemesi
npm run build
```

---

## 📚 Mimari & Tasarım Dokümanları

Pusula'nın tüm teknik dokümantasyonu [`docs/`](docs/) dizininde toplanmıştır:

1. 🎯 [**Vizyon & Zihinsel Model** (`docs/VISION.md`)](docs/VISION.md) — Bağımsız modül felsefesi, Focus Gate ve AI iş birliği ilkeleri.
2. 🏛️ [**Sistem Mimarisi & Akışlar** (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md) — 5 gruplu modül yapısı, ER diyagramı, ekstre/bütçe/kapsam dinamikleri.
3. 🗄️ [**Veritabanı Şeması & Güvenlik** (`docs/DATABASE_SCHEMA.md`)](docs/DATABASE_SCHEMA.md) — 24 tablo, RLS politikaları, 11 atomik RPC ve 45 SQL migrasyonu.
4. 🤖 [**MCP Sunucusu & OAuth 2.1** (`docs/MCP_SERVER.md`)](docs/MCP_SERVER.md) — `/api/mcp`, 25 araç, 3 prompt, güvenlik korkulukları ve denetim günlüğü.
5. 📄 [**Ekstre Ayrıştırma Motoru** (`docs/SPEC_PARSER.md`)](docs/SPEC_PARSER.md) — İstemci taraflı PDF/CSV/XLSX ayrıştırma, Axess glif dekoderi ve uzlaştırma.
6. 🧪 [**Test Stratejisi** (`docs/TESTING_STRATEGY.md`)](docs/TESTING_STRATEGY.md) — Vitest, PGlite gerçek Postgres testleri ve Playwright E2E mimarisi.
7. 🗺️ [**Geliştirme Yol Haritası** (`docs/ROADMAP.md`)](docs/ROADMAP.md) — Tamamlanan aşamalar ve gelecek planları.

---

## 📄 Lisans

Bu proje için henüz seçilmiş bir açık kaynak lisansı bulunmamaktadır. Aksi belirtilmedikçe tüm hakları saklıdır.
