import type { ITheme } from '@xterm/xterm';
import type { Settings, TerminalAppearance, TerminalThemeId } from '../../settings';

const CLASSIC: ITheme = {
  background: '#000000',
  foreground: '#f2f2f2',
  cursor: '#ffffff',
  selectionBackground: 'rgba(255, 255, 255, 0.24)',
  black: '#000000',
  red: '#cd3131',
  green: '#0dbc79',
  yellow: '#e5e510',
  blue: '#2472c8',
  magenta: '#bc3fbc',
  cyan: '#11a8cd',
  white: '#e5e5e5',
  brightBlack: '#767676',
  brightRed: '#f14c4c',
  brightGreen: '#23d18b',
  brightYellow: '#f5f543',
  brightBlue: '#3b8eea',
  brightMagenta: '#d670d6',
  brightCyan: '#29b8db',
  brightWhite: '#ffffff',
};

const APP_DARK: ITheme = {
  background: '#0b0c0e',
  foreground: '#eceae5',
  cursor: '#d9b36c',
  selectionBackground: 'rgba(217, 179, 108, 0.25)',
};

const APP_LIGHT: ITheme = {
  background: '#f4f2ee',
  foreground: '#1b1a18',
  cursor: '#8c6a2e',
  selectionBackground: 'rgba(140, 106, 46, 0.22)',
  black: '#1b1a18',
  red: '#a3463c',
  green: '#3f7a52',
  yellow: '#8f6d1e',
  blue: '#4c5e86',
  magenta: '#7a4a7a',
  cyan: '#3a6b75',
  white: '#77736b',
  brightBlack: '#77736b',
  brightRed: '#c05a4e',
  brightGreen: '#4b9463',
  brightYellow: '#a9842d',
  brightBlue: '#5c73a3',
  brightMagenta: '#925a92',
  brightCyan: '#48848f',
  brightWhite: '#a6a199',
};

const MIDNIGHT: ITheme = {
  background: '#0a101b',
  foreground: '#dbe7f3',
  cursor: '#6cb6ff',
  selectionBackground: 'rgba(108, 182, 255, 0.28)',
  black: '#101820',
  red: '#e05d6f',
  green: '#7acb8b',
  yellow: '#e6c07b',
  blue: '#6cb6ff',
  magenta: '#c792ea',
  cyan: '#5ccfe6',
  white: '#dbe7f3',
  brightBlack: '#5c6a7a',
  brightRed: '#ff7b8a',
  brightGreen: '#9be3a7',
  brightYellow: '#f3d39c',
  brightBlue: '#8ac8ff',
  brightMagenta: '#dfb3ff',
  brightCyan: '#8be5f7',
  brightWhite: '#ffffff',
};

const CAMPBELL: ITheme = {
  background: '#0c0c0c',
  foreground: '#f2f2f2',
  cursor: '#ffffff',
  selectionBackground: 'rgba(255, 255, 255, 0.22)',
  black: '#0c0c0c',
  red: '#c50f1f',
  green: '#13a10e',
  yellow: '#c19c00',
  blue: '#0037da',
  magenta: '#881798',
  cyan: '#3a96dd',
  white: '#cccccc',
  brightBlack: '#767676',
  brightRed: '#e74856',
  brightGreen: '#16c60c',
  brightYellow: '#f9f1a5',
  brightBlue: '#3b78ff',
  brightMagenta: '#b4009e',
  brightCyan: '#61d6d6',
  brightWhite: '#f2f2f2',
};

const DRACULA: ITheme = {
  background: '#282a36',
  foreground: '#f8f8f2',
  cursor: '#ff79c6',
  selectionBackground: 'rgba(68, 71, 90, 0.85)',
  black: '#21222c',
  red: '#ff5555',
  green: '#50fa7b',
  yellow: '#f1fa8c',
  blue: '#bd93f9',
  magenta: '#ff79c6',
  cyan: '#8be9fd',
  white: '#f8f8f2',
  brightBlack: '#6272a4',
  brightRed: '#ff6e6e',
  brightGreen: '#69ff94',
  brightYellow: '#ffffa5',
  brightBlue: '#d6acff',
  brightMagenta: '#ff92df',
  brightCyan: '#a4ffff',
  brightWhite: '#ffffff',
};

const SOLARIZED_DARK: ITheme = {
  background: '#002b36',
  foreground: '#839496',
  cursor: '#93a1a1',
  selectionBackground: 'rgba(7, 54, 66, 0.9)',
  black: '#073642',
  red: '#dc322f',
  green: '#859900',
  yellow: '#b58900',
  blue: '#268bd2',
  magenta: '#d33682',
  cyan: '#2aa198',
  white: '#eee8d5',
  brightBlack: '#586e75',
  brightRed: '#cb4b16',
  brightGreen: '#586e75',
  brightYellow: '#657b83',
  brightBlue: '#839496',
  brightMagenta: '#6c71c4',
  brightCyan: '#93a1a1',
  brightWhite: '#fdf6e3',
};

const SOLARIZED_LIGHT: ITheme = {
  background: '#fdf6e3',
  foreground: '#586e75',
  cursor: '#93a1a1',
  selectionBackground: 'rgba(238, 232, 213, 0.95)',
  black: '#073642',
  red: '#dc322f',
  green: '#859900',
  yellow: '#b58900',
  blue: '#268bd2',
  magenta: '#d33682',
  cyan: '#2aa198',
  white: '#eee8d5',
  brightBlack: '#586e75',
  brightRed: '#cb4b16',
  brightGreen: '#586e75',
  brightYellow: '#657b83',
  brightBlue: '#839496',
  brightMagenta: '#6c71c4',
  brightCyan: '#93a1a1',
  brightWhite: '#fdf6e3',
};

export const TERMINAL_THEME_OPTIONS: { value: TerminalThemeId; label: string; hint: string }[] = [
  { value: 'classic', label: '经典黑底白字', hint: '黑色背景、白色文本、标准 ANSI 配色' },
  { value: 'app', label: '跟随应用', hint: '随全局深色 / 浅色主题变化' },
  { value: 'midnight', label: '午夜蓝', hint: '深蓝底、冷色高亮' },
  { value: 'campbell', label: 'Windows Terminal', hint: '经典 Campbell 配色' },
  { value: 'dracula', label: 'Dracula', hint: '高对比紫红配色' },
  { value: 'solarized-dark', label: 'Solarized Dark', hint: '低对比护眼深色' },
  { value: 'solarized-light', label: 'Solarized Light', hint: '暖色浅底' },
];

export function resolveTerminalTheme(theme: TerminalThemeId, appTheme: 'dark' | 'light'): ITheme {
  if (theme === 'classic') return CLASSIC;
  if (theme === 'app') return appTheme === 'light' ? APP_LIGHT : APP_DARK;
  switch (theme) {
    case 'midnight':
      return MIDNIGHT;
    case 'campbell':
      return CAMPBELL;
    case 'dracula':
      return DRACULA;
    case 'solarized-dark':
      return SOLARIZED_DARK;
    case 'solarized-light':
      return SOLARIZED_LIGHT;
    default:
      return appTheme === 'light' ? APP_LIGHT : APP_DARK;
  }
}

export function terminalAppearanceFromSettings(settings: Settings, appTheme: 'dark' | 'light'): TerminalAppearance {
  return {
    theme: settings.terminalTheme,
    fontFamily: settings.terminalFontFamily.trim() || 'Cascadia Mono, Consolas, "Courier New", monospace',
    fontSize: settings.terminalFontSize,
    lineHeight: settings.terminalLineHeight,
    letterSpacing: settings.terminalLetterSpacing,
    cursorStyle: settings.terminalCursorStyle,
    cursorBlink: settings.terminalCursorBlink,
    scrollback: settings.terminalScrollback,
    highlight: settings.terminalHighlight,
  };
}

export function fallbackTerminalAppearance(fontSize = 13): TerminalAppearance {
  return {
    theme: 'classic',
    fontFamily: 'Cascadia Mono, Consolas, "Courier New", monospace',
    fontSize,
    lineHeight: 1.2,
    letterSpacing: 0,
    cursorStyle: 'block',
    cursorBlink: true,
    scrollback: 5000,
    highlight: true,
  };
}
