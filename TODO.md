# Esnaf-Gramaj — Kapsamlı Yapılacaklar ve İyileştirme Listesi

> Bu liste projenin tüm fazlarını, koalisyon denetiminde tespit edilen hata düzeltmelerini, mimari/güvenlik iyileştirmelerini ve tezgah özelliklerini kalıcı olarak takip etmek için oluşturulmuştur.

---

## Faz 1–3: Çekirdek Ürün Özellikleri (Temel)
- [x] **Faz 1 (MVP):** Kategori ve ürün yönetimi (`TL/kg`, `TL/g`), anlık gramaj/kg hesaplama, ters hesaplama, hızlı gramaj butonları, çok ürünlü sepet, PWA/IndexedDB.
- [x] **Faz 2:** Satışı tamamlama ve satış geçmişi (`saleNo`, tarih/saat), ödeme yöntemi (`Nakit`, `Kart`, `Havale/EFT`), günlük/tarih aralığı raporu, gün sonu özeti, satış iptali (`cancelled`), dara düşme (brüt − dara), sepet bekletme/geri çağırma, JSON yedekleme/geri yükleme, yedek hatırlatıcısı.
- [x] **Faz 3:** Bilgi fişi görünümü + 58/80mm yazdırma + paylaşma, stok takibi + stok hareketleri, indirim (`TL`/`%`) + kasa yuvarlaması, `TL/adet` birimi, alış fiyatı + kâr raporu, CSV dışa aktarım.

---

## Faz A: Kritik Hata Düzeltmeleri, Güvenlik ve Veri Bütünlüğü
- [x] **BUG-01:** Düzenlenebilir input serileştiricisini (`toEditableGramInput`, `toEditableKgInput`, `toEditablePriceInput`) binlik ayraçtan ayırarak `1000 g → 1 g` (1000x) bozulmasını kapat.
- [x] **Float'sız Para Matematiği:** `src/domain/money.ts` içinde string-tabanlı ondalık ayrıştırma (`parseScaledInt`) ve `BigInt` half-up bölme (`divHalfUpBigInt`) uygula.
- [x] **BUG-02:** Kasa yuvarlamasını (`calcCashRoundingKurus`) yalnızca Nakit ödemelere sınırla; Kart/Havale tutarlarını koru.
- [x] **BUG-03:** `cancelSale` içinde transaction içi taze `status` kontrolü yap ve yalnızca ilgili `saleId` için oluşturulmuş `stockMovements` kayıtlarını birebir iade et (hayalet stok ve çift iadeyi önle).
- [x] **BUG-04:** İndirim durumunu (`discountType`, `discountInput`) `DraftCart` şemasına taşıyarak `park`/`recall` ve yenilemede indirim sızıntısını kapat.
- [x] **BUG-05:** `csvEscape` ile CSV Formula Injection (`=`, `+`, `-`, `@`, `\t`, `\r`) koruması ekle; iptal edilen satışları CSV toplam sütunlarında `0,00` yaz.
- [x] **BUG-06:** Sıfır-bağımlılık `backupValidator.ts` ile katı alan/tip doğrulaması, 25 MB limit, minify JSON ve v1/v2→v4 normalizasyonu ekle (`NaN,NaN TL` hatasını kapat).
- [x] **BUG-07:** `Baslat.bat` içinde tek origin (`http://127.0.0.1:4173`), `--strictPort`, `node` kontrolü ve port dinleme kontrolü sağla.
- [x] **BUG-08:** `getNextSaleNoInTx` ve `&saleNo` unique indeksini (`EsnafDB` v4) transaction içine al; `uid()` için `crypto.randomUUID()` kullan.
- [x] **Strict TS & Hata Koruması:** `tsconfig.app.json`'a `"strict": true` ve `"noUncheckedIndexedAccess": true` ekle; `ErrorBoundary` ve `main.tsx` bootstrap hata kurtarma ekranı kur.
- [x] **Otomatik Test Paketi:** `vitest` + `fake-indexeddb` kur ve kritik para, yedekleme, indirim, stok ve iptal senaryolarını testlerle kapsa.

---

## Faz B: Mimari, Ölçek Performansı, PWA ve Erişilebilirlik
- [x] **Servis Katmanı:** İş mantığı ve Dexie transaction'larını `src/services/` (`saleService`, `cartService`, `productService`, `categoryService`, `stockService`) altına taşı.
- [x] **Ölçek Performansı:** `App.tsx` kökündeki `db.sales.toArray()` çağrısını `db.sales.count()` ile değiştir; `SalesPage`'de `businessDay` indeksli `.between()` sorgusu ve 50'şerli sayfalama uygula.
- [x] **Stale-State Düzeltmeleri:** `SettingsPage` `formKey`'ine tüm ayarları dahil et; `SalesPage` ve `App` içinde `visibilitychange` ile gece yarısı/gün değişimini güncelle; boş sayım düzeltmesinin stoğu `0` yapmasını engelle; yeni kategori `sortOrder`'ını sistem kategorisinin üstünde tut.
- [x] **Kısmi Maliyet & Fire Maliyeti:** `costCoverage` (`full`/`partial`/`none`) ile kısmi maliyetli satışlarda kârı şeffaf hesapla; `waste` hareketlerinde `costKurusSnapshot` kaydet.
- [x] **PWA Yaşam Döngüsü & Yedekleme:** `vite-plugin-pwa`'yı `devDependencies`'e taşı, `registerType: 'prompt'` ile güvenli güncelleme sun, Ayarlar'da `storage.persisted()` durumunu göster, mobilde `AbortError`-korumalı Web Share yedekleme ekle, hatırlatma eşiğini `20 satış / 3 iş günü` yap.
- [x] **Erişilebilirlik & UX Altyapısı:** Tüm `window.confirm` diyaloglarını `ConfirmModal` ile değiştir; `Modal` içine `Escape`, focus trap ve focus return ekle; sabit (`fixed`) toast bildirimleri, `<form onSubmit>` Enter kısayolları ve WCAG AA kontrast/focus-visible uygula.
- [x] **Bilgi Fişi & Print Düzeltmesi:** Fiş başlığını **"Bilgi Fişi / Sipariş Özeti"** yap, *"Fiyatlara KDV dahildir"* ve `cancelledAt` ekle, `@media print` (58/80mm) kesilme/boş sayfa sorununu gider, WhatsApp paylaşımı (1850 karakter fallback'li) ekle.

---

## Faz C: Tezgah Ergonomisi, Hız ve Günlük Alışkanlık
- [x] **Onboarding & Sektör Şablonları:** 0 ürünlü ilk açılışta canlı başlangıç ekranı ve 4 sektör paketi (**Manav**, **Şarküteri & Peynirci**, **Kuruyemişçi**, **Aktar & Baharat**) ekle.
- [x] **Sabah Fiyat Listesi:** `ProductsPage` içinde toplu inline fiyat güncelleme modu (`%50+` sapma ve zararına satış korumalı) ve Kategoriler alt sekmesi ekle.
- [x] **Tezgah Akışı & Mobil Ergonomi:** 4'lü mobil alt menü (`bottom-nav`), sabit `Sepet Özet Barı`, ters hesaplamada dara düzeltmesi, dara ön tanımları (`tarePresets`), ürün varsayılan darası, Nakit ödemede akıllı Para Üstü çipleri, satış sonrası otomatik Nakit sıfırlama, güvenli sepet birleştirme (`dara = 0` şartıyla) ve **Dış Mekan Ekstra Kontrast** modu ekle.
- [x] **Opsiyonel Gün Sonu Kasa Sayımı:** `SalesPage` içinde varsayılan katlı `Gün Başı Nakit` + `Sayılan Nakit` → fark hesaplayıcısı ekle.

---

## Faz D: İleri Tezgah Özellikleri (Tamamlandı)
- [x] **2 Bacaklı Mikro Parçalı Ödeme:** Ödeme satırında opsiyonel `+ Böl` seçeneği (Nakit + Kart), `cashKurus + cardKurus === totalKurus` değişmezi, kasa yuvarlamasının yalnızca Nakit payına uygulanması ve rapor/CSV/fişte payların gösterilmesi.
- [x] **Mikro `'credit'` (Veresiye/Deftere) Etiketi (Opt-in):** Ayarlar'dan açık risk onayıyla açılan veresiye ödeme seçeneği (opsiyonel müşteri notu, `SalesPage`'de nakit kasadan ayrı gösterim ve tek tık "Tahsil Edildi" işareti; `persisted() === false` uyarısı).
- [x] **Serbest Tutar Kalemi (`isCustom`):** Katalog dışı tek seferlik ürün/poşet tutarı ekleme (kâr kapsamını bozmadan).
- [x] **Hibrit `TouchNumpad` (Opsiyonel):** Mobil/dokunmatik ekranda ürün hesaplama kutusunda açılıp kapanabilen büyük tuşlu sayısal tuş takımı (input `readOnly` olmadan, `,` tuşlu, fiziksel klavye uyumlu).
- [x] **`SalePage` Modülerleştirme:** `OnboardingCard` ve `TouchNumpad` alt bileşenleri ayrıştırıldı, servis katmanı taşındı.

---

## Koordinasyon (AI handoff)
Bir görev devrederken şu formatı kullan:

```text
Görev:
Kapsam dışı:
Değişen dosyalar:
Kabul kriteri:
Çalıştırılan doğrulama (npm test / npm run lint / npm run build):
Kalan riskler:
```

---

## Koalisyon V2 Güncellemesi & Son Doğrulama (Tamamlandı)
- [x] `KOALISYON_MASTER_PLAN_V2.md` kapsamındaki tüm hata düzeltmeleri, `EsnafDB` v5 (`counters`, `sortOrder`, `creditSettledBusinessDay`), `Nakit+Veresiye` parçalı ödeme, `TouchNumpad` iyileştirmeleri, tek dokunuş hızlı ekleme + `Geri Al` toast, çoklu sekme `BroadcastChannel` uyarısı, `React.lazy` kod bölme, `archiveOldSales`, CSP ve WCAG 2.2 kontrast/erişilebilirlik iyileştirmeleri tamamlandı.
- [x] **Doğrulama:** `npm test` (3 dosya, 20 test geçti), `npm run lint` (0 uyarı, 0 hata) ve `npm run build` (`tsc -b && vite build`, `dist/sw.js` 16 precache girdisi) başarıyla tamamlandı.

---

## 29 Aralık 2026 Hata Düzeltmeleri
- [x] TL ve gram alanlarında `1.250` artık 1250 okunur (önceden 1,25 kaydediliyordu). `kg` alanında `1.250` yine 1,25 kg'dır.
- [x] Rapor toplamları ve kasa sayımı arama kutusundan etkilenmez; arama yalnızca listeyi ve CSV'yi daraltır.
- [x] Arşivleme iki adımlı: indirme kayıt silmez, yalnızca seçilen dosyada doğrulanan satışlar temizlenir. Arşiv geri yüklenebilir.
- [x] Stoğu eksiye düşen ürün düzenlenebilir; dokunulmayan stok alanı kayıtlı stoğun üzerine yazılmaz.
- [x] Yedek almak Ayarlar'daki kaydedilmemiş bilgileri silmez.
- [x] **Doğrulama:** `npm test` (4 dosya, 25 test), `npm run lint` ve `npm run build` temiz.

## Veresiye Defteri (29 Aralık 2026)
- [x] Müşteri kaydı, kısmi tahsilat, tahsilat iptali, satışı başka müşteriye taşıma (`EsnafDB` v6: `customers`, `creditPayments`).
- [x] Veresiye ekranı, satışta müşteri seçimi, eski veresiyeleri eşleştirme, WhatsApp borç bildirimi.
- [x] Rapor, CSV, fiş ve yedekleme (yedek sürümü 6; eski yedekler yüklenir, yeni yedekler eski sürümde açılmaz).
- [x] **Doğrulama:** `npm test` (5 dosya, 37 test), `npm run lint` ve `npm run build` temiz; telefon boyutunda tarayıcıda denendi.
- [ ] Gerçek telefonda ve çevrimdışı deneme.

## Kasa ve Gün Sonu (30 Aralık 2026)
- [x] Gider, kasadan alma ve kasaya koyma kayıtları (`EsnafDB` v7: `cashMovements`, `dayClosings`).
- [x] Gün sonu kapanışı, kasa farkı, ertesi güne devir, kapanış geçmişi; "Hızlı Kasa Sayımı" yerine Rapor > Kasa ve Gün Sonu.
- [x] Kapanmış günün iptallerinde bugünkü kasadan iade. Yedek sürümü 7.
- [x] **Doğrulama:** `npm test` (7 dosya, 49 test), `npm run lint` ve `npm run build` temiz; telefon boyutunda tarayıcıda denendi.

## Otomatik Yedek (30 Aralık 2026)
- [x] Seçilen klasöre doğrulanmış yedek (gün kapanışı ve günün ilk açılışı), gün kapanışında yedek uyarısı, altta son yedek zamanı.
- [x] **Doğrulama:** `npm test` (8 dosya, 55 test), `npm run lint` ve `npm run build` temiz; tarayıcının kendi dosya alanıyla denendi.
- [ ] Gerçek klasör seçme penceresi ve izin sorusuyla Edge'de deneme.

## Deneme Sürümü 1.0 (31 Aralık 2026)
- [x] PIN kilidi: kurtarma kodu, elle ve süreyle kilitleme; PIN yedek dosyasına yazılmaz.
- [x] Mal alışı ve toptancı borcu (`EsnafDB` v8: `suppliers`, `purchases`, `supplierPayments`; yedek sürümü 8).
- [x] Veresiyede bekleyen gün ve müşteri limiti.
- [x] Barkodla satış, alınacaklar listesi, raf etiketi yazdırma.
- [x] Önceki dönemle karşılaştırma, ciro grafiği, ürün kârı.
- [x] Sorun bildirme alanı ve `docs/deneme-rehberi.md`.
- [ ] Gerçek telefon, yazıcı ve USB barkod okuyucuyla deneme.
