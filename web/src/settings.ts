export type TerminalThemeId = 'classic' | 'app' | 'midnight' | 'campbell' | 'dracula' | 'solarized-dark' | 'solarized-light';
export type AppThemeId = 'white' | 'light' | 'dark' | 'blue' | 'forest' | 'system';

export const APP_THEMES: { value: AppThemeId; label: string; hint: string }[] = [
  { value: 'white', label: '明亮', hint: '白底黑字，默认浅色方案' },
  { value: 'light', label: '暖纸', hint: '暖白纸张色，柔和护眼' },
  { value: 'dark', label: '石墨金', hint: '深色石墨底，香槟金强调' },
  { value: 'blue', label: '深海蓝', hint: '深蓝底，冷色高亮' },
  { value: 'forest', label: '松林绿', hint: '深绿底，低饱和护眼' },
  { value: 'system', label: '跟随系统', hint: '跟随 Windows 深色 / 浅色设置' },
];

export type TerminalCursorStyle = 'block' | 'underline' | 'bar';

export interface TerminalAppearance {
  theme: TerminalThemeId;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  cursorStyle: TerminalCursorStyle;
  cursorBlink: boolean;
  scrollback: number;
  highlight: boolean;
}

export interface Settings {
  /** 应用主题：明亮 / 暖纸 / 石墨金 / 深海蓝 / 松林绿 / 跟随系统 */
  theme: AppThemeId;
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
  /** 终端独立配色；app 表示跟随应用主题 */
  terminalTheme: TerminalThemeId;
  /** 终端字体，支持 CSS font-family 列表 */
  terminalFontFamily: string;
  /** 终端行高倍数 */
  terminalLineHeight: number;
  /** 终端字符间距（px） */
  terminalLetterSpacing: number;
  /** 终端光标样式 */
  terminalCursorStyle: TerminalCursorStyle;
  /** 终端光标是否闪烁 */
  terminalCursorBlink: boolean;
  /** 终端保留的历史行数 */
  terminalScrollback: number;
  /** 终端关键词 / IP / 数值语法高亮 */
  terminalHighlight: boolean;
  /** 应用锁（本地密码哈希） */
  lock?: { salt: string; hash: string; iterations: number };
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'white',
  compact: false,
  defaultView: 'overview',
  liveRefresh: true,
  logsFollow: true,
  logsTail: 300,
  shell: '/bin/sh',
  terminalFontSize: 13,
  terminalTheme: 'classic',
  terminalFontFamily: 'Cascadia Mono, Consolas, "Courier New", monospace',
  terminalLineHeight: 1.2,
  terminalLetterSpacing: 0,
  terminalCursorStyle: 'block',
  terminalCursorBlink: true,
  terminalScrollback: 5000,
  terminalHighlight: true,
};

const KEY = 'k8s-console-settings';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    const themeSchema = localStorage.getItem('k8s-console-theme-schema');
    const terminalScheme = localStorage.getItem('k8s-console-terminal-scheme');
    const needsTerminalMigration = terminalScheme !== '2';
    if (!raw) {
      // 兼容早期版本只保存主题的情况
      const legacy = localStorage.getItem('k8s-console-theme');
      return legacy === 'light' ? { ...DEFAULT_SETTINGS, theme: 'light' } : { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw);
    const merged: Settings = { ...DEFAULT_SETTINGS };
    if (['white', 'light', 'dark', 'blue', 'forest', 'system'].includes(parsed?.theme)) merged.theme = parsed.theme as AppThemeId;
    // 旧版本默认是石墨深色；新版首次加载把旧的默认深色迁移为明亮白底。
    if (themeSchema !== '2' && merged.theme === 'dark') merged.theme = 'white';
    if (typeof parsed?.compact === 'boolean') merged.compact = parsed.compact;
    if (parsed?.defaultView === 'overview' || parsed?.defaultView === 'pods') merged.defaultView = parsed.defaultView;
    if (typeof parsed?.liveRefresh === 'boolean') merged.liveRefresh = parsed.liveRefresh;
    if (typeof parsed?.logsFollow === 'boolean') merged.logsFollow = parsed.logsFollow;
    if (Number.isInteger(parsed?.logsTail) && parsed.logsTail >= 10 && parsed.logsTail <= 5000) merged.logsTail = parsed.logsTail;
    if (typeof parsed?.shell === 'string' && parsed.shell.trim()) merged.shell = parsed.shell.trim();
    if (Number.isInteger(parsed?.terminalFontSize) && parsed.terminalFontSize >= 9 && parsed.terminalFontSize <= 28) {
      merged.terminalFontSize = parsed.terminalFontSize;
    }
    if (['classic', 'app', 'midnight', 'campbell', 'dracula', 'solarized-dark', 'solarized-light'].includes(parsed?.terminalTheme)) {
      merged.terminalTheme = parsed.terminalTheme as TerminalThemeId;
    }
    if (needsTerminalMigration && merged.terminalTheme === 'app') merged.terminalTheme = 'classic';
    if (typeof parsed?.terminalFontFamily === 'string' && parsed.terminalFontFamily.trim()) {
      merged.terminalFontFamily = parsed.terminalFontFamily.trim();
    }
    if (typeof parsed?.terminalLineHeight === 'number' && parsed.terminalLineHeight >= 1 && parsed.terminalLineHeight <= 2) {
      merged.terminalLineHeight = parsed.terminalLineHeight;
    }
    if (typeof parsed?.terminalLetterSpacing === 'number' && parsed.terminalLetterSpacing >= -1 && parsed.terminalLetterSpacing <= 4) {
      merged.terminalLetterSpacing = parsed.terminalLetterSpacing;
    }
    if (parsed?.terminalCursorStyle === 'block' || parsed?.terminalCursorStyle === 'underline' || parsed?.terminalCursorStyle === 'bar') {
      merged.terminalCursorStyle = parsed.terminalCursorStyle;
    }
    if (typeof parsed?.terminalCursorBlink === 'boolean') merged.terminalCursorBlink = parsed.terminalCursorBlink;
    if (Number.isInteger(parsed?.terminalScrollback) && parsed.terminalScrollback >= 100 && parsed.terminalScrollback <= 100000) {
      merged.terminalScrollback = parsed.terminalScrollback;
    }
    if (typeof parsed?.terminalHighlight === 'boolean') merged.terminalHighlight = parsed.terminalHighlight;
    if (parsed?.lock && typeof parsed.lock.salt === 'string' && typeof parsed.lock.hash === 'string' && Number.isInteger(parsed.lock.iterations)) {
      merged.lock = { salt: parsed.lock.salt, hash: parsed.lock.hash, iterations: parsed.lock.iterations };
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem('k8s-console-theme-schema', '2');
    localStorage.setItem('k8s-console-terminal-scheme', '2');
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

export function resolvedTheme(theme: Settings['theme']): 'dark' | 'light' {
  if (theme === 'white' || theme === 'light') return 'light';
  if (theme !== 'system') return 'dark';
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function resolvedThemeName(theme: Settings['theme']): Exclude<AppThemeId, 'system'> {
  if (theme !== 'system') return theme;
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'white' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applySettings(settings: Settings): void {
  document.documentElement.dataset.theme = resolvedThemeName(settings.theme);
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
