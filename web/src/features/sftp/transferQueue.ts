// SFTP 传输队列的全局状态：跨面板持久化、后台进度、速度和 ETA。
import { useSyncExternalStore } from 'react';

export type TransferTaskStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface TransferTask {
  id: string;
  name: string;
  direction: 'upload' | 'download';
  status: TransferTaskStatus;
  detail?: string;
  loaded?: number;
  total?: number;
  speed?: number;
  eta?: number;
  startedAt?: number;
  finishedAt?: number;
  lastProgressAt?: number;
}

const STORAGE_KEY = 'k8s-console-sftp-transfer-queue';
const MAX_TASKS = 200;
const cancelHandlers = new Map<string, () => Promise<void> | void>();
let tasks: TransferTask[] = loadTasks();
const listeners = new Set<() => void>();
let persistTimer: number | null = null;

function loadTasks(): TransferTask[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list: unknown = parsed?.tasks ?? parsed;
    if (!Array.isArray(list)) return [];
    const loaded = list.filter((item): item is TransferTask => Boolean(item && typeof item === 'object' && typeof item.id === 'string'));
    return loaded.map((task) => (
      task.status === 'running' || task.status === 'queued'
        ? { ...task, status: 'error' as const, detail: '应用重新加载后传输已中断' }
        : task
    )).slice(-MAX_TASKS);
  } catch {
    return [];
  }
}

function persistLater(): void {
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, tasks }));
    } catch {
      /* 无法写入存储时保留内存队列 */
    }
  }, 200);
}

function emit(): void {
  persistLater();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): TransferTask[] {
  return tasks;
}

export function useTransferTasks(): TransferTask[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getTransferTasks(): TransferTask[] {
  return tasks;
}

export function addTransferTask(task: TransferTask): void {
  tasks = [...tasks.slice(-(MAX_TASKS - 1)), task];
  emit();
}

export function updateTransferTask(id: string, patch: Partial<TransferTask>): void {
  let found = false;
  tasks = tasks.map((task) => {
    if (task.id !== id) return task;
    found = true;
    const next = { ...task, ...patch };
    if (patch.status === 'running' && !next.startedAt) next.startedAt = Date.now();
    if (patch.status === 'done' || patch.status === 'error' || patch.status === 'cancelled') {
      next.finishedAt = Date.now();
      next.speed = 0;
      next.eta = 0;
      cancelHandlers.delete(id);
    }
    return next;
  });
  if (found) emit();
}

export function clearFinishedTransferTasks(): void {
  tasks = tasks.filter((task) => task.status === 'queued' || task.status === 'running');
  emit();
}

export function registerTransferCancel(id: string, handler: () => Promise<void> | void): void {
  cancelHandlers.set(id, handler);
}

export async function cancelTransferTask(id: string): Promise<void> {
  const task = tasks.find((item) => item.id === id);
  if (!task || task.status === 'done' || task.status === 'error' || task.status === 'cancelled') return;
  if (task.status === 'queued') updateTransferTask(id, { status: 'cancelled', detail: '已取消' });
  const handler = cancelHandlers.get(id);
  try {
    await handler?.();
  } catch {
    /* 连接已关闭时由任务状态展示原因 */
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('k8s-sftp-progress', (event) => {
    const detail = (event as CustomEvent<{ transferId?: string; loaded?: number; total?: number }>).detail;
    if (!detail?.transferId) return;
    const task = tasks.find((item) => item.id === detail.transferId);
    if (!task) return;
    const now = Date.now();
    const loaded = typeof detail.loaded === 'number' ? Math.max(0, detail.loaded) : task.loaded ?? 0;
    const total = typeof detail.total === 'number' ? detail.total : task.total ?? 0;
    const previousLoaded = task.loaded ?? 0;
    const previousAt = task.lastProgressAt ?? task.startedAt ?? now;
    const elapsed = Math.max(0.05, (now - previousAt) / 1000);
    const bytesPerSecond = loaded > previousLoaded ? (loaded - previousLoaded) / elapsed : 0;
    const speed = bytesPerSecond > 0
      ? task.speed ? task.speed * 0.65 + bytesPerSecond * 0.35 : bytesPerSecond
      : task.speed;
    const eta = speed && speed > 0 && total > 0 ? Math.max(0, (total - loaded) / speed) : task.eta;
    updateTransferTask(task.id, {
      loaded,
      total,
      speed,
      eta,
      lastProgressAt: now,
      status: task.status === 'queued' ? 'running' : task.status,
    });
  });
}
