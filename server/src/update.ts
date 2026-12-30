// 应用更新检查：通过 GitHub Release API 查询最新稳定版本。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RELEASE_API = 'https://api.github.com/repos/zjp66663/ops-workbench/releases/latest';
const CACHE_MS = 10 * 60 * 1000;

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseUrl: string;
  downloadUrl: string;
  sha256?: string;
  notes: string;
  publishedAt: string;
}

let cache: { at: number; info: UpdateInfo } | null = null;

function currentVersion(): string {
  if (process.env.K8S_CONSOLE_VERSION?.trim()) return process.env.K8S_CONSOLE_VERSION.trim();
  const candidates = [
    join(process.cwd(), 'package.json'),
    join(__dirname, 'package.json'),
    join(__dirname, '..', '..', 'package.json'),
  ];
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof parsed?.version === 'string' && parsed.version.trim()) return parsed.version.trim();
    } catch {
      /* try next */
    }
  }
  return '0.0.0';
}

function parseVersion(value: string): number[] {
  return String(value ?? '')
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((part) => Number(part) || 0);
}

function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  const length = Math.max(a.length, b.length, 3);
  for (let index = 0; index < length; index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export async function checkForUpdate(force = false): Promise<UpdateInfo> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.info;

  let response: Response;
  try {
    response = await fetch(RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'OpsWorkbench-UpdateChecker',
      },
      signal: AbortSignal.timeout(9000),
    });
  } catch (err: any) {
    const reason = err?.name === 'TimeoutError' ? '检查更新超时' : err?.message ?? String(err);
    throw new Error(`检查更新失败：${reason}`);
  }
  if (!response.ok) {
    if (response.status === 403) throw new Error('检查更新失败：GitHub API 请求频率受限，请稍后重试。');
    throw new Error(`检查更新失败：GitHub API 返回 ${response.status}`);
  }
  const release = await response.json() as any;
  const latestVersion = String(release?.tag_name ?? release?.name ?? '').replace(/^v/i, '').trim();
  if (!latestVersion) throw new Error('检查更新失败：Release 中没有版本信息。');

  const ver = currentVersion();
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const exeAsset =
    assets.find((asset: any) => /OpsWorkbench-Setup/i.test(String(asset?.name ?? '')) && /\.exe$/i.test(String(asset?.name ?? '')))
    ?? assets.find((asset: any) => /\.exe$/i.test(String(asset?.name ?? '')));

  const info: UpdateInfo = {
    currentVersion: ver,
    latestVersion,
    hasUpdate: compareVersions(latestVersion, ver) > 0,
    releaseName: String(release?.name ?? `Ops Workbench v${latestVersion}`),
    releaseUrl: String(release?.html_url ?? 'https://github.com/zjp66663/ops-workbench/releases'),
    downloadUrl: String(exeAsset?.browser_download_url ?? release?.html_url ?? 'https://github.com/zjp66663/ops-workbench/releases'),
    ...(typeof exeAsset?.digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(exeAsset.digest)
      ? { sha256: exeAsset.digest.slice(7).toLowerCase() }
      : {}),
    notes: String(release?.body ?? ''),
    publishedAt: String(release?.published_at ?? ''),
  };
  cache = { at: Date.now(), info };
  return info;
}
