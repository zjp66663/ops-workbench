import { useEffect, useRef, useState } from 'react';
import { api, type UpdateInfo } from '../../api';
import { Icon } from '../../icons';

function openExternal(url: string) {
  const desktop = (window as any).desktop as { openExternal?: (target: string) => Promise<boolean> } | undefined;
  if (desktop?.openExternal) {
    void desktop.openExternal(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function UpdateCenter() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const anchorRef = useRef<HTMLDivElement>(null);

  const check = async (force: boolean) => {
    setLoading(true);
    setError('');
    try {
      const next = await api.updateCheck(force);
      setInfo(next);
    } catch (err: any) {
      setError(err?.message ?? String(err));
      if (force) setOpen(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    api.updateCheck(false)
      .then((next) => { if (active) setInfo(next); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [open]);

  const badge = Boolean(info?.hasUpdate);

  return (
    <div className="update-center" ref={anchorRef}>
      <button
        className={`icon-btn update-trigger ${badge ? 'has-update' : ''}`}
        title={badge ? `发现新版本 ${info?.latestVersion}` : '检查更新'}
        aria-label="检查更新"
        onClick={() => {
          setOpen((value) => !value);
          if (!info) void check(true);
        }}
      >
        <Icon name="download" size={14} />
        {badge && <span className="update-badge" />}
      </button>
      {open && (
        <div className="update-pop" role="dialog" aria-label="应用更新">
          <div className="update-head">
            <div>
              <div className="eyebrow">APPLICATION UPDATE</div>
              <b>{badge ? '发现新版本' : '检查更新'}</b>
            </div>
            <button className="btn tiny" disabled={loading} onClick={() => void check(true)}>
              {loading ? '检查中…' : '重新检查'}
            </button>
          </div>
          <div className="update-body">
            {error && <div className="banner error-text">{error}</div>}
            {!info && !error && <div className="update-loading">正在检查更新…</div>}
            {info && (
              <>
                <div className="update-versions">
                  <div>
                    <span>当前版本</span>
                    <b>v{info.currentVersion}</b>
                  </div>
                  <span className="update-arrow">→</span>
                  <div>
                    <span>最新版本</span>
                    <b className={badge ? 'has-update' : ''}>v{info.latestVersion}</b>
                  </div>
                </div>
                {badge ? (
                  <>
                    <div className="update-title">{info.releaseName}</div>
                    {info.publishedAt && <div className="update-date">发布时间：{new Date(info.publishedAt).toLocaleString()}</div>}
                    {info.notes && (
                      <pre className="update-notes">{info.notes.slice(0, 6000)}</pre>
                    )}
                  </>
                ) : (
                  <div className="update-latest-note">当前已经是新版，无需更新。</div>
                )}
              </>
            )}
          </div>
          <div className="update-foot">
            <button className="btn" disabled={!info} onClick={() => info && openExternal(info.releaseUrl)}>打开发布页面</button>
            {badge && <button className="btn primary" disabled={!info} onClick={() => info && openExternal(info.downloadUrl)}>下载安装包</button>}
          </div>
        </div>
      )}
    </div>
  );
}
