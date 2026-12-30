import { useEffect, useState } from 'react';
import { api, type SerialPortInfo, type SshHost } from '../../api';
import type { TerminalSessionOptions } from './persistence';
import { ConnectionPropertyDialog } from '../../components/ConnectionPropertyDialog';

interface Props {
  kind: 'telnet' | 'serial' | 'vnc';
  onClose: () => void;
  onConnect: (kind: 'telnet' | 'serial' | 'vnc', host: SshHost, options: TerminalSessionOptions) => void;
  initialHost?: SshHost;
  initialOptions?: TerminalSessionOptions;
  allowSavePassword?: boolean;
  secureStorage?: boolean;
}

export function NewConnectionDialog({
  kind,
  onClose,
  onConnect,
  initialHost,
  initialOptions,
  allowSavePassword = false,
  secureStorage = false,
}: Props) {
  const initialTelnet = initialOptions?.telnet;
  const initialVnc = initialOptions?.vnc;
  const initialSerial = initialOptions?.serial;
  const editing = Boolean(initialHost || initialOptions);
  const [activeSection, setActiveSection] = useState('basic');
  const [name, setName] = useState(initialHost?.name ?? '');
  const [host, setHost] = useState(
    kind === 'telnet'
      ? initialTelnet?.host ?? initialHost?.host ?? '127.0.0.1'
      : initialVnc?.host ?? initialHost?.host ?? '127.0.0.1',
  );
  const [port, setPort] = useState(
    kind === 'telnet'
      ? String(initialTelnet?.port ?? initialHost?.port ?? 23)
      : String(initialVnc?.port ?? initialHost?.port ?? 5900),
  );
  const [password, setPassword] = useState(initialVnc?.password ?? '');
  const [savePassword, setSavePassword] = useState(Boolean(initialVnc?.savePassword));
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [loadingPorts, setLoadingPorts] = useState(false);
  const [serialPath, setSerialPath] = useState(initialSerial?.path ?? initialHost?.host ?? '');
  const [baudRate, setBaudRate] = useState(String(initialSerial?.baudRate ?? 115200));
  const [dataBits, setDataBits] = useState(String(initialSerial?.dataBits ?? 8));
  const [stopBits, setStopBits] = useState(String(initialSerial?.stopBits ?? 1));
  const [parity, setParity] = useState(initialSerial?.parity ?? 'none');
  const [error, setError] = useState('');

  const categories = kind === 'serial'
    ? [{ id: 'basic', label: '基本' }, { id: 'serial', label: '串口参数' }]
    : kind === 'vnc'
      ? [{ id: 'basic', label: '基本' }, { id: 'auth', label: '认证' }]
      : [{ id: 'basic', label: '基本' }];
  const title = editing
    ? kind === 'telnet' ? '编辑 Telnet 连接' : kind === 'serial' ? '编辑串口连接' : '编辑 VNC 连接'
    : kind === 'telnet' ? '新建 Telnet 连接' : kind === 'serial' ? '打开串口' : '新建 VNC 连接';

  useEffect(() => {
    if (kind !== 'serial') return;
    setLoadingPorts(true);
    api
      .serialPorts()
      .then((res) => {
        const list = res.ports ?? [];
        setPorts(list);
        if (list.length && !serialPath) setSerialPath(list[0].path);
      })
      .catch((err: any) => setError(err?.message ?? String(err)))
      .finally(() => setLoadingPorts(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = () => {
    setError('');
    if (kind === 'serial') {
      if (!serialPath.trim()) {
        setActiveSection('basic');
        setError('请选择或输入串口路径，例如 COM3 或 /dev/ttyUSB0。');
        return;
      }
      const label = name.trim() || `串口 ${serialPath.trim()}`;
      const syntheticHost: SshHost = {
        id: initialHost?.id ?? `serial-${Date.now()}`,
        name: label,
        host: serialPath.trim(),
        port: 0,
        username: '',
        auth: 'password',
      };
      onConnect('serial', syntheticHost, {
        serial: {
          path: serialPath.trim(),
          baudRate: Number(baudRate),
          dataBits: Number(dataBits),
          stopBits: Number(stopBits),
          parity,
        },
      });
      return;
    }
    const targetHost = host.trim();
    const targetPort = Number(port);
    if (!targetHost) {
      setActiveSection('basic');
      setError('请输入服务器地址。');
      return;
    }
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      setActiveSection('basic');
      setError('端口必须是 1-65535 的整数。');
      return;
    }
    const label = name.trim() || `${kind === 'telnet' ? 'Telnet' : 'VNC'} ${targetHost}:${targetPort}`;
    const syntheticHost: SshHost = {
      id: initialHost?.id ?? `${kind}-${Date.now()}`,
      name: label,
      host: targetHost,
      port: targetPort,
      username: '',
      auth: 'password',
    };
    if (kind === 'telnet') {
      onConnect('telnet', syntheticHost, { telnet: { host: targetHost, port: targetPort } });
    } else {
      onConnect('vnc', syntheticHost, {
        vnc: {
          host: targetHost,
          port: targetPort,
          password: password || undefined,
          savePassword: Boolean(allowSavePassword && secureStorage && savePassword && password),
        },
      });
    }
  };

  const footer = (
    <>
      <span className="muted">
        {kind === 'serial'
          ? '串口数据可能包含二进制内容，请确认设备使用文本协议'
          : kind === 'telnet'
            ? 'Telnet 为明文协议，注意网络安全'
            : allowSavePassword && secureStorage && savePassword
              ? 'VNC 密码会通过系统安全存储（safeStorage）加密保存'
              : 'VNC 密码仅在当前会话内存中使用'}
      </span>
      <div className="spacer" />
      <button className="btn" onClick={onClose}>取消</button>
      <button className="btn primary" onClick={submit}>{editing ? '保存修改' : '连接'}</button>
    </>
  );

  return (
    <ConnectionPropertyDialog
      title={title}
      categories={categories}
      active={activeSection}
      onActive={setActiveSection}
      onClose={onClose}
      footer={footer}
    >
      {error && <div className="banner error-text">{error}</div>}
      {activeSection === 'basic' && (
        <div className="form-grid">
          <label className="form-field form-wide">
            <span className="connect-label">显示名称（可选）</span>
            <input className="field" value={name} onChange={(event) => setName(event.target.value)} placeholder="自动生成" />
          </label>
          {kind === 'serial' ? (
            <label className="form-field form-wide">
              <span className="connect-label">串口</span>
              {ports.length > 0 ? (
                <select className="field" value={serialPath} onChange={(event) => setSerialPath(event.target.value)}>
                  {ports.map((item) => (
                    <option key={item.path} value={item.path}>
                      {item.path}{item.manufacturer ? ` · ${item.manufacturer}` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="field"
                  value={serialPath}
                  onChange={(event) => setSerialPath(event.target.value)}
                  placeholder={loadingPorts ? '扫描串口中…' : '例如 COM3'}
                />
              )}
            </label>
          ) : (
            <>
              <label className="form-field">
                <span className="connect-label">服务器地址</span>
                <input className="field" value={host} onChange={(event) => setHost(event.target.value)} placeholder="IP 或域名，例如 127.0.0.1" />
              </label>
              <label className="form-field">
                <span className="connect-label">端口</span>
                <input className="field" type="number" value={port} onChange={(event) => setPort(event.target.value)} />
              </label>
            </>
          )}
        </div>
      )}
      {activeSection === 'serial' && kind === 'serial' && (
        <div className="form-grid">
          <label className="form-field">
            <span className="connect-label">波特率</span>
            <select className="field" value={baudRate} onChange={(event) => setBaudRate(event.target.value)}>
              {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <span className="connect-label">数据位</span>
            <select className="field" value={dataBits} onChange={(event) => setDataBits(event.target.value)}>
              {[5, 6, 7, 8].map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <span className="connect-label">停止位</span>
            <select className="field" value={stopBits} onChange={(event) => setStopBits(event.target.value)}>
              <option value="1">1</option>
              <option value="2">2</option>
            </select>
          </label>
          <label className="form-field">
            <span className="connect-label">校验位</span>
            <select className="field" value={parity} onChange={(event) => setParity(event.target.value)}>
              <option value="none">无</option>
              <option value="even">偶校验</option>
              <option value="odd">奇校验</option>
              <option value="mark">Mark</option>
              <option value="space">Space</option>
            </select>
          </label>
        </div>
      )}
      {activeSection === 'auth' && kind === 'vnc' && (
        <div className="form-grid">
          <label className="form-field form-wide">
            <span className="connect-label">VNC 密码（可选）</span>
            <input
              className="field"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={allowSavePassword && secureStorage ? '可保存到系统安全存储' : '不保存到磁盘'}
            />
            {allowSavePassword && (
              <label className="password-save-option">
                <input
                  type="checkbox"
                  checked={savePassword && Boolean(secureStorage)}
                  disabled={!secureStorage}
                  onChange={(event) => setSavePassword(event.target.checked)}
                />
                保存密码（系统安全存储）
              </label>
            )}
            {allowSavePassword && !secureStorage && (
              <span className="setting-hint">当前运行环境不支持安全保存密码，请使用桌面版。</span>
            )}
          </label>
        </div>
      )}
    </ConnectionPropertyDialog>
  );
}
