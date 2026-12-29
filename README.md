# Gramaj Hesap (Esnaf)

Esnaf (manav, şarküteri, kuruyemişçi, kasap vb.) için ürün ve gramaj hesaplama uygulaması.  
PWA (offline-first) olarak çalışır, veriler cihazda **IndexedDB**'de saklanır.

## Hızlı Başlangıç (Windows / PowerShell)

```powershell
cd C:\Users\yusuf\OneDrive\Desktop\Esnaf-Gramaj
npm install
npm run dev
```

Tarayıcıda terminalde çıkan adresi aç (genelde `http://localhost:5173`).

## Komutlar

- `npm run dev` — geliştirme sunucusu
- `npm run build` — TypeScript kontrol + üretim build
- `npm run preview` — build önizleme

## Proje Durumu

- **Faz 1 (MVP):** Tamamlandı
- **Faz 2:** Satış geçmişi/ödeme/rapor/yedekleme (planlandı)
- **Faz 3:** Fiş/stok/indirim/adet birimi (planlandı)

Detaylı plan: `docs/plan-v2.md`  
Yapılacaklar: `TODO.md`  
Teknik kararlar: `KARARLAR.md`

## Önemli Kurallar (AI/katkı verenler için)

- Tutarlar **kuruş (integer)** olarak hesaplanır/saklanır.
- Birim fiyatlar **1/10000 TL (integer)** olarak saklanır.
- Gramaj `0,1 g` hassasiyetindedir (gram-tenths).
- JavaScript `float` ile para toplanmaz.
- Türkçe arayüz; kod tanımlayıcıları İngilizce.
- Değişiklikten sonra `npm run build` çalıştırılır.

## Klasörler

- `src/utils/money.ts` — para/gramaj hesaplama yardımcıları
- `src/db.ts` — Dexie/IndexedDB şeması ve varsayılanlar
- `src/App.tsx` — ekranlar (Satış/Ürünler/Kategoriler)
- `src/index.css` — stil
- `vite.config.ts` — PWA ayarları
