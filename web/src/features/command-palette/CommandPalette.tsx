import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../icons';
import { executeCommand, getRecentCommandIds, useCommands, type AppCommand } from '../../core/commands';

interface Props {
  onClose: () => void;
}

interface Entry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon?: string;
  keywords?: string;
  shortcut?: string;
  command: AppCommand;
}

export function CommandPalette({ onClose }: Props) {
  const commands = useCommands();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const recentIds = useMemo(() => getRecentCommandIds(), [commands]);

  const entries = useMemo<Entry[]>(() => {
    const base: Entry[] = commands.map((command) => ({
      id: command.id,
      group: command.group,
      label: command.label,
      hint: command.hint,
      icon: command.icon,
      keywords: command.keywords,
      shortcut: command.shortcut,
      command,
    }));
    const q = query.trim().toLowerCase();
    if (!q) {
      const recentSet = new Set(recentIds);
      const recent = recentIds
        .map((id) => base.find((entry) => entry.id === id))
        .filter((entry): entry is Entry => Boolean(entry))
        .map((entry) => ({ ...entry, group: '最近使用' }));
      return [...recent, ...base.filter((entry) => !recentSet.has(entry.id))];
    }
    const words = q.split(/\s+/);
    return base.filter((entry) => {
      const hay = `${entry.label} ${entry.hint ?? ''} ${entry.keywords ?? ''} ${entry.group} ${entry.id}`.toLowerCase();
      return words.every((word) => hay.includes(word));
    });
  }, [commands, query, recentIds]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const el = listRef.current?.querySelector('.palette-item.active');
    if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [active]);

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    void executeCommand(entry.id);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(entries.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(entries[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  let lastGroup = '';
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="命令面板">
        <div className="palette-input-row">
          <Icon name="search" size={15} />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="跳转到资源、集群、命名空间，或执行操作…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <kbd className="palette-kbd">Esc</kbd>
        </div>
        <div className="palette-list" ref={listRef}>
          {!entries.length && <div className="palette-empty">没有匹配项</div>}
          {entries.map((entry, index) => {
            const showGroup = entry.group !== lastGroup;
            if (showGroup) lastGroup = entry.group;
            return (
              <div key={`${entry.group}:${entry.id}`}>
                {showGroup && <div className="palette-group">{entry.group}</div>}
                <button
                  className={`palette-item ${index === active ? 'active' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => run(entry)}
                >
                  <span className="palette-item-main">
                    {entry.icon && <Icon name={entry.icon} size={14} />}
                    <span>{entry.label}</span>
                  </span>
                  <span className="palette-item-meta">
                    {entry.hint && <span className="palette-hint">{entry.hint}</span>}
                    {entry.shortcut && <kbd className="palette-kbd">{entry.shortcut}</kbd>}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot">
          <span><kbd>↑↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 确认</span>
          <span><kbd>Esc</kbd> 关闭</span>
          <span className="palette-foot-hint">Ctrl+K 呼出</span>
        </div>
      </div>
    </div>
  );
}
