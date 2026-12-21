import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../icons';
import { cancelTransferTask, clearFinishedTransferTasks, useTransferTasks, type TransferTask } from './transferQueue';

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${Math.round(value)} B`;
}

function formatEta(seconds?: number): string {
  if (!Number.isFinite(seconds) || !seconds || seconds <= 0) return '';
  const total = Math.round(seconds);
  if (total >= 3600) return `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m`;
  if (total >= 60) return `${Math.floor(total / 60)}m ${total % 60}s`;
  return `${total}s`;
}

function statusText(task: TransferTask): string {
  if (task.status === 'running') return task.total ? `${Math.min(100, Math.round(((task.loaded ?? 0) / task.total) * 100))}%` : '传输中';
  if (task.status === 'queued') return '排队中';
  if (task.status === 'done') return '完成';
  if (task.status === 'cancelled') return '已取消';
  return '失败';
}

function taskMeta(task: TransferTask): string {
  if (task.status === 'running') {
    const speed = task.speed ? `${formatBytes(task.speed)}/s` : '';
    const eta = formatEta(task.eta);
    return [speed, eta ? `剩余 ${eta}` : ''].filter(Boolean).join(' · ');
  }
  return task.detail ?? (task.status === 'done' ? '已完成' : '');
}

export function TransferTaskCenter() {
  const tasks = useTransferTasks();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const active = tasks.filter((task) => task.status === 'queued' || task.status === 'running').length;
  const finished = tasks.some((task) => task.status === 'done' || task.status === 'error' || task.status === 'cancelled');

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [open]);

  return (
    <div className="transfer-task-center" ref={anchorRef}>
      <button
        className={`icon-btn task-center-trigger ${active > 0 ? 'active' : ''}`}
        title="传输任务"
        aria-label="传输任务"
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="transfer" size={14} />
        {active > 0 && <span className="task-center-badge">{active}</span>}
      </button>
      {open && (
        <div className="task-center-pop" role="dialog" aria-label="传输任务">
          <div className="task-center-head">
            <div>
              <div className="eyebrow">SFTP TRANSFER</div>
              <b>传输任务</b>
            </div>
            <button className="btn tiny" disabled={!finished} onClick={() => clearFinishedTransferTasks()}>清理已完成</button>
          </div>
          {tasks.length ? (
            <div className="task-center-list">
              {[...tasks].reverse().slice(0, 60).map((task) => {
                const pct = task.total && task.total > 0 ? Math.min(100, Math.round(((task.loaded ?? 0) / task.total) * 100)) : 0;
                const meta = taskMeta(task);
                return (
                  <div className={`task-center-row ${task.status}`} key={task.id}>
                    <div className="task-center-main">
                      <span className={`task-center-dir ${task.direction}`}>{task.direction === 'upload' ? '↑' : '↓'}</span>
                      <div className="task-center-name-wrap">
                        <b title={task.name}>{task.name}</b>
                        {task.status === 'running' && (
                          <div className="task-center-progress">
                            <span style={{ width: `${Math.max(1, pct)}%` }} />
                          </div>
                        )}
                        {meta && <small title={task.detail}>{meta}</small>}
                      </div>
                    </div>
                    <div className="task-center-side">
                      <span className={`task-center-status ${task.status}`}>{statusText(task)}</span>
                      {(task.status === 'queued' || task.status === 'running') && (
                        <button className="btn tiny" onClick={() => void cancelTransferTask(task.id)}>取消</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="task-center-empty">暂无传输任务</div>
          )}
        </div>
      )}
    </div>
  );
}
