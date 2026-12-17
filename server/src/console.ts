// 启动入口的可复用部分：CLI / SEA exe 和 Electron 桌面版都调用 startConsole()。

import { Cluster } from './kube.ts';
import { ClusterRegistry, defaultStateFile } from './registry.ts';
import { createApp, type App } from './server.ts';
import { DemoCluster } from './demo.ts';
import { defaultWebDir, ensureToken, type AppConfig } from './config.ts';
import { setSecretCrypto, type SecretCrypto } from './ssh.ts';

export interface ConsoleOptions {
  host?: string;
  port?: number;
  demo?: boolean;
  kubeconfig?: string;
  context?: string;
  token?: string;
  readOnly?: boolean;
  stateFile?: string;
  webDir?: string;
  /** Electron 主进程注入的系统安全存储（safeStorage） */
  secretCrypto?: SecretCrypto | null;
}

export interface RunningConsole {
  url: string;
  port: number;
  cfg: AppConfig;
  registry: ClusterRegistry;
  cluster: Cluster | null;
  connectError: string;
  close(): Promise<void>;
}

async function listenWithRetry(app: App, cfg: AppConfig): Promise<number> {
  const maxTries = cfg.portExplicit ? 1 : 20;
  let lastError: any;
  for (let i = 0; i < maxTries; i += 1) {
    const port = cfg.port + i;
    try {
      await new Promise<void>((resolvePromise, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          app.server.removeListener('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          app.server.removeListener('error', onError);
          resolvePromise();
        };
        app.server.once('error', onError);
        app.server.once('listening', onListening);
        app.server.listen(port, cfg.host);
      });
      const address = app.server.address();
      return typeof address === 'object' && address ? address.port : port;
    } catch (err: any) {
      lastError = err;
      if (err?.code !== 'EADDRINUSE') throw err;
    }
  }
  throw lastError ?? new Error('无法找到可用端口。');
}

export async function startConsole(opts: ConsoleOptions = {}): Promise<RunningConsole> {
  setSecretCrypto(opts.secretCrypto ?? null);
  const host = opts.host ?? '127.0.0.1';
  let demo: DemoCluster | undefined;
  let demoConfig: string | undefined;

  if (opts.demo) {
    const started = await DemoCluster.start(0);
    demo = started.demo;
    demoConfig = started.kubeconfig;
  }

  let cluster: Cluster | null = null;
  let connectError = '';
  try {
    cluster = Cluster.fromOptions({ kubeconfig: opts.kubeconfig, context: opts.context, demoConfig });
  } catch (err: any) {
    connectError = err.message ?? String(err);
  }

  const registry = new ClusterRegistry(opts.stateFile ?? defaultStateFile());
  registry.loadFromDisk();
  if (cluster) registry.add(cluster);

  const cfg: AppConfig = {
    host,
    port: opts.port ?? 8088,
    portExplicit: opts.port !== undefined,
    demo: Boolean(opts.demo),
    kubeconfig: opts.kubeconfig,
    context: opts.context,
    token: opts.token,
    readOnly: Boolean(opts.readOnly),
    noOpen: true,
    open: false,
    webDir: opts.webDir ?? defaultWebDir(),
  };
  const token = ensureToken(cfg);
  cfg.token = token;

  const app = createApp(registry, cfg, { demo: cfg.demo });
  const port = await listenWithRetry(app, cfg);
  const publicHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;

  return {
    url: `http://${publicHost}:${port}/`,
    port,
    cfg,
    registry,
    cluster,
    connectError,
    close: async () => {
      await app.close();
      if (demo) await demo.close();
    },
  };
}
