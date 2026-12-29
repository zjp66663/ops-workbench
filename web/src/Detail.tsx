import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { api, type PortForwardInfo, type ResourceDef } from './api';
import { Icon } from './icons';
import { resolvedTheme, type Settings, type TerminalAppearance } from './settings';
import { copyText, downloadText } from './clipboard';
import { promptText } from './PromptDialog';
import { resolveTerminalTheme, terminalAppearanceFromSettings } from './features/terminal/appearance';
import { TerminalHighlighter } from './features/terminal/highlight';
import {
  age,
  podRestarts,
  podStatus,
  podReady,
  toneOf,
  deploymentImage,
  nodeReady,
  roles,
  nodeCpu,
  nodeMemory,
  nodeInternalIp,
  nodeHostname,
  nodeOs,
  nodeKernel,
  nodeRuntime,
  nodeArch,
  nodePodCapacity,
  nodeTaints,
  keysOf,
} from './columns';

type Tab = 'overview' | 'yaml' | 'events' | 'logs' | 'terminal';

const TAB_LABEL: Record<Tab, string> = {
  overview: '概览',
  yaml: 'YAML',
  events: '事件',
  logs: '日志',
  terminal: '终端',
};

interface Props {
  def: ResourceDef;
  object: any;
  namespace: string;
  readOnly: boolean;
  settings: Settings;
  onClose: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}

export function Detail({ def, object, namespace, readOnly, settings, onClose, onChanged, onError }: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const [busy, setBusy] = useState(false);
  const isPod = def.key === 'pods';
  const tabs: Tab[] = ['overview', 'yaml', 'events', ...(isPod ? (['logs', 'terminal'] as Tab[]) : [])];
  const meta = object.metadata ?? {};

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onChanged(label);
    } catch (err: any) {
      onError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!window.confirm(`确定删除 ${def.kind}「${meta.name}」吗？`)) return;
    void run('已删除', () => api.remove(def.key, meta.name, namespace));
    onClose();
  };

  const scale = async () => {
    const input = await promptText({
      title: `「${meta.name}」的副本数`,
      initialValue: String(object.spec?.replicas ?? 1),
      type: 'number',
      min: 0,
    });
    if (input === null) return;
    const replicas = Number(input);
    if (!Number.isInteger(replicas) || replicas < 0) {
      onError('副本数必须是非负整数。');
      return;
    }
    void run(`已扩缩容到 ${replicas} 副本`, () => api.scale(def.key, meta.name, namespace, replicas));
  };

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-label={`${def.kind} ${meta.name}`}>
        <header className="drawer-head">
          <div>
            <div className="eyebrow">
              {def.kind}
              {meta.namespace ? ` · ${meta.namespace}` : ''}
            </div>
            <h2>{meta.name}</h2>
          </div>
          <div className="drawer-actions">
            {def.scalable && <button className="btn" disabled={readOnly || busy} onClick={scale}><Icon name="scale" size={14} />扩缩容</button>}
            {def.restartable && (
              <button className="btn" disabled={readOnly || busy} onClick={() => void run('已触发滚动重启', () => api.restart(def.key, meta.name, namespace))}>
                <Icon name="restart" size={14} />重启
              </button>
            )}
            {def.key === 'pods' && (
              <button
                className="btn"
                disabled={readOnly || busy}
                onClick={() => {
                  if (!window.confirm(`重启 Pod「${meta.name}」？\n会删除该 Pod，由控制器（如 Deployment）自动重建；独立 Pod 删除后不会自动恢复。`)) return;
                  void run('已触发 Pod 重启（删除重建）', () => api.remove('pods', meta.name, namespace));
                  onClose();
                }}
              >
                <Icon name="restart" size={14} />重启
              </button>
            )}
            {def.key === 'nodes' && (
              <button
                className="btn"
                disabled={readOnly || busy}
                onClick={() => void run(object.spec?.unschedulable ? '已恢复调度' : '已禁止调度', () => api.cordon(meta.name, !object.spec?.unschedulable))}
              >
                <Icon name="nodes" size={14} />{object.spec?.unschedulable ? '恢复调度' : '禁止调度'}
              </button>
            )}
            <button className="btn danger" disabled={readOnly || busy} onClick={remove}><Icon name="trash" size={14} />删除</button>
            <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭"><Icon name="close" size={15} /></button>
          </div>
        </header>

        <nav className="tabs">
          {tabs.map((t) => (
            <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </nav>

        <div className="drawer-body">
          {tab === 'overview' && <Overview def={def} object={object} namespace={namespace} onError={onError} />}
          {tab === 'yaml' && <YamlEditor def={def} object={object} namespace={namespace} readOnly={readOnly} onSaved={onChanged} onError={onError} />}
          {tab === 'events' && <Events def={def} object={object} namespace={namespace} />}
          {tab === 'logs' && <Logs object={object} namespace={namespace} settings={settings} />}
          {tab === 'terminal' && (
            <TerminalView
              object={object}
              namespace={namespace}
              readOnly={readOnly}
              shell={settings.shell || '/bin/sh'}
              theme={resolvedTheme(settings.theme)}
              fontSize={settings.terminalFontSize}
              appearance={terminalAppearanceFromSettings(settings, resolvedTheme(settings.theme))}
            />
          )}
        </div>
      </aside>
    </div>
  );
}

function StatusPill({ text }: { text: string }) {
  return <span className={`pill ${toneOf(text)}`}>{text}</span>;
}

function Overview({ def, object, namespace, onError }: { def: ResourceDef; object: any; namespace: string; onError: (m: string) => void }) {
  const meta = object.metadata ?? {};
  const labels = Object.entries(meta.labels ?? {});
  const annotations = Object.entries(meta.annotations ?? {});
  const statusText =
    def.key === 'pods' ? podStatus(object) : def.key === 'nodes' ? nodeReady(object) : object.status?.phase ?? (object.status?.readyReplicas !== undefined ? `${object.status.readyReplicas}/${object.spec?.replicas ?? 0}` : '');
  const containers: any[] = object.spec?.containers ?? object.spec?.template?.spec?.containers ?? [];

  return (
    <div className="overview">
      <dl className="meta-grid">
        <div>
          <dt>状态</dt>
          <dd>{statusText ? <StatusPill text={statusText} /> : '–'}</dd>
        </div>
        <div>
          <dt>创建时间</dt>
          <dd>{meta.creationTimestamp ? `${new Date(meta.creationTimestamp).toLocaleString()} · ${age(meta.creationTimestamp)}` : '–'}</dd>
        </div>
        <div>
          <dt>UID</dt>
          <dd className="mono-sm">{meta.uid ?? '–'}</dd>
        </div>
        {def.key === 'pods' && (
          <>
            <div>
              <dt>节点</dt>
              <dd>{object.spec?.nodeName ?? '–'}</dd>
            </div>
            <div>
              <dt>Pod IP</dt>
              <dd className="mono-sm">{object.status?.podIP ?? '–'}</dd>
            </div>
            <div>
              <dt>重启次数</dt>
              <dd>{podRestarts(object)}</dd>
            </div>
          </>
        )}
        {def.key === 'nodes' && (
          <>
            <div>
              <dt>角色</dt>
              <dd>{roles(object)}</dd>
            </div>
            <div>
              <dt>内网IP</dt>
              <dd className="mono-sm">{nodeInternalIp(object)}</dd>
            </div>
            <div>
              <dt>主机名</dt>
              <dd className="mono-sm">{nodeHostname(object)}</dd>
            </div>
            <div>
              <dt>CPU</dt>
              <dd>{nodeCpu(object)}</dd>
            </div>
            <div>
              <dt>内存</dt>
              <dd>{nodeMemory(object)}</dd>
            </div>
            <div>
              <dt>Pod 容量</dt>
              <dd>{nodePodCapacity(object)}</dd>
            </div>
            <div>
              <dt>Kubelet</dt>
              <dd className="mono-sm">{object.status?.nodeInfo?.kubeletVersion ?? '–'}</dd>
            </div>
            <div>
              <dt>操作系统</dt>
              <dd>{nodeOs(object)}</dd>
            </div>
            <div>
              <dt>内核</dt>
              <dd className="mono-sm">{nodeKernel(object)}</dd>
            </div>
            <div>
              <dt>容器运行时</dt>
              <dd className="mono-sm">{nodeRuntime(object)}</dd>
            </div>
            <div>
              <dt>架构</dt>
              <dd>{nodeArch(object)}</dd>
            </div>
          </>
        )}
        {(def.key === 'configmaps' || def.key === 'secrets') && (
          <div>
            <dt>数据</dt>
            <dd>{keysOf(object)} 个键</dd>
          </div>
        )}
      </dl>

      {def.key === 'nodes' && Array.isArray(object.status?.conditions) && (
        <section>
          <h3>节点状况</h3>
          <table className="mini">
            <thead>
              <tr>
                <th>类型</th>
                <th>状态</th>
                <th>原因</th>
                <th>最近变化</th>
              </tr>
            </thead>
            <tbody>
              {object.status.conditions.map((c: any) => (
                <tr key={c.type}>
                  <td>{c.type}</td>
                  <td><StatusPill text={c.status === 'True' ? '就绪' : '未就绪'} /></td>
                  <td className="muted">{c.reason ?? '–'}</td>
                  <td className="muted">{c.lastTransitionTime ? age(c.lastTransitionTime) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {def.key === 'nodes' && nodeTaints(object).length > 0 && (
        <section>
          <h3>污点（Taints）</h3>
          <div className="chips">
            {nodeTaints(object).map((t, i) => (
              <span className="chip" key={i}>
                {t.key}
                {t.value ? `=${t.value}` : ''}:{t.effect ?? ''}
              </span>
            ))}
          </div>
        </section>
      )}

      {def.key === 'nodes' && (
        <section>
          <h3>节点上的 Pod</h3>
          <NodePods nodeName={meta.name} />
        </section>
      )}

      {containers.length > 0 && (
        <section>
          <h3>容器</h3>
          <table className="mini">
            <thead>
              <tr>
                <th>名称</th>
                <th>镜像</th>
                <th>就绪</th>
                <th>重启次数</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {containers.map((c: any) => {
                const cs = (object.status?.containerStatuses ?? []).find((s: any) => s.name === c.name);
                const state = cs?.state ? Object.keys(cs.state)[0] : '–';
                const reason = cs?.state?.[state!]?.reason;
                return (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td className="mono-sm muted">{c.image}</td>
                    <td>{cs?.ready ? '是' : '否'}</td>
                    <td>{cs?.restartCount ?? 0}</td>
                    <td className="muted">{state}{reason ? `（${reason}）` : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {def.key === 'services' && Array.isArray(object.spec?.ports) && (
        <section>
          <h3>端口</h3>
          <table className="mini">
            <thead>
              <tr>
                <th>名称</th>
                <th>端口</th>
                <th>目标端口</th>
                <th>协议</th>
              </tr>
            </thead>
            <tbody>
              {object.spec.ports.map((p: any, i: number) => (
                <tr key={i}>
                  <td>{p.name ?? '–'}</td>
                  <td>{p.port}</td>
                  <td>{p.targetPort ?? p.port}</td>
                  <td>{p.protocol ?? 'TCP'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {(def.key === 'configmaps' || def.key === 'secrets') && <DataSection object={object} secret={def.key === 'secrets'} />}

      {(def.key === 'deployments' || def.key === 'statefulsets' || def.key === 'daemonsets') && (
        <section>
          <h3>镜像</h3>
          <p className="mono-sm muted">{deploymentImage(object)}</p>
        </section>
      )}

      <section>
        <h3>标签</h3>
        {labels.length ? (
          <div className="chips">
            {labels.map(([k, v]) => (
              <span className="chip" key={k}>{k}={String(v)}</span>
            ))}
          </div>
        ) : (
          <p className="muted">没有标签。</p>
        )}
      </section>

      {def.key === 'pods' && <PortForwardSection object={object} namespace={namespace} onError={onError} />}
      {def.key === 'services' && <ServicePortForwardSection object={object} namespace={namespace} onError={onError} />}

      {annotations.length > 0 && (
        <section>
          <h3>注解</h3>
          <div className="chips">
            {annotations.map(([k, v]) => (
              <span className="chip" key={k} title={String(v)}>{k}</span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function DataSection({ object, secret }: { object: any; secret: boolean }) {
  const [reveal, setReveal] = useState(false);
  const data: Record<string, string> = object.data ?? {};
  const entries = Object.entries(data);
  return (
    <section>
      <h3>
        数据 {secret && <button className="btn tiny" onClick={() => setReveal((r) => !r)}>{reveal ? '隐藏明文' : '显示明文'}</button>}
      </h3>
      {entries.length === 0 && <p className="muted">没有数据。</p>}
      {entries.map(([k, v]) => {
        let value = v;
        if (secret && !reveal) value = '••••••••';
        else if (secret) {
          try {
            value = atob(v);
          } catch {
            value = v;
          }
        }
        return (
          <div className="data-row" key={k}>
            <div className="data-key">{k}</div>
            <pre className="data-value">{value}</pre>
          </div>
        );
      })}
    </section>
  );
}

function YamlEditor({
  def, object, namespace, readOnly, onSaved, onError,
}: { def: ResourceDef; object: any; namespace: string; readOnly: boolean; onSaved: (m: string) => void; onError: (m: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const name = object.metadata?.name;

  const load = async () => {
    setBusy(true);
    try {
      const yaml = await api.yaml(def.key, name, namespace);
      setText(yaml);
      setDirty(false);
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def.key, name, namespace]);

  const save = async () => {
    setBusy(true);
    try {
      const result = await api.saveYaml(def.key, name, namespace, text);
      setDirty(false);
      onSaved(`YAML ${result.action === 'created' ? '已创建' : '已保存'}`);
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="yaml-pane">
      <div className="pane-toolbar">
        <span className="muted mono-sm">{def.kind}/{name}</span>
        <div className="spacer" />
        <button className="btn tiny" disabled={busy || !text} onClick={() => void copyText(text).then((ok) => (ok ? onSaved('已复制 YAML') : onError('复制失败'))) }>复制</button>
        <button className="btn tiny" onClick={() => void load()} disabled={busy}>重新加载</button>
        <button className="btn tiny primary" onClick={() => void save()} disabled={readOnly || busy || !dirty}>保存</button>
      </div>
      {readOnly && <p className="banner error-text">只读模式：可以查看，保存已禁用。</p>}
      <textarea
        className="yaml-input"
        spellCheck={false}
        value={text}
        readOnly={readOnly}
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
        }}
      />
    </div>
  );
}

function Events({ def, object, namespace }: { def: ResourceDef; object: any; namespace: string }) {
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api
      .events(def.key, object.metadata?.name, namespace)
      .then((r) => alive && setItems(r.items))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [def.key, object.metadata?.name, namespace]);
  if (error) return <p className="error-text">{error}</p>;
  if (!items) return <p className="muted">正在加载事件…</p>;
  if (!items.length) return <p className="muted">该对象暂无事件。</p>;
  return (
    <table className="mini">
      <thead>
        <tr>
          <th>类型</th>
          <th>原因</th>
          <th>消息</th>
          <th>次数</th>
          <th>最近发生</th>
        </tr>
      </thead>
      <tbody>
        {items.map((e, i) => (
          <tr key={i}>
            <td><StatusPill text={e.type ?? 'Normal'} /></td>
            <td>{e.reason}</td>
            <td className="muted">{e.message}</td>
            <td>{e.count ?? 1}</td>
            <td className="muted">{age(e.lastTimestamp ?? e.metadata?.creationTimestamp)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Logs({ object, namespace, settings }: { object: any; namespace: string; settings: Settings }) {
  const containers: string[] = (object.spec?.containers ?? []).map((c: any) => c.name);
  const [container, setContainer] = useState(containers[0] ?? '');
  const [follow, setFollow] = useState(settings.logsFollow);
  const [tail, setTail] = useState(settings.logsTail);
  const [text, setText] = useState('');
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const preRef = useRef<HTMLPreElement>(null);

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
  };

  const start = async () => {
    stop();
    setText('');
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    try {
      const res = await fetch(api.logsUrl(object.metadata.name, namespace, container, follow, tail), { signal: controller.signal });
      if (!res.ok || !res.body) throw new Error(await res.text());
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        setText((prev) => prev + decoder.decode(value, { stream: true }));
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') setText((prev) => prev + `\n[错误] ${err.message}\n`);
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => stop, []);

  useEffect(() => {
    if (preRef.current) preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [text]);

  return (
    <div className="logs-pane">
      <div className="pane-toolbar">
        <select value={container} onChange={(e) => setContainer(e.target.value)}>
          {containers.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> 跟随
        </label>
        <label className="check">
          尾行
          <input className="num" type="number" value={tail} min={10} max={5000} onChange={(e) => setTail(Number(e.target.value))} />
        </label>
        <div className="spacer" />
        <button className="btn tiny" disabled={!text} onClick={() => void copyText(text)}>复制</button>
        <button className="btn tiny" disabled={!text} onClick={() => downloadText(`${object.metadata?.name ?? 'pod'}-${container || 'container'}.log`, text)}>下载</button>
        {running ? <button className="btn tiny danger" onClick={stop}>停止</button> : <button className="btn tiny primary" onClick={() => void start()}>加载日志</button>}
      </div>
      <pre className="log-output" ref={preRef}>{text || '点击「加载日志」开始拉取容器日志。'}</pre>
    </div>
  );
}

function TerminalView({
  object,
  namespace,
  readOnly,
  shell,
  theme,
  fontSize,
  appearance,
}: {
  object: any;
  namespace: string;
  readOnly: boolean;
  shell: string;
  theme: 'dark' | 'light';
  fontSize: number;
  appearance: TerminalAppearance;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const highlighterRef = useRef<TerminalHighlighter | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (readOnly) {
      setError('只读模式：终端已禁用。');
      return;
    }
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      fontSize: appearance.fontSize,
      fontFamily: appearance.fontFamily,
      lineHeight: appearance.lineHeight,
      letterSpacing: appearance.letterSpacing,
      cursorStyle: appearance.cursorStyle,
      cursorBlink: appearance.cursorBlink,
      theme: resolveTerminalTheme(appearance.theme, theme),
      scrollback: appearance.scrollback,
      allowProposedApi: true,
      convertEol: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    fitRef.current = fit;
    termRef.current = term;
    term.open(host);
    fit.fit();
    const terminalTheme = resolveTerminalTheme(appearance.theme, theme);
    const highlighter = new TerminalHighlighter(term);
    highlighterRef.current = highlighter;
    highlighter.update(appearance.highlight, terminalTheme.background ?? '#000000');

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const container = object.spec?.containers?.[0]?.name ?? '';
    const url = `${proto}://${location.host}${api.execUrl(object.metadata.name, namespace, container, shell)}`;
    const ws = new WebSocket(url);
    ws.onopen = () => {
      term.write(`\x1b[90m已连接到 ${object.metadata.name}/${container}\x1b[0m\r\n`);
      fit.fit();
    };
    ws.onmessage = (event) => term.write(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data));
    ws.onerror = () => setError(`终端连接失败：容器可能没有 ${shell}，或当前身份没有 pods/exec 权限。`);
    ws.onclose = () => term.write('\r\n\x1b[90m[已断开]\x1b[0m\r\n');
    const dataDisposable = term.onData((data) => ws.readyState === WebSocket.OPEN && ws.send(data));
    const onResize = () => {
      try {
        fit.fit();
      } catch {
        /* 容器可能被隐藏 */
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      dataDisposable.dispose();
      ws.close();
      highlighter.dispose();
      highlighterRef.current = null;
      term.dispose();
      fitRef.current = null;
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [object.metadata.name, namespace, readOnly, shell, theme]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = appearance.fontSize;
    term.options.fontFamily = appearance.fontFamily;
    term.options.lineHeight = appearance.lineHeight;
    term.options.letterSpacing = appearance.letterSpacing;
    term.options.cursorStyle = appearance.cursorStyle;
    term.options.cursorBlink = appearance.cursorBlink;
    term.options.scrollback = appearance.scrollback;
    highlighterRef.current?.update(
      appearance.highlight,
      resolveTerminalTheme(appearance.theme, theme).background ?? '#000000',
    );
    try {
      fitRef.current?.fit();
    } catch {
      /* ignore */
    }
  }, [
    appearance.fontSize,
    appearance.fontFamily,
    appearance.lineHeight,
    appearance.letterSpacing,
    appearance.cursorStyle,
    appearance.cursorBlink,
    appearance.scrollback,
    appearance.highlight,
    appearance.theme,
    theme,
  ]);

  return (
    <div className="terminal-pane">
      {error && <p className="error-text">{error}</p>}
      <div
        className="terminal-host"
        ref={hostRef}
        style={{ backgroundColor: resolveTerminalTheme(appearance.theme, theme).background }}
      />
    </div>
  );
}

function NodePods({ nodeName }: { nodeName: string }) {
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api
      .list('pods', '*', { fieldSelector: `spec.nodeName=${nodeName}` })
      .then((r) => alive && setItems(r.items))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [nodeName]);
  if (error) return <p className="error-text">{error}</p>;
  if (!items) return <p className="muted">正在加载节点上的 Pod…</p>;
  if (!items.length) return <p className="muted">该节点上没有 Pod。</p>;
  return (
    <>
      <p className="muted">共 {items.length} 个 Pod</p>
      <table className="mini">
        <thead>
          <tr>
            <th>名称</th>
            <th>命名空间</th>
            <th>状态</th>
            <th>就绪</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p) => {
            const state = podStatus(p);
            return (
              <tr key={p.metadata?.uid ?? `${p.metadata?.namespace}/${p.metadata?.name}`}>
                <td>{p.metadata?.name}</td>
                <td className="muted">{p.metadata?.namespace}</td>
                <td><span className={`pill ${toneOf(state)}`}>{state}</span></td>
                <td>{podReady(p)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function PortForwardSection({ object, namespace, onError }: { object: any; namespace: string; onError: (m: string) => void }) {
  const [items, setItems] = useState<PortForwardInfo[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await api.portForwards();
      setItems(res.items.filter((f) => f.namespace === namespace && f.pod === object.metadata?.name && !f.service));
    } catch (err: any) {
      onError(err.message ?? String(err));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namespace, object.metadata?.name]);

  const add = async () => {
    const ports = (object.spec?.containers ?? [])
      .flatMap((c: any) => (c.ports ?? []).map((p: any) => p.containerPort))
      .filter((p: any) => typeof p === 'number' && p > 0);
    const suggested = ports[0] ?? 80;
    const input = await promptText({
      title: `要转发到 ${object.metadata?.name} 的哪个容器端口？`,
      initialValue: String(suggested),
      type: 'number',
      min: 1,
    });
    if (input === null) return;
    const targetPort = Number(input);
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      onError('端口必须是 1-65535 的整数。');
      return;
    }
    setBusy(true);
    try {
      await api.addPortForward({ namespace, pod: object.metadata?.name, targetPort });
      await load();
    } catch (err: any) {
      onError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async (id: string) => {
    try {
      await api.removePortForward(id);
      await load();
    } catch (err: any) {
      onError(err.message ?? String(err));
    }
  };

  return (
    <section>
      <h3>
        端口转发
        <button className="btn tiny" disabled={busy} onClick={() => void add()}>添加转发</button>
      </h3>
      {!items && <p className="muted">正在加载…</p>}
      {items && !items.length && <p className="muted">暂无转发。点击「添加转发」在本机 127.0.0.1 随机端口建立到该 Pod 的隧道。</p>}
      {items?.map((f) => (
        <div className="forward-row" key={f.id}>
          <span className="mono-sm">127.0.0.1:{f.localPort} → {f.pod}:{f.targetPort}</span>
          <button className="btn tiny" onClick={() => window.open(f.localUrl, '_blank')}>打开</button>
          <button className="btn tiny danger" onClick={() => void stop(f.id)}>停止</button>
        </div>
      ))}
    </section>
  );
}

function ServicePortForwardSection({ object, namespace, onError }: { object: any; namespace: string; onError: (m: string) => void }) {
  const [items, setItems] = useState<PortForwardInfo[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await api.portForwards();
      setItems(res.items.filter((f) => f.namespace === namespace && f.service === object.metadata?.name));
    } catch (err: any) {
      onError(err.message ?? String(err));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namespace, object.metadata?.name]);

  const add = async () => {
    const ports = (object.spec?.ports ?? [])
      .map((p: any) => p.port)
      .filter((p: any) => typeof p === 'number' && p > 0);
    const suggested = ports[0] ?? 80;
    const input = await promptText({
      title: `要转发 Service ${object.metadata?.name} 的哪个端口？`,
      initialValue: String(suggested),
      type: 'number',
      min: 1,
    });
    if (input === null) return;
    const servicePort = Number(input);
    if (!Number.isInteger(servicePort) || servicePort < 1 || servicePort > 65535) {
      onError('端口必须是 1-65535 的整数。');
      return;
    }
    setBusy(true);
    try {
      await api.addPortForward({ namespace, service: object.metadata?.name, servicePort });
      await load();
    } catch (err: any) {
      onError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async (id: string) => {
    try {
      await api.removePortForward(id);
      await load();
    } catch (err: any) {
      onError(err.message ?? String(err));
    }
  };

  return (
    <section>
      <h3>
        端口转发
        <button className="btn tiny" disabled={busy} onClick={() => void add()}>添加转发</button>
      </h3>
      {!items && <p className="muted">正在加载…</p>}
      {items && !items.length && <p className="muted">暂无转发。点击「添加转发」会自动选择一个后端 Pod，并在本机 127.0.0.1 随机端口建立隧道。</p>}
      {items?.map((f) => (
        <div className="forward-row" key={f.id}>
          <span className="mono-sm">127.0.0.1:{f.localPort} → {f.service}:{f.targetPort}（Pod {f.pod}）</span>
          <button className="btn tiny" onClick={() => window.open(f.localUrl, '_blank')}>打开</button>
          <button className="btn tiny danger" onClick={() => void stop(f.id)}>停止</button>
        </div>
      ))}
    </section>
  );
}
