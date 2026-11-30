import type { MerchantMapping } from '@/types/database'
import {
  normalizeSpendingCategory,
  type SpendingCategory,
} from '@/lib/spending-categories'

interface BuiltInMerchantPattern {
  pattern: RegExp
  name: string
  group: 'Kişisel' | 'İş' | 'Finansman' | 'Hariç'
  category: SpendingCategory | null
  type?: string
  recurrence?: string
}

// Built-in Turkish merchant normalization & category dictionary
// Order matters: exclusions & fees first, specific brands before generic keyword fallbacks.
const DEFAULT_PATTERNS: BuiltInMerchantPattern[] = [
  // 1. Payments / Transfers (Hariç - Excluded from spending)
  { pattern: /ÖDEME\s*-\s*ENPARA|ODEME\s*-\s*ENPARA/i, name: 'Kart Ödemesi (Enpara)', group: 'Hariç', category: null, type: 'Kart Ödemesi' },

  // Investments / Brokerages / Precious Metals / Crypto (Hariç)
  { pattern: /M[İI]DAS\s*MENKUL|\bM[İI]DAS\b/i, name: 'Midas Yatırım', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /Z[İI]RAAT\s*YATIRIM/i, name: 'Ziraat Yatırım', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /GARANT[İI]\s*YATIRIM/i, name: 'Garanti Yatırım', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /[İI][ŞS]\s*YATIRIM/i, name: 'İş Yatırım', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /YAPI\s*KRED[İI]\s*YATIRIM/i, name: 'Yapı Kredi Yatırım', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /VAKIF\s*YATIRIM/i, name: 'Vakıf Yatırım', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /QNB\s*F[İI]NANS[İI]NVEST|F[İI]NANS\s*YATIRIM/i, name: 'QNB Finansinvest', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /B[İI]NANCE/i, name: 'Binance', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /BTCTURK|BTC\s*T[ÜU]RK/i, name: 'BtcTurk', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /PAR[İI]BU/i, name: 'Paribu', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /ALTIN\s*ALI[ŞS]|KIYMETL[İI]\s*MADEN/i, name: 'Altın / Kıymetli Maden Alımı', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /FON\s*ALI[ŞS]|TEFAS|YATIRIM\s*FONU/i, name: 'Yatırım Fonu Alımı', group: 'Hariç', category: null, type: 'Transfer' },
  { pattern: /D[ÖO]V[İI]Z\s*ALI[ŞS]/i, name: 'Döviz Alımı', group: 'Hariç', category: null, type: 'Transfer' },

  // 2. Financing / Interest / Banking Fees & Tax
  { pattern: /FA[İI]Z|BSMV|KKDF|GEC[İI]KME|AKD[İI]/i, name: 'Banka Faiz / Masraf', group: 'Finansman', category: 'Finansman & Vergi', type: 'Finansman/Masraf' },
  { pattern: /RIHTIM VE VERASET|VERG[İI]\s*DA[İI]RES[İI]|VERASET/i, name: 'Rıhtım ve Veraset V.D.', group: 'Kişisel', category: 'Finansman & Vergi' },

  // 3. Supermarkets / Groceries
  { pattern: /B[İI]M\b|\bB\s+M\b/i, name: 'BİM', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /A101\b/i, name: 'A101', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /[ŞS]OK\b|\b12037\b/i, name: 'ŞOK', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /HAKMAR/i, name: 'Hakmar Market', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /M[İI]GROS/i, name: 'Migros', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /F[İI]LE/i, name: 'File Market', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /CARREFOUR/i, name: 'CarrefourSA', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /TARIM\s*KRED/i, name: 'Tarım Kredi Kooperatifi', group: 'Kişisel', category: 'Süpermarket & Market' },

  // 4. Tech / Software / Subscriptions & SaaS
  { pattern: /CURSOR/i, name: 'Cursor Pro', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /OPENAI|CHATGPT/i, name: 'ChatGPT Plus (OpenAI)', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /GAMMA\.APP/i, name: 'Gamma App', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /FACEBK|FACEBOOK/i, name: 'Meta / Facebook Ads', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /GOOGLE.*WORKSPACE/i, name: 'Google Workspace', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /GOOGLE.*WHATSAPP/i, name: 'WhatsApp Business', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /GOOGLE\s*\*?\s*GOOGLE\*?\s*ONE|GOOGLE\s+ONE/i, name: 'Google One', group: 'Kişisel', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /CANVA/i, name: 'Canva', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /YENGE[ÇC]\.CO/i, name: 'Yengeç.co Entegrasyon', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /HOSTINGER/i, name: 'Hostinger', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /AWS|AMAZON WEB/i, name: 'AWS Cloud', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /VERCEL/i, name: 'Vercel', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /SUPABASE/i, name: 'Supabase', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /GITHUB/i, name: 'GitHub', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /CLAUDE|ANTHROPIC/i, name: 'Anthropic Claude', group: 'İş', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /MICROSOFT\*STORE|MICROSOFT\s*365/i, name: 'Microsoft Store', group: 'Kişisel', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /SPOTIFY/i, name: 'Spotify', group: 'Kişisel', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /NETFLIX/i, name: 'Netflix', group: 'Kişisel', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /YOUTUBE/i, name: 'YouTube Premium', group: 'Kişisel', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },
  { pattern: /APPLE\.COM/i, name: 'Apple', group: 'Kişisel', category: 'Online Abonelik & SaaS' },
  { pattern: /AMAZON.*PRIME/i, name: 'Amazon Prime', group: 'Kişisel', category: 'Online Abonelik & SaaS', recurrence: 'Düzenli' },

  // 5. Food & Cafe (specific before generic marketplaces)
  { pattern: /TRENDYOL\s*YEMEK/i, name: 'Trendyol Yemek', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /GET[İI]R\s*YEMEK/i, name: 'GetirYemek', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /YEMEK\s*SEPET[İI]?|YEMEKPAY/i, name: 'Yemeksepeti', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /FRINK/i, name: 'Frink Kahve', group: 'Kişisel', category: 'Yeme & İçme', recurrence: 'Düzenli' },
  { pattern: /STARBUCKS/i, name: 'Starbucks', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /CAFE CELON/i, name: 'Cafe Celon', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /ALWAYS CAFE/i, name: 'Always Cafe', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /WAFFLE Y[İI]YEL[İI]M/i, name: 'Waffle Yiyelim', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /ALMIRA PASTA/i, name: 'Almira Pasta', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /[ÖO]Z\s*K[ÖO][ŞS]EBA[ŞS]I/i, name: 'Öz Köşebaşı', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /AZ[İI]MO[ĞG]LU|AZ\s*MOLU/i, name: 'Azimoğlu Çiğköfte', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /FARKETMEZ RESTORAN/i, name: 'Farketmez Restoran', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /HBS RESTORAN/i, name: 'HBS Restoran', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /SARIYER B[ÖO]REK/i, name: 'Meşhur Sarıyer Börekçisi', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /\bP\s+DEM\b|P[İI]DEM/i, name: 'Pidem', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /EMAAR[-\s]*B[ÜU]FE/i, name: 'Emaar Büfe', group: 'Kişisel', category: 'Yeme & İçme' },

  // 6. Clothing & Accessories
  { pattern: /DER[İI]MOD/i, name: 'Derimod', group: 'Kişisel', category: 'Giyim & Aksesuar' },
  { pattern: /GENCALLAR/i, name: 'Gencallar Giyim', group: 'Kişisel', category: 'Giyim & Aksesuar' },
  { pattern: /MAV[İI]\s*JEANS/i, name: 'Mavi Jeans', group: 'Kişisel', category: 'Giyim & Aksesuar' },
  { pattern: /LC\s*WAIKIKI|DEFACTO|KOTON|ZARA|MANGO|BERSHKA|PULL&BEAR|\bFLO\b/i, name: 'Giyim / Mağaza', group: 'Kişisel', category: 'Giyim & Aksesuar' },

  // 7. Online Shopping & Retail
  { pattern: /GET[İI]R/i, name: 'Getir', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /TRENDYOL/i, name: 'Trendyol', group: 'Kişisel', category: 'Online Alışveriş & Perakende' },
  { pattern: /HEPS[İI]BURADA|HEPS[İI]PAY/i, name: 'Hepsiburada', group: 'Kişisel', category: 'Online Alışveriş & Perakende' },
  { pattern: /IDEF[İI]X/i, name: 'idefix', group: 'Kişisel', category: 'Online Alışveriş & Perakende' },
  { pattern: /AMAZON/i, name: 'Amazon', group: 'Kişisel', category: 'Online Alışveriş & Perakende' },
  { pattern: /GRATIS/i, name: 'Gratis', group: 'Kişisel', category: 'Online Alışveriş & Perakende' },
  { pattern: /MRDIY|MR\.DIY/i, name: 'MR.DIY', group: 'Kişisel', category: 'Online Alışveriş & Perakende' },

  // 8. Health & Sports
  { pattern: /ATASUN\s*OPT[İI]K|OPT[İI]K/i, name: 'Atasun Optik', group: 'Kişisel', category: 'Sağlık & Spor' },
  { pattern: /MASK\s*F[İI]TNESS/i, name: 'Mask Fitness', group: 'Kişisel', category: 'Sağlık & Spor' },
  { pattern: /ECZANE/i, name: 'Eczane', group: 'Kişisel', category: 'Sağlık & Spor' },

  // 9. Education & Exams
  { pattern: /[ÖO]L[ÇC]ME\s*SE[ÇC]ME|[ÖO]SYM/i, name: 'ÖSYM (Ölçme Seçme)', group: 'Kişisel', category: 'Eğitim & Sınav' },
  { pattern: /\bN\s+VERS\s+T|[ÜU]N[İI]VERS[İI]TE/i, name: 'Üniversite', group: 'Kişisel', category: 'Eğitim & Sınav' },

  // 10. Entertainment & Travel
  { pattern: /ASKERO[ĞG]LU|ASKEROLU/i, name: 'Askeroğlu Turizm', group: 'Kişisel', category: 'Eğlence & Seyahat' },
  { pattern: /^GAME\/\/|STEAM|PLAYSTATION|XBOX|NINTENDO/i, name: 'Oyun & Eğlence', group: 'Kişisel', category: 'Eğlence & Seyahat' },

  // 11. Transport & Fuel
  { pattern: /[İI]STANBULKART/i, name: 'İstanbulkart', group: 'Kişisel', category: 'Ulaşım & Akaryakıt' },
  { pattern: /UBER|B[İI]TAKS[İI]/i, name: 'Uber', group: 'Kişisel', category: 'Ulaşım & Akaryakıt' },
  { pattern: /OPET|SHELL|PETROL\s*OF[İI]S|\bBP\b|TOTALENERG|AKARYAKIT|\bHGS\b|\bTHY\b|PEGASUS|OB[İI]LET/i, name: 'Ulaşım / Akaryakıt', group: 'Kişisel', category: 'Ulaşım & Akaryakıt' },

  // 12. Telecom & Utilities
  { pattern: /T[ÜU]RK\s*TELEKOM|TT\s*MOB[İI]L/i, name: 'Türk Telekom', group: 'Kişisel', category: 'Fatura & İletişim', recurrence: 'Düzenli' },
  { pattern: /TURKCELL/i, name: 'Turkcell', group: 'Kişisel', category: 'Fatura & İletişim', recurrence: 'Düzenli' },
  { pattern: /VODAFONE/i, name: 'Vodafone', group: 'Kişisel', category: 'Fatura & İletişim', recurrence: 'Düzenli' },
  { pattern: /[İI]GDA[ŞS]|[İI]SK[İI]|ENERJ[İI]SA|TURKNET|SUPERONLINE/i, name: 'Fatura / Altyapı', group: 'Kişisel', category: 'Fatura & İletişim', recurrence: 'Düzenli' },

  // 13. Generic Turkish Keyword Fallbacks (keep at the very bottom)
  { pattern: /AKARSU GIDA/i, name: 'Akarsu Gıda', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /KNC GIDA/i, name: 'KNC Gıda', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /AVRUPA ALKOLL/i, name: 'Avrupa Alkollü İçecekler', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /RESTORAN|CAFE|KAFE|KAHVE|PASTANE|B[ÖO]REK|KEBAP|D[ÖO]NER|FIRIN|B[ÜU]FE/i, name: 'Yeme & İçme', group: 'Kişisel', category: 'Yeme & İçme' },
  { pattern: /MARKET|S[ÜU]PERMARKET|GIDA|MANAV|KASAP/i, name: 'Market / Gıda', group: 'Kişisel', category: 'Süpermarket & Market' },
  { pattern: /G[İI]Y[İI]M|AYAKKABI|BUT[İI]K/i, name: 'Giyim', group: 'Kişisel', category: 'Giyim & Aksesuar' },
  { pattern: /HASTANE|KL[İI]N[İI]K|DOKTOR|F[İI]TNESS|MACFIT|SPOR\s*SALON/i, name: 'Sağlık / Spor', group: 'Kişisel', category: 'Sağlık & Spor' },
  { pattern: /OTEL|HOTEL|TUR[İI]ZM|S[İI]NEMA|B[İI]LET[İI]X|PASSO/i, name: 'Eğlence / Seyahat', group: 'Kişisel', category: 'Eğlence & Seyahat' },
  { pattern: /K[İI]RA\b|A[İI]DAT|IKEA|KO[ÇC]TA[ŞS]|BAUHAUS/i, name: 'Ev / Kira / Aidat', group: 'Kişisel', category: 'Ev & Kira / Aidat' },
]

function findBuiltInPattern(rawDescription: string): BuiltInMerchantPattern | null {
  for (const p of DEFAULT_PATTERNS) {
    if (p.pattern.test(rawDescription)) {
      return p
    }
  }
  return null
}

export function matchMerchant(
  rawDescription: string,
  userMappings: MerchantMapping[] = []
): {
  merchant: string
  analysis_group: 'Kişisel' | 'İş' | 'Finansman' | 'Hariç'
  category: SpendingCategory | null
  type?: string
  recurrence?: string
} {
  const upperRaw = rawDescription.toLocaleUpperCase('tr-TR').trim()
  const builtIn = findBuiltInPattern(rawDescription)

  // 1. Check user custom mappings first (highest priority)
  for (const m of userMappings) {
    if (m.raw_pattern && upperRaw.includes(m.raw_pattern.toLocaleUpperCase('tr-TR'))) {
      return {
        merchant: m.merchant_name,
        analysis_group: m.default_group,
        category: normalizeSpendingCategory(m.default_category) ?? builtIn?.category ?? null,
        type: m.default_group === 'Hariç' ? 'Transfer' : 'Harcama',
      }
    }
  }

  // 2. Check built-in patterns
  if (builtIn) {
    return {
      merchant: builtIn.name,
      analysis_group: builtIn.group,
      category: builtIn.category,
      type: builtIn.type || (builtIn.group === 'Hariç' ? 'Transfer' : 'Harcama'),
      recurrence: builtIn.recurrence,
    }
  }

  // 3. Fallback: clean raw description into a readable merchant name
  const cleaned = rawDescription
    .replace(/^\d{2}\/\d{2}(?:\/\d{2,4})?\s+/i, '')
    .replace(/^SONRADAN\s+TAKS[İI]T\s+/i, '')
    .replace(/^(?:IYZICO|İYZİCO)\/(?:DL\s+)?/i, '')
    .replace(/^(?:PARAM|PAYTR|YEMEKPAY|NKOLAY|MOKA|SIPAY|SİPAY)\//i, '')
    .replace(/^(?:HEPS[İI]PAY)\s*\/\s*(?:HEPS[İI]PAY\s+)?/i, '')
    .replace(/^(?:ÖDEAL|ODEAL|DEAL)\/\//i, '')
    .replace(/\s+\d+\.\s*TAKS[İI]T\b.*$/i, '')
    .replace(/\s+\d+\.TAK\b.*$/i, '')
    .replace(/\s+\bTR\b\s*$/i, '')
    .replace(/\s+[İI]{2,}STANBUL\b|\s+ISTANBUL\b|\s+İSTANBUL\b/gi, '')
    .replace(/\(\d+\/\d+\)/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  return {
    merchant: cleaned || rawDescription,
    analysis_group: 'Kişisel',
    category: null,
  }
}
