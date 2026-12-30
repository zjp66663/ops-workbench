// 终端工作区持久化：跨重启恢复 SSH/本地终端标签（不保存密码）。
import { createPersistedState } from '../../core/persisted';
import type { SshHost } from '../../api';

export type TerminalSessionKind = 'ssh' | 'local' | 'telnet' | 'serial' | 'vnc' | 'tunnel';

export interface TerminalSessionOptions {
  telnet?: { host: string; port: number };
  serial?: { path: string; baudRate: number; dataBits: number; stopBits: number; parity: string };
  vnc?: { host: string; port: number; password?: string; savePassword?: boolean };
  tunnel?: {
    mode?: 'local' | 'remote' | 'dynamic';
    hostId?: string;
    host: string;
    port: number;
    username: string;
    password?: string;
    localPort?: number;
    remoteHost: string;
    remotePort: number;
    remoteListenPort?: number;
  };
}

export interface TerminalSessionRecord {
  id: string;
  kind?: TerminalSessionKind;
  host: SshHost;
  options?: TerminalSessionOptions;
  /** 来自文件夹连接的会话，用于“打开”时复用现有标签。 */
  sourceConnectionId?: string;
}

export interface TerminalWorkspaceState {
  sessions: TerminalSessionRecord[];
  activeId: string | null;
}

const isHost = (value: unknown): value is SshHost => {
  if (!value || typeof value !== 'object') return false;
  const host = value as Partial<SshHost>;
  return (
    typeof host.id === 'string' &&
    typeof host.name === 'string' &&
    typeof host.host === 'string' &&
    typeof host.username === 'string' &&
    typeof host.port === 'number' &&
    (host.auth === 'password' || host.auth === 'key')
  );
};

const isSession = (value: unknown): value is TerminalSessionRecord => {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<TerminalSessionRecord>;
  const kind = session.kind;
  return (
    typeof session.id === 'string' &&
    isHost(session.host) &&
    (kind === undefined || ['ssh', 'local', 'telnet', 'serial', 'vnc', 'tunnel'].includes(kind))
  );
};

const isState = (value: unknown): value is TerminalWorkspaceState => {
  if (!value || typeof value !== 'object') return false;
  const state = value as Partial<TerminalWorkspaceState>;
  return (
    Array.isArray(state.sessions) &&
    state.sessions.every(isSession) &&
    (state.activeId === null || typeof state.activeId === 'string')
  );
};

export const terminalWorkspaceStore = createPersistedState<TerminalWorkspaceState>({
  key: 'k8s-console-terminal-workspace',
  version: 1,
  defaultValue: () => ({ sessions: [], activeId: null }),
  migrate: {
    0: (value) => {
      if (!isState(value)) return { sessions: [], activeId: null };
      return value;
    },
  },
  validate: isState,
});
