// 连接文件夹中的非 SSH 连接（Telnet / 串口 / VNC / SSH 隧道），凭据不落盘。
import { createPersistedState } from '../../core/persisted';
import type { SshHost } from '../../api';
import type { TerminalSessionOptions } from './persistence';

export type FolderConnectionKind = 'telnet' | 'serial' | 'vnc' | 'tunnel';

export interface FolderConnection {
  id: string;
  folder: string;
  kind: FolderConnectionKind;
  host: SshHost;
  options: TerminalSessionOptions;
  favorite?: boolean;
}

export function dedupeFolderConnections(connections: FolderConnection[]): FolderConnection[] {
  const unique = new Map<string, FolderConnection>();
  for (const connection of connections) {
    const options = connection.options ?? {};
    const optionKey = JSON.stringify([
      options.vnc ? [options.vnc.host, options.vnc.port] : null,
      options.telnet ? [options.telnet.host, options.telnet.port] : null,
      options.serial ? [options.serial.path, options.serial.baudRate, options.serial.dataBits, options.serial.stopBits, options.serial.parity] : null,
      options.tunnel ? [options.tunnel.mode, options.tunnel.hostId, options.tunnel.username, options.tunnel.host, options.tunnel.port, options.tunnel.localPort, options.tunnel.remoteHost, options.tunnel.remotePort, options.tunnel.remoteListenPort] : null,
    ]);
    const key = [connection.kind, connection.folder, connection.host.name, connection.host.host, connection.host.port, optionKey].join('|');
    const existing = unique.get(key);
    if (!existing) {
      unique.set(key, connection);
    } else if (connection.favorite && !existing.favorite) {
      unique.set(key, { ...existing, favorite: true });
    }
  }
  return [...unique.values()];
}

const isConnection = (value: unknown): value is FolderConnection => {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<FolderConnection>;
  return (
    typeof item.id === 'string' &&
    typeof item.folder === 'string' &&
    (item.kind === 'telnet' || item.kind === 'serial' || item.kind === 'vnc' || item.kind === 'tunnel') &&
    (item.favorite === undefined || typeof item.favorite === 'boolean') &&
    Boolean(item.host) &&
    typeof item.host === 'object'
  );
};

export const folderConnectionsStore = createPersistedState<FolderConnection[]>({
  key: 'k8s-console-folder-connections',
  version: 1,
  defaultValue: () => [],
  migrate: {
    0: (value) => (Array.isArray(value) ? value.filter(isConnection) : []),
  },
  validate: (value): value is FolderConnection[] => Array.isArray(value) && value.every(isConnection),
});
