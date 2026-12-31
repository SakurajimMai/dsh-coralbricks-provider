# dsh-coralbricks-provider

**English** | [简体中文](./README.zh-CN.md)

Unofficial [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/) LLM provider plugin for **CoralBricks** (https://www.coralbricks.ai/), modeled after [dsh-commandcode-provider](https://github.com/mars-sea/dsh-commandcode-provider).

Repository: https://github.com/SakurajimMai/dsh-coralbricks-provider

> Community integration. You need your own CoralBricks account and API key (`cb_...`), and CoralBricks' terms apply. Not affiliated with or endorsed by Coral Bricks.

## Features

- **Provider route** — registers `coralbricks` on the harness LLM seam with CoralBricks' OpenAI-compatible Chat Completions transport (`POST /v1/chat/completions`).
- **Billing modes** — **API mode** (pay-as-you-go key: prepaid credit balance, per-token billing) and **Subscription mode** (flat monthly subscription key: unlimited tokens, one request at a time by default, optional extra lanes). The mode is chosen in settings or config; subscription mode shows the plan card instead of a balance, serializes concurrent requests to one lane by default, and labels the provider `Coral Bricks (Subscription)`.
- **Live model catalog (no hardcoded model list)** — `GET /v1/models` is publicly readable without a key and returns the key's enabled subset when authenticated. The plugin strips the `coralbricks/` id namespace and reads contract v2 fields dynamically: context window, max output tokens, input modalities (text/image), reasoning capability, prices and lifecycle status. Results are isolated per API base and key fingerprint (SHA-256) and cached in memory (10 minutes) and on disk at `~/.coralbricks/models-cache.json` (up to 24 hours).
- **Model picker annotations** — Fast / Standard / Value tier badge, live pricing in the description, context window, output ceiling, model-gated image input and reasoning effort levels reported by the live catalog.
- **Settings page** — **Settings → Coral Bricks**: billing mode toggle, write-only API key, API base, client concurrency cap, live connectivity probe, prepaid balance (`GET /v1/quota`, API mode only), per-model visibility, custom display names, context-window overrides, global context window, output budget and prompt-cache key switch.
- **Models-page card** — a Coral Bricks card replaces the generic Models editor for the `llm-coralbricks` namespace, with the API key field, mode label and balance.
- **Reasoning, tools and images** — streams text, `reasoning_content` (plus `reasoning` / `reasoning_details`), OpenAI tool calls (with strict post-assembly JSON argument validation), usage and errors; tool schemas are normalized to an object root; reasoning is replayed on assistant turns.
- **Prompt cache key** — sends a stable `prompt_cache_key` derived from the session id (on by default) so CoralBricks' automatic prefix cache can find the conversation.
- **Status command** — `/coralbricks` prints the billing mode, prepaid balance (in API mode) and live catalog/visibility counts.
- **Error classification** — HTTP and in-stream CoralBricks errors map to harness failure codes (`AUTH`, `QUOTA`, `RATE_LIMIT`, `MODEL_UNSUPPORTED`, `CONTEXT_WINDOW_EXCEEDED`, `INVALID_REQUEST`, `SERVER`, `TIMEOUT`, `TRANSPORT`).

## Quick start

| | |
|---|---|
| Repository | https://github.com/SakurajimMai/dsh-coralbricks-provider |
| DSH version | `>=0.3.0-rc.2` (`engines.dsh: >=0.3.0-rc.2`) |
| Node.js | `>=24.9` |
| Install (npm) | `dsh plugin --profile web add dsh-coralbricks-provider` |
| Config file | `$DSH_HOME/settings.yaml` → `llm-coralbricks:` |
| API key env | `CORAL_API_KEY` |
| Status command | `/coralbricks` |
| Multiple accounts | `accounts` dict / the settings page's Other accounts, one route per plan (Coding Agent Plan, Personal Unlimited, …) |
| Plan mode | DSH 0.4.0-rc.2+ coding-agent plan mode (`/plan`) works as-is, no extra setup |

### Get an API key

1. Sign up at https://www.coralbricks.ai/register.
2. Create a key at https://www.coralbricks.ai/api-keys. Keys look like `cb_...`.
3. Enter it in **Settings → Coral Bricks → API key** (stored in the DSH credential store, never in the settings file), or export `CORAL_API_KEY` before launching DSH.

### Install

From npm:

```sh
dsh plugin --profile web add dsh-coralbricks-provider
```

Or from a local clone:

```sh
git clone https://github.com/SakurajimMai/dsh-coralbricks-provider.git
cd dsh-coralbricks-provider
npm install && npm run build
dsh plugin --profile web add "$(pwd)"
```

You can also install it from the Web GUI under **Plugins → Add plugin**. After installing, reload or restart the Web app if prompted. **Settings → Coral Bricks** then appears in settings navigation, and **Settings → Models** shows the Coral Bricks card.

## Configure

```yaml
llm-coralbricks:
  apiKeyEnv: CORAL_API_KEY           # credential reference (env var name) for the key
  # apiKey: cb_...                   # composition-only literal; prefer the credential store
  apiBase: https://inference.coralbricks.ai/v1
  modelsCachePath: ~/.coralbricks/models-cache.json
  requestTimeoutMs: 300000           # first-byte budget
  streamIdleTimeoutMs: 300000        # per-read stall budget
  # visibleModels:                   # optional allowlist; unset shows all catalog models
  #   - <model-id>
  # modelVisibility: { <model-id>: true }   # per-model override (settings page)
  # modelNames: { <model-id>: "Custom Name" }
  # contextWindow: 1048576           # global override; 32K / 1M shorthand accepted in the UI
  # contextWindowOverrides: { <model-id>: 131072 }
  # maxOutputTokens: 131072          # optional cap; unset = omit max_tokens (gateway default); 0 also omits
  promptCacheKey: true               # send prompt_cache_key per session (default true)
  lang: en                           # /coralbricks command language (zh | en)
  mode: api                          # api (pay-as-you-go) | subscription
  # maxConcurrency: 1                # client-side lane cap; default: subscription 1, api unlimited
```

`apiBase` is trimmed of trailing slashes; a bare host (`https://inference.coralbricks.ai`) gets `/v1` appended. URLs with a username or password are rejected — use the credential store.

### Multiple accounts (Coding Agent Plan / Personal Unlimited, etc.)

The `accounts` dict gives every account its own provider route (`coralbricks-<id>`) with its own key, billing mode and the model subset that key enables — grouped separately in pickers by plan:

```yaml
llm-coralbricks:
  mode: subscription
  label: Personal Unlimited        # default account (route coralbricks) plan label
  accounts:
    coding:                        # route coralbricks-coding
      label: Coding Agent Plan
      mode: subscription
      apiKeyEnv: CORAL_CODING      # defaults to CORAL_API_KEY_<ID uppercased>
    billing:                       # route coralbricks-billing
      label: Pay As You Go
      mode: api
      apiKeyEnv: CORAL_BILLING
```

- Each key's models follow that key's `/v1/models` answer; API-mode balances are queried per account.
- Adding or removing an account applies live, no restart. Manage accounts in Settings → Coral Bricks → Other accounts (add, remove, plan label, key, concurrency); the Models page shows one card per account and removing a row removes that account.
- The top-level flat fields keep configuring the default account (route `coralbricks`); single-key compositions keep working unchanged.

### Key resolution order

1. A literal `apiKey` in the composition config (always wins).
2. The credential reference (`apiKeyEnv`, default `CORAL_API_KEY`) resolved through the DSH credentials service, or the launch environment in a headless profile without that service.
3. Nothing else: there is no external CLI auth file to fall back to.

### Context and output

| Option | Effect |
|---|---|
| `contextWindow`, `contextWindowOverrides` | Replace the catalog context window the harness meters and compacts on. Whole tokens 1 – 10,000,000; `32K` / `1M` shorthand accepted in the UI. |
| `maxOutputTokens` | Optional cap. By default `max_tokens` is omitted so CoralBricks applies the model's own default output budget and fits it to the room the prompt leaves. A positive value sends `min(value, model ceiling)`; `0` also omits the field. A per-call `maxTokens` from the host is capped at the model ceiling. |
| `promptCacheKey` | Sends `prompt_cache_key` (the session id, up to 512 chars) on Chat Completions. CoralBricks caches prefixes automatically; a stable key helps requests of one conversation find each other. |
| `modelNames` | Custom picker display names by catalog id; ids, request bodies, pricing and sort order are unchanged. |

## Billing modes: API vs Subscription

CoralBricks serves two billing models through the same gateway. Because the public API does not report which mode a key belongs to, the plugin lets you choose explicitly:

| | API mode (`mode: api`) | Subscription mode (`mode: subscription`) |
|---|---|---|
| Key | pay-as-you-go API key | subscription key |
| Billing | prepaid credit balance, per token | flat monthly subscription, unlimited tokens |
| Balance | `GET /v1/quota` shown in the settings page and `/coralbricks` | not applicable; hidden in the UI and skipped by `/coralbricks` |
| Concurrency | account limits; no client-side cap by default | one request at a time; the plugin queues concurrent requests to one lane (raise `maxConcurrency` if your plan has extra lanes) |
| Models | live `GET /v1/models` result for the key | live `GET /v1/models` result for the subscription key |
| Provider label | Coral Bricks (API) | Coral Bricks (Subscription) |

Because a subscription key defaults to one request at a time, the plugin's client-side lane queue keeps DSH's parallel calls (for example the main turn and a session-title request) from colliding with `429 concurrency_limit`; the queue holds a request until its stream finishes and honours cancellation while waiting.

## Models and pricing

No model list or price table is hardcoded in the plugin. Available chat models, capabilities (context window, max output tokens, image input, reasoning) and per-1M-token prices are fetched directly from `GET /v1/models` and cached per endpoint and key fingerprint. Non-chat rows (such as transcription, TTS or decision models) and retired models are filtered out of the chat picker automatically.

See CoralBricks' official pages for current plan and pricing details:
- Models & pricing: https://www.coralbricks.ai/pricing
- Subscriptions: https://www.coralbricks.ai/subscriptions

## Usage

### Model picker

After installing (and saving your key), open the model picker and choose a model under **Coral Bricks** (provider id `coralbricks`), or select it directly with:

```text
/model coralbricks/<model-id>
```

### `/coralbricks`

```text
/coralbricks
```

Prints the billing mode and the live catalog/visible model counts. In API mode it also prints the prepaid balance and pending spend (when non-zero); in subscription mode it skips the balance and prints the subscription note.

### Settings → Coral Bricks

- **Billing mode** — switch between **API mode** and **Subscription mode**.
- **API key** — write-only field; the saved key is shown only as a redacted preview. Saving writes through the credentials seam; clearing removes the stored key and refreshes the catalog.
- **Connection and balance** — API base override, client concurrency cap, **Test connection** (`GET /v1/models`), and (in API mode) the prepaid balance from `GET /v1/quota` with a refresh button.
- **Models** — per-model visibility checkboxes, custom display names, per-model context-window overrides, the global context window, the output budget, and the `prompt_cache_key` switch. **Save** commits every staged change in one settings mutation; **Discard** drops drafts.

## Notes and limitations

- **Chat Completions only.** CoralBricks' Responses API and background mode are not used; this plugin is a stateless Chat Completions client, which keeps the harness's full-history replay authoritative.
- **No browser sign-in flow.** CoralBricks keys are minted on the website; paste the key or use the environment variable.
- **Single account.** The plugin resolves one key per request (literal, credential store, or environment). There is no multi-account rotation or per-model account routing.
- **Billing mode is manual.** CoralBricks' public API does not expose the key's billing mode, so the plugin cannot auto-detect it; select `api` or `subscription` in settings or config.
- **No session cost readout yet.** Usage is reported to the harness (disjoint input/cache-read/output counts), and the live catalog carries per-model pricing, but the plugin does not add a composer cost estimate or session-cost projection.
- **No web search provider.** CoralBricks documents no web-search endpoint; the plugin does not register one.
- **Image input is model-gated.** A model is advertised with image input only when the live `/v1/models` row declares image input. Text-only routes receive deterministic placeholders for image blocks. Video input is not exposed by the harness modality vocabulary.
- **Reasoning replay** sends `reasoning_content` on assistant turns when the recorded history has it. It does not synthesize placeholders for missing reasoning.
- **ZDR** is an organization/key policy on CoralBricks' side, not a per-request header; configure it in the CoralBricks console.
- **Offline catalog.** With no cached file and no network access to `/v1/models`, the catalog starts empty until `/v1/models` becomes reachable; once fetched, each endpoint + key fingerprint keeps an on-disk cache for up to 24 hours.

## Permissions and privacy

- Chat requests, model listings, the balance query and the connectivity probe go to the configured `apiBase` with the bearer key.
- The plugin reads/writes the model cache at `modelsCachePath` (storing only a SHA-256 fingerprint of the endpoint/key, never the key itself) and stores the API key through the DSH credential store.
- The browser never receives the API key; the settings page reads the catalog and balance through the Host's Typert Remote endpoints (`coralbricks/models`, `coralbricks/quota`, `coralbricks/probe`).
- Request bodies and responses are not logged by the plugin.

## Development

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --import tsx --test tests/**/*.test.ts tests/**/*.test.tsx
npm run build       # tsdown -> lib/index.js + lib/client.js
npm run test:pack   # verify package.json exports and required bundle files
```

To try a local build in a profile: `dsh plugin --profile web add "$(pwd)"`. After changing `src/`, re-run `npm run build` and reload/restart the profile.

The package exports the plugin root, `/client`, `/locale/*.json`, and `/package.json`.

## License

MIT — see [LICENSE](./LICENSE). Portions modeled after [dsh-commandcode-provider](https://github.com/mars-sea/dsh-commandcode-provider) (MIT); see [NOTICE](./NOTICE).
