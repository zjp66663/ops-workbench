// 本机文件系统访问：供双栏 SFTP 文件管理器在本地窗格中浏览、读写文件。
// 仅绑定本机回环服务的桌面/本机场景使用。
import { existsSync, promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

export interface LocalRoot {
  name: string;
  path: string;
  kind: string;
}

export interface LocalEntry {
  name: string;
  path: string;
  isDir: boolean;
  isLink: boolean;
  size: number;
  mtime: number;
}

const MAX_TRANSFER_FILE = 30 * 1024 * 1024;
const MAX_ENTRIES = 5000;

function expandLocal(input: string): string {
  const raw = String(input ?? '').trim();
  if (!raw) return homedir();
  if (raw === '~') return homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return join(homedir(), raw.slice(2));
  return resolve(raw);
}

export function localRoots(): LocalRoot[] {
  const home = homedir();
  const roots: LocalRoot[] = [
    { name: '主文件夹', path: home, kind: 'home' },
    { name: '桌面', path: join(home, 'Desktop'), kind: 'desktop' },
    { name: '下载', path: join(home, 'Downloads'), kind: 'downloads' },
    { name: '文档', path: join(home, 'Documents'), kind: 'documents' },
  ].filter((root) => existsSync(root.path));
  if (process.platform === 'win32') {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const drive = `${letter}:\\`;
      if (existsSync(drive)) roots.push({ name: `${letter}:`, path: drive, kind: 'drive' });
    }
  } else {
    roots.push({ name: '根目录', path: '/', kind: 'root' });
  }
  const unique = new Map<string, LocalRoot>();
  for (const root of roots) unique.set(root.path, root);
  return [...unique.values()];
}

export async function listLocal(inputPath: string): Promise<{ path: string; parent: string | null; entries: LocalEntry[] }> {
  const target = expandLocal(inputPath);
  const stat = await fs.stat(target);
  if (!stat.isDirectory()) throw new Error('目标不是目录。');
  const names = await fs.readdir(target, { withFileTypes: true });
  const entries: LocalEntry[] = [];
  for (const item of names.slice(0, MAX_ENTRIES)) {
    try {
      const full = join(target, item.name);
      const info = await fs.lstat(full);
      let targetInfo = info;
      if (info.isSymbolicLink()) {
        try {
          targetInfo = await fs.stat(full);
        } catch {
          /* 失效链接按普通条目展示 */
        }
      }
      entries.push({
        name: item.name,
        path: full,
        isDir: targetInfo.isDirectory(),
        isLink: info.isSymbolicLink(),
        size: targetInfo.isDirectory() ? 0 : targetInfo.size,
        mtime: info.mtimeMs,
      });
    } catch {
      /* 单个无权限/失效条目忽略 */
    }
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, 'zh-CN') : a.isDir ? -1 : 1));
  const parentPath = dirname(target);
  return { path: target, parent: parentPath === target ? null : parentPath, entries };
}

export async function readLocalFile(inputPath: string): Promise<{ name: string; size: number; data: string }> {
  const target = expandLocal(inputPath);
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error('目标不是文件。');
  if (stat.size > MAX_TRANSFER_FILE) throw new Error('文件超过 30MB，暂不支持通过面板传输。');
  const data = await fs.readFile(target);
  return { name: basename(target), size: stat.size, data: data.toString('base64') };
}

export async function writeLocalFile(inputPath: string, base64: string): Promise<{ path: string; size: number }> {
  const target = expandLocal(inputPath);
  const data = Buffer.from(String(base64 ?? ''), 'base64');
  if (data.length > MAX_TRANSFER_FILE) throw new Error('文件超过 30MB，暂不支持通过面板传输。');
  const parent = dirname(target);
  const parentStat = await fs.stat(parent);
  if (!parentStat.isDirectory()) throw new Error('目标目录不存在。');
  await fs.writeFile(target, data);
  return { path: target, size: data.length };
}

export async function mkdirLocal(inputPath: string): Promise<{ path: string }> {
  const target = expandLocal(inputPath);
  await fs.mkdir(target);
  return { path: target };
}

export async function renameLocal(fromInput: string, toInput: string): Promise<{ path: string }> {
  if (!String(fromInput ?? '').trim() || !String(toInput ?? '').trim()) throw new Error('缺少重命名路径。');
  const from = expandLocal(fromInput);
  const to = expandLocal(toInput);
  await fs.rename(from, to);
  return { path: to };
}

export async function removeLocal(inputPath: string): Promise<{ path: string }> {
  const target = expandLocal(inputPath);
  const stat = await fs.lstat(target);
  if (stat.isDirectory()) await fs.rmdir(target);
  else await fs.unlink(target);
  return { path: target };
}
