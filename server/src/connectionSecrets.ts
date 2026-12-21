// 文件夹内 VNC 等非 SSH 连接的加密凭据存储。
// 明文密码只在前端内存/系统安全存储中使用，不写入 localStorage。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { canStoreSecrets, getSecretCrypto } from './ssh.ts';

interface SecretEntry {
  value: string;
  updatedAt?: string;
}

function secretsFile(): string {
  return process.env.K8S_CONSOLE_CONNECTION_SECRETS_FILE || join(homedir(), '.k8s-console', 'connection-secrets.json');
}

function loadSecrets(): Record<string, SecretEntry> {
  try {
    const data = JSON.parse(readFileSync(secretsFile(), 'utf8'));
    return data?.connections && typeof data.connections === 'object'
      ? (data.connections as Record<string, SecretEntry>)
      : {};
  } catch {
    return {};
  }
}

function saveSecrets(connections: Record<string, SecretEntry>): void {
  const file = secretsFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, connections }, null, 2), 'utf8');
}

export function hasConnectionSecret(id: string): boolean {
  return Boolean(loadSecrets()[id]);
}

export function setConnectionSecret(id: string, plain: string): void {
  if (!canStoreSecrets()) throw new Error('当前运行环境不支持安全保存密码（仅桌面版可用）。');
  const crypto = getSecretCrypto();
  if (!crypto?.available) throw new Error('当前运行环境不支持安全保存密码（仅桌面版可用）。');
  const connections = loadSecrets();
  connections[id] = { value: crypto.encrypt(plain), updatedAt: new Date().toISOString() };
  saveSecrets(connections);
}

export function getConnectionSecret(id: string): string | null {
  const crypto = getSecretCrypto();
  if (!crypto?.available) return null;
  const entry = loadSecrets()[id];
  if (!entry) return null;
  try {
    return crypto.decrypt(entry.value);
  } catch {
    return null;
  }
}

export function clearConnectionSecret(id: string): void {
  const connections = loadSecrets();
  if (connections[id]) {
    delete connections[id];
    saveSecrets(connections);
  }
}
