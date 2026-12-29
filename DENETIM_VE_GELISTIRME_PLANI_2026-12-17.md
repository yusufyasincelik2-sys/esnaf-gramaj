# Esnaf-Gramaj — Güncel Denetim ve Geliştirme Planı

**Rapor tarihi:** 17 Aralık 2026  
**İncelenen proje:** `C:\Users\yusuf\OneDrive\Desktop\Esnaf-Gramaj`  
**Kapsam:** Kaynak kodun salt okunur incelemesi ve mevcut AGY planıyla karşılaştırma. Proje dosyaları değiştirilmedi; test veya build çalıştırılmadı.

## Yönetici özeti

Uygulama ürün/kategori tanımı, gramaj, fiyat, satış, stok ve raporlama akışlarını içeren MVP’nin ötesinde bir noktada. Kullanıcı ihtiyacındaki sektör ayrımı (ör. manavın meyveleri, şarküterinin peynirleri) ürünleri kategori/işletme bağlamında düzenleyen esnek kategori ve ürün modeliyle karşılanabilir; her sektör için ayrı uygulama ya da ayrı kod yolu gerekmiyor. Denetimde en önce ele alınması gereken alanlar ürün miktarı girişinde binlik ayraç, satış iptalinde stok iadesinin tekrarlanması, yedek içeriğinin doğrulanması, CSV çıktısı ve yerel veriye erişim adresidir.

Önceki `KOALISYON_GELISTIRME_PLANI.md` 12 Aralık 2026 tarihli, AGY tarafından 6 uzmanlı değerlendirme olarak sunulmuş. Aynı proje sohbetinde yer alıyor. Bu oturumda yeni AGY istemi göndermeye çalışırken arayüz kullanıcı girdisi algıladığı için durdu; dolayısıyla AGY’den güncel bir yanıt alınmadı. Aşağıdaki plan kendi kaynak incelemesini ve eski AGY planının ilgili bulgularını açıkça ayırır.

## Doğrudan kontrol edilen bulgular

| Öncelik | Bulgu ve etki | Kaynak / durum |
|---|---|---|
| **P0 — veri bütünlüğü** | `gramTenthsToGramString` binlik nokta ekliyor (`1000` g → `1.000`); `parseDecimalInput` tek noktayı ondalık kabul ediyor (`1.000` → `1`). Bu gösterim düzenleme alanına verildiğinde gramaj/stok 1000 kat küçülebilir. Ekran gösterimi ile düzenlenebilir ham girdi ayrılmalı. | `src/utils/money.ts` (gram formatı ve parse fonksiyonları); önceki AGY planı aynı senaryoyu raporluyor. Düzenleme alanına bağlandığı yerler ayrıca AGY planındaki `SalePage.tsx`, `ProductsPage.tsx` referanslarında listelenmiş. |
| **P0 — stok/satış bütünlüğü** | `cancelSale` işlemi transaction kullanıyor fakat satışı güncellemeden önce veritabanından güncel durumunu transaction içinde yeniden okumuyor. Aynı satış için hızlı/çift iptal çağrısı, iptal/iade hareketini çoğaltabilir. Ayrıca iade kararı geçerli ayardaki `stockEnabled` değerine göre veriliyor; satış anındaki stok izleme durumuyla tutarlılık ayrıca ele alınmalı. | `src/pages/SalesPage.tsx`, `cancelSale` yaklaşık 131–166. Kod okumasıyla doğrulandı; çift çağrı senaryosu çalıştırılmadı. |
| **P0 — yedek kurtarma** | Yedekte ürün/kategori dizilerinin yalnızca dizi olup olmadığı kontrol ediliyor. İç kayıtlar `as Product[]` vb. tür iddialarıyla kabul ediliyor; satış, sepet ve ayarlar alanlarında bozuk kayıtlar geri yükleme sırasında beklenmeyen davranış veya veri kaybı doğurabilir. Eski sürüm kayıtları da varsayılanlarla tam normalize edilmiyor. | `src/utils/backup.ts`, `parseAndMigrateBackup` yaklaşık 70–119. Fonksiyon gövdesi doğrudan incelendi. |
| **P1 — rapor güvenliği/doğruluğu** | CSV dışa aktarımı `csvEscape` kullanıyor ancak formül başlangıç karakterleri (`=`, `+`, `-`, `@`, tab ve satır sonu) için Excel/Calc formül enjeksiyonu önlemi bu akışta görünmüyor. İptal satışları durum etiketiyle veriliyor; tutarların rapor toplamına nasıl katılacağı açıkça tanımlanmalı. | `src/pages/SalesPage.tsx`, `exportCsv` yaklaşık 204–243; iptal işlemi yaklaşık 131–166. Çalıştırılabilir CSV denemesi yapılmadı. |
| **P1 — veri erişimi / başlangıç** | `Baslat.bat` uygulamayı `http://localhost:4173` adresinde açıyor, Vite preview ise `--host 127.0.0.1` ile çalıştırılıyor ve `--strictPort` yok. `localhost` ile `127.0.0.1` tarayıcıda farklı origin olduğundan farklı IndexedDB görünebilir; port doluysa yeni port da boş veri izlenimi yaratabilir. | `Baslat.bat` doğrudan okundu; önceki AGY planıyla da örtüşüyor. |
| **P1 — kalıcı sepet** | Önceki kaynak incelemesinde indirim değerlerinin React bileşen durumunda, park edilen sepet verisinin ise IndexedDB’de tutulduğu görüldü. İndirim sepet taslağının parçası değilse müşteri değişiminde başka sepete sızabilir veya yenilemede kaybolabilir. | `src/pages/SalePage.tsx` ve `src/db.ts` önceki statik okumada; eski AGY planı BUG-04 olarak belirtmiş. Bu turda ilgili aralık yeniden açılmadı; düzeltme öncesi kod referansları teyit edilmeli. |
| **P1 — eşzamanlı satış** | Satış numarası üretimi ve stok sınırı kontrolünün satış kaydıyla aynı atomik işlemde ve benzersiz kayıt güvencesi altında olması gerekir. Önceki incelemede `getNextSaleNo` ve stok kontrolünün işlem dışında olduğu belirtilmişti. | `src/db.ts`, `src/pages/SalePage.tsx`; önceki statik inceleme/AGY planı. Bu turda eşzamanlı satış çalıştırması yapılmadı. |
| **P1 — para hesabı** | Proje kararı para işlemlerinde kayan nokta ile hesap yapmamayı söylerken mevcut para/indirim hesaplarında `number` tabanlı aritmetik bulunuyor. Kesin riskli örnekler için sınır değer testi gerekir; temel plan kuruş tamsayısı ve ondalık metin ayrıştırma olmalı. | `src/utils/money.ts`, `src/utils/faz3Math.ts`; önceki kod okuması ile `KARARLAR.md` kuralı karşılaştırıldı. |
| **P2 — ölçek** | Önceki incelemede `App.tsx` kökünde tüm satışların `toArray()` ile belleğe alınması raporlanmıştı. Satış geçmişi büyüdükçe başlangıç belleği ve render maliyeti artar. | `src/App.tsx` / `src/pages/SalesPage.tsx`; eski AGY raporu ve önceki statik inceleme. Hacim testi çalıştırılmadı. |
| **P2 — dokümantasyon tutarlılığı** | `TODO.md` tamamlandı dediği fazlarla `README.md` planlandı olarak işaretlediği fazlar arasında tutarsızlık var; yeni geliştiricinin kapsamı ve mevcut durumu yanlış anlamasına yol açabilir. | `TODO.md`, `README.md`, önceki okumada karşılaştırıldı. |

> Öncelik tanımı: P0 satış, miktar veya stok verisini yanlış kaydetme/geri yükleme riski; P1 önemli iş akışı, güvenlik veya hesap tutarlılığı; P2 büyüme, kullanılabilirlik ve bakım iyileştirmeleri. Satır numaraları yaklaşık olabilir; uygulama öncesi güncel dosyada yeniden bulunmalıdır.

## AGY görüşü ve karşılaştırma

Önceki AGY koalisyonu; `1.000` gram girişinin yanlış okunması, kart/havale için nakit yuvarlaması, satış iptalinde yinelenen stok iadesi, park edilen sepette indirim sızıntısı, CSV formül enjeksiyonu, yedek doğrulama eksikleri, `Baslat.bat` origin/port uyumsuzluğu, satış numarası yarışı ve sınırsız geçmiş yükleme konularını önceliklendirmiş. Bu oturumda güncel koda doğrudan baktığım alanlardan gram formatı, iptal transaction’ının idempotent olmayışı, yedek içi tip doğrulama eksikliği, CSV koruması ve başlatma adresi riskini destekleyen kod bulundu.

Önceki AGY planındaki nakit yuvarlama, print, kâr hesabı, hata sınırı ve erişilebilirlik bulguları değerli takip maddeleridir; bu oturumda her birini güncel satırlarda yeniden doğrulayamadım. Planlamada bunları P1/P2 doğrulama maddesi olarak tutmak gerekir, kesin güncel hata iddiası olarak değil.

AGY’ye bu turda yeni yanıt alınamadı: Antigravity, yeni istemi yazma girişiminde “user input detected” uyarısıyla etkileşimi durdurdu. Kullanıcı arayüzü denetimi sonrası yeniden danışma yapılabilir.

## Önceliklendirilmiş yol haritası

### Faz 0 — Güvenli düzeltme hazırlığı

1. Veritabanı yedeği al ve geri yüklemenin güvenli kopya davranışını belgele.
2. Satış, ürün gramajı, stok hareketi ve yedek şeması için tek doğruluk kaynaklarını tanımla.
3. Her hata için mevcut davranışı ve kabul kriterini kayda geçir; düzeltme öncesi test verisi olarak küçük örnek yedek oluştur.

**Çıkış ölçütü:** Her P0 bulgusu için yeniden üretilebilir senaryo ve beklenen sonuç yazılı.

### Faz 1 — Veri ve para doğruluğu (yeni özellik yok)

1. Gösterim biçimlendiricilerini düzenleme alanlarına doğrudan vermeyi bırak; ham, binlik ayraçsız gram/fiyat serializer’ı kullan. `1.000 g`, `1,250 g`, `0,5 kg` gibi gösterimlerle giriş davranışını açıkça ayır.
2. İndirim, dara, gramaj, birim fiyat ve toplam hesabında kuruş/gramın tamsayı temsiline geçişi tasarla; yuvarlama politikasını ödeme türüne göre açık hale getir.
3. Sepet indirim değerlerini her sepet kaydına bağla; park/geri çağır/yenile akışında aynı sepetin verisini koru.
4. İptal işlemini tek işlem içinde idempotent yap: güncel satış durumunu oku, yalnızca `completed` durumunu `cancelled` yap, ilk satışın stok hareketlerini tersle ve tekrar çağrıda yeni iade üretme. Satış anındaki birim/stok snapshot’ını kullan.
5. Satış numarası, stok kontrolü, satış ekleme ve stok hareketlerini tek transaction ve benzersiz anahtar/idempotency kuralıyla güvenceye al.

**Çıkış ölçütü:** 1 kg/1000 g düzenlenip kaydedilince aynı değer kalır; aynı iptal iki kez çalıştırıldığında stok ve hareket sayısı ikinci kez değişmez; nakit dışı ödemede nakit yuvarlaması uygulanmaz; bekleyen sepetler indirimini korur.

### Faz 2 — Yedek, dışa aktarma ve güvenilir başlatma

1. Yedek için sürüm bazlı şema doğrulayıcı yaz: kategori/ürün/satış/sepet/ayar/stok hareketi kayıtlarını alan alan doğrula; bozuk veriyi sessizce boş diziye dönüştürme; boyut sınırı ve açıklayıcı hata ver.
2. Eski yedekleri güncel şemaya açıkça migrate et; eksik alanlara yalnızca belgelenmiş varsayılan ata; restore öncesi güvenlik yedeğini teyit et.
3. CSV hücrelerini Excel formül enjeksiyonuna karşı nötrleştir; iptal satışlarını ayrı durumla ve tanımlı raporlama kuralıyla dışa aktar.
4. `Baslat.bat` ve Vite preview için aynı host ve sabit port kullan; port doluysa başka origin’de sessizce açmak yerine anlaşılır hata ver.
5. Bozuk veri, tarayıcı depolama kotası ve DB hatalarında kullanıcıya toparlanma yönlendirmesi göster.

**Çıkış ölçütü:** Bozuk yedek içeri aktarılmadan önce reddedilir; eski desteklenen sürüm yedekleri tutarlı normalize edilir; CSV’de formül çalışmaz; tek başlatıcı her seferinde aynı origin’i açar.

### Faz 3 — Rapor ölçeği ve bakım kolaylığı

1. Satış geçmişi için sayfalama/tarih aralığı sorgusu kullan; tüm geçmişi uygulama köküne yükleme.
2. Satış, ürün, stok, sepet ve kategori DB kurallarını servis katmanında merkezileştir; `SalePage` gibi büyük ekranları bağımsız bileşenlere ayır.
3. TypeScript strict geçişini, hata sınırını ve otomatik test altyapısını parça parça getir.
4. `README`, `TODO`, `KARARLAR` ve geliştirme planını aynı faz/durum kaynağına göre güncelle.

**Çıkış ölçütü:** Büyük satış geçmişinde son satış ve satış ekranı performansı kabul edilebilir; iş kuralları tek yerde; dokümanlardaki faz durumu aynı.

### Faz 4 — Esnaf/tezgâh kullanım iyileştirmeleri

1. Ürün kategori akışını sektör örnekleriyle başlat: Manav (meyve/sebze), şarküteri (peynir/zeytin), kasap, kuruyemiş. Bunlar isteğe bağlı başlangıç şablonları olsun; kullanıcı kendi kategori ve ürün adını ekleyebilsin.
2. Ürün eklerken kategori, birim türü, gram/adet fiyatı ve isteğe bağlı stok takibini anlaşılır alanlarla kur.
3. Mobilde hızlı satış, sabit sepet özeti, yeterli dokunma alanı, yüksek kontrast ve erişilebilir klavye akışı ekle.
4. Sabah toplu fiyat güncelleme, dara kısa yolları, para üstü hesaplayıcısı ve fiş paylaşımını ancak Faz 1–3 çıkış kriterleri sağlandıktan sonra değerlendir.

**Kapsam sınırı:** Tam cari/veresiye defteri, tedarikçi/stok maliyet motoru, bulut senkronizasyonu ve mali belge düzenleme bu sürüm hedefinde değil. Parçalı ödeme gibi kapsam genişleten işler ayrı ürün kararı ve veri modeli gerektirir.

## Kabul ve doğrulama kontrol listesi

- [ ] 1000 g, 1250 g ve 0,5 kg değerleri ürün düzenleme, stok güncelleme ve satış ekranlarında değer kaybetmeden korunur.
- [ ] Kart/havale satışında nakit yuvarlaması uygulanmaz; nakit yuvarlama farkı ayrı ve açıklanabilir görünür.
- [ ] Park etme/geri çağırma, birden fazla sepet ve sayfa yenileme indirim değerlerini birbirine karıştırmaz.
- [ ] İptal, satış kaydını ve stok hareketlerini bir kez tersler; tekrar iptal yeni hareket üretmez; ürün birimi daha sonra değişmiş olsa da eski satış snapshot’ı esas alınır.
- [ ] Geçersiz yedek hiçbir tabloyu temizlemeden önce reddedilir; eski şema varsayılanları tanımlıdır.
- [ ] `=`, `+`, `-`, `@`, tab veya CR ile başlayan CSV alanları formül olarak çalıştırılmaz; iptal satış rapor kuralına göre işaretlenir.
- [ ] Uygulama birden çok port/host altında boş veri tabanı izlenimi oluşturmaz.
- [ ] Büyük satış arşivi tüm uygulama kökünde belleğe alınmadan tarihe göre sorgulanır.
- [ ] Her fazın testleri ve manuel satış/fiş/backup denemeleri tamamlanmadan sonraki faza geçilmez.

## İnceleme sınırları

Bu rapor statik kod incelemesine dayanır; çalışan uygulamada otomatik test, build veya gerçek cihaz/Excel denemesi yapılmadı. Bu nedenle eşzamanlı satış, CSV’nin Excel’de açılışı ve büyük veri performansı “yüksek olasılıklı risk / doğrulanacak” olarak ele alınmalıdır.
