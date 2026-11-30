# Pusula — Vizyon ve Zihinsel Model

> **Bağımsız, öngörülebilir ve tam kullanıcı kontrollü kişisel finans, çalışma masası ve yaşam işletim sistemi.**

---

## 1. Problem: Geliştirici ve Bağımsız Kurucunun Bağlam Dağınıklığı

Tek başına ürün geliştiren yazılımcılar ve bağımsız üreticiler günlük hayatta üç farklı katmanı aynı anda yönetmek zorundadır:

1. **Kişisel & Startup Finans Dengesi:**
   - Kişisel harcamalar ile girişim/iş giderlerinin (`entity_scope`: `personal`, `startup`, `shared`) birbirine karışmaması.
   - Banka/nakit hesaplar, kredi kartı ekstreleri, yatırım portföyü, çoklu döviz/altın birimli borç-alacak kayıtları (`TRY`, `USD`, `EUR`, `GRAM_ALTIN`, `CEYREK_ALTIN`) ve düzenli gelir/abonelik yükünün tek yerde şeffaf görünmesi.
   - *"Bu ayki beyan edilen gelirimden sabit taahhütlerimi (abonelik + bu ayın taksitleri) ve değişken harcamalarımı düştüğümde net marjım ne?"* sorusunun kuruş hassasiyetiyle yanıtlanması.

2. **Proje Portföyü & Odak Disiplini:**
   - Fikir havuzundan (`Fikir`) üretim tezgâhına (`Planlama`, `Geliştirmede`) geçen işlerin sınırlandırılması.
   - Aynı anda çok fazla projeye başlayıp yarım bırakma riskine karşı **Tezgâh Kapasite Sınırı (Focus Gate: Maksimum 2 Aktif Proje)**.
   - Karmaşık proje görev/muhasebe tabloları yerine yalın Markdown şartname (`description`), kısa özet (`summary`), sıradaki somut adım (`next_action`) ve opsiyonel sıfır-yan-etkili finansal atıf (`project_id`).

3. **Günlük Uygulama ve Yapay Zekâ İş Birliği:**
   - Her güne `/today` (**Bugün**) merkezinden başlayıp ajanda görevlerini, rutin tutarlılığını, günlük notu ve 30 saniyelik akşam check-in'ini tek akışta kapatma.
   - Tüm yaşam, proje ve finans bağlamını hem `life.md` Markdown çıktısı olarak dışa aktarma hem de **Özel MCP Sunucusu (`/api/mcp`)** üzerinden yapay zekâ asistanlarına güvenli ve denetlenebilir biçimde açma.

---

## 2. Mimari Felsefe: Bağımsız Modüller ve Kontrollü Atomiklik

Pusula, arka planda birbirinin verisini sessizce bozan karmaşık çapraz otomasyonlar yerine **şeffaf ve sınırları net modüller** üzerine kuruludur:

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                         PUSULA MODÜL EKOSİSTEMİ                              │
├────────────────────────┬─────────────────────────┬───────────────────────────┤
│  GENEL & GÜNLÜK ODAK   │  FİNANS & VARLIKLAR     │  ÇALIŞMA & KİŞİSEL        │
│                        │                         │                           │
│ • Bugün (/today)       │ • Hareketler & Matris   │ • Projeler & Fikir Havuzu │
│ • Akşam Check-in       │ • Ekstre Ayrıştırıcı    │   (Maks. 2 Aktif Tezgâh)  │
│ • Haftalık Kapanış     │ • Varlıklar (Hesap,     │ • Ajanda & Yıllık Hedef   │
│ • Genel Bakış (/)      │   Kart, Yatırım)        │ • Rutinler (30 Günlük     │
│   (30 Gün Nakit Radar) │ • Bütçe (Gelir, Sabit   │   Tutarlılık)             │
│                        │   Gider, Borç/Alacak)   │ • Seyir Defteri (Günlük)  │
└────────────────────────┴─────────────────────────┴───────────────────────────┘
```

### Temel Tasarım İlkeleri

1. **İzole ve Kontrollü Veri Akışı:**
   - Bir banka ekstresi içe aktarıldığında `observed_balance` anlık görüntüsü ve ekstre etkileri (`financial_effects`) izlenebilir şekilde kaydedilir; tek tıkla atomik geri alma (`rollback_statement_import`) yapılabilir.
   - Projeler kendi yaşam döngüsünde yaşar; hareketlere, aboneliklere veya gelirlere bağlanan `project_id` yalnızca raporlama/atıf amaçlıdır, hesap bakiyelerini gizli yan etkilerle değiştirmez.

2. **Kuruş Hassasiyeti ve Çift Sayım Koruması:**
   - Tüm finansal hesaplamalar IEEE-754 kayan nokta hatalarını önlemek amacıyla `round2` (kuruş hassasiyeti) ile yürütülür.
   - Kredi kartı borç ödemeleri ve hesaplar arası transferler `Hariç` analiz grubunda tutularak tüketim toplamlarında ve aylık harcama matrisinde ikinci kez sayılmaz.

3. **Odak Kapasitesi Kapısı (Focus Gate):**
   - `Planlama` ve `Geliştirmede` durumundaki aktif projeler en fazla **2** ile sınırlandırılarak çalışma masası odağı korunur; fikirler `Fikir` durumunda bekler ve tek tıkla tezgâha alınır.

4. **İstemci Öncelikli Gizlilik & Veri Sahipliği:**
   - PDF, CSV ve XLSX ekstreleri sunucuya yüklenmeden doğrudan tarayıcı belleğinde (`pdfjs-dist`, `xlsx`) ayrıştırılır.
   - Kullanıcı tüm verisini `/vault` (**Veri & Yedekleme**) ekranından tam JSON olarak dışa aktarabilir, birleştirebilir veya geri yükleyebilir.
   - Yapay zekâ erişimleri kapsam bazlı yetki (`read`, `write:life`, `write:finance`), tekil tutar limiti, hız sınırı, idempotency ve tam denetim günlüğü (`mcp_audit_logs`) altında çalışır.
