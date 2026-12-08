# 从 agent 拆出：什么搬走了，什么留下了

拆出时间 2026-12-09，源仓库 `github.com/wingdever/agent`（HEAD `bd613e9`）。
本文记录映射关系和 agent 侧还需要做的改动，供两个仓库对齐使用。

## 搬到这里的内容

| 原路径（agent） | 新路径（本仓库） |
|---|---|
| `channels/contract.js` | `packages/contract/contract.js` |
| `channels/session-namespace.js` | `packages/contract/session-namespace.js` |
| `accounts/errors.js` | `packages/platform-kit/errors.js` |
| `accounts/auth/index.js`、`oauth-refresh.js` | `packages/platform-kit/auth/` |
| `accounts/outbound/queue.js`、`segment.js` | `packages/platform-kit/outbound/` |
| `accounts/registry-kit.js` | `packages/platform-kit/registry-kit.js`（去掉了目录扫描） |
| `lib/net/direct-fetch.js` | `packages/platform-kit/net/direct-fetch.js` |
| `channels/manager.js`、`callback.js` | `packages/host/` |
| `channels/inbound/{admission,dedupe,pipeline}.js` | `packages/host/inbound/` |
| `lib/channel-service/runtime.js` | `packages/host/runtime.js`（改名为 host 生命周期） |
| `lib/channel-history/*` | `packages/host/history/` |
| `lib/channel-lock.js`、`channel-token.js` | `packages/host/lock.js`、`token.js` |
| `lib/paths/index.js` | `packages/host/paths.js`（**语义变了**，见下） |
| `channels/qq/*` | `packages/driver-qq/` |
| `channels/feishu/*` | `packages/driver-feishu/` |
| `channels/yunhu/*` | `packages/driver-yunhu/` |
| `services/channel-run/cli.js` | `services/run/cli.js`（重写，见下） |
| `test/channels/**` 大部分 | `test/host/`、`test/{qq,feishu,yunhu}/`、`test/fake/` |

## 留在 agent 的内容

| 路径 | 为什么留下 |
|---|---|
| `lib/channel-send/` | core 侧 HTTP 客户端（`POST /proactive`），本来就是纯消费者 |
| `lib/channel-listen/` | core 侧 SSE 消费者 |
| `lib/channel-interactions/` | core 侧交互流消费者 |
| `lib/channel-service/mode.js` | core 侧读 endpoint / token 的配置解析 |
| `channels/inbound/sessions.js` | **embedded 专用**：它把消息变成 core 会话，还 import 了 `lib/agent-profile`。这是 core 的适配器，不是通道的实现 |
| `accounts/errors.js`、`outbound/queue.js` | `proxies/lark/` 也在用，不能整体搬。本仓库持有副本，两边允许各自演进 |

## 三处语义变更

**1. `paths.js` 不再推断仓库根。**
原来是 `PROJECT_ROOT = resolve(__dirname, "../..")`，数据落 `PROJECT_ROOT/data/...`。搬出后这个推断会指到包源码目录。现在改为显式输入：

```js
setDataRoot(dir)                     // CLI --data-dir
dataRoot()                           // $CHANNEL_SERVICE_DATA_DIR → ~/.channel-service
channelDataPath(file)                // <root>/channels/<file>
```

**2. `registry.js` 不再扫目录。**
`createChannels({ drivers, config, deps })` 接收显式驱动表，`services/run/drivers.js` 是唯一列出平台的地方。这样启动 QQ 不会再加载飞书 SDK。副作用：配置里出现未注册的 `type` 会直接报错，而不是「恰好有目录就加载」。

**3. 驱动可以贡献进程级依赖。**
新增可选导出 `depsFor({ instance, deps })`。飞书用它**懒加载** `@larksuiteoapi/node-sdk`——原来 `cli.js` 顶层 import 了 `sdk-connect.js`，导致任何通道启动都会解析 Lark SDK，这处耦合已消除。

## agent 侧还需要做的改动

这些没有在本仓库完成，因为它们要改 agent：

1. `launcher.js` 去掉 `createChannels` / `createChannelManager` 的 import，embedded 模式下线。启动时改为探测 `CHANNEL_SERVICE_ENDPOINT/health`，不通则通道不可用但不阻塞 core 启动。
2. `core/loops/builtins/channel-listen/run.js` 不再 import `channels/inbound/dedupe.js`，用本仓库的 `@channel-service/contract` + 自己的去重实现，或把 dedupe 也镜像一份到 core。
3. `channels/inbound/sessions.js` 移到 `lib/channel-consumer/`，`sessionIdFor` 改为从 `@channel-service/contract/session-namespace.js` 取（或镜像并加固定向量测试，防止两侧命名漂移）。
4. 删除 `channels/`、`lib/channel-service/runtime.js`、`lib/channel-history/`、`lib/channel-lock.js`、`lib/channel-token.js`。
5. `package.json` 摘掉 `@larksuiteoapi/node-sdk`、`better-sqlite3`（如果 core 没有其他用处；`better-sqlite3` core 可能还在用，需确认）。
6. `scripts/verify-channel-runtime.js` 改为只测 HTTP 契约，或整体搬到本仓库。
7. `test/channels/{manager,callback,contract,registry,history-*,inbound,qq,feishu,yunhu,fake}` 移除；`agent-binding-e2e`、`subscribe-e2e`、`outbound-e2e`、`engine-outbound-e2e` 保留在 agent，作为跨进程契约测试。

## 仍在两侧共享的隐式契约

`channels/history-<id>.db` 的文件路径和表结构。core 以只读方式打开它。目前**没有版本握手**：加字段、改类型都可能让 core 读到错数据。

短期建议：`/health` 返回 `historySchemaVersion`，core 启动时校验，不匹配就拒读。
中期建议：回放改走 `GET /history`，文件彻底变成服务私有实现。

## 数据迁移

老部署的 `agent/data/channels/` 下已有 history / dedupe / token / lock。切换时把这四类文件复制到新数据目录，**不要**把 lock 文件带过去（旧进程持有会误判占用）：

```bash
mkdir -p ~/.channel-service/channels
cp agent/data/channels/history-*.db agent/data/channels/dedupe-*.json agent/data/channels/service-token ~/.channel-service/channels/
cp agent/user/channels.json ~/.channel-service/channels.json
```