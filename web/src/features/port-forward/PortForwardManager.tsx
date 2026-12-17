import { useEffect, useMemo, useState } from 'react';
import { api, type PortForwardInfo } from '../../api';
import { copyText } from '../../clipboard';
import { Icon } from '../../icons';
import { createPortForwardRulesStore, type PortForwardRule } from './persistence';

interface Props {
  onClose: () => void;
  defaultNamespace?: string;
  clusterId?: string | null;
}

export function PortForwardManager({ onClose, defaultNamespace = 'default', clusterId }: Props) {
  const [active, setActive] = useState<PortForwardInfo[]>([]);
  const store = useMemo(() => createPortForwardRulesStore(clusterId), [clusterId]);
  const [rules, setRules] = useState<PortForwardRule[]>(() => store.read());
  const [mode, setMode] = useState<'pod' | 'service'>('pod');
  const [namespace, setNamespace] = useState(defaultNamespace || 'default');
  const [name, setName] = useState('');
  const [port, setPort] = useState('80');
  const [localPort, setLocalPort] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);

  const loadActive = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.portForwards();
      setActive(res.items ?? []);
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadActive();
  }, []);

  useEffect(() => {
    store.write(rules);
  }, [rules, store]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const parseForm = (): PortForwardRule | null => {
    const trimmedName = name.trim();
    const ns = namespace.trim() || 'default';
    const remote = Number(port);
    const local = localPort.trim() ? Number(localPort) : undefined;
    if (!trimmedName) {
      setError('请输入 Pod 或 Service 名称。');
      return null;
    }
    if (!Number.isInteger(remote) || remote < 1 || remote > 65535) {
      setError('远程端口必须是 1-65535 的整数。');
      return null;
    }
    if (local !== undefined && (!Number.isInteger(local) || local < 0 || local > 65535)) {
      setError('本地端口必须是 0-65535 的整数，留空表示自动分配。');
      return null;
    }
    return {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      mode,
      namespace: ns,
      name: trimmedName,
      port: remote,
      localPort: local,
    };
  };

  const startRule = async (rule: PortForwardRule) => {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const info = await api.addPortForward({
        namespace: rule.namespace,
        ...(rule.mode === 'pod'
          ? { pod: rule.name, targetPort: rule.port }
          : { service: rule.name, servicePort: rule.port }),
        localPort: rule.localPort,
      });
      setStatus(`已启动：${info.localUrl} → ${rule.namespace}/${rule.name}:${rule.port}`);
      await loadActive();
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveRule = (rule: PortForwardRule) => {
    setRules((prev) => [rule, ...prev.filter((item) => item.id !== rule.id)]);
  };

  const handleSave = (start: boolean) => {
    const rule = parseForm();
    if (!rule) return;
    saveRule(rule);
    setStatus(`规则已保存：${rule.namespace}/${rule.name}:${rule.port}`);
    if (start) void startRule(rule);
  };

  const stopForward = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      await api.removePortForward(id);
      await loadActive();
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeRule = (id: string) => {
    setRules((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal pf-modal" role="dialog" aria-label="端口转发管理">
        <header>
          <h2>端口转发管理</h2>
          <button className="btn tiny" onClick={onClose}>关闭</button>
        </header>
        {error && <div className="banner error-text">{error}</div>}
        {status && <div className="banner ok-text">{status}</div>}

        <section className="pf-section">
          <div className="pf-section-head">
            <h3>运行中的转发</h3>
            <button className="btn tiny" disabled={loading} onClick={() => void loadActive()}>
              <Icon name="refresh" size={13} />刷新
            </button>
          </div>
          {loading && <p className="muted">正在加载…</p>}
          {!loading && !active.length && <p className="muted">当前没有正在运行的端口转发。</p>}
          <div className="pf-list">
            {active.map((item) => (
              <div className="pf-row" key={item.id}>
                <div className="pf-main">
                  <span className="pf-target" title={`${item.namespace}/${item.service ?? item.pod}`}>
                    {item.namespace}/{(item.service ? `svc/${item.service}` : `pod/${item.pod}`)}:{item.targetPort}
                  </span>
                  <span className="pf-url mono-sm">{item.localUrl}</span>
                </div>
                <div className="pf-actions">
                  <button className="btn tiny" onClick={() => void copyText(item.localUrl)}>复制地址</button>
                  <button className="btn tiny" onClick={() => window.open(item.localUrl, '_blank', 'noopener')}>打开</button>
                  <button className="btn tiny danger" disabled={busy} onClick={() => void stopForward(item.id)}>停止</button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="pf-section">
          <h3>新建规则</h3>
          <div className="pf-form">
            <select value={mode} onChange={(event) => setMode(event.target.value as 'pod' | 'service')} title="转发目标类型">
              <option value="pod">Pod</option>
              <option value="service">Service</option>
            </select>
            <input value={namespace} onChange={(event) => setNamespace(event.target.value)} placeholder="命名空间" />
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder={mode === 'pod' ? 'Pod 名称' : 'Service 名称'} />
            <input value={port} onChange={(event) => setPort(event.target.value)} placeholder="远程端口" inputMode="numeric" />
            <input value={localPort} onChange={(event) => setLocalPort(event.target.value)} placeholder="本地端口（留空自动）" inputMode="numeric" />
            <button className="btn tiny" disabled={busy} onClick={() => handleSave(false)}>保存规则</button>
            <button className="btn tiny primary" disabled={busy} onClick={() => handleSave(true)}>保存并启动</button>
          </div>
        </section>

        <section className="pf-section">
          <h3>已保存的规则</h3>
          {!rules.length && <p className="muted">还没有保存的端口转发规则。</p>}
          <div className="pf-list">
            {rules.map((rule) => (
              <div className="pf-row" key={rule.id}>
                <div className="pf-main">
                  <span className="pf-target">
                    {rule.namespace}/{rule.mode}/{rule.name}:{rule.port}
                  </span>
                  <span className="pf-url muted">
                    {rule.localPort ? `本地 ${rule.localPort}` : '本地端口自动分配'}
                  </span>
                </div>
                <div className="pf-actions">
                  <button className="btn tiny primary" disabled={busy} onClick={() => void startRule(rule)}>启动</button>
                  <button className="btn tiny danger" disabled={busy} onClick={() => removeRule(rule.id)}>删除</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
