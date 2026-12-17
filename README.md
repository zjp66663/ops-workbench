# k8s-console

一个自托管的 Kubernetes 图形化管理工具，提供两种形态：

- **桌面版（推荐）**：Electron 独立窗口应用，双击 `K8sConsole.exe` 直接使用，不打开浏览器。
- **服务端模式（开发/远程访问用）**：`npm run demo` / `npm start` 起一个本地 Web 服务。

界面全中文：左侧是集群栏与资源导航，默认进入**集群概览**（节点/Pod/工作负载/Service 统计、Pod 状态分布、节点信息、最近警告事件、最近 Pod），资源列表支持排序、过滤、实时刷新，详情抽屉提供概览、YAML 编辑、事件、日志流和容器终端。

## 桌面版（EXE）

```bash
pnpm install          # 或 npm install
npm run build:desktop # 构建前端 + 服务端 + 组装 Electron 应用
```

产物：`dist-electron\K8sConsole\`，双击其中的 **K8sConsole.exe** 即可运行；整个文件夹可拷贝到其他 Windows 机器。

安装包（electron-builder + NSIS）：

```bash
npm run build:installer  # 生成 dist-installer\OpsWorkbench-Setup-1.2.0.exe
```

安装包为按用户安装（默认装到用户目录，无需管理员），支持自选安装目录、桌面/开始菜单快捷方式、卸载程序；卸载默认保留 `~/.k8s-console` 配置与加密凭据。与桌面版一样未做代码签名，Windows 可能提示未知发布者。安装版安装的 exe 名为「运维工作台.exe」。

- 启动时自动读取 `KUBECONFIG` 或 `~/.kube/config`，连不上时显示「添加集群」界面；
- 也可以在页面里点「＋ 添加」导入任意多份 kubeconfig（路径 / 文件 / 粘贴），左侧集群栏切换、✎ 重命名、× 移除；
- **填写路径**添加的集群会记录路径到 `~/.k8s-console/clusters.json`（不存凭据），下次启动自动恢复；
- 桌面版支持环境变量：`K8S_CONSOLE_KUBECONFIG`、`K8S_CONSOLE_CONTEXT`、`K8S_CONSOLE_DEMO=1`、`K8S_CONSOLE_PORT`；命令行传参请写成 `K8sConsole.exe -- --kubeconfig ...`；
- **客户端设置**（左下角齿轮）：主题（深色 / 浅色 / 跟随系统）、紧凑模式、启动默认视图、实时刷新（watch）开关、日志默认跟随与尾行数、终端默认 Shell；全部自动保存在本机；
- **双模块隔离（K8s / SSH）**：侧栏顶部的模式开关用于切换模块，选择会被记住。**K8s 模式** 只显示集群连接栏和 K8s 资源导航（概览、K8s 集群管理、各类资源）；**SSH 模式** 只显示 SSH 主机连接栏和主机列表，不显示 K8s 连接、命名空间、资源导航，也不加载 K8s 元数据。**SSH 主机** 支持分组、密码或私钥文件认证、主机指纹校验（首次记录、之后校验）和应用内终端（占满右侧主区域，支持全屏、密码不落盘）。命令面板（Ctrl+K）按当前模块过滤可用命令（交互参考了 HexHub 等 SSH 管理工具的主机分组、快速连接思路）。
- **SSH 会话增强（MobaXterm 风格）**：多标签会话（同一主机复用已有标签）、会话内 SFTP 文件面板（浏览、上传/下载、在线编辑 ≤512KB 文本、重命名、删除、新建文件夹，单文件上限 30MB）；主机会话支持**文件夹分类**（侧栏 SSH 分组里新建/重命名/删除文件夹、折叠展开，主机按分组归入文件夹，未分组主机显示在「未分组」，删除文件夹只解除分类不删主机；可拖拽主机到文件夹或「未分组」完成移动）；主机编辑支持**保存密码/私钥口令**，桌面版使用 Electron safeStorage（Windows 上为 DPAPI）加密存到 `~/.k8s-console/ssh-secrets.json`，仅当前系统用户可解密，连接时自动登录，可在编辑主机时取消勾选删除。暂未包含 X11 转发、RDP/VNC、Telnet、串口、宏录制等 MobaXterm 高级功能。
- **AI 排障助手**（SSH 终端顶部 AI 按钮）：在 SSH 会话内打开 AI 面板，配置任意 OpenAI 兼容 Chat Completions 接口（API 地址 / 模型 / API Key，Key 用 safeStorage 加密保存在 `~/.k8s-console/ai-config.json`）。AI 采用 OpenAI tools/function calling（`run_shell`）Agent 循环：模型返回 tool_calls → 通过当前 SSH 会话的非交互 exec 通道执行 → stdout/stderr/退出码以 tool 消息回传模型 → 继续分析直到给出结论；同时兼容只返回 ```bash 代码块的手动执行。AI 回复按 Markdown 渲染（标题/加粗/列表/表格/代码块），代码块头部显示语言与「复制」按钮，输入区底部显示模型来源。**权限默认全部放开**：已删除只读模式；默认勾选「允许执行 AI 命令」「完全权限」「自动执行」，AI 会自主执行所有命令（含写操作、重启、安装、破坏性命令），最多 30 轮，可随时取消「自动执行」逐条手动确认或取消「完全权限」恢复阻止破坏性命令/交互式命令检查；命令以当前 SSH 账号权限执行并显示身份（root 警告）；终端输出作为不可信数据写入系统提示；可关闭「附带终端输出」不上传上下文；已执行命令记录到 `~/.k8s-console/ai-audit.jsonl`（permission=full/auto/normal）。
- **HexHub 开源版风格 UI**：参考 GitHub 开源项目 EdikKing/hexhub（Nuxt + Vuetify，README 声明 LGPL-3）的交互布局（未复制其源码）：SSH 连接列表改为可过滤表格（名称/主机/端口/用户/认证/分组/操作），会话顶部提供「快捷命令」菜单（内置常用命令 + 自定义快捷命令持久化保存）和「信息」服务器信息侧栏（主机名、运行时间、负载、内存/根分区使用率，15s 自动刷新，经 SSH exec 通道采集）。
- **权限诊断**（设置 → 权限诊断）：展示当前 context / 用户 / 服务器，并逐项检查命名空间、节点、Pod、CRD 的读取权限；
- 每个集群会记住上次使用的视图与命名空间，下次切换回来时自动恢复；
- 窗口大小、位置与是否最大化会自动记住，下次启动恢复；
- 如果从带 `ELECTRON_RUN_AS_NODE=1` 的环境（例如某些终端）启动，请用目录里的 **start.cmd**，它会先清掉这个变量再启动窗口版；
- exe 未做代码签名，Windows 可能提示「未知发布者」；Electron 版是约 330 MB 的文件夹（含 Chromium），不是单文件。

## 服务端模式（浏览器 / 开发）

```bash
npm run demo          # 内置演示集群，http://127.0.0.1:8088
npm start -- --kubeconfig C:\Users\you\.kube\config --context prod
npm run web:dev       # Vite 热更新（5173 代理 8088）
```

参数与桌面版共用：`--port`、`--host`、`--kubeconfig`、`--context`、`--token`、`--read-only`、`--demo`、`--no-open`。默认只监听 `127.0.0.1`；绑定非回环地址时会自动生成访问 token 并打印。

## 功能

- **多集群**：最左侧集群栏管理多个 kubeconfig，一键切换、重命名、移除；每个集群内多 context 时显示上下文切换。
- **概览**：节点/Pod/工作负载/Service 统计卡片，Pod 状态分布柱条，节点表，最近警告事件，最近 Pod。
- **资源量**：接入 metrics-server 时显示集群/节点 CPU 与内存使用率，Pod 列表增加 CPU/内存占用列；概览页每 15 秒采样并绘制最近 15 分钟的 CPU/内存使用趋势（保持页面打开期间）。
- **命令面板**：`Ctrl+K` 快速跳转资源视图、切换集群/命名空间，或执行创建、刷新、主题切换、设置等操作。
- **备份与还原**（侧栏底部 ⤓ 图标或命令面板）：按命名空间导出常见资源清单为可还原的 JSON 或阅读用多文档 YAML，可选包含 Secret / CRD 与自定义资源 / 存储资源 / 系统命名空间；还原支持覆盖已有或跳过已存在、dry-run 预演，并按依赖顺序（Namespace → CRD → 存储 → 工作负载 → 自定义资源）逐个应用，自动清理 uid/resourceVersion/status/ownerReferences 等集群专属字段。**仅包含资源清单，不包含 etcd 快照、PV 实际数据与控制器内部对象（Pod/ReplicaSet、Event、Node 不导出）**。
- **资源浏览**：Pod、Deployment、StatefulSet、DaemonSet、ReplicaSet、Job、CronJob、Service、Ingress、ConfigMap、Secret、PVC、PV、StorageClass、Node、Namespace、Event；**自定义资源（CRD）** 自动从集群发现并出现在「自定义资源」分组；表格排序、搜索过滤、SSE 实时刷新。
- **详情与操作**：概览（容器/条件/地址/污点等）、YAML 编辑保存与复制、关联事件、Pod 日志流（选容器/follow/tail，支持复制与下载 .log）、内置终端（默认 Shell 可配置）、**端口转发**（Pod 与 Service 详情里均可一键映射到本机随机端口，Service 会自动选择一个 Running 的后端 Pod，可打开/停止）；扩缩容、滚动重启、删除、Node cordon/uncordon、YAML 创建/更新（支持 CRD 实例）。
- **内置演示集群**（`--demo` / `K8S_CONSOLE_DEMO=1`），不接真实集群也能体验全部功能。

## 连接真实集群

桌面版双击后如果 `~/.kube/config` 存在会直接连接；也可以：

1. 点左侧「＋ 添加」或侧栏「添加集群」；
2. 选择「填写路径」（运行程序的机器上的 kubeconfig 路径，支持 `~`）、「选择文件」（文件选择器）或「粘贴内容」；
3. 添加后自动切换，顶部提示「已连接集群：发现 N 个命名空间」。

只读测试可用内置 `view` 角色；扩缩容/重启/删除/编辑 YAML/终端需要对应写权限。EKS/GKE/AKS 的 `exec` 凭据要求 `aws`/`gcloud`/`az` 在 `PATH` 中。

## 安全说明

- 控制台以你的 kubeconfig 身份访问集群，权限等同于 kubectl；`exec` 终端可在容器内执行任意命令。
- Secret 数据默认打码，点「显示明文」才展示；`--read-only` 拒绝所有写操作。
- 桌面版只监听 `127.0.0.1`；服务端模式绑定非回环地址必须配置 token。
- 页面导入的 kubeconfig 只保存在进程内存；路径导入的只持久化路径与显示名，不含凭据。
- 这是单人工具，没有多用户/角色/审计；多人使用请在前面加认证代理。

## 目录结构

```
electron/main.cjs     桌面版主进程（启动内置服务 + 打开原生窗口）
server/src/
  index.ts          服务端/SEA 入口（参数解析、打印地址、按需打开浏览器）
  console.ts        startConsole()：CLI 与桌面版共用的启动逻辑
  config.ts         参数/环境变量与默认路径
  kube.ts           @kubernetes/client-node 封装（list/read/apply/scale/restart/watch/log/exec）
  registry.ts       多集群登记表（重命名、切换、路径持久化）
  resources.ts      支持的内置资源目录
  server.ts         HTTP 路由、SSE、日志流、WebSocket exec、静态资源
  demo.ts           内置 mock 集群（也用于集成测试）
  web-assets.ts     打包时嵌入的前端资源（平时为空）
web/src/
  App.tsx           布局、集群栏、侧栏、表格、创建弹窗
  Dashboard.tsx     集群概览
  Detail.tsx        详情抽屉（概览/YAML/事件/日志/终端）
  columns.tsx       各资源列定义
  icons.tsx         内置 SVG 图标
  styles.css        深色主题
tests/api.test.ts   18 个集成测试（mock 集群 + 真实 HTTP 服务 + mock SSH 服务器）
scripts/
  build-electron.mjs  打包桌面版（Vite + esbuild + Electron 组装）
  build-exe.mjs       旧方案：Node SEA 单文件 exe（打开浏览器）
  ui-smoke.mjs        jsdom 冒烟测试
```

## 测试与检查

```bash
npm run typecheck     # 服务端 + 前端 TypeScript 检查
npm test              # 18 个集成测试
npm run web:build     # 前端生产构建
npm run build:desktop # 桌面版打包
# 先启动服务（npm run demo 或桌面版 --serve-only），再跑：
BASE_URL=http://127.0.0.1:8088 node scripts/ui-smoke.mjs
```

## 已知限制

- CRD 只有只读式的浏览与通用 YAML 编辑/删除，不提供各 CRD 的专用列/表单。
- 资源用量依赖 metrics-server；没有时概览会显示提示，相关列不显示。
- 端口转发每次只映射一个端口（Pod 端口或 Service 端口）；Service 需有 selector；暂未提供固定本机端口的 UI。
- 备份是资源清单级别的备份（JSON/YAML），不是集群级的 etcd 快照/PV 数据备份；还原为逐个对象 apply，跨版本/跨集群时 CR、PV、Service 等可能需要人工检查。
- YAML 保存是整对象替换（非三方合并），并发修改会报冲突，重新加载即可。
- 演示集群的 `exec` 返回 501；连接真实集群后可用。
- 没有 Port-forward 与 metrics-server 图表；日志窗口只保留本次流式内容（tail 可调）。
- 桌面版未签名、无自定义 exe 图标（窗口/任务栏图标已设置）。
