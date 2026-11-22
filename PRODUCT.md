# AiTool — Product Context

register: product

## Product purpose

Local-first AI toolbox that merges three products into one dashboard:

1. **AI gateway** (EasyCLIProxyAPI / CLIProxyAPI parity) — a Node management layer driving the external `cli-proxy-api` core: OpenAI / Anthropic / Gemini-compatible endpoints on loopback, with per-request usage records and cost estimates (models.dev pricing).
2. **Provider config management** (cc-switch parity) — named per-tool provider presets projected into the live config files or launch profiles of fourteen tools (Claude Code, Codex, Gemini, Antigravity CLI, Grok Build, OpenCode, OpenClaw, Hermes, Pi, MiniMax Code, Kimi Code, oh-my-pi, DeepSeek Harness and Copilot CLI), plus shared MCP servers and skills, per-app prompts, reusable profiles, multi-app bundles, drift diagnostics and project/role distribution. Copilot BYOK cards add named providers and models to its native catalog; select the model in Copilot's `/model` menu.
3. **Token usage analytics** (vendored TokenTracker) — 45 AI coding tools parsed into local half-hour buckets; proxied requests fold into the same trends, model breakdown, and cost views as native CLI usage.

CLI history is a separate local surface for fourteen tools: transcripts, tool results, diffs, full-content search and Markdown export. It reads existing logs and caches them in bounded memory. Authenticated actions can resume sessions, reveal paths and delete supported native histories after identity/revision confirmation. Closed Linux native AGY CLI sessions support deletion with native locks and private recovery, including a recovery list when no history rows remain; other AGY roots/platforms, MCode, DSH and Copilot stay in their native apps. An explicitly enabled, bounded local message-search index supports finding text across sessions and is deleted on opt-out; conversation bodies do not enter analytics queues or cloud sync.

Proxy → Requests compares median first-token latency and decode speed for the same response model across proven native sources, with sample details and retained-history limits. Short replies and failures do not establish speed; legacy or unknown native sources remain visible without supplier rank. Expanding the comparison reads local metadata and starts no inference. A separate fixed-task disclosure previews four declared arithmetic, sequence and local tool checks, then explicitly runs up to six calls per repetition through the selected native supplier key and model. Checks continue in the local server, can be canceled, and save observed results and metadata without conversation bodies. Missing usage or prices remain unknown; behavior checks do not prove model identity.

Local-first: managed config writes have backups and conflict checks; automatic cloud sync is off until enabled. A manual `aitool sync` is a one-time upload request when account/device credentials are available, without changing that preference. Proxy inference forwards content to the selected upstream; optional search, vision and intent classification have their own explicit activation. See [Privacy](docs/PRIVACY.md).

This personal fork runs from a checkout as the CLI (`serve` on :7680), dashboard and native apps. The inherited hosted dashboard at www.tokentracker.cc belongs to upstream. macOS/Windows/Linux TokenTracker apps bundle Node + CLI + dashboard; the separate `desktop/` AiTool shell depends on the checkout and installed Node. Fork work follows [CLAUDE.md](CLAUDE.md): ordinary `dev` commits, no version bump or release. See the [architecture overview](docs/architecture.md) for boundaries and the [documentation index](docs/README.md) for module guides.

Provider Switch → Skills also manages a scoped local command library. Users explicitly discover and inspect native command files, import with no distribution targets, then preview and apply each compatible client file. Command operations do not execute the command; owned distribution can be disabled or restored from private recovery records while preserving outside edits.

Usage Limits can explicitly query Ollama Cloud accounts for included allowances, native legacy windows and separate purchased credits. Provider Switch cards use their own saved key. Local account status reads start no cloud query; failed reads retain dated stale facts, and keys stay in the selected private configuration directory outside portable backups.

Cloud plan accounts also support Qwen console Token Plan login through the official device approval page or an explicitly supplied console access token. Account identity, native access expiry and separate plan windows retain unknown values. Querying usage is explicit; expired access requires signing in again, and existing Qwen CLI accounts and Alibaba RAM credentials remain independent.

Baidu Qianfan personal Token Plan accounts use a console Cookie supplied explicitly by the user. Monthly resources and individual gifts, purchased packs and promotional packs retain their own balances, expiries and availability. No browser cookies are scanned; ended sessions retain a visible local marker, and only explicit validation/querying contacts the console.

Antigravity saved accounts belong to the selected configuration environment. Quota reads and saved-copy removal keep the native login; switching checks fresh identity and retains private recovery for interrupted writes. The account panel explains unknown native identity, stale versions and outside edits, and can finish a proven state or explicitly keep the current login. Windows credential-manager integration is implemented behind a native verification gate and remains unavailable until real Windows evidence is obtained; existing macOS compatibility remains.

Proxy → Upstreams can explicitly enable an installed official Antigravity CLI as a text and client-tool API through separate native account directories. Signing in or refreshing models does not enable it. Pending tools retain their execution, while disable cancels owned processes and preserves outside core edits. Exact native usage is counted once; missing usage stays unknown. Linux directory and process isolation is verified with synthetic inference; real OAuth and other platforms remain pending.

## Users

Developers and AI-power-users who run multiple agent CLIs daily — often against relays, pooled accounts, and provider plans they switch between — and want a single, trustworthy view of consumption and cost. They are fluent in tools like Linear, Raycast, Vercel, and GitHub. They check usage both at a desk (deep review) and on a phone (quick glance: "how much did I burn today / where am I on the leaderboard"). They distrust inflated numbers, so accuracy and legible key metrics matter more than decoration.

## Tone & principles

- Quiet, precise, trustworthy. The tool disappears into the task. Earned familiarity over novelty.
- Numbers are the hero content, but never the gradient-glow "hero-metric" cliché. Big figures must stay legible and never clip.
- Mobile is a first-class glance surface, not a shrunk desktop. Core metrics (total tokens, cost, your rank) must be visible without horizontal scrolling.
- Per-provider breakdown is secondary detail: fine to defer to a tap/expand on small screens.
- Local-first is a promise, not a tagline: loopback by default, backups and conflict checks for managed writes, automatic cloud sync off until the user opts in. Trust is the feature.

## Anti-references

- SaaS-cream landing-page gloss, neon-on-black "crypto" dashboards, gratuitous glassmorphism.
- Wide data tables that force horizontal scrolling on phones and bury the key column off-screen.
- Fluid/clamp display type that shrinks unpredictably inside narrow panels.
