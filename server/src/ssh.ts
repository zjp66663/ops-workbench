// SSH 主机管理与交互式终端。主机元数据保存在 ~/.k8s-console/ssh-hosts.json；
// 密码/私钥口令只在前端每次连接时提供，不写入磁盘（私钥认证除密钥文件路径）。

import { promises as fsp, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import * as ssh2 from 'ssh2';
import type { SFTPWrapper } from 'ssh2';
import type { WebSocket } from 'ws';

// ssh2 是 CJS 包，Node 直接按 ESM 加载时命名导出检测可能不完整，统一走 default。
const SshClient: typeof import('ssh2').Client = ((ssh2 as any).default ?? ssh2).Client;

export interface SshHost {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth: 'password' | 'key';
  /** 可选分组（类似 HexHub 的主机分组） */
  group?: string;
  /** 私钥在本机的路径（仅 key 认证）。 */
  keyPath?: string;
  /** 首次连接记录的主机密钥指纹（SHA256:...），之后连接时校验。 */
  fingerprint?: string;
  /** 是否有已保存的本机加密凭据（不返回明文）。 */
  hasSavedSecret?: boolean;
  updatedAt?: string;
}

export interface SecretCrypto {
  available: boolean;
  encrypt: (plain: string) => string;
  decrypt: (encrypted: string) => string;
}

let secretCrypto: SecretCrypto | null = null;

/** 由 Electron 主进程注入系统安全存储（Windows DPAPI 等）。 */
export function setSecretCrypto(provider: SecretCrypto | null): void {
  secretCrypto = provider;
}

export function getSecretCrypto(): SecretCrypto | null {
  return secretCrypto;
}

export function canStoreSecrets(): boolean {
  return Boolean(secretCrypto?.available);
}

interface SecretEntry {
  kind: 'password' | 'passphrase';
  value: string;
  updatedAt?: string;
}

function secretsFile(): string {
  return process.env.K8S_CONSOLE_SSH_SECRETS_FILE || join(homedir(), '.k8s-console', 'ssh-secrets.json');
}

function loadSecrets(): Record<string, SecretEntry> {
  try {
    const data = JSON.parse(readFileSync(secretsFile(), 'utf8'));
    return data?.hosts && typeof data.hosts === 'object' ? (data.hosts as Record<string, SecretEntry>) : {};
  } catch {
    return {};
  }
}

function saveSecrets(hosts: Record<string, SecretEntry>): void {
  const file = secretsFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, hosts }, null, 2), 'utf8');
}

function secretKindOf(host: SshHost): 'password' | 'passphrase' {
  return host.auth === 'key' ? 'passphrase' : 'password';
}

export function hasHostSecret(id: string, kind: 'password' | 'passphrase'): boolean {
  const entry = loadSecrets()[id];
  return Boolean(entry && entry.kind === kind);
}

function setHostSecret(id: string, kind: 'password' | 'passphrase', plain: string): void {
  if (!secretCrypto?.available) throw new Error('当前运行环境不支持安全保存凭据（仅桌面版可用）。');
  const hosts = loadSecrets();
  hosts[id] = { kind, value: secretCrypto.encrypt(plain), updatedAt: new Date().toISOString() };
  saveSecrets(hosts);
}

function clearHostSecret(id: string): void {
  const hosts = loadSecrets();
  if (hosts[id]) {
    delete hosts[id];
    saveSecrets(hosts);
  }
}

function getHostSecret(id: string, kind: 'password' | 'passphrase'): string | null {
  if (!secretCrypto?.available) return null;
  const entry = loadSecrets()[id];
  if (!entry || entry.kind !== kind) return null;
  try {
    return secretCrypto.decrypt(entry.value);
  } catch {
    return null;
  }
}

function withSavedSecret(host: SshHost): SshHost {
  return { ...host, hasSavedSecret: hasHostSecret(host.id, secretKindOf(host)) };
}

export function sshStateFile(): string {
  return process.env.K8S_CONSOLE_SSH_FILE || join(homedir(), '.k8s-console', 'ssh-hosts.json');
}

function loadStore(): SshHost[] {
  try {
    const raw = readFileSync(sshStateFile(), 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data?.hosts) ? (data.hosts as SshHost[]) : [];
  } catch {
    return [];
  }
}

function saveStore(hosts: SshHost[]): void {
  const file = sshStateFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, hosts }, null, 2), 'utf8');
}

export function listSshHosts(): SshHost[] {
  return loadStore().sort((a, b) => a.name.localeCompare(b.name)).map(withSavedSecret);
}

// ---------------------------------------------------------------- 文件夹分类

function foldersFile(): string {
  return process.env.K8S_CONSOLE_SSH_FOLDERS_FILE || join(dirname(sshStateFile()), 'ssh-folders.json');
}

function loadFolderStore(): string[] {
  try {
    const data = JSON.parse(readFileSync(foldersFile(), 'utf8'));
    return Array.isArray(data?.folders) ? (data.folders as any[]).filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

function saveFolderStore(folders: string[]): void {
  const file = foldersFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, folders }, null, 2), 'utf8');
}

/** 文件夹列表 = 已创建的空/非空文件夹 ∪ 主机上已有的分组名（兼容手工输入的分组）。 */
export function listSshFolders(): string[] {
  const names = new Set<string>(loadFolderStore());
  for (const host of loadStore()) if (host.group) names.add(host.group);
  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

export function createSshFolder(name: string): string[] {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('请填写文件夹名称。');
  if (/[\\/]/.test(clean)) throw new Error('文件夹名称不能包含斜杠。');
  const folders = listSshFolders();
  if (folders.includes(clean)) throw new Error(`文件夹「${clean}」已存在。`);
  const stored = loadFolderStore();
  stored.push(clean);
  saveFolderStore(stored);
  return listSshFolders();
}

export function renameSshFolder(from: string, to: string): string[] {
  const oldName = String(from ?? '').trim();
  const newName = String(to ?? '').trim();
  if (!oldName || !newName) throw new Error('缺少文件夹名称。');
  if (oldName === newName) return listSshFolders();
  if (!listSshFolders().includes(oldName)) throw new Error('文件夹不存在。');
  if (listSshFolders().includes(newName)) throw new Error(`文件夹「${newName}」已存在。`);
  const stored = loadFolderStore().filter((name) => name !== oldName);
  stored.push(newName);
  saveFolderStore(stored);
  const hosts = loadStore();
  let changed = false;
  for (const host of hosts) {
    if (host.group === oldName) {
      host.group = newName;
      changed = true;
    }
  }
  if (changed) saveStore(hosts);
  return listSshFolders();
}

/** 删除文件夹只解除分类，不会删除其中的主机。 */
export function deleteSshFolder(name: string): string[] {
  const target = String(name ?? '').trim();
  if (!target) throw new Error('缺少文件夹名称。');
  saveFolderStore(loadFolderStore().filter((folder) => folder !== target));
  const hosts = loadStore();
  let changed = false;
  for (const host of hosts) {
    if (host.group === target) {
      host.group = undefined;
      changed = true;
    }
  }
  if (changed) saveStore(hosts);
  return listSshFolders();
}

export function getSshHost(id: string): SshHost | undefined {
  return loadStore().find((h) => h.id === id);
}

export function upsertSshHost(input: any): SshHost {
  const name = String(input?.name ?? '').trim();
  const host = String(input?.host ?? '').trim();
  const username = String(input?.username ?? '').trim();
  const port = Number(input?.port ?? 22);
  const auth = input?.auth === 'key' ? 'key' : 'password';
  const group = typeof input?.group === 'string' ? input.group.trim() : '';
  const keyPath = typeof input?.keyPath === 'string' ? input.keyPath.trim() : '';
  if (!name) throw new Error('请填写主机名称。');
  if (!host) throw new Error('请填写主机地址（IP 或域名）。');
  if (!username) throw new Error('请填写登录用户名。');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1-65535 的整数。');
  if (auth === 'key' && !keyPath) throw new Error('私钥认证需要填写本机私钥文件路径。');
  const savePassword = input?.savePassword === true;
  const rawSecret = auth === 'key' ? input?.passphrase : input?.password;
  const secretValue = typeof rawSecret === 'string' ? rawSecret : '';
  const previous = input?.id ? loadStore().find((h) => h.id === String(input.id)) : undefined;
  if (input?.id && !previous) throw new Error('主机不存在。');
  if (savePassword && secretValue && !canStoreSecrets()) {
    throw new Error('当前运行环境不支持安全保存凭据（仅桌面版可用）。');
  }
  if (savePassword && auth === 'password' && !secretValue && !(previous && hasHostSecret(previous.id, 'password'))) {
    throw new Error('已勾选保存密码，但未填写密码。');
  }

  const hosts = loadStore();
  const now = new Date().toISOString();
  const existing = input?.id ? hosts.find((h) => h.id === String(input.id)) : undefined;
  const identityChanged = Boolean(
    existing && (existing.host !== host || existing.port !== port || existing.username !== username || existing.auth !== auth),
  );
  if (existing) {
    existing.name = name;
    existing.host = host;
    existing.port = port;
    existing.username = username;
    existing.auth = auth;
    existing.group = group || undefined;
    existing.keyPath = auth === 'key' ? keyPath : undefined;
    existing.updatedAt = now;
    // 地址/端口变了，旧主机指纹不再适用
    if (existing.host !== host || existing.port !== port) existing.fingerprint = undefined;
    saveStore(hosts);
    if (identityChanged || savePassword === false) clearHostSecret(existing.id);
    if (savePassword && secretValue) setHostSecret(existing.id, auth === 'key' ? 'passphrase' : 'password', secretValue);
    return withSavedSecret(existing);
  }
  const created: SshHost = {
    id: `ssh-${randomUUID().slice(0, 8)}`,
    name,
    host,
    port,
    username,
    auth,
    group: group || undefined,
    keyPath: auth === 'key' ? keyPath : undefined,
    updatedAt: now,
  };
  hosts.push(created);
  saveStore(hosts);
  if (savePassword && secretValue) setHostSecret(created.id, auth === 'key' ? 'passphrase' : 'password', secretValue);
  return withSavedSecret(created);
}

export function removeSshHost(id: string): boolean {
  const hosts = loadStore();
  const index = hosts.findIndex((h) => h.id === id);
  if (index < 0) return false;
  hosts.splice(index, 1);
  saveStore(hosts);
  clearHostSecret(id);
  return true;
}

export function forgetSshFingerprint(id: string): boolean {
  const hosts = loadStore();
  const target = hosts.find((h) => h.id === id);
  if (!target) return false;
  target.fingerprint = undefined;
  saveStore(hosts);
  return true;
}

function expandHome(input: string): string {
  if (input.startsWith('~')) return join(homedir(), input.slice(1).replace(/^[\\/]/, ''));
  return input;
}

function fingerprintOf(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
}

/** 把浏览器 WebSocket 桥接到 SSH Shell。 */
export function handleSshWebSocket(ws: WebSocket, hostId: string): void {
  const send = (message: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const host = getSshHost(hostId);
  if (!host) {
    send({ type: 'error', message: `SSH 主机不存在：${hostId}` });
    ws.close();
    return;
  }
  send({ type: 'ready', auth: host.auth, hasSavedSecret: hasHostSecret(host.id, secretKindOf(host)) });

  let started = false;
  let conn: InstanceType<typeof SshClient> | null = null;
  let stream: any = null;
  let sftp: SFTPWrapper | null = null;
  const activeTransfers = new Map<string, { cancelled: boolean }>();
  let mismatch = false;
  let pendingFingerprint = '';
  const authTimer = setTimeout(() => {
    if (!started) {
      send({ type: 'error', message: '等待认证信息超时。' });
      ws.close();
    }
  }, 30_000);

  const start = (message: any) => {
    started = true;
    clearTimeout(authTimer);
    const config: any = { host: host.host, port: host.port, username: host.username, readyTimeout: 20_000 };
    const useSaved = message?.useSaved === true;
    if (host.auth === 'key') {
      try {
        const file = expandHome(host.keyPath || '');
        if (!file || !existsSync(file)) throw new Error(`私钥文件不存在：${host.keyPath || '(空)'}`);
        config.privateKey = readFileSync(file);
        if (useSaved) {
          const saved = getHostSecret(host.id, 'passphrase');
          if (saved === null) throw new Error('已保存的私钥口令无法读取，请手动输入。');
          if (saved) config.passphrase = saved;
        } else if (typeof message?.passphrase === 'string' && message.passphrase) {
          config.passphrase = message.passphrase;
        }
      } catch (err: any) {
        send({ type: 'error', message: err.message ?? String(err) });
        ws.close();
        return;
      }
    } else {
      if (useSaved) {
        const saved = getHostSecret(host.id, 'password');
        if (!saved) {
          send({ type: 'error', message: '已保存的密码无法读取，请手动输入密码。' });
          ws.close();
          return;
        }
        config.password = saved;
      } else {
        if (typeof message?.password !== 'string' || !message.password) {
          send({ type: 'error', message: '请输入 SSH 密码。' });
          ws.close();
          return;
        }
        config.password = message.password;
      }
    }
    config.hostVerifier = (key: Buffer) => {
      const fp = fingerprintOf(Buffer.isBuffer(key) ? key : Buffer.from(String(key)));
      if (host.fingerprint && host.fingerprint !== fp) {
        mismatch = true;
        return false;
      }
      pendingFingerprint = fp;
      return true;
    };

    conn = new SshClient();
    conn.on('ready', () => {
      if (pendingFingerprint && host.fingerprint !== pendingFingerprint) {
        try {
          const hosts = loadStore();
          const target = hosts.find((h) => h.id === host.id);
          if (target) {
            target.fingerprint = pendingFingerprint;
            saveStore(hosts);
          }
        } catch {
          /* 指纹保存失败不影响连接 */
        }
      }
      conn!.sftp((sftpErr, client) => {
        if (sftpErr) {
          send({ type: 'sftp:error', reqId: null, message: `SFTP 子系统不可用：${sftpErr.message}` });
          return;
        }
        sftp = client;
        send({ type: 'sftp:ready' });
      });
      conn!.shell({ term: 'xterm-256color', cols: 120, rows: 30 }, (err, s) => {
        if (err) {
          send({ type: 'error', message: `打开 Shell 失败：${err.message}` });
          ws.close();
          return;
        }
        stream = s;
        send({ type: 'connected' });
        s.on('data', (chunk: Buffer) => send({ type: 'data', data: chunk.toString('utf8') }));
        s.on('close', () => {
          send({ type: 'exit' });
          if (ws.readyState === ws.OPEN) ws.close();
        });
        s.on('error', (err: Error) => {
          send({ type: 'error', message: err.message });
          ws.close();
        });
      });
    });
    conn.on('error', (err: Error) => {
      send({
        type: 'error',
        message: mismatch ? '主机密钥指纹与上次记录不一致，已拒绝连接（可在该主机设置里清除指纹后重连）。' : err.message ?? String(err),
      });
      if (ws.readyState === ws.OPEN) ws.close();
    });
    conn.on('close', () => {
      if (ws.readyState === ws.OPEN) ws.close();
    });
    conn.connect(config);
  };

  const handleSftp = (message: any) => {
    const reqId = message.reqId ?? null;
    const ok = (data?: any) => send({ type: 'sftp:result', reqId, ...(data !== undefined ? { data } : {}) });
    const fail = (err: any) => send({ type: 'sftp:error', reqId, message: err?.message ?? String(err) });
    if (!sftp) {
      fail('SFTP 子系统尚未就绪。');
      return;
    }
    const sftpConn = sftp;
    const TRANSFER_CHUNK = 32 * 1024;
    const TRANSFER_CONCURRENCY = 64;
    const sftpOpen = (target: string, flags: string) =>
      new Promise<any>((resolve, reject) =>
        sftpConn.open(target, flags as any, (err: any, handle: any) => (err ? reject(err) : resolve(handle))),
      );
    const sftpClose = (handle: any) =>
      new Promise<void>((resolve, reject) => sftpConn.close(handle, (err: any) => (err ? reject(err) : resolve())));
    const sftpWrite = (handle: any, buffer: Buffer, offset: number, length: number, position: number) =>
      new Promise<void>((resolve, reject) =>
        sftpConn.write(handle, buffer, offset, length, position, (err: any) => (err ? reject(err) : resolve())),
      );
    const sftpRead = (handle: any, buffer: Buffer, offset: number, length: number, position: number) =>
      new Promise<number>((resolve, reject) =>
        sftpConn.read(handle, buffer, offset, length, position, (err: any, bytesRead: number) =>
          err ? reject(err) : resolve(Number(bytesRead) || 0),
        ),
      );
    const sftpStat = (target: string) =>
      new Promise<any>((resolve, reject) =>
        sftpConn.stat(target, (err: any, stats: any) => (err ? reject(err) : resolve(stats))),
      );
    const sftpUnlink = (target: string) =>
      new Promise<void>((resolve, reject) => sftpConn.unlink(target, (err: any) => (err ? reject(err) : resolve())));

    const pushFile = async (rid: number | null, localPath: string, remotePath: string, transferId: string) => {
      const active = { cancelled: false };
      if (transferId) activeTransfers.set(transferId, active);
      let localHandle: any = null;
      let remoteHandle: any = null;
      try {
        const stat = statSync(localPath);
        if (!stat.isFile()) throw new Error('本地路径不是文件。');
        const total = stat.size;
        localHandle = await fsp.open(localPath, 'r');
        remoteHandle = await sftpOpen(remotePath, 'w');
        let nextOffset = 0;
        let loaded = 0;
        let failed: any = null;
        let lastProgressAt = 0;
        const sendProgress = () => {
          const now = Date.now();
          if (now - lastProgressAt > 120 || loaded >= total) {
            lastProgressAt = now;
            send({ type: 'sftp:progress', reqId: rid, transferId, loaded, total, direction: 'upload' });
          }
        };
        const worker = async () => {
          for (;;) {
            if (active.cancelled || failed) return;
            const offset = nextOffset;
            if (offset >= total) return;
            const length = Math.min(TRANSFER_CHUNK, total - offset);
            nextOffset += length;
            const buffer = Buffer.allocUnsafe(length);
            try {
              let read = 0;
              while (read < length) {
                const result = await localHandle.read(buffer, read, length - read, offset + read);
                if (!result.bytesRead) throw new Error('本地文件读取结束。');
                read += result.bytesRead;
              }
              if (active.cancelled) return;
              await sftpWrite(remoteHandle, buffer, 0, length, offset);
              loaded += length;
              sendProgress();
            } catch (err) {
              failed = err;
              return;
            }
          }
        };
        await Promise.all(Array.from({ length: TRANSFER_CONCURRENCY }, () => worker()));
        if (active.cancelled) throw new Error('传输已取消');
        if (failed) throw failed;
        await sftpClose(remoteHandle);
        remoteHandle = null;
        await localHandle.close();
        localHandle = null;
        ok({ size: total, path: remotePath });
      } catch (err: any) {
        try {
          await localHandle?.close();
        } catch {
          /* ignore */
        }
        try {
          if (remoteHandle) await sftpClose(remoteHandle);
        } catch {
          /* ignore */
        }
        if (active.cancelled) {
          try {
            await sftpUnlink(remotePath);
          } catch {
            /* ignore */
          }
          fail('传输已取消');
        } else {
          fail(err);
        }
      } finally {
        if (transferId) activeTransfers.delete(transferId);
      }
    };

    const pullFile = async (rid: number | null, remotePath: string, localPath: string, transferId: string) => {
      const active = { cancelled: false };
      if (transferId) activeTransfers.set(transferId, active);
      let localHandle: any = null;
      let remoteHandle: any = null;
      try {
        const stats = await sftpStat(remotePath);
        const total = Number(stats?.size ?? 0);
        remoteHandle = await sftpOpen(remotePath, 'r');
        localHandle = await fsp.open(localPath, 'w');
        let nextOffset = 0;
        let loaded = 0;
        let failed: any = null;
        let lastProgressAt = 0;
        const sendProgress = () => {
          const now = Date.now();
          if (now - lastProgressAt > 120 || loaded >= total) {
            lastProgressAt = now;
            send({ type: 'sftp:progress', reqId: rid, transferId, loaded, total, direction: 'download' });
          }
        };
        const worker = async () => {
          for (;;) {
            if (active.cancelled || failed) return;
            const offset = nextOffset;
            if (offset >= total) return;
            const length = Math.min(TRANSFER_CHUNK, total - offset);
            nextOffset += length;
            const buffer = Buffer.allocUnsafe(length);
            try {
              let read = 0;
              while (read < length) {
                const bytesRead = await sftpRead(remoteHandle, buffer, read, length - read, offset + read);
                if (!bytesRead) break;
                read += bytesRead;
              }
              if (!read) continue;
              await localHandle.write(buffer, 0, read, offset);
              loaded += read;
              sendProgress();
            } catch (err) {
              failed = err;
              return;
            }
          }
        };
        await Promise.all(Array.from({ length: TRANSFER_CONCURRENCY }, () => worker()));
        if (active.cancelled) throw new Error('传输已取消');
        if (failed) throw failed;
        await sftpClose(remoteHandle);
        remoteHandle = null;
        await localHandle.close();
        localHandle = null;
        ok({ size: total, path: localPath });
      } catch (err: any) {
        try {
          await localHandle?.close();
        } catch {
          /* ignore */
        }
        try {
          if (remoteHandle) await sftpClose(remoteHandle);
        } catch {
          /* ignore */
        }
        if (active.cancelled) {
          try {
            await fsp.unlink(localPath);
          } catch {
            /* ignore */
          }
          fail('传输已取消');
        } else {
          fail(err);
        }
      } finally {
        if (transferId) activeTransfers.delete(transferId);
      }
    };
    const path = typeof message.path === 'string' ? message.path : '';
    switch (message.type) {
      case 'sftp:realpath': {
        sftp.realpath(path || '.', (err: any, abs: string) => (err ? fail(err) : ok(abs)));
        break;
      }
      case 'sftp:list': {
        sftp.readdir(path || '.', (err: any, list: any[]) => {
          if (err) return fail(err);
          const entries = (list ?? []).map((entry: any) => {
            const mode = entry.attrs?.mode ?? 0;
            const type = mode & 0o170000;
            return {
              name: entry.filename,
              longname: entry.longname,
              size: entry.attrs?.size ?? 0,
              mtime: entry.attrs?.mtime ?? 0,
              mode,
              isDir: type === 0o040000,
              isLink: type === 0o120000,
            };
          });
          ok(entries);
        });
        break;
      }
      case 'sftp:mkdir': {
        if (!path) return fail('缺少目录路径。');
        sftp.mkdir(path, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:rmdir': {
        if (!path) return fail('缺少目录路径。');
        sftp.rmdir(path, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:unlink': {
        if (!path) return fail('缺少文件路径。');
        sftp.unlink(path, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:rename': {
        const from = typeof message.from === 'string' ? message.from : path;
        const to = typeof message.to === 'string' ? message.to : '';
        if (!from || !to) return fail('缺少重命名路径。');
        sftp.rename(from, to, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:download': {
        if (!path) return fail('缺少文件路径。');
        sftp.stat(path, (statErr: any, stats: any) => {
          if (statErr) return fail(statErr);
          if ((stats.size ?? 0) > 30 * 1024 * 1024) return fail('文件超过 30MB，请用命令行工具下载。');
          sftp!.readFile(path, (readErr: any, data: Buffer) => {
            if (readErr) return fail(readErr);
            ok({ name: path.split('/').filter(Boolean).pop() ?? path, size: data.length, data: data.toString('base64') });
          });
        });
        break;
      }
      case 'sftp:upload': {
        if (!path) return fail('缺少目标路径。');
        const data = Buffer.from(String(message.data ?? ''), 'base64');
        if (data.length > 30 * 1024 * 1024) return fail('文件超过 30MB，请用命令行工具上传。');
        sftp.writeFile(path, data, (err: any) => (err ? fail(err) : ok({ size: data.length })));
        break;
      }
      case 'sftp:write': {
        if (!path) return fail('缺少文件路径。');
        const data = Buffer.from(String(message.data ?? ''), 'utf8');
        sftp.writeFile(path, data, (err: any) => (err ? fail(err) : ok({ size: data.length })));
        break;
      }
      case 'sftp:push': {
        const localPath = typeof message.localPath === 'string' ? message.localPath : '';
        const remotePath = typeof message.remotePath === 'string' ? message.remotePath : '';
        const transferId = typeof message.transferId === 'string' ? message.transferId : '';
        if (!localPath || !remotePath) {
          fail('缺少本地或远程文件路径。');
          break;
        }
        void pushFile(reqId, localPath, remotePath, transferId);
        break;
      }
      case 'sftp:pull': {
        const localPath = typeof message.localPath === 'string' ? message.localPath : '';
        const remotePath = typeof message.remotePath === 'string' ? message.remotePath : '';
        const transferId = typeof message.transferId === 'string' ? message.transferId : '';
        if (!localPath || !remotePath) {
          fail('缺少本地或远程文件路径。');
          break;
        }
        void pullFile(reqId, remotePath, localPath, transferId);
        break;
      }
      case 'sftp:cancel': {
        const transferId = typeof message.transferId === 'string' ? message.transferId : '';
        const active = transferId ? activeTransfers.get(transferId) : undefined;
        if (active) active.cancelled = true;
        ok({ cancelled: Boolean(active) });
        break;
      }
      default:
        fail(`不支持的 SFTP 操作：${message.type}`);
    }
  };

  // AI 命令通过独立的非交互 exec 通道执行：拿到干净的 stdout/stderr 与退出码，不污染交互终端
  const handleAiExec = (message: any) => {
    const reqId = message.reqId ?? null;
    const command = typeof message.command === 'string' ? message.command : '';
    const timeoutMs = Math.max(1000, Math.min(300_000, Number(message.timeoutMs) || 60_000));
    const replyError = (error: string) =>
      send({ type: 'ai:exec:result', reqId, ok: false, error, output: '', exitCode: null, timedOut: false });
    if (!conn) return replyError('SSH 连接未就绪。');
    if (!command.trim()) return replyError('命令为空。');
    conn.exec(command, { pty: false }, (err: any, stream: any) => {
      if (err) return replyError(err?.message ?? String(err));
      let stdout = '';
      let stderr = '';
      let exitCode: number | null = null;
      let timedOut = false;
      let finished = false;
      let timer: NodeJS.Timeout | null = null;
      const append = (current: string, chunk: Buffer) => (current + chunk.toString('utf8')).slice(-300_000);
      const finish = () => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        try {
          stream.close();
        } catch {
          /* ignore */
        }
        const combined = `${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}`.trim();
        send({ type: 'ai:exec:result', reqId, ok: true, output: combined, exitCode, timedOut });
      };
      stream.on('data', (chunk: Buffer) => {
        stdout = append(stdout, chunk);
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        stderr = append(stderr, chunk);
      });
      stream.on('exit', (code: number | null) => {
        if (typeof code === 'number') exitCode = code;
      });
      stream.on('close', finish);
      stream.on('error', (streamErr: Error) => {
        stderr = append(stderr, Buffer.from(`\n[error] ${streamErr.message}`));
        finish();
      });
      timer = setTimeout(() => {
        timedOut = true;
        try {
          stream.signal('INT');
        } catch {
          /* ignore */
        }
        setTimeout(() => {
          try {
            stream.close();
          } catch {
            /* ignore */
          }
          finish();
        }, 1500);
      }, timeoutMs);
    });
  };

  ws.on('message', (raw) => {
    let message: any;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!started) {
      if (message?.type === 'auth') start(message);
      return;
    }
    if (message?.type === 'ai:exec') {
      handleAiExec(message);
      return;
    }
    if (typeof message?.type === 'string' && message.type.startsWith('sftp:')) {
      handleSftp(message);
      return;
    }
    if (!stream) return;
    if (message?.type === 'input' && typeof message.data === 'string') {
      stream.write(message.data);
    } else if (message?.type === 'resize') {
      const cols = Math.max(20, Math.min(400, Number(message.cols) || 120));
      const rows = Math.max(5, Math.min(200, Number(message.rows) || 30));
      try {
        stream.setWindow(rows, cols, 0, 0);
      } catch {
        /* ignore */
      }
    } else if (message?.type === 'disconnect') {
      try {
        conn?.end();
      } catch {
        /* ignore */
      }
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
  });
  ws.on('close', () => {
    clearTimeout(authTimer);
    try {
      sftp?.end();
    } catch {
      /* ignore */
    }
    try {
      stream?.end?.();
    } catch {
      /* ignore */
    }
    try {
      conn?.end();
    } catch {
      /* ignore */
    }
  });
}

export interface SshExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/**
 * 通过已保存的 SSH 主机配置执行一条非交互命令。
 * KVM 管理复用 SSH 主机和其已保存凭据，不需要在服务器端另存密码。
 */
export function execSshHostCommand(hostId: string, command: string, timeoutMs = 30_000): Promise<SshExecResult> {
  return new Promise((resolve, reject) => {
    const host = getSshHost(hostId);
    if (!host) {
      reject(new Error(`SSH 主机不存在：${hostId}`));
      return;
    }
    const config: any = {
      host: host.host,
      port: host.port,
      username: host.username,
      readyTimeout: 15_000,
    };
    if (host.auth === 'key') {
      try {
        const file = expandHome(host.keyPath || '');
        if (!file || !existsSync(file)) throw new Error(`私钥文件不存在：${host.keyPath || '(空)'}`);
        config.privateKey = readFileSync(file);
        const saved = getHostSecret(host.id, 'passphrase');
        if (saved) config.passphrase = saved;
      } catch (err: any) {
        reject(new Error(err?.message ?? String(err)));
        return;
      }
    } else {
      const saved = getHostSecret(host.id, 'password');
      if (!saved) {
        reject(new Error('该 SSH 主机没有保存密码。请先在连接模块编辑主机并保存密码，再使用 KVM 管理。'));
        return;
      }
      config.password = saved;
    }

    let mismatch = false;
    config.hostVerifier = (key: Buffer) => {
      const fp = fingerprintOf(Buffer.isBuffer(key) ? key : Buffer.from(String(key)));
      if (host.fingerprint && host.fingerprint !== fp) {
        mismatch = true;
        return false;
      }
      return true;
    };

    const conn = new SshClient();
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        /* ignore */
      }
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('SSH 命令执行超时。'))), timeoutMs);
    conn.on('error', (err: Error) => {
      finish(() =>
        reject(
          new Error(
            mismatch
              ? '主机密钥指纹与上次记录不一致，已拒绝连接。请在 SSH 主机设置里清除指纹后重连。'
              : err?.message ?? String(err),
          ),
        ),
      );
    });
    conn.on('ready', () => {
      conn.exec(command, (err, stream) => {
        if (err) {
          finish(() => reject(new Error(`执行 SSH 命令失败：${err.message}`)));
          return;
        }
        let stdout = '';
        let stderr = '';
        stream.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        stream.on('error', (streamErr: Error) => {
          finish(() => reject(new Error(streamErr.message)));
        });
        stream.on('close', (code: number | null) => {
          finish(() => resolve({ stdout, stderr, code }));
        });
      });
    });
    conn.connect(config);
  });
}

export interface SshForwardConnection {
  stream: any;
  close: () => void;
}

/**
 * 通过已保存的 SSH 主机打开一个到远端地址的 TCP 转发通道。
 * 用于访问只监听在 KVM 主机本机回环地址上的 VNC 端口。
 */
export function openSshHostForward(
  hostId: string,
  remoteHost: string,
  remotePort: number,
  timeoutMs = 20_000,
): Promise<SshForwardConnection> {
  return new Promise((resolve, reject) => {
    const host = getSshHost(hostId);
    if (!host) {
      reject(new Error(`SSH 主机不存在：${hostId}`));
      return;
    }
    const config: any = {
      host: host.host,
      port: host.port,
      username: host.username,
      readyTimeout: 15_000,
    };
    if (host.auth === 'key') {
      try {
        const file = expandHome(host.keyPath || '');
        if (!file || !existsSync(file)) throw new Error(`私钥文件不存在：${host.keyPath || '(空)'}`);
        config.privateKey = readFileSync(file);
        const saved = getHostSecret(host.id, 'passphrase');
        if (saved) config.passphrase = saved;
      } catch (err: any) {
        reject(new Error(err?.message ?? String(err)));
        return;
      }
    } else {
      const saved = getHostSecret(host.id, 'password');
      if (!saved) {
        reject(new Error('该 SSH 主机没有保存密码。请先在连接模块编辑主机并保存密码，再打开 KVM 控制台。'));
        return;
      }
      config.password = saved;
    }

    let mismatch = false;
    config.hostVerifier = (key: Buffer) => {
      const fp = fingerprintOf(Buffer.isBuffer(key) ? key : Buffer.from(String(key)));
      if (host.fingerprint && host.fingerprint !== fp) {
        mismatch = true;
        return false;
      }
      return true;
    };

    const conn = new SshClient();
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => {
        try {
          conn.end();
        } catch {
          /* ignore */
        }
        reject(new Error('SSH 转发连接超时。'));
      });
    }, timeoutMs);
    conn.on('error', (err: Error) => {
      finish(() =>
        reject(
          new Error(
            mismatch
              ? '主机密钥指纹与上次记录不一致，已拒绝连接。请在 SSH 主机设置里清除指纹后重连。'
              : err?.message ?? String(err),
          ),
        ),
      );
    });
    conn.on('ready', () => {
      conn.forwardOut('127.0.0.1', 0, remoteHost, remotePort, (err, stream) => {
        if (err) {
          finish(() => {
            try {
              conn.end();
            } catch {
              /* ignore */
            }
            reject(new Error(`打开 VNC 转发失败：${err.message}`));
          });
          return;
        }
        if (settled) {
          try {
            stream.close();
            conn.end();
          } catch {
            /* ignore */
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve({
          stream,
          close: () => {
            try {
              stream.close();
            } catch {
              /* ignore */
            }
            try {
              conn.end();
            } catch {
              /* ignore */
            }
          },
        });
      });
    });
    conn.connect(config);
  });
}
