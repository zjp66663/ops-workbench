import { useEffect, useState } from 'react';
import { api, type SerialPortInfo, type SshHost } from '../../api';
import type { TerminalSessionOptions } from './persistence';

interface Props {
  kind: 'telnet' | 'serial' | 'vnc';
  onClose: () => void;
  onConnect: (kind: 'telnet' | 'serial' | 'vnc', host: SshHost, options: TerminalSessionOptions) => void;
}

export function NewConnectionDialog({ kind, onClose, onConnect }: Props) {
  const [name, setName] = useState('');
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState(kind === 'telnet' ? '23' : '5900');
  const [password, setPassword] = useState('');
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [loadingPorts, setLoadingPorts] = useState(false);
  const [serialPath, setSerialPath] = useState('');
  const [baudRate, setBaudRate] = useState('115200');
  const [dataBits, setDataBits] = useState('8');
  const [stopBits, setStopBits] = useState('1');
  const [parity, setParity] = useState('none');
  const [error, setError] = useState('');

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
        setError('请选择或输入串口路径，例如 COM3 或 /dev/ttyUSB0。');
        return;
      }
      const baud = Number(baudRate);
      const bytes = Number(dataBits);
      const stops = Number(stopBits);
      const label = name.trim() || `串口 ${serialPath.trim()}`;
      const syntheticHost: SshHost = {
        id: `serial-${Date.now()}`,
        name: label,
        host: serialPath.trim(),
        port: 0,
        username: '',
        auth: 'password',
      };
      onConnect('serial', syntheticHost, {
        serial: {
          path: serialPath.trim(),
          baudRate: baud,
          dataBits: bytes,
          stopBits: stops,
          parity,
        },
      });
      return;
    }
    const targetHost = host.trim();
    const targetPort = Number(port);
    if (!targetHost) {
      setError('请输入服务器地址。');
      return;
    }
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      setError('端口必须是 1-65535 的整数。');
      return;
    }
    const label = name.trim() || `${kind === 'telnet' ? 'Telnet' : 'VNC'} ${targetHost}:${targetPort}`;
    const syntheticHost: SshHost = {
      id: `${kind}-${Date.now()}`,
      name: label,
      host: targetHost,
      port: targetPort,
      username: '',
      auth: 'password',
    };
    if (kind === 'telnet') {
      onConnect('telnet', syntheticHost, { telnet: { host: targetHost, port: targetPort } });
    } else {
      onConnect('vnc', syntheticHost, { vnc: { host: targetHost, port: targetPort, password: password || undefined } });
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal new-connection-modal" role="dialog" aria-label="新建连接">
        <header>
          <h2>{kind === 'telnet' ? '新建 Telnet 连接' : kind === 'serial' ? '打开串口' : '新建 VNC 连接'}</h2>
          <button className="btn tiny" onClick={onClose}>关闭</button>
        </header>
        {error && <div className="banner error-text">{error}</div>}
        <div className="form-grid">
          <label className="field-group">
            <span>显示名称（可选）</span>
            <input className="field" value={name} onChange={(event) => setName(event.target.value)} placeholder="自动生成" />
          </label>
          {kind === 'serial' ? (
            <>
              <label className="field-group">
                <span>串口</span>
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
              <label className="field-group">
                <span>波特率</span>
                <select className="field" value={baudRate} onChange={(event) => setBaudRate(event.target.value)}>
                  {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="field-group">
                <span>数据位</span>
                <select className="field" value={dataBits} onChange={(event) => setDataBits(event.target.value)}>
                  {[5, 6, 7, 8].map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="field-group">
                <span>停止位</span>
                <select className="field" value={stopBits} onChange={(event) => setStopBits(event.target.value)}>
                  <option value="1">1</option>
                  <option value="2">2</option>
                </select>
              </label>
              <label className="field-group">
                <span>校验位</span>
                <select className="field" value={parity} onChange={(event) => setParity(event.target.value)}>
                  <option value="none">无</option>
                  <option value="even">偶校验</option>
                  <option value="odd">奇校验</option>
                  <option value="mark">Mark</option>
                  <option value="space">Space</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="field-group">
                <span>服务器地址</span>
                <input className="field" value={host} onChange={(event) => setHost(event.target.value)} placeholder="IP 或域名" />
              </label>
              <label className="field-group">
                <span>端口</span>
                <input className="field" type="number" value={port} onChange={(event) => setPort(event.target.value)} />
              </label>
              {kind === 'vnc' && (
                <label className="field-group">
                  <span>VNC 密码（可选）</span>
                  <input className="field" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="不保存到磁盘" />
                </label>
              )}
            </>
          )}
        </div>
        <footer>
          <span className="muted">
            {kind === 'serial' ? '串口数据可能包含二进制内容，请确认设备使用文本协议' : kind === 'telnet' ? 'Telnet 为明文协议，注意网络安全' : 'VNC 密码仅在当前会话内存中使用'}
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={submit}>连接</button>
        </footer>
      </div>
    </div>
  );
}
