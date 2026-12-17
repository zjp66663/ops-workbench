import { useState } from 'react';
import { api, type AiConfig } from './api';

interface Props {
  config: AiConfig;
  onClose: () => void;
  onSaved: (config: AiConfig) => void;
}

export function AiConfigDialog({ config, onClose, onSaved }: Props) {
  const [baseUrl, setBaseUrl] = useState(config.baseUrl || 'https://api.openai.com/v1');
  const [model, setModel] = useState(config.model || '');
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const save = async () => {
    const nextErrors: Record<string, string> = {};
    const url = baseUrl.trim();
    if (!url) nextErrors.baseUrl = '请填写 API 地址';
    else if (!/^https?:\/\//i.test(url)) nextErrors.baseUrl = 'API 地址需要以 http:// 或 https:// 开头';
    if (!model.trim()) nextErrors.model = '请填写模型名称';
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setErr('');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const saved = await api.aiSaveConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        clearApiKey,
      });
      onSaved(saved);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ai-config-modal" role="dialog" aria-label="AI 设置">
        <header>
          <h2>AI 模型设置</h2>
          <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭">✕</button>
        </header>
        <div className="form-grid">
          <label className={`form-field form-wide ${fieldErrors.baseUrl ? 'invalid' : ''}`}>
            <span className="connect-label">API 地址（OpenAI 兼容）</span>
            <input
              className="field"
              placeholder="https://api.openai.com/v1 或 https://api.deepseek.com/v1"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            {fieldErrors.baseUrl && <span className="field-error">{fieldErrors.baseUrl}</span>}
          </label>
          <label className={`form-field form-wide ${fieldErrors.model ? 'invalid' : ''}`}>
            <span className="connect-label">模型名称</span>
            <input className="field" placeholder="例如 gpt-4o-mini / deepseek-chat / qwen2.5" value={model} onChange={(e) => setModel(e.target.value)} />
            {fieldErrors.model && <span className="field-error">{fieldErrors.model}</span>}
          </label>
          <label className="form-field form-wide">
            <span className="connect-label">API Key{config.hasApiKey ? '（已保存，留空表示不修改）' : ''}</span>
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              placeholder={config.hasApiKey ? '已保存（留空不修改）' : '输入 API Key'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </label>
        </div>
        <div className="setting-hint">
          支持任何 OpenAI 兼容的 Chat Completions 接口（OpenAI / DeepSeek / 通义 / 本地 Ollama 等）。API Key 使用系统加密保存在本机，接口只返回是否已保存。
        </div>
        {config.hasApiKey && (
          <label className="ssh-save-check">
            <input type="checkbox" checked={clearApiKey} onChange={(e) => setClearApiKey(e.target.checked)} />
            清除已保存的 API Key
          </label>
        )}
        {err && <div className="error-text">{err}</div>}
        <footer className="modal-footer">
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button>
        </footer>
      </div>
    </div>
  );
}
