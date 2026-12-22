/**
 * `/coralbricks` slash command — prepaid balance and model catalog summary.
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
import type { ResolvedOptions } from './config.ts'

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
    balance: 'Prepaid balance: {balance}',
    pending: 'Pending spend: {pending}',
    models: 'Models: {total} in the catalog, {visible} shown in pickers',
    modeApi: 'Mode: API (pay-as-you-go, prepaid balance)',
    modeSubscription: 'Mode: Subscription (flat monthly plan, unlimited tokens, one request at a time)',
    subscriptionNote: 'The prepaid balance does not apply to a subscription key; the models enabled for the key are listed by /v1/models.',
    error: 'Coral Bricks: {message}',
  },
  zh: {
    title: 'Coral Bricks',
    balance: '预付余额：{balance}',
    pending: '待结算金额：{pending}',
    models: '模型：目录共 {total} 个，选择器显示 {visible} 个',
    modeApi: '模式：API（按量付费，预付费余额）',
    modeSubscription: '模式：订阅（按月订阅，不限 token，同一时间一个请求）',
    subscriptionNote: '订阅 Key 不使用预付余额；该 Key 可用的模型以 /v1/models 返回为准。',
    error: 'Coral Bricks：{message}',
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
  options: () => ResolvedOptions
  getQuota: () => Promise<CoralQuota>
  listModels: () => Promise<readonly CoralModel[]>
  getLocale: () => CommandLocale
}

/** Build the `/coralbricks` command definition. */
export function commandDefinition(deps: CoralCommandDeps): CommandDefinition {
  return {
    name: 'coralbricks',
    description: 'CoralBricks prepaid balance and model catalog',
    input: { hint: '[status]' },
    handler: async () => {
      const locale = deps.getLocale()
      const copy = COPY[locale]
      const lines: string[] = [copy.title, '']
      const failures: string[] = []
      const options = deps.options()
      const subscription = options.mode === 'subscription'
      lines.push(subscription ? copy.modeSubscription : copy.modeApi)
      if (subscription) {
        lines.push(copy.subscriptionNote)
      } else {
        try {
          const quota = await deps.getQuota()
          lines.push(
            copy.balance.replace('{balance}', money(quota.balance, quota.currency)),
          )
          if (quota.pendingChargeCents !== undefined && quota.pendingChargeCents > 0) {
            lines.push(copy.pending.replace('{pending}', money(quota.pendingChargeCents / 100, quota.currency)))
          }
        } catch (error: unknown) {
          failures.push(error instanceof Error ? error.message : String(error))
        }
      }
      try {
        const models = await deps.listModels()
        let visible = 0
        for (const model of models) {
          const explicit = options.modelVisibility[model.id]
          const shown = explicit !== undefined
            ? explicit
            : (options.visibleModels === undefined || options.visibleModels.length === 0
                ? true
                : options.visibleModels.includes(model.id))
          if (shown) visible += 1
        }
        lines.push(copy.models.replace('{total}', String(models.length)).replace('{visible}', String(visible)))
      } catch (error: unknown) {
        failures.push(error instanceof Error ? error.message : String(error))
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

