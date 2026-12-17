# 前端架构（借鉴 Lens 的轻量版本）

目标是让功能不再都堆在 `App.tsx`，同时避免引入 Lens 那套较重的 MobX + injectable 体系。

## 分层

```
web/src/
  core/                    框架无关的基础能力
    commands.ts            全局命令注册表、最近使用、命令执行
    persisted.ts           带版本与迁移的 localStorage 状态
  features/                按业务拆分的功能模块
    command-palette/       命令面板，只消费注册表
    sftp/                  SFTP 面板及其持久化状态
    terminal/              本地 PTY 终端
  App.tsx                  组合根：组装状态、注册命令、渲染工作区
```

## 命令注册表

- 功能模块调用 `registerCommands([...])` 注册命令，返回注销函数。
- `CommandPalette` 只负责搜索、分组、最近使用和触发，不直接依赖 App 状态。
- App 作为组合根，把集群、命名空间、SSH 主机、资源视图、全局操作注册成命令。
- 需要上下文状态的命令在 `useEffect` 中注册，依赖变化时自动注销旧命令并重新注册。
- 最近使用命令通过 `persisted` 存储，跨重启保留。

新增命令示例：

```ts
useEffect(() => {
  return registerCommands([
    {
      id: 'terminal:local',
      group: '终端',
      label: '打开本地终端',
      run: () => openLocalTerminal(),
    },
  ]);
}, [openLocalTerminal]);
```

## 持久化状态

`createPersistedState` 使用统一信封：

```json
{ "v": 1, "d": "<业务数据>" }
```

- 旧版本裸 JSON 按版本 `0` 读取，通过 `migrate[0]` 升级。
- 读取失败、数据损坏、校验失败时回退到默认值。
- 内存中数据仍然由组件 `useState` 管理，持久化只负责读写与迁移。

目前 SFTP 的书签、列宽、并行度都走这套存储；旧的 `localStorage` 数据会自动迁移。

## 后续演进

- 继续把 `SshTerminal.tsx`、资源列表、详情面板等拆成 `features/` 模块
- 增加命令/快捷键注册表和动作注册表
- K8s 资源、日志、终端统一为工作区标签与 Dock
- 给持久化数据增加更多版本迁移，避免升级后布局丢失
