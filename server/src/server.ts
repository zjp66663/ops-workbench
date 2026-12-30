import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createServer as createNetServer, type Server as NetServer, type Socket } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { PortForward } from '@kubernetes/client-node';
import YAML from 'yaml';
import { ensureToken, type AppConfig } from './config.ts';
import { Cluster, errorMessage, isNotFound } from './kube.ts';
import { resourceByKey, resourceByKind, RESOURCES, type ResourceDef } from './resources.ts';
import { EMBEDDED_WEB } from './web-assets.ts';
import { ClusterRegistry } from './registry.ts';
import { buildBackup, crdDefs, restoreBackup, type BackupOptions } from './backup.ts';
import {
  canStoreSecrets,
  createSshFolder,
  exportSshConfig,
  deleteSshFolder,
  forgetSshFingerprint,
  handleSshWebSocket,
  listSshFolders,
  listSshKeyFiles,
  listSshHosts,
  removeSshHost,
  renameSshFolder,
  touchSshHost,
  testSshHostConnection,
  importSshConfig,
  importOpenSshConfig,
  upsertSshHost,
} from './ssh.ts';
import { aiChat, aiChatStream, appendAiAudit, publicAiConfig, setAiConfig } from './ai.ts';
import { listLocal, localRoots, mkdirLocal, readLocalFile, removeLocal, renameLocal, writeLocalFile } from './localfs.ts';
import { handleLocalTerminalWebSocket } from './localterminal.ts';
import { handleTelnetWebSocket } from './telnet.ts';
import { handleSerialWebSocket, listSerialPorts } from './serial.ts';
import { handleVncWebSocket } from './vnc.ts';
import { handleSshTunnelWebSocket } from './sshtunnel.ts';
import {
  clearConnectionSecret,
  getConnectionSecret,
  hasConnectionSecret,
  setConnectionSecret,
} from './connectionSecrets.ts';
import {
  cancelKvmConvertJob,
  getKvmConvertJob,
  getKvmVmDetail,
  listKvmVms,
  runKvmAction,
  runKvmSnapshotAction,
  setKvmAutostart,
  startKvmDiskConvert,
  updateKvmConfig,
} from './kvm.ts';
import { handleKvmVncWebSocket } from './kvmvnc.ts';
import { getLocalSearchStatus, searchLocalIndex, startLocalSearchIndex } from './localSearch.ts';
import { checkForUpdate } from './update.ts';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function decodeHelmRelease(encoded: string): string {
  const first = Buffer.from(encoded, 'base64');
  const asText = first.toString('utf8').trim();
  const candidates: Buffer[] = [];
  if (/^[A-Za-z0-9+/=\s]+$/.test(asText) && asText.length > 8) {
    candidates.push(Buffer.from(asText, 'base64'));
  }
  candidates.push(first);
  for (const candidate of candidates) {
    try {
      return gunzipSync(candidate).toString('utf8');
    } catch {
      /* maybe uncompressed */
    }
    try {
      const decoded = candidate.toString('utf8');
      JSON.parse(decoded);
      return decoded;
    } catch {
      /* continue */
    }
  }
  return first.toString('utf8');
}

const NODE_METRICS_DEF: ResourceDef = {
  key: '__node-metrics',
  label: 'NodeMetrics',
  apiVersion: 'metrics.k8s.io/v1beta1',
  kind: 'NodeMetrics',
  plural: 'nodes',
  namespaced: false,
  category: 'cluster',
};
const POD_METRICS_DEF: ResourceDef = {
  key: '__pod-metrics',
  label: 'PodMetrics',
  apiVersion: 'metrics.k8s.io/v1beta1',
  kind: 'PodMetrics',
  plural: 'pods',
  namespaced: true,
  category: 'workloads',
};

interface ActiveForward {
  id: string;
  namespace: string;
  pod: string;
  targetPort: number;
  localPort: number;
  service?: string;
  server: NetServer;
  sockets: Set<Socket>;
}
const forwards = new Map<string, ActiveForward>();

export interface App {
  server: Server;
  close(): Promise<void>;
}

export function createApp(initial: Cluster | null | ClusterRegistry, cfg: AppConfig, mode: { demo: boolean; token?: string }): App {
  const token = ensureToken(cfg);
  const authRequired = Boolean(token);
  const registry = initial instanceof ClusterRegistry ? initial : new ClusterRegistry();
  if (initial instanceof Cluster) registry.add(initial);

  const authorized = (req: IncomingMessage, url: URL): boolean => {
    if (!authRequired) return true;
    const header = req.headers.authorization ?? '';
    if (header === `Bearer ${token}`) return true;
    return url.searchParams.get('token') === token;
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://console');
    if (url.pathname.startsWith('/api/')) {
      if (!authorized(req, url)) {
        sendJson(res, 401, { error: '未授权：请携带 Authorization: Bearer <token> 或 ?token=<token> 访问。' });
        return;
      }
      handleApi(registry, cfg, mode, req, res, url).catch((err: any) => {
        if (res.headersSent) {
          res.end();
          return;
        }
        const status = err instanceof HttpError ? err.status : isNotFound(err) ? 404 : 500;
        sendJson(res, status, { error: errorMessage(err) });
      });
      return;
    }
    serveStatic(res, cfg.webDir, url.pathname);
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://console');
    if (
      url.pathname !== '/api/exec' &&
      url.pathname !== '/api/ssh/ws' &&
      url.pathname !== '/api/local-terminal/ws' &&
      url.pathname !== '/api/telnet/ws' &&
      url.pathname !== '/api/serial/ws' &&
      url.pathname !== '/api/vnc/ws' &&
      url.pathname !== '/api/ssh-tunnel/ws' &&
      url.pathname !== '/api/kvm/vnc/ws'
    ) {
      socket.destroy();
      return;
    }
    if (!authorized(req, url)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (url.pathname === '/api/ssh/ws') handleSshWebSocket(ws, url.searchParams.get('hostId') ?? '');
      else if (url.pathname === '/api/local-terminal/ws') handleLocalTerminalWebSocket(ws);
      else if (url.pathname === '/api/telnet/ws') {
        const host = url.searchParams.get('host') ?? '';
        const port = Number(url.searchParams.get('port')) || 23;
        if (!host) ws.close(1008, '缺少 host');
        else handleTelnetWebSocket(ws, host, port);
      } else if (url.pathname === '/api/serial/ws') handleSerialWebSocket(ws, url);
      else if (url.pathname === '/api/vnc/ws') {
        const host = url.searchParams.get('host') ?? '';
        const port = Number(url.searchParams.get('port')) || 5900;
        if (!host) ws.close(1008, '缺少 host');
        else handleVncWebSocket(ws, host, port);
      } else if (url.pathname === '/api/ssh-tunnel/ws') handleSshTunnelWebSocket(ws);
      else if (url.pathname === '/api/kvm/vnc/ws') {
        const hostId = url.searchParams.get('hostId') ?? '';
        const name = url.searchParams.get('name') ?? '';
        if (!hostId || !name) ws.close(1008, '缺少 hostId 或虚拟机名称');
        else void handleKvmVncWebSocket(ws, hostId, name);
      }
      else void handleExec(registry, cfg, ws, url);
    });
  });

  return {
    server,
    close: () =>
      new Promise((res) => {
        for (const forward of forwards.values()) {
          try {
            forward.server.close();
          } catch {
            /* ignore */
          }
          for (const socket of forward.sockets) {
            try {
              socket.destroy();
            } catch {
              /* ignore */
            }
          }
        }
        forwards.clear();
        wss.close();
        server.close(() => res());
      }),
  };
}

// ------------------------------------------------------------------ API

async function handleApi(
  registry: ClusterRegistry,
  cfg: AppConfig,
  mode: { demo: boolean },
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method ?? 'GET';
  const q = url.searchParams;

  const writable = () => {
    if (cfg.readOnly) throw new HttpError(403, '当前为只读模式，已拒绝写操作。');
  };

  if (method === 'GET' && path === '/api/health') {
    return sendJson(res, 200, { ok: true, demo: mode.demo, readOnly: cfg.readOnly });
  }

  if (method === 'GET' && path === '/api/meta') {
    return sendJson(res, 200, metaPayload(registry, cfg, mode));
  }

  if (method === 'POST' && path === '/api/kubeconfig') {
    const body = await readJson(req);
    const content = typeof body?.content === 'string' && body.content.trim() ? body.content : undefined;
    const file = typeof body?.path === 'string' && body.path.trim() ? body.path.trim() : undefined;
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
    if (!content && !file) throw new HttpError(400, '请填写 kubeconfig 文件路径，或选择/粘贴 kubeconfig 内容。');
    const next = Cluster.fromOptions({ kubeconfigText: content, kubeconfig: file });
    const existing = registry.findExisting(next.server, next.currentContext);
    if (existing) registry.activate(existing.id);
    else registry.add(next, { name, path: file });
    mode.demo = false;
    const active = registry.active!;
    let probe: { ok: boolean; namespaces?: number; error?: string };
    try {
      const items = await active.list(resourceByKey('namespaces')!, '');
      probe = { ok: true, namespaces: items.length };
    } catch (err) {
      probe = { ok: false, error: errorMessage(err) };
    }
    return sendJson(res, 200, { ...metaPayload(registry, cfg, mode), probe, clusterId: registry.activeEntryId });
  }

  if (method === 'GET' && path === '/api/catalog') {
    return sendJson(res, 200, { resources: RESOURCES });
  }

  if (path === '/api/sftp/local/roots' && method === 'GET') {
    return sendJson(res, 200, { roots: localRoots() });
  }
  if (path === '/api/sftp/local/list' && method === 'GET') {
    try {
      return sendJson(res, 200, await listLocal(q.get('path') ?? ''));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  if (path === '/api/sftp/local/read' && method === 'GET') {
    try {
      return sendJson(res, 200, await readLocalFile(q.get('path') ?? ''));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  if (path === '/api/sftp/local/write' && method === 'POST') {
    writable();
    const body = await readJson(req);
    try {
      return sendJson(res, 200, await writeLocalFile(String(body?.path ?? ''), String(body?.data ?? '')));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  if (path === '/api/sftp/local/mkdir' && method === 'POST') {
    writable();
    const body = await readJson(req);
    try {
      return sendJson(res, 200, await mkdirLocal(String(body?.path ?? '')));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  if (path === '/api/sftp/local/rename' && method === 'POST') {
    writable();
    const body = await readJson(req);
    try {
      return sendJson(res, 200, await renameLocal(String(body?.from ?? ''), String(body?.to ?? '')));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  if (path === '/api/sftp/local/remove' && method === 'POST') {
    writable();
    const body = await readJson(req);
    try {
      return sendJson(res, 200, await removeLocal(String(body?.path ?? '')));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }

  if (path === '/api/ssh/hosts') {
    if (method === 'GET') return sendJson(res, 200, { hosts: listSshHosts(), folders: listSshFolders(), secureStorage: canStoreSecrets() });
    if (method === 'POST') {
      const body = await readJson(req);
      try {
        const host = upsertSshHost(body);
        return sendJson(res, 200, { host });
      } catch (err) {
        throw new HttpError(400, errorMessage(err));
      }
    }
  }

  if (path === '/api/ssh/test' && method === 'POST') {
    const body = await readJson(req);
    const hostId = String(body?.hostId ?? '').trim();
    if (!hostId) return sendJson(res, 400, { error: '缺少 hostId。' });
    return sendJson(res, 200, await testSshHostConnection(hostId));
  }

  if (path === '/api/ssh/keys' && method === 'GET') {
    return sendJson(res, 200, { keys: listSshKeyFiles() });
  }

  if (path === '/api/ssh/config/export' && method === 'POST') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, exportSshConfig(String(body?.password ?? '')));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }

  if (path === '/api/ssh/config/import' && method === 'POST') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, importSshConfig(String(body?.password ?? ''), body?.envelope));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }

  if (path === '/api/ssh/config/import-openssh' && method === 'POST') {
    try {
      return sendJson(res, 200, importOpenSshConfig());
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }

  if (path === '/api/connection-secret') {
    const id = (q.get('id') ?? '').trim();
    if (method === 'GET') {
      if (!id) return sendJson(res, 400, { error: '缺少连接 ID。' });
      return sendJson(res, 200, {
        id,
        available: canStoreSecrets(),
        hasSecret: hasConnectionSecret(id),
        value: getConnectionSecret(id),
      });
    }
    if (method === 'POST') {
      const body = await readJson(req);
      const targetId = String(body?.id ?? '').trim();
      if (!targetId) return sendJson(res, 400, { error: '缺少连接 ID。' });
      if (!canStoreSecrets()) return sendJson(res, 400, { error: '当前运行环境不支持安全保存密码，请使用桌面版。' });
      const value = typeof body?.value === 'string' ? body.value : '';
      if (!value) {
        clearConnectionSecret(targetId);
        return sendJson(res, 200, { id: targetId, available: true, hasSecret: false, value: null });
      }
      setConnectionSecret(targetId, value);
      return sendJson(res, 200, { id: targetId, available: true, hasSecret: true, value: null });
    }
  }
  if (path === '/api/ssh/folders' && method === 'POST') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, { folders: createSshFolder(String(body?.name ?? '')) });
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  if (path === '/api/ssh/folders/rename' && method === 'POST') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, { folders: renameSshFolder(String(body?.from ?? ''), String(body?.to ?? '')) });
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
    if (path === '/api/ssh/folders/delete' && method === 'POST') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, { folders: deleteSshFolder(String(body?.name ?? '')) });
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
      }
    }
    if (path === '/api/serial/ports' && method === 'GET') {
      return sendJson(res, 200, { ports: await listSerialPorts() });
    }
    if (path === '/api/ai/config') {
    if (method === 'GET') return sendJson(res, 200, publicAiConfig());
    if (method === 'POST') {
      const body = await readJson(req);
      try {
        return sendJson(res, 200, setAiConfig(body));
      } catch (err) {
        throw new HttpError(400, errorMessage(err));
      }
    }
  }
  if (path === '/api/ai/chat' && method === 'POST') {
    const body = await readJson(req);
    if (body?.stream === true) {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      let closed = false;
      res.on('close', () => {
        closed = true;
      });
      const sendEvent = (event: any) => {
        if (closed) return;
        try {
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        } catch {
          /* ignore */
        }
      };
      try {
        await aiChatStream(body, sendEvent);
      } catch (err) {
        sendEvent({ type: 'error', message: errorMessage(err) });
      }
      try {
        res.end();
      } catch {
        /* ignore */
      }
      return;
    }
    try {
      return sendJson(res, 200, await aiChat(body));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  if (path === '/api/ai/audit' && method === 'POST') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, appendAiAudit(body));
    } catch (err) {
      throw new HttpError(400, errorMessage(err));
    }
  }
  const sshHostRoute = /^\/api\/ssh\/hosts\/([^/]+)(?:\/(forget-fingerprint|touch))?$/.exec(path);
  if (sshHostRoute) {
    const id = decodeURIComponent(sshHostRoute[1]);
    if (sshHostRoute[2] === 'forget-fingerprint' && method === 'POST') {
      if (!forgetSshFingerprint(id)) throw new HttpError(404, `SSH 主机不存在：${id}`);
      return sendJson(res, 200, { ok: true });
    }
    if (sshHostRoute[2] === 'touch' && method === 'POST') {
      const host = touchSshHost(id);
      if (!host) throw new HttpError(404, `SSH 主机不存在：${id}`);
      return sendJson(res, 200, { host });
    }
    if (!sshHostRoute[2] && method === 'DELETE') {
      if (!removeSshHost(id)) throw new HttpError(404, `SSH 主机不存在：${id}`);
      return sendJson(res, 200, { deleted: id });
    }
    throw new HttpError(405, '不支持的请求方法。');
  }

  const clusterRoute = /^\/api\/clusters\/([^/]+)(?:\/(activate|rename))?$/.exec(path);
  if (clusterRoute) {
    const id = decodeURIComponent(clusterRoute[1]);
    if (clusterRoute[2] === 'activate' && method === 'POST') {
      if (!registry.activate(id)) throw new HttpError(404, `集群不存在：${id}`);
      return sendJson(res, 200, metaPayload(registry, cfg, mode));
    }
    if ((clusterRoute[2] === 'rename' && method === 'POST') || (!clusterRoute[2] && method === 'PATCH')) {
      const body = await readJson(req);
      const name = String(body?.name ?? '').trim();
      if (!name) throw new HttpError(400, '集群名称不能为空。');
      if (!registry.rename(id, name)) throw new HttpError(404, `集群不存在：${id}`);
      return sendJson(res, 200, metaPayload(registry, cfg, mode));
    }
    if (!clusterRoute[2] && method === 'DELETE') {
      if (!registry.remove(id)) throw new HttpError(404, `集群不存在：${id}`);
      return sendJson(res, 200, metaPayload(registry, cfg, mode));
    }
    throw new HttpError(405, '不支持的请求方法。');
  }

  const cluster = requireCluster(registry);

  if (method === 'GET' && path === '/api/crds') {
    return sendJson(res, 200, { resources: await crdDefs(cluster) });
  }

  if (method === 'GET' && path === '/api/metrics') {
    try {
      const [nodes, pods] = await Promise.all([cluster.list(NODE_METRICS_DEF, ''), cluster.list(POD_METRICS_DEF, '')]);
      return sendJson(res, 200, { available: true, nodes, pods });
    } catch (err) {
      return sendJson(res, 200, { available: false, error: errorMessage(err), nodes: [], pods: [] });
    }
  }

  if (method === 'GET' && path === '/api/helm/releases') {
    const secretsDef = resourceByKey('secrets');
    if (!secretsDef) return sendJson(res, 200, { items: [] });
    try {
      const secrets = await cluster.list(secretsDef, '*', { labelSelector: 'owner=helm' });
      const items: any[] = [];
      for (const secret of secrets) {
        const encoded = secret?.data?.release;
        if (typeof encoded !== 'string' || !encoded) continue;
        try {
          const text = decodeHelmRelease(encoded);
          const release = JSON.parse(text);
          const chartMeta = release?.chart?.metadata ?? {};
          const info = release?.info ?? {};
          items.push({
            name: release?.name ?? secret.metadata?.name ?? '',
            namespace: secret.metadata?.namespace ?? release?.namespace ?? '',
            version: Number(release?.version ?? 0),
            status: info.status ?? 'unknown',
            chart: chartMeta.name ?? '',
            chartVersion: chartMeta.version ?? '',
            appVersion: chartMeta.appVersion ?? '',
            updated: info.last_deployed ?? secret.metadata?.creationTimestamp ?? '',
            description: info.description ?? '',
          });
        } catch {
          /* 忽略无法解码的 release secret */
        }
      }
      items.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
      return sendJson(res, 200, { items });
    } catch (err) {
      return sendJson(res, 200, { items: [], error: errorMessage(err) });
    }
  }

  if (method === 'GET' && path === '/api/kvm/vms') {
    const hostId = q.get('hostId') ?? '';
    if (!hostId) throw new HttpError(400, '缺少 SSH 主机 ID。');
    return sendJson(res, 200, { vms: await listKvmVms(hostId) });
  }

  if (method === 'GET' && path === '/api/kvm/vm') {
    const hostId = q.get('hostId') ?? '';
    const name = q.get('name') ?? '';
    if (!hostId || !name) throw new HttpError(400, '缺少 SSH 主机 ID 或虚拟机名称。');
    return sendJson(res, 200, await getKvmVmDetail(hostId, name));
  }

    if (method === 'POST' && path === '/api/kvm/action') {
    writable();
    const body = await readJson(req);
    const hostId = String(body?.hostId ?? '');
    const name = String(body?.name ?? '');
    const action = String(body?.action ?? '');
    if (!hostId || !name || !action) throw new HttpError(400, '缺少 hostId、虚拟机名称或操作类型。');
      return sendJson(res, 200, { message: await runKvmAction(hostId, name, action) });
    }

    if (method === 'POST' && path === '/api/kvm/snapshot') {
      writable();
      const body = await readJson(req);
      const hostId = String(body?.hostId ?? '');
      const name = String(body?.name ?? '');
      const action = String(body?.action ?? '');
      const snapshot = String(body?.snapshot ?? '');
      if (!hostId || !name || !snapshot || !['create', 'revert', 'delete'].includes(action)) {
        throw new HttpError(400, '缺少 hostId、虚拟机名称、快照名称或操作类型。');
      }
      const message = await runKvmSnapshotAction(
        hostId,
        name,
        action as 'create' | 'revert' | 'delete',
        snapshot,
        String(body?.description ?? ''),
      );
      return sendJson(res, 200, { message });
    }

  if (method === 'POST' && path === '/api/kvm/autostart') {
    writable();
    const body = await readJson(req);
    const hostId = String(body?.hostId ?? '');
    const name = String(body?.name ?? '');
    if (!hostId || !name) throw new HttpError(400, '缺少 hostId 或虚拟机名称。');
    return sendJson(res, 200, { message: await setKvmAutostart(hostId, name, Boolean(body?.autostart)) });
  }

  if (method === 'POST' && path === '/api/kvm/config') {
    writable();
    const body = await readJson(req);
    const hostId = String(body?.hostId ?? '');
    const name = String(body?.name ?? '');
    if (!hostId || !name) throw new HttpError(400, '缺少 hostId 或虚拟机名称。');
    const update: { vcpus?: number; memoryKb?: number } = {};
    if (body?.vcpus !== undefined) update.vcpus = Number(body.vcpus);
    if (body?.memoryKb !== undefined) update.memoryKb = Number(body.memoryKb);
    return sendJson(res, 200, { message: await updateKvmConfig(hostId, name, update) });
  }

  if (method === 'POST' && path === '/api/kvm/disk-convert') {
    writable();
    const body = await readJson(req);
    const hostId = String(body?.hostId ?? '');
    const name = String(body?.name ?? '');
    const disk = String(body?.disk ?? '');
    const targetFormat = String(body?.targetFormat ?? '');
    if (!hostId || !disk || !targetFormat) {
      throw new HttpError(400, '缺少 hostId、磁盘路径或目标格式。');
    }
    const job = await startKvmDiskConvert(hostId, name || undefined, disk, targetFormat, String(body?.targetPath ?? ''));
    return sendJson(res, 200, job);
  }

  if (method === 'GET' && path === '/api/kvm/disk-convert/job') {
    const job = getKvmConvertJob(q.get('id') ?? '');
    if (!job) throw new HttpError(404, '磁盘转换任务不存在。');
    return sendJson(res, 200, job);
  }

  if (method === 'POST' && path === '/api/kvm/disk-convert/cancel') {
    writable();
    const body = await readJson(req);
    const job = cancelKvmConvertJob(String(body?.id ?? ''));
    if (!job) throw new HttpError(404, '磁盘转换任务不存在。');
    return sendJson(res, 200, job);
  }

  if (method === 'GET' && path === '/api/local-search/status') {
    return sendJson(res, 200, await getLocalSearchStatus());
  }

  if (method === 'POST' && path === '/api/local-search/start') {
    return sendJson(res, 200, await startLocalSearchIndex());
  }

  if (method === 'GET' && path === '/api/local-search') {
    const query = q.get('q') ?? '';
    const limit = Number(q.get('limit')) || 100;
    const pathFilter = q.get('path') ?? '';
    return sendJson(res, 200, await searchLocalIndex(query, limit, pathFilter));
  }

  if (method === 'GET' && path === '/api/update/check') {
    try {
      return sendJson(res, 200, await checkForUpdate(q.get('force') === '1'));
    } catch (err: any) {
      throw new HttpError(502, errorMessage(err));
    }
  }

  if (method === 'GET' && path === '/api/security/scan') {
    const findings: any[] = [];
    const add = (
      severity: 'high' | 'medium' | 'low' | 'info',
      resourceKind: string,
      namespace: string,
      name: string,
      message: string,
      recommendation: string,
    ) => {
      findings.push({ id: `finding-${findings.length + 1}`, severity, resourceKind, namespace, name, message, recommendation });
    };
    const inspectPodSpec = (kind: string, namespace: string, name: string, spec: any) => {
      if (!spec) return;
      if (spec.hostNetwork) add('high', kind, namespace, name, '启用了 hostNetwork', '如非必要请关闭 hostNetwork');
      if (spec.hostPID) add('high', kind, namespace, name, '启用了 hostPID', '如非必要请关闭 hostPID');
      for (const volume of spec.volumes ?? []) {
        if (volume?.hostPath) {
          add('high', kind, namespace, name, `挂载了 hostPath：${volume.hostPath.path ?? ''}`, '限制 hostPath 使用或改为更安全的卷');
        }
      }
      const containers = [...(spec.containers ?? []), ...(spec.initContainers ?? [])];
      for (const container of containers) {
        const containerName = container?.name ?? 'container';
        const security = container?.securityContext ?? {};
        if (security.privileged) add('high', kind, namespace, name, `容器 ${containerName} 启用了 privileged`, '移除 privileged: true');
        if (security.allowPrivilegeEscalation === true) {
          add('medium', kind, namespace, name, `容器 ${containerName} 允许提权`, '设置 allowPrivilegeEscalation: false');
        }
        if (security.runAsUser === 0) {
          add('medium', kind, namespace, name, `容器 ${containerName} 以 root 用户运行`, '使用非 root 用户运行');
        }
        const image = String(container?.image ?? '');
        if (image && (!image.includes(':') || image.endsWith(':latest')) && !image.includes('@sha256:')) {
          add('low', kind, namespace, name, `容器 ${containerName} 使用 latest 或未固定 tag 镜像`, '使用明确版本 tag 或 digest');
        }
        const limits = container?.resources?.limits ?? {};
        if (!limits.cpu || !limits.memory) {
          add('low', kind, namespace, name, `容器 ${containerName} 缺少 CPU/内存 limits`, '设置 resources.limits');
        }
      }
    };
    const safeList = async (key: string): Promise<any[]> => {
      const definition = resourceByKey(key);
      if (!definition) return [];
      try {
        return await cluster.list(definition, '*');
      } catch {
        return [];
      }
    };
    const [pods, deployments, services] = await Promise.all([
      safeList('pods'),
      safeList('deployments'),
      safeList('services'),
    ]);
    for (const pod of pods) {
      inspectPodSpec('Pod', pod.metadata?.namespace ?? '', pod.metadata?.name ?? '', pod.spec);
    }
    for (const deployment of deployments) {
      inspectPodSpec(
        'Deployment',
        deployment.metadata?.namespace ?? '',
        deployment.metadata?.name ?? '',
        deployment.spec?.template?.spec,
      );
    }
    for (const service of services) {
      const type = service.spec?.type;
      if (type === 'NodePort' || type === 'LoadBalancer') {
        add('info', 'Service', service.metadata?.namespace ?? '', service.metadata?.name ?? '', `Service 类型为 ${type}`, '确认是否需要对外暴露');
      }
    }
    return sendJson(res, 200, { findings: findings.slice(0, 500) });
  }

  if (path === '/api/portforward') {
    if (method === 'GET') {
      return sendJson(res, 200, {
        items: [...forwards.values()].map((f) => ({
          id: f.id,
          namespace: f.namespace,
          pod: f.pod,
          service: f.service,
          targetPort: f.targetPort,
          localPort: f.localPort,
          localUrl: `http://127.0.0.1:${f.localPort}`,
        })),
      });
    }
    if (method === 'POST') {
      writable();
      const body = await readJson(req);
      const namespace = typeof body?.namespace === 'string' && body.namespace ? body.namespace : '';
      const localPort = body?.localPort !== undefined ? Number(body.localPort) : 0;
      if (!namespace) throw new HttpError(400, '缺少 namespace 参数。');
      if (!Number.isInteger(localPort) || localPort < 0 || localPort > 65535) throw new HttpError(400, 'localPort 必须是 0-65535 的整数。');
      let pod = typeof body?.pod === 'string' && body.pod ? body.pod : '';
      let targetPort = Number(body?.targetPort);
      let serviceName: string | undefined;
      if (!pod && typeof body?.service === 'string' && body.service) {
        const serviceNameValue: string = body.service;
        serviceName = serviceNameValue;
        const svc = await cluster.read(resourceByKey('services')!, serviceNameValue, namespace);
        const servicePorts: any[] = svc.spec?.ports ?? [];
        if (!servicePorts.length) throw new HttpError(400, '该 Service 没有定义端口。');
        const wantedPort = body?.servicePort !== undefined ? Number(body.servicePort) : Number(servicePorts[0].port);
        const servicePort = servicePorts.find((p) => Number(p.port) === wantedPort) ?? servicePorts[0];
        const selector = svc.spec?.selector ?? {};
        const selectorStr = Object.entries(selector).map(([k, v]) => `${k}=${v}`).join(',');
        if (!selectorStr) throw new HttpError(400, '该 Service 没有 selector，无法自动选择后端 Pod。');
        const selectedPods = await cluster.list(resourceByKey('pods')!, namespace, { labelSelector: selectorStr });
        const readyPod = selectedPods.find((p) => p.status?.phase === 'Running' && p.metadata?.name);
        if (!readyPod) throw new HttpError(400, `Service ${serviceNameValue} 没有处于 Running 状态的后端 Pod。`);
        pod = readyPod.metadata.name;
        let target: any = servicePort.targetPort ?? servicePort.port;
        if (typeof target === 'string') {
          const named = (readyPod.spec?.containers ?? []).flatMap((c: any) => c.ports ?? []).find((p: any) => p.name === target);
          target = named ? named.containerPort : servicePort.port;
        }
        targetPort = Number(target);
        if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
          throw new HttpError(400, `无法确定 Service ${serviceNameValue} 的目标端口。`);
        }
      } else {
        if (!pod) throw new HttpError(400, '缺少 pod 或 service 参数。');
        if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) throw new HttpError(400, 'targetPort 必须是 1-65535 的整数。');
      }
      const forward = await startPortForward(cluster, namespace, pod, targetPort, localPort, serviceName);
      return sendJson(res, 200, {
        id: forward.id,
        namespace,
        pod,
        service: forward.service,
        targetPort,
        localPort: forward.localPort,
        localUrl: `http://127.0.0.1:${forward.localPort}`,
      });
    }
  }
  const forwardRoute = /^\/api\/portforward\/([^/]+)$/.exec(path);
  if (forwardRoute && method === 'DELETE') {
    writable();
    const id = decodeURIComponent(forwardRoute[1]);
    const existing = forwards.get(id);
    if (!existing) throw new HttpError(404, `端口转发不存在：${id}`);
    try {
      existing.server.close();
    } catch {
      /* ignore */
    }
    for (const s of existing.sockets) {
      try {
        s.destroy();
      } catch {
        /* ignore */
      }
    }
    forwards.delete(id);
    return sendJson(res, 200, { stopped: id });
  }

  if (method === 'GET' && path === '/api/access') {
    const ctx = cluster.contexts.find((c) => c.name === cluster.currentContext);
    const checks: Array<{ name: string; ok: boolean; detail?: string; error?: string }> = [];
    const check = async (name: string, fn: () => Promise<number>) => {
      try {
        const count = await fn();
        checks.push({ name, ok: true, detail: `${count} 项` });
      } catch (err) {
        checks.push({ name, ok: false, error: errorMessage(err) });
      }
    };
    await check('列出命名空间', async () => (await cluster.list(resourceByKey('namespaces')!, '')).length);
    await check('列出节点', async () => (await cluster.list(resourceByKey('nodes')!, '')).length);
    await check('列出全部命名空间的 Pod', async () => (await cluster.list(resourceByKey('pods')!, '*')).length);
    await check('读取 CRD 定义', async () => (await crdDefs(cluster)).length);
    return sendJson(res, 200, {
      context: cluster.currentContext,
      cluster: ctx?.cluster ?? '',
      user: ctx?.user ?? '',
      namespace: ctx?.namespace ?? 'default',
      server: cluster.server,
      checks,
    });
  }

  if (method === 'POST' && path === '/api/backup') {
    const body = await readJson(req);
    const includeSecrets = body?.includeSecrets !== false;
    const includeCustom = body?.includeCustom !== false;
    const includeStorage = body?.includeStorage !== false;
    const includeSystem = body?.includeSystem === true;
    let namespaces: string[] | '*' = '*';
    if (Array.isArray(body?.namespaces)) namespaces = body.namespaces.map((n: any) => String(n)).filter(Boolean);
    else if (typeof body?.namespaces === 'string' && body.namespaces !== '*') namespaces = [body.namespaces];
    const format = body?.format === 'yaml' ? 'yaml' : 'json';
    const options: BackupOptions = { namespaces, includeSecrets, includeCustom, includeStorage, includeSystem, format };
    const result = await buildBackup(cluster, options);
    if (format === 'yaml') return sendText(res, 200, result.yaml, 'application/yaml; charset=utf-8');
    return sendJson(res, 200, result.archive);
  }

  if (method === 'POST' && path === '/api/restore') {
    writable();
    const body = await readJson(req);
    const content = typeof body?.content === 'string' ? body.content : '';
    if (!content.trim()) throw new HttpError(400, '缺少备份内容。');
    const mode = body?.mode === 'skip' ? 'skip' : 'apply';
    const dryRun = Boolean(body?.dryRun);
    const result = await restoreBackup(cluster, content, mode, dryRun);
    return sendJson(res, 200, result);
  }

  if (method === 'POST' && path === '/api/context') {
    const body = await readJson(req);
    if (!body?.name) throw new HttpError(400, '缺少 name 参数。');
    cluster.setContext(String(body.name));
    return sendJson(res, 200, { currentContext: cluster.currentContext });
  }

  if (method === 'GET' && path === '/api/namespaces') {
    const def = resourceByKey('namespaces')!;
    let namespaces: string[] = [];
    try {
      const items = await cluster.list(def, '');
      namespaces = items.map((n) => n.metadata.name).sort();
    } catch {
      namespaces = ['default'];
    }
    const current = cluster.contexts.find((c) => c.name === cluster.currentContext)?.namespace ?? 'default';
    return sendJson(res, 200, { namespaces, default: namespaces.includes(current) ? current : namespaces[0] ?? 'default' });
  }

  if (method === 'GET' && path === '/api/watch') {
    const def = await resolveResource(cluster, q.get('key'));
    const ns = q.get('namespace') ?? 'default';
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const controller = await cluster.watch(
      def,
      def.namespaced ? ns : '',
      (phase, obj) => {
        res.write(`data: ${JSON.stringify({ phase, object: obj })}\n\n`);
      },
      (err?: any) => {
        res.write(`event: end\ndata: ${JSON.stringify({ error: err ? errorMessage(err) : null })}\n\n`);
        res.end();
      },
    );
    req.on('close', () => controller.abort());
    return;
  }

  if (method === 'GET' && path === '/api/logs') {
    const namespace = q.get('namespace') ?? 'default';
    const pod = q.get('pod');
    if (!pod) throw new HttpError(400, '缺少 pod 参数。');
    const follow = q.get('follow') === '1' || q.get('follow') === 'true';
    const previous = q.get('previous') === '1';
    const tailLines = q.get('tailLines') ? Number(q.get('tailLines')) : 500;
    let container = q.get('container') ?? '';
    if (!container) {
      const podObj = await cluster.read(resourceByKey('pods')!, pod, namespace);
      container = podObj?.spec?.containers?.[0]?.name ?? '';
    }
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    const sink = new Writable({
      write(chunk, _enc, cb) {
        res.write(chunk);
        cb();
      },
    });
    sink.on('finish', () => {
      if (!res.writableEnded) res.end();
    });
    sink.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    try {
      const controller = await cluster.logStream(namespace, pod, container, sink, { follow, tailLines, previous });
      req.on('close', () => controller.abort());
    } catch (err) {
      res.write(`\n[error] ${errorMessage(err)}\n`);
      res.end();
    }
    return;
  }

  if (method === 'POST' && path === '/api/apply') {
    writable();
    const body = await readJson(req);
    if (!body?.yaml) throw new HttpError(400, '缺少 yaml 内容。');
    const parsed = YAML.parse(String(body.yaml));
    const def = await findDefForObject(cluster, parsed);
    const result = await cluster.apply(parsed, def);
    return sendJson(res, 200, { action: result.action, kind: result.object?.kind, name: result.object?.metadata?.name });
  }

  const resourceMatch = /^\/api\/resources\/([^/]+)(?:\/([^/]+?))?(?:\/(yaml|events|scale|restart|cordon))?$/.exec(path);
  if (!resourceMatch) throw new HttpError(404, `接口不存在：${path}`);

  const def = await resolveResource(cluster, decodeURIComponent(resourceMatch[1]));
  const name = resourceMatch[2] ? decodeURIComponent(resourceMatch[2]) : undefined;
  const action = resourceMatch[3];
  const namespace = q.get('namespace') ?? 'default';

  if (!name) {
    if (method !== 'GET') throw new HttpError(405, '不支持的请求方法。');
    const items = await cluster.list(def, def.namespaced ? namespace : '', {
      labelSelector: q.get('labelSelector') ?? undefined,
      fieldSelector: q.get('fieldSelector') ?? undefined,
    });
    return sendJson(res, 200, { items, resourceVersion: String(Date.now()) });
  }

  if (!action) {
    if (method === 'GET') {
      const object = await cluster.read(def, name, namespace);
      return sendJson(res, 200, { object });
    }
    if (method === 'DELETE') {
      writable();
      await cluster.remove(def, name, namespace);
      return sendJson(res, 200, { deleted: name });
    }
    throw new HttpError(405, '不支持的请求方法。');
  }

  if (action === 'yaml') {
    if (method === 'GET') {
      const object = await cluster.read(def, name, namespace);
      return sendText(res, 200, YAML.stringify(object, { lineWidth: 0 }));
    }
    if (method === 'PUT') {
      writable();
      const body = await readJson(req);
      const object = YAML.parse(String(body?.yaml ?? ''));
      object.metadata = object.metadata ?? {};
      object.metadata.name = name;
      if (def.namespaced) object.metadata.namespace = namespace;
      const result = await cluster.apply(object, def);
      return sendJson(res, 200, { action: result.action });
    }
    throw new HttpError(405, '不支持的请求方法。');
  }

  if (action === 'events' && method === 'GET') {
    const items = await cluster.list(resourceByKey('events')!, def.namespaced ? namespace : '', {
      fieldSelector: `involvedObject.name=${name}`,
    });
    const filtered = items.filter((e) => e.involvedObject?.name === name);
    return sendJson(res, 200, { items: filtered });
  }

  if (action === 'scale' && method === 'POST') {
    writable();
    if (!def.scalable) throw new HttpError(400, `${def.kind} 不支持扩缩容。`);
    const body = await readJson(req);
    const replicas = Number(body?.replicas);
    if (!Number.isInteger(replicas) || replicas < 0) throw new HttpError(400, 'replicas 必须是非负整数。');
    await cluster.scale(def, name, namespace, replicas);
    return sendJson(res, 200, { scaled: name, replicas });
  }

  if (action === 'restart' && method === 'POST') {
    writable();
    if (!def.restartable) throw new HttpError(400, `${def.kind} 不支持滚动重启。`);
    await cluster.restart(def, name, namespace);
    return sendJson(res, 200, { restarted: name });
  }

  if (action === 'cordon' && method === 'POST') {
    writable();
    if (def.kind !== 'Node') throw new HttpError(400, 'cordon 只适用于节点。');
    const body = await readJson(req);
    await cluster.cordon(name, Boolean(body?.unschedulable));
    return sendJson(res, 200, { node: name, unschedulable: Boolean(body?.unschedulable) });
  }

  throw new HttpError(404, `接口不存在：${path}`);
}

// ------------------------------------------------------------------ exec

async function handleExec(registry: ClusterRegistry, cfg: AppConfig, ws: WebSocket, url: URL): Promise<void> {
  const q = url.searchParams;
  const namespace = q.get('namespace') ?? 'default';
  const pod = q.get('pod');
  const shell = q.get('shell') || '/bin/sh';
  const send = (text: string | Buffer) => {
    if (ws.readyState === ws.OPEN) ws.send(text);
  };
  if (cfg.readOnly) {
    send('\r\n[错误] 当前为只读模式，终端已禁用。\r\n');
    ws.close();
    return;
  }
  if (!pod) {
    send('\r\n[错误] 缺少 pod 参数。\r\n');
    ws.close();
    return;
  }
  try {
    const cluster = requireCluster(registry);
    let container = q.get('container') ?? '';
    if (!container) {
      const podObj = await cluster.read(resourceByKey('pods')!, pod, namespace);
      container = podObj?.spec?.containers?.[0]?.name ?? '';
    }
    const stdin = new PassThrough();
    const stdout = new Writable({
      write(chunk, _enc, cb) {
        send(chunk.toString('utf8'));
        cb();
      },
    });
    ws.on('message', (data) => {
      try {
        stdin.write(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer));
      } catch {
        /* ignore closed stdin */
      }
    });
    ws.on('close', () => stdin.end());
    await cluster.exec(namespace, pod, container, [shell], stdin, stdout, stdout, (status: any) => {
      const code = status?.status === 'Success' ? 0 : (status?.code ?? 1);
      send(`\r\n[进程已退出，退出码 ${code}]\r\n`);
    });
  } catch (err) {
    send(`\r\n[错误] ${errorMessage(err)}\r\n`);
    ws.close();
  }
}

// ------------------------------------------------------------------ static

function serveStatic(res: ServerResponse, webDir: string, pathname: string): void {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400).end('请求路径无效。');
    return;
  }
  const key = rel === '/' ? '/index.html' : rel;

  if (!existsSync(webDir)) {
    const embedded = EMBEDDED_WEB[key] ?? EMBEDDED_WEB['/index.html'];
    if (embedded) {
      sendEmbedded(res, embedded);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<h1>运维工作台</h1><p>缺少前端构建产物。请运行 <code>npm run web:build</code>（或用 <code>npm run web:dev</code> 启动 Vite 开发服务器），然后刷新页面。</p>`,
    );
    return;
  }
  const filePath = normalize(join(webDir, rel === '/' ? 'index.html' : rel));
  if (!filePath.startsWith(resolve(webDir) + sep) && filePath !== resolve(webDir)) {
    res.writeHead(403).end('禁止访问。');
    return;
  }
  if (existsSync(filePath) && statSync(filePath).isFile()) {
    res.writeHead(200, { 'content-type': CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream' });
    createReadStream(filePath).pipe(res);
    return;
  }
  // 文件系统里没有时（例如只带了 exe 运行），回退到打包时嵌入的前端资源。
  if (EMBEDDED_WEB[key]) {
    sendEmbedded(res, EMBEDDED_WEB[key]);
    return;
  }
  const fallback = join(webDir, 'index.html');
  if (existsSync(fallback)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    createReadStream(fallback).pipe(res);
    return;
  }
  if (EMBEDDED_WEB['/index.html']) {
    sendEmbedded(res, EMBEDDED_WEB['/index.html']);
    return;
  }
  res.writeHead(404).end('未找到。');
}

function sendEmbedded(res: ServerResponse, asset: { type: string; body: string }): void {
  const data = Buffer.from(asset.body, 'base64');
  res.writeHead(200, { 'content-type': asset.type, 'content-length': data.length, 'cache-control': 'no-cache' });
  res.end(data);
}

// ------------------------------------------------------------------ helpers

function requireCluster(registry: ClusterRegistry): Cluster {
  const cluster = registry.active;
  if (!cluster) throw new HttpError(503, '尚未连接集群：请点击页面上的「添加集群」，或在启动时传入 --kubeconfig。');
  return cluster;
}

function metaPayload(registry: ClusterRegistry, cfg: AppConfig, mode: { demo: boolean }) {
  const cluster = registry.active;
  return {
    connected: Boolean(cluster),
    demo: mode.demo,
    readOnly: cfg.readOnly,
    activeClusterId: registry.activeEntryId,
    clusters: registry.list(),
    contexts: cluster?.contexts ?? [],
    currentContext: cluster?.currentContext ?? '',
    server: cluster?.server ?? '',
  };
}

async function resolveResource(cluster: Cluster, key: string | null): Promise<ResourceDef> {
  if (!key) throw new HttpError(400, '缺少资源参数。');
  const fixed = resourceByKey(key);
  if (fixed) return fixed;
  if (key.startsWith('crd:')) {
    const def = (await crdDefs(cluster)).find((d) => d.key === key);
    if (def) return def;
  }
  throw new HttpError(400, `未知资源：${key}`);
}

async function findDefForObject(cluster: Cluster, obj: any): Promise<ResourceDef | undefined> {
  const fixed = resourceByKind(obj?.kind);
  if (fixed) return fixed;
  if (!obj?.kind) return undefined;
  const defs = await crdDefs(cluster);
  const apiVersion = String(obj.apiVersion ?? '');
  return defs.find(
    (d) => d.kind === obj.kind && (!apiVersion || d.apiVersion === apiVersion || d.apiVersion.split('/')[0] === apiVersion.split('/')[0]),
  );
}

async function startPortForward(
  cluster: Cluster,
  namespace: string,
  pod: string,
  targetPort: number,
  localPort: number,
  service?: string,
): Promise<ActiveForward> {
  const pf = new PortForward(cluster.kc);
  const sockets = new Set<Socket>();
  const server = createNetServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const input = new PassThrough();
    const output = new Writable({
      write(chunk, _enc, cb) {
        try {
          socket.write(chunk);
        } catch {
          /* socket closed */
        }
        cb();
      },
    });
    const err = new Writable({
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    let ws: any = null;
    socket.on('data', (data) => {
      try {
        input.write(data);
      } catch {
        /* closed */
      }
    });
    const end = () => {
      try {
        input.end();
      } catch {
        /* closed */
      }
      try {
        ws?.close?.();
      } catch {
        /* ignore */
      }
    };
    socket.on('close', end);
    socket.on('error', end);
    pf.portForward(namespace, pod, [targetPort], output, err, input)
      .then((result: any) => {
        ws = typeof result === 'function' ? result() : result;
      })
      .catch(() => {
        try {
          socket.destroy();
        } catch {
          /* ignore */
        }
      });
  });
  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(localPort, '127.0.0.1', () => resolvePromise());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : localPort;
  const forward: ActiveForward = { id: randomUUID().slice(0, 8), namespace, pod, service, targetPort, localPort: actualPort, server, sockets };
  forwards.set(forward.id, forward);
  return forward;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

function sendText(res: ServerResponse, status: number, body: string, contentType = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'content-type': contentType, 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolvePromise({});
      try {
        resolvePromise(JSON.parse(text));
      } catch {
        reject(new HttpError(400, '请求体不是合法的 JSON。'));
      }
    });
    req.on('error', reject);
  });
}
