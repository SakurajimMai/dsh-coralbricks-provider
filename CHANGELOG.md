# Changelog

## 0.5.0

- Multi-account support: the new `accounts` dict gives every CoralBricks account its own provider route (`coralbricks-<id>`) with its own key, billing mode and key-scoped model catalog, so plan groups like "Personal Unlimited" and "Coding Agent Plan" stay separately selectable and separately billed. The top-level flat fields keep configuring the default `coralbricks` route, and existing single-key compositions work unchanged.
- Accounts apply live from settings writes (`loader/volatile-update` re-registers adapter routes and Models-page directory entries); the `/coralbricks` command summarizes every account, and the `coralbricks/models`, `coralbricks/quota` and `coralbricks/probe` remotes take an optional account selector.
- Settings page gains an Other accounts manager (add, remove, plan label, per-account key through the credential store, concurrency, balance and probe); the Models page renders one card per account, and removing a row unsets exactly that account.
- Verified end-to-end on DSH 0.3.0-rc.2 and 0.4.0-rc.2 fresh profiles with a three-account composition.

## 0.4.2

- Verified against DSH `0.4.0-rc.2` and `0.4.1-alpha.1`, whose web profile adds the coding-agent plan mode (`/plan`, `exit_plan_mode`): plan mode is framework-level (system-prompt section, command, and tool) and needs no adapter surface, so the provider works unchanged; compatibility metadata now lists both releases.

## 0.4.1

- Relaxed `engines.dsh` to `>=0.3.0-rc.2` (and matching `dsh-*` peer ranges) so DSH only enforces a minimum version instead of rejecting newer DSH releases such as 0.4.x, 0.5.x or later.

## 0.4.0

- Added compatibility with DSH `0.4.0-rc.1` (cordis 4.3): client Remote namespaces are injected under both the new `remote:<name>` associated service key and the legacy `remote.<name>` spelling, so the bundle attaches once on DSH 0.3.x and 0.4.x.
- Declared `engines.dsh: ^0.3.0-rc.2 || ^0.4.0-rc.1` and matching peer dependency ranges; updated `dsh.compatibility` and development dependencies to `0.4.0-rc.1`.
- Verified against DSH 0.4.0-rc.1: typecheck, unit tests, build, fresh-profile install and web boot.

## 0.3.2

- Removed the hardcoded model snapshot (`MODEL_SNAPSHOT`), static price tables and hardcoded subscription figures/model lists; the catalog, capabilities and pricing now come exclusively from the live `GET /v1/models` endpoint and its per-scope cache.
- Fixed catalog disk-cache deserialization (`scope` field), numeric zero pricing parsing, and emitted `llm/models-updated` when a live refresh changes the catalog.
- Hardened SSE tool-call assembly and validation (interleaved calls, invalid/missing arguments, non-empty length truncation vs premature EOF) and classified HTTP `402` as `QUOTA`.
- Fixed settings UI edge cases: "Show all" preserves custom names and context overrides while clearing stale `visibleModels` allowlists; clearing/changing the API key resets stale balance/probe state and refreshes the catalog; `apiBase` validation matches the Host parser; switching to unsaved API mode no longer queries `/v1/quota` before save; Models-page card refreshes credentials on open and disposes injected CSS on unload.
- Updated repository metadata and documentation to `https://github.com/SakurajimMai/dsh-coralbricks-provider` and removed hardcoded local paths.

## 0.3.1

- Removed the usage analytics page, the `coralbricks/analytics` Remote endpoint, the `/coralbricks usage` command and the related tests/docs. The plugin now focuses on the provider route, model catalog, billing modes, balance and settings.

## 0.3.0

- Complete live model catalog: `GET /v1/models` is fetched even without a key (it is public and returns the full catalog; with a key it returns the enabled subset), the `coralbricks/` id namespace is stripped, and the contract v2 fields (`max_output_tokens`, `input_modalities`, `capabilities.reasoning`, `pricing`, `endpoints`, `lifecycle`) are read. Snapshot entries now carry the same image, reasoning, output-limit and price facts.
- Output budget: `max_tokens` is omitted by default so CoralBricks applies the model default (128K, or 384K on DeepSeek V4.1 Flash) and fits it to the remaining context; `maxOutputTokens` is now an optional cap.
- Settings model list shows context window, max output, image input, reasoning support and prices per model.

## 0.2.0

- Distinguish CoralBricks' two billing modes: `mode: api` (pay-as-you-go, prepaid balance) and `mode: subscription` ($9.99/month, unlimited tokens, one request at a time).
- Settings page: billing-mode selector, subscription plan card, client concurrency cap, balance panel only in API mode.
- Subscription mode queues concurrent chat requests to one lane by default (`maxConcurrency: 2` for a second lane), hides the prepaid balance from the page, the Models card and `/coralbricks`, and labels the provider `Coral Bricks (Subscription)`.
- `/coralbricks` reports the billing mode; API mode still prints the prepaid balance.

## 0.1.0

- Initial release.
- `coralbricks` provider route using CoralBricks' OpenAI-compatible Chat Completions endpoint.
- Live `/v1/models` catalog with in-memory and on-disk cache, plus a bundled snapshot of the 14 public chat models with prices and tiers.
- Reasoning (`reasoning_content` / `reasoning` / `reasoning_details`), tool calls, usage mapping, image-gated input and error classification.
- Coral Bricks settings page: API key (credential store), API base, connectivity probe, prepaid balance (`/v1/quota`), per-model visibility, display names, context-window overrides, output budget and `prompt_cache_key`.
- Models-page provider card and `/coralbricks` command.
- Unit tests for messages, request bodies, stream decoding, catalog merge/cache, quota, errors and the command.
