import { useEffect, useState } from 'react';

interface Props {
  title: string;
  label?: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  type?: 'text' | 'number';
  min?: number;
  onCancel: () => void;
  onSubmit: (value: string) => void;
}

/** Electron 不支持 window.prompt，统一用应用内输入弹窗代替。 */
export function PromptDialog({ title, label, initialValue = '', placeholder, confirmLabel, type = 'text', min, onCancel, onSubmit }: Props) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState('');

  const submit = () => {
    const text = value.trim();
    if (!text) {
      setError('请输入内容。');
      return;
    }
    if (type === 'number') {
      const n = Number(text);
      if (!Number.isFinite(n)) {
        setError('请输入数字。');
        return;
      }
      if (min !== undefined && n < min) {
        setError(`不能小于 ${min}。`);
        return;
      }
    }
    onSubmit(text);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal prompt-modal" role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="btn ghost" onClick={onCancel} aria-label="关闭" title="关闭">✕</button>
        </header>
        {label && <div className="setting-hint">{label}</div>}
        <input
          className="field"
          autoFocus
          type={type === 'number' ? 'number' : 'text'}
          min={type === 'number' ? min : undefined}
          placeholder={placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') onCancel();
          }}
        />
        {error && <div className="error-text">{error}</div>}
        <footer className="modal-footer">
          <div className="spacer" />
          <button className="btn" onClick={onCancel}>取消</button>
          <button className="btn primary" onClick={submit}>{confirmLabel ?? '确定'}</button>
        </footer>
      </div>
    </div>
  );
}

export interface PromptOptions {
  title: string;
  label?: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  type?: 'text' | 'number';
  min?: number;
}

interface PromptRequest extends PromptOptions {
  resolve: (value: string | null) => void;
}

let promptHandler: ((request: PromptRequest) => void) | null = null;

/** 用应用内弹窗替代 Electron 不支持的 window.prompt，返回提交的文本或 null（取消）。 */
export function promptText(options: PromptOptions | string, initialValue = ''): Promise<string | null> {
  const request = typeof options === 'string' ? { title: options, initialValue } : options;
  return new Promise((resolve) => {
    if (!promptHandler) {
      resolve(null);
      return;
    }
    promptHandler({ ...request, resolve });
  });
}

/** 在应用根部挂载一次。 */
export function PromptHost() {
  const [request, setRequest] = useState<PromptRequest | null>(null);

  useEffect(() => {
    promptHandler = (next) => setRequest(next);
    return () => {
      promptHandler = null;
    };
  }, []);

  if (!request) return null;
  return (
    <PromptDialog
      title={request.title}
      label={request.label}
      initialValue={request.initialValue}
      placeholder={request.placeholder}
      confirmLabel={request.confirmLabel}
      type={request.type}
      min={request.min}
      onCancel={() => {
        const current = request;
        setRequest(null);
        current.resolve(null);
      }}
      onSubmit={(value) => {
        const current = request;
        setRequest(null);
        current.resolve(value);
      }}
    />
  );
}
