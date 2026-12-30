import { useState } from 'react';
import appIcon from '../../assets/app-icon.png';
import { verifyAppLock, type AppLockConfig } from './appLock';

interface Props {
  lock: AppLockConfig;
  onUnlock: () => void;
}

export function AppLockScreen({ lock, onUnlock }: Props) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const unlock = async () => {
    if (!password) {
      setError('请输入应用锁密码。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (await verifyAppLock(password, lock)) {
        setPassword('');
        onUnlock();
      } else {
        setError('密码不正确。');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-lock-backdrop" role="dialog" aria-modal="true" aria-label="应用已锁定">
      <div className="app-lock-card">
        <img src={appIcon} alt="" className="app-lock-icon" />
        <h2>运维工作台已锁定</h2>
        <p className="muted">输入应用锁密码继续使用</p>
        <input
          className="field"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void unlock();
          }}
          placeholder="应用锁密码"
        />
        {error && <div className="error-text">{error}</div>}
        <button className="btn primary" disabled={busy} onClick={() => void unlock()}>
          {busy ? '验证中…' : '解锁'}
        </button>
      </div>
    </div>
  );
}
