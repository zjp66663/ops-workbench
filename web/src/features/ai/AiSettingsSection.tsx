import { useEffect, useState } from 'react';
import { api, type AiConfig, type AiProviderConfig } from '../../api';

interface ProviderDraft extends AiProviderConfig {
  apiKey: string;
  clearApiKey: boolean;
}

interface ModelDraft {
  id: string;
  name: string;
  enabled: boolean;
}

function toDraft(provider: AiProviderConfig): ProviderDraft {
  return {
    ...provider,
    models: provider.models.map((model) => ({ ...model })),
    apiKey: '',
    clearApiKey: false,
  };
}

export function AiSettingsSection({ hidden }: { hidden?: boolean }) {
  const [providers, setProviders] = useState<ProviderDraft[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [activeProviderId, setActiveProviderId] = useState('');
  const [activeModelId, setActiveModelId] = useState('');
  const [secureStorage, setSecureStorage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');

  const applyConfig = (config: AiConfig) => {
    const next = (config.providers ?? []).map(toDraft);
    setProviders(next);
    setSelectedProviderId((current) => (next.some((item) => item.id === current) ? current : next[0]?.id ?? ''));
    setActiveProviderId(config.activeProviderId ?? next.find((item) => item.models.some((model) => model.enabled))?.id ?? '');
    setActiveModelId(config.activeModelId ?? '');
    setSecureStorage(Boolean(config.secureStorage));
  };

  useEffect(() => {
    let active = true;
    api.aiConfig()
      .then((config) => {
        if (!active) return;
        applyConfig(config);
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

  const selectedProvider = providers.find((provider) => provider.id === selectedProviderId) ?? null;

  const updateProvider = (id: string, patch: Partial<ProviderDraft>) => {
    setProviders((prev) => prev.map((provider) => (provider.id === id ? { ...provider, ...patch } : provider)));
    setSaved('');
  };

  const updateModel = (providerId: string, modelId: string, patch: Partial<ModelDraft>) => {
    setProviders((prev) => prev.map((provider) => (
      provider.id === providerId
        ? { ...provider, models: provider.models.map((model) => (model.id === modelId ? { ...model, ...patch } : model)) }
        : provider
    )));
    setSaved('');
  };

  const addProvider = () => {
    const id = `provider-${Date.now()}`;
    const next: ProviderDraft = {
      id,
      name: '新供应商',
      protocol: 'openai-chat-completions',
      baseUrl: 'https://api.openai.com/v1',
      hasApiKey: false,
      apiKey: '',
      clearApiKey: false,
      models: [],
    };
    setProviders((prev) => [...prev, next]);
    setSelectedProviderId(id);
    setSaved('');
  };

  const removeProvider = (id: string) => {
    setProviders((prev) => prev.filter((provider) => provider.id !== id));
    if (selectedProviderId === id) setSelectedProviderId(providers.find((provider) => provider.id !== id)?.id ?? '');
    if (activeProviderId === id) {
      setActiveProviderId('');
      setActiveModelId('');
    }
    setSaved('');
  };

  const addModel = (providerId: string) => {
    const id = `model-${Date.now()}`;
    setProviders((prev) => prev.map((provider) => (
      provider.id === providerId
        ? { ...provider, models: [...provider.models, { id, name: '', enabled: true }] }
        : provider
    )));
    if (!activeProviderId) setActiveProviderId(providerId);
    if (!activeModelId) setActiveModelId(id);
    setSaved('');
  };

  const removeModel = (providerId: string, modelId: string) => {
    setProviders((prev) => prev.map((provider) => (
      provider.id === providerId
        ? { ...provider, models: provider.models.filter((model) => model.id !== modelId) }
        : provider
    )));
    if (activeProviderId === providerId && activeModelId === modelId) {
      setActiveModelId('');
    }
    setSaved('');
  };

  const save = async () => {
    setErr('');
    setSaved('');
    const payload = providers.map((provider) => ({
      id: provider.id,
      name: provider.name.trim(),
      protocol: provider.protocol || 'openai-chat-completions',
      baseUrl: provider.baseUrl.trim(),
      apiKey: provider.apiKey.trim() || undefined,
      clearApiKey: provider.clearApiKey,
      models: provider.models
        .map((model) => ({ id: model.id, name: model.name.trim(), enabled: model.enabled }))
        .filter((model) => model.name),
    }));
    if (!payload.length) {
      setErr('请至少添加一个模型供应商。');
      return;
    }
    for (const provider of payload) {
      if (!provider.baseUrl || !/^https?:\/\//i.test(provider.baseUrl)) {
        setErr(`供应商「${provider.name || '未命名'}」的 API 地址需要以 http:// 或 https:// 开头。`);
        return;
      }
      if (!provider.models.some((model) => model.enabled)) {
        setErr(`供应商「${provider.name || '未命名'}」至少需要一个启用的模型。`);
        return;
      }
    }
    const activeProvider = payload.find((provider) => provider.id === activeProviderId) ?? payload.find((provider) => provider.models.some((model) => model.enabled));
    const activeModel = activeProvider?.models.find((model) => model.id === activeModelId && model.enabled)
      ?? activeProvider?.models.find((model) => model.enabled);
    if (!activeProvider || !activeModel) {
      setErr('请选择一个启用的模型作为当前模型。');
      return;
    }
    setBusy(true);
    try {
      const result = await api.aiSaveConfig({
        providers: payload,
        activeProviderId: activeProvider.id,
        activeModelId: activeModel.id,
      });
      applyConfig(result);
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
        可以添加多个模型供应商和模型，选择当前模型后，AI 面板会使用该模型。API Key 使用系统安全存储加密保存，界面不会回显已保存的密钥。
      </div>
      {loading ? (
        <div className="setting-hint">正在读取 AI 配置…</div>
      ) : (
        <>
          <div className="ai-provider-list">
            {providers.map((provider) => {
              const enabledCount = provider.models.filter((model) => model.enabled).length;
              return (
                <div className={`ai-provider-card ${provider.id === selectedProviderId ? 'selected' : ''}`} key={provider.id}>
                  <button type="button" className="ai-provider-main" onClick={() => setSelectedProviderId(provider.id)}>
                    <b>{provider.name || '未命名供应商'}</b>
                    <small>{provider.baseUrl || '未设置 API 地址'}</small>
                    <span>{provider.models.length} 个模型 / {enabledCount} 个启用</span>
                  </button>
                  <div className="ai-provider-actions">
                    {provider.id === activeProviderId && <span className="pill ok">当前</span>}
                    <button className="btn tiny" type="button" onClick={() => { setActiveProviderId(provider.id); setActiveModelId(''); }}>设为当前</button>
                    <button className="btn tiny danger-text" type="button" onClick={() => removeProvider(provider.id)}>删除</button>
                  </div>
                </div>
              );
            })}
            <button className="btn" type="button" onClick={addProvider}>+ 添加供应商</button>
          </div>
          {selectedProvider && (
            <div className="ai-provider-editor">
              <div className="form-grid">
                <label className="form-field">
                  <span className="connect-label">供应商名称</span>
                  <input className="field" value={selectedProvider.name} onChange={(event) => updateProvider(selectedProvider.id, { name: event.target.value })} placeholder="例如 DeepSeek / 本地模型" />
                </label>
                <label className="form-field">
                  <span className="connect-label">协议</span>
                  <select className="field" value={selectedProvider.protocol} onChange={(event) => updateProvider(selectedProvider.id, { protocol: event.target.value })}>
                    <option value="openai-chat-completions">OpenAI Chat Completions</option>
                  </select>
                </label>
                <label className="form-field form-wide">
                  <span className="connect-label">API 地址</span>
                  <input className="field" value={selectedProvider.baseUrl} onChange={(event) => updateProvider(selectedProvider.id, { baseUrl: event.target.value })} placeholder="https://api.openai.com/v1" />
                </label>
                <label className="form-field form-wide">
                  <span className="connect-label">API Key{selectedProvider.hasApiKey ? '（已保存，留空表示不修改）' : ''}</span>
                  <input
                    className="field"
                    type="password"
                    autoComplete="new-password"
                    value={selectedProvider.apiKey}
                    onChange={(event) => updateProvider(selectedProvider.id, { apiKey: event.target.value })}
                    placeholder={selectedProvider.hasApiKey ? '已保存（留空不修改）' : '输入 API Key'}
                  />
                </label>
              </div>
              {selectedProvider.hasApiKey && (
                <label className="ssh-save-check">
                  <input type="checkbox" checked={selectedProvider.clearApiKey} onChange={(event) => updateProvider(selectedProvider.id, { clearApiKey: event.target.checked })} />
                  清除已保存的 API Key
                </label>
              )}
              <div className="ai-model-head">
                <b>模型</b>
                <span className="muted">{selectedProvider.models.length} 个 / {selectedProvider.models.filter((model) => model.enabled).length} 个启用</span>
              </div>
              <div className="ai-model-list">
                {selectedProvider.models.map((model) => (
                  <div className="ai-model-row" key={model.id}>
                    <input
                      type="radio"
                      name="ai-active-model"
                      checked={activeProviderId === selectedProvider.id && activeModelId === model.id}
                      disabled={!model.enabled}
                      onChange={() => { setActiveProviderId(selectedProvider.id); setActiveModelId(model.id); }}
                      title="设为当前模型"
                    />
                    <input
                      className="field"
                      value={model.name}
                      onChange={(event) => updateModel(selectedProvider.id, model.id, { name: event.target.value })}
                      placeholder="模型名称，例如 deepseek-chat"
                    />
                    <label className="ssh-save-check">
                      <input type="checkbox" checked={model.enabled} onChange={(event) => updateModel(selectedProvider.id, model.id, { enabled: event.target.checked })} />
                      启用
                    </label>
                    <button className="btn tiny danger-text" type="button" onClick={() => removeModel(selectedProvider.id, model.id)}>移除</button>
                  </div>
                ))}
                <button className="btn tiny" type="button" onClick={() => addModel(selectedProvider.id)}>+ 添加模型</button>
              </div>
              <div className="setting-hint">
                聊天、连接测试和模型列表会使用该供应商的 API 地址和密钥；当前模型会用于 AI 面板。
              </div>
            </div>
          )}
        </>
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
