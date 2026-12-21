import type { ReactNode } from 'react';

export type AssetIconKind =
  | 'auto'
  | 'server'
  | 'linux'
  | 'windows'
  | 'database'
  | 'network'
  | 'cloud'
  | 'web'
  | 'container'
  | 'monitor'
  | 'serial';

export const ASSET_ICON_OPTIONS: { key: AssetIconKind; label: string }[] = [
  { key: 'auto', label: '自动识别' },
  { key: 'server', label: '服务器' },
  { key: 'windows', label: 'Windows' },
  { key: 'linux', label: 'Linux' },
  { key: 'database', label: '数据库' },
  { key: 'network', label: '网络设备' },
  { key: 'cloud', label: '云主机' },
  { key: 'web', label: 'Web 服务' },
  { key: 'container', label: '容器' },
  { key: 'monitor', label: '远程桌面' },
  { key: 'serial', label: '串口设备' },
];

const GLYPHS: Record<Exclude<AssetIconKind, 'auto'>, ReactNode> = {
  server: (
    <>
      <rect x="5" y="3.5" width="14" height="7" rx="1.5" />
      <rect x="5" y="13.5" width="14" height="7" rx="1.5" />
      <path d="M8 7h.01M8 17h.01M12 7h4M12 17h4" />
    </>
  ),
  linux: (
    <>
      <path d="M5 5.5h14v8.5H5z" />
      <path d="M8 9.5h.01M12 9.5h4M8 18h8M12 14v4" />
    </>
  ),
  windows: (
    <>
      <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5.5" rx="6.5" ry="2.5" />
      <path d="M5.5 5.5v13c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5v-13" />
      <path d="M5.5 12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5" />
    </>
  ),
  network: (
    <>
      <circle cx="12" cy="5" r="2" />
      <circle cx="5" cy="18" r="2" />
      <circle cx="19" cy="18" r="2" />
      <path d="M12 7v5M12 12 6.3 16.4M12 12l5.7 4.4" />
      <rect x="10" y="10" width="4" height="4" rx="1" />
    </>
  ),
  cloud: (
    <>
      <path d="M7.2 18.5h9.1a4.2 4.2 0 0 0 .7-8.3 6.1 6.1 0 0 0-11.6 1.5 3.5 3.5 0 0 0 1.8 6.8Z" />
      <path d="M9 14.5h6M12 11.5v6" />
    </>
  ),
  web: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.7 2.4 4.1 5.4 4.1 8.5s-1.4 6.1-4.1 8.5c-2.7-2.4-4.1-5.4-4.1-8.5S9.3 5.9 12 3.5Z" />
    </>
  ),
  container: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
      <path d="m8.5 5.2 8 4.5" />
    </>
  ),
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
      <path d="M8 20h8M12 16.5V20" />
      <path d="M7.5 9.5h4M7.5 12h2.5" />
    </>
  ),
  serial: (
    <>
      <path d="M7 4v4M12 4v4M17 4v4M4 8h16v5H4z" />
      <path d="M12 13v7M9 17h6" />
    </>
  ),
};

function normalize(value?: string): Exclude<AssetIconKind, 'auto'> | null {
  if (!value) return null;
  const key = value as AssetIconKind;
  if (key === 'auto' || key === 'server') return null;
  return key in GLYPHS ? key : null;
}

export function resolveAssetIcon(host?: {
  name?: string;
  host?: string;
  port?: number;
  icon?: string;
}): Exclude<AssetIconKind, 'auto'> {
  const explicit = normalize(host?.icon);
  if (explicit) return explicit;
  if (host?.icon === 'server') return 'server';
  const text = `${host?.name ?? ''} ${host?.host ?? ''}`.toLowerCase();
  if (host?.port === 3389 || /(^|[^a-z])(win|windows|rdp)([^a-z]|$)/.test(text)) return 'windows';
  if (/(mysql|postgres|oracle|redis|mongo|sql|数据库|database)/.test(text)) return 'database';
  if (/(router|switch|firewall|network|交换机|路由|防火墙|网络)/.test(text)) return 'network';
  if (/(cloud|aliyun|aws|azure|腾讯云|阿里云|云主机)/.test(text)) return 'cloud';
  if (/(nginx|apache|http|web|网站)/.test(text)) return 'web';
  if (/(docker|k8s|kubernetes|container|容器)/.test(text)) return 'container';
  if (/(linux|ubuntu|centos|rocky|debian|redhat|anolis|kylin)/.test(text)) return 'linux';
  return 'server';
}

export function AssetIcon({
  kind = 'auto',
  host,
  size = 20,
  className = '',
}: {
  kind?: AssetIconKind;
  host?: { name?: string; host?: string; port?: number; icon?: string };
  size?: number;
  className?: string;
}) {
  const actual = kind === 'auto' ? resolveAssetIcon(host) : normalize(kind) ?? 'server';
  return (
    <span
      className={`asset-icon asset-icon-${actual} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {GLYPHS[actual]}
      </svg>
    </span>
  );
}

export function FolderIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7.5A2 2 0 0 1 5 5.5h4l2 2.5h8a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
      <path d="M3 10h18" />
    </svg>
  );
}

export function StarIcon({ size = 14, filled = false }: { size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3.3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3.3Z" />
    </svg>
  );
}
