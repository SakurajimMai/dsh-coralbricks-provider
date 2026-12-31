/**
 * Coral Bricks card inside the Models settings page, rendered through the
 * `settings.models.provider-card` keyed slot with
 * `entryKey = 'llm-coralbricks'`.
 *
 * The official Models page opens its own editor for every provider row; for a
 * namespace it curates no layout for (`llm-coralbricks`) that editor is a bare
 * shell with a disabled apply. This panel watches the slot outlet's siblings
 * and, while the official editor is open, hides the shell and shows the real
 * controls — per account, because a multi-account setup renders one row per
 * `coralbricks[-<id>]` route. Closed, it renders nothing and the row looks
 * like any other.
 *
 * Modeled after dsh-commandcode-provider's card (MIT).
 *
 * @module dsh-coralbricks-provider/client/card
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import type { CoralSettingsKey } from './locales.ts'
import type { PageState } from './settings.ts'
import type { AccountRowState, AccountsState } from './accounts.ts'

/**
 * The Models-page extension slots, merged into the SlotMap with the exact
 * declarations ui-settings-models ships. The merge must stay structurally
 * identical to upstream's (kind/scope/owner), or a dsh carrying its own
 * declaration would fail the duplicate-merge check at compile time.
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** One provider card's adapter extension area, keyed by the row's settingsNs. */
    'settings.models.provider-card': { kind: 'keyed'; scope: 'root'; owner: ProviderCardExtrasOwnerProps }
    /** Ordered extension area after the provider rows and the add controls. */
    'settings.models.footer': { kind: 'list'; scope: 'root'; owner: ModelsFooterOwnerProps }
  }
}

/** The provider directory row as the Models page dispatches it. */
export interface ProviderDirectoryRow {
  readonly provider: string
  readonly displayName: string
  readonly settingsNs: string
  readonly settingsPath: readonly string[]
  readonly active: boolean
  readonly declared?: boolean
}

/** Owner share of one provider-card extension occurrence (upstream's shape). */
export interface ProviderCardExtrasOwnerProps {
  readonly provider: ProviderDirectoryRow
  readonly configured: boolean
  readonly keyConfigured: boolean
}

/** Owner share of the footer area (the section supplies nothing). */
export interface ModelsFooterOwnerProps {
  children?: never
}

/** Owner props the Models page supplies at its dispatch sites. */
export type ProviderCardOwnerProps = ProviderCardExtrasOwnerProps

/** Injected face the card's slot registration supplies. */
export interface CoralCardProps {
  t: Translate<CoralSettingsKey>
  useCoralSettings<T>(selector: (state: PageState) => T): T
  useCoralAccounts<T>(selector: (state: AccountsState) => T): T
  save(): void
  discard(): void
  refreshCredentials(): void
  setApiKey(value: string): Promise<{ ok: boolean; message?: string }>
  setAccountKey(id: string, value: string): Promise<{ ok: boolean; message?: string }>
  refreshAccountQuota(id: string): void
}

/** The slot whose outlet anchors this panel inside the Models row. */
export const CARD_SLOT_KEY = 'settings.models.provider-card'

/** The closed-panel style: the outlet stays mounted as the detection anchor. */
const HIDDEN_STYLE = { display: 'none' } as const

/** The editor card next to the slot outlet, or null while it is closed. */
export function adjacentEditorCard(wrapper: { previousElementSibling: { className: string } | null; nextElementSibling: { className: string } | null } | null): { className: string } | null {
  if (wrapper === null) return null
  for (const sibling of [wrapper.previousElementSibling, wrapper.nextElementSibling]) {
    if (sibling !== null && typeof sibling.className === 'string' && sibling.className.includes('editor')) return sibling
  }
  return null
}

/** Which account one Models-page row serves, from its route id. */
function rowAccount(state: AccountsState, provider: string): AccountRowState | undefined {
  return provider === 'coralbricks' ? undefined : state.accounts.find(row => row.route === provider)
}

/** The Models-page provider card. */
export function CoralProviderCard(props: CoralCardProps & ProviderCardOwnerProps): ReactNode {
  const { t } = props
  const state = props.useCoralSettings(snapshot => snapshot)
  const accounts = props.useCoralAccounts(snapshot => snapshot)
  const extra = rowAccount(accounts, props.provider.provider)
  const mode = extra?.mode ?? state.mode
  const [keyDraft, setKeyDraft] = useState('')
  const [keyNotice, setKeyNotice] = useState<{ tone: 'error' | 'success'; text: string } | undefined>(undefined)
  const [editorOpen, setEditorOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const root = rootRef.current
    if (root === null || typeof MutationObserver === 'undefined') return
    const wrapper = root.closest(`[data-slot="${CARD_SLOT_KEY}"]`) ?? root.parentElement
    const row = wrapper?.parentElement
    if (wrapper === null || wrapper === undefined || row === null || row === undefined) return
    let hiddenEditor: HTMLElement | null = null
    const sync = (): void => {
      const editor = adjacentEditorCard(wrapper) as HTMLElement | null
      setEditorOpen(editor !== null)
      if (editor !== null) {
        editor.style.display = 'none'
        hiddenEditor = editor
      }
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(row, { childList: true })
    return () => {
      observer.disconnect()
      if (hiddenEditor !== null) hiddenEditor.style.display = ''
    }
  }, [])

  useEffect(() => {
    if (!editorOpen) return
    if (extra !== undefined) {
      if (extra.keyConfigured === undefined) props.refreshCredentials()
      if (extra.mode === 'api' && extra.keyConfigured === true && extra.quota.value === undefined && !extra.quota.loading) {
        props.refreshAccountQuota(extra.id)
      }
      return
    }
    if (!state.apiKeyKnown) props.refreshCredentials()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorOpen, extra?.keyConfigured, extra?.mode, extra?.quota.value, extra?.quota.loading, state.apiKeyKnown, props])

  const keyKnown = extra !== undefined ? extra.keyConfigured !== undefined : state.apiKeyKnown
  const keyConfigured = keyKnown
    ? (extra !== undefined ? extra.keyConfigured === true : state.apiKeyConfigured)
    : props.keyConfigured
  const keyWritable = extra !== undefined ? extra.keyWritable !== false : state.apiKeyWritable
  const keyDot = !keyKnown ? 'cb-dot cb-dotUnknown' : keyConfigured ? 'cb-dot cb-dotOk' : 'cb-dot cb-dotMissing'
  const keyLabel = !keyKnown ? t('apiKeyUnknown') : keyConfigured ? t('apiKeyConfigured') : t('apiKeyMissing')
  const quota = extra !== undefined ? extra.quota : state.quota

  const saveKey = async (): Promise<void> => {
    setKeyNotice(undefined)
    const result = extra !== undefined
      ? await props.setAccountKey(extra.id, keyDraft)
      : await props.setApiKey(keyDraft)
    if (result.ok) {
      setKeyDraft('')
      setKeyNotice({ tone: 'success', text: t('apiKeySaved') })
    } else if (result.message === 'format') {
      setKeyNotice({ tone: 'error', text: t('apiKeyFormat') })
    } else {
      setKeyNotice({ tone: 'error', text: t('saveFailed', { message: result.message ?? '' }) })
    }
  }

  return (
    <div
      ref={rootRef}
      className="cb-cardWrap"
      data-cb-models-card="true"
      style={editorOpen ? undefined : HIDDEN_STYLE}
    >
      {editorOpen
        ? (
          <section className="cb-card">
            <div className="cb-row cb-rowBetween">
              <span className="cb-label">
                {extra !== undefined ? extra.route : t('cardTitle')} · {mode === 'subscription' ? t('modeSubscription') : t('modeApi')}
                {extra?.label !== undefined && extra.label !== '' ? ` · ${extra.label}` : ''}
              </span>
              <span className="cb-row">
                <span className={keyDot} aria-hidden="true" />
                <span className="cb-hint">{keyLabel}</span>
              </span>
            </div>
            <div className="cb-row">
              <input
                className="cb-input cb-grow"
                type="password"
                autoComplete="new-password"
                aria-label={t('apiKeyLabel')}
                placeholder={t('apiKeyPlaceholder')}
                value={keyDraft}
                disabled={!state.writable || !keyWritable}
                onChange={event => setKeyDraft(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter' && keyDraft.trim() !== '') void saveKey() }}
              />
              <button
                type="button"
                className="cb-button cb-buttonPrimary"
                disabled={!state.writable || !keyWritable || keyDraft.trim() === ''}
                onClick={() => { void saveKey() }}
              >
                {t('apiKeySave')}
              </button>
            </div>
            {keyNotice !== undefined
              ? <p className={keyNotice.tone === 'error' ? 'cb-error' : 'cb-success'}>{keyNotice.text}</p>
              : null}
            {mode === 'api' && quota.value !== undefined
              ? <p className="cb-hint">{t('cardBalance', { balance: `${quota.value.currency} ${quota.value.balance.toFixed(2)}` })}</p>
              : null}
            {mode === 'subscription'
              ? <p className="cb-hint">{t('subscriptionConcurrency')}</p>
              : null}
            <p className="cb-hint">{t('apiKeyHint')}</p>
            {extra === undefined && state.dirty
              ? (
                <div className="cb-footer">
                  <span className="cb-grow" />
                  <button
                    type="button"
                    className="cb-button"
                    disabled={!state.writable || state.saving}
                    onClick={() => props.discard()}
                  >
                    {t('discard')}
                  </button>
                  <button
                    type="button"
                    className="cb-button cb-buttonPrimary"
                    disabled={!state.writable || state.saving || state.invalid}
                    onClick={() => props.save()}
                  >
                    {state.saving ? t('saving') : t('save')}
                  </button>
                </div>
              )
              : null}
          </section>
        )
        : null}
    </div>
  )
}
