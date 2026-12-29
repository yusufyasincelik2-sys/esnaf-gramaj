# Esnaf-Gramaj — 8 Karakterli Koalisyon Master Geliştirme Planı (v2)

> **Tarih:** 19 Aralık 2026  
> **Kapsam:** `C:\Users\yusuf\OneDrive\Desktop\Esnaf-Gramaj` (Faz 1–3 + Faz A–D sonrası güncel kod tabanı)  
> **Süreç:** 8 farklı uzman karakterle **4 Turlu Koalisyon** — Tur 1 (Bağımsız Denetim) → Tur 2 (Çapraz Çatışma) → Tur 3 (Çözüm Mimarisi Derinleştirme) → Tur 4 (Nihai Oylama & Çıkış Kapıları: **8/8 ONAY**)

---

## 1. Koalisyon Kadrosu ve Roller

| # | Karakter | Temsil Ettiği Perspektif |
|---|---|---|
| 1 | **Manav & Pazar Tezgahı Esnafı** | Yoğun kuyruk hızı, tek elle/ıslak parmakla kullanım, güneş altı okunurluk, hızlı gramaj & numpad |
| 2 | **Şarküteri & Kuruyemişçi Esnafı** | Dara yönetimi, açık veresiye arama/tahsilat, çoklu bacak parçalı ödeme, bilgi fişi |
| 3 | **Senior Frontend & React/TS Mimarı** | Bileşen ayrıştırma, `App.tsx` re-render izolasyonu, code splitting, UI/servis test kapsamı |
| 4 | **Veri Mühendisi & IndexedDB/Ölçek Uzmanı** | `EsnafDB` v5 indeksleri, 50.000+ satış ölçeği, `O(1)` sayaç, keyset chunked export & yıl arşivi |
| 5 | **Finans, Muhasebe & Mali Müşavir** | `BigInt` oransal kâr, veresiye tahsilat kasası, parçalı ödeme matematiği, CSV Excel sütunları, KDV sınırı |
| 6 | **PWA, Offline-First & Siber Güvenlik Mühendisi** | CSP, prototype pollution/DoS koruması, Workbox `shortcuts`, `BroadcastChannel`, HTTPS statik dağıtım |
| 7 | **Erişilebilirlik (WCAG 2.2) & Hızlı Etkileşim Tasarımcısı** | `TouchNumpad` çift klavye çözümü, `aria-live`, `role="tabpanel"`, `3:1`/`7:1` kontrast, `prefers-reduced-motion` |
| 8 | **Şeytanın Avukatı & Adversarial QA Mühendisi** | Güncel koddaki gizli bug avı, kenar durumları, regresyon riskleri ve zorunlu Release Gate'ler |

---

## 2. Güncel Kodda Tespit Edilen Kritik Bug & Teknik Borç Envanteri

### A) Doğrudan Hesaplama, Veri ve State Bug'ları
1. **`splitCashInput` + `cashRounding` Çarpışması (`SalePage.tsx:188-193`, `saleService.ts:131-139`):** `cashRounding = 1.00 TL` açıkken `0,20 TL` nakit payı UI'da engellenmiyor; "Satışı Tamamla"ya basınca `cashFinal = 0` olup hata fırlatıyor. Ayrıca `discount` değişince `splitCashKurus` sessizce `null` oluyor ve yuvarlanmış nakit payı UI'da görünmüyor.
2. **Veresiye Tahsilatının Günlük Kasaya Girmemesi (`saleService.ts:282-291`, `SalesPage.tsx:67-77, 149-152, 213`):** `settleCreditSale` tahsilat yöntemini (`cash/card/transfer`) ve `creditSettledBusinessDay` alanını kaydetmiyor. Dünkü veresiyenin bugünkü tahsilatı bugünün nakit kasasına ve `Hızlı Kasa Sayımı`'na yansımıyor; `copyEndOfDaySummary` de veresiyeyi içermiyor.
3. **`Dara Gizle` & `selectProduct` `tareOpen` Sızıntısı (`SalePage.tsx:212-220, 800-808`):** Dara kutusu gizlenince `tareInput` sıfırlanmıyor ve arka planda brütten düşmeye devam ediyor; daralı üründen darasız ürüne geçince `tareOpen` açık kalıyor; sepette `Düzenle` ile dara değiştirilemiyor.
4. **`TouchNumpad` Hedefleme, Çift Klavye ve Eksik Tuşlar (`SalePage.tsx:736-755, 790-796, 827-829`, `TouchNumpad.tsx:26`):**
   - `TouchNumpad` sadece `qtyInput`'a bağlı; `tareInput` veya `targetTlInput` odaktayken bile `qtyInput`'a yazıyor.
   - Adetli ürünlerde (`isPieceSelected`) hiç yok.
   - `allowDecimal` açıkken `C` (Temizle) tuşu kayboluyor ve `✓ Ekle` / `✓ Hesapla` onay tuşu yok.
   - `numpadOpen` açıkken input'larda `inputMode="none"` olmadığı için mobilde sistem klavyesi fırlayıp çift klavye açılıyor.
5. **Kısmi Maliyetli Satışlarda Şişirilmiş Kâr (`SalesPage.tsx:161-166`):** `knownCostRevenueTotal` ham `lineTotalKurus` topluyor; genel `discountKurus` ve `roundingKurus` maliyetli kalemlere orantılanmıyor.
6. **CSV Parçalı Ödeme & Analiz Eksikliği (`SalesPage.tsx:281-320`):** Parçalı ödemeler tek metin sütununa yazılıyor; Excel'de `=TOPLA()` ile Nakit/Kart/Havale/Veresiye kırılımı alınamıyor.
7. **`Sabah Fiyat Listesi` Taslak Kaybı & Birim Değişimi Stok Bozulması (`ProductsPage.tsx:63, 113-120, 357-385`, `App.tsx:218`):** Alt veya üst sekmeye geçilince `priceDrafts` uyarısız siliniyor; ürün düzenlemede `kg → piece` geçişi `5000 g` stoğu `5000 adet` yapıyor.
8. **Diğer Küçük Bug'lar:**
   - `applyQuickWeight` sonrası eski `targetInfo` mesajı ekranda kalıyor (`SalePage.tsx:231-238`).
   - `Serbest Kalem` (`isCustom`) adedi `3` yapılsa bile `formatItemQty` (`money.ts:205`) hep `'Serbest'` basıyor.
   - Sepet içi `Düzenle` `>50 kg` onayını (`askConfirm`) atlıyor (`SalePage.tsx:380-389`).
   - Sepeti temizle/beklet/geri çağır sonrası `splitOpen`, `splitCashInput`, `creditNote` sıfırlanmıyor (`SalePage.tsx:400-434`).
   - `SalesPage` araması `s.creditNote` içinde arama yapmıyor (`SalesPage.tsx:85-92`).

### B) Ölçek, Mimari, Güvenlik ve Erişilebilirlik Açıkları
9. **25 MB Yedek Çıkmazı (Dead-End) & 50.000 Satış Bellek Riski (`backup.ts:12-37`, `backupValidator.ts:15, 251`):** `exportAndDownloadBackup` 12.000–15.000 satışta `25 MB`'ı aşıp kendi ürettiği yedeği geri yükleyemiyor; tek seferlik `JSON.stringify` OOM riski taşıyor.
10. **`getNextSaleNoInTx` $O(N^2)$ Okuma & Sınırsız `toArray()` Çağrıları (`db.ts:252-268`, `App.tsx:48`, `SalesPage.tsx:70, 80`):**
    - Günlük satış no üretimi gün içindeki tüm satışları tekrar okuyor (`999 -> 1000` string sırası tuzağı dahil).
    - `App.tsx` kökünde `db.products.toArray()` her stok düşümünde tüm uygulamayı re-render ediyor.
    - `SalesPage.tsx` `wasteMovements` tüm geçmişi, `"Tümü"` filtresi tüm yılları sınırsız çekiyor.
11. **Monolitik Sayfalar & Eksik Testler:** `SalePage.tsx` (1.310 satır), `ProductsPage.tsx` (769 satır), `SalesPage.tsx` (656 satır); `@testing-library/react` / UI testi yok; `productService`, `categoryService`, `backup` ve `block` stok politikası test edilmemiş; `React.lazy` ve `manualChunks` yok.
12. **Güvenlik & PWA:** `index.html`'de CSP yok (`main.tsx:28-35` inline `style`/`onclick` içeriyor); `backupValidator.ts`'de `__proto__`/derinlik/dizi eleman sınırı yok; `manifest` `shortcuts` ve Workbox `ignoreURLParametersMatching` yok; `vercel.json`/`netlify.toml` yok; aynı DB versiyonlu çoklu sekme uyarısı yok.
13. **Erişilebilirlik & Mobil Ergonomi:** Mobilde `.toast-wrap` (`bottom: 76px`) ile `.sticky-cart-bar` (`bottom: 64px`) üst üste biniyor; `ProductsPage` sekmelerinde `role="tabpanel"` + ok tuşu + `.focus()` yok; normal modda kenarlıklar `1.5:1` (`< 3:1` WCAG 1.4.11); `.high-contrast` içinde hardcoded kenarlıklar ve düşük placeholder/hata kontrastı var; `prefers-reduced-motion` yok; `.btn.small` (`38px`) dokunmatikte küçük; ürün kartları alfabetik kayıyor ve favori şeridi 8'de kesiliyor.

---

## 3. Koalisyon Çapraz Tartışmaları ve Uzlaşma Kararları

| Tartışma Konusu | Çatışan Taraflar | Nihai Koalisyon Kararı (8/8 Oybirliği) |
|---|---|---|
| **Karışık Kuruyemiş Sihirbazı & Kalem İskontosu** | Şarküteri Esnafı vs. Manav & Mimar | **Kapsam Dışı.** Sepet geneli indirim + `Tutara Göre Gramaj` + `+ Serbest Tutar` yeterli; tezgah hızı korunur. |
| **Veresiye Kısmi Ödeme vs. Nakit+Veresiye Parçalı** | Şarküteri vs. Manav & Finans & Mimar | Tam taksit/cari tablosu **Kapsam Dışı**. Yerine mevcut `+ Böl` içinde 2. bacak `Kart \| Havale \| Veresiye` seçilebilir yapılır (`creditNote` dahil). |
| **25 MB Yedek Sınırı vs. 50.000 Satış** | Veri Mühendisi vs. PWA/Güvenlik | Keyfi `25 MB` bloku kaldırılır → **Keyset (`where('id').above(lastId)`) Chunked Export** + `64 MB` tavan (`25 MB` üstü onaylı) + dizi limitleri + `__proto__`/derinlik koruması + **Yıl Kapatma Arşivi**. |
| **Tek Tık Hızlı Gramaj Ekleme** | Manav Esnafı vs. QA | Opt-in ayar olarak eklenir; yalnızca **dara = 0** iken direkt ekler, **350ms debounce** uygular ve üst ortada **5 sn `Geri Al` (Undo)** toast'ı gösterir. |
| **KDV / Vergi Hesaplama** | Finans Uzmanı vs. Mimar & Esnaf | Resmi KDV matrahı **Kapsam Dışı**; fişte *"Fiyatlara KDV dahildir"* korunur, Ayarlar'da opsiyonel bilgi amaçlı *"Tahmini Ortalama KDV (%)"* seçeneği sunulur. |
| **CSS Modules vs. Tek `index.css`** | Senior Mimar & Erişilebilirlik | **Tek `src/index.css` korunur** (21 KB), tüm kenarlıklar `--border-strong` (`>= 3:1`) değişkenine bağlanır; `main.tsx` inline style/onclick temizlenir. |

---

## 4. Kesin Çözüm Mimarisi ve Uygulama Fazları

### Faz 1 — Kritik Bug Kapatma, Finansal Doğruluk ve Saha Düzeltmeleri
1. **Parçalı Ödeme & Yuvarlama (`SalePage`, `saleService`):**
   - `PaymentMethod` içine `'split'` eklenir; `+ Böl` açıldığında 2. bacak `Kart (POS) | Havale/EFT | Veresiye` seçilebilir; `Veresiye` seçilirse `creditNote` kutusu açılır.
   - `cashRounding` açıkken minimum nakit bacağı kuralı (`step / 2` altı UI ve serviste engellenir); UI'da yuvarlanmış nakit payı canlı gösterilir; indirim değişiminde geçersizleşen `splitCashInput` inline uyarılır.
2. **Veresiye Tahsilatı & Kasa Mutabakatı (`db.ts`, `saleService.ts`, `SalesPage.tsx`):**
   - `Sale` içine `creditSettledMethod?: 'cash' | 'card' | 'transfer'` ve `creditSettledBusinessDay?: string` eklenir.
   - `SalesPage` sorgusu seçili aralık için `businessDay` VE `creditSettledBusinessDay` indekslerini paralel çekip tekilleştirir (`status !== 'cancelled'` her iki günde korunur).
   - Veresiye tahsilatında yuvarlama uygulanmaz; geçmiş günün tahsilatı bugünün cirosunu şişirmeden yalnızca bugünün ilgili kasasına ve Hızlı Kasa Sayımı'na (*"Veresiye tahsilatından: +X TL"*) girer.
   - `SalesPage`'de tek tık **"Açık Veresiyeler"** filtresi ve arama kutusunda `creditNote` araması; `copyEndOfDaySummary` içine veresiye özeti eklenir.
   - CSV'ye ayrı sayısal sütunlar eklenir: `Nakit (TL)`, `Kart (TL)`, `Havale (TL)`, `Veresiye (TL)`, `Tahsilat Durumu`, `Tahsilat İş Günü`.
3. **Kısmi Maliyet Orantılaması (`SalesPage.tsx`, `saleService.ts`):**
   - `if (subtotalKurus <= 0) return 0;` guard'ıyla `divHalfUpBigInt(knownCostRevenue * total, subtotal)` üzerinden indirim ve yuvarlama maliyetli kalemlere orantılanır.
4. **Dara, Serbest Kalem, Sepet & Fiyat Listesi Bug'ları:**
   - `Dara Gizle` → `Darayı Kaldır` (`tareInput` sıfırlar); `selectProduct` darasız üründe `setTareOpen(false)` yapar; ürün formunda `tarePresets` tek tık seçilebilir; sepette `Düzenle` içinde dara da düzenlenir.
   - `applyQuickWeight` → `setTargetInfo(null)`; `Serbest Kalem` `formatItemQty` adedi gösterir (`3 adet (Serbest)`); sepet içi `Düzenle` net gramaj üzerinden `>50 kg` onayı ister; `Temizle/Beklet/Geri Çağır` `splitOpen`, `splitCashInput`, `creditNote` sıfırlar.
   - `Sabah Fiyat Listesi` taslakları korunur (altta sticky `Kaydet (N)` barı + üst sekme değişiminde kirli taslak uyarısı); ürün formunda `kg ↔ piece` birim değişiminde stok uyarısı/sıfırlama onayı verilir.

### Faz 2 — Kusursuz Tezgah Ergonomisi, `TouchNumpad` ve WCAG 2.2 Erişilebilirlik
1. **`TouchNumpad` Yeniden Tasarımı:**
   - `activeNumpadTarget: 'qty' | 'piece' | 'tare' | 'targetTl'` state'i (`onFocus` ile otomatik bağlanır, hedef etiketi numpad üstünde görünür, `onMouseDown={e => e.preventDefault()}`).
   - `numpadOpen` açıkken hedef input'larda `inputMode="none"` (asla `readOnly` değil; fiziksel klavye her zaman aktif).
   - Adetli ürünlerde (`allowDecimal={false}`) de açık; tuş takımında **`C` (Temizle)**, **`,`**, **`⌫`** ve hedefe göre **`✓ Ekle` / `✓ Hesapla`** tuşu yer alır.
   - `sr-only` `aria-live="polite"` ile girilen ham değer ekran okuyucuya duyurulur.
2. **Manav Hızlı Akışı & Kontrast:**
   - `Product.sortOrder` (manuel sabit tezgah sırası, `??` fallback'li); yatay kaydırılabilir tek satır 16'lı favori şeridi (`overflow-x: auto`).
   - Opt-in *"Tek tık hızlı gramaj/adet ekle"* (dara = 0 iken direkt ekler, 350ms debounce, üst ortada 5 sn `Geri Al` toast'ı, hover/focus duraklatmalı, mobilde `prefers-reduced-motion` uyumlu yukarı dönüş + `↑ Ürünlere Dön` butonu).
   - Mobilde `.toast-wrap` üst ortaya taşınır (`.sticky-cart-bar` çakışması biter); sabit `aria-live` DOM kabı; `.btn.small` mobilde `>= 44×44px`.
   - `--border-strong: #6b7a6e` (`>= 3:1` WCAG 1.4.11), `::placeholder` (`>= 4.5:1`), kart solunda `8px solid var(--cat-color)` şeridi (`.high-contrast` modunda korunur; `--danger: #8f1d14` AAA), `ProductsPage` sekmelerinde `role="tabpanel"` + `ArrowLeft/Right` + `.focus()`, global `@media (prefers-reduced-motion: reduce)`.

### Faz 3 — Veri Ölçeği (`EsnafDB` v5), Modüler Mimari, PWA & Güvenlik
1. **`EsnafDB` v5 & Ölçek Performansı (`src/db.ts`):**
   - Yeni `counters` store (`saleSeq:YYYY-MM-DD` → `O(1)` üretim, `padStart(4, '0')`), `stockMovements` `[type+createdAt]` indeksi, `products` `sortOrder` indeksi, `sales` `creditSettledBusinessDay` indeksi.
   - `App.tsx`'ten `db.products.toArray()` ve `db.categories.toArray()` kaldırılır (`count()` kullanılır); sayfalar kendi `useLiveQuery` aboneliklerini yönetir; `SalesPage` `"Tümü"` filtresinde cursor/limitli yükleme yapılır.
   - **Keyset Chunked Export & Yıl Kapatma Arşivi:** `where('id').above(lastId).limit(1000)` ile `O(N)` `Blob` parçalı export (CSV dahil); 1 yıldan eski satışlar için arşivleme (**açık veresiyeler + bağlı `stockMovements` + son 30 gün kesinlikle hariç**); `counters` backup'a dahil ve restore sonrası `sales` üzerinden otomatik re-seed.
2. **Güvenlik, CSP, PWA & Çoklu Sekme:**
   - `backupValidator.ts`: `64 MB` tavan (`25 MB` üstü onaylı), dizi eleman limitleri, `__proto__`/`constructor`/`prototype` reviver reddi, max derinlik `<= 16`, chunked `bulkPut` + UI kilidi.
   - `index.html` tek `<meta http-equiv="Content-Security-Policy">` (`main.tsx` inline `style`/`onclick` CSS/DOM'a taşınır) + `vercel.json` / `netlify.toml` güvenlik başlıkları.
   - `vite.config.ts` manifest `shortcuts` (`?tab=sale`, `?tab=sales`, `?tab=products`) + Workbox `ignoreURLParametersMatching: [/^tab$/]` + `App.tsx`'te `history.replaceState` ile URL temizliği; ayrı `maskable` ikon dosyası.
   - Hafif `BroadcastChannel('esnaf-gramaj-tab')`: 2. sekme açık uyarısı + restore sonrası (yalnızca transaction + `ensureDefaults()` commit olduktan sonra) diğer sekmede yenileme.
3. **Bileşen Ayrıştırma, Code Splitting & Test Paketi:**
   - `SalePage.tsx` → `ProductCatalog`, `WeightCalculator`, `CartPanel` + `useSaleCalculator.ts`.
   - `ProductsPage.tsx` → `ProductForm`, `ProductList`, `MorningPriceList`, `StockMovementModal`.
   - `SalesPage.tsx` özet mantığı saf `summarizeSales()` fonksiyonuna çıkarılır.
   - `SalesPage`, `ProductsPage`, `SettingsPage` `React.lazy` + `ErrorBoundary` `ChunkLoadError` yakalama + Vite 8 `manualChunks` (`react`, `dexie`) + `dist/sw.js` precache doğrulaması.
   - `@testing-library/react` + `jsdom` (sadece UI test dosyalarında) + `productService`, `categoryService`, `backup` ve `block` stok politikası testleri.

---

## 5. Koalisyon Çıkış Kapıları (8 Karakterin 16 Zorunlu Release Gate Kriteri)

1. **Tek El Hızlı Döngü (Manav):** Tek tık hızlı gramaj (dara=0) anında sepete ekler, üst ortada 5 sn `Geri Al` toast'ı açar ve mobilde ürün listesine döner.
2. **Çift Klavyesiz `TouchNumpad` (Manav & A11y):** Gram/kg ve adetlide aktif; `qty|piece|tare|targetTl` odağına yazar; `numpadOpen` açıkken `inputMode="none"` uygular (fiziksel klavye açık), `C`/`,`/`✓ Ekle`/`✓ Hesapla` tuşları ve `aria-live` duyurusu eksiksiz çalışır.
3. **Dara Güvenliği (Şarküteri):** `Darayı Kaldır` ve darasız ürüne geçişte dara gerçekten `0` olur; sepette `Düzenle` darayı güncelleyebilir.
4. **Parçalı & Veresiye Bütünlüğü (Şarküteri & QA):** `Nakit+Veresiye` satışta `creditNote` kaydedilir, `"Açık Veresiyeler"` filtresinden bulunur ve `Tahsil Edildi` seçilen yönteme göre tahsilat gününün kasasına işlenir.
5. **Kasa & Ciro Mutabakatı (Finans):** Aynı gün `Nakit + Kart + Havale + Açık Veresiye === Toplam Ciro`; geçmiş gün veresiye tahsilatı bugünün cirosunu değiştirmeden kasasına *"Veresiye tahsilatından: +X TL"* olarak girer (`status !== 'cancelled'`).
6. **CSV & Kısmi Kâr Doğruluğu (Finans & QA):** CSV'de `Nakit (TL)`, `Kart (TL)`, `Havale (TL)`, `Veresiye (TL)` ayrı sayısal sütunlarda `=TOPLA()` ile özet kartlarını tutar; kısmi maliyetli satışta `subtotalKurus > 0` guard'lı `BigInt` orantılaması çalışır; `splitCashKurus + roundingKurus <= 0` UI'da engellenir.
7. **Re-render İzolasyonu & Modülerlik (Mimar):** `App.tsx`'te `products.toArray()`/`categories.toArray()` yok (`count()`); `SalePage` ve `ProductsPage` alt bileşenlere + saf hook/özet fonksiyonlarına bölünmüş.
8. **Tam Yeşil Test & Chunk Bütünlüğü (Mimar):** `tsc -b && vite build`, `oxlint` ve `vitest run` (servis + UI `@testing-library/react`) 0 hata; `manualChunks` + `React.lazy` chunk'ları `dist/sw.js` içinde precache edilir.
9. **50.000 Satış Ölçeği (Veri):** 50.000 `Sale` + 125.000 `StockMovement` ile `getNextSaleNoInTx` $O(1)$ (< 10 ms), keyset chunked export OOM'suz tamamlanır.
10. **Arşiv & Restore Bütünlüğü (Veri & QA):** Yıl kapatma arşivi açık veresiyeleri, bağlı `stockMovements`'ları ve son 30 günü korur; v4 yedeği restore sonrası `counters` re-seed edilip `&saleNo` `ConstraintError` vermez.
11. **CSP & Inline Temizliği (Güvenlik):** `dist/index.html` sıkı CSP meta etiketi taşır, `main.tsx` hata ekranında inline `style`/`onclick` yoktur, konsolda 0 CSP ihlali görünür.
12. **Offline Shortcut & Yedek Güvenliği (Güvenlik):** `backupValidator` `__proto__`/derinlik `>16` reddeder, `25–64 MB` yedek onay+chunked `bulkPut` ile yüklenir; `sw.js` offline iken `/?tab=...` kısayollarını açar.
13. **WCAG 2.2 Kontrast & Klavye (A11y):** Tüm kenarlıklar `--border-strong` (`>= 3:1`), placeholder `>= 4.5:1`, `.high-contrast` kategori sol şeridini koruyup `--danger: #8f1d14` (`>= 7:1`) sunar; `ProductsPage` sekmeleri ok tuşları + `.focus()` + `role="tabpanel"` ile çalışır; `prefers-reduced-motion` tüm animasyon/smooth scroll'u kapatır.
14. **Devlet/State İzolasyonu (QA):** `Sabah Fiyat Listesi` sekme değişiminde kirli taslak korunur/uyarılır; `kg→piece` birim değişimi stok bozmaz; sepette `Serbest Kalem` adedi ve `>50 kg` net onayı çalışır.
