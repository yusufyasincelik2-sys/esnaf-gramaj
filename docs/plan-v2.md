# Esnaf İçin Ürün ve Gramaj Hesaplama Uygulaması — Ürün Planı (v2)

## 1. Amaç

Esnafın (manav, şarküteri, kuruyemişçi, kasap, aktar vb.) ürünlerini kendi belirlediği kategoriler altında kaydedebilmesi ve müşterinin aldığı gramaja veya istediği tutara göre ödenecek tutarı **hızlı, hatasız ve internetsiz** hesaplayabilmesi.

---

## 2. Kullanıcı, Platform ve Teknik Kararlar

### 2.1. Kullanıcı ve Kullanım Şekli

- Uygulama farklı sektörlerdeki esnaflara uyum sağlar. Her esnaf kendi kategorilerini ve ürünlerini oluşturur.
- **Tezgah başı kullanım:** Büyük dokunma alanları (en az 48×48 px), büyük yazı, yüksek kontrast, az adımlı ekranlar.
- **Tek cihaz, tek kullanıcı:** Kayıtlar esnafın kendi cihazında tutulur.

### 2.2. Platform: PWA (Progressive Web App)

- Telefon, tablet ve bilgisayarda tarayıcıdan açılır, ana ekrana uygulama gibi kurulabilir.
- **Service Worker** sayesinde internet olmadan tamamen çalışır (offline-first).
- **Veri saklama:** `IndexedDB` (ör. `Dexie.js` ile). `localStorage` yaklaşık 5 MB ile sınırlı olduğu ve satış geçmişi bu sınırı hızla dolduracağı için kullanılmaz.
- Tarayıcının verileri silmemesi için `navigator.storage.persist()` ile kalıcı depolama izni istenir.

### 2.3. Para ve Sayı Hassasiyeti (Kritik Kural)

> [!IMPORTANT]
> JavaScript'te `0.1 + 0.2 = 0.30000000000000004` olduğu için tutarlar asla doğrudan `float` ile toplanmaz.

- **Tutarlar** kuruş cinsinden tam sayı (`integer`) olarak saklanır: `40,00 TL → 4000`.
- **Birim fiyatlar** en az 4 ondalık hassasiyetle saklanır (ör. `0,3500 TL/g`). Bunun için fiyatlar `1/10000 TL` biriminde tam sayı olarak tutulur ya da `decimal.js` kullanılır.
- **Gramaj** en fazla 1 ondalık (ör. `125,5 g`); adet tam sayı.
- **Yuvarlama sırası:**
  1. Her satır tutarı hesaplanır ve **satır bazında** 2 ondalığa (kuruşa) yuvarlanır (bankacı değil, standart "yarım yukarı" yuvarlama).
  2. Ara toplam = yuvarlanmış satır tutarlarının toplamı. Böylece fişteki satırların toplamı her zaman ara toplamı tutar.
  3. İndirim ara toplama uygulanır.
  4. İsteğe bağlı **kasa yuvarlaması** (en yakın `0,50 TL` veya tam `TL`) en son uygulanır ve fark fişte ayrı satır olarak gösterilir (`Yuvarlama: -0,23 TL`).

---

## 3. Temel Bölümler

### 3.1. Kategoriler

- Kategori ekleme, yeniden adlandırma, sıralama ve silme.
- Örnek kategoriler: Meyve, Peynir, Kuruyemiş, Şarküteri, Bakliyat, Diğer.
- Sınırsız kategori oluşturulabilir.
- **"Diğer" sistem kategorisi:** Her zaman vardır, yeniden adlandırılabilir ama **silinemez**. Silinen kategorilerin ürünleri buraya taşınır.
- İsteğe bağlı renk etiketi (tezgahta hızlı ayırt etmek için).

### 3.2. Ürünler

- **Temel alanlar:** Ürün adı, kategorisi, birim fiyatı ve fiyat birimi.
- **Fiyat birimi:** `TL/kg` veya `TL/g` (Faz 1); `TL/adet` (Faz 3).
- **Favori:** Sık satılan ürünler satış ekranının en üstünde sabitlenir.
- **Pasif (mevsimlik) durumu:** Sezonu biten ürün silinmeden satış listesinden gizlenir.
- **Alış fiyatı (opsiyonel, Faz 3):** Kâr raporu için.
- Ürün ekleme, düzenleme, silme; ada göre anlık arama (Türkçe karakter duyarsız: "sut" yazınca "Süt" bulunur).
- Örnek: `Elma — Meyve — 80 TL/kg`; `Kaşar — Peynir — 350 TL/kg`.

### 3.3. Satış ve Hesaplama

- Ürün kategori listesinden, favorilerden veya aramayla seçilir.
- Miktar girişi varsayılan olarak **gram**dır; istenirse **kg** girişine geçilebilir (`1,25 kg → 1250 g`).
- Tutar her tuşa basışta anında güncellenir.

**Hesaplama formülleri:**

| Fiyat birimi | Formül | Örnek |
|---|---|---|
| `TL/kg` | `gram × kg fiyatı ÷ 1000` | `250 g × 400 TL/kg = 100,00 TL` |
| `TL/g` | `gram × gram fiyatı` | `125,5 g × 0,35 TL/g = 43,93 TL` |
| `TL/adet` | `adet × adet fiyatı` | `3 adet × 12,50 TL = 37,50 TL` |

**Ters hesaplama (tutara göre gramaj):**

Müşteri *"100 TL'lik kaşar ver"* dediğinde:
1. Esnaf hedef tutarı girer → uygulama **hedef gramajı** gösterir (`100 ÷ 350 × 1000 ≈ 285,7 g`).
2. Esnaf ürünü tartar; tartı tam hedefi göstermeyeceği için **gerçek tartılan gramajı** girer (ör. `292 g`).
3. Sepete gerçek gramajın tutarı eklenir (`102,20 TL`).

**Diğer satış özellikleri:**

- **Hızlı gramaj butonları:** `100 g`, `250 g`, `500 g`, `1 kg` (ayarlardan değiştirilebilir).
- **Dara düşme (Faz 2):** Kap ağırlığı girilir, `net = brüt − dara`. Dara brütten büyük ya da eşit olamaz.
- **Sepet işlemleri:** Satır ekleme, gramaj düzenleme, satır silme, sepeti temizleme (onaylı).
- **Sepet bekletme (Faz 2):** Mevcut sepet beklemeye alınır, yeni müşteriye geçilir; bekleyen sepetler listeden geri çağrılır.
- **Açık sepet korunur:** Uygulama kapansa veya sayfa yenilense de yarım kalan sepet kaybolmaz.

### 3.4. Ödeme, Satış Geçmişi ve Raporlar (Faz 2)

- **Ödeme yöntemi:** `Nakit`, `Kart (POS)`, `Havale/EFT`.
- Tamamlanan satışlar tarih ve saatle kaydedilir.
- Satış ayrıntısında ürün adı, kategori, net gramaj, dara, **satış anındaki birim fiyat**, satır tutarı, indirim ve genel toplam görünür.
- **Raporlar:** Günlük toplam, ödeme yöntemine göre dağılım, seçilen tarih aralığında toplam ve satış adedi, en çok satan ürünler.
- **Gün sınırı ayarı:** Gece yarısından sonra açık kalan dükkanlar için "gün sonu saati" (ör. `04:00`) ayarlanabilir.
- **Gün sonu özeti:** "Günü kapat" ile o günün toplamları (nakit/kart/havale, satış sayısı, iptaller) tek ekranda gösterilir ve paylaşılabilir.
- **Satış iptali:** Hatalı satış silinmez, `iptal` olarak işaretlenir ve raporlardan düşülür. Stok takibi açıksa stok geri eklenir.
- Geçmiş satışlar tarih, ürün adı veya tutara göre aranabilir.

### 3.5. Fiş (Faz 3)

- Fiş görünümünde: işletme adı/telefonu (ayarlardan), tarih-saat, satış no, ürünler, gramajlar, birim fiyatlar (`TL/kg` / `TL/g` açıkça), indirim, yuvarlama, ödeme türü, genel toplam.
- Fişin altında **zorunlu ibare: "Bilgi fişidir, mali değeri yoktur."**

> [!WARNING]
> Bu fiş yazar kasa (ÖKC) fişinin veya e-Arşiv faturanın yerine geçmez. Esnafın yasal belge düzenleme yükümlülüğü devam eder.

- **Yazdırma:** Tarayıcı yazdırma; 58 mm / 80 mm termal yazıcı için ayrı yazdırma şablonu (CSS `@media print`).
- **Paylaşma:** Web Share API ile metin veya görsel olarak (WhatsApp vb.); desteklenmeyen cihazlarda panoya kopyalama.

### 3.6. Stok Takibi (Faz 3)

- Genel ayarlardan açılıp kapatılır; açıkken ürün bazında da seçilebilir.
- Ürüne stok miktarı ve kritik stok eşiği girilir.
- Satış tamamlandığında satılan **net** miktar stoktan düşülür.
- **Stok hareketleri:** Her değişiklik kayıt altına alınır:
  - `Mal girişi` (+)
  - `Satış` (−)
  - `İptal iadesi` (+)
  - `Fire / zayiat` (−) — çürüyen meyve, kuruyan peynir vb.
  - `Sayım düzeltmesi` (±)
- Kritik eşik altında sarı, tükendiğinde kırmızı uyarı gösterilir.
- **Yetersiz stok davranışı (ayar):** "Uyar ama sat" (varsayılan; tartıdaki gerçek mal kayıttan fazla olabilir) veya "Satışı engelle".

### 3.7. İndirim (Faz 3)

- Ara toplama tutar (`TL`) veya yüzde (`%`) indirim.
- İndirim ara toplamı aşamaz; yüzde `0–100` aralığında olmalıdır.
- Raporlarda brüt satış, toplam indirim ve net satış ayrı gösterilir.

### 3.8. Yedekleme ve Geri Yükleme (Faz 2)

- **Dışa aktarım:** Tüm veriler tarih damgalı tek `JSON` dosyası (`esnaf-yedek-2026-12-12.json`).
- Yedek dosyası `schemaVersion` alanı içerir. Eski sürüm yedekleri geri yüklenirken otomatik dönüştürülür (migration).
- **Geri yükleme:** Yalnızca **"tümünü değiştir"** modu. Yüklemeden önce mevcut verinin otomatik yedeği alınır ve kullanıcıdan onay istenir. (Birleştirme modu çakışma riski nedeniyle bu sürümde yok.)
- Dosya bozuk veya geçersizse hiçbir veri değiştirilmez, anlaşılır hata gösterilir.
- **Yedek hatırlatıcısı:** Son yedekten 7 gün geçtiyse uyarı gösterilir.
- **CSV dışa aktarım (Faz 3):** Satış raporları Excel'de açılabilir (`;` ayırıcı, UTF-8 BOM ile Türkçe karakter uyumlu).

---

## 4. Doğrulamalar ve Kenar Durumları

- **Zorunlu alanlar:** Ürün adı, kategori adı ve birim fiyat boş bırakılamaz; baştaki/sondaki boşluklar kırpılır.
- **Sayısal sınırlar:** Fiyat ve gramaj `> 0`. Makul üst sınır uyarısı (ör. `50.000 g` üzeri gramajda "Emin misiniz?").
- **Ondalık ayırıcı:** Hem virgül (`125,5`) hem nokta (`125.5`) kabul edilir; ekranda Türkçe biçimde gösterilir (`1.250,50 TL`).
- **Birim şeffaflığı:** Fiyatın `TL/kg`, `TL/g` veya `TL/adet` olduğu ürün listesinde, satış satırında ve fişte her zaman yazılır.
- **Tekrar kayıt:** Aynı adlı kategori veya aynı kategoride aynı adlı ürün eklenirken uyarı verilir (büyük/küçük harf ve Türkçe karakter duyarsız).
- **Veri bütünlüğü:**
  - Satış kalemleri satış anındaki ürün adı, kategori adı, birim fiyat ve birim kopyasıyla (**snapshot**) saklanır. Ürün fiyatı değişse, ürün veya kategori silinse bile geçmiş satış ve raporlar bozulmaz.
  - Satışta kullanılmış ürün silinmek istendiğinde **pasife alma** önerilir; yine de silinirse geçmiş kayıtların korunacağı açıklanır.
  - İçinde ürün olan kategori silinirken "X ürün 'Diğer' kategorisine taşınacak" uyarısı gösterilir.
  - Sepette bulunan bir ürünün fiyatı değişirse sepetteki satır eski fiyatla kalır, kullanıcı bilgilendirilir.

---

## 5. Veri Modeli

```text
Category
  id, name, color?, sortOrder, isSystem (Diğer için true), createdAt

Product
  id, categoryId, name,
  unitPrice          // 1/10000 TL cinsinden tam sayı
  priceUnit          // 'kg' | 'g' | 'piece'
  costPrice?         // 1/10000 TL, Faz 3
  isFavorite, isActive,
  trackStock, stockQty?, minStockQty?   // gram veya adet
  createdAt, updatedAt

Sale
  id, saleNo, createdAt, businessDay,   // gün sınırı ayarına göre
  subtotal, discountType?, discountValue?, discountAmount,
  roundingAdjustment, total,            // kuruş cinsinden tam sayı
  paymentMethod      // 'cash' | 'card' | 'transfer'
  status             // 'completed' | 'cancelled'
  cancelledAt?

SaleItem
  id, saleId, productId?,
  productNameSnapshot, categoryNameSnapshot,
  quantity           // net miktar: gram veya adet
  quantityUnit       // 'g' | 'piece'
  grossWeight?, tareWeight?,
  unitPriceSnapshot, priceUnitSnapshot, costPriceSnapshot?,
  lineTotal          // kuruş

StockMovement (Faz 3)
  id, productId, type, quantity (±), saleId?, note?, createdAt

Settings
  businessName, businessPhone, quickWeights[], dayStartHour,
  cashRounding, stockEnabled, negativeStockPolicy, lastBackupAt
```

---

## 6. Kapsam Dışı (Bu Sürümlerde Yok)

- Elektronik tartı (Bluetooth/USB) entegrasyonu
- Bulut senkronizasyonu ve çoklu cihaz
- Çoklu kullanıcı / personel yetkilendirme
- Yazar kasa (ÖKC), e-Arşiv / e-Fatura entegrasyonu
- Veresiye / müşteri cari hesap modülü (ayrı bir ileri faz olarak değerlendirilebilir)
- Barkod okuma

---

## 7. Sürüm Yol Haritası

| Faz | Kapsam |
|---|---|
| **Faz 1 — MVP** | PWA kurulumu ve offline çalışma, IndexedDB; kategori yönetimi ("Diğer" sistem kategorisi dahil); ürün yönetimi (`TL/kg`, `TL/g`, favori, pasif, arama); gram/kg girişiyle anlık hesaplama; ters hesaplama; hızlı gramaj butonları; çok ürünlü sepet ve açık sepetin korunması; kuruş hassasiyetli hesaplama; temel doğrulamalar. |
| **Faz 2 — Satış ve Güvenlik** | Satışı tamamlama ve geçmiş; ödeme yöntemi; günlük/tarih aralığı raporları ve gün sonu özeti; satış iptali; dara; sepet bekletme; JSON yedekleme/geri yükleme ve hatırlatıcı. |
| **Faz 3 — İleri Özellikler** | Fiş (yazdırma/paylaşma); stok takibi ve stok hareketleri; indirim ve kasa yuvarlaması; `TL/adet` birimi; alış fiyatı ve kâr raporu; CSV dışa aktarım. |

---

## 8. Faz 1 Kabul Kriterleri (Test Senaryoları)

| # | Senaryo | Beklenen sonuç |
|---|---|---|
| 1 | `400 TL/kg` ürün, `250 g` | `100,00 TL` |
| 2 | `80 TL/kg` Elma, `500 g` | `40,00 TL` |
| 3 | `0,35 TL/g` ürün, `125,5 g` | `43,93 TL` (43,925 → yarım yukarı) |
| 4 | `89,90 TL/kg` ürün, `333 g` | `29,94 TL` (29,9367) |
| 5 | Sepette 3 satır: `40,00` + `43,93` + `29,94` | Toplam `113,87 TL`, satırların toplamıyla birebir aynı |
| 6 | Ters hesaplama: `350 TL/kg`, hedef `100 TL` | Hedef gramaj `285,7 g` gösterilir |
| 7 | Gramaj alanına `125.5` ve `125,5` yazmak | İkisi de `125,5 g` olarak kabul edilir |
| 8 | Fiyat `0`, boş veya negatif | Kayıt engellenir, hata mesajı gösterilir |
| 9 | Ürün adı yalnızca boşluk | Kayıt engellenir |
| 10 | `1,25 kg` girişi | `1250 g` olarak hesaplanır |
| 11 | Sepet doluyken sayfa yenilenir | Sepet aynen geri gelir |
| 12 | İnternet kapalıyken uygulama açılır | Tüm ekranlar çalışır, veriler görünür |
| 13 | İçinde 5 ürün olan kategori silinir | Uyarı gösterilir, ürünler "Diğer"e taşınır |
| 14 | "Diğer" kategorisi silinmeye çalışılır | Silme seçeneği yoktur / engellenir |

---

## 9. Örnek Kullanım Senaryosu

1. Esnaf uygulamayı tarayıcıdan açar ve ana ekrana ekler.
2. **"Meyve"** kategorisini oluşturur, **"Elma"** ürününü `80 TL/kg` olarak kaydeder ve favoriye ekler.
3. Satış ekranında favorilerden Elma'ya dokunur, `500 g` butonuna basar; satır tutarı `40,00 TL` görünür.
4. Müşteri *"100 TL'lik de muz ver"* der. Esnaf ters hesaplamaya `100` yazar, gösterilen hedef gramaja göre tartar, gerçek gramajı (`1020 g`) girer ve satır sepete eklenir.
5. Uygulama genel toplamı gösterir.
6. *(Faz 2)* Esnaf ödeme türünü `Nakit` seçip satışı tamamlar; satış geçmişe ve günlük toplama eklenir.

Peynir satan esnaf da aynı adımları "Peynir" kategorisi ve kendi ürünleriyle uygular.
