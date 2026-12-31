# dsh-coralbricks-provider

[English](./README.md) | **简体中文**

非官方的 [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/) **CoralBricks**（https://www.coralbricks.ai/）LLM 模型提供方插件，仿照 [dsh-commandcode-provider](https://github.com/mars-sea/dsh-commandcode-provider) 实现。

项目仓库：https://github.com/SakurajimMai/dsh-coralbricks-provider

> 社区集成。你需要自己的 CoralBricks 账号和 API Key（`cb_...`），并遵守 CoralBricks 的服务条款。本插件与 Coral Bricks 无关联，也未获其认可。

## 功能

- **模型路由**：在 Harness 的 LLM 接缝上注册 `coralbricks` 路由，使用 CoralBricks 的 OpenAI 兼容 Chat Completions 接口（`POST /v1/chat/completions`）。
- **两种计费模式**：**API 模式**（按量付费 Key：预付费余额、按 token 计费）与**订阅模式**（按月订阅 Key：不限 token、默认同一时间一个请求、支持多通道并发配置）。可在设置页或配置中选择模式；订阅模式显示订阅计划卡片而非余额、默认把并发请求排队为单通道，并把提供方显示为 `Coral Bricks (Subscription)`。
- **纯实时模型目录（无硬编码模型表）**：`GET /v1/models` 无 Key 即可公开读取，带 Key 时返回该 Key 启用的子集。插件自动去掉 `coralbricks/` 命名空间前缀，并动态解析 contract v2 字段：上下文长度、最大输出、输入模态（文本/图片）、推理能力、价格与生命周期状态。目录按 API 地址与 Key 指纹（SHA-256）隔离缓存，内存缓存 10 分钟、磁盘缓存 `~/.coralbricks/models-cache.json` 最多 24 小时。
- **模型选择器标注**：Fast / Standard / Value 档位徽章、实时价格描述、上下文窗口、输出上限、按模型能力宣告的图片输入，以及实时目录返回的推理档位。
- **设置页**：**设置 → Coral Bricks**，包含计费模式切换、只写 API Key、API 地址、客户端并发上限、连通性测试、预付余额（`GET /v1/quota`，仅 API 模式）、按模型显示开关、自定义显示名、上下文窗口覆盖、全局上下文窗口、输出上限与 prompt cache key 开关。
- **Models 页卡片**：在 Models 设置页用 Coral Bricks 卡片替换该命名空间的通用编辑器，提供 API Key 输入、当前模式与余额展示。
- **推理、工具与图片**：流式输出正文、`reasoning_content`（兼容 `reasoning` / `reasoning_details`）、OpenAI 工具调用（组装后严格校验 JSON 参数对象）、用量与错误；工具参数 schema 规范化为 object 根；assistant 历史回放 `reasoning_content`。
- **Prompt cache key**：按会话发送稳定的 `prompt_cache_key`（默认开启），帮助 CoralBricks 的自动前缀缓存命中同一对话。
- **状态命令**：`/coralbricks` 输出计费模式、预付余额（API 模式）与实时目录/可见模型数量。
- **错误分类**：HTTP 与流内 CoralBricks 错误映射到 Harness 失败码（`AUTH`、`QUOTA`、`RATE_LIMIT`、`MODEL_UNSUPPORTED`、`CONTEXT_WINDOW_EXCEEDED`、`INVALID_REQUEST`、`SERVER`、`TIMEOUT`、`TRANSPORT`）。

## 快速开始

| | |
|---|---|
| 仓库地址 | https://github.com/SakurajimMai/dsh-coralbricks-provider |
| DSH 版本 | `>=0.3.0-rc.2`（`engines.dsh: >=0.3.0-rc.2`） |
| Node.js | `>=24.9` |
| 安装（npm） | `dsh plugin --profile web add dsh-coralbricks-provider` |
| 配置文件 | `$DSH_HOME/settings.yaml` → `llm-coralbricks:` |
| API Key 环境变量 | `CORAL_API_KEY` |
| 状态命令 | `/coralbricks` |
| 多账号 | `accounts` 字典 / 设置页「其他账号」，按计划（如 Coding Agent Plan、Personal Unlimited）分路由 |
| Plan 模式 | DSH 0.4.0-rc.2+ 的 `/plan` 编码代理计划模式可直接使用，无需额外配置 |

### 获取 API Key

1. 在 https://www.coralbricks.ai/register 注册。
2. 在 https://www.coralbricks.ai/api-keys 创建 Key，形如 `cb_...`。
3. 在 **设置 → Coral Bricks → API Key** 填入（只写入 DSH 凭据存储，不会进入配置文件），或在启动 DSH 前导出 `CORAL_API_KEY`。

### 安装

从 npm 安装：

```sh
dsh plugin --profile web add dsh-coralbricks-provider
```

或从本地源码构建安装：

```sh
git clone https://github.com/SakurajimMai/dsh-coralbricks-provider.git
cd dsh-coralbricks-provider
npm install && npm run build
dsh plugin --profile web add "$(pwd)"
```

也可以在 Web GUI 的 **插件 → 添加插件** 中安装。若 DSH 提示需要重启，请重载或重启 Web 应用。之后设置导航会出现 **Coral Bricks**，**设置 → Models** 会出现 Coral Bricks 卡片。

## 配置

```yaml
llm-coralbricks:
  apiKeyEnv: CORAL_API_KEY           # 凭据引用（环境变量名）
  # apiKey: cb_...                   # 仅组合配置使用的明文；推荐用凭据存储
  apiBase: https://inference.coralbricks.ai/v1
  modelsCachePath: ~/.coralbricks/models-cache.json
  requestTimeoutMs: 300000           # 首字节超时
  streamIdleTimeoutMs: 300000        # 流读取停顿超时
  # visibleModels:                   # 可选白名单；不填显示目录全部模型
  #   - <model-id>
  # modelVisibility: { <model-id>: true }   # 按模型覆盖（设置页写入）
  # modelNames: { <model-id>: "自定义名称" }
  # contextWindow: 1048576           # 全局覆盖；界面支持 32K / 1M 简写
  # contextWindowOverrides: { <model-id>: 131072 }
  # maxOutputTokens: 131072          # 可选上限；不填＝不发送 max_tokens（网关默认）；0 也不发送
  promptCacheKey: true               # 按会话发送 prompt_cache_key（默认开启）
  lang: zh                           # /coralbricks 命令语言（zh | en）
  mode: api                          # api（按量付费）| subscription（订阅）
  # maxConcurrency: 1                # 客户端并发上限；默认：订阅 1，API 不限
```

`apiBase` 会去掉末尾斜杠；只填主机（如 `https://inference.coralbricks.ai`）会自动补上 `/v1`。含用户名或密码的 URL 会被拒绝——请使用凭据存储。

### 多账号（Coding Agent Plan / Personal Unlimited 等）

`accounts` 字典为每个账号生成一条独立模型路由（`coralbricks-<id>`），拥有自己的 Key、计费模式与该 Key 可用的模型子集，在选择器里按计划分别成组：

```yaml
llm-coralbricks:
  mode: subscription
  label: Personal Unlimited        # 默认账号（路由 coralbricks）的计划标注
  accounts:
    coding:                        # 路由 coralbricks-coding
      label: Coding Agent Plan
      mode: subscription
      apiKeyEnv: CORAL_CODING      # 缺省按 CORAL_API_KEY_<ID大写> 推导
    billing:                       # 路由 coralbricks-billing
      label: Pay As You Go
      mode: api
      apiKeyEnv: CORAL_BILLING
```

- 每个 Key 的可用模型以该 Key 的 `/v1/models` 为准，互不共享；余额（API 账号）也按账号分别查询。
- 新增/删除账号即时生效，无需重启；也可以直接在「设置 → Coral Bricks → 其他账号」里管理（添加、移除、计划标注、Key、并发），Models 页每个账号一张卡片，可整行移除。
- 顶层平铺字段继续配置默认账号（路由 `coralbricks`），旧的单一 Key 配置完全兼容。

### Key 解析顺序

1. 组合配置里的明文 `apiKey`（始终优先）。
2. 凭据引用（`apiKeyEnv`，默认 `CORAL_API_KEY`），经 DSH 凭据服务解析；无凭据服务的 headless profile 使用启动环境变量。
3. 没有其他回退（不读取外部 CLI 认证文件）。

### 上下文与输出

| 选项 | 作用 |
|---|---|
| `contextWindow`、`contextWindowOverrides` | 覆盖 Harness 计量与自动压缩所依据的上下文窗口。整数 token，范围 1 – 10,000,000；界面支持 `32K` / `1M` 简写。 |
| `maxOutputTokens` | 可选上限。默认不发送 `max_tokens`，由 CoralBricks 采用模型默认输出预算并按 prompt 剩余空间自动调整。正数发送 `min(设置值, 模型上限)`；`0` 也不发送该字段。宿主显式传入的 `maxTokens` 会被限制在模型上限内。 |
| `promptCacheKey` | 在 Chat Completions 请求中发送 `prompt_cache_key`（会话 id，最多 512 字符）。CoralBricks 自动缓存前缀，稳定的 key 帮助同一对话的请求互相命中。 |
| `modelNames` | 按目录 id 自定义选择器显示名；模型 id、请求体、价格与排序不变。 |

## 计费模式：API 与订阅

CoralBricks 用同一网关提供两种计费方式。由于公开 API 不会返回 Key 属于哪种模式，插件提供显式切换：

| | API 模式（`mode: api`） | 订阅模式（`mode: subscription`） |
|---|---|---|
| Key | 按量付费 API Key | 订阅 Key |
| 计费 | 预付费余额，按 token 计费 | 按月固定订阅，不限 token |
| 余额 | 设置页与 `/coralbricks` 显示 `GET /v1/quota` 余额 | 不适用；界面隐藏，`/coralbricks` 跳过 |
| 并发 | 账户限制；默认无客户端上限 | 默认同一时间一个请求；插件自动排队到单通道（如有多通道可调高 `maxConcurrency`） |
| 模型 | 该 Key 的实时 `GET /v1/models` 返回结果 | 订阅 Key 的实时 `GET /v1/models` 返回结果 |
| 提供方显示名 | Coral Bricks (API) | Coral Bricks (Subscription) |

由于订阅 Key 默认同一时间只处理一个请求，插件的客户端通道队列会避免 DSH 的并行调用（例如主回合与会话标题请求）撞上 `429 concurrency_limit`；请求会一直排队到前一个流结束，等待期间也支持取消。

## 模型与价格

插件内**不硬编码**任何模型列表或静态价格表。可用聊天模型、能力（上下文窗口、最大输出、图片输入、推理能力）及每 1M tokens 价格均直接从实时 `GET /v1/models` 读取，并按接口地址与 Key 指纹分别缓存。非聊天模型（转写、语音、决策等）与已下线模型会自动从聊天选择器中过滤。

最新套餐与价格请以 CoralBricks 官网为准：
- 模型与价格：https://www.coralbricks.ai/pricing
- 订阅计划：https://www.coralbricks.ai/subscriptions

## 使用

### 模型选择器

安装并保存 Key 后，在模型选择器的 **Coral Bricks**（provider id `coralbricks`）下选择模型，或直接输入：

```text
/model coralbricks/<model-id>
```

### `/coralbricks`

```text
/coralbricks
```

输出计费模式以及实时目录/可见模型数量。API 模式还会输出预付余额与待结算金额（非零时）；订阅模式跳过余额并输出订阅说明。

### 设置 → Coral Bricks

- **计费模式**：在 **API 模式** 与 **订阅模式** 之间切换。
- **API Key**：只写输入框，已保存的 Key 只显示脱敏预览；保存经凭据接缝写入，清除会删除已存 Key 并刷新目录。
- **连接与余额**：API 地址覆盖、客户端并发上限、**测试连接**（`GET /v1/models`），以及 API 模式下来自 `GET /v1/quota` 的预付余额与刷新按钮。
- **模型**：按模型显示开关、自定义显示名、按模型上下文窗口覆盖、全局上下文窗口、输出上限与 `prompt_cache_key` 开关。**保存**会把全部暂存改动作为一次设置变更提交；**放弃**丢弃草稿。

## 说明与限制

- **仅 Chat Completions。** 不使用 CoralBricks 的 Responses API 与后台模式；插件是无状态 Chat Completions 客户端，Harness 的完整历史回放是唯一事实来源。
- **没有浏览器登录流程。** CoralBricks Key 在网页端创建；请粘贴 Key 或使用环境变量。
- **单账号。** 每次请求解析一个 Key（明文、凭据存储或环境变量），没有多账号轮换与按模型分配账号。
- **计费模式需手动选择。** CoralBricks 公开 API 不暴露 Key 的计费模式，插件无法自动识别；请在设置页或配置中选择 `api` 或 `subscription`。
- **暂无会话费用读数。** 用量会报告给 Harness（互不重叠的输入/缓存读取/输出计数），实时目录带有单价，但插件尚未添加输入框旁费用估算或会话费用投影。
- **没有 web search provider。** CoralBricks 未提供文档化的 web-search 接口，插件不注册搜索提供方。
- **图片输入由模型决定。** 只有实时 `/v1/models` 宣告支持图片输入的模型才会被启用图片输入；纯文本路由会收到确定性的占位文本。视频输入不在 Harness 模态词表内，未对外暴露。
- **推理回放**：历史 assistant 消息带有 `reasoning_content` 时原样回放；不会为缺失的推理合成占位符。
- **ZDR** 是 CoralBricks 账号/Key 级策略，不是每请求请求头；请在 CoralBricks 控制台配置。
- **离线目录**：在既无本地缓存又无法访问 `/v1/models` 时，初始目录为空，待网络恢复后自动拉取；成功拉取后每个接口地址 + Key 指纹会保留最多 24 小时的本地磁盘缓存。

## 权限与隐私

- 聊天请求、模型列表、余额查询与连通性探测会携带 Bearer Key 发往配置的 `apiBase`。
- 插件读写 `modelsCachePath` 处的模型缓存（仅记录接口地址与 Key 的 SHA-256 指纹，不保存明文 Key），并通过 DSH 凭据存储保存 API Key。
- 浏览器永远拿不到 API Key；设置页通过 Host 端 Typert Remote（`coralbricks/models`、`coralbricks/quota`、`coralbricks/probe`）读取目录与余额。
- 插件不记录请求体与响应内容。

## 开发

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --import tsx --test tests/**/*.test.ts tests/**/*.test.tsx
npm run build       # tsdown -> lib/index.js + lib/client.js
npm run test:pack   # 校验 package.json 导出与打包必需文件
```

本地构建试用：`dsh plugin --profile web add "$(pwd)"`。修改 `src/` 后重新 `npm run build` 并重载/重启 profile。

包导出插件根入口、`/client`、`/locale/*.json` 与 `/package.json`。

## 许可证

MIT — 见 [LICENSE](./LICENSE)。部分实现模式参考 [dsh-commandcode-provider](https://github.com/mars-sea/dsh-commandcode-provider)（MIT）；见 [NOTICE](./NOTICE)。
