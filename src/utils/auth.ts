const PBKDF2_ITERATIONS = 100_000;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O, 1/I karışıklığı yok

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Rastgele salt üretir (16 byte). */
export function generateSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

/** Verilen PIN veya kurtarma kodunu PBKDF2-SHA256 ile özetler. */
export async function hashSecret(secret: string, saltBase64: string): Promise<string> {
  const normalized = secret.trim().toUpperCase();
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(normalized),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return bytesToBase64(new Uint8Array(derived));
}

/** Girilen değerin saklanan hash ile eşleşip eşleşmediğini kontrol eder (sabit zamanlı). */
export async function verifySecret(
  input: string,
  saltBase64: string,
  expectedHashBase64: string,
): Promise<boolean> {
  const actualHash = await hashSecret(input, saltBase64);
  if (actualHash.length !== expectedHashBase64.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHash.length; i++) {
    diff |= actualHash.charCodeAt(i) ^ expectedHashBase64.charCodeAt(i);
  }
  return diff === 0;
}

/** Tek seferlik kurtarma kodu üretir (örn. A7K2-9P4M-X3Q8). */
export function generateRecoveryCode(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, b => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]!);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}
