import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

export interface AppConfig {
  host: string;
  port: number;
  /** True when --port / K8S_CONSOLE_PORT was explicitly given; disables the auto port retry. */
  portExplicit: boolean;
  demo: boolean;
  kubeconfig?: string;
  context?: string;
  token?: string;
  readOnly: boolean;
  noOpen: boolean;
  open: boolean;
  webDir: string;
}

let baseDir = process.cwd();
try {
  // In the SEA/CJS bundle import.meta is empty, so fall back to cwd.
  const metaUrl = (import.meta as any)?.url;
  if (typeof metaUrl === 'string') baseDir = dirname(fileURLToPath(metaUrl));
} catch {
  /* ignore */
}

export function defaultWebDir(): string {
  return resolve(baseDir, '..', '..', 'web', 'dist');
}

export function parseConfig(argv: string[]): AppConfig {
  // argv[1] may be the script path (node script.ts) or the first flag (SEA exe), so scan from 1.
  const args = argv.slice(1);
  const get = (name: string): string | undefined => {
    const withEquals = args.find((a) => a.startsWith(`--${name}=`));
    if (withEquals) return withEquals.slice(name.length + 3);
    const index = args.indexOf(`--${name}`);
    if (index >= 0) return args[index + 1];
    return undefined;
  };
  const has = (name: string): boolean => args.includes(`--${name}`);

  const rawPort = get('port') ?? process.env.K8S_CONSOLE_PORT;
  const port = Number(rawPort ?? 8088);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port 无效：${rawPort}`);

  const host = get('host') ?? process.env.K8S_CONSOLE_HOST ?? '127.0.0.1';

  return {
    host,
    port,
    portExplicit: rawPort !== undefined,
    demo: has('demo'),
    kubeconfig: get('kubeconfig') ?? process.env.K8S_CONSOLE_KUBECONFIG,
    context: get('context'),
    token: get('token') ?? process.env.K8S_CONSOLE_TOKEN,
    readOnly: has('read-only') || process.env.K8S_CONSOLE_READ_ONLY === '1',
    noOpen: has('no-open') || process.env.K8S_CONSOLE_NO_OPEN === '1',
    open: has('open') || process.env.K8S_CONSOLE_OPEN === '1',
    webDir: resolve(get('web-dir') ?? defaultWebDir()),
  };
}

/** A console that is reachable beyond loopback must never run unauthenticated. */
export function ensureToken(cfg: AppConfig): string | undefined {
  const loopback = cfg.host === '127.0.0.1' || cfg.host === 'localhost' || cfg.host === '::1';
  if (cfg.token) return cfg.token;
  if (loopback) return undefined;
  return randomBytes(24).toString('base64url');
}
