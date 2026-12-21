import { useState } from 'react';
import { promptText } from './PromptDialog';

interface Item {
  name: string;
  cmd: string;
}

export interface QuickCommandContext {
  host?: string;
  username?: string;
  port?: number;
  folder?: string;
}

const BUILTIN: Item[] = [
  { name: '磁盘使用', cmd: 'df -h' },
  { name: '内存使用', cmd: 'free -m' },
  { name: '运行时间 / 负载', cmd: 'uptime' },
  { name: '进程 Top', cmd: 'top -b -n 1 | head -25' },
  { name: 'CPU 占用前 15', cmd: 'ps aux --sort=-%cpu | head -15' },
  { name: '失败的服务', cmd: 'systemctl --failed --no-pager' },
  { name: 'Docker 容器', cmd: "docker ps --format 'table {{.Names}}\\t{{.Image}}\\t{{.Status}}'" },
  { name: '最近错误日志', cmd: 'journalctl -p err -n 50 --no-pager' },
];

const KEY = 'k8s-console-quick-cmds';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function resolveTemplate(command: string, context?: QuickCommandContext): Promise<string | null> {
  const known: Record<string, string> = {
    host: context?.host ?? '',
    username: context?.username ?? '',
    port: context?.port ? String(context.port) : '',
    folder: context?.folder ?? '',
  };
  const unknown = new Set<string>();
  let result = command.replace(/\{\{\s*([a-zA-Z_][\w-]*)\s*\}\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(known, key)) return known[key];
    unknown.add(key);
    return match;
  });
  for (const key of unknown) {
    const value = await promptText({
      title: '填写命令变量',
      label: `请输入 {{${key}}}`,
      placeholder: key,
    });
    if (value === null) return null;
    result = result.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(key)}\\s*\\}\\}`, 'g'), value);
  }
  return result;
}

export function QuickCommands({
  onRun,
  onClose,
  context,
}: {
  onRun: (command: string) => void;
  onClose: () => void;
  context?: QuickCommandContext;
}) {
  const [custom, setCustom] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((x: any) => typeof x === 'string' && x.trim()) : [];
    } catch {
      return [];
    }
  });

  const saveCustom = (next: string[]) => {
    setCustom(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const add = async () => {
    const command = await promptText({
      title: '添加快捷命令',
      label: '命令会在当前终端执行；支持 {{host}} / {{username}} / {{port}} / {{folder}} 变量',
      placeholder: '例如 echo {{username}}@{{host}}',
    });
    if (command) saveCustom([...new Set([...custom, command])]);
  };

  const run = async (command: string) => {
    const resolved = await resolveTemplate(command, context);
    if (resolved === null) return;
    onRun(resolved);
    onClose();
  };

  return (
    <div className="quick-menu" role="menu">
      <div className="quick-menu-title">快捷命令</div>
      {BUILTIN.map((item) => (
        <button
          key={item.cmd}
          className="quick-item"
          title={item.cmd}
          onClick={() => void run(item.cmd)}
        >
          <span>{item.name}</span>
          <code>{item.cmd}</code>
        </button>
      ))}
      {custom.length > 0 && <div className="quick-menu-title">自定义</div>}
      {custom.map((command) => (
        <div className="quick-item custom" key={command}>
          <button
            className="quick-item-run"
            title={command}
            onClick={() => void run(command)}
          >
            {command}
          </button>
          <button className="quick-del" title="删除快捷命令" aria-label="删除快捷命令" onClick={() => saveCustom(custom.filter((c) => c !== command))}>×</button>
        </div>
      ))}
      <div className="quick-menu-foot">
        <div className="quick-menu-hint">变量：{'{{host}}'} {'{{username}}'} {'{{port}}'} {'{{folder}}'}</div>
        <button className="btn tiny primary" onClick={() => void add()}>＋ 添加快捷命令</button>
      </div>
    </div>
  );
}
