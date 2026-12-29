import { useEffect, useState } from 'react';
import { api, type LocalSearchResult, type LocalSearchStatus } from '../../api';
import { copyText } from '../../clipboard';
import { Icon } from '../../icons';
import { PageHeader } from '../../components/PageHeader';

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatDate(value: string): string {
  return value ? value.replace('T', ' ') : '—';
}

export function LocalSearch() {
  const [status, setStatus] = useState<LocalSearchStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [query, setQuery] = useState('');
  const [pathFilter, setPathFilter] = useState('');
  const [limit, setLimit] = useState('100');
  const [results, setResults] = useState<LocalSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const [recentQueries, setRecentQueries] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('k8s-console-local-search-recent') || '[]');
      return Array.isArray(raw) ? raw.filter((item) => typeof item === 'string' && item.trim()).slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  const refreshStatus = async () => {
    setStatusLoading(true);
    try {
      const next = await api.localSearchStatus();
      setStatus(next);
      if (next.error && !next.running) setError('');
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, []);

  useEffect(() => {
    if (!status?.indexing) return;
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [status?.indexing]);

  useEffect(() => {
    try {
      localStorage.setItem('k8s-console-local-search-recent', JSON.stringify(recentQueries.slice(0, 8)));
    } catch {
      /* ignore */
    }
  }, [recentQueries]);

  const startLocalIndex = async () => {
    setStarting(true);
    setError('');
    try {
      const next = await api.startLocalSearchIndex();
      setStatus(next);
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setStarting(false);
    }
  };

  const runSearch = async (searchText = query) => {
    const q = searchText.trim();
    if (!q) {
      setResults([]);
      setSearched(false);
      return;
    }
    setLoading(true);
    setError('');
    setSearched(true);
    setRecentQueries((prev) => [q, ...prev.filter((item) => item !== q)].slice(0, 8));
    try {
      const response = await api.localSearch(q, Number(limit) || 100, pathFilter.trim());
      setResults(response.results);
      if (!response.results.length) setError('');
    } catch (err: any) {
      setResults([]);
      setError(err?.message ?? String(err));
    } finally {
      setLoading(false);
    }
  };

  const openItem = async (item: LocalSearchResult) => {
    const desktop = (window as any).desktop as { openPath?: (path: string) => Promise<string> } | undefined;
    if (!desktop?.openPath) {
      setError('当前为浏览器模式，不能直接打开本机文件；可以使用“复制路径”。');
      return;
    }
    const failure = await desktop.openPath(item.path);
    if (failure) setError(failure);
  };

  const revealItem = (item: LocalSearchResult) => {
    const desktop = (window as any).desktop as { showItemInFolder?: (path: string) => void } | undefined;
    if (!desktop?.showItemInFolder) {
      setError('当前为浏览器模式，不能打开本机文件夹；可以使用“复制路径”。');
      return;
    }
    desktop.showItemInFolder(item.path);
  };

  const copyItemPath = async (item: LocalSearchResult) => {
    const ok = await copyText(item.path);
    if (!ok) setError('复制路径失败。');
  };

  const statusOk = Boolean(status?.supported && status.indexedCount > 0 && !status.indexing);
  const indexLabel = statusLoading
    ? '读取状态'
    : !status
      ? '状态未知'
      : status.indexing
        ? `建立索引中 · ${status.indexedCount}`
        : status.indexedCount > 0
          ? `已索引 ${status.indexedCount} 个条目`
          : '尚未建立索引';

  return (
    <div className="search-page">
      <div className="search-layout">
        <aside className="search-sidebar">
          <div className="search-sidebar-head">
            <div className="eyebrow">LOCAL INDEX</div>
            <b>本地文件搜索</b>
          </div>
          <div className="search-sidebar-section">
            <span className="search-sidebar-label">索引状态</span>
            <span className={`pill ${statusOk ? 'ok' : status?.indexing ? 'warn' : 'bad'}`}>
              {indexLabel}
            </span>
          </div>
          <div className="search-sidebar-section">
            <span className="search-sidebar-label">当前范围</span>
            <span className="search-sidebar-value" title={pathFilter || '全部索引目录'}>{pathFilter || '全部索引目录'}</span>
          </div>
          <div className="search-sidebar-section">
            <span className="search-sidebar-label">快捷语法</span>
            <div className="search-sidebar-chips">
              {['ext:log', 'ext:pdf', 'ext:exe;dll', 'size:>100mb', '/ad'].map((term) => (
                <button key={term} onClick={() => { setQuery(term); void runSearch(term); }}>{term}</button>
              ))}
            </div>
          </div>
          {recentQueries.length > 0 && (
            <div className="search-sidebar-section">
              <span className="search-sidebar-label">最近搜索</span>
              <div className="search-sidebar-recent">
                {recentQueries.map((term) => (
                  <button key={term} onClick={() => { setQuery(term); void runSearch(term); }} title={term}>{term}</button>
                ))}
              </div>
            </div>
          )}
          <div className="search-sidebar-tip muted">支持文件名、扩展名、路径、大小和目录筛选。</div>
        </aside>
        <div className="search-main">
          <PageHeader
            eyebrow="LOCAL FILE SEARCH"
            title="本地文件搜索"
            description="使用应用内置本地索引，快速查找文件、目录、扩展名和路径。"
            actions={
              <>
                <span className={`pill ${statusOk ? 'ok' : status?.indexing ? 'warn' : 'bad'}`}>
                  {indexLabel}
                </span>
                <button className="btn" onClick={() => void refreshStatus()} disabled={statusLoading}>
                  <Icon name="refresh" size={14} /> 刷新状态
                </button>
              </>
            }
          />
          <div className="page-body">
      {error && <div className="banner error-text search-error">{error}</div>}
      {!statusLoading && status?.indexing && (
        <div className="banner search-indexing-banner">
          本地索引正在建立，已扫描 {status.indexedCount.toLocaleString()} 个条目，当前搜索结果可能不完整。
        </div>
      )}

      {!statusLoading && status && !statusOk && !status.indexing && (
        <div className="search-status-card">
          <div>
            <b>本地索引还没有建立</b>
            <p className="muted">
              将扫描 {status.roots.join('、') || '用户目录'}，扫描过程中终端和 K8s 功能不受影响。
            </p>
          </div>
          <button className="btn primary" onClick={() => void startLocalIndex()} disabled={starting}>
            {starting ? '启动中…' : '开始索引'}
          </button>
        </div>
      )}

      <section className="search-card">
        <div className="search-main-row">
          <div className="search-main-input">
            <Icon name="search" size={17} />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void runSearch();
              }}
              placeholder={'文件名、扩展名或路径，例如 ext:log 或 path:D:\\VMs'}
            />
          </div>
          <button className="btn primary search-submit" onClick={() => void runSearch()} disabled={loading || !query.trim()}>
            {loading ? '搜索中…' : '搜索'}
          </button>
        </div>
        <div className="search-options">
          <label className="field-group">
            <span>限定目录（可选）</span>
            <input
              className="field"
              value={pathFilter}
              onChange={(event) => setPathFilter(event.target.value)}
              placeholder={'例如 C:\\Users 或 D:\\VMs'}
            />
          </label>
          <label className="field-group search-limit">
            <span>返回数量</span>
            <select className="field" value={limit} onChange={(event) => setLimit(event.target.value)}>
              <option value="50">50</option>
              <option value="100">100</option>
              <option value="200">200</option>
            </select>
          </label>
        </div>
        <div className="search-tip muted">
          支持：<code>ext:pdf</code>、<code>ext:exe;dll</code>、<code>path:D:\VMs</code>、<code>size:&gt;100mb</code>、<code>/ad</code>
        </div>
      </section>

      {loading && <div className="search-loading">正在查询本地索引…</div>}

      {!loading && searched && !error && results.length === 0 && (
        <div className="search-empty">
          <Icon name="search" size={26} />
          <b>{status?.indexing ? '索引还在建立中' : '没有找到匹配的文件'}</b>
          <span className="muted">
            {status?.indexing
              ? `已扫描 ${status.indexedCount.toLocaleString()} 个条目，扫描完成后请重新搜索。`
              : '尝试缩短关键词，或检查“限定目录”是否正确。'}
          </span>
        </div>
      )}

      {!loading && results.length > 0 && (
        <section className="search-results">
          <div className="search-results-head">
            <b>{results.length} 个结果</b>
            <span className="muted">按修改时间倒序</span>
          </div>
          <div className="search-results-scroll">
            <table className="search-result-table">
              <thead>
                <tr>
                  <th>名称 / 路径</th>
                  <th>大小</th>
                  <th>修改时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {results.map((item, index) => (
                  <tr key={`${item.path}-${index}`} onDoubleClick={() => void openItem(item)}>
                    <td>
                      <div className="search-result-main">
                        <span className={`search-result-kind ${item.isDirectory ? 'dir' : 'file'}`}>{item.isDirectory ? 'DIR' : 'FILE'}</span>
                        <div>
                          <b title={item.name}>{item.name}</b>
                          <small title={item.path}>{item.path}</small>
                        </div>
                      </div>
                    </td>
                    <td className="search-result-size">{item.isDirectory ? '—' : formatSize(item.size)}</td>
                    <td className="search-result-date">{formatDate(item.modified)}</td>
                    <td>
                      <div className="search-result-actions">
                        <button className="btn tiny" onClick={() => void openItem(item)}>打开</button>
                        <button className="btn tiny" onClick={() => revealItem(item)}>定位</button>
                        <button className="btn tiny" onClick={() => void copyItemPath(item)}>复制路径</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!searched && !loading && (
        <div className="search-hints">
          <div><b>示例</b><span className="muted">查找日志：<code>ext:log</code></span></div>
          <div><b>目录</b><span className="muted">/ad 只看文件夹，例如 <code>/ad ext:"" path:D:\VMs</code></span></div>
          <div><b>大小</b><span className="muted">按大小筛选，例如 <code>size:&gt;100mb</code></span></div>
        </div>
      )}
      </div>
      </div>
      </div>
    </div>
  );
}
