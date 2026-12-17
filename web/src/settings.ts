export interface Settings {
  /** 深色 / 浅色 / 跟随系统 */
  theme: 'dark' | 'light' | 'system';
  /** 紧凑模式：更小的行高与留白 */
  compact: boolean;
  /** 启动时默认打开哪个视图 */
  defaultView: 'overview' | 'pods';
  /** watch 实时刷新（关闭后需手动刷新） */
  liveRefresh: boolean;
  /** Pod 日志默认跟随 */
  logsFollow: boolean;
  /** Pod 日志默认显示尾行数 */
  logsTail: number;
  /** 容器终端默认 Shell */
  shell: string;
  /** 终端字体大小（px） */
  terminalFontSize: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  compact: false,
  defaultView: 'overview',
  liveRefresh: true,
  logsFollow: true,
  logsTail: 300,
  shell: '/bin/sh',
  terminalFontSize: 13,
};

const KEY = 'k8s-console-settings';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      // 兼容早期版本只保存主题的情况
      const legacy = localStorage.getItem('k8s-console-theme');
      return legacy === 'light' ? { ...DEFAULT_SETTINGS, theme: 'light' } : { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw);
    const merged: Settings = { ...DEFAULT_SETTINGS };
    if (parsed?.theme === 'dark' || parsed?.theme === 'light' || parsed?.theme === 'system') merged.theme = parsed.theme;
    if (typeof parsed?.compact === 'boolean') merged.compact = parsed.compact;
    if (parsed?.defaultView === 'overview' || parsed?.defaultView === 'pods') merged.defaultView = parsed.defaultView;
    if (typeof parsed?.liveRefresh === 'boolean') merged.liveRefresh = parsed.liveRefresh;
    if (typeof parsed?.logsFollow === 'boolean') merged.logsFollow = parsed.logsFollow;
    if (Number.isInteger(parsed?.logsTail) && parsed.logsTail >= 10 && parsed.logsTail <= 5000) merged.logsTail = parsed.logsTail;
    if (typeof parsed?.shell === 'string' && parsed.shell.trim()) merged.shell = parsed.shell.trim();
    if (Number.isInteger(parsed?.terminalFontSize) && parsed.terminalFontSize >= 9 && parsed.terminalFontSize <= 28) {
      merged.terminalFontSize = parsed.terminalFontSize;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

export function resolvedTheme(theme: Settings['theme']): 'dark' | 'light' {
  if (theme !== 'system') return theme;
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applySettings(settings: Settings): void {
  document.documentElement.dataset.theme = resolvedTheme(settings.theme);
  document.documentElement.dataset.density = settings.compact ? 'compact' : 'comfortable';
}

export interface ClusterState {
  view: string;
  ns: string;
}

export function loadClusterState(clusterId: string): Partial<ClusterState> | null {
  try {
    const raw = localStorage.getItem(`k8s-console-cluster-${clusterId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const state: Partial<ClusterState> = {};
    if (typeof parsed?.view === 'string') state.view = parsed.view;
    if (typeof parsed?.ns === 'string') state.ns = parsed.ns;
    return state;
  } catch {
    return null;
  }
}

export function saveClusterState(clusterId: string, state: ClusterState): void {
  try {
    localStorage.setItem(`k8s-console-cluster-${clusterId}`, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}
