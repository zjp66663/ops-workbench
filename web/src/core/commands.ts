// 全局命令注册表：功能模块注册命令，命令面板只负责展示和触发。
// 这是一个轻量版 Lens 风格 command registry，不引入 MobX/DI。
import { useSyncExternalStore } from 'react';
import { createPersistedState } from './persisted';

export interface AppCommand {
  id: string;
  label: string;
  group: string;
  hint?: string;
  icon?: string;
  keywords?: string;
  shortcut?: string;
  run: () => void | Promise<void>;
}

interface RegisteredCommand {
  command: AppCommand;
  order: number;
  token: symbol;
}

const registry = new Map<string, RegisteredCommand>();
const listeners = new Set<() => void>();
let orderSeq = 0;
let snapshot: AppCommand[] = [];

const recentStore = createPersistedState<string[]>({
  key: 'k8s-console-command-recent',
  version: 1,
  defaultValue: () => [],
  validate: (value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string'),
});
let recentIds = recentStore.read();

function rebuild() {
  snapshot = Array.from(registry.values())
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.command);
}

function emit() {
  rebuild();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return snapshot;
}

/**
 * 注册一组命令，返回注销函数。重复注册同一个 id 时保留原顺序，
 * 注销时只移除本次注册的版本，避免组件卸载时误删后来注册的命令。
 */
export function registerCommands(commands: AppCommand[]): () => void {
  if (!commands.length) return () => undefined;
  const tokens = new Map<string, { token: symbol; previous?: RegisteredCommand }>();
  for (const command of commands) {
    const previous = registry.get(command.id);
    const token = Symbol(command.id);
    registry.set(command.id, {
      command,
      order: previous?.order ?? orderSeq++,
      token,
    });
    tokens.set(command.id, { token, previous });
  }
  emit();

  return () => {
    let changed = false;
    for (const [id, entry] of tokens) {
      const current = registry.get(id);
      if (current?.token !== entry.token) continue;
      if (entry.previous) registry.set(id, entry.previous);
      else registry.delete(id);
      changed = true;
    }
    if (changed) emit();
  };
}

export function useCommands(): AppCommand[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getRecentCommandIds(): string[] {
  return [...recentIds];
}

export function recordCommandUse(id: string): void {
  if (!registry.has(id)) return;
  recentIds = [id, ...recentIds.filter((item) => item !== id)].slice(0, 8);
  recentStore.write(recentIds);
}

export async function executeCommand(id: string): Promise<boolean> {
  const entry = registry.get(id);
  if (!entry) return false;
  recordCommandUse(id);
  try {
    await entry.command.run();
    return true;
  } catch (error) {
    console.error(`执行命令失败：${id}`, error);
    return false;
  }
}
