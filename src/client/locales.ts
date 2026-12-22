/**
 * Copy for the Coral Bricks settings page and Models-page card.
 *
 * @module dsh-coralbricks-provider/client/locales
 */

import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { DEFAULT_API_BASE } from '../limits.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'settings.coralbricks': CoralSettingsKey
  }
}

/** Dictionary keys of the Coral Bricks settings page. */
export type CoralSettingsKey =
  | 'nav'
  | 'title'
  | 'subtitle'
  | 'loading'
  | 'unavailable'
  | 'readOnly'
  | 'apiKeySection'
  | 'apiKeyLabel'
  | 'apiKeyPlaceholder'
  | 'apiKeyConfigured'
  | 'apiKeyMissing'
  | 'apiKeyUnknown'
  | 'apiKeyPreview'
  | 'apiKeyHint'
  | 'apiKeySave'
  | 'apiKeyClear'
  | 'apiKeySaved'
  | 'apiKeyCleared'
  | 'apiKeyFormat'
  | 'connectionSection'
  | 'apiBaseLabel'
  | 'apiBasePlaceholder'
  | 'apiBaseHint'
  | 'apiBaseInvalid'
  | 'quotaSection'
  | 'balanceLabel'
  | 'pendingLabel'
  | 'quotaRefresh'
  | 'quotaNotConfigured'
  | 'quotaUnavailable'
  | 'quotaUpdated'
  | 'probe'
  | 'probeOk'
  | 'probeFailed'
  | 'probing'
  | 'modelsSection'
  | 'modelsHint'
  | 'modelsSelected'
  | 'showAll'
  | 'visible'
  | 'displayName'
  | 'contextOverride'
  | 'maxOutputTokens'
  | 'maxOutputTokensHint'
  | 'maxOutputTokensPlaceholder'
  | 'promptCacheKey'
  | 'promptCacheKeyHint'
  | 'contextWindow'
  | 'contextWindowHint'
  | 'pricing'
  | 'noModels'
  | 'catalogFailed'
  | 'retry'
  | 'save'
  | 'discard'
  | 'saving'
  | 'saved'
  | 'saveFailed'
  | 'conflict'
  | 'invalidField'
  | 'format'
  | 'tooSmall'
  | 'tooLarge'
  | 'modeSection'
  | 'modeApi'
  | 'modeSubscription'
  | 'modeApiHint'
  | 'modeSubscriptionHint'
  | 'subscriptionTitle'
  | 'subscriptionPrice'
  | 'subscriptionUnlimited'
  | 'subscriptionConcurrency'
  | 'subscriptionModels'
  | 'subscriptionBalanceNote'
  | 'maxConcurrencyLabel'
  | 'maxConcurrencyHint'
  | 'maxConcurrencyUnlimited'
  | 'cardTitle'
  | 'cardConfigured'
  | 'cardMissing'
  | 'cardBalance'
  | 'cardOpenSettings'

/** Chinese dictionary. */
export const zh: Record<CoralSettingsKey, string> = {
  nav: 'Coral Bricks',
  title: 'Coral Bricks',
  subtitle: '非官方 CoralBricks 模型提供方：OpenAI 兼容推理接口、实时模型目录与预付余额。',
  loading: '正在读取配置…',
  unavailable: '当前配置无法读取（settings 命名空间未挂载或不可用）。',
  readOnly: '当前为只读配置，无法保存更改。',
  apiKeySection: 'API Key',
  apiKeyLabel: 'API Key',
  apiKeyPlaceholder: '粘贴 cb_ 开头的 API Key',
  apiKeyConfigured: '已配置',
  apiKeyMissing: '未配置',
  apiKeyUnknown: '状态未知',
  apiKeyPreview: '已保存：{preview}',
  apiKeyHint: '在 https://www.coralbricks.ai/api-keys 创建。密钥只写入凭据存储，不会出现在配置文件中。',
  apiKeySave: '保存密钥',
  apiKeyClear: '清除密钥',
  apiKeySaved: 'API Key 已保存。',
  apiKeyCleared: 'API Key 已清除。',
  apiKeyFormat: '密钥格式无效：只能包含可见 ASCII 字符且不能为空。',
  connectionSection: '连接与余额',
  apiBaseLabel: 'API 地址',
  apiBasePlaceholder: DEFAULT_API_BASE,
  apiBaseHint: '留空使用默认地址。只填主机时自动补上 /v1。',
  apiBaseInvalid: '请输入 http(s) 地址。',
  modeSection: '计费模式',
  modeApi: 'API 模式',
  modeSubscription: '订阅模式',
  modeApiHint: '按量付费：使用账户的预付费余额，按 token 计费；余额与价格以接口返回为准。',
  modeSubscriptionHint: '月度订阅：不限 token，默认同一时间一个请求（可加购第二条通道）；不使用预付费余额。',
  subscriptionTitle: '订阅计划',
  subscriptionPrice: '按月固定费率（价格与开通方式以 CoralBricks 官网为准）',
  subscriptionUnlimited: '不限 token，没有 token 计量与上限。',
  subscriptionConcurrency: '同一时间只处理一个请求；若开通了多通道，可在上方调整客户端并发上限。',
  subscriptionModels: '订阅 Key 可用的模型列表以实时 GET /v1/models 返回为准。',
  subscriptionBalanceNote: '订阅 Key 不使用预付费余额，因此这里不显示余额；请求费用也不按 token 单独计费。',
  maxConcurrencyLabel: '客户端并发上限',
  maxConcurrencyHint: '留空使用模式默认值：API 模式不限（由账户限制），订阅模式为 1。',
  maxConcurrencyUnlimited: '不限',
  quotaSection: '预付余额',
  balanceLabel: '余额',
  pendingLabel: '待结算',
  quotaRefresh: '刷新余额',
  quotaNotConfigured: '配置 API Key 后可查询余额。',
  quotaUnavailable: '余额查询失败：{message}',
  quotaUpdated: '更新于 {time}',
  probe: '测试连接',
  probeOk: '连接正常',
  probeFailed: '连接失败：{message}',
  probing: '正在测试…',
  modelsSection: '模型',
  modelsHint: '勾选要在模型选择器中显示的模型，可逐个设置显示名和上下文窗口。点击页面底部的“保存”后生效。',
  modelsSelected: '已选 {selected} / {total} 个模型',
  showAll: '全部显示',
  visible: '显示',
  displayName: '显示名',
  contextOverride: '上下文覆盖',
  maxOutputTokens: '单轮输出上限',
  maxOutputTokensPlaceholder: '默认',
  maxOutputTokensHint: '留空由 CoralBricks 使用模型默认输出预算并自动适配上下文；正数设置上限；填 0 也不发送该字段。',
  promptCacheKey: '发送 prompt_cache_key',
  promptCacheKeyHint: '按会话发送稳定的 prompt_cache_key，帮助 CoralBricks 命中自动前缀缓存。',
  contextWindow: '全局上下文窗口',
  contextWindowHint: '留空跟随模型目录。支持 32K / 1M 简写。',
  pricing: '输入 ${input} / 缓存 ${cache} / 输出 ${output} 每 1M tokens',
  noModels: '暂无模型目录。',
  catalogFailed: '模型目录读取失败：{message}',
  retry: '重试',
  save: '保存',
  discard: '放弃',
  saving: '正在保存…',
  saved: '已保存。',
  saveFailed: '保存失败：{message}',
  conflict: '配置已被其他位置修改，已重新读取，请重试。',
  invalidField: '有字段格式无效，请修正后再保存。',
  format: '格式无效',
  tooSmall: '数值过小',
  tooLarge: '数值过大',
  cardTitle: 'Coral Bricks',
  cardConfigured: 'API Key 已配置',
  cardMissing: 'API Key 未配置',
  cardBalance: '余额：{balance}',
  cardOpenSettings: '打开 Coral Bricks 设置',
}

/** English dictionary. */
export const en: Record<CoralSettingsKey, string> = {
  nav: 'Coral Bricks',
  title: 'Coral Bricks',
  subtitle: 'Unofficial CoralBricks provider: OpenAI-compatible inference, a live model catalog and a prepaid balance.',
  loading: 'Reading configuration…',
  unavailable: 'The configuration is unavailable (the settings namespace is not mounted).',
  readOnly: 'This configuration is read-only; changes cannot be saved.',
  apiKeySection: 'API key',
  apiKeyLabel: 'API key',
  apiKeyPlaceholder: 'Paste a cb_ API key',
  apiKeyConfigured: 'Configured',
  apiKeyMissing: 'Not configured',
  apiKeyUnknown: 'Unknown',
  apiKeyPreview: 'Stored: {preview}',
  apiKeyHint: 'Create one at https://www.coralbricks.ai/api-keys. The key is stored in the credential store, never in the settings file.',
  apiKeySave: 'Save key',
  apiKeyClear: 'Clear key',
  apiKeySaved: 'API key saved.',
  apiKeyCleared: 'API key cleared.',
  apiKeyFormat: 'Invalid key: it must be non-empty printable ASCII.',
  connectionSection: 'Connection and balance',
  apiBaseLabel: 'API base',
  apiBasePlaceholder: DEFAULT_API_BASE,
  apiBaseHint: 'Leave blank for the default. A bare host gets /v1 appended.',
  apiBaseInvalid: 'Enter an http(s) URL.',
  modeSection: 'Billing mode',
  modeApi: 'API mode',
  modeSubscription: 'Subscription',
  modeApiHint: 'Pay-as-you-go: spend from the prepaid credit balance, billed per token; balance and catalog rates come from the live API.',
  modeSubscriptionHint: 'Monthly subscription: unlimited tokens, one request at a time by default (optional extra lanes); no prepaid balance.',
  subscriptionTitle: 'Subscription plan',
  subscriptionPrice: 'Flat monthly subscription (see CoralBricks for current pricing and access)',
  subscriptionUnlimited: 'Unlimited tokens: no token meter and no token cap.',
  subscriptionConcurrency: 'One request at a time by default; raise the client concurrency cap above if your plan includes extra lanes.',
  subscriptionModels: 'Models enabled for your subscription key are fetched live from GET /v1/models.',
  subscriptionBalanceNote: 'A subscription key has no prepaid balance, so no balance is shown and requests are not billed per token.',
  maxConcurrencyLabel: 'Client concurrency cap',
  maxConcurrencyHint: 'Leave blank for the mode default: unlimited for API mode (account limits apply), 1 for subscription mode.',
  maxConcurrencyUnlimited: 'Unlimited',
  quotaSection: 'Prepaid balance',
  balanceLabel: 'Balance',
  pendingLabel: 'Pending',
  quotaRefresh: 'Refresh balance',
  quotaNotConfigured: 'Configure an API key to read the balance.',
  quotaUnavailable: 'Balance request failed: {message}',
  quotaUpdated: 'Updated {time}',
  probe: 'Test connection',
  probeOk: 'Connection OK',
  probeFailed: 'Connection failed: {message}',
  probing: 'Testing…',
  modelsSection: 'Models',
  modelsHint: 'Select models for the picker and optionally customize their names and context windows. Click Save at the bottom to apply.',
  modelsSelected: '{selected} of {total} models selected',
  showAll: 'Show all',
  visible: 'Show',
  displayName: 'Display name',
  contextOverride: 'Context override',
  maxOutputTokens: 'Output budget',
  maxOutputTokensPlaceholder: 'default',
  maxOutputTokensHint: 'Leave blank to let CoralBricks apply the model default output budget fitted to the context; a positive value caps it; 0 also omits the field.',
  promptCacheKey: 'Send prompt_cache_key',
  promptCacheKeyHint: 'Sends a stable per-session prompt_cache_key so CoralBricks can reuse its automatic prefix cache.',
  contextWindow: 'Global context window',
  contextWindowHint: 'Leave blank to follow the catalog. 32K / 1M shorthand is accepted.',
  pricing: '${input} in / ${cache} cached / ${output} out per 1M tokens',
  noModels: 'No models in the catalog yet.',
  catalogFailed: 'Could not load the catalog: {message}',
  retry: 'Retry',
  save: 'Save',
  discard: 'Discard',
  saving: 'Saving…',
  saved: 'Saved.',
  saveFailed: 'Save failed: {message}',
  conflict: 'The configuration changed elsewhere and was re-read; try again.',
  invalidField: 'Some fields are invalid; fix them before saving.',
  format: 'Invalid format',
  tooSmall: 'Too small',
  tooLarge: 'Too large',
  cardTitle: 'Coral Bricks',
  cardConfigured: 'API key configured',
  cardMissing: 'API key not configured',
  cardBalance: 'Balance: {balance}',
  cardOpenSettings: 'Open Coral Bricks settings',
}
