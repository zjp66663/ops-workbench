import { spawn } from 'node:child_process';
import { isSea } from 'node:sea';
import { parseConfig } from './config.ts';
import { startConsole } from './console.ts';

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    /* 打不开浏览器时至少终端里会打印地址 */
  }
}

async function main(): Promise<void> {
  const cfg = parseConfig(process.argv);
  const running = await startConsole({
    host: cfg.host,
    port: cfg.port,
    demo: cfg.demo,
    kubeconfig: cfg.kubeconfig,
    context: cfg.context,
    token: cfg.token,
    readOnly: cfg.readOnly,
    webDir: cfg.webDir,
  });

  console.log('\n  K8s 控制台已启动');
  console.log(`  ├─ 地址      ${running.url}`);
  const active = running.registry.active;
  if (active) console.log(`  ├─ 集群      ${active.currentContext}（${active.server}）`);
  else console.log('  ├─ 集群      未连接（打开页面后点击「添加集群」导入 kubeconfig）');
  console.log(`  ├─ 已登记    ${running.registry.list().length} 个集群`);
  if (running.connectError) console.log(`  ├─ 提示      ${running.connectError}`);
  console.log(`  ├─ 模式      ${cfg.demo ? '演示集群' : '真实集群'}${cfg.readOnly ? ' · 只读' : ''}`);
  if (running.cfg.token) console.log(`  └─ 访问令牌  ${running.cfg.token}`);
  else console.log('  └─ 访问令牌  （无，仅本机回环可访问）');
  console.log('');

  let sea = false;
  try {
    sea = isSea();
  } catch {
    sea = false;
  }
  if (!cfg.noOpen && (cfg.open || sea)) {
    openBrowser(running.url);
  }

  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
