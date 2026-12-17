// SFTP 双栏文件传输面板（参考 Xftp）：本地/远程双窗格，支持多选、队列、递归目录传输和拖拽。
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { api, type LocalEntry, type LocalRoot } from '../../api';
import { promptText } from '../../PromptDialog';
import {
  sftpColSizesStore,
  sftpParallelStore,
  sftpRemoteBookmarksStore,
  type ColSizes,
} from './persistence';

interface Entry {
  name: string;
  longname?: string;
  size: number;
  mtime: number;
  mode: number;
  isDir: boolean;
  isLink: boolean;
}

interface Props {
  ready: boolean;
  request: (type: string, payload?: Record<string, any>) => Promise<any>;
  sessionName?: string;
  sessionLabel?: string;
}

interface TransferTask {
  id: string;
  name: string;
  direction: 'upload' | 'download';
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  detail?: string;
  loaded?: number;
  total?: number;
}

const MAX_EDIT = 512 * 1024;

function joinPath(base: string, name: string): string {
  if (!base || base === '/') return `/${name}`;
  return `${base.replace(/\/+$/, '')}/${name}`;
}

function joinLocal(base: string, name: string): string {
  if (!base) return name;
  const sep = base.includes('\\') ? '\\' : '/';
  return `${base.replace(/[\\/]+$/, '')}${sep}${name}`;
}

function parentPath(p: string): string {
  if (!p || p === '/') return '/';
  const clean = p.replace(/\/+$/, '');
  const index = clean.lastIndexOf('/');
  return index <= 0 ? '/' : clean.slice(0, index);
}

function fmtSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return '0 B';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function fmtTimeMs(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fileType(name: string): string {
  const index = name.lastIndexOf('.');
  if (index <= 0 || index === name.length - 1) return '文件';
  return `${name.slice(index + 1).toUpperCase()} 文件`;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toggleSelection(current: string[], name: string, additive: boolean): string[] {
  if (!additive) return [name];
  return current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
}

export function SftpPanel({ ready, request, sessionName, sessionLabel }: Props) {
  const [roots, setRoots] = useState<LocalRoot[]>([]);
  const [localPath, setLocalPath] = useState('');
  const [localPathInput, setLocalPathInput] = useState('');
  const [localParent, setLocalParent] = useState<string | null>(null);
  const [localEntries, setLocalEntries] = useState<LocalEntry[]>([]);
  const [localSelected, setLocalSelected] = useState<string[]>([]);
  const [localLoading, setLocalLoading] = useState(false);

  const [remotePath, setRemotePath] = useState('');
  const [remotePathInput, setRemotePathInput] = useState('');
  const [remoteEntries, setRemoteEntries] = useState<Entry[]>([]);
  const [remoteSelected, setRemoteSelected] = useState<string[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);

  const [busy, setBusy] = useState(false);
  const [tasks, setTasks] = useState<TransferTask[]>([]);
  const [compareMode, setCompareMode] = useState(false);
  const [treeOpen, setTreeOpen] = useState(true);
  const [remoteBookmarks, setRemoteBookmarks] = useState<string[]>(() => sftpRemoteBookmarksStore.read());
  const [colSizes, setColSizes] = useState<ColSizes>(() => sftpColSizesStore.read());
  const [parallelism, setParallelism] = useState<number>(() => sftpParallelStore.read());
  const [err, setErr] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<{ path: string; text: string; name: string } | null>(null);
  const taskSeqRef = useRef(0);
  const cancelledTaskIdsRef = useRef<Set<string>>(new Set());
  const tasksRef = useRef<TransferTask[]>([]);
  tasksRef.current = tasks;

  const addTask = (task: TransferTask) =>
    setTasks((prev) => {
      const next = [...prev, task];
      if (next.length <= 200) return next;
      const completed = next.findIndex((item) => item.status === 'done' || item.status === 'error' || item.status === 'cancelled');
      if (completed >= 0) next.splice(completed, 1);
      return next;
    });
  const updateTask = (id: string, patch: Partial<TransferTask>) =>
    setTasks((prev) => prev.map((task) => (task.id === id ? { ...task, ...patch } : task)));
  const nextTaskId = (direction: TransferTask['direction']) => `${direction}-${Date.now()}-${taskSeqRef.current++}`;

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ transferId?: string; loaded?: number; total?: number }>).detail;
      if (!detail?.transferId) return;
      setTasks((prev) =>
        prev.map((task) =>
          task.id === detail.transferId
            ? {
                ...task,
                loaded: typeof detail.loaded === 'number' ? detail.loaded : task.loaded,
                total: typeof detail.total === 'number' ? detail.total : task.total,
              }
            : task,
        ),
      );
    };
    window.addEventListener('k8s-sftp-progress', handler);
    return () => window.removeEventListener('k8s-sftp-progress', handler);
  }, []);

  useEffect(() => {
    sftpRemoteBookmarksStore.write(remoteBookmarks);
  }, [remoteBookmarks]);

  useEffect(() => {
    sftpColSizesStore.write(colSizes);
  }, [colSizes]);

  useEffect(() => {
    sftpParallelStore.write(parallelism);
  }, [parallelism]);

  const addRemoteBookmark = () => {
    if (!remotePath) return;
    setRemoteBookmarks((prev) => (prev.includes(remotePath) ? prev : [...prev, remotePath].slice(-40)));
  };

  const removeRemoteBookmark = (target: string) => {
    setRemoteBookmarks((prev) => prev.filter((item) => item !== target));
  };

  const startColResize = (event: ReactPointerEvent<HTMLElement>, key: keyof ColSizes) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = colSizes[key];
    const min = key === 'time' ? 76 : key === 'size' ? 48 : 44;
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.max(min, Math.min(420, startWidth + moveEvent.clientX - startX));
      setColSizes((prev) => ({ ...prev, [key]: next }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.cursor = 'col-resize';
  };

  const loadLocal = useCallback(async (target: string) => {
    setLocalLoading(true);
    setErr('');
    try {
      const data = await api.localList(target);
      setLocalEntries(data.entries ?? []);
      setLocalPath(data.path);
      setLocalPathInput(data.path);
      setLocalParent(data.parent);
      setLocalSelected([]);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
      setLocalEntries([]);
    } finally {
      setLocalLoading(false);
    }
  }, []);

  const loadRemote = useCallback(
    async (target: string) => {
      setRemoteLoading(true);
      setErr('');
      try {
        const data = await request('sftp:list', { path: target });
        const list: Entry[] = Array.isArray(data) ? data : [];
        list.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
        setRemoteEntries(list);
        setRemotePath(target);
        setRemotePathInput(target);
        setRemoteSelected([]);
      } catch (e: any) {
        setErr(e?.message ?? String(e));
        setRemoteEntries([]);
      } finally {
        setRemoteLoading(false);
      }
    },
    [request],
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.localRoots();
        if (alive) setRoots(res.roots ?? []);
      } catch {
        /* ignore */
      }
      if (alive) await loadLocal('');
    })();
    return () => {
      alive = false;
    };
  }, [loadLocal]);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    (async () => {
      try {
        const home = await request('sftp:realpath', { path: '.' });
        if (alive) await loadRemote(String(home || '/'));
      } catch (e: any) {
        if (alive) setErr(e?.message ?? String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [ready, request, loadRemote]);

  const localSelectedEntries = localEntries.filter((entry) => localSelected.includes(entry.name));
  const remoteSelectedEntries = remoteEntries.filter((entry) => remoteSelected.includes(entry.name));
  const localSingle = localSelectedEntries.length === 1 ? localSelectedEntries[0] : undefined;
  const remoteSingle = remoteSelectedEntries.length === 1 ? remoteSelectedEntries[0] : undefined;
  const canUpload = Boolean(localSelectedEntries.length && ready && remotePath);
  const canDownload = Boolean(remoteSelectedEntries.length && localPath);

  const localByName = new Map(localEntries.map((entry) => [entry.name, entry]));
  const remoteByName = new Map(remoteEntries.map((entry) => [entry.name, entry]));

  const localDiff = (entry: LocalEntry): { cls: string; label: string } => {
    if (!compareMode) return { cls: '', label: '' };
    const remote = remoteByName.get(entry.name);
    if (!remote) return { cls: 'diff-local', label: '仅本地' };
    if (remote.isDir !== entry.isDir) return { cls: 'diff-type', label: '类型不同' };
    if (!entry.isDir && remote.size !== entry.size) return { cls: 'diff-size', label: '大小不同' };
    return { cls: '', label: '' };
  };

  const remoteDiff = (entry: Entry): { cls: string; label: string } => {
    if (!compareMode) return { cls: '', label: '' };
    const local = localByName.get(entry.name);
    if (!local) return { cls: 'diff-remote', label: '仅远程' };
    if (local.isDir !== entry.isDir) return { cls: 'diff-type', label: '类型不同' };
    if (!entry.isDir && local.size !== entry.size) return { cls: 'diff-size', label: '大小不同' };
    return { cls: '', label: '' };
  };

  const compareSummary = compareMode
    ? {
        localOnly: localEntries.filter((entry) => !remoteByName.has(entry.name)).length,
        remoteOnly: remoteEntries.filter((entry) => !localByName.has(entry.name)).length,
        mismatch: localEntries.filter((entry) => {
          const remote = remoteByName.get(entry.name);
          return Boolean(remote && (remote.isDir !== entry.isDir || (!entry.isDir && remote.size !== entry.size)));
        }).length,
      }
    : null;

  const rootActive = (root: LocalRoot) =>
    root.kind === 'root'
      ? localPath === root.path
      : localPath.toLowerCase().startsWith(root.path.replace(/[\\/]+$/, '').toLowerCase());

  const runUpload = async (entries: LocalEntry[]) => {
    if (!entries.length) return;
    if (!ready || !remotePath) {
      setErr('SFTP 连接尚未就绪。');
      return;
    }
    const conflicts = entries.filter((entry) => remoteEntries.some((remote) => remote.name === entry.name));
    if (conflicts.length && !window.confirm(`远程目录已存在：${conflicts.map((entry) => entry.name).join('、')}\n继续将覆盖同名文件，是否继续？`)) {
      return;
    }
    setErr('');
    setStatus('');
    let success = 0;
    let failed = 0;
    const jobs: { id: string; entry: LocalEntry; target: string }[] = [];

    const collect = async (localEntry: LocalEntry, remoteTarget: string): Promise<void> => {
      if (localEntry.isDir) {
        if (localEntry.isLink) {
          failed++;
          addTask({ id: nextTaskId('upload'), name: localEntry.name, direction: 'upload', status: 'error', detail: '跳过符号链接目录' });
          return;
        }
        try {
          await request('sftp:mkdir', { path: remoteTarget });
        } catch {
          /* 已存在目录时忽略 */
        }
        try {
          const data = await api.localList(localEntry.path);
          for (const child of data.entries ?? []) {
            await collect(child, joinPath(remoteTarget, child.name));
          }
        } catch (e: any) {
          failed++;
          addTask({ id: nextTaskId('upload'), name: localEntry.name, direction: 'upload', status: 'error', detail: e?.message ?? String(e) });
        }
        return;
      }
      const id = nextTaskId('upload');
      addTask({
        id,
        name: localEntry.name,
        direction: 'upload',
        status: 'queued',
        loaded: 0,
        total: localEntry.size || 0,
      });
      jobs.push({ id, entry: localEntry, target: remoteTarget });
    };

    for (const entry of entries) {
      await collect(entry, joinPath(remotePath, entry.name));
    }

    const processJob = async (job: { id: string; entry: LocalEntry; target: string }) => {
      if (cancelledTaskIdsRef.current.has(job.id)) return;
      updateTask(job.id, { status: 'running' });
      try {
        await request('sftp:push', { localPath: job.entry.path, remotePath: job.target, transferId: job.id });
        success++;
        updateTask(job.id, { status: 'done', loaded: job.entry.size || 0, total: job.entry.size || 0 });
      } catch (e: any) {
        if (cancelledTaskIdsRef.current.has(job.id) || /已取消/.test(String(e?.message ?? ''))) {
          updateTask(job.id, { status: 'cancelled', detail: '已取消' });
        } else {
          failed++;
          updateTask(job.id, { status: 'error', detail: e?.message ?? String(e) });
        }
      }
    };

    try {
      if (jobs.length) {
        let index = 0;
        const worker = async () => {
          for (;;) {
            const job = jobs[index++];
            if (!job) return;
            await processJob(job);
          }
        };
        const workerCount = Math.max(1, Math.min(parallelism, jobs.length));
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      }
      setStatus(`上传完成：成功 ${success} 个文件${failed ? `，失败 ${failed} 个` : ''}`);
    } finally {
      for (const job of jobs) cancelledTaskIdsRef.current.delete(job.id);
      await loadRemote(remotePath);
    }
  };

  const uploadSelected = () => void runUpload(localSelectedEntries);

  const runDownload = async (entries: Entry[]) => {
    if (!entries.length) return;
    if (!localPath) {
      setErr('本地目录尚未加载。');
      return;
    }
    const conflicts = entries.filter((entry) => localEntries.some((local) => local.name === entry.name));
    if (conflicts.length && !window.confirm(`本地目录已存在：${conflicts.map((entry) => entry.name).join('、')}\n继续将覆盖同名文件，是否继续？`)) {
      return;
    }
    setErr('');
    setStatus('');
    let success = 0;
    let failed = 0;
    const jobs: { id: string; entry: Entry; source: string; target: string }[] = [];

    const collect = async (remoteEntry: Entry, remoteSource: string, localTarget: string): Promise<void> => {
      if (remoteEntry.isDir) {
        try {
          await api.localMkdir(localTarget);
        } catch {
          /* 本地目录已存在时忽略 */
        }
        let children: Entry[] = [];
        try {
          const data = await request('sftp:list', { path: remoteSource });
          children = Array.isArray(data) ? data : [];
        } catch (e: any) {
          failed++;
          addTask({ id: nextTaskId('download'), name: remoteEntry.name, direction: 'download', status: 'error', detail: e?.message ?? String(e) });
          return;
        }
        for (const child of children) {
          await collect(child, joinPath(remoteSource, child.name), joinLocal(localTarget, child.name));
        }
        return;
      }
      const id = nextTaskId('download');
      addTask({
        id,
        name: remoteEntry.name,
        direction: 'download',
        status: 'queued',
        loaded: 0,
        total: remoteEntry.size || 0,
      });
      jobs.push({ id, entry: remoteEntry, source: remoteSource, target: localTarget });
    };

    for (const entry of entries) {
      await collect(entry, joinPath(remotePath, entry.name), joinLocal(localPath, entry.name));
    }

    const processJob = async (job: { id: string; entry: Entry; source: string; target: string }) => {
      if (cancelledTaskIdsRef.current.has(job.id)) return;
      updateTask(job.id, { status: 'running' });
      try {
        await request('sftp:pull', { remotePath: job.source, localPath: job.target, transferId: job.id });
        success++;
        updateTask(job.id, { status: 'done', loaded: job.entry.size || 0, total: job.entry.size || 0 });
      } catch (e: any) {
        if (cancelledTaskIdsRef.current.has(job.id) || /已取消/.test(String(e?.message ?? ''))) {
          updateTask(job.id, { status: 'cancelled', detail: '已取消' });
        } else {
          failed++;
          updateTask(job.id, { status: 'error', detail: e?.message ?? String(e) });
        }
      }
    };

    try {
      if (jobs.length) {
        let index = 0;
        const worker = async () => {
          for (;;) {
            const job = jobs[index++];
            if (!job) return;
            await processJob(job);
          }
        };
        const workerCount = Math.max(1, Math.min(parallelism, jobs.length));
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      }
      setStatus(`下载完成：成功 ${success} 个文件${failed ? `，失败 ${failed} 个` : ''}`);
    } finally {
      for (const job of jobs) cancelledTaskIdsRef.current.delete(job.id);
      await loadLocal(localPath);
    }
  };

  const downloadSelected = () => void runDownload(remoteSelectedEntries);

  const cancelTask = async (taskId: string) => {
    const task = tasksRef.current.find((item) => item.id === taskId);
    if (!task || task.status === 'done' || task.status === 'error' || task.status === 'cancelled') return;
    cancelledTaskIdsRef.current.add(taskId);
    if (task.status === 'queued') {
      updateTask(taskId, { status: 'cancelled', detail: '已取消' });
    }
    try {
      await request('sftp:cancel', { transferId: taskId });
    } catch {
      /* ignore */
    }
  };

  const cancelAllTransfers = async () => {
    const active = tasksRef.current.filter((task) => task.status === 'queued' || task.status === 'running');
    await Promise.all(active.map((task) => cancelTask(task.id)));
  };

  const runningTasks = tasks.filter((task) => task.status === 'running');
  const transferring = runningTasks.length > 0;
  const aggregateLoaded = runningTasks.reduce((sum, task) => sum + (task.loaded || 0), 0);
  const aggregateTotal = runningTasks.reduce((sum, task) => sum + (task.total || 0), 0);
  const aggregatePercent = aggregateTotal > 0 ? Math.min(100, Math.round((aggregateLoaded / aggregateTotal) * 100)) : 0;

  const mkdirLocal = async () => {
    const name = await promptText({ title: '本地新建文件夹', label: `在 ${localPath} 下创建`, placeholder: '文件夹名称' });
    if (!name) return;
    setBusy(true);
    setErr('');
    try {
      await api.localMkdir(joinLocal(localPath, name));
      await loadLocal(localPath);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const renameLocalSelected = async () => {
    if (!localSingle) return;
    const target = await promptText({ title: `重命名「${localSingle.name}」`, initialValue: localSingle.name });
    if (!target || target === localSingle.name) return;
    setBusy(true);
    setErr('');
    try {
      await api.localRename(localSingle.path, joinLocal(localPath, target));
      await loadLocal(localPath);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const removeLocalSelected = async () => {
    if (!localSelectedEntries.length) return;
    const label = localSelectedEntries.length === 1 ? `「${localSelectedEntries[0].name}」` : `${localSelectedEntries.length} 项`;
    if (!window.confirm(`确定删除本地${label}吗？目录必须为空。`)) return;
    setBusy(true);
    setErr('');
    try {
      for (const entry of localSelectedEntries) {
        await api.localRemove(entry.path);
      }
      await loadLocal(localPath);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const mkdirRemote = async () => {
    const name = await promptText({ title: '远程新建文件夹', label: `在 ${remotePath} 下创建`, placeholder: '文件夹名称' });
    if (!name) return;
    setBusy(true);
    setErr('');
    try {
      await request('sftp:mkdir', { path: joinPath(remotePath, name) });
      await loadRemote(remotePath);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const renameRemoteSelected = async () => {
    if (!remoteSingle) return;
    const target = await promptText({ title: `重命名「${remoteSingle.name}」`, initialValue: remoteSingle.name });
    if (!target || target === remoteSingle.name) return;
    setBusy(true);
    setErr('');
    try {
      await request('sftp:rename', {
        from: joinPath(remotePath, remoteSingle.name),
        to: joinPath(remotePath, target),
      });
      await loadRemote(remotePath);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const removeRemoteSelected = async () => {
    if (!remoteSelectedEntries.length) return;
    const label = remoteSelectedEntries.length === 1 ? `「${remoteSelectedEntries[0].name}」` : `${remoteSelectedEntries.length} 项`;
    if (!window.confirm(`确定删除远程${label}吗？目录必须为空。`)) return;
    setBusy(true);
    setErr('');
    try {
      for (const entry of remoteSelectedEntries) {
        await request(entry.isDir ? 'sftp:rmdir' : 'sftp:unlink', {
          path: joinPath(remotePath, entry.name),
        });
      }
      await loadRemote(remotePath);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const editRemoteSelected = async () => {
    if (!remoteSingle || remoteSingle.isDir) return;
    if (remoteSingle.size > MAX_EDIT) {
      setErr('文件超过 512KB，不支持在线编辑，请下载后编辑。');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const res = await request('sftp:download', { path: joinPath(remotePath, remoteSingle.name) });
      const bytes = base64ToBytes(String(res?.data ?? ''));
      if (bytes.includes(0)) {
        setErr('检测到二进制内容，不能在线编辑。');
        return;
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      setEditing({ path: joinPath(remotePath, remoteSingle.name), text, name: remoteSingle.name });
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy(true);
    setErr('');
    try {
      await request('sftp:write', { path: editing.path, data: editing.text });
      setEditing(null);
      await loadRemote(remotePath);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  const startLocalDrag = (event: ReactDragEvent, name: string) => {
    const names = localSelected.includes(name) ? localSelected : [name];
    event.dataTransfer.setData('application/x-xftp-local', JSON.stringify(names));
    event.dataTransfer.effectAllowed = 'copy';
  };

  const startRemoteDrag = (event: ReactDragEvent, name: string) => {
    const names = remoteSelected.includes(name) ? remoteSelected : [name];
    event.dataTransfer.setData('application/x-xftp-remote', JSON.stringify(names));
    event.dataTransfer.effectAllowed = 'copy';
  };

  const dropOnRemote = (event: ReactDragEvent) => {
    const raw = event.dataTransfer.getData('application/x-xftp-local');
    if (!raw) return;
    event.preventDefault();
    try {
      const names = JSON.parse(raw);
      if (Array.isArray(names)) {
        void runUpload(localEntries.filter((entry) => names.includes(entry.name)));
      }
    } catch {
      /* ignore */
    }
  };

  const dropOnLocal = (event: ReactDragEvent) => {
    const raw = event.dataTransfer.getData('application/x-xftp-remote');
    if (!raw) return;
    event.preventDefault();
    try {
      const names = JSON.parse(raw);
      if (Array.isArray(names)) {
        void runDownload(remoteEntries.filter((entry) => names.includes(entry.name)));
      }
    } catch {
      /* ignore */
    }
  };

  const selectAllLocal = () => {
    setLocalSelected(localSelected.length === localEntries.length ? [] : localEntries.map((entry) => entry.name));
  };
  const selectAllRemote = () => {
    setRemoteSelected(remoteSelected.length === remoteEntries.length ? [] : remoteEntries.map((entry) => entry.name));
  };

  const disabled = busy || transferring;

  return (
    <div className="sftp-panel xftp">
      <div className="xftp-topbar">
        <div className="xftp-title">SFTP 文件传输</div>
        <div className="xftp-addresses">
          <span className="xftp-addr" title={localPath}>本地：{localPath || '…'}</span>
          <span className="xftp-addr" title={remotePath}>远程：{remotePath || '…'}</span>
        </div>
        <div className="xftp-actions">
          <button
            className={`btn tiny ${treeOpen ? 'primary' : ''}`}
            title={treeOpen ? '隐藏会话树' : '显示会话树'}
            onClick={() => setTreeOpen((value) => !value)}
          >
            会话树
          </button>
          <button
            className={`btn tiny ${compareMode ? 'primary' : ''}`}
            disabled={!localPath && !remotePath}
            title="按文件名、类型、大小比较左右当前目录"
            onClick={() => setCompareMode((value) => !value)}
          >
            比对
          </button>
          <button
            className="btn tiny primary"
            disabled={!canUpload || busy}
            title={canUpload ? '把左侧选中的本地文件/文件夹上传到远程当前目录' : '先在左侧选择本地文件或文件夹'}
            onClick={() => void uploadSelected()}
          >
            → 上传到远程
          </button>
          <button
            className="btn tiny primary"
            disabled={!canDownload || busy}
            title={canDownload ? '把右侧选中的远程文件/文件夹下载到本地当前目录' : '先在右侧选择远程文件或文件夹'}
            onClick={() => void downloadSelected()}
          >
            ← 下载到本地
          </button>
        </div>
      </div>
      {err && <div className="sftp-error">{err}</div>}
      {status && <div className="xftp-status">{status}</div>}
      {compareSummary && (
        <div className="xftp-compare-summary">
          <span>目录比对</span>
          <span>本地独有 {compareSummary.localOnly}</span>
          <span>远程独有 {compareSummary.remoteOnly}</span>
          <span>同名差异 {compareSummary.mismatch}</span>
          <span className="muted">仅按名称、类型和文件大小比较</span>
        </div>
      )}
      {transferring && (
        <div className="xftp-progress">
          <div
            className="xftp-progress-bar"
            style={
              aggregateTotal > 0
                ? {
                    width: `${aggregatePercent}%`,
                    animation: 'none',
                    background: 'rgba(217, 179, 108, 0.35)',
                  }
                : undefined
            }
          />
          <span>
            并行传输中：{runningTasks.length} 个文件，{fmtSize(aggregateLoaded)} / {fmtSize(aggregateTotal)}（{aggregatePercent}%）
          </span>
          <button className="btn tiny danger xftp-cancel-btn" onClick={() => void cancelAllTransfers()}>
            取消全部
          </button>
        </div>
      )}
      <div className="xftp-main">
        {treeOpen && (
          <aside className="xftp-tree">
            <div className="xftp-tree-section">
              <div className="xftp-tree-title">当前会话</div>
              <div className="xftp-tree-session" title={sessionLabel}>
                <span className="xftp-tree-host">{sessionName || 'SSH 会话'}</span>
                <span className="xftp-tree-sub">{sessionLabel || 'SFTP'}</span>
              </div>
            </div>
            <div className="xftp-tree-section">
              <div className="xftp-tree-title">本地位置</div>
              {roots.map((root) => (
                <button
                  key={root.path}
                  className={`xftp-tree-item ${rootActive(root) ? 'active' : ''}`}
                  title={root.path}
                  onClick={() => void loadLocal(root.path)}
                >
                  <span className="xftp-tree-icon">▸</span>
                  <span className="xftp-tree-label">{root.name}</span>
                </button>
              ))}
            </div>
            <div className="xftp-tree-section">
              <div className="xftp-tree-title">
                远程书签
                <button
                  className="xftp-tree-add"
                  title="收藏当前远程目录"
                  disabled={!ready || !remotePath}
                  onClick={addRemoteBookmark}
                >
                  ＋
                </button>
              </div>
              {remoteBookmarks.length === 0 && <div className="xftp-tree-empty">收藏当前远程目录后可快速跳转</div>}
              {remoteBookmarks.map((item) => (
                <div key={item} className={`xftp-tree-item ${remotePath === item ? 'active' : ''}`}>
                  <button
                    className="xftp-tree-label"
                    title={item}
                    disabled={!ready}
                    onClick={() => void loadRemote(item)}
                  >
                    {item}
                  </button>
                  <button className="xftp-tree-remove" title="移除书签" onClick={() => removeRemoteBookmark(item)}>
                    ×
                  </button>
                </div>
              ))}
            </div>
          </aside>
        )}
        <div
          className="xftp-panes"
          style={
            {
              '--col-size': `${colSizes.size}px`,
              '--col-type': `${colSizes.type}px`,
              '--col-time': `${colSizes.time}px`,
            } as CSSProperties
          }
        >
        <section
          className="xftp-pane"
          onDragOver={(event) => {
            if ([...event.dataTransfer.types].includes('application/x-xftp-remote')) event.preventDefault();
          }}
          onDrop={dropOnLocal}
        >
          <div className="xftp-pane-head">
            <span className="xftp-pane-title">本地文件</span>
            <div className="xftp-tools">
              <button
                className="sftp-icon"
                title="刷新本地目录"
                aria-label="刷新本地目录"
                disabled={localLoading || disabled}
                onClick={() => void loadLocal(localPath)}
              >
                ⟳
              </button>
              <button
                className="sftp-icon"
                title="本地上级目录"
                aria-label="本地上级目录"
                disabled={!localParent || localLoading || disabled}
                onClick={() => localParent && void loadLocal(localParent)}
              >
                ↑
              </button>
              <button
                className="sftp-icon"
                title="本地新建文件夹"
                aria-label="本地新建文件夹"
                disabled={disabled || !localPath}
                onClick={() => void mkdirLocal()}
              >
                ＋
              </button>
            </div>
          </div>
          <div className="sftp-path">
            <input
              className="sftp-path-input"
              value={localPathInput}
              spellCheck={false}
              placeholder="本地路径"
              onChange={(event) => setLocalPathInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void loadLocal(localPathInput.trim());
              }}
            />
          </div>
          <div className="xftp-roots">
            {roots.map((root) => (
              <button
                key={root.path}
                className={`xftp-root ${rootActive(root) ? 'active' : ''}`}
                title={root.path}
                onClick={() => void loadLocal(root.path)}
              >
                {root.name}
              </button>
            ))}
          </div>
          <div className="xftp-list">
            <div className="xftp-list-head">
              <span className="xftp-name">
                <input
                  type="checkbox"
                  className="xftp-check"
                  title="全选本地文件"
                  checked={localEntries.length > 0 && localSelected.length === localEntries.length}
                  onChange={selectAllLocal}
                />
                名称
              </span>
              <span className="xftp-col xftp-size">
                大小
                <button className="xftp-col-resizer" title="拖动调整大小列宽" onPointerDown={(event) => startColResize(event, 'size')} />
              </span>
              <span className="xftp-col xftp-type">
                类型
                <button className="xftp-col-resizer" title="拖动调整类型列宽" onPointerDown={(event) => startColResize(event, 'type')} />
              </span>
              <span className="xftp-col xftp-time">
                修改时间
                <button className="xftp-col-resizer" title="拖动调整修改时间列宽" onPointerDown={(event) => startColResize(event, 'time')} />
              </span>
            </div>
            <div className="xftp-list-body">
              {localEntries.map((entry) => (
                <div
                  key={entry.name}
                  draggable
                  onDragStart={(event) => startLocalDrag(event, entry.name)}
                  className={`xftp-row ${localSelected.includes(entry.name) ? 'selected' : ''} ${entry.isDir ? 'dir' : ''} ${localDiff(entry).cls}`}
                  title={entry.path}
                  onClick={(event) => setLocalSelected((prev) => toggleSelection(prev, entry.name, event.ctrlKey || event.metaKey))}
                  onDoubleClick={() => entry.isDir && void loadLocal(entry.path)}
                >
                  <span className="xftp-name">
                    <span className="xftp-kind">{entry.isDir ? '▸' : '·'}</span>
                    {entry.name}
                    {compareMode && localDiff(entry).label && <span className="xftp-diff-badge">{localDiff(entry).label}</span>}
                  </span>
                  <span className="xftp-size">{entry.isDir ? '' : fmtSize(entry.size)}</span>
                  <span className="xftp-type">{entry.isDir ? '文件夹' : fileType(entry.name)}</span>
                  <span className="xftp-time">{fmtTimeMs(entry.mtime)}</span>
                </div>
              ))}
              {localLoading && !localEntries.length && <div className="xftp-empty">加载中…</div>}
              {!localLoading && !localEntries.length && <div className="xftp-empty">空目录</div>}
            </div>
          </div>
          <div className="xftp-pane-foot">
            <span className="xftp-selected" title={localSingle?.path}>
              {localSelectedEntries.length > 1
                ? `已选 ${localSelectedEntries.length} 项`
                : localSingle
                  ? localSingle.name
                  : '选择本地文件后可上传（支持拖拽到右侧）'}
            </span>
            <div className="xftp-foot-actions">
              <button className="btn tiny" disabled={!localSingle || disabled} onClick={() => void renameLocalSelected()}>
                重命名
              </button>
              <button className="btn tiny danger" disabled={!localSelectedEntries.length || disabled} onClick={() => void removeLocalSelected()}>
                删除
              </button>
            </div>
          </div>
        </section>

        <section
          className="xftp-pane"
          onDragOver={(event) => {
            if ([...event.dataTransfer.types].includes('application/x-xftp-local')) event.preventDefault();
          }}
          onDrop={dropOnRemote}
        >
          <div className="xftp-pane-head">
            <span className="xftp-pane-title">远程 SFTP</span>
            <div className="xftp-tools">
              <button
                className="sftp-icon"
                title="刷新远程目录"
                aria-label="刷新远程目录"
                disabled={!ready || remoteLoading || disabled}
                onClick={() => void loadRemote(remotePath)}
              >
                ⟳
              </button>
              <button
                className="sftp-icon"
                title="远程上级目录"
                aria-label="远程上级目录"
                disabled={!ready || !remotePath || remoteLoading || disabled}
                onClick={() => void loadRemote(parentPath(remotePath))}
              >
                ↑
              </button>
              <button
                className="sftp-icon"
                title="远程新建文件夹"
                aria-label="远程新建文件夹"
                disabled={!ready || disabled || !remotePath}
                onClick={() => void mkdirRemote()}
              >
                ＋
              </button>
            </div>
          </div>
          <div className="sftp-path">
            <input
              className="sftp-path-input"
              value={remotePathInput}
              spellCheck={false}
              placeholder="远程路径"
              disabled={!ready}
              onChange={(event) => setRemotePathInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void loadRemote(remotePathInput.trim() || '/');
              }}
            />
          </div>
          <div className="xftp-roots xftp-remote-hint">
            <span className="card-sub">{ready ? '双击进入文件夹 · Ctrl 点击多选 · 可拖拽到左侧' : 'SFTP 连接中…'}</span>
          </div>
          <div className="xftp-list">
            <div className="xftp-list-head">
              <span className="xftp-name">
                <input
                  type="checkbox"
                  className="xftp-check"
                  title="全选远程文件"
                  checked={remoteEntries.length > 0 && remoteSelected.length === remoteEntries.length}
                  onChange={selectAllRemote}
                />
                名称
              </span>
              <span className="xftp-col xftp-size">
                大小
                <button className="xftp-col-resizer" title="拖动调整大小列宽" onPointerDown={(event) => startColResize(event, 'size')} />
              </span>
              <span className="xftp-col xftp-type">
                类型
                <button className="xftp-col-resizer" title="拖动调整类型列宽" onPointerDown={(event) => startColResize(event, 'type')} />
              </span>
              <span className="xftp-col xftp-time">
                修改时间
                <button className="xftp-col-resizer" title="拖动调整修改时间列宽" onPointerDown={(event) => startColResize(event, 'time')} />
              </span>
            </div>
            <div className="xftp-list-body">
              {!ready && <div className="xftp-empty">等待 SFTP 连接…</div>}
              {ready &&
                remoteEntries.map((entry) => (
                  <div
                    key={entry.name}
                    draggable
                    onDragStart={(event) => startRemoteDrag(event, entry.name)}
                    className={`xftp-row ${remoteSelected.includes(entry.name) ? 'selected' : ''} ${entry.isDir ? 'dir' : ''} ${remoteDiff(entry).cls}`}
                    title={entry.longname ?? joinPath(remotePath, entry.name)}
                    onClick={(event) => setRemoteSelected((prev) => toggleSelection(prev, entry.name, event.ctrlKey || event.metaKey))}
                    onDoubleClick={() => entry.isDir && void loadRemote(joinPath(remotePath, entry.name))}
                  >
                    <span className="xftp-name">
                      <span className="xftp-kind">{entry.isDir ? '▸' : '·'}</span>
                      {entry.name}
                      {compareMode && remoteDiff(entry).label && <span className="xftp-diff-badge">{remoteDiff(entry).label}</span>}
                    </span>
                    <span className="xftp-size">{entry.isDir ? '' : fmtSize(entry.size)}</span>
                    <span className="xftp-type">{entry.isDir ? '文件夹' : fileType(entry.name)}</span>
                    <span className="xftp-time">{fmtTimeMs(entry.mtime * 1000)}</span>
                  </div>
                ))}
              {ready && remoteLoading && !remoteEntries.length && <div className="xftp-empty">加载中…</div>}
              {ready && !remoteLoading && !remoteEntries.length && <div className="xftp-empty">空目录</div>}
            </div>
          </div>
          <div className="xftp-pane-foot">
            <span className="xftp-selected" title={remoteSingle?.longname ?? remoteSingle?.name}>
              {remoteSelectedEntries.length > 1
                ? `已选 ${remoteSelectedEntries.length} 项`
                : remoteSingle
                  ? remoteSingle.name
                  : '选择远程文件后可下载（支持拖拽到左侧）'}
            </span>
            <div className="xftp-foot-actions">
              {remoteSingle && !remoteSingle.isDir && (
                <button className="btn tiny" disabled={disabled} onClick={() => void editRemoteSelected()}>
                  编辑
                </button>
              )}
              <button className="btn tiny" disabled={!remoteSingle || disabled} onClick={() => void renameRemoteSelected()}>
                重命名
              </button>
              <button className="btn tiny danger" disabled={!remoteSelectedEntries.length || disabled} onClick={() => void removeRemoteSelected()}>
                删除
              </button>
            </div>
          </div>
        </section>
        </div>
      </div>

      {tasks.length > 0 && (
        <div className="xftp-queue">
          <div className="xftp-queue-head">
            <span>传输队列{transferring ? `（并行传输中，${runningTasks.length} 个运行中）` : '（空闲）'}</span>
            <div className="xftp-queue-actions">
              <label className="xftp-parallel" title="同时传输的文件数量">
                并行
                <select value={parallelism} onChange={(event) => setParallelism(Number(event.target.value))}>
                  {[1, 2, 3, 4].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="btn tiny ghost"
                disabled={tasks.some((task) => task.status === 'queued' || task.status === 'running')}
                onClick={() => setTasks([])}
              >
                清空
              </button>
            </div>
          </div>
          <div className="xftp-queue-list">
            {tasks.map((task) => (
              <div key={task.id} className={`xftp-task ${task.status}`}>
                <span className="xftp-task-name" title={task.detail}>
                  {task.direction === 'upload' ? '↑ ' : '↓ '}
                  {task.name}
                </span>
                <span className="xftp-task-status">
                  {task.status === 'running'
                    ? `传输中${task.total ? ` ${Math.min(100, Math.round(((task.loaded || 0) / task.total) * 100))}%` : '…'}`
                    : task.status === 'queued'
                      ? '排队中'
                    : task.status === 'done'
                      ? '完成'
                      : task.status === 'cancelled'
                        ? '已取消'
                        : '失败'}
                </span>
                {(task.status === 'running' || task.status === 'queued') && (
                  <button className="xftp-task-cancel" title="取消此文件" aria-label="取消此文件" onClick={() => void cancelTask(task.id)}>
                    ×
                  </button>
                )}
                {task.status === 'error' && task.detail && (
                  <span className="xftp-task-err" title={task.detail}>
                    {task.detail}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {editing && (
        <div className="sftp-editor">
          <div className="sftp-editor-head">
            <span className="sftp-editor-name" title={editing.path}>编辑 {editing.name}</span>
            <button className="btn tiny primary" disabled={busy} onClick={() => void saveEdit()}>保存</button>
            <button className="btn tiny" onClick={() => setEditing(null)}>关闭</button>
          </div>
          <textarea
            className="sftp-textarea"
            spellCheck={false}
            value={editing.text}
            onChange={(event) => setEditing({ ...editing, text: event.target.value })}
          />
        </div>
      )}
    </div>
  );
}
