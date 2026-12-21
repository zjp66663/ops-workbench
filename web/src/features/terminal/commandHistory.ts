// 终端命令历史：按终端范围持久化，并支持前缀匹配和自动填入。
import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'k8s-console-command-history';
const MAX_PER_SCOPE = 200;

interface StoredHistory {
  version: number;
  scopes: Record<string, string[]>;
}

function readStore(): StoredHistory {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { version: 1, scopes: {} };
    const parsed = JSON.parse(raw) as Partial<StoredHistory>;
    const scopes = parsed.scopes && typeof parsed.scopes === 'object' ? parsed.scopes : {};
    const clean: Record<string, string[]> = {};
    for (const [scope, list] of Object.entries(scopes)) {
      if (Array.isArray(list)) {
        clean[scope] = list.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()));
      }
    }
    return { version: 1, scopes: clean };
  } catch {
    return { version: 1, scopes: {} };
  }
}

function writeStore(store: StoredHistory): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* localStorage 不可用时退化为当前会话内存历史 */
  }
}

export function loadCommandHistory(scope: string): string[] {
  return readStore().scopes[scope] ?? [];
}

function storeCommand(scope: string, command: string): string[] {
  const text = command.replace(/\r?\n/g, '').trim();
  if (!text) return loadCommandHistory(scope);
  const store = readStore();
  const current = store.scopes[scope] ?? [];
  const next = [text, ...current.filter((item) => item !== text)].slice(0, MAX_PER_SCOPE);
  store.scopes[scope] = next;
  writeStore(store);
  return next;
}

export function matchCommandHistory(history: string[], input: string, limit = 6): string[] {
  const prefix = input.trim();
  if (!prefix) return [];
  const lower = prefix.toLowerCase();
  return history
    .filter((command) => command !== prefix && command.toLowerCase().startsWith(lower))
    .slice(0, limit);
}

export function useCommandHistory(scope: string) {
  const [history, setHistory] = useState<string[]>(() => loadCommandHistory(scope));

  useEffect(() => {
    setHistory(loadCommandHistory(scope));
  }, [scope]);

  const record = useCallback((command: string) => {
    setHistory(storeCommand(scope, command));
  }, [scope]);

  const clear = useCallback(() => {
    const store = readStore();
    delete store.scopes[scope];
    writeStore(store);
    setHistory([]);
  }, [scope]);

  return { history, record, clear };
}

/**
 * 从 xterm 的原始按键流里维护当前输入行，识别回车时完成的命令。
 * 只用于终端历史提示；不负责修改或拦截正常输入。
 */
export class TerminalCommandCapture {
  private buffer = '';
  private escape = false;

  consume(data: string): string[] {
    const completed: string[] = [];
    for (const ch of data) {
      const code = ch.charCodeAt(0);
      if (this.escape) {
        if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || ch === '~') {
          this.escape = false;
        }
        continue;
      }
      if (ch === '\x1b') {
        this.escape = true;
        this.buffer = '';
        continue;
      }
      if (ch === '\x03' || ch === '\x15' || ch === '\x0c') {
        this.buffer = '';
        continue;
      }
      if (ch === '\x7f' || ch === '\b') {
        this.buffer = this.buffer.slice(0, -1);
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        const command = this.buffer.trim();
        if (command) completed.push(command);
        this.buffer = '';
        continue;
      }
      if (code < 32) continue;
      this.buffer += ch;
    }
    return completed;
  }

  get value(): string {
    return this.buffer;
  }

  set value(value: string) {
    this.buffer = value;
  }

  clear(): void {
    this.buffer = '';
    this.escape = false;
  }
}
