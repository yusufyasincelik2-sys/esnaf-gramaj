import { useState } from 'react';
import type { ConfirmOptions } from '../components/ConfirmModal';
import type { Category, Product } from '../db';
import { deleteCategory, moveCategory, saveCategory } from '../services/categoryService';

export function CategoriesPage(props: {
  categories: Category[];
  products: Product[];
  onOk: (t: string) => void;
  onErr: (t: string) => void;
  askConfirm: (opts: ConfirmOptions, onConfirm: () => void) => void;
}) {
  const { categories, products, onOk, onErr, askConfirm } = props;
  const [name, setName] = useState('');
  const [color, setColor] = useState('#3b82f6');
  const [editingId, setEditingId] = useState<string | null>(null);

  const reset = () => {
    setName('');
    setColor('#3b82f6');
    setEditingId(null);
  };
  const startEdit = (c: Category) => {
    setEditingId(c.id);
    setName(c.name);
    setColor(c.color || '#3b82f6');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveCategory({ editingId, name, color });
      onOk(editingId ? 'Kategori güncellendi.' : 'Kategori eklendi.');
      reset();
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Kategori kaydedilemedi.');
    }
  };

  const handleRemove = (c: Category) => {
    if (c.isSystem) {
      onErr('"Diğer" sistem kategorisi silinemez.');
      return;
    }
    const count = products.filter(p => p.categoryId === c.id).length;
    askConfirm(
      {
        title: 'Kategoriyi Sil',
        message:
          count > 0
            ? `"${c.name}" kategorisinde ${count} ürün var. Silinirse bu ürünler "Diğer" kategorisine taşınacak. Devam edilsin mi?`
            : `"${c.name}" kategorisi silinsin mi?`,
        confirmLabel: 'Sil',
        danger: true,
      },
      async () => {
        try {
          const { movedCount } = await deleteCategory(c);
          if (editingId === c.id) reset();
          onOk(movedCount > 0 ? `Kategori silindi, ${movedCount} ürün "Diğer"e taşındı.` : 'Kategori silindi.');
        } catch (err) {
          onErr(err instanceof Error ? err.message : 'Kategori silinemedi.');
        }
      },
    );
  };

  const handleMove = async (c: Category, dir: -1 | 1) => {
    try {
      await moveCategory(c.id, dir);
    } catch (err) {
      onErr(err instanceof Error ? err.message : 'Sıralama güncellenemedi.');
    }
  };

  const sorted = [...categories].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

  return (
    <div className="two-col">
      <section className="panel">
        <div className="panel-header">
          <h2>{editingId ? 'Kategoriyi Düzenle' : 'Yeni Kategori'}</h2>
          {editingId && (
            <button type="button" className="btn ghost" onClick={reset}>
              Vazgeç
            </button>
          )}
        </div>
        <form onSubmit={handleSave}>
          <label className="field">
            <span className="label">Kategori adı *</span>
            <input
              className="input"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="örn. Meyve"
              maxLength={40}
            />
          </label>
          <label className="field">
            <span className="label">Renk (opsiyonel)</span>
            <div className="color-row">
              <input
                type="color"
                className="color-input"
                aria-label="Kategori rengi"
                value={color}
                onChange={e => setColor(e.target.value)}
              />
              <span className="muted small">{color}</span>
            </div>
          </label>
          <div className="form-actions">
            <button type="submit" className="btn primary">
              {editingId ? 'Kaydet' : 'Kategori Ekle'}
            </button>
            {editingId && (
              <button type="button" className="btn" onClick={reset}>
                İptal
              </button>
            )}
          </div>
        </form>
        <p className="muted small note">"Diğer" kategorisi sistem kategorisidir; yeniden adlandırılabilir ama silinemez.</p>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Kategoriler</h2>
          <span className="muted small">{categories.length} kategori</span>
        </div>
        <div className="list">
          {sorted.map((c, idx) => {
            const count = products.filter(p => p.categoryId === c.id).length;
            return (
              <div key={c.id} className="list-row">
                <div className="list-main">
                  <div className="list-title">
                    <span className="dot" style={{ background: c.color || '#888' }} />
                    {c.name}
                    {c.isSystem && <span className="pill-muted">Sistem</span>}
                  </div>
                  <div className="list-sub">{count} ürün</div>
                </div>
                <div className="list-actions">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => handleMove(c, -1)}
                    disabled={idx === 0 || c.isSystem}
                    aria-label={`${c.name} kategorisini yukarı taşı`}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => handleMove(c, 1)}
                    disabled={idx === sorted.length - 1 || c.isSystem || Boolean(sorted[idx + 1]?.isSystem)}
                    aria-label={`${c.name} kategorisini aşağı taşı`}
                  >
                    ↓
                  </button>
                  <button type="button" className="btn small" onClick={() => startEdit(c)}>
                    Düzenle
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => handleRemove(c)}
                    disabled={c.isSystem}
                    aria-label={c.isSystem ? 'Sistem kategorisi silinemez' : `${c.name} kategorisini sil`}
                  >
                    Sil
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
