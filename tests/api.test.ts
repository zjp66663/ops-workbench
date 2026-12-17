import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import * as ssh2Pkg from 'ssh2';

const SshServer = (((ssh2Pkg as any).default ?? ssh2Pkg).Server) as new (config: any, listener: (client: any) => void) => any;
import { DemoCluster } from '../server/src/demo.ts';
import { Cluster } from '../server/src/kube.ts';
import { createApp, type App } from '../server/src/server.ts';

let demo: DemoCluster;
let cluster: Cluster;
let app: App;
let readonlyApp: App;
let idleApp: App;
let base = '';
let readonlyBase = '';
let idleBase = '';
let demoKubeconfig = '';

before(async () => {
  process.env.K8S_CONSOLE_SSH_FILE = join(mkdtempSync(join(tmpdir(), 'k8s-console-test-')), 'ssh-hosts.json');
  const started = await DemoCluster.start(0);
  demo = started.demo;
  demoKubeconfig = started.kubeconfig;
  cluster = Cluster.fromOptions({ demoConfig: started.kubeconfig });

  const listen = async (instance: App): Promise<number> => {
    await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', () => resolve()));
    const address = instance.server.address();
    return typeof address === 'object' && address ? address.port : 0;
  };

  app = createApp(cluster, { host: '127.0.0.1', port: 0, portExplicit: true, demo: true, readOnly: false, noOpen: true, open: false, webDir: '' }, { demo: true });
  base = `http://127.0.0.1:${await listen(app)}`;

  readonlyApp = createApp(cluster, { host: '127.0.0.1', port: 0, portExplicit: true, demo: true, readOnly: true, noOpen: true, open: false, webDir: '' }, { demo: true });
  readonlyBase = `http://127.0.0.1:${await listen(readonlyApp)}`;

  idleApp = createApp(null, { host: '127.0.0.1', port: 0, portExplicit: true, demo: false, readOnly: false, noOpen: true, open: false, webDir: '' }, { demo: false });
  idleBase = `http://127.0.0.1:${await listen(idleApp)}`;
});

after(async () => {
  await app.close();
  await readonlyApp.close();
  await idleApp.close();
  await demo.close();
  delete process.env.K8S_CONSOLE_SSH_FILE;
});

async function get(path: string): Promise<any> {
  const res = await fetch(base + path);
  assert.equal(res.status, 200, `${path} -> ${res.status}`);
  return res.json();
}

test('health and meta expose the demo context', async () => {
  assert.deepEqual(await get('/api/health'), { ok: true, demo: true, readOnly: false });
  const meta = await get('/api/meta');
  assert.equal(meta.currentContext, 'demo');
  assert.equal(meta.contexts.length, 1);
});

test('catalog and namespaces are served', async () => {
  const catalog = await get('/api/catalog');
  assert.ok(catalog.resources.some((r: any) => r.key === 'pods'));
  const namespaces = await get('/api/namespaces');
  assert.deepEqual(namespaces.namespaces, ['default', 'kube-system', 'production', 'staging']);
});

test('lists pods and deployments from a namespace', async () => {
  const pods = await get('/api/resources/pods?namespace=production');
  assert.ok(pods.items.length >= 5);
  assert.ok(pods.items.every((p: any) => p.metadata.namespace === 'production'));
  const deployments = await get('/api/resources/deployments?namespace=production');
  assert.ok(deployments.items.some((d: any) => d.metadata.name === 'frontend'));
});

test('lists resources across all namespaces with namespace=*', async () => {
  const res = await fetch(`${base}/api/resources/pods?namespace=*`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  const namespaces = new Set(body.items.map((p: any) => p.metadata.namespace));
  assert.ok(namespaces.has('default'));
  assert.ok(namespaces.has('production'));
  assert.ok(body.items.length > 5);
});

test('reads a pod and returns YAML', async () => {
  const pods = await get('/api/resources/pods?namespace=production');
  const name = pods.items[0].metadata.name;
  const single = await get(`/api/resources/pods/${name}?namespace=production`);
  assert.equal(single.object.metadata.name, name);

  const res = await fetch(`${base}/api/resources/pods/${name}/yaml?namespace=production`);
  const yaml = await res.text();
  assert.match(yaml, /kind: Pod/);
  assert.match(yaml, new RegExp(`name: ${name}`));
});

test('saves YAML back through the edit endpoint', async () => {
  const pods = await get('/api/resources/pods?namespace=production');
  const name = pods.items[0].metadata.name;
  const yamlRes = await fetch(`${base}/api/resources/pods/${name}/yaml?namespace=production`);
  const yaml = (await yamlRes.text()).replace('app:', 'edited: true\n    app:');
  const res = await fetch(`${base}/api/resources/pods/${name}/yaml?namespace=production`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ yaml }),
  });
  assert.equal(res.status, 200);
  const single = await get(`/api/resources/pods/${name}?namespace=production`);
  assert.equal(String(single.object.metadata.labels.edited), 'true');
});

test('scales and restarts a deployment', async () => {
  const scale = await fetch(`${base}/api/resources/deployments/frontend/scale?namespace=production`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ replicas: 5 }),
  });
  assert.equal(scale.status, 200);
  const deployment = await get('/api/resources/deployments/frontend?namespace=production');
  assert.equal(deployment.object.spec.replicas, 5);

  const restart = await fetch(`${base}/api/resources/deployments/frontend/restart?namespace=production`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(restart.status, 200);
  const afterRestart = await get('/api/resources/deployments/frontend?namespace=production');
  assert.ok(afterRestart.object.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']);
});

test('applies a manifest then deletes it', async () => {
  const yaml = [
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    '  name: integration-test',
    '  namespace: production',
    'data:',
    '  hello: world',
    '',
  ].join('\n');
  const apply = await fetch(`${base}/api/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ yaml }),
  });
  assert.equal(apply.status, 200);
  const applyBody = (await apply.json()) as any;
  assert.equal(applyBody.action, 'created');

  const read = await get('/api/resources/configmaps/integration-test?namespace=production');
  assert.equal(read.object.data.hello, 'world');

  const del = await fetch(`${base}/api/resources/configmaps/integration-test?namespace=production`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const missing = await fetch(`${base}/api/resources/configmaps/integration-test?namespace=production`);
  assert.equal(missing.status, 404);
});

test('streams pod logs as text', async () => {
  const pods = await get('/api/resources/pods?namespace=production');
  const name = pods.items[0].metadata.name;
  const res = await fetch(`${base}/api/logs?pod=${name}&namespace=production&tailLines=10`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, new RegExp(`\\[demo\\] ${name}`));
});

test('watch stream delivers mutation events', async () => {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/watch?key=configmaps&namespace=default`, { signal: controller.signal });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();

  const apply = await fetch(`${base}/api/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      yaml: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: watch-test\n  namespace: default\ndata:\n  a: b\n',
    }),
  });
  assert.equal(apply.status, 200);

  let received = '';
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    received += decoder.decode(value, { stream: true });
    if (received.includes('watch-test')) break;
  }
  controller.abort();
  assert.match(received, /"phase":"(ADDED|MODIFIED)"/);
  assert.match(received, /watch-test/);
});

test('read-only mode rejects mutations', async () => {
  const res = await fetch(`${readonlyBase}/api/resources/deployments/frontend/scale?namespace=production`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ replicas: 1 }),
  });
  assert.equal(res.status, 403);
});

test('starts unconnected and accepts a kubeconfig import', async () => {
  const meta = (await (await fetch(`${idleBase}/api/meta`)).json()) as any;
  assert.equal(meta.connected, false);
  assert.deepEqual(meta.contexts, []);

  const denied = await fetch(`${idleBase}/api/resources/pods`);
  assert.equal(denied.status, 503);

  const connect = await fetch(`${idleBase}/api/kubeconfig`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: demoKubeconfig }),
  });
  assert.equal(connect.status, 200);
  const result = (await connect.json()) as any;
  assert.equal(result.connected, true);
  assert.equal(result.currentContext, 'demo');
  assert.equal(result.probe.ok, true);
  assert.ok(result.probe.namespaces >= 4);

  const namespaces = (await (await fetch(`${idleBase}/api/namespaces`)).json()) as any;
  assert.ok(namespaces.namespaces.includes('production'));

  const bad = await fetch(`${idleBase}/api/kubeconfig`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'C:/definitely/not/a/kubeconfig' }),
  });
  assert.equal(bad.status, 500);
});

test('manages multiple clusters: add, switch and remove', async () => {
  const second = await DemoCluster.start(0);
  try {
    const before = (await (await fetch(`${base}/api/meta`)).json()) as any;
    assert.equal(before.clusters.length, 1);
    const firstId = before.clusters[0].id;

    const add = await fetch(`${base}/api/kubeconfig`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '第二集群', content: second.kubeconfig }),
    });
    assert.equal(add.status, 200);
    const added = (await add.json()) as any;
    assert.equal(added.clusters.length, 2);
    assert.equal(added.currentContext, 'demo');
    assert.equal(added.probe.ok, true);
    assert.ok(added.clusters.some((c: any) => c.name === '第二集群'));
    const secondId = added.activeClusterId;
    assert.notEqual(secondId, firstId);
    assert.equal(added.clusters.find((c: any) => c.id === secondId).name, '第二集群');

    // 列表接口使用当前激活的集群工作
    const pods = await get('/api/resources/pods?namespace=*');
    assert.ok(pods.items.length > 5);

    const rename = await fetch(`${base}/api/clusters/${secondId}/rename`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '改名后的集群' }),
    });
    assert.equal(rename.status, 200);
    const renamed = (await rename.json()) as any;
    assert.equal(renamed.clusters.find((c: any) => c.id === secondId).name, '改名后的集群');
    assert.equal(renamed.activeClusterId, secondId);

    const emptyName = await fetch(`${base}/api/clusters/${secondId}/rename`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '  ' }),
    });
    assert.equal(emptyName.status, 400);

    const activate = await fetch(`${base}/api/clusters/${firstId}/activate`, { method: 'POST' });
    assert.equal(activate.status, 200);
    assert.equal(((await activate.json()) as any).activeClusterId, firstId);

    const remove = await fetch(`${base}/api/clusters/${secondId}`, { method: 'DELETE' });
    assert.equal(remove.status, 200);
    const after = (await remove.json()) as any;
    assert.equal(after.clusters.length, 1);
    assert.equal(after.activeClusterId, firstId);

    // 重复添加同一集群（相同 server + context）时复用已有条目
    const dup = await fetch(`${base}/api/kubeconfig`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: demoKubeconfig }),
    });
    assert.equal(dup.status, 200);
    assert.equal(((await dup.json()) as any).clusters.length, 1);
  } finally {
    await second.demo.close();
  }
});

test('exposes CRD, metrics and port-forward endpoints', async () => {
  const crds = await get('/api/crds');
  assert.ok(Array.isArray(crds.resources));
  assert.deepEqual(crds.resources, []);

  const metrics = await get('/api/metrics');
  assert.equal(typeof metrics.available, 'boolean');
  assert.equal(metrics.available, false);

  const pf = await get('/api/portforward');
  assert.deepEqual(pf.items, []);

  const badPort = await fetch(`${base}/api/portforward`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespace: 'default', pod: 'x', targetPort: 0 }),
  });
  assert.equal(badPort.status, 400);

  const missing = await fetch(`${base}/api/portforward/nope`, { method: 'DELETE' });
  assert.equal(missing.status, 404);
});

test('resolves service port-forwards and reports access diagnostics', async () => {
  const access = (await get('/api/access')) as any;
  assert.equal(typeof access.context, 'string');
  assert.ok(Array.isArray(access.checks));
  assert.ok(access.checks.some((c: any) => c.name === '列出命名空间' && c.ok === true));

  const add = await fetch(`${base}/api/portforward`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespace: 'default', service: 'web', servicePort: 80 }),
  });
  assert.equal(add.status, 200);
  const info = (await add.json()) as any;
  assert.equal(info.service, 'web');
  assert.equal(info.targetPort, 80);
  assert.ok(String(info.pod).startsWith('web-'));

  const stop = await fetch(`${base}/api/portforward/${info.id}`, { method: 'DELETE' });
  assert.equal(stop.status, 200);

  const bad = await fetch(`${base}/api/portforward`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespace: 'default', service: 'not-exist', servicePort: 80 }),
  });
  assert.equal(bad.status, 404);
});

test('backs up resources and restores them with dry-run and skip modes', async () => {
  const backupRes = await fetch(`${base}/api/backup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespaces: ['default'], includeSecrets: true, includeCustom: false, includeStorage: false, includeSystem: false, format: 'json' }),
  });
  assert.equal(backupRes.status, 200);
  const archive = (await backupRes.json()) as any;
  assert.equal(archive.format, 'k8s-console-backup');
  assert.ok(archive.items.length >= 2);
  assert.ok(archive.items.every((it: any) => it.kind !== 'Pod' && !it.status));
  assert.ok(archive.items.every((it: any) => Boolean(it.kind) && Boolean(it.apiVersion)));
  assert.ok(archive.items.some((it: any) => it.kind === 'Deployment' && it.metadata.name === 'web'));
  assert.ok(archive.items.some((it: any) => it.kind === 'Service' && it.metadata.name === 'web' && !it.spec.clusterIP));

  const yamlRes = await fetch(`${base}/api/backup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespaces: ['default'], includeCustom: false, includeStorage: false, format: 'yaml' }),
  });
  assert.equal(yamlRes.status, 200);
  assert.match(await yamlRes.text(), /^# k8s-console backup/);

  const mkArchive = (name: string) =>
    JSON.stringify({
      format: 'k8s-console-backup',
      version: 1,
      items: [{ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name, namespace: 'default' }, data: { hello: 'world' } }],
    });

  const dry = await fetch(`${base}/api/restore`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: mkArchive('restore-dry'), mode: 'apply', dryRun: true }),
  });
  const dryBody = (await dry.json()) as any;
  assert.equal(dryBody.summary.dryRun, true);
  assert.equal(dryBody.results[0].action, 'created');
  const missing = await fetch(`${base}/api/resources/configmaps/restore-dry?namespace=default`);
  assert.equal(missing.status, 404);

  const real = await fetch(`${base}/api/restore`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: mkArchive('restore-real'), mode: 'apply', dryRun: false }),
  });
  const realBody = (await real.json()) as any;
  assert.equal(realBody.summary.created, 1);
  const read = await get('/api/resources/configmaps/restore-real?namespace=default');
  assert.equal(read.object.data.hello, 'world');

  const skip = await fetch(`${base}/api/restore`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: mkArchive('restore-real'), mode: 'skip', dryRun: false }),
  });
  const skipBody = (await skip.json()) as any;
  assert.equal(skipBody.results[0].action, 'skipped');

  const restoreArchive = await fetch(`${base}/api/restore`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: JSON.stringify(archive), mode: 'skip', dryRun: true }),
  });
  const restoreArchiveBody = (await restoreArchive.json()) as any;
  assert.equal(restoreArchiveBody.summary.failed, 0);

  await fetch(`${base}/api/resources/configmaps/restore-real?namespace=default`, { method: 'DELETE' });
});

test('manages SSH hosts without needing a K8s cluster', async () => {
  const empty = await get('/api/ssh/hosts');
  assert.deepEqual(empty.hosts, []);

  const add = await fetch(`${base}/api/ssh/hosts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mgmt', host: '192.168.11.190', port: 22, username: 'root', auth: 'password', group: '生产' }),
  });
  assert.equal(add.status, 200);
  const created = ((await add.json()) as any).host;
  assert.ok(String(created.id).startsWith('ssh-'));
  assert.equal(created.group, '生产');
  assert.equal(created.fingerprint, undefined);

  const list = await get('/api/ssh/hosts');
  assert.equal(list.hosts.length, 1);
  assert.ok(Array.isArray(list.folders) && list.folders.includes('生产'));
  assert.equal(typeof list.secureStorage, 'boolean');

  const createFolder = await fetch(`${base}/api/ssh/folders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '数据库' }),
  });
  assert.equal(createFolder.status, 200);
  assert.ok(((await createFolder.json()) as any).folders.includes('数据库'));

  const renameFolder = await fetch(`${base}/api/ssh/folders/rename`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ from: '生产', to: '生产环境' }),
  });
  assert.equal(renameFolder.status, 200);
  const afterFolderRename = await get('/api/ssh/hosts');
  assert.equal(afterFolderRename.hosts[0].group, '生产环境');

  const deleteFolder = await fetch(`${base}/api/ssh/folders/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '数据库' }),
  });
  assert.equal(deleteFolder.status, 200);
  assert.ok(!((await deleteFolder.json()) as any).folders.includes('数据库'));

  const missingKey = await fetch(`${base}/api/ssh/hosts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: created.id, name: 'mgmt', host: '192.168.11.190', port: 22, username: 'root', auth: 'key' }),
  });
  assert.equal(missingKey.status, 400);

  const update = await fetch(`${base}/api/ssh/hosts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: created.id, name: 'mgmt-2', host: '192.168.11.190', port: 2222, username: 'admin', auth: 'password' }),
  });
  assert.equal(update.status, 200);
  const updated = ((await update.json()) as any).host;
  assert.equal(updated.name, 'mgmt-2');
  assert.equal(updated.port, 2222);

  const bad = await fetch(`${base}/api/ssh/hosts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '', host: 'x', port: 22, username: 'root', auth: 'password' }),
  });
  assert.equal(bad.status, 400);

  const forget = await fetch(`${base}/api/ssh/hosts/${created.id}/forget-fingerprint`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(forget.status, 200);

  const remove = await fetch(`${base}/api/ssh/hosts/${created.id}`, { method: 'DELETE' });
  assert.equal(remove.status, 200);
  const afterRemove = await get('/api/ssh/hosts');
  assert.deepEqual(afterRemove.hosts, []);
});

test('bridges an interactive SSH session over WebSocket with host key recording', async () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const sshServer = new SshServer({ hostKeys: [privateKey as string] }, (client) => {
    client.on('authentication', (ctx: any) => {
      if (ctx.method === 'password' && ctx.username === 'tester' && ctx.password === 'secret') ctx.accept();
      else ctx.reject();
    });
    client.on('ready', () => {
      client.on('session', (accept: any) => {
        const session = accept();
        let stream: any;
        session.on('pty', (acceptPty: any) => acceptPty?.());
        session.on('shell', (acceptShell: any) => {
          stream = acceptShell();
          stream.write('welcome\r\n');
          stream.on('data', (data: Buffer) => stream.write(data));
        });
        session.on('window-change', (acceptChange: any) => acceptChange?.());
      });
    });
  });
  await new Promise<void>((resolve) => sshServer.listen(0, '127.0.0.1', () => resolve()));
  const sshPort = (sshServer.address() as any).port;
  try {
    const add = await fetch(`${base}/api/ssh/hosts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mock-ssh', host: '127.0.0.1', port: sshPort, username: 'tester', auth: 'password' }),
    });
    assert.equal(add.status, 200);
    const host = ((await add.json()) as any).host;
    const wsBase = base.replace(/^http/, 'ws');

    const run = (password: string) =>
      new Promise<{ type: string; data?: string; message?: string }>((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}/api/ssh/ws?hostId=${host.id}`);
        const timer = setTimeout(() => reject(new Error(`SSH WebSocket timeout (${password})`)), 10_000);
        ws.onmessage = (event) => {
          const message = JSON.parse(String(event.data));
          if (message.type === 'ready') ws.send(JSON.stringify({ type: 'auth', password }));
          else if (message.type === 'connected') ws.send(JSON.stringify({ type: 'input', data: 'ping\n' }));
          else if (message.type === 'data' && String(message.data).includes('ping')) {
            clearTimeout(timer);
            ws.send(JSON.stringify({ type: 'disconnect' }));
            ws.close();
            resolve(message);
          } else if (message.type === 'error') {
            clearTimeout(timer);
            ws.close();
            resolve(message);
          }
        };
        ws.onerror = () => {
          clearTimeout(timer);
          reject(new Error('WebSocket error'));
        };
      });

    const good = await run('secret');
    assert.equal(good.type, 'data');
    assert.ok(String(good.data).includes('ping'));

    const hosts = await get('/api/ssh/hosts');
    const saved = hosts.hosts.find((h: any) => h.id === host.id);
    assert.match(String(saved.fingerprint), /^SHA256:/);

    const bad = await run('wrong');
    assert.equal(bad.type, 'error');
    assert.ok(String(bad.message).length > 0);
  } finally {
    await new Promise<void>((resolve) => sshServer.close(() => resolve()));
  }
});
