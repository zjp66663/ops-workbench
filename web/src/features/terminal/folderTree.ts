import type { SshHost } from '../../api';
import type { FolderConnection } from './folderConnections';

export interface SshFolderNode {
  name: string;
  label: string;
  hosts: SshHost[];
  connections: FolderConnection[];
  children: SshFolderNode[];
  total: number;
}

export interface SshFolderTreeResult {
  roots: SshFolderNode[];
  ungrouped: SshHost[];
}

export function normalizeFolderPath(value: string): string {
  return String(value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
}

function prefixPaths(path: string): string[] {
  const parts = path.split('/');
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

/**
 * 把扁平的 folder path（例如 生产/数据库）构造成嵌套树。
 * 搜索时保留命中主机/连接的所有父级目录。
 */
export function buildSshFolderTree(
  folders: string[],
  hosts: SshHost[],
  connections: FolderConnection[],
  query: string,
): SshFolderTreeResult {
  const q = query.trim().toLowerCase();
  const byPath = new Map<string, SshFolderNode>();
  const roots: SshFolderNode[] = [];

  const ensure = (rawPath: string): SshFolderNode | null => {
    const path = normalizeFolderPath(rawPath);
    if (!path) return null;
    const existing = byPath.get(path);
    if (existing) return existing;
    const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const node: SshFolderNode = {
      name: path,
      label: path.slice(path.lastIndexOf('/') + 1),
      hosts: [],
      connections: [],
      children: [],
      total: 0,
    };
    byPath.set(path, node);
    const parent = parentPath ? ensure(parentPath) : null;
    if (parent) parent.children.push(node);
    else roots.push(node);
    return node;
  };

  for (const folder of folders) ensure(folder);

  const ungrouped: SshHost[] = [];
  for (const host of hosts) {
    if (q && ![host.name, host.host, host.username, host.group ?? ''].join(' ').toLowerCase().includes(q)) continue;
    if (host.group) ensure(host.group)?.hosts.push(host);
    else ungrouped.push(host);
  }

  for (const connection of connections) {
    if (q && ![connection.host.name, connection.host.host, connection.folder].join(' ').toLowerCase().includes(q)) continue;
    ensure(connection.folder)?.connections.push(connection);
  }

  for (const node of byPath.values()) {
    node.children.sort((a, b) => a.label.localeCompare(b.label));
  }

  const prune = (node: SshFolderNode): boolean => {
    node.children = node.children.filter(prune);
    node.total = node.hosts.length + node.connections.length + node.children.reduce((sum, child) => sum + child.total, 0);
    return !q || node.hosts.length + node.connections.length + node.children.length > 0;
  };

  return { roots: roots.filter(prune).sort((a, b) => a.label.localeCompare(b.label)), ungrouped };
}

export function pathAncestors(path: string): string[] {
  const clean = normalizeFolderPath(path);
  return clean ? prefixPaths(clean) : [];
}
