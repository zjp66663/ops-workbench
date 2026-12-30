export interface AppLockConfig {
  salt: string;
  hash: string;
  iterations: number;
}

const ITERATIONS = 120_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    key,
    256,
  );
  return bytesToBase64(new Uint8Array(bits));
}

export async function createAppLock(password: string): Promise<AppLockConfig> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return {
    salt: bytesToBase64(salt),
    hash: await derive(password, salt, ITERATIONS),
    iterations: ITERATIONS,
  };
}

export async function verifyAppLock(password: string, config: AppLockConfig): Promise<boolean> {
  try {
    const actual = await derive(password, base64ToBytes(config.salt), config.iterations || ITERATIONS);
    return actual === config.hash;
  } catch {
    return false;
  }
}
