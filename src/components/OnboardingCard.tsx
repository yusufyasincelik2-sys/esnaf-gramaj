import { SECTOR_TEMPLATES, type SectorTemplateKey } from '../services/productService';

export function OnboardingCard(props: {
  onLoadSector: (key: SectorTemplateKey) => void;
  onGoProducts: () => void;
}) {
  const { onLoadSector, onGoProducts } = props;
  return (
    <div className="onboarding-box">
      <h3 style={{ margin: '0 0 8px', color: '#163b27' }}>Hoş Geldiniz! Hızlı Başlangıç</h3>
      <p className="muted small" style={{ margin: '0 0 14px' }}>
        Henüz ürününüz yok. İsterseniz tek tıkla sektörünüze uygun örnek ürün paketini yükleyin (fiyatları hemen düzenleyebilirsiniz), isterseniz ilk ürününüzü kendiniz ekleyin.
      </p>
      <div className="onboarding-grid">
        {(Object.keys(SECTOR_TEMPLATES) as SectorTemplateKey[]).map(key => (
          <button key={key} type="button" className="btn" onClick={() => onLoadSector(key)}>
            {SECTOR_TEMPLATES[key].label} Paketi Yükle
          </button>
        ))}
      </div>
      <div style={{ marginTop: 12 }}>
        <button type="button" className="btn primary" onClick={onGoProducts}>
          + İlk Ürününü Kendin Ekle
        </button>
      </div>
    </div>
  );
}
