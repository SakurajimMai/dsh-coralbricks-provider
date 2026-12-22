# Coral Bricks

非官方的 DeepSeek Harness 模型提供方插件，对接 CoralBricks 的 OpenAI 兼容推理接口。仿照 dsh-commandcode-provider 实现，与 Coral Bricks 无关联。

项目仓库：https://github.com/SakurajimMai/dsh-coralbricks-provider

## 功能

- 注册 `coralbricks` 模型路由，并在 Models 设置页显示 **Coral Bricks** 卡片。
- 区分 **API 模式**（按量付费 Key：预付费余额、按 token 计费）与**订阅模式**（按月固定订阅：不限 token、默认同一时间一个请求、支持多通道并发配置）。订阅模式隐藏余额、显示订阅计划卡片、提供方显示为 `Coral Bricks (Subscription)`，并默认把并发请求排队到单通道。
- 流式 Chat Completions：正文、推理（`reasoning_content` / `reasoning` / `reasoning_details`）、工具调用、用量与已分类错误。
- 直接拉取实时 `GET /v1/models` 目录（无 Key 返回公开目录，带 Key 返回该 Key 启用的子集），去掉 `coralbricks/` 命名空间前缀并读取上下文、最大输出、输入模态、推理、价格与生命周期状态。目录按接口地址与 Key 指纹缓存在内存与 `~/.coralbricks/models-cache.json`，不硬编码静态模型表。
- 新增 **Coral Bricks** 设置页：计费模式选择、只写 API Key（凭据存储）、API 地址、客户端并发上限、连通性测试、来自 `GET /v1/quota` 的预付余额（仅 API 模式）、按模型显示开关、自定义显示名、上下文窗口覆盖、输出上限与 `prompt_cache_key` 开关。
- 新增 `/coralbricks` 命令，输出计费模式、预付余额（API 模式）与实时目录/可见模型数量。

## 使用

1. 安装插件（`dsh plugin --profile web add dsh-coralbricks-provider`）后打开 **设置 → Coral Bricks**。
2. 粘贴在 https://www.coralbricks.ai/api-keys 创建的 Key（或在启动 DSH 前导出 `CORAL_API_KEY`）并保存。
3. 在模型选择器的 **Coral Bricks** 下选择模型，或 `/model coralbricks/<model-id>`。

配置位于 `$DSH_HOME/settings.yaml` 的 `llm-coralbricks:` 段；API Key 通过 DSH 凭据存储保存。请按 Key 类型设置 `mode: api` 或 `mode: subscription`；公开 API 不返回 Key 的模式，因此需要显式选择。

## 限制

- 仅 Chat Completions（不使用 Responses API 与后台模式）。
- 没有浏览器登录、多账号轮换、web search provider，也暂未提供输入框/会话费用读数。
- 只有实时目录条目宣告支持图片输入时才启用图片。
- ZDR 是 CoralBricks 控制台的账号/Key 级策略，不是每请求请求头。

## 权限

聊天、目录、余额与探测请求会携带 Bearer Key 发往配置的 `apiBase`。浏览器通过 Host 端 Typert Remote 读取目录与余额事实，永远拿不到 Key。插件不记录请求体与响应内容。
