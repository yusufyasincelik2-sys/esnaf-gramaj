import { parseTlScaled } from '../../domain/money';

/** Empty means no limit (null); 0 means no credit at all. */
export function parseLimitInput(raw: string): number | null {
  if (!raw.trim()) return null;
  const kurus = parseTlScaled(raw, 2);
  if (kurus === null || kurus < 0) throw new Error('Geçerli bir veresiye limiti girin (örn. 1.250) veya boş bırakın.');
  return kurus;
}

export function formatLimitInput(kurus: number | undefined): string {
  return kurus === undefined ? '' : (kurus / 100).toFixed(2).replace('.', ',').replace(/,00$/, '');
}
