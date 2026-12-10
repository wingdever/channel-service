# 配置结构与实例管理方案

## 目标

通道实例的配置按职责分为平台侧与消费侧，两段各自再分基础信息、凭据/推送与选项。凭据只保留平台接口要求的字段。消费侧的 `enabled` 决定实例是否开放 HTTP；关闭时实例只连接平台并把消息持久化到历史库。新增实例只要求平台信息、凭据与端口，使用独立弹层，不复用编辑表单。运行中实例可以在列表里切换暴露状态，不需要重启进程。

## 进程模型

- `pnpm run admin` 是常驻的管理进程，提供配置页面与启停 API。
- 每个实例是一个独立 OS 进程：一份平台连接、一份历史库、一把实例锁、以及可选的 HTTP 服务。
- 没有中心进程持有实例状态；对运行中实例的控制必须送达对应进程。

## 配置结构

### 顶层字段

| 字段 | 说明 |
|---|---|
| `id` | 实例标识，按 `<type>-<主凭据>` 生成，QQ 为 `qq-<appId>`。用于历史库文件名、去重文件、实例锁、环境变量前缀和 agent 发现清单。 |
| `platform` | 平台侧配置，描述连接与平台行为。 |
| `consumer` | 消费侧配置，可选，描述 HTTP 服务与消息推送。 |

### platform 段

#### basic

| 字段 | 说明 |
|---|---|
| `type` | 已注册驱动类型：`qq`、`feishu`、`yunhu`。 |
| `enabled` | 实例是否运行。为 `false` 时不建立平台连接。 |

#### credentials

| 平台 | 字段 |
|---|---|
| QQ | `appId`、`appSecret` |
| 飞书 | `appId`、`appSecret` |
| 云湖 | `botId`、`token` |

#### options

| 字段 | 说明 |
|---|---|
| `botId` | 平台返回的机器人 User.id，只读。QQ 由运行时从 `GET /users/@me` 获取并写回，获取失败则启动失败。 |
| `nickname` | 平台返回的 `username`，只读，用于管理页展示。 |
| `intents` | QQ 事件订阅位掩码，决定群消息、私聊与按钮回调是否送达。 |
| `qps` | 出站限速，每 `1000/qps` 毫秒发一条。 |
| `throttleMs` | 飞书消息投影的节流间隔。 |
| `mode` | 云湖接入方式：`ws` 或 `webhook`。 |

### consumer 段

#### basic

| 字段 | 说明 |
|---|---|
| `enabled` | 是否开放 HTTP 服务。该段存在且未写此字段时按 `true` 处理。 |
| `servicePort` | 新增实例时由程序从全局端口段 `18766`–`18799` 顺序取第一个空闲端口预填，用户可改。`0` 表示由系统分配空闲端口并写回；其它正整数表示固定端口。 |

#### delivery

| 字段 | 说明 |
|---|---|
| `enabled` | 总开关，`false` 表示完全不推 SSE。 |
| `conversations` | 会话名单，`mode` 为 `allow` 或 `deny`，`keys` 为会话 id 数组。 |
| `groupAtOnly` | 群聊只推 @机器人 的消息。 |
| `types` | 推送的消息类型，取 `text`、`attachment`。 |

未被推送的消息仍写入历史库，可通过 `/history` 读取。

### 状态判定

| 配置条件 | 运行行为 |
|---|---|
| `consumer` 段缺失 | 纯入库，不开放 HTTP |
| `consumer.basic.enabled` 为 `false` | 纯入库，不开放 HTTP |
| `consumer` 段存在且 `basic.enabled` 缺省或为 `true` | 开放 HTTP；新增实例时默认为 `true` |

## 运行行为

### 纯入库

- 建立平台连接，完成 token 交换、心跳、断线恢复与续传。
- 入站事件经过解析、准入与去重后写入 SQLite 历史库，按月归档、保留 90 天。
- 持有实例锁；管理端通过锁文件判断运行状态。
- 不创建 HTTP server，不生成 bearer token。
- 不推送 SSE，不处理按钮交互，不提供主动发送消息能力。
- 不写 `delivered_at`、`attempts`、`dead_lettered_at`；消息留在待推队列。

### 开放 HTTP

- 提供 `GET /messages/subscribe`、`GET /interactions/subscribe`、`GET /conversations`、`GET /history`、`POST /proactive`、`GET /health`。
- 消息先无条件写入历史库，再按 `delivery` 规则决定是否推送 SSE。
- `servicePort` 为 `0` 时，服务绑定空闲端口后把实际端口写回 `consumer.basic.servicePort`，重启复用该端口；管理端保存配置时保留该值。
- 鉴权使用 bearer token，服务默认只绑 `127.0.0.1`。

### 暴露热切换

- 管理端切换暴露时，先写入 `consumer.basic.enabled`，再从实例锁文件取 PID 发送 `SIGUSR1`。
- 实例进程收到信号后重读配置，按最新的 `enabled` 在进程内启动或关闭 HTTP 服务，不需要重启进程。
- 信号没有载荷，服务以配置文件为真值；多个信号合并时按最后一次配置状态生效。
- 只有 `enabled` 热生效；`servicePort` 与 `delivery` 的改动仍需重启实例。
- 管理端提示配置已写入；若信号丢失，用户可再次切换以重试。

### QQ 连接

- HTTP 接口地址 `https://api.bot.qq.com`；token 地址 `https://bots.qq.com/app/getAppAccessToken`。
- `appId` 与 `appSecret` 换取 `access_token`，有效期约 7200 秒，过期自动刷新，请求头为 `Authorization: QQBot <token>`。
- WebSocket 地址由 `GET /gateway/bot` 返回，不写死。
- 启动时调用 `GET /users/@me`，取 `id` 写入 `platform.options.botId`，取 `username` 写入 `platform.options.nickname`；调用失败则启动失败。
- 凭据环境变量覆盖名沿用 `CHANNEL_<实例ID>_<字段>`。

## 管理端交互

### 新增实例

独立弹层，与编辑表单不共用组件。字段包括：

1. 平台类型。
2. 该平台的凭据，QQ 只有 `appId` 与 `appSecret`。
3. `servicePort`，预填从 `18766`–`18799` 顺序取得的空闲端口，可改。
4. 开放 HTTP 勾选，默认勾选。

保存时生成 `id`，值为 `<type>-<主凭据>`；平台其它选项使用默认值。连接平台后，运行时写回 `botId` 与 `nickname`。

### 编辑实例

编辑表单分两大块，每块再分子区域：

- **平台连接**
  - 基础信息：`type`、`enabled`。
  - 凭据：按平台渲染 `appId`/`appSecret` 或 `botId`/`token`。
  - 选项：`botId`、`nickname`（只读）、`qps`、`throttleMs`、`mode`、`intents`。
- **开放服务**
  - 基础信息：开放 HTTP 开关、`servicePort`。
  - 消息推送过滤：`delivery` 的各字段。

保存时保留运行时写入的只读字段与 `servicePort`。

### 实例列表

- 显示实例 id、平台、平台启用状态与运行状态。
- 实例处于运行状态时，停止按钮之后显示暴露状态（`已暴露 :<端口>` 或 `仅入库`）与管理入口；点管理可切到该实例的「开放服务」编辑区。
- 暴露状态可直接切换：写入配置并向实例发 `SIGUSR1`，无需重启。

## 数据迁移

现有 `channels.json` 一次性迁移到嵌套结构，字段映射如下：

| 源字段 | 目标字段 |
|---|---|
| `type`、`enabled` | `platform.basic.type`、`platform.basic.enabled` |
| `credentials.appId`、`credentials.appSecret` | `platform.credentials.appId`、`platform.credentials.appSecret` |
| `credentials.botId` | `platform.options.botId` |
| `options.qps`、`options.intents`、`options.throttleMs`、`options.mode` | `platform.options.*` |
| `options.servicePort` | `consumer.basic.servicePort` |
| `options.delivery` | `consumer.delivery` |
| `trust` | 不迁移，当前没有消费方 |

迁移完成后服务与 admin 只读取新结构。agent 从 `channels.json` 的 `consumer.basic.servicePort` 发现实例，不保留旧路径的兼容读取。

## 实施步骤

1. 定义嵌套配置结构，编写一次性迁移，更新配置校验、环境变量覆盖与发现路径。
2. 改造 host 运行时：HTTP 服务变为可选且可运行时启停；纯入库时不写投递列；加入 `SIGUSR1` 处理。
3. 适配 CLI 的新配置路径、端口写回与平台身份写回。
4. 调整 QQ 驱动：凭据精简、平台身份获取与写回、HTTP base 切换。
5. 改造 admin：配置读写与校验、暴露切换 API、列表状态展示。
6. 改造页面：编辑表单分块分区、独立新增弹层、运行中实例的暴露管理。
7. 更新 agent 侧的发现路径为 `consumer.basic.servicePort`。
8. 补充测试与端到端冒烟验证。

## 验证

- 配置校验：三平台凭据字段、端口范围与冲突、消费段缺省行为。
- 迁移：旧实例迁移后字段完整，运行时只读字段保留。
- 纯入库：无 HTTP 端口与 token，消息落库、去重生效，投递列保持空值。
- 开放模式：SSE 推送与 ACK、`/proactive`、`/history`、端口自动分配写回与重启复用。
- 热切换：发送 `SIGUSR1` 后实例开/关 HTTP 成功，`servicePort` 与 `delivery` 改动仍需重启。
- 管理页：新增走独立弹层、编辑按两大块分区、运行中列表显示暴露状态并可切换。
- QQ 连接：新域名的 token 交换、`/users/@me`、`/gateway/bot` 与 WebSocket 连接。
