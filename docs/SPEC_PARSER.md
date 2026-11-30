# Pusula — Ekstre Ayrıştırma Motoru Spesifikasyonu (`src/lib/parser`)

Bu doküman, Türk bankalarının (Enpara, Akbank, Ziraat Bankası, Garanti BBVA vb.) kredi kartı ve vadesiz hesap ekstrelerinin **%100 istemci tarafında** nasıl ayrıştırıldığını, glif hatalarının nasıl onarıldığını ve atomik içe aktarım akışını tanımlar.

---

## 1. Boru Hattı ve Modül Yapısı

Ekstre dosyaları (PDF, CSV, XLSX) sunucuya yüklenmez; tarayıcı belleğinde işlenir ve kullanıcı onayından sonra atomik RPC ile veritabanına yazılır:

```mermaid
flowchart LR
    A["PDF / CSV / XLSX"] --> B["extract-pdf / extract-csv"]
    B --> C["axess-decoder + turkish-cleaner"]
    C --> D["index (Kart) / extract-bank-account (Vadesiz)"]
    D --> E["merchant-matcher + reconciler"]
    E --> F["Onay Ekranı (/import)"]
    F --> G["import-service -> fn_commit_statement_import_atomic"]
```

| Dosya | Sorumluluk |
| :--- | :--- |
| `extract-pdf.ts` | `pdfjs-dist` ile X-koordinat bazlı yatay sütun sıralaması ve sayfa metni çıkarma |
| `extract-csv.ts` | Dinamik `xlsx` import'u ile CSV/XLS/XLSX başlık tespiti ve satır ayrıştırma |
| `axess-decoder.ts` | Akbank Axess Type3 font kaymalı bayt kodlarının tersine mühendislik karakter tablosu |
| `turkish-cleaner.ts` | PDF'ten düşen Türkçe gliflerin (Ö, Ş, İ, Ğ, Ü, Ç) ve bozuk karakterlerin restorasyonu |
| `index.ts` | Kredi kartı banka/dönem tespiti (`detectBankAndMetadata`), satır regex ayrıştırma (`parseStatementLines`) ve giriş noktası (`parseStatementFile`) |
| `extract-bank-account.ts` | Vadesiz hesap ekstrelerinde çift sütun (Tutar + Bakiye), çok satırlı FAST açıklamaları ve `closing_balance` (`observed_balance`) çıkarımı |
| `merchant-matcher.ts` | Kullanıcı kuralları (`merchant_mappings`) + yerleşik Türkiye işyeri kataloğu (`data/tr/merchants.json`) ile normalizasyon |
| `reconciler.ts` | Banka giriş/çıkış hareketleri için akıllı uzlaştırma (kart ödemesi, yatırım transferi, aile desteği vs. normal gelir/gider) |
| `utils.ts` | Esnek tutar/bakiye ayrıştırma (`parseFlexibleAmount`, `parseFlexibleBalance`), Windows-1254 düzeltme ve IBAN/banka tespiti |

---

## 2. Çözdüğü Kritik Problemler

1. **PDF Font Glif Kayıpları & Axess Type3 Kodlaması:**
   - Bazı banka PDF'leri Türkçe karakterleri boşluk veya özel Type3 glif kodlarıyla üretir.
   - `axess-decoder.ts` ve `turkish-cleaner.ts`, satırları ayrıştırma öncesinde temizler (ör. ` deme - Enpara` ➔ `Ödeme - Enpara`, `OK 12037` ➔ `ŞOK 12037`).
2. **Taksitli İşlemlerde Ana Tutar vs. Dönem Tutarı:**
   - Parantez içinde toplam işlem tutarı yazan satırlarda yalnızca döneme yansıyan son sütun tutarı alınır ve `Taksit (X/Y)` bilgisi `recurrence` alanına işlenir.
3. **Çift Sayım Koruması (No Double-Counting):**
   - Kredi kartı ekstresindeki ödeme satırları (`Ödemeniz`, `Teşekkür`, `Ödeme - Enpara` vb.) otomatik olarak `Kart Ödemesi` / `Hariç` işaretlenir ve varsayılan seçim dışı bırakılır.
4. **Banka Hesaplarında `observed_balance` Anlık Görüntüsü:**
   - Vadesiz hesap ekstresi içe aktarıldığında `closing_balance` tespit edilir ve `account_balance_snapshots` üzerinden hesap bakiyesi tutarlı biçimde güncellenir.
5. **İdempotent Parmak İzi & Geri Alma (`import-identity.ts`, `import-service.ts`):**
   - Her işlem satırı için `source_fingerprint` / `weak_fingerprint` üretilerek mükerrer ekstre yüklemelerinde çakışma tespiti yapılır.
   - Kullanıcı tam hareket aktarımı veya sadece kart özeti (`summary_only`) modunu seçebilir; yüklenen tüm ekstreler `/imports` ekranından atomik olarak geri alınabilir.
