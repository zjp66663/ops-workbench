// AI 建议命令的本地安全策略：只读 / 写入 / 高风险 / 已阻止四档。
// 仅用于前端 AI 入口的拦截与提示；用户仍可在终端里自行输入任意命令。

export type CommandRisk = 'read' | 'write' | 'danger' | 'blocked';

export interface CommandSafety {
  risk: CommandRisk;
  label: string;
  reason?: string;
}

const BLOCKED: Array<[RegExp, string]> = [
  [/\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)*\/(\s|$)/, '递归删除根目录'],
  [/\b(mkfs(\.[a-z0-9]+)?|wipefs)\b/i, '格式化文件系统/擦除磁盘'],
  [/\bdd\b[^\n]*\bof=\/dev\//, '直接写入块设备'],
  [/>\s*\/dev\/(sd|nvme|vd|hd|xvd)/, '覆盖磁盘设备'],
  [/\b(shutdown|reboot|poweroff|halt)\b/, '关机/重启'],
  [/\binit\s+[06]\b/, '切换运行级别'],
  [/:\(\)\s*\{\s*:\|:&\s*\};:/, 'fork 炸弹'],
  [/\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(sh|bash|zsh|python\d?|perl)\b/, '从网络下载并直接执行脚本'],
  [/\b(chmod|chown)\s+-[a-zA-Z]*R[a-zA-Z]*\s+[^\n]*\s+\/(\s|$)/, '递归修改根目录权限/属主'],
  [/\b(userdel|groupdel)\b/, '删除用户/组'],
  [/\bpasswd\b/, '修改密码'],
  [/\bkill\s+(-9\s+)?1\b/, '杀死 init 进程'],
  [/\biptables\s+-F\b/, '清空防火墙规则'],
  [/\b>\s*\/etc\/(passwd|shadow|sudoers)/, '覆盖系统认证文件'],
];

const DANGER: Array<[RegExp, string]> = [
  [/\brm\b[^\n]*\s-[a-zA-Z]*[rf]/, '递归或强制删除'],
  [/\bsystemctl\s+(start|restart|stop|reload|disable|enable|mask|unmask|kill|daemon-reload)\b/i, '启停/重载/禁用系统服务'],
  [/\bservice\s+\S+\s+(start|stop|restart|reload)\b/i, '启停/重载系统服务'],
  [/\b(killall|pkill)\b|\bkill\b/, '结束进程'],
  [/\b(chmod|chown)\b[^\n]*-[a-zA-Z]*R/, '递归修改权限/属主'],
  [/\bdd\b/, '底层磁盘写入'],
  [/\b(fdisk|parted|sfdisk|sgdisk)\b/i, '修改磁盘分区'],
  [/\b(mount|umount)\b/, '挂载/卸载文件系统'],
  [/\b(apt|yum|dnf|zypper|apk)\s+(install|remove|purge|upgrade|dist-upgrade|autoremove)\b/i, '安装/卸载软件包'],
  [/\b(docker|ctr|crictl|kubectl|virsh)\b/, '容器/集群/虚拟化操作'],
  [/\b(useradd|groupadd|usermod|gpasswd|crontab|visudo)\b/, '修改用户/计划任务/权限配置'],
  [/\b(sed)\b[^\n]*-i\b/, '原地修改文件'],
  [/\b(truncate|shred|wipe)\b/, '截断/擦除文件'],
  [/>>?\s*[^&\s]/, '写入/覆盖文件'],
  [/\b(mv|cp|tee|ln|chattr|setfacl|tar\s+[^\n]*-x)\b/, '复制/移动/写入文件'],
];

const READ_HEAD = /^\s*(ls|ll|cat|tail|head|grep|egrep|fgrep|find|ps|top|htop|df|du|free|uptime|uname|hostname|whoami|id|pwd|date|journalctl|dmesg|echo|printf|systemctl\s+(status|is-active|is-enabled|list-units|list-unit-files|show)|service\s+\S+\s+status|netstat|ss|lsof|ip\s+(a|addr|route|link|neigh)|ifconfig|ping|traceroute|nslookup|dig|env|printenv|lsblk|blkid|lscpu|lsmod|modinfo|stat|file|wc|sort|uniq|awk|sed(?!\s+-i)|curl\s+(-[^\s]*\s+)*-?[sI]|wget\s+--spider|kill\s+-0|mount\b)\b/;

export function analyzeCommand(command: string): CommandSafety {
  const text = command.trim();
  if (!text) return { risk: 'blocked', label: '空命令', reason: '命令为空' };
  for (const [pattern, reason] of BLOCKED) {
    if (pattern.test(text)) return { risk: 'blocked', label: '已阻止', reason };
  }
  for (const [pattern, reason] of DANGER) {
    if (pattern.test(text)) return { risk: 'danger', label: '高风险', reason };
  }
  if (READ_HEAD.test(text)) {
    // 多段命令里只要出现写入/变更关键字就升级为写入
    if (/[;&|]\s*[^ ]|\b(rm|mv|cp|tee|sed\s+-i|systemctl\s+(start|restart|stop|enable|disable)|docker|kubectl|apt|yum|dnf|pip|npm|crontab|useradd|chmod|chown|kill|pkill)\b|[>]/.test(text)) {
      return { risk: 'write', label: '写入/变更', reason: '包含管道/多段命令或变更操作' };
    }
    return { risk: 'read', label: '只读' };
  }
  return { risk: 'write', label: '未知命令', reason: '无法判定为只读命令，请仔细确认' };
}

/** 提取 AI 回复中所有 ``` 代码块里的命令。 */
export function extractCommands(content: string): string[] {
  const commands: string[] = [];
  const re = /```[^\n]*\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const command = match[1].trim();
    if (command) commands.push(command);
  }
  return commands;
}

/** 自动执行模式下跳过长交互/长驻命令（top、tail -f、ping 无 -c、bash 等）。 */
export function isInteractiveCommand(command: string): boolean {
  const trimmed = command.trim();
  const first = trimmed.split(/\s+/)[0] ?? '';
  if (/^(htop|less|more|vim|vi|nano|watch|su|telnet|ftp|sftp|minicom|screen|tmux)$/.test(first)) return true;
  if (first === 'top') return !(/\s-b\b/.test(trimmed) && /\s-n\s*\d+/.test(trimmed));
  if (/^(tail|journalctl)$/.test(first)) return /\s(-f|--follow)\b/.test(trimmed);
  if (first === 'ping') return !/\s-c\s*\d+/.test(trimmed);
  // 带远程命令（或 BatchMode=yes）的 ssh 是一次性执行的，不算交互式
  if (first === 'ssh') return !(/\s['"][^'"]+['"]/.test(trimmed) || /BatchMode=yes/i.test(trimmed));
  if (/^(bash|sh|zsh|python|python3|node)$/.test(first)) return !/\s-c\s/.test(trimmed);
  if (/^(mysql|psql|redis-cli)$/.test(first)) return !/\s(-e|--execute|-c)\s/.test(trimmed);
  return false;
}
