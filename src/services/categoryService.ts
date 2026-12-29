import { db, getSystemCategory, uid, type Category } from '../db';
import { normalizeTr } from '../domain/money';

export async function saveCategory(input: { editingId: string | null; name: string; color: string }): Promise<void> {
  const trimmed = input.name.trim();
  if (!trimmed) throw new Error('Kategori adı boş olamaz.');

  await db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray();
    const dup = all.find(c => c.id !== input.editingId && normalizeTr(c.name) === normalizeTr(trimmed));
    if (dup) throw new Error(`"${trimmed}" adında bir kategori zaten var.`);

    if (input.editingId) {
      const c = all.find(x => x.id === input.editingId);
      if (!c) throw new Error('Kategori bulunamadı.');
      await db.categories.put({ ...c, name: trimmed, color: input.color });
    } else {
      // BUG-10 fix: keep user categories before system "Diğer" (sortOrder 9999)
      const maxNonSystemSort = all.filter(c => !c.isSystem).reduce((m, c) => Math.max(m, c.sortOrder), 0);
      await db.categories.add({
        id: uid('cat-'),
        name: trimmed,
        color: input.color,
        sortOrder: Math.min(maxNonSystemSort + 1, 9998),
        isSystem: false,
        createdAt: Date.now(),
      });
    }
  });
}

export async function deleteCategory(category: Category): Promise<{ movedCount: number }> {
  if (category.isSystem) throw new Error('"Diğer" sistem kategorisi silinemez.');
  const other = await getSystemCategory();
  let movedCount = 0;

  await db.transaction('rw', [db.products, db.categories], async () => {
    const affected = await db.products.where('categoryId').equals(category.id).toArray();
    movedCount = affected.length;
    const now = Date.now();
    for (const p of affected) {
      await db.products.put({ ...p, categoryId: other.id, updatedAt: now });
    }
    await db.categories.delete(category.id);
  });

  return { movedCount };
}

export async function moveCategory(categoryId: string, dir: -1 | 1): Promise<void> {
  await db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray();
    const sorted = [...all].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
    const idx = sorted.findIndex(x => x.id === categoryId);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return;

    // Reassign clean distinct sortOrders (system stays at 9999)
    const target = sorted[idx]!;
    sorted[idx] = sorted[swapIdx]!;
    sorted[swapIdx] = target;

    let order = 1;
    for (const c of sorted) {
      const nextSort = c.isSystem ? 9999 : order++;
      if (c.sortOrder !== nextSort) {
        await db.categories.update(c.id, { sortOrder: nextSort });
      }
    }
  });
}
