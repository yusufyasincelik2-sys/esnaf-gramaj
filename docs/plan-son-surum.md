# Son sürüm planı (31 Aralık 2026)

Amaç: Uygulamayı esnafın deneyebileceği, eksiksiz bir sürüme getirmek.

## Ortak kurallar
- Para kuruş, birim fiyat 1/10000 TL, gramaj 0,1 g; hepsi tam sayı. Para hesabında `float` yok.
- Bakiye saklanmaz, kayıtlardan hesaplanır. Para kaydı silinmez, iptal edilir.
- Çok adımlı yazmalar tek transaction içinde yapılır. Her yeni tablo yedeğe girer.
- Veri tabanı ve yedek sürümü 8. Eski yedekler yüklenir; yeni yedekler eski sürümde açılmaz.

## İşler
1. **PIN kilidi:** özet yedeğe yazılmaz, geri yükleme kilidi kaldırmaz, telefonda kilitle düğmesi, açılışta içerik görünmez, uykudan dönüşte süre dolmuşsa kilitlenir.
2. **Mal alışı ve toptancı:** alış kaydı stok ve alış fiyatını günceller, kalan tutar toptancı borcu olur. Nakit ödeme kasadan gider yazılır.
3. **Alınacaklar listesi:** biten ve azalan ürünler, WhatsApp ile gönderme.
4. **Raporlar:** bu ay, geçen ay, önceki dönemle karşılaştırma, günlük grafik.
5. **Ürün kârı:** tüm ürünlerin satış ve kârı, satılmayan ürünler.
6. **Veresiye:** geciken borç günü, müşteri limiti ve satışta uyarı.
7. **Barkod:** ürüne barkod, satış ekranında USB okuyucu.
8. **Etiket:** seçilen ürünlere fiyat etiketi yazdırma.
9. **Denetim:** bağımsız hata ve güvenlik incelemesi, düzeltme, tarayıcıda telefon boyutunda uçtan uca deneme.

## Kapsam dışı
Bulut eşitleme, çoklu kullanıcı, yazar kasa / e-Fatura, tartı bağlantısı.
