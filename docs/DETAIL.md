# Coral Bricks

Unofficial DeepSeek Harness provider for CoralBricks' OpenAI-compatible inference API. Modeled after dsh-commandcode-provider; not affiliated with Coral Bricks.

Repository: https://github.com/SakurajimMai/dsh-coralbricks-provider

## What it does

- Registers the `coralbricks` provider route and a **Coral Bricks** card on the Models settings page.
- Distinguishes **API mode** (pay-as-you-go key, prepaid credit balance, per-token billing) and **Subscription mode** (flat monthly plan, unlimited tokens, one request at a time by default, configurable extra lanes). Subscription mode hides the balance, shows the plan card, labels the provider `Coral Bricks (Subscription)` and queues concurrent requests to one lane by default.
- Streams Chat Completions with text, reasoning (`reasoning_content` / `reasoning` / `reasoning_details`), tool calls, usage and classified errors.
- Fetches the live `GET /v1/models` catalog directly (public without a key; key's enabled subset when authenticated), normalizes the `coralbricks/` id namespace and reads context, max output, input modalities, reasoning, prices and lifecycle status. Cached per endpoint and key fingerprint in memory and at `~/.coralbricks/models-cache.json` with no hardcoded model list.
- Adds a **Coral Bricks** settings section: billing-mode selector, write-only API key (credential store), API base, client concurrency cap, connectivity probe, prepaid balance from `GET /v1/quota` (API mode only), per-model visibility, custom display names, context-window overrides, output budget and `prompt_cache_key` switch.
- Adds `/coralbricks` to print the billing mode, prepaid balance (API mode) and live catalog/visibility counts.

## Usage

1. Install the bundle (`dsh plugin --profile web add dsh-coralbricks-provider`) and open **Settings → Coral Bricks**.
2. Paste a key from https://www.coralbricks.ai/api-keys (or export `CORAL_API_KEY` before launching DSH) and save.
3. Pick a model under **Coral Bricks** in the model picker, or `/model coralbricks/<model-id>`.

Configuration lives in `$DSH_HOME/settings.yaml` under `llm-coralbricks:`; the API key is stored through the DSH credential store. Set `mode: api` or `mode: subscription` to match the key; the public API does not report the mode, so it is an explicit choice.

## Limits

- Chat Completions only (no Responses API or background mode).
- No browser sign-in, no multi-account rotation, no web-search provider, no composer/session cost readout yet.
- Image input is advertised only when the live catalog row reports image support.
- ZDR is an organization/key policy in the CoralBricks console, not a per-request header.

## Permissions

Chat, catalog, quota and probe requests go to the configured `apiBase` with the bearer key. The browser reads catalog/quota facts through Host-side Typert Remote endpoints and never receives the key. Request bodies and responses are not logged by the plugin.
