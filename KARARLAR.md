# Kararlar

Bu dosya projede alınan teknik/ürün kararlarını sabitler. Farklı AI'lar aynı kararlara uymalıdır.

## 1) Platform
- PWA (Vite + React + TypeScript)
- Offline-first (service worker / workbox)
- Veri saklama: IndexedDB (Dexie)
- `localStorage` ana veri deposu olarak kullanılmaz

## 2) Para ve hesaplama
- Tutarlar kuruş cinsinden **integer** tutulur (`4000 = 40,00 TL`)
- Birim fiyatlar `1/10000 TL` cinsinden **integer** tutulur
- Gramaj 0,1 g hassasiyetinde tutulur (`gramTenths`, integer)
- Yuvarlama: satır bazında half-up (kuruşa)
- Para hesaplarında `float` ile toplama/çarpma yapılmaz

## 3) UX / Ürün
- Türkçe arayüz
- Tezgah kullanımı: büyük butonlar, az adım
- "Diğer" sistem kategorisi silinemez
- Silinen kategorideki ürünler "Diğer"e taşınır
- Aktif sepet IndexedDB'de tutulur (sayfa yenilenince kaybolmaz)

## 4) Veri bütünlüğü
- Satış geçmişi eklendiğinde satırlarda snapshot alanları tutulacak (ürün/fiyat değişse de geçmiş bozulmaz)
- Satış iptali "silme" değil "iptal" statüsü olacak (Faz 2)
- Yedek dosyasında `schemaVersion` olacak (Faz 2)

## 5) Geliştirme disiplini
- Küçük, odaklı değişiklik
- Değişiklik sonrası doğrulama: `npm run build`
- Kritik hesaplama değişikliklerinde senaryo testi çalıştır
- Bir AI'dan diğerine geçerken `TODO.md` handoff formatı kullanılır

## 6) Veresiye defteri
- Veresiye satışta müşteri seçimi zorunludur (kime ait olduğu bilinmeyen borç takip edilemez)
- Bakiye saklanmaz; `veresiye satışlar − iptal edilmemiş tahsilatlar` olarak hesaplanır
- Tahsilat silinmez, iptal edilir; borçtan fazla tahsilat girilemez
- Tahsilat alındığı günün kasasına girer, ciroya eklenmez
- Müşteriye bağlı veresiye satışlar arşivlenmez (bakiye bunlardan hesaplanır)
- Eski notlu veresiyeler otomatik bağlanmaz; müşteriyi kullanıcı seçer

## 7) Kasa ve gün sonu
- Kasa yalnızca nakdi izler: `gün başı + nakit satış + nakit tahsilat + kasaya konan − gider − kasadan alınan − iade`
- Gün kapanışı o anki toplamları saklar; sonraki değişiklikler kapanışı bozmaz
- Kapanan gün ve öncesi kilitlenir (gider/kasa kaydı eklenmez, iptal edilmez); yalnızca son kapanış yeniden açılabilir
- Kapanmış güne ait nakit satış veya tahsilat iptal edilirse iade bugünkü kasadan düşülür
- Sayımdan sonra kasada kalan, bir sonraki günün gün başı nakdi olur; arada kapatılmamış gün varsa tahmin edilmez
- Gider tahmini kârdan düşülmez (toptancı ödemesi alış fiyatıyla iki kez sayılırdı)

## 8) Otomatik yedek
- Klasöre yazma yalnızca klasör seçmeyi destekleyen tarayıcılarda (bilgisayarda Edge/Chrome) çalışır; diğerlerinde gün kapanışında hatırlatılır
- Yedek, gün kapatılınca ve günün ilk açılışında yazılır; geri okunup doğrulanmadan alınmış sayılmaz
- Her yedek ayrı dosyadır. Uygulama yalnızca bu cihazın yazdığı eski dosyaları siler: son 30 yedek ve her ayın son yedeği kalır
- Klasör seçimi cihaza özeldir (`esnaf-gramaj-device`), yedeğe girmez ve geri yüklemeden etkilenmez
- Uygulamanın kendi klasörü seçilemez; yedek, arşiv ve CSV dosyaları `.gitignore` içindedir

## 9) PIN kilidi
- PIN bu cihaza özeldir: özeti yedeğe yazılmaz, yedek geri yüklenince mevcut kilit korunur
- PIN ekranı kilitler, kayıtları şifrelemez
- Hareketsizlik süresi geçen zamana göre ölçülür; telefon uykudan dönünce de kilitlenir

## 10) Mal alışı ve toptancı
- Toptancı bakiyesi saklanmaz; `iptal edilmemiş alışlar − iptal edilmemiş ödemeler` olarak hesaplanır
- Nakit ödeme kasaya gider olarak yazılır ve yalnızca toptancı sayfasından iptal edilir
- Alış iptali stoğu geri alır; alış fiyatını yalnızca o zamandan beri değişmediyse eski haline getirir

## 11) Veresiye limiti ve gecikme
- Tahsilatlar en eski borçtan düşülür; geciken gün kayıtlardan hesaplanır, saklanmaz
- Limit satışı engellemez, onay ister. Boş limit sınırsız demektir

## 12) Raporlar
- Dönem karşılaştırması aynı uzunluktaki önceki dönemle yapılır
- Ürün kârında satış indirimi kalemlere kuruşu kuruşuna dağıtılır; alış fiyatı olmayan ürüne kâr yazılmaz
