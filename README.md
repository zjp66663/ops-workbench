<div align="center">

# Ops Workbench / 运维工作台

**Kubernetes 控制台 × 多协议连接与终端工作台**

在同一个原生桌面应用里完成 K8s 排障、SSH、SFTP、Telnet、串口、VNC 与端口转发。

> 一句话介绍：面向 Windows 的一体化运维桌面工作台，集成 Kubernetes、SSH/SFTP、KVM、VNC、端口转发、本地文件搜索和 AI 排障。

[![Release](https://img.shields.io/github/v/release/zjp66663/ops-workbench?style=flat-square)](https://github.com/zjp66663/ops-workbench/releases/latest)
[![Release Workflow](https://github.com/zjp66663/ops-workbench/actions/workflows/release.yml/badge.svg)](https://github.com/zjp66663/ops-workbench/actions/workflows/release.yml)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white&style=flat-square)](https://www.electronjs.org/)
[![Node](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white&style=flat-square)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D4?logo=windows&logoColor=white&style=flat-square)](#下载安装)

</div>

![Ops Workbench 连接资产演示界面](assets/screenshots/connection-workbench.png)

## 简介

运维工作台是一个面向日常运维场景的桌面工作台。它既能像 Kubernetes IDE 一样管理多集群资源，也能像 SSH 工具一样管理主机、终端、文件传输、隧道和网络设备。

项目采用 **Electron + React + Node.js/TypeScript** 构建，内置本地服务。安装后双击即可使用，不依赖浏览器；同时保留服务端模式，方便在开发机或远程环境中通过浏览器使用。

核心特性：

- **Kubernetes 管理**：多集群、多命名空间、资源详情、YAML 编辑、日志、终端、指标、备份与还原
- **多协议连接**：本地终端、SSH、SFTP、SSH 隧道、Telnet、串口、VNC
- **SSH 可靠性**：自动重连、Keepalive、多级跳板机、系统 SSH Agent、OpenSSH 配置导入、密钥库、本地/远程/SOCKS5 转发、连接诊断
- **终端效率**：广播输入、终端内容搜索、多行粘贴确认、命令面板、快捷命令
- **资产管理**：统一连接右键菜单、收藏、最近连接、标签、备注和资产详情抽屉；嵌套资产文件夹与类型图标
- **快捷命令**：支持 `{{host}}`、`{{username}}`、`{{port}}`、`{{folder}}` 变量模板
- **自研本地搜索**：应用内置文件索引和查询，不依赖外部搜索程序，支持扩展名、路径、大小和目录筛选
- **应用更新**：标题栏文字入口自动检查 GitHub Release；点击“立即更新”自动下载安装包，提示重启后覆盖安装并自动启动新版本
- **运维效率**：命令面板、工作区标签、底部 Dock、服务器信息侧栏、端口转发管理
- **设置中心**：外观、启动与刷新、日志、终端、AI 助手、安全、权限诊断和关于分类展示，窗口固定尺寸
- **安全与备份**：应用锁、SSH 配置加密导入导出、更新安装包 SHA-256 校验
- **现代化界面**：深色 / 浅色主题、紧凑模式、响应式布局、可持久化的布局与偏好
- **原生体验**：真正 PTY 本地终端、自定义标题栏、Electron safeStorage 凭据加密、Windows 安装包

---

## 下载安装

最新 Windows 安装包发布在 GitHub Releases：

### [下载最新版本 →](https://github.com/zjp66663/ops-workbench/releases/latest)

安装包文件名：

```text
OpsWorkbench-Setup-1.2.7.exe
```

说明：

- 按用户安装，默认安装到用户目录，无需管理员权限
- 支持自定义安装目录、桌面快捷方式、开始菜单和卸载程序
- 卸载默认保留 `~/.k8s-console` 中的配置与加密凭据
- 当前未配置代码签名证书，Windows 可能提示“未知发布者”；请确认文件来源为本仓库 Release 页面

每次推送 `v*` 标签时，GitHub Actions 会在 Windows Runner 上自动构建安装包并创建 Release，工作流见 [`release.yml`](.github/workflows/release.yml)。

---

## 核心能力

### Kubernetes 控制台

- **多集群**：管理多个 kubeconfig，支持切换、重命名、移除、演示集群
- **多命名空间**：支持同时选择多个命名空间，列表自动合并去重
- **资源浏览**：Pod、Deployment、StatefulSet、DaemonSet、ReplicaSet、Job、CronJob、Service、Ingress、ConfigMap、Secret、PVC、PV、StorageClass、Node、Namespace、Event，以及自动发现的 CRD
- **实时刷新**：基于 watch / SSE 更新，支持开关与手动刷新
- **资源详情**：Overview、YAML 编辑、事件、日志流、容器终端
- **资源操作**：扩缩容、滚动重启、删除、Node cordon/uncordon、YAML 创建/更新
- **度量与概览**：CPU / 内存使用率、Pod 状态分布、节点信息、最近警告事件、历史趋势
- **备份还原**：按命名空间导出/导入资源清单，支持 JSON / YAML、dry-run 和依赖顺序
- **Helm 发布**：读取 Helm v3 release Secret，展示发布名称、状态、版本、Chart 和更新时间
- **安全中心**：轻量静态检查 Pod/Deployment 配置，包括 privileged、hostNetwork、hostPath、root 用户、latest 镜像和资源 limits
- **端口转发**：Pod / Service 端口转发，支持自动分配本地端口、保存规则、复制地址和浏览器打开
- **命令面板**：`Ctrl/Cmd + K` 快速跳转资源、集群、命名空间，搜索最近使用和操作
- **工作区标签**：K8s 资源标签按集群持久化，支持关闭当前/其他/右侧/全部标签

### 多协议连接工作台

| 连接类型 | 能力 |
|---|---|
| **本地终端** | node-pty + Windows ConPTY，支持 PowerShell、Tab 补全、Ctrl+C、全屏交互程序和中文输入输出 |
| **SSH** | 多主机分组和嵌套文件夹、资产类型图标（自动识别/手动选择）、密码/私钥/系统 SSH Agent 认证、多级跳板机、主机指纹校验、safeStorage 加密保存凭据、自动重连与心跳、多标签、分屏、同步输入、快捷命令 |
| **SFTP** | 双栏文件管理界面、多选、拖拽、递归目录上传下载、并行队列、字节级进度、取消传输、目录比对、可调列宽、在线编辑 ≤512KB |
| **SSH 隧道** | 本地转发、远程转发、动态 SOCKS5，自动分配本地端口，支持复用已保存 SSH 主机、系统和跳板机认证 |
| **Telnet** | TCP 连接、基础 Telnet 协商、窗口尺寸 NAWS 协商、xterm 终端 |
| **串口** | serialport 枚举串口，支持波特率、数据位、停止位、校验位，xterm 终端 |
| **VNC** | noVNC 嵌入、WebSocket → VNC TCP 代理、缩放手势/画面、VNC 密码按需输入，可选使用系统 safeStorage 加密保存 |

### 终端与运维体验

- **真正的 PTY**：本地终端通过 node-pty/ConPTY 提供原生交互体验
- **服务器信息面板**：SSH 终端左侧可展开的监控条实时展示 CPU、内存、磁盘、上传/下载速率；点击打开服务器概览，查看 CPU 核心、内存/Swap、磁盘、网络、系统与运行时间
- **底部 Dock**：终端与端口转发共享底部 Dock，可拖动高度、最大化和持久化状态
- **终端外观**：默认经典黑底白字，本地、SSH、容器终端可独立选择配色方案、字体、字号、行高、字符间距、光标样式与闪烁、回滚行数；支持关键词、IP、URL、MAC、数值和 Shell 脚本语法高亮
- **AI 排障助手**：支持 OpenAI 兼容 Chat Completions 接口，可配置多个供应商和模型，并通过当前 SSH 会话执行命令和分析输出
- **AI 配置**：统一位于「设置 → AI 助手」，支持多个 API 地址、多个模型、启用/停用模型和选择当前模型；配置保存后 AI 面板即时同步
- **SSH 诊断与恢复**：断线自动重连、连接测试、主机指纹、跳板机链路状态和可复用会话
- **广播输入**：选择多个 SSH 会话同步输入命令，支持 `Alt + 鼠标中键` 快速切换目标
- **终端搜索与安全粘贴**：搜索当前终端缓冲区，多行或长文本粘贴前确认预览
- **权限诊断**：检查当前 kubeconfig 对命名空间、节点、Pod、CRD 的访问能力
- **主题与密度**：明亮 / 暖纸 / 石墨金 / 深海蓝 / 松林绿 / 跟随系统；紧凑模式和普通模式

> **提示**：AI 排障助手默认具有较高命令执行权限，请只在可信环境使用，并自行控制是否开启自动执行。

### KVM 虚拟机管理

新增独立的 **KVM** 工作区，通过已保存的 SSH 主机连接远端 `qemu:///system`，直接调用 libvirt / virsh，不需要在目标机器安装额外 Agent。

- 自动发现 KVM 主机上的全部虚拟机
- 展示运行状态、vCPU、内存、UUID、开机自启等属性
- 支持启动、关机、重启、暂停、恢复和强制关机
- 支持开启/关闭开机自启
- 查看虚拟机详情、快照列表和完整 Domain XML
- 支持通过 SSH 转发的 VNC 控制台直接操作运行中的虚拟机
- VNC 控制台支持按需输入 VNC 密码并处理服务端认证请求
- 支持虚拟机快照创建、恢复和删除
- 支持修改虚拟机持久配置中的 vCPU 数量与内存大小
- 顶部提供统一磁盘转换入口，支持关机虚拟机磁盘与 KVM 主机本地磁盘文件：qcow2、raw、vmdk、vdi、vhdx、vpc，输出到新文件
- 复用「连接」模块已保存的 SSH 主机即可使用，支持密码保存和主机指纹校验
- 只读模式会阻止 KVM 启停和修改操作

使用前请在「连接」模块添加一台可通过 SSH 登录并安装 libvirt 的 Linux 主机，保存登录凭据后回到 KVM 工作区选择该主机。

### 本地文件搜索

独立的 **搜索** 工作区使用应用内置的本地文件索引，不依赖外部搜索程序：

- 后台扫描本地磁盘和用户目录，建立文件名、目录、大小和修改时间索引
- 支持 `ext:pdf`、`ext:exe;dll`、`path:D:\VMs`、`size:>100mb`、`/ad` 等筛选语法
- 支持文件名、目录、扩展名和路径关键词搜索
- 支持限定目录和返回数量
- 支持打开文件、在资源管理器中定位、复制完整路径
- 索引在后台建立，可在页面中查看状态和手动重建
- 并发扫描本地固定磁盘，跳过网络驱动器和系统目录
- 索引条目上限 150,000 条
- 索引文件保存在 `~/.k8s-console/local-search-index.json`

可选环境变量：

```text
K8S_CONSOLE_SEARCH_ROOTS      指定索引根目录，Windows 使用分号分隔
K8S_CONSOLE_LOCAL_INDEX_FILE  指定索引文件路径
```

---

## 快速开始

### 环境要求

- Windows 10/11（推荐）
- Node.js **22.18+**（推荐 24）
- pnpm

### 从源码运行（服务端模式）

```bash
pnpm install

# 内置演示集群，默认 http://127.0.0.1:8088
pnpm demo

# 连接真实集群
pnpm start -- --kubeconfig C:\Users\you\.kube\config --context prod

# 前端热更新（开发）
pnpm web:dev
```

### 构建桌面版

```bash
pnpm build:desktop
```

产物：

```text
dist-electron/OpsWorkbench/OpsWorkbench.exe
```

整个 `OpsWorkbench` 文件夹可以直接拷贝到其他 Windows 机器使用。

### 构建安装包

```bash
pnpm build:installer
```

产物：

```text
dist-installer/OpsWorkbench-Setup-1.2.7.exe
```

---

## 使用方式

### 模式切换

顶部全局导航用于切换四个工作区：

- **连接**：本地终端、SSH 主机、Telnet、串口、VNC、SSH 隧道
- **K8s**：集群管理、资源浏览器、集群概览、Helm 发布、安全中心
- **KVM**：通过 SSH 管理远端 libvirt/QEMU 虚拟机
- **搜索**：通过应用内置索引查找本地文件

### 新建连接

在「连接」模式的左侧栏使用新建连接图标，或点击 SSH 标签栏的「＋ 新会话」，可以选择：

```text
本地终端 / SSH / SSH 隧道 / Telnet / 串口 / VNC
```

SSH 主机支持文件夹分组。右键文件夹可以直接「新建连接」，分组会自动填入该文件夹，保存后主机出现在当前文件夹下。

### 端口转发

侧栏底部的端口转发入口，或命令面板搜索「端口转发管理」：

- 支持 Pod / Service
- 支持固定或自动本地端口
- 支持保存规则、启动、停止、复制地址、浏览器打开
- 规则按集群分别持久化

### 服务器信息

SSH 会话连接成功后，终端左侧会显示服务器信息面板：

- 点击面板打开「服务器概览」详细视图
- 每 5 秒通过 SSH 非交互通道采集 `/proc/stat`、`/proc/net/dev`、`/proc/meminfo`、`df` 等指标
- 不需要在远端安装 Agent

---

## 架构

布局设计说明见 [docs/layout-architecture.md](docs/layout-architecture.md)。

终端语法高亮的 token 分类和限制说明见 [docs/terminal-highlighting.md](docs/terminal-highlighting.md)。

前端壳层、弹窗和功能模块的分层约定见 [docs/frontend-architecture.md](docs/frontend-architecture.md)。

```mermaid
flowchart LR
  subgraph Client["Electron Renderer"]
    UI["React + Vite"]
    CMD["Command Registry"]
    FEAT["Feature Modules<br/>terminal / sftp / dock / helm / security"]
    XTERM["xterm.js"]
    VNC["noVNC"]
  end

  subgraph Main["Electron Main / Local Server"]
    HTTP["HTTP API"]
    WS["WebSocket Server"]
    K8S["Kubernetes Client"]
    SSH["ssh2 / SFTP / Tunnel"]
    PTY["node-pty / ConPTY"]
    SERIAL["serialport"]
    VNCPROXY["VNC TCP Proxy"]
    TELNET["Telnet TCP"]
  end

  UI --> CMD --> FEAT
  FEAT --> XTERM
  FEAT --> VNC
  FEAT --> HTTP
  FEAT --> WS
  HTTP --> K8S
  WS --> SSH
  WS --> PTY
  WS --> SERIAL
  WS --> VNCPROXY
  WS --> TELNET
```

分层说明：

- `web/src/core/`：命令注册表、版本化持久化状态等基础能力
- `web/src/features/`：命令面板、SFTP、终端、Dock、Helm、安全中心等业务功能
- `web/src/App.tsx`：组合根，负责组装状态、注册命令和渲染工作区
- `server/src/`：HTTP/WebSocket 服务、Kubernetes/SSH/SFTP/Telnet/串口/VNC 后端能力

更详细的前端架构约定见 [docs/frontend-architecture.md](docs/frontend-architecture.md)。

---

## 配置

### 命令行参数

```text
--port <port>           监听端口，默认 8088
--host <host>           监听地址，默认 127.0.0.1
--kubeconfig <path>     kubeconfig 路径
--context <name>        指定 context
--token <token>         访问 token（非回环监听时必填或自动生成）
--read-only             只读模式，拒绝所有写操作
--demo                  使用内置演示集群
--no-open               不自动打开浏览器
```

### 环境变量

| 变量 | 说明 |
|---|---|
| `K8S_CONSOLE_KUBECONFIG` | kubeconfig 路径 |
| `K8S_CONSOLE_CONTEXT` | 指定 context |
| `K8S_CONSOLE_PORT` | 监听端口 |
| `K8S_CONSOLE_HOST` | 监听地址 |
| `K8S_CONSOLE_TOKEN` | 访问 token |
| `K8S_CONSOLE_DEMO` | `1` 启用演示集群 |
| `K8S_CONSOLE_READ_ONLY` | `1` 启用只读模式 |
| `K8S_CONSOLE_NO_OPEN` | `1` 禁止自动打开浏览器 |
| `K8S_CONSOLE_SSH_FILE` | SSH 主机登记文件 |
| `K8S_CONSOLE_SSH_SECRETS_FILE` | SSH 加密凭据文件 |
| `K8S_CONSOLE_REQUEST_TIMEOUT_MS` | Kubernetes 请求超时时间 |
| `K8S_CONSOLE_SERVE_ONLY` | 桌面版仅启动本地服务，不打开窗口 |

### 数据目录

```text
~/.k8s-console/
  clusters.json          # 集群路径登记
  ssh-hosts.json         # SSH 主机登记
  ssh-secrets.json       # safeStorage 加密凭据
  ai-config.json         # AI 接口配置（Key 加密）
  ai-audit.jsonl         # AI 命令审计记录
```

---

## 安全说明

- Kubernetes 访问权限等同于当前 kubeconfig 用户；容器终端与 YAML 编辑需要对应写权限
- Secret 默认打码展示
- SSH 密码/私钥口令在桌面版通过 Electron `safeStorage`（Windows DPAPI）加密保存
- SSH 配置备份使用用户密码进行 scrypt + AES-256-GCM 加密，默认不包含密码、私钥内容和口令
- 应用锁使用本地 PBKDF2 派生密码哈希，用于离开电脑时快速锁定工作台
- 应用更新会校验 GitHub Release 提供的安装包 SHA-256 摘要，校验不一致会取消安装
- 页面粘贴的 kubeconfig 只保存在进程内存；路径导入只保存路径和显示名
- Telnet 为明文协议，建议仅在内网设备场景使用
- 串口与 VNC 需要相应硬件/网络目标；VNC 密码默认只在当前会话内存中使用，文件夹连接可勾选“保存密码”，通过 Electron safeStorage 加密保存，不写入 localStorage
- 本地服务默认监听 `127.0.0.1`；绑定非回环地址时会启用 token 校验
- 这是单用户桌面工具，没有多用户、RBAC 和审计后台；多人部署请前置认证代理

---

## 项目结构

```text
electron/                     Electron 主进程、预加载脚本、图标
server/src/                   HTTP/WS 服务与后端能力
  kube.ts                     Kubernetes 客户端封装
  ssh.ts                      SSH / SFTP / 隧道
  localfs.ts                  本地文件系统
  localterminal.ts            本地 PTY
  telnet.ts                   Telnet
  serial.ts                   串口
  vnc.ts                      VNC WebSocket → TCP 代理
  sshtunnel.ts                SSH 本地 / 远程 / SOCKS5 转发
  server.ts                   HTTP 路由与 WebSocket 升级
web/src/
  core/                       命令注册表、持久化
  features/
    command-palette/          命令面板
    sftp/                     SFTP 双栏与持久化
    terminal/                 本地终端、Socket 终端、VNC、新连接对话框
    dock/                     全局 Dock
    helm/                     Helm 发布视图
    security/                 安全中心
    k8s/                      工作区标签、列表偏好
    port-forward/             端口转发管理与规则持久化
  App.tsx                     组合根
  styles.css                  全局样式与主题
scripts/                      桌面版/安装包/冒烟测试脚本
tests/                        API 集成测试
```

---

## 测试与检查

```bash
pnpm typecheck
pnpm test
pnpm web:build
```

当前仓库包含 24 个自动化测试，覆盖 mock 集群 HTTP API、SSH 连接、本地搜索与部分后端逻辑。

---

## 已知限制

- SSH 隧道支持本地、远程和动态转发；规则持久化与启动时自动恢复仍在规划中
- Telnet 是明文协议；串口当前按文本模式收发，十六进制/二进制模式尚未提供
- VNC 基于 noVNC WebSocket 代理，尚未提供 TLS 代理和复杂认证方式
- Helm 目前是发布列表只读视图
- 安全中心是轻量静态检查，不替代专业安全扫描器
- CRD 提供通用列表与 YAML 编辑，没有为每个 CRD 自动生成专用表单
- 备份是资源清单备份，不是 etcd 快照或 PV 数据备份
- 安装包未做代码签名
- 单用户模式，没有多用户权限与审计后台

---

## 反馈

- Issue：<https://github.com/zjp66663/ops-workbench/issues>
- Releases：<https://github.com/zjp66663/ops-workbench/releases>

如果这个项目对你有帮助，欢迎提交 Issue 或直接改进代码。
