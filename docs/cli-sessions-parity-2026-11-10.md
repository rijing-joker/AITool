# CLI Sessions — CC Switch parity, 2026-11-10

Reference: [cc-switch bd487e83927f4634b62572cd6e412e8253a9377e](https://github.com/farion1231/cc-switch/tree/bd487e83927f4634b62572cd6e412e8253a9377e). This is a CommonJS Node/React HTTP port; no Rust engine is bundled. The MIT notice ships in `src/lib/resources/cc-switch-sessions-license.txt`.

## Behavior

The route retains the AiTool shell and uses local CC Switch tokens: compact source/search/grouping controls, 56px session rows, native operation menus, 820px reading rows, source-specific tools and a 260px desktop outline. Projects default closed. Old preferences migrate as sources arrive; returning from a reader preserves list state. Phone reading starts with the outline closed; coarse-pointer actions retain 40px targets.

Fourteen sources are registered: Claude, Codex, Gemini, OpenClaw, Copilot, AGY, OpenCode, Hermes, Grok Build, Pi, OMP, MiniMax Code, Kimi and DSH. OpenClaw display names come from its native sessions index; Copilot uses workspace metadata and filters internal child-agent/intent records. Distinct Codex stateDB titles override session_index titles, with a read-only fallback when the DB cannot be read.

Ordered blocks retain native message/turn/call identities, text, thinking, tools/results, images, events and step metadata. Native turns take precedence; legacy messages remain supported. Successful grouping follows source rules. Single successful steps display directly, failures remain accessible, and the outline follows reading position. Find counts occurrences and positions question/step/reply hits, including nested outputs. Cross-session FTS searches full visible prose in segments and supplies up to three individually addressable message snippets.

Copy/export uses original turns and complete matching-revision content. Multiple lazy prose blocks are copied together; injected context stays excluded, and thinking is opt-in. Local raster images use bounded lazy references and fit/actual-size previews. Remote images require a click; clipboard copying depends on browser support and remote CORS.

## HTTP contracts

- `GET /api/cli-sessions`: source directories and schemaVersion 2.
- `GET /list?app=<id|all>`: metadata, counts, partial failures and capabilities.
- `GET /read`: compatible legacy complete/preview transcript; `format=blocks` selects v2.
- `GET /stream?app&path`: NDJSON header, contiguous batches, done/error. Parsing completes before the header; interrupted streams never enable whole-conversation export.
- `GET /content?app&path&revision&ref&offset`: versioned text/JSON fields, at most 128 Ki UTF-16 characters per page. A reference never authorizes a read.
- `GET /image?app&path&revision&ref|imagePath`: raster bytes, at most 20 MiB; directories are bounded to session/tool roots, sidecars and the verified non-root project.
- `GET/PUT /settings`, `POST /launch`, `POST /reveal`: terminal preference, regenerated argv/cwd and file-manager positioning.
- `POST /delete-preview` / `POST /delete`, `{items:[{app,sessionId,sourcePath,revision?}]}`: fresh preview revision, required confirmation revision and per-item outcomes.

Settings/history mutations and native launches require existing local authentication. Client home/environment overrides are ignored. Root/revision checks precede cached reads and mutations; changing revisions remounts lazy reader state. Old servers retain reading/copying and do not acquire deletion capability.

AGY/MCode/DSH/Copilot deletion remains in native apps. Codex removes only the selected thread's pages/compressed siblings and refuses parent sources needed by children. SQLite deletion uses native keys and a transaction. OMP artifacts are removed with their parent. File staging is outside registered transcript roots, so temporary/recovery copies do not become new usage sessions; conflicts retain recovery files. History removal never clears analytics buckets. Local FTS stays opt-in, capped at 256 MiB, rebuilt on schema changes and erased on opt-out.

The later [D1 extension](agy-session-delete.md) enables closed Linux native-cli/managed-cli AGY histories after OS-lock and exact-key checks, with durable private recovery. Other AGY roots/platforms remain blocked. Authenticated `GET /recovery` lists pending native records without bodies, even with no history rows; `POST /recover` requires the manifest's fresh strong revision.

Deletion previews include OMP artifact directories and backups; their recursive file inventory participates in the confirmation revision. Batch selections sharing a SQLite database are validated together and deleted in one transaction, with the whole database group rolled back on failure. OpenClaw batches stage the selected transcripts and update their shared agent index once. Native writes after a preview still require fresh confirmation. Pi-format inline images (`data` / `mimeType`) use the same bounded, revision-checked image references as other raster attachments.

## Verification and remaining platform limits

Synthetic browser fixtures intercept local APIs and external traffic. `dashboard/scripts/verify-cli-session-parity.mjs` covers 1440/1280/768/390px, light/dark and English/Chinese, streamed reads, four occurrence hits and overflow. Reader/scroll scripts cover a hit on line 441 of a 450-line output, distant reading-row virtualization, outline/reply navigation and repeated list returns.

The fixed upstream frontend was run in a temporary checkout with mocked Tauri IPC and the same conversations. Screenshots compare equivalent session-area geometry; upstream navigation remains outside scope. Destructive tests use temporary native stores. Linux/macOS/Windows adapters are verified through process/argv tests. This host lacks a graphical desktop session: real terminal/file-manager launch, macOS/Windows hosts and native image clipboard behavior still require desktop smoke tests. No real user histories or credentials enter fixtures or screenshots.

Final validation: Node 24 full suite **4865 passed, 12 skipped, 0 failed** (4877 cases); related frontend **55 passed**. Browser matrix **16 size/theme/locale cases**, additional diff/image/error/delete-confirmation scenes **16 cases**, and reader/scroll navigation checks passed. Typecheck, dashboard build, scoped ESLint, copy/Chinese locale coverage, UI hardcode and architecture guardrails passed. Impeccable detector returned an empty findings list.

Local screenshot evidence:

- [Desktop reader](/home/lrj-linux/.codex/visualizations/2026/11/09/01a1c136-dda1-7a00-8375-fb84645db7c5/implemented/aitool-reader-1440-light-en.png)
- [Fixed upstream reader](/home/lrj-linux/.codex/visualizations/2026/11/09/01a1c136-dda1-7a00-8375-fb84645db7c5/implemented/cc-switch-reader-1440-light-en.png)
- [Reader overlay](/home/lrj-linux/.codex/visualizations/2026/11/09/01a1c136-dda1-7a00-8375-fb84645db7c5/implemented/reader-overlay-light.png)
- [Mobile reader](/home/lrj-linux/.codex/visualizations/2026/11/09/01a1c136-dda1-7a00-8375-fb84645db7c5/implemented/aitool-reader-390-dark-zh.png)
- [Applied diff](/home/lrj-linux/.codex/visualizations/2026/11/09/01a1c136-dda1-7a00-8375-fb84645db7c5/implemented/aitool-diff-1440-light.png)
- [Deletion confirmation](/home/lrj-linux/.codex/visualizations/2026/11/09/01a1c136-dda1-7a00-8375-fb84645db7c5/implemented/aitool-delete-390-dark.png)

The upstream's orange action palette is preserved. Native shell/clipboard support still depends on the host; no real graphical launch was claimed on this headless Linux host. Restart the local service/native app and reload the dashboard to load updated backend modules. No release/version changes are included.
