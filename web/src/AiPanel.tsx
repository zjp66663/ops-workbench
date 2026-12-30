import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, type AiConfig, type AiToolCall, type AiChatMessage } from './api';
import { analyzeCommand, isInteractiveCommand } from './aiPolicy';
import { copyText } from './clipboard';

interface ChatMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: AiToolCall[];
  tool_call_id?: string;
  toolCommand?: string;
  time?: string;
}

const nowTime = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

interface Props {
  getContext: () => string;
  execCommand: (command: string, timeoutMs?: number) => Promise<{ output: string; exitCode: number | null; timedOut: boolean }>;
  hostName: string;
  username: string;
}

function parseToolCommand(toolCall: AiToolCall): string {
  try {
    const args = JSON.parse(toolCall.function?.arguments || '{}');
    return typeof args.command === 'string' ? args.command : '';
  } catch {
    return '';
  }
}

function hasToolResult(history: ChatMessage[], toolCallId: string): boolean {
  return history.some((message) => message.role === 'tool' && message.tool_call_id === toolCallId);
}

function toApiMessages(history: ChatMessage[]): AiChatMessage[] {
  return history.map((message) => {
    if (message.role === 'tool') {
      return { role: 'tool' as const, tool_call_id: message.tool_call_id, content: message.content };
    }
    if (message.role === 'assistant') {
      return {
        role: 'assistant' as const,
        content: message.content,
        ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}),
      };
    }
    return { role: 'user' as const, content: message.content };
  });
}

function providerLabel(baseUrl: string): string {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host.includes('deepseek')) return 'DeepSeek';
    if (host.includes('openai')) return 'OpenAI';
    if (host.includes('dashscope') || host.includes('aliyuncs')) return '通义千问';
    if (host.includes('moonshot')) return 'Kimi';
    if (host.includes('siliconflow')) return 'SiliconFlow';
    if (host.includes('localhost') || host.includes('127.0.0.1') || host.includes('ollama')) return '本地模型';
    return host;
  } catch {
    return '自定义';
  }
}

function MarkdownCode({
  lang,
  code,
  canRun,
  runLabel,
  runDisabled,
  riskClass,
  riskLabel,
  onRun,
}: {
  lang: string;
  code: string;
  canRun: boolean;
  runLabel: string;
  runDisabled: boolean;
  riskClass: string;
  riskLabel: string;
  onRun: (command: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ai-code md-code">
      <div className="ai-code-head">
        {canRun && <span className={`ai-risk ${riskClass}`}>{riskLabel}</span>}
        <span className="ai-code-lang">{lang || 'text'}</span>
        <button
          className="btn tiny"
          onClick={() => {
            void copyText(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? '已复制' : '复制'}
        </button>
        {canRun && (
          <button className="btn tiny primary" disabled={runDisabled} onClick={() => onRun(code)}>
            {runLabel}
          </button>
        )}
      </div>
      <pre>{code}</pre>
    </div>
  );
}

function AiMarkdown({
  content,
  canRun,
  fullPermission,
  onRun,
}: {
  content: string;
  canRun: boolean;
  fullPermission: boolean;
  onRun: (command: string) => void;
}) {
  return (
    <div className="ai-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }: any) => {
            const lang = /language-([\w-]+)/.exec(className || '')?.[1] ?? '';
            const text = String(children).replace(/\n$/, '');
            const isBlock = Boolean(className) || text.includes('\n');
            if (!isBlock) return <code className="md-inline-code">{children}</code>;
            const safety = analyzeCommand(text);
            const rawBlocked = safety.risk === 'blocked';
            const runDisabled = !canRun || (rawBlocked && !fullPermission);
            const runLabel = rawBlocked && !fullPermission ? '已阻止' : '运行';
            const riskLabel = rawBlocked && fullPermission ? '破坏性命令' : safety.label;
            return (
              <MarkdownCode
                lang={lang}
                code={text}
                canRun={canRun}
                runLabel={runLabel}
                runDisabled={runDisabled}
                riskClass={safety.risk}
                riskLabel={riskLabel}
                onRun={onRun}
              />
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export function AiPanel({ getContext, execCommand, hostName, username }: Props) {
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [configErr, setConfigErr] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [allowExec, setAllowExec] = useState(true);
  const [fullPermission, setFullPermission] = useState(true);
  const [autoExec, setAutoExec] = useState(true);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoNote, setAutoNote] = useState('');
  const [includeContext, setIncludeContext] = useState(true);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [atBottom, setAtBottom] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef(false);

  useEffect(() => {
    let alive = true;
    api
      .aiConfig()
      .then((cfg) => alive && setConfig(cfg))
      .catch((e: any) => alive && setConfigErr(e?.message ?? String(e)));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onConfigUpdated = (event: Event) => {
      const next = (event as CustomEvent<AiConfig>).detail;
      if (!next) return;
      setConfig(next);
      setConfigErr('');
    };
    window.addEventListener('k8s-console-ai-config-updated', onConfigUpdated);
    return () => window.removeEventListener('k8s-console-ai-config-updated', onConfigUpdated);
  }, []);

  const enabledModels = useMemo(() => (config?.providers ?? []).flatMap((provider) => (
    provider.models
      .filter((model) => model.enabled)
      .map((model) => ({
        key: `${provider.id}:${model.id}`,
        providerId: provider.id,
        modelId: model.id,
        providerName: provider.name,
        modelName: model.name,
        baseUrl: provider.baseUrl,
      }))
  )), [config]);

  useEffect(() => {
    if (!enabledModels.length) {
      setSelectedModelKey('');
      return;
    }
    const activeKey = `${config?.activeProviderId ?? ''}:${config?.activeModelId ?? ''}`;
    if (!enabledModels.some((model) => model.key === selectedModelKey)) {
      setSelectedModelKey(enabledModels.some((model) => model.key === activeKey) ? activeKey : enabledModels[0].key);
    }
  }, [config?.activeProviderId, config?.activeModelId, enabledModels, selectedModelKey]);
  const selectedModel = enabledModels.find((model) => model.key === selectedModelKey);

  useEffect(() => {
    if (scrollRef.current && atBottom) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, busy, atBottom]);

  const authorize = (command: string, safety: ReturnType<typeof analyzeCommand>, mode: { full: boolean; auto: boolean }): string | null => {
    if (mode.full) return 'full';
    if (safety.risk === 'blocked') {
      setErr(`已阻止破坏性命令（${safety.reason ?? safety.label}），未执行。`);
      return null;
    }
    if (mode.auto) return 'auto';
    if (safety.risk === 'danger' || safety.risk === 'write') {
      const reason = safety.reason ? `\n原因：${safety.reason}` : '';
      if (!window.confirm(`AI 建议执行（${safety.label}）：\n\n${command}${reason}\n\n将以 ${username}@${hostName} 的权限执行，确认继续？`)) {
        return null;
      }
    }
    return 'normal';
  };

  const performToolCall = async (history: ChatMessage[], toolCall: AiToolCall, permission: string): Promise<ChatMessage[]> => {
    const command = parseToolCommand(toolCall);
    if (!command) {
      return [...history, { role: 'tool', tool_call_id: toolCall.id, content: '[错误] run_shell 缺少 command 参数。', toolCommand: '', time: nowTime() }];
    }
    const safety = analyzeCommand(command);
    try {
      const res = await execCommand(command, 60_000);
      void api
        .aiAudit({ host: hostName, username, command, risk: safety.risk, approved: true, permission })
        .catch(() => {});
      const content = `$ ${command}\n${res.output || '(无输出)'}\n[exit code: ${res.exitCode ?? '未知'}${res.timedOut ? '，执行超时' : ''}]`;
      return [...history, { role: 'tool', tool_call_id: toolCall.id, content, toolCommand: command, time: nowTime() }];
    } catch (e: any) {
      return [...history, { role: 'tool', tool_call_id: toolCall.id, content: `[执行失败] ${e?.message ?? String(e)}`, toolCommand: command, time: nowTime() }];
    }
  };

  const streamAssistant = async (
    history: ChatMessage[],
    mode: { auto: boolean; full: boolean },
  ): Promise<{ history: ChatMessage[]; assistant: ChatMessage }> => {
    const placeholder: ChatMessage = { role: 'assistant', content: '', time: nowTime() };
    let streamed = '';
    setMessages([...history, placeholder]);
    const reply = await api.aiChatStream(
      {
        messages: toApiMessages(history),
        context: includeContext ? getContext() : '',
        auto: mode.auto,
        full: mode.full,
        providerId: selectedModel?.providerId,
        modelId: selectedModel?.modelId,
      },
      {
        onDelta: (delta) => {
          streamed += delta;
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last && last.role === 'assistant' && !last.tool_calls) next[next.length - 1] = { ...last, content: streamed };
            return next;
          });
        },
      },
    );
    const assistant: ChatMessage = {
      role: 'assistant',
      content: reply.content || streamed,
      time: placeholder.time,
      ...(reply.tool_calls?.length ? { tool_calls: reply.tool_calls } : {}),
    };
    const nextHistory = [...history, assistant];
    setMessages(nextHistory);
    return { history: nextHistory, assistant };
  };

  const runToolLoop = async (initial: ChatMessage[], opts?: { fullOverride?: boolean; autoOverride?: boolean }) => {
    let history = initial;
    const fullNow = opts?.fullOverride ?? fullPermission;
    const autoMode = opts?.autoOverride ?? (fullNow || (allowExec && autoExec));
    const MAX_ROUNDS = fullNow ? 30 : 12;
    let roundsRun = 0;
    abortRef.current = false;
    setAutoRunning(autoMode);
    setBusy(true);
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        if (abortRef.current) break;
        const last = history[history.length - 1];
        if (!last) break;
        if (last.role === 'assistant') {
          const calls = last.tool_calls ?? [];
          if (!calls.length) break;
          if (!autoMode) break;
          const pending = calls.filter((tc) => !hasToolResult(history, tc.id));
          if (!pending.length) continue;
          for (const tc of pending) {
            const command = parseToolCommand(tc);
            const safety = analyzeCommand(command);
            if (!fullNow && safety.risk === 'blocked') {
              setAutoNote(`AI 请求执行被阻止的破坏性命令（${safety.reason ?? safety.label}），已停止自动执行，请人工检查。`);
              return;
            }
            if (!fullNow && isInteractiveCommand(command)) {
              setAutoNote('检测到交互式或长时间运行命令，已停止自动执行，请手动点击「运行」。');
              return;
            }
          }
          setBusy(true);
          for (const tc of pending) {
            if (abortRef.current) break;
            const command = parseToolCommand(tc);
            setAutoNote(`自动执行（第 ${round + 1} 轮）：${command}`);
            history = await performToolCall(history, tc, fullNow ? 'full' : 'auto');
            setMessages(history);
            if (abortRef.current) break;
          }
          if (abortRef.current) break;
          roundsRun = round + 1;
          continue;
        }
        if (last.role === 'tool') {
          if (abortRef.current) break;
          setBusy(true);
          setAutoNote(autoMode ? 'AI 正在分析执行结果…' : '');
          const streamed = await streamAssistant(history, { auto: autoMode, full: fullNow });
          history = streamed.history;
          setBusy(false);
          continue;
        }
        break;
      }
      if (roundsRun >= MAX_ROUNDS && !abortRef.current) {
        const last = history[history.length - 1];
        if (last?.role === 'assistant' && last.tool_calls?.length) {
          setAutoNote(`已达到最大 ${MAX_ROUNDS} 轮自动执行，可继续发消息让 AI 接着排查，或手动处理。`);
        }
      }
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
      setAutoRunning(false);
    }
  };

  const executeToolCall = async (toolCall: AiToolCall) => {
    if (!allowExec) {
      setErr('当前为仅分析模式：请先勾选「允许执行 AI 命令」。');
      return;
    }
    if (hasToolResult(messages, toolCall.id)) return;
    const command = parseToolCommand(toolCall);
    const safety = analyzeCommand(command);
    const permission = authorize(command, safety, { full: fullPermission, auto: false });
    if (!permission) return;
    setErr('');
    setBusy(true);
    try {
      const history = await performToolCall(messages, toolCall, permission);
      setMessages(history);
      const owner = [...history].reverse().find((m) => m.role === 'assistant' && m.tool_calls?.some((tc) => tc.id === toolCall.id));
      const allResolved = owner?.tool_calls?.every((tc) => hasToolResult(history, tc.id)) ?? true;
      setBusy(false);
      if (allResolved) await runToolLoop(history);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  // 兼容不支持 tool_calls 的模型：对 ```bash 代码块提供手动执行
  const executeFence = async (command: string) => {
    if (!allowExec) {
      setErr('当前为仅分析模式：请先勾选「允许执行 AI 命令」。');
      return;
    }
    const safety = analyzeCommand(command);
    const permission = authorize(command, safety, { full: fullPermission, auto: false });
    if (!permission) return;
    setErr('');
    setBusy(true);
    try {
      const res = await execCommand(command, 60_000);
      void api
        .aiAudit({ host: hostName, username, command, risk: safety.risk, approved: true, permission })
        .catch(() => {});
      const text = `$ ${command}\n${res.output || '(无输出)'}\n[exit code: ${res.exitCode ?? '未知'}${res.timedOut ? '，执行超时' : ''}]`;
      setMessages((prev) => [...prev, { role: 'user', content: `【执行结果】\n${text}` }]);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  type AiPermissionMode = 'analyze' | 'manual' | 'auto' | 'full';
  const aiMode: AiPermissionMode = !allowExec ? 'analyze' : fullPermission ? 'full' : autoExec ? 'auto' : 'manual';
  const modeText = aiMode === 'full' ? '完全权限' : aiMode === 'auto' ? '自动排查' : aiMode === 'manual' ? '手动确认' : '仅分析';

  const handleModeChange = (next: AiPermissionMode) => {
    if (next === aiMode) return;
    if (next === 'analyze') {
      setAllowExec(false);
      setFullPermission(false);
      setAutoExec(false);
      setAutoNote('已切换为仅分析模式：AI 只分析，不执行命令。');
      return;
    }
    if (next === 'manual') {
      setAllowExec(true);
      setFullPermission(false);
      setAutoExec(false);
      setAutoNote('已切换为手动确认模式：每条命令需点击运行，写入/高风险命令会二次确认。');
      return;
    }
    if (next === 'auto') {
      setAllowExec(true);
      setFullPermission(false);
      setAutoExec(true);
      setAutoNote('已切换为自主排查模式：AI 会自动执行非破坏性命令并持续修复，最多 12 轮。');
      if (!busy) {
        const last = messages[messages.length - 1];
        if (last?.role === 'assistant' && last.tool_calls?.length) {
          void runToolLoop(messages, { fullOverride: false, autoOverride: true });
        }
      }
      return;
    }
    const ok = window.confirm(
      '完全权限模式：AI 将自动执行它给出的所有命令，包括写操作、重启/停止服务、安装软件以及 rm -rf / 等破坏性命令，不再逐条询问。\n\n仅在你有完整备份或测试环境、且完全信任 AI 时开启。是否开启完全权限？',
    );
    if (!ok) return;
    setAllowExec(true);
    setFullPermission(true);
    setAutoExec(true);
    setAutoNote('已开启完全权限：AI 将自主执行所有命令（最多 30 轮），可随时停止。');
    if (!busy) {
      const last = messages[messages.length - 1];
      if (last?.role === 'assistant' && last.tool_calls?.length) {
        void runToolLoop(messages, { fullOverride: true, autoOverride: true });
      }
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const userMessage: ChatMessage = { role: 'user', content: text, time: nowTime() };
    let history = [...messages, userMessage];
    setMessages(history);
    setInput('');
    setBusy(true);
    setErr('');
    setAutoNote('');
    try {
      const autoNow = allowExec && (autoExec || fullPermission);
      const streamed = await streamAssistant(history, { auto: autoNow, full: fullPermission });
      history = streamed.history;
      setBusy(false);
      if (autoNow && streamed.assistant.tool_calls?.length) await runToolLoop(history);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
      setMessages(history);
    } finally {
      setBusy(false);
    }
  };

  const renderToolCall = (toolCall: AiToolCall) => {
    const command = parseToolCommand(toolCall);
    const safety = analyzeCommand(command);
    const rawBlocked = safety.risk === 'blocked';
    const blocked = rawBlocked && !fullPermission;
    const done = hasToolResult(messages, toolCall.id);
    const riskLabel = rawBlocked && fullPermission ? '破坏性命令' : safety.label;
    return (
      <div className="ai-code" key={toolCall.id}>
        <div className="ai-code-head">
          <span className={`ai-risk ${safety.risk}`} title={safety.reason ?? ''}>{riskLabel}</span>
          {done ? (
            <span className="muted">已执行</span>
          ) : (
            <button
              className="btn tiny primary"
              disabled={!allowExec || blocked || busy}
              title={blocked ? `已阻止：${safety.reason ?? ''}` : !allowExec ? '请先勾选「允许执行 AI 命令」' : fullPermission ? '完全权限：直接执行' : '执行这条命令'}
              onClick={() => void executeToolCall(toolCall)}
            >
              {blocked ? '已阻止' : '运行'}
            </button>
          )}
        </div>
        <pre>{command || toolCall.function.arguments}</pre>
      </div>
    );
  };

  const unconfigured = Boolean(config && !enabledModels.length && (!config.baseUrl || !config.model));

  return (
    <div className="ai-panel">
      <div className="ai-head">
        <span className="ai-title">AI 助手</span>
        {config && !unconfigured && <span className={`ai-mode-pill ${aiMode}`}>{modeText}</span>}
        {(selectedModel?.modelName || config?.model) && (
          <span className="ai-model" title={selectedModel?.modelName || config?.model}>{selectedModel?.modelName || config?.model}</span>
        )}
        <span className="ai-config-hint" title="AI 模型设置位于全局设置中">设置 → AI 助手</span>
      </div>

      {config && !unconfigured && (
        <>
          <div className="ai-controls">
            <label className="ai-mode-label">
              权限
              <select className="ai-mode-select" value={aiMode} onChange={(e) => handleModeChange(e.target.value as AiPermissionMode)}>
                <option value="analyze">仅分析</option>
                <option value="manual">手动确认</option>
                <option value="auto">自动排查</option>
                <option value="full">完全权限</option>
              </select>
            </label>
            <label className="ssh-save-check" title="把当前终端最近输出发送给所配置的 AI 服务作为上下文；关闭后只发送对话文本">
              <input type="checkbox" checked={includeContext} onChange={(e) => setIncludeContext(e.target.checked)} />
              附带终端输出
            </label>
          </div>
          <div className="ai-identity">
            {username}@{hostName} · 命令以该账号权限执行{username === 'root' ? '（root，权限很高，请谨慎）' : ''} · {modeText}
          </div>
        </>
      )}

      {configErr && <div className="ai-error">{configErr}</div>}

      {config && unconfigured ? (
        <div className="ai-empty">
          <div>还没有配置 AI 模型</div>
          <div className="muted">请在“设置 → AI 助手”中填写 OpenAI 兼容的 API 地址、模型名称和 API Key；配置后 AI 可以读取当前终端输出并给出排查建议。</div>
        </div>
      ) : config ? (
        <>
          <div className="ai-messages-wrap">
          <div
            className="ai-messages"
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
            }}
          >
            {!messages.length && (
              <div className="ai-hint muted">
                描述你遇到的问题，AI 会通过 run_shell 工具在当前 SSH 会话中执行命令、读取输出和退出码并继续排查。权限模式可在上方切换：完全权限自动执行所有命令；自动排查自动执行非破坏性命令；手动确认逐条点击；仅分析不执行。
              </div>
            )}
            {messages.map((message, index) => (
              <div className={`ai-msg ${message.role}`} key={index}>
                <div className="ai-role">
                  <span>{message.role === 'user' ? '你' : message.role === 'assistant' ? 'AI' : '执行结果'}</span>
                  {message.time && <span className="ai-time">{message.time}</span>}
                </div>
                {message.role === 'tool' ? (
                  <details className="ai-tool-details" open={message.content.split('\n').length <= 14}>
                    <summary>执行结果（{message.content.split('\n').length} 行）</summary>
                    <pre className="ai-tool-result">{message.content}</pre>
                  </details>
                ) : (
                  <>
                    {message.content && message.role === 'assistant' ? (
                      <AiMarkdown
                        content={message.content}
                        canRun={allowExec && !autoExec && !fullPermission}
                        fullPermission={fullPermission}
                        onRun={(cmd) => void executeFence(cmd)}
                      />
                    ) : message.content ? (
                      <div className="ai-text">{message.content}</div>
                    ) : null}
                    {message.tool_calls?.map((toolCall) => renderToolCall(toolCall))}
                  </>
                )}
              </div>
            ))}
            {busy && <div className="ai-thinking">{autoRunning ? '自动执行中…' : 'AI 正在分析…'}</div>}
          </div>
          {!atBottom && (
            <button
              className="btn tiny primary ai-back-bottom"
              onClick={() => {
                const el = scrollRef.current;
                if (el) el.scrollTop = el.scrollHeight;
                setAtBottom(true);
              }}
            >
              ↓ 回到底部
            </button>
          )}
          </div>
          {autoNote && (
            <div className="ai-note">
              <span>{autoNote}</span>
              {autoRunning && (
                <button
                  className="btn tiny danger"
                  onClick={() => {
                    abortRef.current = true;
                  }}
                >
                  停止自动执行
                </button>
              )}
            </div>
          )}
          {err && <div className="ai-error">{err}</div>}
          <div className="ai-input-row">
            <textarea
              className="ai-input"
              placeholder="例如：nginx 为什么启动失败？（Enter 发送，Shift+Enter 换行）"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button className="btn primary tiny" disabled={busy || !input.trim()} onClick={() => void send()}>
              发送
            </button>
          </div>
          <div className="ai-foot">
            {enabledModels.length > 0 ? (
              <select
                className="ai-model-select"
                value={selectedModelKey}
                onChange={(event) => setSelectedModelKey(event.target.value)}
                title="选择当前聊天使用的模型"
              >
                {enabledModels.map((model) => (
                  <option key={model.key} value={model.key}>{model.providerName} / {model.modelName}</option>
                ))}
              </select>
            ) : (
              <span className="ai-foot-model" title={config.baseUrl}>{providerLabel(config.baseUrl)}: {config.model}</span>
            )}
            <span className="ai-foot-hint">设置 → AI 助手</span>
          </div>
        </>
      ) : (
        <div className="ai-empty muted">{configErr ? 'AI 配置加载失败' : '正在加载 AI 配置…'}</div>
      )}

    </div>
  );
}
