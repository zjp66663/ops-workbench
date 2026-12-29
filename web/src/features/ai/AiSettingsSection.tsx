import { useEffect, useState } from 'react';
import { api, type AiConfig } from '../../api';

export function AiSettingsSection({ hidden }: { hidden?: boolean }) {
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    api.aiConfig()
      .then((next) => {
        if (!active) return;
        setConfig(next);
        setBaseUrl(next.baseUrl || 'https://api.openai.com/v1');
        setModel(next.model || '');
        setErr('');
      })
      .catch((error: any) => {
        if (active) setErr(error?.message ?? String(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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
    setSaved('');
    try {
      const result = await api.aiSaveConfig({
        baseUrl: url,
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        clearApiKey,
      });
      setConfig(result);
      setApiKey('');
      setClearApiKey(false);
      setSaved('AI 设置已保存');
      window.dispatchEvent(new CustomEvent<AiConfig>('k8s-console-ai-config-updated', { detail: result }));
    } catch (error: any) {
      setErr(error?.message ?? String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="setting-section ai-settings-section" id="settings-ai" hidden={hidden}>
      <h3>AI 助手</h3>
      <div className="setting-hint">
        配置 OpenAI 兼容的 Chat Completions 接口。API Key 使用系统安全存储加密保存，界面不会回显已保存的密钥。
      </div>
      {loading ? (
        <div className="setting-hint">正在读取 AI 配置…</div>
      ) : (
        <div className="form-grid">
          <label className={`form-field form-wide ${fieldErrors.baseUrl ? 'invalid' : ''}`}>
            <span className="connect-label">API 地址（OpenAI 兼容）</span>
            <input
              className="field"
              placeholder="https://api.openai.com/v1 或 https://api.deepseek.com/v1"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
            {fieldErrors.baseUrl && <span className="field-error">{fieldErrors.baseUrl}</span>}
          </label>
          <label className={`form-field form-wide ${fieldErrors.model ? 'invalid' : ''}`}>
            <span className="connect-label">模型名称</span>
            <input
              className="field"
              placeholder="例如 gpt-4o-mini / deepseek-chat / qwen2.5"
              value={model}
              onChange={(event) => setModel(event.target.value)}
            />
            {fieldErrors.model && <span className="field-error">{fieldErrors.model}</span>}
          </label>
          <label className="form-field form-wide">
            <span className="connect-label">API Key{config?.hasApiKey ? '（已保存，留空表示不修改）' : ''}</span>
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              placeholder={config?.hasApiKey ? '已保存（留空不修改）' : '输入 API Key'}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </label>
        </div>
      )}
      {config?.hasApiKey && (
        <label className="ssh-save-check">
          <input type="checkbox" checked={clearApiKey} onChange={(event) => setClearApiKey(event.target.checked)} />
          清除已保存的 API Key
        </label>
      )}
      {err && <div className="setting-hint error-text">{err}</div>}
      <div className="ai-settings-actions">
        {saved && <span className="ai-settings-ok">{saved}</span>}
        <button className="btn primary" disabled={busy || loading} onClick={() => void save()}>
          {busy ? '保存中…' : '保存 AI 设置'}
        </button>
      </div>
    </section>
  );
}
