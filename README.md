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
- `npm test` — testler
- `npm run lint` — kod denetimi
- `npm run build` — TypeScript kontrol + üretim build
- `npm run preview` — build önizleme

## Özellikler

- Gram/kg/adet satış, dara, ters hesaplama, indirim, parçalı ödeme, bilgi fişi, barkod okuyucu
- Ürün, stok, sabah fiyat listesi, alınacaklar listesi, fiyat etiketi
- Mal alışı ve toptancı borcu
- Veresiye defteri, müşteri limiti, geciken borçlar
- Kasa, gider ve gün sonu; dönem raporları ve ürün kârı
- PIN kilidi, yedekleme, çevrimdışı çalışma

Canlı adres: https://esnaf-gramaj.vercel.app (`main` dalı)
Deneme rehberi: `docs/deneme-rehberi.md`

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

- `src/domain/money.ts` — para/gramaj hesaplama yardımcıları
- `src/db.ts` — Dexie/IndexedDB şeması ve varsayılanlar
- `src/services/` — kayıt işlemleri
- `src/pages/`, `src/components/` — ekranlar
- `src/index.css` — stil
- `vite.config.ts` — PWA ayarları
