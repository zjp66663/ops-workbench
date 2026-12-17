// An in-memory Kubernetes API server used by `--demo` and by the integration tests.
// It implements just enough of the API surface for the console: discovery, list/read,
// create/replace/delete, pod logs, and watch streams that rebroadcast mutations.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import YAML from 'yaml';
import { RESOURCES } from './resources.ts';

const API_VERSION_PATHS = new Map<string, string>();

function apiPath(apiVersion: string): string {
  return apiVersion === 'v1' ? '/api/v1' : `/apis/${apiVersion}`;
}

for (const def of RESOURCES) {
  API_VERSION_PATHS.set(apiPath(def.apiVersion), def.apiVersion);
}

type WatchSink = { path: string; write: (chunk: string) => void };

export class DemoCluster {
  private store = new Map<string, any>();
  private watchers = new Set<WatchSink>();
  private server: Server | null = null;
  private timer: NodeJS.Timeout | null = null;

  static async start(port = 0): Promise<{ demo: DemoCluster; url: string; kubeconfig: string }> {
    const demo = new DemoCluster();
    demo.seed();
    const url = await demo.listen(port);
    const kubeconfig = [
      'apiVersion: v1',
      'kind: Config',
      'clusters:',
      '- name: demo',
      '  cluster:',
      `    server: "${url}"`,
      '    insecure-skip-tls-verify: true',
      'contexts:',
      '- name: demo',
      '  context:',
      '    cluster: demo',
      '    user: demo',
      '    namespace: default',
      'current-context: demo',
      'users:',
      '- name: demo',
      '  user:',
      '    token: demo-token',
      '',
    ].join('\n');
    return { demo, url, kubeconfig };
  }

  listen(port: number): Promise<string> {
    return new Promise((resolve, reject) => {
      this.server = createServer((req, res) => {
        this.handle(req, res).catch((err) => {
          this.sendStatus(res, 500, 'InternalError', String(err?.message ?? err));
        });
      });
      this.server.on('error', reject);
      this.server.listen(port, '127.0.0.1', () => {
        const addr = this.server!.address();
        resolve(`http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : port}`);
      });
      // Keep the demo cluster fresh: bump a counter so watches and lists show activity.
      this.timer = setInterval(() => this.tick(), 5000);
    });
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    for (const w of this.watchers) w.write('');
    this.watchers.clear();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  // ---------------------------------------------------------------- routing

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://demo');
    const path = decodeURIComponent(url.pathname);

    if (path === '/api') return this.json(res, { kind: 'APIVersions', versions: ['v1'], serverAddressByClientCIDRs: [] });
    if (path === '/apis') return this.json(res, this.apiGroups());
    if (path === '/version') return this.json(res, { major: '1', minor: '34', gitVersion: 'v1.34.2-demo' });

    const discovery = API_VERSION_PATHS.get(path);
    if (discovery) return this.json(res, this.apiResourceList(discovery));

    if (path === '/api/v1/namespaces' || path.startsWith('/api/v1/namespaces/')) {
      // fallthrough handled below with the generic parser
    }

    const parsed = parseResourcePath(path);
    if (!parsed) return this.sendStatus(res, 404, 'NotFound', `unknown path ${path}`);

    const { apiVersion, namespace, plural, name, subresource } = parsed;
    const def = RESOURCES.find((r) => r.apiVersion === apiVersion && r.plural === plural);
    if (!def) return this.sendStatus(res, 404, 'NotFound', `unknown resource ${plural}`);

    if (subresource === 'log' && req.method === 'GET') return this.handleLog(req, res, namespace!, name!);
    if (subresource === 'exec') return this.sendStatus(res, 501, 'NotImplemented', 'exec is not available in demo mode');
    if (subresource) return this.sendStatus(res, 404, 'NotFound', 'unknown subresource');

    if (req.method === 'GET' && !name) {
      if (url.searchParams.get('watch') === 'true') return this.handleWatch(res, path, namespace, plural);
      const items = this.list(def.kind, namespace);
      return this.json(res, { kind: `${def.kind}List`, apiVersion: def.apiVersion, metadata: { resourceVersion: String(Date.now()) }, items });
    }

    if (req.method === 'GET' && name) {
      const obj = this.get(def.kind, namespace, name);
      if (!obj) return this.sendStatus(res, 404, 'NotFound', `${def.kind} "${name}" not found`);
      return this.json(res, obj);
    }

    const body = await readBody(req);
    if (req.method === 'POST') {
      const obj = JSON.parse(body);
      const dryRun = url.searchParams.get('dryRun') === 'All';
      obj.metadata = obj.metadata ?? {};
      obj.metadata.uid = obj.metadata.uid ?? crypto.randomUUID();
      obj.metadata.creationTimestamp = new Date().toISOString();
      obj.metadata.resourceVersion = String(Date.now());
      obj.metadata.namespace = def.namespaced ? namespace : undefined;
      if (dryRun) return this.json(res, obj, 201);
      this.store.set(keyOf(def.kind, obj.metadata.namespace, obj.metadata.name), obj);
      this.broadcast(path, 'ADDED', obj);
      return this.json(res, obj, 201);
    }
    if (req.method === 'PUT') {
      const obj = JSON.parse(body);
      const dryRun = url.searchParams.get('dryRun') === 'All';
      obj.metadata = obj.metadata ?? {};
      obj.metadata.resourceVersion = String(Date.now());
      if (dryRun) return this.json(res, obj);
      this.store.set(keyOf(def.kind, def.namespaced ? namespace : undefined, obj.metadata.name), obj);
      this.broadcast(path, 'MODIFIED', obj);
      return this.json(res, obj);
    }
    if (req.method === 'DELETE') {
      if (!name) return this.sendStatus(res, 400, 'BadRequest', 'a resource name is required');
      const existing = this.get(def.kind, namespace, name);
      if (!existing) return this.sendStatus(res, 404, 'NotFound', `${def.kind} "${name}" not found`);
      this.store.delete(keyOf(def.kind, def.namespaced ? namespace : undefined, name!));
      this.broadcast(path, 'DELETED', existing);
      return this.json(res, { kind: 'Status', apiVersion: 'v1', status: 'Success' });
    }
    return this.sendStatus(res, 405, 'MethodNotAllowed', req.method ?? '');
  }

  private apiGroups() {
    const groups = new Map<string, { name: string; versions: { groupVersion: string; version: string }[] }>();
    for (const def of RESOURCES) {
      if (def.apiVersion === 'v1') continue;
      const [group, version] = def.apiVersion.split('/');
      const entry = groups.get(group) ?? { name: group, versions: [] };
      if (!entry.versions.some((v) => v.version === version)) {
        entry.versions.push({ groupVersion: def.apiVersion, version });
      }
      groups.set(group, entry);
    }
    return {
      kind: 'APIGroupList',
      apiVersion: 'v1',
      groups: [...groups.values()].map((g) => ({
        name: g.name,
        versions: g.versions,
        preferredVersion: g.versions[0],
      })),
    };
  }

  private apiResourceList(apiVersion: string) {
    return {
      kind: 'APIResourceList',
      apiVersion: 'v1',
      groupVersion: apiVersion,
      resources: RESOURCES.filter((d) => d.apiVersion === apiVersion).map((d) => ({
        name: d.plural,
        singularName: d.plural.replace(/s$/, ''),
        namespaced: d.namespaced,
        kind: d.kind,
        verbs: ['create', 'delete', 'get', 'list', 'patch', 'update', 'watch'],
      })),
    };
  }

  private handleWatch(res: ServerResponse, path: string, namespace: string | undefined, plural: string): void {
    const def = RESOURCES.find((r) => r.plural === plural);
    if (!def) {
      this.sendStatus(res, 404, 'NotFound', 'unknown resource');
      return;
    }
    const key = def.namespaced && namespace ? `/namespaces/${namespace}/${plural}` : `/${plural}`;
    res.writeHead(200, { 'content-type': 'application/json', 'transfer-encoding': 'chunked' });
    const sink: WatchSink = {
      path: path,
      write: (chunk: string) => {
        if (!res.writableEnded) res.write(chunk);
      },
    };
    this.watchers.add(sink);
    res.on('close', () => this.watchers.delete(sink));
    // A bookmark keeps the HTTP connection and the reader alive.
    sink.write('');
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) sink.write(`${JSON.stringify({ type: 'BOOKMARK', object: { kind: `${def.kind}`, apiVersion: def.apiVersion, metadata: { resourceVersion: String(Date.now()) } } })}\n`);
    }, 20000);
    res.on('close', () => clearInterval(heartbeat));
  }

  private broadcast(path: string, type: string, obj: any): void {
    const paths = new Set([path]);
    // Namespaced mutations also feed watchers of the all-namespaces list.
    const match = /^(\/api\/v1|\/apis\/[^/]+\/[^/]+)\/namespaces\/[^/]+\/([^/]+)$/.exec(path);
    if (match) paths.add(`${match[1]}/${match[2]}`);
    for (const sink of this.watchers) {
      if (paths.has(sink.path)) sink.write(`${JSON.stringify({ type, object: obj })}\n`);
    }
  }

  private handleLog(req: IncomingMessage, res: ServerResponse, namespace: string, pod: string): void {
    const url = new URL(req.url ?? '/', 'http://demo');
    const follow = url.searchParams.get('follow') === 'true';
    const container = url.searchParams.get('container') ?? 'app';
    const lines = [
      `[demo] ${pod}/${container} started`,
      `[demo] ${pod} connected to postgres.production.svc.cluster.local:5432`,
      `[demo] GET /healthz 200 3ms`,
      `[demo] GET /api/orders 200 41ms`,
      `[demo] POST /api/orders 201 88ms`,
    ];
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.write(lines.map((l) => `${new Date().toISOString()} ${l}\n`).join(''));
    if (!follow) {
      res.end();
      return;
    }
    let i = 0;
    const timer = setInterval(() => {
      if (res.writableEnded) return clearInterval(timer);
      res.write(`${new Date().toISOString()} [demo] GET /api/orders 200 ${20 + ((i * 7) % 60)}ms\n`);
      i += 1;
    }, 2000);
    res.on('close', () => clearInterval(timer));
  }

  // ---------------------------------------------------------------- storage

  private list(kind: string, namespace?: string): any[] {
    const out: any[] = [];
    for (const obj of this.store.values()) {
      if (obj.kind !== kind) continue;
      if (namespace && obj.metadata?.namespace !== namespace) continue;
      out.push(obj);
    }
    return out.sort((a, b) => `${a.metadata?.namespace ?? ''}/${a.metadata?.name}`.localeCompare(`${b.metadata?.namespace ?? ''}/${b.metadata?.name}`));
  }

  private get(kind: string, namespace: string | undefined, name: string): any | undefined {
    return this.store.get(keyOf(kind, namespace, name));
  }

  private tick(): void {
    // Nudge one pod's restart count so the UI visibly updates in demo mode.
    const pods = this.list('Pod');
    const target = pods.find((p) => p.status?.phase === 'Running');
    if (!target) return;
    target.status.containerStatuses = target.status.containerStatuses ?? [];
    const cs = target.status.containerStatuses[0];
    if (cs) cs.restartCount = (cs.restartCount ?? 0) + 1;
    this.broadcast(`/api/v1/namespaces/${target.metadata.namespace}/pods`, 'MODIFIED', target);
  }

  // ---------------------------------------------------------------- helpers

  private json(res: ServerResponse, body: unknown, status = 200): void {
    const data = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) });
    res.end(data);
  }

  private sendStatus(res: ServerResponse, status: number, reason: string, message: string): void {
    this.json(
      res,
      { kind: 'Status', apiVersion: 'v1', status: 'Failure', reason, message, code: status },
      status,
    );
  }

  // ---------------------------------------------------------------- seeding

  private seed(): void {
    const now = Date.now();
    const ts = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
    const meta = (name: string, namespace: string | undefined, hoursAgo: number, extra: Record<string, any> = {}) => ({
      name,
      ...(namespace ? { namespace } : {}),
      uid: crypto.randomUUID(),
      creationTimestamp: ts(hoursAgo),
      resourceVersion: String(now),
      labels: extra.labels ?? {},
      annotations: extra.annotations ?? {},
    });
    const put = (obj: any) => this.store.set(keyOf(obj.kind, obj.metadata?.namespace, obj.metadata.name), obj);

    for (const [name, hours] of [['default', 720], ['kube-system', 720], ['production', 400], ['staging', 200]] as const) {
      put({ apiVersion: 'v1', kind: 'Namespace', metadata: meta(name, undefined, hours), status: { phase: 'Active' } });
    }

    const nodes = [
      ['node-1', '10.0.1.11', '8', '32677880Ki', 'Ready', true, false],
      ['node-2', '10.0.1.12', '16', '65726412Ki', 'Ready', true, false],
      ['node-3', '10.0.1.13', '8', '32677880Ki', 'NotReady', false, false],
    ] as const;
    nodes.forEach(([name, ip, cpu, mem, phase, ready, unschedulable]) =>
      put({
        apiVersion: 'v1',
        kind: 'Node',
        metadata: meta(name, undefined, 500, { labels: { 'kubernetes.io/hostname': name, 'node-role.kubernetes.io/worker': '' } }),
        spec: { unschedulable, podCIDR: '10.244.0.0/24' },
        status: {
          addresses: [{ type: 'InternalIP', address: ip }, { type: 'Hostname', address: name }],
          capacity: { cpu, memory: mem, pods: '110' },
          allocatable: { cpu, memory: mem, pods: '110' },
          conditions: [{ type: 'Ready', status: ready ? 'True' : 'False', reason: ready ? 'KubeletReady' : 'KubeletNotReady' }],
          nodeInfo: { kubeletVersion: 'v1.34.2', osImage: 'Ubuntu 24.04.3 LTS', containerRuntimeVersion: 'containerd://2.1.3' },
        },
      }),
    );

    const deployments: Array<[string, string, number, string, Record<string, string>]> = [
      ['web', 'default', 2, 'ghcr.io/acme/web:1.0.0', { app: 'web' }],
      ['frontend', 'production', 3, 'ghcr.io/acme/frontend:1.8.2', { app: 'frontend' }],
      ['api', 'production', 2, 'ghcr.io/acme/api:2.4.0', { app: 'api' }],
      ['worker', 'production', 1, 'ghcr.io/acme/worker:2.4.0', { app: 'worker' }],
      ['frontend', 'staging', 1, 'ghcr.io/acme/frontend:1.9.0-rc1', { app: 'frontend' }],
      ['fluent-bit', 'kube-system', 3, 'cr.fluentbit.io/fluent/fluent-bit:3.2', { app: 'fluent-bit' }],
    ];
    deployments.forEach(([name, ns, replicas, image, labels]) => {
      put({
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        metadata: meta(name, ns, 120, { labels }),
        spec: {
          replicas,
          selector: { matchLabels: labels },
          strategy: { type: 'RollingUpdate' },
          template: {
            metadata: { labels },
            spec: { containers: [{ name: 'main', image, ports: [{ containerPort: 8080 }], resources: {} }] },
          },
        },
        status: {
          replicas,
          readyReplicas: replicas,
          updatedReplicas: replicas,
          availableReplicas: replicas,
          conditions: [{ type: 'Available', status: 'True' }],
        },
      });
      for (let i = 0; i < replicas; i += 1) {
        const crash = name === 'worker' && i === 0;
        put({
          apiVersion: 'v1',
          kind: 'Pod',
          metadata: meta(`${name}-${String.fromCharCode(97 + i)}${Math.random().toString(16).slice(2, 6)}`, ns, 60, { labels }),
          spec: {
            nodeName: `node-${(i % 2) + 1}`,
            containers: [{ name: 'main', image, ports: [{ containerPort: 8080 }] }],
          },
          status: {
            phase: crash ? 'Running' : 'Running',
            podIP: `10.244.${(i % 2) + 1}.${10 + i}`,
            startTime: ts(59),
            conditions: [{ type: 'Ready', status: crash ? 'False' : 'True' }],
            containerStatuses: [
              {
                name: 'main',
                image,
                ready: !crash,
                restartCount: crash ? 7 : 0,
                state: crash ? { waiting: { reason: 'CrashLoopBackOff', message: 'back-off 5m0s restarting failed container' } } : { running: { startedAt: ts(59) } },
              },
            ],
          },
        });
      }
    });

    put({
      apiVersion: 'apps/v1',
      kind: 'StatefulSet',
      metadata: meta('postgres', 'production', 300, { labels: { app: 'postgres' } }),
      spec: {
        replicas: 1,
        serviceName: 'postgres',
        selector: { matchLabels: { app: 'postgres' } },
        template: { metadata: { labels: { app: 'postgres' } }, spec: { containers: [{ name: 'postgres', image: 'postgres:17.2', ports: [{ containerPort: 5432 }] }] } },
      },
      status: { replicas: 1, readyReplicas: 1 },
    });

    put({
      apiVersion: 'apps/v1',
      kind: 'DaemonSet',
      metadata: meta('node-exporter', 'kube-system', 600, { labels: { app: 'node-exporter' } }),
      spec: { selector: { matchLabels: { app: 'node-exporter' } }, template: { metadata: { labels: { app: 'node-exporter' } }, spec: { containers: [{ name: 'exporter', image: 'prom/node-exporter:v1.8.2' }] } } },
      status: { desiredNumberScheduled: 3, numberReady: 2, numberAvailable: 2 },
    });

    const services: Array<[string, string, string, Array<[number, string, string]>]> = [
      ['web', 'default', '10.96.0.20', [[80, 'http', 'web']]],
      ['frontend', 'production', '10.96.12.34', [[80, 'http', 'frontend']]],
      ['api', 'production', '10.96.12.35', [[8080, 'http', 'api']]],
      ['postgres', 'production', 'None', [[5432, 'postgres', 'postgres']]],
      ['frontend', 'staging', '10.96.21.10', [[80, 'http', 'frontend']]],
    ];
    services.forEach(([name, ns, clusterIP, ports]) =>
      put({
        apiVersion: 'v1',
        kind: 'Service',
        metadata: meta(name, ns, 200, { labels: { app: name } }),
        spec: {
          type: 'ClusterIP',
          clusterIP,
          selector: { app: name },
          ports: ports.map(([port, pname, target]) => ({ port, name: pname, targetPort: target })),
        },
        status: { loadBalancer: {} },
      }),
    );

    put({
      apiVersion: 'networking.k8s.io/v1',
      kind: 'Ingress',
      metadata: meta('frontend', 'production', 180),
      spec: {
        ingressClassName: 'nginx',
        rules: [{ host: 'app.example.com', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'frontend', port: { number: 80 } } } }] } }],
        tls: [{ hosts: ['app.example.com'], secretName: 'app-tls' }],
      },
      status: { loadBalancer: { ingress: [{ ip: '203.0.113.10' }] } },
    });

    put({
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: meta('app-config', 'production', 100),
      data: { 'config.yaml': 'logLevel: info\nfeatureFlags:\n  checkoutV2: true\n', LOG_LEVEL: 'info' },
    });
    put({
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: meta('db-credentials', 'production', 100, { labels: { app: 'postgres' } }),
      type: 'Opaque',
      data: { username: Buffer.from('app').toString('base64'), password: Buffer.from('s3cr3t-demo').toString('base64') },
    });

    put({
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: meta('data-postgres', 'production', 300),
      spec: { accessModes: ['ReadWriteOnce'], storageClassName: 'fast-ssd', resources: { requests: { storage: '20Gi' } }, volumeName: 'pv-data-postgres' },
      status: { phase: 'Bound', capacity: { storage: '20Gi' } },
    });
    put({
      apiVersion: 'v1',
      kind: 'PersistentVolume',
      metadata: meta('pv-data-postgres', undefined, 300),
      spec: { capacity: { storage: '20Gi' }, accessModes: ['ReadWriteOnce'], storageClassName: 'fast-ssd', claimRef: { name: 'data-postgres', namespace: 'production' } },
      status: { phase: 'Bound' },
    });
    put({
      apiVersion: 'storage.k8s.io/v1',
      kind: 'StorageClass',
      metadata: meta('fast-ssd', undefined, 400),
      provisioner: 'ebs.csi.aws.com',
      reclaimPolicy: 'Delete',
      volumeBindingMode: 'WaitForFirstConsumer',
    });

    put({
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: meta('db-migrate', 'production', 30),
      spec: { completions: 1, template: { spec: { restartPolicy: 'Never', containers: [{ name: 'migrate', image: 'ghcr.io/acme/migrate:2.4.0' }] } } },
      status: { succeeded: 1, conditions: [{ type: 'Complete', status: 'True' }] },
    });
    put({
      apiVersion: 'batch/v1',
      kind: 'CronJob',
      metadata: meta('nightly-backup', 'production', 200),
      spec: {
        schedule: '0 2 * * *',
        suspend: false,
        jobTemplate: { spec: { template: { spec: { restartPolicy: 'Never', containers: [{ name: 'backup', image: 'ghcr.io/acme/backup:1.2' }] } } } },
      },
      status: { lastScheduleTime: ts(8) },
    });

    const events: Array<[string, string, string, string, string]> = [
      ['frontend-0', 'production', 'Normal', 'Pulled', 'Container image already present on machine'],
      ['frontend-0', 'production', 'Normal', 'Created', 'Created container main'],
      ['worker-0', 'production', 'Warning', 'BackOff', 'Back-off restarting failed container main'],
      ['node-3', 'kube-system', 'Warning', 'NodeNotReady', 'Node node-3 is not ready'],
      ['db-migrate', 'production', 'Normal', 'Completed', 'Job completed'],
    ];
    events.forEach(([objName, ns, type, reason, message], i) =>
      put({
        apiVersion: 'v1',
        kind: 'Event',
        metadata: meta(`${objName}.${i}`, ns, 1),
        involvedObject: { kind: objName.startsWith('node') ? 'Node' : 'Pod', name: objName, namespace: ns },
        type,
        reason,
        message,
        count: 1,
        firstTimestamp: ts(2),
        lastTimestamp: ts(1),
      }),
    );
  }
}

function keyOf(kind: string, namespace: string | undefined, name: string): string {
  return `${kind}|${namespace ?? ''}|${name}`;
}

function parseResourcePath(path: string): { apiVersion: string; namespace?: string; plural: string; name?: string; subresource?: string } | null {
  const v1 = /^\/api\/v1\/(?:(namespaces)\/([^/]+)\/)?([a-z0-9-]+)(?:\/([^/]+))?(?:\/([a-z]+))?$/.exec(path);
  if (v1) {
    if (v1[1] === 'namespaces' && !v1[3]) {
      // /api/v1/namespaces/{name}
      return { apiVersion: 'v1', plural: 'namespaces', name: v1[2] };
    }
    if (v1[1] === 'namespaces') {
      return { apiVersion: 'v1', namespace: v1[2], plural: v1[3], name: v1[4], subresource: v1[5] };
    }
    return { apiVersion: 'v1', plural: v1[3], name: v1[4], subresource: v1[5] };
  }
  const grouped = /^\/apis\/([^/]+)\/([^/]+)\/(?:(namespaces)\/([^/]+)\/)?([a-z0-9-]+)(?:\/([^/]+))?(?:\/([a-z]+))?$/.exec(path);
  if (grouped) {
    const apiVersion = `${grouped[1]}/${grouped[2]}`;
    if (grouped[3] === 'namespaces') {
      return { apiVersion, namespace: grouped[4], plural: grouped[5], name: grouped[6], subresource: grouped[7] };
    }
    return { apiVersion, plural: grouped[5], name: grouped[6], subresource: grouped[7] };
  }
  return null;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function demoKubeconfigFor(url: string): string {
  return YAML.stringify({
    apiVersion: 'v1',
    kind: 'Config',
    clusters: [{ name: 'demo', cluster: { server: url, 'insecure-skip-tls-verify': true } }],
    contexts: [{ name: 'demo', context: { cluster: 'demo', user: 'demo', namespace: 'default' } }],
    'current-context': 'demo',
    users: [{ name: 'demo', user: { token: 'demo-token' } }],
  });
}
