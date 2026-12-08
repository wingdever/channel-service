# channel-service

独立运行的 IM 通道服务。它持有平台连接、消息历史（SQLite WAL）和实例锁，对外只暴露 HTTP/SSE；agent core 是**另一个进程**的消费者，不共享代码。

从 agent 仓库拆出，原来 `channels/` + `lib/channel-*` + `services/channel-run/` 的全部实现现在归这里。

## 布局

```
packages/
  contract/       slot 契约 + 会话命名策略（零依赖，两个项目共用）
  platform-kit/   错误分类、鉴权策略、出站限速/重试队列、消息分片、直连 fetch
  host/           registry、manager、callback(HTTP/SSE)、inbound 管线、SQLite 历史、lock、token
  driver-qq/      QQ 驱动
  driver-feishu/  飞书 / Lark 驱动
  driver-yunhu/   云湖驱动
services/run/     CLI 入口、驱动表、systemd unit
```

依赖方向是单向的：`driver-* → host → contract / platform-kit`。`scripts/check-boundaries.mjs` 在 CI 里强制这一点。

## 和 core 的边界

只有协议，没有代码：

| 端点 | 方向 | 说明 |
|---|---|---|
| `GET /messages/subscribe` | 服务 → core | SSE，先发未确认快照再发增量 |
| `GET /interactions/subscribe` | 服务 → core | SSE，按钮点击、卡片回调 |
| `POST /proactive` | core → 服务 | 主动发消息；`{ok, sent, acked}` |
| `GET /health` | 任意 | `{status, features, deadLetters}` |

鉴权是 bearer token，来自 `$CHANNEL_SERVICE_TOKEN` 或 `$CHANNEL_SERVICE_DATA_DIR/channels/service-token`（0600）。服务默认只绑 `127.0.0.1`。

历史库 `channels/history-<instanceId>.db` 仍允许 core 以只读方式打开（SQLite WAL 跨进程支持一写多读）。这是一处**暂时保留的隐式契约**，见 `docs/MIGRATION.md` 的待办。

## 配置

```bash
cp config/channels.example.json ~/.channel-service/channels.json
node services/run/cli.js --channel wing-bot
```

凭据可用环境变量覆盖文件：`CHANNEL_<INSTANCE_ID>_<FIELD>`，例如 `CHANNEL_WING_BOT_APPSECRET`。

服务端点这一侧需要知道地址：

```bash
export CHANNEL_SERVICE_ENDPOINT=http://127.0.0.1:18766
export CHANNEL_SERVICE_TOKEN=$(cat ~/.channel-service/channels/service-token)
```

## 运行

```bash
npm install
npm run check          # 边界门禁
npm test               # 驱动 + host 全量测试
node services/run/cli.js --channel alice-qq --data-dir /var/lib/channel-service
```

数据目录默认 `~/.channel-service`（`--data-dir` 或 `CHANNEL_SERVICE_DATA_DIR` 覆盖），不再从仓库层级推断：

```
channels/channels.json            配置
channels/history-<id>.db          热历史（保留 90 天）
channels/dedupe-<id>.json         去重状态
channels/run-<id>.lock            实例锁
channels/service-token            HTTP bearer token
archive/<type>/<id>/YYYY-MM.db    归档月份
```

## 当前缺口

- `historySchemaVersion` 还没写进 `/health`，core 侧无法在启动时校验表结构
- 驱动内的交互态（`pendingActors` / `questionBatches` / `textWaits` / `replySeq`）仍在进程内存，重启后已发出的按钮全部失效
- 端口仍是「配置或 0（随机）」，多实例同机时没有冲突检测
- 飞书 `depsFor` 已改成懒加载 SDK，但还没测过「只装 QQ 时不解析 Lark SDK」的冷启动路径