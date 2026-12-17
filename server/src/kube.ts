import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import * as k8s from '@kubernetes/client-node';
import YAML from 'yaml';
import { resourceByKind, watchPath, type ResourceDef } from './resources.ts';

export interface ContextInfo {
  name: string;
  cluster: string;
  user: string;
  namespace: string;
}

export interface KubeOptions {
  /** Explicit kubeconfig path; falls back to KUBECONFIG / ~/.kube/config. */
  kubeconfig?: string;
  /** kubeconfig content imported at runtime from the web UI. */
  kubeconfigText?: string;
  /** Initial context name. */
  context?: string;
  /** Demo mode: an in-memory kubeconfig served by the embedded mock cluster. */
  demoConfig?: string;
}

const REQUEST_TIMEOUT_MS = Math.max(1000, Number(process.env.K8S_CONSOLE_REQUEST_TIMEOUT_MS ?? 12000));

function withTimeout<T>(promise: Promise<T>, label: string, ms = REQUEST_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label}超时（${Math.round(ms / 1000)} 秒），请检查集群网络连接`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * 给 KubernetesObjectApi 的每个请求挂上真正的 AbortController 超时。
 * 与 withTimeout 只放弃等待不同，这里会中断底层 HTTP 请求，避免离线时挂起连接。
 */
function makeObjectApi(kc: k8s.KubeConfig): k8s.KubernetesObjectApi {
  class TimeoutObjectApi extends k8s.KubernetesObjectApi {
    constructor(configuration: any) {
      super(configuration);
      this.setDefaultNamespace(kc);
    }

    protected async requestPromise(requestContext: any, type?: any, options?: any): Promise<any> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      requestContext.setSignal(controller.signal);
      try {
        return await super.requestPromise(requestContext, type, options);
      } catch (err) {
        if (controller.signal.aborted) {
          throw new Error(`Kubernetes 请求超时（${Math.round(REQUEST_TIMEOUT_MS / 1000)} 秒），请检查集群网络连接`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return kc.makeApiClient(TimeoutObjectApi as any) as k8s.KubernetesObjectApi;
}

/** A thin, uniform layer over @kubernetes/client-node for the console. */
export class Cluster {
  readonly kc: k8s.KubeConfig;
  private objectApi: k8s.KubernetesObjectApi;
  private _contexts: ContextInfo[];

  constructor(kc: k8s.KubeConfig) {
    this.kc = kc;
    this.objectApi = makeObjectApi(kc);
    this._contexts = kc.getContexts().map((c) => ({
      name: c.name,
      cluster: c.cluster,
      user: c.user,
      namespace: c.namespace ?? 'default',
    }));
  }

  static fromOptions(opts: KubeOptions): Cluster {
    const kc = new k8s.KubeConfig();
    if (opts.demoConfig) {
      kc.loadFromString(opts.demoConfig);
    } else if (opts.kubeconfigText) {
      kc.loadFromString(opts.kubeconfigText);
    } else if (opts.kubeconfig) {
      const file = expandHome(opts.kubeconfig);
      if (!existsSync(file)) throw new Error(`找不到 kubeconfig 文件：${file}`);
      kc.loadFromFile(file);
    } else {
      const envFiles = (process.env.KUBECONFIG ?? '').split(delimiter).filter(Boolean).map(expandHome);
      const hasEnv = envFiles.some((f) => existsSync(f));
      const hasDefault = existsSync(join(homedir(), '.kube', 'config'));
      const inCluster = Boolean(process.env.KUBERNETES_SERVICE_HOST);
      if (!hasEnv && !hasDefault && !inCluster) {
        throw new Error('未找到可用的 kubeconfig（KUBECONFIG、~/.kube/config 或集群内配置均可）。请传入 --kubeconfig，或在页面中连接集群。');
      }
      try {
        kc.loadFromDefault();
      } catch {
        throw new Error('未找到可用的 kubeconfig（KUBECONFIG、~/.kube/config 或集群内配置均可）。请传入 --kubeconfig，或在页面中连接集群。');
      }
    }
    if (!kc.getContexts().length || !kc.getCurrentContext()) {
      throw new Error('kubeconfig 中没有可用的 context，请检查文件内容。');
    }
    if (opts.context) {
      if (!kc.getContexts().some((c) => c.name === opts.context)) throw new Error(`指定的 context 不存在：${opts.context}`);
      kc.setCurrentContext(opts.context);
    }
    return new Cluster(kc);
  }

  get contexts(): ContextInfo[] {
    return this._contexts;
  }

  get currentContext(): string {
    return this.kc.getCurrentContext();
  }

  get server(): string {
    return this.kc.getCurrentCluster()?.server ?? '';
  }

  setContext(name: string): void {
    this.kc.setCurrentContext(name);
    this.objectApi = makeObjectApi(this.kc);
  }

  async list(def: ResourceDef, namespace: string, opts: { labelSelector?: string; fieldSelector?: string } = {}): Promise<any[]> {
    // "*" 表示列出所有命名空间：应省略 namespace，而不是把它当成一个叫 "*" 的命名空间。
    const ns = def.namespaced && namespace && namespace !== '*' ? namespace : undefined;
    const res = await withTimeout(
      this.objectApi.list(
        def.apiVersion,
        def.kind,
        ns,
        undefined,
        undefined,
        undefined,
        opts.fieldSelector,
        opts.labelSelector,
      ),
      `${def.kind} 列表`,
    );
    return res.items ?? [];
  }

  async read(def: ResourceDef, name: string, namespace: string): Promise<any> {
    return withTimeout(
      this.objectApi.read({
        apiVersion: def.apiVersion,
        kind: def.kind,
        metadata: { name, namespace: def.namespaced ? namespace : undefined },
      }),
      `读取 ${def.kind} ${name} `,
    );
  }

  async remove(def: ResourceDef, name: string, namespace: string): Promise<void> {
    await withTimeout(
      this.objectApi.delete(
        { apiVersion: def.apiVersion, kind: def.kind, metadata: { name, namespace: def.namespaced ? namespace : undefined } },
        undefined,
        undefined,
        undefined,
        undefined,
        'Background',
      ),
      `删除 ${def.kind} ${name} `,
    );
  }

  async createFromYaml(yamlText: string, def?: ResourceDef): Promise<{ action: 'created' | 'replaced'; object: any }> {
    const parsed = YAML.parse(yamlText);
    return this.apply(parsed, def);
  }

  /** Apply is read-then-create/replace so a pasted manifest behaves like `kubectl apply -f`. */
  async apply(obj: any, defHint?: ResourceDef, dryRun = false): Promise<{ action: 'created' | 'replaced'; object: any }> {
    if (!obj || typeof obj !== 'object') throw new Error('YAML 清单必须是一个对象。');
    const def = defHint ?? resourceByKind(obj.kind);
    if (!def) throw new Error(`不支持的资源类型 "${obj.kind}"（当前仅支持内置资源）。`);
    if (!obj.metadata?.name) throw new Error('清单缺少 metadata.name。');
    const namespace = obj.metadata.namespace as string | undefined;
    const ns = namespace ?? 'default';

    let existing: any | undefined;
    try {
      existing = await this.read(def, obj.metadata.name, ns);
    } catch (err: any) {
      if (!isNotFound(err)) throw err;
    }

    if (existing) {
      obj.metadata.resourceVersion = existing.metadata?.resourceVersion;
      // 还原备份时保留已分配的服务地址与节点端口，避免不可变字段冲突。
      if (def.kind === 'Service' && obj.spec) {
        if (existing.spec?.clusterIP && !obj.spec.clusterIP) obj.spec.clusterIP = existing.spec.clusterIP;
        if (existing.spec?.clusterIPs && !obj.spec.clusterIPs) obj.spec.clusterIPs = existing.spec.clusterIPs;
        if (existing.spec?.healthCheckNodePort && !obj.spec.healthCheckNodePort) obj.spec.healthCheckNodePort = existing.spec.healthCheckNodePort;
        const existingPorts: any[] = existing.spec?.ports ?? [];
        for (const port of obj.spec.ports ?? []) {
          if (port.nodePort !== undefined) continue;
          const match = existingPorts.find((p: any) => p.port === port.port && (p.protocol ?? 'TCP') === (port.protocol ?? 'TCP'));
          if (match?.nodePort) port.nodePort = match.nodePort;
        }
      }
      const saved = await withTimeout(
        this.objectApi.replace(obj, undefined, dryRun ? 'All' : undefined),
        `更新 ${def.kind} ${obj.metadata.name} `,
      );
      return { action: 'replaced', object: saved };
    }
    const created = await withTimeout(
      this.objectApi.create(obj, undefined, dryRun ? 'All' : undefined),
      `创建 ${def.kind} ${obj.metadata.name} `,
    );
    return { action: 'created', object: created };
  }

  async scale(def: ResourceDef, name: string, namespace: string, replicas: number): Promise<any> {
    const obj = await this.read(def, name, namespace);
    obj.spec = obj.spec ?? {};
    obj.spec.replicas = replicas;
    return withTimeout(this.objectApi.replace(obj), `扩缩容 ${def.kind} ${name} `);
  }

  async restart(def: ResourceDef, name: string, namespace: string): Promise<any> {
    const obj = await this.read(def, name, namespace);
    const template = obj.spec?.template;
    if (!template) throw new Error(`${def.kind} ${name} 没有 Pod 模板。`);
    template.metadata = template.metadata ?? {};
    template.metadata.annotations = template.metadata.annotations ?? {};
    template.metadata.annotations['kubectl.kubernetes.io/restartedAt'] = new Date().toISOString();
    return withTimeout(this.objectApi.replace(obj), `重启 ${def.kind} ${name} `);
  }

  async cordon(name: string, unschedulable: boolean): Promise<any> {
    const obj = await this.read({ apiVersion: 'v1', kind: 'Node', plural: 'nodes', key: 'nodes', namespaced: false, category: 'cluster', label: 'Node' }, name, '');
    obj.spec = obj.spec ?? {};
    obj.spec.unschedulable = unschedulable;
    return withTimeout(this.objectApi.replace(obj), `节点操作 ${name} `);
  }

  watch(
    def: ResourceDef,
    namespace: string,
    onEvent: (phase: string, obj: any) => void,
    onDone: (err?: any) => void,
  ): Promise<AbortController> {
    const path = watchPath(def, def.namespaced ? namespace : undefined);
    const params: Record<string, string> = { allowWatchBookmarks: 'true' };
    if (def.namespaced && namespace && namespace !== '*') params.namespace = namespace;
    return new k8s.Watch(this.kc).watch(path, params, onEvent, onDone as any);
  }

  async logStream(
    namespace: string,
    pod: string,
    container: string,
    stream: NodeJS.WritableStream,
    opts: { follow?: boolean; tailLines?: number; previous?: boolean } = {},
  ): Promise<AbortController> {
    return new k8s.Log(this.kc).log(namespace, pod, container, stream as any, {
      follow: opts.follow,
      tailLines: opts.tailLines,
      previous: opts.previous,
    });
  }

  async exec(
    namespace: string,
    pod: string,
    container: string,
    command: string[],
    stdin: NodeJS.ReadableStream,
    stdout: NodeJS.WritableStream,
    stderr: NodeJS.WritableStream,
    onStatus: (status: any) => void,
  ): Promise<any> {
    return new k8s.Exec(this.kc).exec(namespace, pod, container, command, stdout as any, stderr as any, stdin as any, true, onStatus as any);
  }
}

export function isNotFound(err: any): boolean {
  if (!err) return false;
  const status = err?.code ?? err?.statusCode ?? err?.response?.statusCode ?? err?.body?.code;
  if (status === 404) return true;
  const msg = String(err?.body?.message ?? err?.message ?? '');
  return /not found/i.test(msg);
}

function expandHome(input: string): string {
  if (input.startsWith('~')) return join(homedir(), input.slice(1).replace(/^[\\/]/, ''));
  return input;
}

export function errorMessage(err: any): string {
  const body = err?.body;
  if (body && typeof body === 'object' && body.message) return String(body.message);
  if (typeof body === 'string' && body.trim()) return body.trim();
  return err?.message ?? String(err);
}
