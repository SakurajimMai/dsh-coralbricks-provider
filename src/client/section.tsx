/**
 * React component for the "Coral Bricks" settings page (`settings.section`,
 * id `coralbricks`). Plain HTML controls styled with host theme tokens; the
 * page follows the harness's active language through its locale namespace.
 *
 * @module dsh-coralbricks-provider/client/section
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import type { CoralSettingsKey } from './locales.ts'
import type { PageState } from './settings.ts'

/** Props composed by the slot registration: locale seat and injected face. */
export interface CoralSettingsProps {
  t: Translate<CoralSettingsKey>
  close?(): void
  useCoralSettings<T>(selector: (state: PageState) => T): T
  edit(field: 'apiBase' | 'contextWindow' | 'maxOutputTokens' | 'maxConcurrency', text: string): void
  editMode(mode: 'api' | 'subscription'): void
  editModelName(id: string, text: string): void
  editContextOverride(id: string, text: string): void
  toggleModel(id: string, visible: boolean): void
  setPromptCacheKey(value: boolean): void
  resetModels(): void
  save(): void
  discard(): void
  refreshQuota(): void
  refreshCatalog(): void
  refreshCredentials(): void
  refreshSettings?(): void
  probe(): void
  setApiKey(value: string): Promise<{ ok: boolean; message?: string }>
  clearApiKey(): Promise<{ ok: boolean; message?: string }>
}

type Notice = { tone: 'error' | 'success' | 'warn'; text: string }

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }).format(amount)
  } catch {
    return `${currency} ${amount}`
  }
}

function invalidText(t: Translate<CoralSettingsKey>, reason: 'format' | 'tooSmall' | 'tooLarge' | undefined): string | undefined {
  if (reason === undefined) return undefined
  return t(reason)
}

/** The Coral Bricks settings page. */
export function CoralSettingsPage(props: CoralSettingsProps): ReactNode {
  const { t } = props
  const state = props.useCoralSettings(s => s)
  const [keyDraft, setKeyDraft] = useState('')
  const [keyBusy, setKeyBusy] = useState(false)
  const [keyNotice, setKeyNotice] = useState<Notice | undefined>(undefined)
  const quotaRequested = useRef(false)

  useEffect(() => {
    props.refreshSettings?.()
    void props.refreshCredentials()
    void props.refreshCatalog()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (state.mode === 'api' && !state.modeDirty && state.apiKeyConfigured && state.quota.value === undefined && !state.quota.loading && !quotaRequested.current) {
      quotaRequested.current = true
      props.refreshQuota()
    }
    if (!state.apiKeyConfigured || state.mode !== 'api' || state.modeDirty) quotaRequested.current = false
  }, [state.mode, state.modeDirty, state.apiKeyConfigured, state.quota.value, state.quota.loading, props])

  if (state.status === 'loading' && !state.available) {
    return <div className="cb-section"><p className="cb-hint">{t('loading')}</p></div>
  }
  if (!state.available) {
    return (
      <div className="cb-section">
        <h2 className="cb-title">{t('title')}</h2>
        <p className="cb-hint">{t('unavailable')}</p>
      </div>
    )
  }

  const saveKey = async (): Promise<void> => {
    setKeyBusy(true)
    setKeyNotice(undefined)
    const result = await props.setApiKey(keyDraft)
    setKeyBusy(false)
    if (result.ok) {
      setKeyDraft('')
      setKeyNotice({ tone: 'success', text: t('apiKeySaved') })
    } else if (result.message === 'format') {
      setKeyNotice({ tone: 'error', text: t('apiKeyFormat') })
    } else {
      setKeyNotice({ tone: 'error', text: t('saveFailed', { message: result.message ?? '' }) })
    }
  }

  const clearKey = async (): Promise<void> => {
    setKeyBusy(true)
    setKeyNotice(undefined)
    const result = await props.clearApiKey()
    setKeyBusy(false)
    setKeyNotice(result.ok
      ? { tone: 'success', text: t('apiKeyCleared') }
      : { tone: 'error', text: t('saveFailed', { message: result.message ?? '' }) })
  }

  const keyStatus = !state.apiKeyKnown ? t('apiKeyUnknown') : state.apiKeyConfigured ? t('apiKeyConfigured') : t('apiKeyMissing')
  const keyDot = !state.apiKeyKnown ? 'cb-dot cb-dotUnknown' : state.apiKeyConfigured ? 'cb-dot cb-dotOk' : 'cb-dot cb-dotMissing'
  const apiBaseInvalid = state.apiBase.invalid !== undefined

  const saveNotice: Notice | undefined = state.saveError === undefined
    ? undefined
    : state.saveError === 'invalid'
      ? { tone: 'error', text: t('invalidField') }
      : state.saveError === 'conflict'
        ? { tone: 'warn', text: t('conflict') }
        : { tone: 'error', text: t('saveFailed', { message: state.saveError }) }

  return (
    <div className="cb-section">
      <header>
        <h2 className="cb-title">{t('title')}</h2>
        <p className="cb-subtitle">{t('subtitle')}</p>
      </header>
      {!state.writable ? <p className="cb-warn">{t('readOnly')}</p> : null}

      <section className="cb-card" aria-label={t('modeSection')}>
        <h3 className="cb-cardTitle">{t('modeSection')}</h3>
        <div className="cb-row" role="group" aria-label={t('modeSection')}>
          <button
            type="button"
            className={state.mode === 'api' ? 'cb-button cb-buttonPrimary' : 'cb-button'}
            aria-pressed={state.mode === 'api'}
            disabled={!state.writable}
            onClick={() => props.editMode('api')}
          >
            {t('modeApi')}
          </button>
          <button
            type="button"
            className={state.mode === 'subscription' ? 'cb-button cb-buttonPrimary' : 'cb-button'}
            aria-pressed={state.mode === 'subscription'}
            disabled={!state.writable}
            onClick={() => props.editMode('subscription')}
          >
            {t('modeSubscription')}
          </button>
        </div>
        <p className="cb-hint">{state.mode === 'api' ? t('modeApiHint') : t('modeSubscriptionHint')}</p>
      </section>

      <section className="cb-card" aria-label={t('apiKeySection')}>
        <h3 className="cb-cardTitle">{t('apiKeySection')}</h3>
        <div className="cb-row">
          <span className={keyDot} aria-hidden="true" />
          <span className="cb-label">{keyStatus}</span>
          {state.apiKeyPreview !== undefined
            ? <span className="cb-hint cb-mono">{t('apiKeyPreview', { preview: state.apiKeyPreview })}</span>
            : null}
        </div>
        <div className="cb-row">
          <input
            className="cb-input cb-grow"
            type="password"
            autoComplete="new-password"
            aria-label={t('apiKeyLabel')}
            placeholder={t('apiKeyPlaceholder')}
            value={keyDraft}
            disabled={!state.writable || !state.apiKeyWritable}
            onChange={event => setKeyDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && keyDraft.trim() !== '') void saveKey() }}
          />
          <button
            type="button"
            className="cb-button cb-buttonPrimary"
            disabled={!state.writable || !state.apiKeyWritable || keyBusy || keyDraft.trim() === ''}
            onClick={() => { void saveKey() }}
          >
            {t('apiKeySave')}
          </button>
          {state.apiKeyConfigured
            ? (
              <button
                type="button"
                className="cb-button cb-buttonDanger"
                disabled={!state.writable || !state.apiKeyWritable || keyBusy}
                onClick={() => { void clearKey() }}
              >
                {t('apiKeyClear')}
              </button>
            )
            : null}
        </div>
        <p className="cb-hint">{t('apiKeyHint')}</p>
        {keyNotice !== undefined ? <p className={keyNotice.tone === 'error' ? 'cb-error' : 'cb-success'}>{keyNotice.text}</p> : null}
      </section>

      <section className="cb-card" aria-label={t('connectionSection')}>
        <h3 className="cb-cardTitle">{t('connectionSection')}</h3>
        <div className="cb-field">
          <label className="cb-label" htmlFor="cb-api-base">{t('apiBaseLabel')}</label>
          <input
            id="cb-api-base"
            className="cb-input"
            type="url"
            placeholder={t('apiBasePlaceholder')}
            value={state.apiBase.text}
            disabled={!state.writable}
            aria-invalid={apiBaseInvalid ? 'true' : undefined}
            onChange={event => props.edit('apiBase', event.target.value)}
          />
          {apiBaseInvalid
            ? <p className="cb-error">{t('apiBaseInvalid')}</p>
            : <p className="cb-hint">{t('apiBaseHint')}</p>}
        </div>
        <div className="cb-field">
          <label className="cb-label" htmlFor="cb-max-concurrency">{t('maxConcurrencyLabel')}</label>
          <input
            id="cb-max-concurrency"
            className="cb-input"
            type="text"
            inputMode="numeric"
            placeholder={state.mode === 'subscription' ? '1' : t('maxConcurrencyUnlimited')}
            value={state.maxConcurrency.text}
            disabled={!state.writable}
            aria-invalid={state.maxConcurrency.invalid !== undefined ? 'true' : undefined}
            onChange={event => props.edit('maxConcurrency', event.target.value)}
          />
          {state.maxConcurrency.invalid !== undefined
            ? <p className="cb-error">{invalidText(t, state.maxConcurrency.invalid)}</p>
            : <p className="cb-hint">{t('maxConcurrencyHint')}</p>}
        </div>
        <div className="cb-row">
          <span className="cb-grow" />
          <button
            type="button"
            className="cb-button"
            disabled={state.probe.status === 'checking' || !state.apiKeyConfigured}
            onClick={() => props.probe()}
          >
            {state.probe.status === 'checking' ? t('probing') : t('probe')}
          </button>
          {state.probe.status === 'ok' ? <span className="cb-success">{t('probeOk')}</span> : null}
          {state.probe.status === 'failed'
            ? <span className="cb-error">{t('probeFailed', { message: state.probe.message ?? '' })}</span>
            : null}
        </div>
      </section>

      {state.mode === 'api'
        ? (
          <section className="cb-card" aria-label={t('quotaSection')}>
            <div className="cb-row cb-rowBetween">
              <h3 className="cb-cardTitle">{t('quotaSection')}</h3>
              <button
                type="button"
                className="cb-button"
                disabled={!state.apiKeyConfigured || state.quota.loading}
                onClick={() => props.refreshQuota()}
              >
                {t('quotaRefresh')}
              </button>
            </div>
            {!state.apiKeyConfigured
              ? <p className="cb-hint">{t('quotaNotConfigured')}</p>
              : state.quota.value !== undefined
                ? (
                  <>
                    <div className="cb-row">
                      <span className="cb-label cb-grow">{t('balanceLabel')}</span>
                      <span className="cb-balance">{money(state.quota.value.balance, state.quota.value.currency)}</span>
                    </div>
                    {state.quota.value.pendingChargeCents !== undefined && state.quota.value.pendingChargeCents > 0
                      ? (
                        <div className="cb-row">
                          <span className="cb-label cb-grow">{t('pendingLabel')}</span>
                          <span className="cb-label">{money(state.quota.value.pendingChargeCents / 100, state.quota.value.currency)}</span>
                        </div>
                      )
                      : null}
                    <p className="cb-hint">{t('quotaUpdated', { time: new Date(state.quota.value.fetchedAt).toLocaleString() })}</p>
                  </>
                )
                : <p className="cb-hint">{state.quota.loading ? t('loading') : ''}</p>}
            {state.quota.error !== undefined
              ? <p className="cb-error">{t('quotaUnavailable', { message: state.quota.error })}</p>
              : null}
          </section>
        )
        : (
          <section className="cb-card" aria-label={t('subscriptionTitle')}>
            <h3 className="cb-cardTitle">{t('subscriptionTitle')}</h3>
            <p className="cb-label">{t('subscriptionPrice')}</p>
            <p className="cb-hint">{t('subscriptionUnlimited')}</p>
            <p className="cb-hint">{t('subscriptionConcurrency')}</p>
            <p className="cb-hint">{t('subscriptionModels')}</p>
            <p className="cb-hint">{t('subscriptionBalanceNote')}</p>
          </section>
        )}

      <section className="cb-card" aria-label={t('modelsSection')}>
        <div className="cb-row cb-rowBetween">
          <h3 className="cb-cardTitle">{t('modelsSection')}</h3>
          {state.models.length > 0 && (
            <span className="cb-hint cb-grow" role="status" aria-atomic="true">
              {t('modelsSelected', { selected: state.models.filter(model => model.visible).length, total: state.models.length })}
            </span>
          )}
          <button type="button" className="cb-button" disabled={!state.writable || state.saving || state.models.length === 0} onClick={() => props.resetModels()}>
            {t('showAll')}
          </button>
        </div>
        <p className="cb-hint">{t('modelsHint')}</p>
        {state.catalogError !== undefined
          ? (
            <div className="cb-row">
              <p className="cb-error cb-grow">{t('catalogFailed', { message: state.catalogError })}</p>
              <button type="button" className="cb-button" onClick={() => props.refreshCatalog()}>{t('retry')}</button>
            </div>
          )
          : null}
        {state.models.length === 0
          ? <p className="cb-hint">{state.catalogLoading ? t('loading') : t('noModels')}</p>
          : (
            <div className="cb-models">
              {state.models.map(model => (
                <div className="cb-modelRow" key={model.id}>
                  <input
                    className="cb-check"
                    type="checkbox"
                    checked={model.visible}
                    disabled={!state.writable}
                    aria-label={`${t('visible')}: ${model.id}`}
                    onChange={event => props.toggleModel(model.id, event.target.checked)}
                  />
                  <div className="cb-modelMain">
                    <span className="cb-mono cb-modelId" title={model.id}>{model.id}</span>
                    <span className="cb-modelMeta">
                      {model.tier}
                      {` · ${model.contextWindow.toLocaleString()} ctx`}
                      {model.maxOutputTokens === undefined ? '' : ` · ${model.maxOutputTokens.toLocaleString()} out`}
                      {model.inputModalities.includes('image') ? ' · image' : ''}
                      {model.reasoning === undefined ? '' : ' · reasoning'}
                      {model.pricing === undefined
                        ? ''
                        : ` · ${t('pricing', {
                            input: String(model.pricing.inputPerM),
                            cache: String(model.pricing.cacheReadPerM),
                            output: String(model.pricing.outputPerM),
                          })}`}
                    </span>
                  </div>
                  <input
                    className="cb-input"
                    type="text"
                    aria-label={`${t('displayName')}: ${model.id}`}
                    placeholder={model.name}
                    value={model.nameDraft}
                    disabled={!state.writable}
                    onChange={event => props.editModelName(model.id, event.target.value)}
                  />
                  <input
                    className="cb-input"
                    type="text"
                    aria-label={`${t('contextOverride')}: ${model.id}`}
                    placeholder={String(model.contextWindow)}
                    value={model.contextDraft}
                    disabled={!state.writable}
                    aria-invalid={model.contextInvalid !== undefined ? 'true' : undefined}
                    title={invalidText(t, model.contextInvalid)}
                    onChange={event => props.editContextOverride(model.id, event.target.value)}
                  />
                </div>
              ))}
            </div>
          )}
        <div className="cb-grid2">
          <div className="cb-field">
            <label className="cb-label" htmlFor="cb-context-window">{t('contextWindow')}</label>
            <input
              id="cb-context-window"
              className="cb-input"
              type="text"
              inputMode="numeric"
              placeholder="1M"
              value={state.contextWindow.text}
              disabled={!state.writable}
              aria-invalid={state.contextWindow.invalid !== undefined ? 'true' : undefined}
              onChange={event => props.edit('contextWindow', event.target.value)}
            />
            {state.contextWindow.invalid !== undefined
              ? <p className="cb-error">{invalidText(t, state.contextWindow.invalid)}</p>
              : <p className="cb-hint">{t('contextWindowHint')}</p>}
          </div>
          <div className="cb-field">
            <label className="cb-label" htmlFor="cb-max-output">{t('maxOutputTokens')}</label>
            <input
              id="cb-max-output"
              className="cb-input"
              type="text"
              inputMode="numeric"
              placeholder={t('maxOutputTokensPlaceholder')}
              value={state.maxOutputTokens.text}
              disabled={!state.writable}
              aria-invalid={state.maxOutputTokens.invalid !== undefined ? 'true' : undefined}
              onChange={event => props.edit('maxOutputTokens', event.target.value)}
            />
            {state.maxOutputTokens.invalid !== undefined
              ? <p className="cb-error">{invalidText(t, state.maxOutputTokens.invalid)}</p>
              : <p className="cb-hint">{t('maxOutputTokensHint')}</p>}
          </div>
        </div>
        <label className="cb-row">
          <input
            className="cb-check"
            type="checkbox"
            checked={state.promptCacheKey}
            disabled={!state.writable}
            onChange={event => props.setPromptCacheKey(event.target.checked)}
          />
          <span className="cb-grow">
            <span className="cb-label">{t('promptCacheKey')}</span>
            <span className="cb-hint"> — {t('promptCacheKeyHint')}</span>
          </span>
        </label>
      </section>

      <footer className="cb-footer">
        <button
          type="button"
          className="cb-button cb-buttonPrimary"
          disabled={!state.writable || state.saving || !state.dirty || state.invalid}
          onClick={() => props.save()}
        >
          {state.saving ? t('saving') : t('save')}
        </button>
        <button
          type="button"
          className="cb-button"
          disabled={!state.writable || state.saving || !state.dirty}
          onClick={() => props.discard()}
        >
          {t('discard')}
        </button>
        <span className="cb-grow" />
        {saveNotice !== undefined
          ? <p className={saveNotice.tone === 'error' ? 'cb-error' : 'cb-warn'}>{saveNotice.text}</p>
          : state.savedCount > 0 && !state.dirty
            ? <p className="cb-success">{t('saved')}</p>
            : null}
      </footer>
    </div>
  )
}
