import { useEffect, useRef, useState } from 'react';

interface Props {
  value: string;
  namespaces: string[];
  onChange: (next: string) => void;
}

export function parseNamespaceValue(value: string): string[] {
  if (!value || value === '*') return ['*'];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function namespaceValueLabel(value: string): string {
  if (!value || value === '*') return '全部命名空间';
  const parts = parseNamespaceValue(value);
  if (parts.length <= 1) return parts[0] ?? '全部命名空间';
  return `${parts.length} 个命名空间`;
}

export function NamespaceMultiSelect({ value, namespaces, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const parts = parseNamespaceValue(value);
  const all = parts.includes('*');

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const toggle = (name: string) => {
    const base = all ? [...namespaces] : parts;
    const next = base.includes(name) ? base.filter((item) => item !== name) : [...base, name];
    if (!next.length) {
      onChange('*');
      return;
    }
    if (next.length >= namespaces.length) {
      onChange('*');
      return;
    }
    onChange(next.join(','));
  };

  return (
    <div className="ns-multi" ref={rootRef}>
      <button
        type="button"
        className="field ns-multi-btn"
        title={all ? '全部命名空间' : parts.join(', ')}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="ns-multi-label">{namespaceValueLabel(value)}</span>
        <span className="ns-multi-caret">▾</span>
      </button>
      {open && (
        <div className="ns-multi-popover" role="listbox" aria-multiselectable="true">
          <label className="ns-multi-item">
            <input
              type="checkbox"
              checked={all}
              onChange={() => {
                if (!all) {
                  onChange('*');
                  return;
                }
                // 取消“全部命名空间”时退回到一个具体命名空间，方便继续逐项选择
                const fallback = namespaces.includes('default') ? 'default' : namespaces[0];
                if (fallback) onChange(fallback);
              }}
            />
            <span>全部命名空间</span>
          </label>
          <div className="ns-multi-divider" />
          <div className="ns-multi-list">
            {namespaces.map((name) => (
              <label className="ns-multi-item" key={name}>
                <input type="checkbox" checked={all || parts.includes(name)} onChange={() => toggle(name)} />
                <span title={name}>{name}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
