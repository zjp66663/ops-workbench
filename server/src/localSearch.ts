// 自研本地文件索引与搜索，不依赖任何外部搜索程序。
import { promises as fs, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, extname, join } from 'node:path';

export interface LocalSearchResult {
  path: string;
  name: string;
  size: number;
  modified: string;
  isDirectory: boolean;
  extension: string;
}

export interface LocalSearchStatus {
  supported: boolean;
  running: boolean;
  indexing: boolean;
  indexedCount: number;
  roots: string[];
  indexFile: string;
  indexUpdatedAt: string | null;
  error?: string;
}

interface IndexEntry {
  path: string;
  name: string;
  nameLower: string;
  pathLower: string;
  size: number;
  modifiedMs: number;
  isDirectory: boolean;
  extension: string;
}

interface SizeFilter {
  operator: '>' | '>=' | '<' | '<=' | '=';
  bytes: number;
}

const INDEX_VERSION = 1;
const MAX_ENTRIES = 150000;
const MAX_DEPTH = 64;
const DIR_BATCH_SIZE = 8;
const STAT_BATCH_SIZE = 32;
const SKIP_DIR_NAMES = new Set([
  '$recycle.bin',
  'system volume information',
  'windows',
  'winsxs',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata',
  'node_modules',
  '.git',
  '.cache',
  '.npm',
  '.pnpm-store',
  'dist',
  'dist-electron',
  'dist-installer',
  'dist-assets',
  'recovery',
  'perflogs',
  'msocache',
]);

let entries: IndexEntry[] = [];
let loaded = false;
let loadPromise: Promise<void> | null = null;
let indexPromise: Promise<void> | null = null;
let indexing = false;
let indexUpdatedAt: string | null = null;
let lastError = '';
let currentRoots: string[] = resolveRoots();

function isWindows(): boolean {
  return process.platform === 'win32';
}

function indexFilePath(): string {
  return process.env.K8S_CONSOLE_LOCAL_INDEX_FILE || join(homedir(), '.k8s-console', 'local-search-index.json');
}

function resolveRoots(): string[] {
  const configured = process.env.K8S_CONSOLE_SEARCH_ROOTS?.trim();
  if (configured) {
    const splitter = isWindows() ? ';' : ':';
    const roots = configured.split(splitter).map((item) => item.trim()).filter(Boolean);
    const valid = roots.filter((root) => {
      try {
        return statSync(root).isDirectory();
      } catch {
        return false;
      }
    });
    if (valid.length) return valid;
  }
  if (isWindows()) {
    try {
      // 只索引本地固定磁盘，跳过映射的网络驱动器，避免扫描被网络共享拖住。
      const output = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', "(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 } | Select-Object -ExpandProperty DeviceID) -join ','"],
        { encoding: 'utf8', timeout: 3000, windowsHide: true },
      );
      const roots = output.split(',').map((item) => item.trim()).filter(Boolean).map((id) => `${id}\\`);
      if (roots.length) return roots;
    } catch {
      /* PowerShell 不可用时退回到用户目录，避免阻塞启动 */
    }
    for (let code = 67; code <= 90; code += 1) {
      const root = `${String.fromCharCode(code)}:\\`;
      if (existsSync(root)) return [root];
    }
  }
  return [homedir()];
}

function shouldSkipDirectory(name: string): boolean {
  return SKIP_DIR_NAMES.has(name.toLowerCase());
}

function toResult(entry: IndexEntry): LocalSearchResult {
  return {
    path: entry.path,
    name: entry.name,
    size: entry.size,
    modified: entry.modifiedMs ? new Date(entry.modifiedMs).toISOString() : '',
    isDirectory: entry.isDirectory,
    extension: entry.extension,
  };
}

function normalizeEntry(value: any): IndexEntry | null {
  if (
    !value ||
    typeof value.path !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.size !== 'number' ||
    typeof value.modifiedMs !== 'number' ||
    typeof value.isDirectory !== 'boolean' ||
    typeof value.extension !== 'string'
  ) return null;
  return {
    path: value.path,
    name: value.name,
    nameLower: typeof value.nameLower === 'string' ? value.nameLower : value.name.toLowerCase(),
    pathLower: typeof value.pathLower === 'string' ? value.pathLower : value.path.toLowerCase(),
    size: value.size,
    modifiedMs: value.modifiedMs,
    isDirectory: value.isDirectory,
    extension: value.extension,
  };
}

async function loadIndex(): Promise<void> {
  if (loaded) return;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const raw = await fs.readFile(indexFilePath(), 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed?.version === INDEX_VERSION && Array.isArray(parsed.entries) && Array.isArray(parsed.roots)) {
          const sameRoots = JSON.stringify(parsed.roots) === JSON.stringify(currentRoots);
          if (sameRoots) {
            entries = parsed.entries.map(normalizeEntry).filter((entry: IndexEntry | null): entry is IndexEntry => Boolean(entry));
            indexUpdatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;
          }
        }
      } catch {
        /* 首次运行或索引损坏时重新建立 */
      } finally {
        loaded = true;
        loadPromise = null;
      }
    })();
  }
  await loadPromise;
}

async function saveIndex(): Promise<void> {
  try {
    const file = indexFilePath();
    await fs.mkdir(dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    await fs.writeFile(temp, JSON.stringify({
      version: INDEX_VERSION,
      updatedAt: indexUpdatedAt,
      roots: currentRoots,
      entries,
    }));
    await fs.rename(temp, file);
  } catch (err: any) {
    lastError = err?.message ?? String(err);
  }
}

async function runIndex(): Promise<void> {
  indexing = true;
  lastError = '';
  entries = [];
  const seenDirs = new Set<string>();
  try {
    let level: { dir: string; depth: number }[] = currentRoots.map((dir) => ({ dir, depth: 0 }));
    while (level.length && entries.length < MAX_ENTRIES) {
      const nextLevel: { dir: string; depth: number }[] = [];
      for (let offset = 0; offset < level.length && entries.length < MAX_ENTRIES; offset += DIR_BATCH_SIZE) {
        const batch = level.slice(offset, offset + DIR_BATCH_SIZE);
        const childLists = await Promise.all(batch.map(async ({ dir, depth }) => {
          const normalized = isWindows() ? dir.toLowerCase() : dir;
          if (seenDirs.has(normalized)) return [];
          seenDirs.add(normalized);
          let dirents;
          try {
            dirents = await fs.readdir(dir, { withFileTypes: true });
          } catch {
            return [];
          }
          const children: { dir: string; depth: number }[] = [];
          for (let index = 0; index < dirents.length && entries.length < MAX_ENTRIES; index += STAT_BATCH_SIZE) {
            const statBatch = dirents.slice(index, index + STAT_BATCH_SIZE);
            await Promise.all(statBatch.map(async (dirent) => {
              if (entries.length >= MAX_ENTRIES || dirent.isSymbolicLink()) return;
              const full = join(dir, dirent.name);
              if (dirent.isDirectory()) {
                if (shouldSkipDirectory(dirent.name)) return;
                let stat;
                try {
                  stat = await fs.stat(full);
                } catch {
                  return;
                }
                if (!stat.isDirectory() || entries.length >= MAX_ENTRIES) return;
                entries.push({
                  path: full,
                  name: dirent.name,
                  nameLower: dirent.name.toLowerCase(),
                  pathLower: full.toLowerCase(),
                  size: 0,
                  modifiedMs: stat.mtimeMs,
                  isDirectory: true,
                  extension: '',
                });
                if (depth + 1 < MAX_DEPTH) children.push({ dir: full, depth: depth + 1 });
              } else if (dirent.isFile()) {
                let stat;
                try {
                  stat = await fs.stat(full);
                } catch {
                  return;
                }
                if (entries.length >= MAX_ENTRIES) return;
                entries.push({
                  path: full,
                  name: dirent.name,
                  nameLower: dirent.name.toLowerCase(),
                  pathLower: full.toLowerCase(),
                  size: stat.size,
                  modifiedMs: stat.mtimeMs,
                  isDirectory: false,
                  extension: extname(dirent.name).slice(1).toLowerCase(),
                });
              }
            }));
          }
          return children;
        }));
        for (const children of childLists) nextLevel.push(...children);
      }
      level = nextLevel;
    }
    indexUpdatedAt = new Date().toISOString();
    await saveIndex();
  } catch (err: any) {
    lastError = err?.message ?? String(err);
  } finally {
    indexing = false;
    indexPromise = null;
  }
}

function ensureIndexing(force = false): void {
  if (indexPromise) return;
  if (!force && entries.length > 0) return;
  indexPromise = runIndex();
}

export async function getLocalSearchStatus(): Promise<LocalSearchStatus> {
  await loadIndex();
  if (!indexing && entries.length === 0) ensureIndexing();
  return {
    supported: true,
    running: !indexing,
    indexing,
    indexedCount: entries.length,
    roots: currentRoots,
    indexFile: indexFilePath(),
    indexUpdatedAt,
    ...(lastError ? { error: lastError } : {}),
  };
}

export async function startLocalSearchIndex(): Promise<LocalSearchStatus> {
  await loadIndex();
  ensureIndexing(true);
  return getLocalSearchStatus();
}

function parseSize(value: string): SizeFilter | null {
  const match = /^(>=|<=|>|<|=)?\s*(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb)?$/i.exec(value.trim());
  if (!match) return null;
  const units: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
  return {
    operator: (match[1] as SizeFilter['operator']) || '>',
    bytes: Number(match[2]) * (units[(match[3] || 'b').toLowerCase()] || 1),
  };
}

function matchesSize(size: number, filter: SizeFilter | null): boolean {
  if (!filter) return true;
  if (filter.operator === '>') return size > filter.bytes;
  if (filter.operator === '>=') return size >= filter.bytes;
  if (filter.operator === '<') return size < filter.bytes;
  if (filter.operator === '<=') return size <= filter.bytes;
  return size === filter.bytes;
}

function parseQuery(query: string) {
  const tokens = query.match(/"[^"]+"|\S+/g) ?? [];
  const terms: string[] = [];
  const extensions: string[] = [];
  const pathTerms: string[] = [];
  let directoriesOnly = false;
  let sizeFilter: SizeFilter | null = null;
  for (const rawToken of tokens) {
    const token = rawToken.replace(/^"|"$/g, '').trim();
    if (!token) continue;
    if (token.toLowerCase() === '/ad') {
      directoriesOnly = true;
      continue;
    }
    if (/^ext:/i.test(token)) {
      const values = token.slice(4).split(/[;,]/).map((value) => value.replace(/^\./, '').toLowerCase()).filter(Boolean);
      extensions.push(...values);
      continue;
    }
    if (/^path:/i.test(token)) {
      const value = token.slice(5).trim().toLowerCase();
      if (value) pathTerms.push(value);
      continue;
    }
    if (/^size:/i.test(token)) {
      sizeFilter = parseSize(token.slice(5));
      continue;
    }
    if (/^content:/i.test(token)) {
      // 当前版本只索引文件名和路径，content 按普通关键词处理。
      terms.push(token.slice(8).toLowerCase());
      continue;
    }
    terms.push(token.toLowerCase());
  }
  return { terms, extensions, pathTerms, directoriesOnly, sizeFilter };
}

export async function searchLocalIndex(query: string, limit = 100, pathFilter = ''): Promise<{
  results: LocalSearchResult[];
  count: number;
  query: string;
  source: 'native';
}> {
  await loadIndex();
  const q = query.trim();
  if (!q) return { results: [], count: 0, query: q, source: 'native' };
  if (entries.length === 0 && !indexing) ensureIndexing();
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 100));
  const parsed = parseQuery(q);
  const filter = pathFilter.trim().toLowerCase();
  const results: IndexEntry[] = [];
  for (const entry of entries) {
    if (parsed.directoriesOnly && !entry.isDirectory) continue;
    if (parsed.extensions.length) {
      if (entry.isDirectory) continue;
      if (!parsed.extensions.includes(entry.extension.toLowerCase())) continue;
    }
    if (!matchesSize(entry.size, parsed.sizeFilter)) continue;
    const haystackPath = entry.pathLower;
    if (filter && !haystackPath.includes(filter)) continue;
    if (parsed.pathTerms.some((term) => !haystackPath.includes(term))) continue;
    const haystackName = entry.nameLower;
    if (parsed.terms.some((term) => !haystackName.includes(term) && !haystackPath.includes(term))) continue;
    results.push(entry);
  }
  results.sort((a, b) => b.modifiedMs - a.modifiedMs || a.path.localeCompare(b.path));
  const limited = results.slice(0, safeLimit).map(toResult);
  return { results: limited, count: limited.length, query: q, source: 'native' };
}

export function getLocalSearchRoots(): string[] {
  return currentRoots;
}
