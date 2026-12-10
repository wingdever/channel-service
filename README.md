# channel-service

独立运行的 IM 通道服务。它持有平台连接、消息历史（SQLite WAL）和实例锁，对外只暴露 HTTP/SSE；agent core 是**另一个进程**的消费者，不共享代码。

从 agent 仓库拆出，原来 `channels/` + `lib/channel-*` + `services/channel-run/` 的全部实现现在归这里。

## 命令

包管理用 pnpm（`packageManager: pnpm@12.15.0`），与 agent 仓库一致。

| 命令 | 作用 |
|---|---|
| `pnpm install` | 安装依赖、建立 workspace 链接、编译原生模块（better-sqlite3） |
| `pnpm run admin` | 启动本地配置前端（默认 `127.0.0.1:18770`），实例增删改、凭据、启停 |
| `pnpm start --channel <id>` | 启动一个通道实例（服务进程） |
| `pnpm test` | 驱动 + host + admin 全量测试 |
| `pnpm check` | 边界门禁（禁止跨仓库引用、包依赖越层） |

`pnpm start` 不传 `--channel` 时启动配置里第一个启用的实例。多个实例各开一个进程，或在 admin 页面点启停按钮（内部就是 spawn `services/run/cli.js --channel <id>`）。

## 配置前端

```bash
pnpm install
pnpm run admin
```

终端会打印访问地址和 bearer token。浏览器打开该地址，把 token 粘进页面右上角解锁。前端只绑 loopback，token 用服务共用的那一个（`--token` / `CHANNEL_SERVICE_TOKEN` / `channels/service-token` 三处，优先级从前到后）。

管理页能做的事：新增/编辑/删除实例、填凭据（明文回填）、设启用状态、启停实例。每个实例分两段：`platform.basic/credentials/options` 描述平台连接，`consumer.basic/delivery` 描述对 agent 的暴露。新增走独立弹层，只填平台类型、凭据与端口；`id` 按 `<type>-<主凭据>` 生成，`servicePort` 从 `18766`–`18799` 顺序取第一个空闲端口预填，可改；取消勾选「开放 HTTP 服务」即只入库不暴露。写入前校验 id 格式、type 是否为已注册驱动、端口冲突与字段类型；凭据允许为空。端口为 `0` 时由系统分配并写回 `consumer.basic.servicePort`，重启复用，admin 保存时保留。运行中实例可在列表里切换暴露：配置写入后向实例发 `SIGUSR1`，无须重启；端口与推送过滤的改动仍需重启。

也可用命令行直接跑实例：

```bash
pnpm start --channel wing-bot
pnpm start --channel alice-qq --data-dir /var/lib/channel-service
```

凭据可用环境变量覆盖文件：`CHANNEL_<INSTANCE_ID>_<FIELD>`，例如 `CHANNEL_WING_BOT_APPSECRET`。

## 消息推送过滤

哪些入站消息**主动推给 agent**（经 `/messages/subscribe`）由每个实例的 `consumer.delivery` 决定；未被推送的消息仍写入 history，agent 可通过 `/history` 主动读取。

```jsonc
"consumer": {
  "basic": { "enabled": true, "servicePort": 18766 },
  "delivery": {
    "enabled": true,                                  // false = 完全不推 SSE
    "conversations": { "mode": "allow", "keys": ["群id", "私聊openid"] }, // allow=只推名单内；deny=名单内不推
    "groupAtOnly": true,                              // 群消息只推 @机器人 的
    "types": ["text", "attachment"]                   // 推文本/附件；缺省或两者都列=任一满足
  }
}
```

规则按顺序判定，任一不满足即不推：总开关 → 会话名单 → 群聊 @ 过滤 → 消息类型。缺省值（无 `delivery` 或未指定的字段）：`enabled: true`、`groupAtOnly: true`（群聊只推 @机器人）、`types: ["text"]`（纯附件不推，附件仍写 history）。要推附件或普通群消息需显式配置 `types: ["attachment"]` / `groupAtOnly: false`。配置在实例**启动时读入**，改动后需重启该实例进程才生效；admin 页面可编辑。

`consumer` 段缺失或 `consumer.basic.enabled: false` 时，实例只连平台并把消息写入 SQLite 历史，不启动 HTTP、不生成 token、不推 SSE、不处理按钮交互。这种模式下不写投递标记，消息留在待推队列；以后开放 HTTP 时 agent 首次订阅会收到积压快照。运行中切换该开关不需要重启，发 `SIGUSR1` 即可。

QQ 全量群消息模式下，@机器人消息也会以 `GROUP_MESSAGE_CREATE` 事件到达（不是 `GROUP_AT_MESSAGE_CREATE`）。驱动用事件体 `mentions[].is_you === true` 识别这类消息并标记 `mentioned: true`，确保 `groupAtOnly` 不会误拦。

QQ 群的全量消息（不只 @）需要平台开放平台后台开启「接收所有消息」；intents 位 `1<<25` 同时覆盖群 @ 消息、全量群消息与私聊，代码侧无需切换 intents。

## 布局

```
packages/
  contract/       slot 契约 + 会话命名策略（零依赖）
  platform-kit/   错误分类、鉴权策略、出站限速/重试队列、消息分片、直连 fetch
  host/           registry、manager、callback(HTTP/SSE)、inbound 管线、SQLite 历史、lock、token
  driver-qq/      QQ 驱动
  driver-feishu/  飞书 / Lark 驱动
  driver-yunhu/   云湖驱动
  admin/          配置 API + 校验 + 进程管理（依赖 host）
services/
  run/            CLI 入口、驱动表、systemd unit
  admin/          配置前端 CLI 入口
ui/admin/         配置前端静态页（原生 JS/CSS，零依赖）
```

依赖方向单向：`driver-*` 与 `admin → host → contract / platform-kit`。`pnpm check` 强制这一点。

## 和 core 的边界

只有协议，没有代码：

| 端点 | 方向 | 说明 |
|---|---|---|
| `GET /messages/subscribe` | 服务 → core | SSE，先发未确认快照再发增量 |
| `GET /interactions/subscribe` | 服务 → core | SSE，按钮点击、卡片回调 |
| `GET /conversations?instanceId=X` | core → 服务 | 只读会话列表（conversationKey / count / lastAt） |
| `GET /history?instanceId=X&conversationKey=Y` | core → 服务 | 只读会话历史，供 agent 的手动对话视图 |
| `POST /proactive` | core → 服务 | 主动发消息或 ACK；`{ok, sent, acked}` |
| `GET /health` | 任意 | `{status, features, deadLetters}` |

鉴权是 bearer token，来自 `$CHANNEL_SERVICE_TOKEN` 或 `channels/service-token`（0600）。服务默认只绑 `127.0.0.1`。

历史库 `channels/history-<instanceId>.db` 仍允许 core 以只读方式打开（SQLite WAL 跨进程支持一写多读）。这是一处**暂时保留的隐式契约**，见 `docs/MIGRATION.md`。

## 数据根

数据根默认本仓库根（从 `packages/host` 上溯两级），`--data-dir` 或 `CHANNEL_SERVICE_DATA_DIR` 可覆盖给容器/系统部署。运行时文件都落在仓库内、被 `.gitignore` 挡住：

```
channels.json                     实例配置（真值）
channels/history-<id>.db          热历史（保留 90 天）
channels/dedupe-<id>.json         去重状态
channels/run-<id>.lock            实例锁
channels/service-token            HTTP bearer token
archive/<type>/<id>/YYYY-MM.db    归档月份
```

agent 知道本仓库位置后直接读 `channels.json` 的实例清单，从 `consumer.basic.servicePort` 获取端口来发现通道；凭据留在本仓库，不复制给 agent。

## 当前缺口

- `historySchemaVersion` 还没写进 `/health`，core 侧无法在启动时校验表结构
- 驱动内的交互态（`pendingActors` / `questionBatches` / `textWaits` / `replySeq`）仍在进程内存，重启后已发出的按钮全部失效
- admin 已校验 servicePort 冲突，但服务实例进程自身仍不检测端口占用（端口被别的程序占用时启动失败）
- 飞书 `depsFor` 已改成懒加载 SDK，但还没测过「只装 QQ 时不解析 Lark SDK」的冷启动路径
