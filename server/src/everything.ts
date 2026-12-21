// 通过 voidtools Everything 的命令行接口 es.exe 搜索 Windows 本地文件。
// es.exe 随应用打包；Everything 本体使用用户桌面/系统已安装的程序。
import { execFile, spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, win32 } from 'node:path';
import { TextDecoder } from 'node:util';

export interface LocalSearchResult {
  path: string;
  name: string;
  size: number;
  modified: string;
  isDirectory: boolean;
  extension: string;
}

export interface EverythingStatus {
  supported: boolean;
  running: boolean;
  esPath: string;
  everythingPath: string;
  version?: string;
  error?: string;
}

function firstExisting(candidates: (string | undefined)[]): string {
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return '';
}

function resourcesPath(...parts: string[]): string {
  const resources = (process as any).resourcesPath as string | undefined;
  return resources ? join(resources, ...parts) : '';
}

export function findEverythingCli(): string {
  return firstExisting([
    process.env.K8S_CONSOLE_EVERYTHING_ES,
    resourcesPath('app.asar.unpacked', 'tools', 'everything', 'es.exe'),
    resourcesPath('app', 'tools', 'everything', 'es.exe'),
    join(__dirname, 'tools', 'everything', 'es.exe'),
    join(__dirname, '..', '..', 'tools', 'everything', 'es.exe'),
    join(process.cwd(), 'tools', 'everything', 'es.exe'),
    join(process.env.ProgramFiles ?? '', 'Everything', 'es.exe'),
    join(process.env['ProgramFiles(x86)'] ?? '', 'Everything', 'es.exe'),
  ]);
}

export function findEverythingExecutable(): string {
  const home = homedir();
  return firstExisting([
    process.env.K8S_CONSOLE_EVERYTHING_EXE,
    resourcesPath('app.asar.unpacked', 'tools', 'everything', 'Everything.exe'),
    resourcesPath('app', 'tools', 'everything', 'Everything.exe'),
    join(__dirname, 'tools', 'everything', 'Everything.exe'),
    join(__dirname, '..', '..', 'tools', 'everything', 'Everything.exe'),
    join(process.cwd(), 'tools', 'everything', 'Everything.exe'),
    join(home, 'Desktop', 'Everything.exe'),
    join(home, 'Desktop', 'everything.exe'),
    join(home, 'OneDrive', 'Desktop', 'Everything.exe'),
    join(home, 'OneDrive', 'Desktop', 'everything.exe'),
    join(process.env.ProgramFiles ?? '', 'Everything', 'Everything.exe'),
    join(process.env['ProgramFiles(x86)'] ?? '', 'Everything', 'Everything.exe'),
    join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Everything', 'Everything.exe'),
    join(process.env.APPDATA ?? '', 'Everything', 'Everything.exe'),
  ]);
}

function decodeOutput(buffer: Buffer | string | undefined): string {
  if (!buffer) return '';
  if (typeof buffer === 'string') return buffer;
  try {
    return new TextDecoder('gbk').decode(buffer);
  } catch {
    return buffer.toString('utf8');
  }
}

function runEs(esPath: string, args: string[], timeoutMs = 15_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      esPath,
      args,
      {
        encoding: 'buffer',
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const text = decodeOutput((stderr as Buffer) || (error as any).stderr || (stdout as Buffer) || '');
          const message = text.trim() || error.message;
          const wrapped = new Error(message);
          (wrapped as any).esError = true;
          reject(wrapped);
          return;
        }
        resolve(stdout as Buffer);
      },
    );
  });
}

function errorIsNotRunning(message: string): boolean {
  return /Error 8|IPC window not found|Everything is not running/i.test(message);
}

export async function getEverythingStatus(): Promise<EverythingStatus> {
  const esPath = findEverythingCli();
  const everythingPath = findEverythingExecutable();
  if (!esPath) {
    return {
      supported: false,
      running: false,
      esPath: '',
      everythingPath,
      error: '未找到 Everything 命令行工具 es.exe。',
    };
  }
  try {
    const out = await runEs(esPath, ['-get-everything-version'], 5000);
    return {
      supported: true,
      running: true,
      esPath,
      everythingPath,
      version: decodeOutput(out).trim() || undefined,
    };
  } catch (err: any) {
    return {
      supported: true,
      running: false,
      esPath,
      everythingPath,
      error: err?.message ?? String(err),
    };
  }
}

let starting: Promise<EverythingStatus> | null = null;

export function startEverything(): Promise<EverythingStatus> {
  if (starting) return starting;
  starting = (async () => {
    const before = await getEverythingStatus();
    if (before.running) return before;
    const exe = findEverythingExecutable();
    if (!exe) throw new Error('未找到 Everything.exe。请在桌面启动 Everything，或设置 K8S_CONSOLE_EVERYTHING_EXE。');
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const status = await getEverythingStatus();
      if (status.running) return status;
    }
    throw new Error('Everything 已启动，但索引 IPC 尚未就绪，请稍后重试。');
  })().finally(() => {
    starting = null;
  });
  return starting;
}

function parseTsvLine(line: string): { path: string; size: number; modified: string } | null {
  const columns = line.split('\t');
  if (columns.length < 3) return null;
  let path = columns[0].trim();
  if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
  if (!path) return null;
  const size = Number(columns[1]) || 0;
  const modified = columns[2].trim();
  return { path, size, modified };
}

export async function searchEverything(query: string, limit = 100, pathFilter = ''): Promise<{
  results: LocalSearchResult[];
  count: number;
  query: string;
  source: 'everything';
}> {
  const q = query.trim();
  if (!q) return { results: [], count: 0, query: q, source: 'everything' };
  const esPath = findEverythingCli();
  if (!esPath) throw new Error('未找到 Everything 命令行工具 es.exe。');
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 100));
  const args = [
    '-n',
    String(safeLimit),
    '-tsv',
    '-no-header',
    '-full-path-and-name',
    '-size',
    '-date-modified',
    '-date-format',
    '1',
    '-no-result-error',
    '-timeout',
    '5000',
    '-sort',
    'date-modified',
  ];
  if (pathFilter.trim()) args.push('-path', pathFilter.trim());
  args.push(q);

  let output: Buffer;
  try {
    output = await runEs(esPath, args);
  } catch (err: any) {
    if (!errorIsNotRunning(err?.message ?? String(err))) throw err;
    await startEverything();
    output = await runEs(esPath, args);
  }

  const lines = decodeOutput(output).split(/\r?\n/);
  const results: LocalSearchResult[] = [];
  for (const line of lines) {
    const parsed = parseTsvLine(line);
    if (!parsed) continue;
    let isDirectory = false;
    let actualSize = parsed.size;
    try {
      const stat = await fs.stat(parsed.path);
      isDirectory = stat.isDirectory();
      actualSize = stat.size;
    } catch {
      /* 文件可能已被删除或无权访问 */
    }
    results.push({
      path: parsed.path,
      name: win32.basename(parsed.path),
      size: actualSize,
      modified: parsed.modified,
      isDirectory,
      extension: extname(parsed.path),
    });
    if (results.length >= safeLimit) break;
  }
  return { results, count: results.length, query: q, source: 'everything' };
}
