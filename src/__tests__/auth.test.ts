import { describe, expect, it } from 'vitest';
import { generateRecoveryCode, generateSalt, hashSecret, verifySecret } from '../utils/auth';

describe('PIN Authentication & Crypto (PBKDF2)', () => {
  it('generates distinct random salts and verifies matching secrets', async () => {
    const salt1 = generateSalt();
    const salt2 = generateSalt();
    expect(salt1).not.toBe(salt2);

    const hash = await hashSecret('2580', salt1);
    expect(hash).not.toContain('2580');
    expect(await verifySecret('2580', salt1, hash)).toBe(true);
    expect(await verifySecret('9999', salt1, hash)).toBe(false);
    expect(await verifySecret('2580', salt2, hash)).toBe(false);
  });

  it('generates readable recovery codes and verifies case-insensitively', async () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    const salt = generateSalt();
    const hash = await hashSecret(code, salt);
    expect(await verifySecret(code.toLowerCase(), salt, hash)).toBe(true);
    expect(await verifySecret('AAAA-BBBB-CCCC', salt, hash)).toBe(false);
  });
});
