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
      <rect x="4" y="3.5" width="16" height="7" rx="1.8" />
      <rect x="4" y="13.5" width="16" height="7" rx="1.8" />
      <path d="M7 7h.01M7 17h.01M11 7h5M11 17h5" />
      <path d="M18 7h.01M18 17h.01" />
    </>
  ),
  linux: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="m8 9 3 3-3 3M13 15h3" />
      <path d="M7 7h4" opacity=".65" />
    </>
  ),
  windows: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.2" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5" rx="7" ry="2.6" />
      <path d="M5 5v14c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6V5" />
      <path d="M5 11.8c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6" />
      <path d="M8 18.2h8" opacity=".7" />
    </>
  ),
  network: (
    <>
      <rect x="3.5" y="9" width="7" height="6" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="6" rx="1.5" />
      <rect x="13.5" y="14.5" width="7" height="6" rx="1.5" />
      <path d="M10.5 12h3M17 9.5v5" />
      <path d="M6 12h.01M16.5 6.5h.01M16.5 17.5h.01" />
    </>
  ),
  cloud: (
    <>
      <path d="M7.2 18.5h9.2a4.2 4.2 0 0 0 .7-8.3 6.1 6.1 0 0 0-11.6 1.5 3.5 3.5 0 0 0 1.7 6.8Z" />
      <path d="M8.5 14.5h7M12 11.5v6" />
      <circle cx="8.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  web: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M3 9h18M6 6.8h.01M8.5 6.8h.01" />
      <circle cx="12" cy="14.5" r="3.2" />
      <path d="M8.8 14.5h6.4M12 11.3c1.8 1.8 1.8 4.6 0 6.4M12 11.3c-1.8 1.8-1.8 4.6 0 6.4" />
    </>
  ),
  container: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
      <path d="M8.5 8.3v3.2M15.5 8.3v3.2" opacity=".8" />
    </>
  ),
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
      <path d="M8 20h8M12 16.5V20" />
      <path d="m8 9 2.3 2.2L8 13.4M12.5 13.4h3" />
    </>
  ),
  serial: (
    <>
      <rect x="4" y="4.5" width="16" height="9" rx="2" />
      <path d="M8 7.2h.01M12 7.2h.01M16 7.2h.01M9 10.5h6" />
      <path d="M12 13.5v7M9 17h6" />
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
