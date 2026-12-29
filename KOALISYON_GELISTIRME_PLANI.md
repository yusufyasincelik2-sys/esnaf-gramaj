# Esnaf-Gramaj — 6 Uzmanlı Koalisyon Denetimi ve Master Geliştirme Planı

> **Tarih:** 12 Aralık 2026  
> **Kapsam:** `C:\Users\yusuf\OneDrive\Desktop\Esnaf-Gramaj` (Faz 1 + Faz 2 + Faz 3 sonrası mevcut kod tabanı)  
> **Yöntem:** 6 bağımsız uzman alt ajanla 3 turlu koalisyon süreci — **Tur 1 (Bağımsız Derin Denetim)** → **Tur 2 (Çapraz Tartışma ve Çatışma)** → **Tur 3 (Nihai Oylama ve Çıkış Kapıları)**

---

## 1. Koalisyon Kadrosu ve Perspektifleri

| # | Rol | Odak Alanı |
|---|---|---|
| 1 | **Esnaf & Tezgah UX Uzmanı** | Yoğun saat hızı, tek elle/ıslak parmakla dokunmatik kullanım, güneş altı kontrast, mobil ergonomi |
| 2 | **Mimari & Kod Kalitesi Denetçisi** | TypeScript `strict`, React/Dexie mimarisi, servis katmanı, performans, test altyapısı |
| 3 | **Finans, Muhasebe & Yasal Uyumluluk Uzmanı** | Kuruş/kâr matematiği, stok maliyeti, iptal bütünlüğü, bilgi fişi yasal sınırları, KDV/kasa |
| 4 | **Offline-First, PWA & Veri Güvenliği Uzmanı** | Service Worker, IndexedDB kalıcılığı, yedek doğrulama, CSV güvenliği, dağıtım & origin |
| 5 | **Ürün Stratejisti & Esnaf Pazarı Analisti (PM)** | Kuzey Yıldızı metrikleri, günlük tutunma, ilk kurulum, kapsam şişmesi (scope creep) sınırları |
| 6 | **QA, Kenar Durumları & Erişilebilirlik Avcısı** | Gerçek kod bug'ları, yarış durumları, ölçek darboğazları, yazdırma/print ve WCAG 2.1 AA |

**Ürün Kuzey Yıldızı (Koalisyon Mutabakatı):**
Bu uygulama bir ERP, ön muhasebe veya tam POS değildir; **tezgah başı hız motorudur**.
- 3 ürünlü satış tamamlama: **≤ 15 saniye**
- Sabah 15 ürünün fiyatını güncelleme: **≤ 45 saniye**
- İlk kurulumdan ilk satışa geçiş: **≤ 2 dakika**

---

## 2. Tespit Edilen Kritik ve Yüksek Öncelikli Bug / Risk Envanteri

Tüm 6 uzmanın gerçek kod satırlarında doğruladığı, **yeni özellik eklenmeden önce kapatılması zorunlu** bulgular:

| Kod | Öncelik | Bulgu | Dosya & Satır | Etki / Repro |
|---|---|---|---|---|
| **BUG-01** | 🔴 P0 | **1000x Veri Bozulması (`"1.000"` → `1 g`)** | `money.ts:112-149`, `SalePage.tsx:180,264`, `ProductsPage.tsx:97-98` | `gramTenthsToGramString(10000)` binlik noktalı `"1.000"` üretip input'a yazar; `parseDecimalInput("1.000")` bunu `1` okur. 1 kg ürün düzenlenince `1 g`, 5 kg stok `5 g` olur! |
| **BUG-02** | 🔴 P0 | **Kasa Yuvarlaması Kart ve Havaleye de Uygulanıyor** | `SalePage.tsx:147-151`, `faz3Math.ts:15-20` | `paymentMethod` kontrolü yok; kartlı satışta POS slipi tutmaz, half-up ile karttan fazla çekim riski doğar. |
| **BUG-03** | 🔴 P0 | **İptalde Hayalet Stok, Çift İade & Birim Çarpılması** | `SalesPage.tsx:131-166` | İptal anındaki `settings.stockEnabled`'a bakıyor (`stockMovements.where('saleId')` yerine). Birim `kg→piece` değiştiyse `500 g` iadesi **`+5000 adet`** ekler. Çift tıklama 2 kez iade eder. |
| **BUG-04** | 🔴 P0 | **Bekleyen Sepet (`park`/`recall`) İndirim Sızıntısı** | `db.ts:45-50`, `SalePage.tsx:63-64, 330-364` | `discountType`/`discountInput` `DraftCart`'ta değil, React state'te. Müşteri A'nın indirimi Müşteri B'nin sepetine taşınır; sayfa yenilenince silinir. |
| **BUG-05** | 🔴 P0 | **CSV Formula Injection + İptal Satışlarının Pozitif Çıkması** | `SalesPage.tsx:16-22, 204-243` | `=`, `+`, `-`, `@` ile başlayan ürün adları Excel'de formül çalıştırır; iptal edilen satışlar pozitif tutar/kârla yazıldığı için `=TOPLA` raporu bozar. |
| **BUG-06** | 🔴 P0 | **`parseAndMigrateBackup` Kör Type Assertion & `NaN,NaN TL`** | `backup.ts:70-119`, `ReceiptModal.tsx:42,118` | Kayıt içi alan doğrulaması yok; `sales: null` olunca geçmişi sessizce `[]` yapar; v1/v2 yedeğinde `roundingKurus: undefined` fişte `NaN,NaN TL` basar. |
| **BUG-07** | 🔴 P0 | **`Baslat.bat` Origin & Port Uyuşmazlığı ("Verilerim Silindi" Tuzağı)** | `Baslat.bat:12-13` | Sunucu `--host 127.0.0.1`, tarayıcı `localhost:4173`; `--strictPort` yok. Port `4174`'e kayarsa farklı Origin → boş IndexedDB görünür. |
| **BUG-08** | 🔴 P0 | **`getNextSaleNo` Race Condition & Transaction Dışı Stok Kontrolü** | `db.ts:131,192-203`, `SalePage.tsx:378-458` | `getNextSaleNo` ve `negativeStockPolicy: 'block'` transaction dışında çalışıyor; `saleNo` unique değil. |
| **BUG-09** | 🔴 P0 | **`App.tsx` Kökünde Sınırsız `db.sales.toArray()`** | `App.tsx:23`, `SalesPage.tsx:56-64` | Her satışta tüm satış geçmişi (on binlerce kayıt) RAM'e çekilip tüm uygulama re-render oluyor. |
| **BUG-10** | 🟠 P1 | **TypeScript `strict: false`, `ErrorBoundary` & `try/catch` Eksikliği** | `tsconfig.app.json`, `main.tsx:7-24`, tüm sayfalar | `bootstrap()` veya herhangi bir render/DB hatası (ör. `QuotaExceededError`) beyaz ekrana düşer; `completeSale`'de `catch` yok. |
| **BUG-11** | 🟠 P1 | **`KARARLAR.md:16` İhlali: Float Aritmetiği (`1.005 * 100`)** | `money.ts:17,66,71,181`, `faz3Math.ts:30,33` | IEEE-754 float çarpımı/bölmesi yarım-yukarı yuvarlamada 1 kuruş sapma üretebilir (`BigInt` + string parser gerekli). |
| **BUG-12** | 🟠 P1 | **`ReceiptModal` 58/80mm Print Bozukluğu & Boş Sayfa** | `index.css:444-467`, `ReceiptModal.tsx:88` | `@media print` `.paper-58mm`/`.paper-80mm` kurallarını eziyor, `position: fixed` uzun fişleri kesiyor, `visibility: hidden` boş sayfalar bastırıyor. |
| **BUG-13** | 🟠 P1 | **Bildirim/Hata Banner'ı Scroll Dışında Kalıyor** | `App.tsx:86-90`, `index.css:60-65` | Aşağı kaydırılıp "Sepete Ekle" / "Satışı Tamamla"ya basıldığında hata (`onErr`) ve onay banner'ı ekran dışında kalıp hiç görünmüyor. |
| **BUG-14** | 🟠 P1 | **Kısmi Maliyetli Sepette Kârın Tamamen Silinmesi & `0` Maliyet Falsy** | `SalePage.tsx:192,217,411-415` | 3 üründen 1'inin alış fiyatı yoksa `every()` yüzünden tüm satışın kârı `undefined` olur. |
| **BUG-15** | 🟠 P1 | **Stale State Bug'ları (`SettingsPage` `formKey`, `SalesPage` `mountTs`, Boş Sayım `0`)** | `SettingsPage.tsx:13-16,41`, `SalesPage.tsx:31-38`, `ProductsPage.tsx:220` | Yedek geri yüklemede 3 ayar formda güncellenmez; gece yarısı "Bugün" filtresi donar; boş sayım düzeltmesi stoğu sessizce `0` yapar. |
| **BUG-16** | 🟡 P2 | **Diğer Kenar Durumları & A11y Açıkları** | `CategoriesPage.tsx:30`, `ReceiptModal.tsx:65`, `index.css` | Yeni kategori `"Diğer"` (`9999`) altına düşer; Web Share iptalinde (`AbortError`) "kopyalandı" der; modallarda ESC/focus trap yok; Enter submit yok; WCAG AA kontrast ihlalleri (`.cart-item-tare`, `.star`, `.muted-row`, focus halkası). |

---

## 3. Koalisyon Çapraz Tartışmaları, Çatışmalar ve Uzlaşma Kararları

### Çatışma 1: `[BUG-01]` Çözümü — Regex Tahmini mi, Ayrı Input Serializer mı?
- **Finans Uzmanı (Tur 1):** `parseDecimalInput`'ta `^\d{1,3}(\.\d{3})+$` desenini binlik ayraç kabul edelim.
- **Mimari & QA (Tur 2 — Sert İtiraz):** Elektronik teraziler kilogramı 3 ondalıkla gösterir (`1.250 kg`, `0.500 kg`). Bu regex `1.250 kg` girişini **`1250 kg` (1,25 ton!)** olarak parse edip yeni bir 1000x felaketi doğurur.
- **✅ Nihai Karar (6/6 Oybirliği):** Display formatter (`formatGram` → `"1.000 g"`) ile input serializer (`toEditableGramInput` → `"1000"`, asla binlik nokta koymaz) kesin olarak ayrılır. `parseDecimalInput` tek ayırıcıyı daima ondalık kabul eder.

### Çatışma 2: AES-GCM Şifreli Yedek — Güvenlik mi, Veri Kaybı Tuzağı mı?
- **PWA/Güvenlik Uzmanı (Tur 1):** Yedek dosyasında ciro/kâr/telefon var, isteğe bağlı AES-GCM şifreli yedek ekleyelim.
- **Esnaf UX & Mimari (Tur 2 — Sert İtiraz):** Offline uygulamada "şifremi unuttum" yoktur. Esnaf 6 ay sonra parolayı %99 unutur ve tüm arşivini sonsuza dek kaybeder. Esnaf için **Erişilebilirlik (Availability)**, parolalı şifrelemeden üstündür.
- **✅ Nihai Karar (6/6 Oybirliği — PWA Uzmanı geri çekti):** AES-GCM şifreli yedek **kapsam dışı**. Yerine kurtarılabilir minify JSON + mobilde **Web Share API** (WhatsApp "Kendime Mesaj" / Drive) + masaüstünde indirme.

### Çatışma 3: Veresiye, Parçalı Ödeme, Kasa Mutabakatı ve Stok Maliyeti (WAC/FIFO)
- **Finans Uzmanı (Tur 1):** Veresiye (açık hesap), parçalı ödeme, kasa mutabakatı, kısmi iade ve WAC/FIFO olmadan esnafın akşam kasası tutmaz.
- **Ürün Stratejisti & Esnaf UX & Mimari (Tur 2 — Sert İtiraz):** Tam cari defteri, kasa defteri, kısmi iade ve WAC/FIFO uygulamayı ERP'ye çevirir, tezgah hızını öldürür ve bulutsuz IndexedDB'de yüksek tutarlı alacak tutmak itibar riskidir.
- **✅ Nihai Uzlaşma (Tur 3 Oylaması — 6/6 Mutabakat):**
  - **Tam Cari/Veresiye, WAC/FIFO, Kısmi İade → KESİNLİKLE KAPSAM DIŞI.**
  - **2 Bacaklı Mikro Parçalı Ödeme (Faz D):** **6/6 Kabul** — Gizli `+ Böl` butonu arkasında, `sum(payments) === totalKurus` invariant'ı, yuvarlama sadece Nakit payına, eski v2/v3 satışlarla %100 geriye dönük uyumlu.
  - **Gün Sonu Opsiyonel Kasa Sayımı (Faz C/D):** **6/6 Kabul** — `SalePage`'e dokunmadan sadece `SalesPage` altında varsayılan katlı 2 alan (`Gün Başı Nakit` + `Sayılan Nakit` → fark); ciro/kârı etkilemez.
  - **Mikro `'credit'` (Veresiye/Deftere) Etiketi (Faz D):** **6/6 Koşullu Kabul** — Varsayılan kapalı (opt-in), cari/kısmi tahsilat/vade YOK, 3 güvenlik şartıyla (açık risk onayı, sıkı yedek dürtüsü, `persisted() === false` uyarısı).

### Çatışma 4: Özel Ekran İçi Numpad vs. Ekran Kalabalığı & Erişilebilirlik
- **Esnaf UX (Tur 1):** Mobil klavye ekranı yutuyor, özel Numpad şart.
- **Ürün Stratejisti, Mimari & QA (Tur 2):** Sabit Numpad ekranı boğar, masaüstünde fiziksel klavyeyi bozar, `readOnly` input ekran okuyucuyu kırar, `SalePage` 836 satırken gömülmemeli.
- **✅ Nihai Karar (6/6 Mutabakat):** Önce `SalePage` modülerleştirilip erişilebilir `Modal`/Bottom Sheet + Sticky Sepet Barı kurulur. Ardından **Faz D'de** izole, hibrit `TouchNumpad` (mobilde Bottom Sheet içinde, masaüstünde kapalı, input `readOnly` olmadan, ondalık tuşu yalnızca `,` basan ve `aria-live` destekli) eklenir.

### Çatışma 5: Tema Politikası & Navigasyon & Dağıtım
- **Karanlık Mod vs. Dış Mekan Kontrastı:** **6/6 Oybirliği → Karanlık Mod HAYIR.** Tek bir güçlü, yüksek kontrastlı Gündüz/Tezgah Varsayılan Teması + Ayarlar'da tek tık **"Dış Mekan Ekstra Kontrast"** modu.
- **4'lü Bottom Nav:** **6/6 Oybirliği → EVET.** `Kategoriler` seyrek kullanıldığı için `Ürünler` içinde alt sekmeye taşınır; mobilde başparmak erişimli 4 büyük sekme (`Satış`, `Rapor`, `Ürünler`, `Ayarlar`), sanal klavye çakışma korumalı.
- **Dağıtım Stratejisi:** **6/6 Oybirliği → EVET.** Birincil dağıtım ücretsiz **HTTPS Statik Yayın** (Cloudflare Pages / GitHub Pages — %100 yerel veri, sabit origin, eksiksiz PWA/Share/Persist); ikincil/fallback düzeltilmiş `Baslat.bat` (`127.0.0.1:4173 --strictPort`).

---

## 4. Kesinlikle Yapılmayacaklar (Koalisyon Anti-Goals)

1. **Tam Veresiye / Cari Hesap / Kısmi Tahsilat / Vade Takibi** (IndexedDB'de yüksek alacak riski + ayrı ürün kategorisi)
2. **WAC / FIFO Maliyet Motoru & Tedarikçi/Satın Alma ERP'si**
3. **Kısmi İade Akışı** (mevcut *"Satışı İptal Et → Doğrusunu Gir"* %99 yeterli ve hatasız)
4. **AES-GCM Parola Şifreli Yedek** (parola unutulursa kalıcı veri kaybı)
5. **Bulut Senkronizasyon, Üyelik, Login, Çoklu Şube / Personel Yetkilendirme**
6. **Yazar Kasa (ÖKC), e-Fatura / e-Arşiv, KDV Matrahı Hesaplama** (*"Bilgi fişidir, mali değeri yoktur"* sınırı korunur)
7. **Bluetooth / USB Terazi ve Barkod Donanım Entegrasyonu** (PWA tarayıcı uyumsuzluğu)
8. **Karanlık Mod / Çoklu Renk Temaları** (güneş altı yansıma + bakım maliyeti)

---

## 5. Fazlandırılmış Master Geliştirme Yol Haritası

### Faz A — Acil Hata, Güvenlik ve Veri Bütünlüğü Bariyeri *(Bloklayıcı Sprint — Yeni Özellik YOK)*
1. **Para & Input Düzeltmeleri:**
   - `faz3Math.ts` kaldırılıp `src/domain/money.ts` içinde birleştirilir; ortak `PAYMENT_LABELS` ve `downloadBlob` (gecikmeli `URL.revokeObjectURL`) çıkarılır.
   - `toEditableGramInput` / `toEditablePriceInput` (binlik noktasız) ayrılır → **[BUG-01] 1000x bozulma biter.**
   - `BigInt` + string-tabanlı ondalık ayrıştırma ile gerçek float'sız half-up (`KARARLAR.md:16`).
   - `cashRounding` yalnızca `paymentMethod === 'cash'` iken uygulanır (**[BUG-02]**); ters hesaplama dara doluysa `hedefNet + dara` yazar.
2. **Veri & İşlem Bütünlüğü:**
   - `DraftCart` içine `discountType`, `discountInput` eklenir; `park`/`recall` sızıntısı biter (**[BUG-04]**).
   - `cancelSale` stok iadesini `db.stockMovements.where('saleId')` üzerinden birebir tersleyerek yapar, transaction içinde taze `status` ve birim uyumu kontrol eder (**[BUG-03]**).
   - `getNextSaleNo`, stok `block` kontrolü, sepet mutasyonları ve stok modalı taze okuma `db.transaction('rw', ...)` içine alınır (**[BUG-08]**); boş sayım `0` sıfırlama ve yeni kategori `sortOrder` (`< 9999`) düzeltilir.
   - `uid()` → `crypto.randomUUID()` (fallback ile); `db.ts` v4 (`&saleNo`, `[productId+createdAt]`, `db.on('versionchange')`).
3. **Güvenlik, Raporlama & Dağıtım:**
   - Sıfır-bağımlılık `src/utils/backupValidator.ts`: katı alan/tip doğrulaması, 25 MB limit, v1/v2→v3 tam normalizasyon (`roundingKurus ?? 0`), minify `JSON.stringify` (**[BUG-06]**).
   - `SalesPage.tsx` CSV Formula Injection (`=`, `+`, `-`, `@`, `\t`, `\r`) koruması + iptal satışlarının `=TOPLA`'yı şişirmemesi (**[BUG-05]**).
   - `ReceiptModal.tsx` **"BİLGİ FİŞİ"** başlığı, statik *"Fiyatlara KDV dahildir"*, `cancelledAt` gösterimi, `AbortError` koruması ve `@media print` (58/80mm `@page`, `position: static`, boş sayfa ve kesilme giderimi — **[BUG-12]**).
   - `Baslat.bat`: `where node` kontrolü, tek origin (`http://127.0.0.1:4173`), `--strictPort`, port zaten açıksa doğrudan tarayıcı açma (**[BUG-07]**).
4. **Mühendislik Temeli & Test Kapısı:**
   - `tsconfig.app.json`: `"strict": true`, `"noUncheckedIndexedAccess": true`.
   - `ErrorBoundary` + `main.tsx` `bootstrap()` try/catch kurtarma ekranı + tüm async DB çağrılarında `try/catch` → `onErr` (**[BUG-10]**).
   - `vitest` + `fake-indexeddb` + `@testing-library/react` kurulumu ve tüm Faz A kurallarının otomatik testleri.

### Faz B — Mimari Yeniden Yapılandırma, Ölçek Performansı, PWA & A11y Temeli
1. **Servis Katmanı & Bileşen Ayrıştırma:**
   - `src/services/` (`saleService`, `cartService`, `productService`, `categoryService`, `stockService`).
   - `SalePage.tsx` (836 satır) → `ProductPicker`, `WeightCalculator`, `CartPanel`, `ParkedCartsBar`.
   - `ProductsPage.tsx` → `ProductForm`, `ProductList` (`useMemo`), `StockMovementModal`.
2. **Ölçek & Stale-State Düzeltmeleri:**
   - `App.tsx`'teki `db.sales.toArray()` kaldırılır → `db.sales.count()` + `SalesPage`'de `businessDay` indeksli `.between()` sorgusu ve sayfalama + arama debounce (**[BUG-09]**).
   - `SettingsPage` `formKey` tam ayar alanlarına bağlanır; `SalesPage` ve `App` `visibilitychange` ile gece yarısı/gün değişimini günceller (**[BUG-15]**).
   - Kısmi maliyet kâr kapsamı (`costCoverage: 'full' | 'partial' | 'none'`), `0` maliyet falsy düzeltmesi, `waste` fire maliyet snapshot'ı ve manuel `stockQty` düzenlemesinde otomatik `adjustment` hareketi (**[BUG-14]**).
3. **PWA & Güvenilirlik:**
   - `vite-plugin-pwa` `devDependencies`'e taşınır; `registerType: 'prompt'` + `useRegisterSW` (aktif sepeti bölmeden güncelleme bildirimi); manifest `any` ve `maskable` ikon ayrımı + iOS meta etiketleri.
   - Ayarlar'da `navigator.storage.persisted()` + `estimate()` göstergesi; mobilde `AbortError`-korumalı **Web Share API** dosya yedekleme; yedek hatırlatma eşiği **20 satış / 3 iş günü** (sonrası 7 gün / 50 satış).
4. **Ortak UX & Erişilebilirlik (WCAG 2.1 AA):**
   - Sabit (`fixed`) `ToastContext` (scroll'dan bağımsız hata/onay — **[BUG-13]**).
   - Ortak erişilebilir `Modal` & `ConfirmModal` (8 `window.confirm` kaldırılır; `Escape`, focus trap, focus return).
   - `<form onSubmit>` Enter kısayolları, eksik `aria-label`/`aria-pressed`/`aria-expanded`, WCAG AA kontrast ve görünür `:focus-visible`.

### Faz C — Tezgah Ergonomisi, Hız ve Günlük Alışkanlık
1. **Mobil/Tablet Tezgah Akışı:**
   - 4'lü Bottom Nav (`Satış`, `Rapor`, `Ürünler` [içinde Kategoriler alt sekmesi], `Ayarlar`) + mobilde altta sabit **Sepet Özet Barı** (`3 kalem · 245,00 TL → Öde`) + ürün seçilince açılan Bottom Sheet.
   - Güneş altı yüksek kontrastlı Gündüz Varsayılan Teması + Ayarlar'da **"Dış Mekan Ekstra Kontrast"** anahtarı; tüm birincil dokunma hedefleri ≥48px; satış sonrası ödeme otomatik `Nakit`'e döner; tek tık "Beklet".
   - `stockEnabled === false` iken `ProductsPage`'deki tüm stok buton/alanlarının gizlenmesi (progresif sadeleştirme); `Ters Hesaplama` ve `İndirim` kompakt açılır alan.
2. **Yüksek Değerli Esnaf Özellikleri:**
   - **Sabah Fiyat Listesi (Hızlı Fiyat Güncelleme):** Tek ekranda toplu inline `unitPrice10k` güncelleme (`priceUnit` kilitli, `%50+` sapma ve zararına satış uyarısı, sepette "Eski fiyat" rozeti, atomik `bulkPut`).
   - **Sektör Başlangıç Şablonları (Onboarding):** 0 ürünlü boş ekranda "İlk Ürününü Ekle" + **Manav / Şarküteri / Kuruyemiş / Kasap-Aktar** örnek paketleri (duplicate korumalı, ardından Sabah Fiyat Listesi'ne yönlendirir).
   - **Dara Ön Tanımları:** Ayarlanabilir kap çipleri (`10g`, `15g`, `25g`, `45g`) + ürüne opsiyonel varsayılan dara (`selectProduct`'ta sıfırlama/uygulama).
   - **Nakit Para Üstü Hesaplayıcı:** Yalnızca `Nakit` seçiliyken akıllı banknot çipleri (`Tam`, `50`, `100`, `200`, `500`) — ciroyu etkilemeyen ekran yardımcısı.
   - **WhatsApp Tek Tık Fiş & Gün Sonu Paylaşımı:** `wa.me/?text=...` (1800 karakter üstü URL'de otomatik pano fallback'li).
   - **Güvenli Sepet Birleştirme:** Yalnızca aynı ürün, aynı fiyat/maliyet snapshot'ı ve **dara = 0** iken (+ adetli ürünlerde `+1`/`-1` butonları).
   - **Birincil HTTPS Statik Yayın Rehberi:** Cloudflare Pages / GitHub Pages kurulum belgesi.

### Faz D — İleri Tezgah & Opsiyonel Genişlemeler
1. **2 Bacaklı Mikro Parçalı Ödeme:** Gizli `+ Böl` butonu, `sum(payments) === totalKurus` invariant'ı, kasa yuvarlaması yalnızca Nakit payına, rapor/CSV'de payların ayrıştırılması.
2. **Gün Sonu Opsiyonel Kasa Sayımı:** `SalesPage` altında varsayılan katlı 2 alan (`Gün Başı Nakit`, `Sayılan Nakit` → fark).
3. **Hibrit `TouchNumpad`:** İzole bileşen; mobilde Bottom Sheet içinde opsiyonel/varsayılan açık, masaüstünde kapalı; input `readOnly` değil (fiziksel klavye daima aktif), ondalık tuşu yalnızca `,`, `aria-live="polite"`.
4. **Mikro `'credit'` (Veresiye/Deftere) Ödeme Etiketi (Opt-in):** Varsayılan kapalı, 3 güvenlik şartıyla (açık risk onayı, 5 veresiye hareketinde yedek dürtüsü, `persisted() === false` uyarısı), cari/kısmi tahsilat yok, `SalesPage`'de nakitten ayrı gösterim.
5. **Serbest Tutar Kalemi (`isCustom`) & Ürün Bazlı Son Gramaj Çipleri.**

---

## 6. Koalisyon Çıkış Kapıları (Release Gates — 6 Uzmanın 18 Kriteri)

Her faz kapanışında aşağıdaki kriterler doğrulanmadan sonraki faza geçilmez:

- **Mimari:** `strict: true` + `noUncheckedIndexedAccess: true` ile 0 `tsc` hatası; `ErrorBoundary` + `bootstrap()` fallback; tüm DB işlemleri `src/services/` + `try/catch`; `App.tsx`'te `db.sales.toArray()` yok; `vitest` + `fake-indexeddb` yeşil.
- **Finans:** `BigInt` half-up; `paymentMethod !== 'cash'` iken `roundingKurus === 0`; `"1.000"` / `"1.250"` 1000x hatası yok; `cancelSale` yalnızca `stockMovements` tersiyle çalışır; `DraftCart` indirim sızıntısı yok; CSV iptal toplamı ve formula injection temiz; "BİLGİ FİŞİ" başlığı + KDV dahil ibaresi.
- **PWA & Güvenlik:** `backupValidator.ts` bozuk/25 MB+ JSON reddi ve v1/v2 `NaN`'sız göç; minify JSON; `Baslat.bat` `127.0.0.1:4173 --strictPort`; `registerType: 'prompt'`; `persisted()` göstergesi + `AbortError`-korumalı Web Share yedekleme; 20 satış / 3 gün hatırlatma eşiği.
- **UX:** 0 `window.confirm`; `fixed` toast; ≤1120px'te scroll'suz Bottom Sheet + Sticky Sepet Barı + ≥48px dokunma hedefleri; satış sonrası Nakit sıfırlama; güneş altı dolu kontrast; 0 ürünlü canlı onboarding.
- **Ürün (PM):** İlk satışa geçiş ≤ 2 dk; 3 kalemli tezgah satışı ≤ 15 sn; 15 ürün sabah fiyat güncellemesi ≤ 45 sn.
- **QA & A11y:** 5.000 satış + 500 üründe akıcı Satış ekranı; 20 kalemlik fiş 58/80mm print önizlemesinde kesilmeden ve boş sayfa basmadan çıkar; tüm modallarda `Escape` + focus trap + focus return; klavye-only (`Tab`+`Enter`) temel satış; WCAG 2.1 AA kontrast (≥4.5:1 metin, ≥3:1 UI/focus).
