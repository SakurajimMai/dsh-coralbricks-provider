/**
 * `/coralbricks` slash command — per-account billing summary and model
 * catalog sizes.
 *
 * The command runs Host-side and has no access to the client's locale
 * service, so its language is resolved per invocation from `Config.lang`
 * (explicit override) and the environment's `LC_ALL`/`LANG`.
 *
 * @module dsh-coralbricks-provider/commands
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import type { CoralModel } from './models.ts'
import type { CoralQuota } from './quota.ts'
import type { CoralAccount } from './accounts.ts'

/** Locale the command renders in. */
export type CommandLocale = 'zh' | 'en'

/** Pick the command language: explicit config wins, else LC_ALL/LANG. */
export function pickCommandLocale(explicit: string | undefined, env: NodeJS.ProcessEnv = process.env): CommandLocale {
  if (explicit === 'zh' || explicit === 'en') return explicit
  const tag = (env.LC_ALL ?? '').trim() || (env.LANG ?? '').trim()
  return /^en(?:[._-]|$)/i.test(tag) ? 'en' : 'zh'
}

const COPY = {
  en: {
    title: 'Coral Bricks',
    accountLine: 'Account {id} · {name}',
    route: 'Route: {route}',
    balance: 'Prepaid balance: {balance}',
    pending: 'Pending spend: {pending}',
    models: 'Models: {total} for this key, {visible} shown in pickers',
    modeApi: 'Billing: API (pay-as-you-go, prepaid balance)',
    modeSubscription: 'Billing: Subscription (flat monthly plan, unlimited tokens, one request at a time)',
    subscriptionNote: 'A subscription key has no prepaid balance; its models follow /v1/models.',
    error: 'Error: {message}',
  },
  zh: {
    title: 'Coral Bricks',
    accountLine: '账号 {id} · {name}',
    route: '路由：{route}',
    balance: '预付余额：{balance}',
    pending: '待结算金额：{pending}',
    models: '模型：该 Key 可用 {total} 个，选择器显示 {visible} 个',
    modeApi: '计费：API（按量付费，预付费余额）',
    modeSubscription: '计费：订阅（按月订阅，不限 token，同一时间一个请求）',
    subscriptionNote: '订阅 Key 不使用预付余额；可用模型以 /v1/models 返回为准。',
    error: '错误：{message}',
  },
} as const

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }).format(amount)
  } catch {
    return `${currency} ${amount}`
  }
}

/** Dependencies the command needs. */
export interface CoralCommandDeps {
  /** Current account list. */
  accounts: () => readonly CoralAccount[]
  /** Display name of one account. */
  displayNameFor: (account: CoralAccount) => string
  /** One account's prepaid balance. */
  getQuota: (account: CoralAccount) => Promise<CoralQuota>
  /** One account's raw model list. */
  listModels: (account: CoralAccount) => Promise<readonly CoralModel[]>
  /** How many of one account's models the pickers show. */
  countVisible: (account: CoralAccount) => Promise<number>
  getLocale: () => CommandLocale
}

/** Build the `/coralbricks` command definition. */
export function commandDefinition(deps: CoralCommandDeps): CommandDefinition {
  return {
    name: 'coralbricks',
    description: 'CoralBricks per-account balance and model catalog',
    input: { hint: '[status]' },
    handler: async () => {
      const locale = deps.getLocale()
      const copy = COPY[locale]
      const lines: string[] = [copy.title]
      const failures: string[] = []
      for (const account of deps.accounts()) {
        lines.push('')
        lines.push(copy.accountLine.replace('{id}', account.id).replace('{name}', deps.displayNameFor(account)))
        lines.push(copy.route.replace('{route}', account.route))
        lines.push(account.mode === 'subscription' ? copy.modeSubscription : copy.modeApi)
        if (account.mode === 'subscription') {
          lines.push(copy.subscriptionNote)
        } else {
          try {
            const quota = await deps.getQuota(account)
            lines.push(copy.balance.replace('{balance}', money(quota.balance, quota.currency)))
            if (quota.pendingChargeCents !== undefined && quota.pendingChargeCents > 0) {
              lines.push(copy.pending.replace('{pending}', money(quota.pendingChargeCents / 100, quota.currency)))
            }
          } catch (error: unknown) {
            failures.push(`[${account.id}] ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        try {
          const models = await deps.listModels(account)
          const visible = await deps.countVisible(account)
          lines.push(copy.models.replace('{total}', String(models.length)).replace('{visible}', String(visible)))
        } catch (error: unknown) {
          failures.push(`[${account.id}] ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (failures.length > 0) {
        return { kind: 'error', text: [...lines, '', ...failures.map(message => copy.error.replace('{message}', message))].join('\n') }
      }
      return { kind: 'success', text: lines.join('\n') }
    },
  }
}

/** Register the command on `ctx.commands` (called from the plugin entry). */
export function applyCoralCommands(ctx: Context, deps: CoralCommandDeps): void {
  ctx.commands.register(commandDefinition(deps))
}
