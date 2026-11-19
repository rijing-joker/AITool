# Native command library

Provider Switch → Skills contains an independent **Command library** disclosure beside the existing role/project library. It keeps command content in the selected configuration environment. Creating, importing and saving an entry changes only the local library; these operations do not execute commands. Native files change only through a separate distribution preview and apply.

## Workflow

1. Create a local entry, or explicitly discover files for one native client. Discovery reads bounded command directories; it never runs the client or scans global instruction files.
2. Inspect the full native source, including frontmatter/TOML fields, and select a library name. Import preserves the original native file and starts with no targets. An occupied name can be changed before import.
3. Save body edits to the library. Select clients, then preview each native file and its complete projected content. A preview identifies create, adopt, update, keep, remove or original-file restore operations; any incompatible adapter or file conflict blocks apply.
4. Apply once. The library and native files have a durable private recovery record. To stop distribution, preview disabling all targets, then apply. Adopted originals regain their prior bytes and mode; files created by AiTool are removed.
5. Inspect **Distribution recovery** before restoring a transaction's prior library and native files. Outside edits block recovery and remain intact. A failed request may still have changed files: refresh the library and inspect recovery records before repeating a mutation.

Changing a command name and redistributing also handles its previously owned path. Deleting a local entry requires disabling its native files first. Refreshing the library keeps an editor draft and its original save revision; explicitly reloading the selected entry asks before discarding unsaved content or target choices. The parent page guards leaving the Skills tab and changing configuration directories while an editor is dirty or busy.

## Native adapters and parameter boundaries

| Client | Native directories and file format | Parameter and path contract |
| --- | --- | --- |
| Claude Code | Selected Claude root, `commands/**/*.md` | Library `$1`, `$2…` project as zero-based `$ARGUMENTS[0]`, `$ARGUMENTS[1]…`; `$ARGUMENTS` remains all arguments. Nested file paths are retained. |
| Pi | Selected Pi agent root, `prompts/*.md` | Default discovery is not recursive. Native `$1…`, `$@`, defaults and slices have Pi's own semantics. |
| OpenCode | Selected OpenCode root, `commands/**/*.md` and `command/**/*.md`; writes use `commands/` | Its final positional placeholder receives all remaining arguments. Native positional forms stay with OpenCode; new/cross-client positional projections are blocked. Native nested names use `/`. |
| Gemini CLI | Selected Gemini root, `commands/**/*.toml` | `$ARGUMENTS` projects as `{{args}}`; no individual position projection. The installed loader derives colon-separated command names from nested files. |
| Qwen Code | Default `~/.qwen/commands/*.md` | `{{args}}`, no individual position projection; unavailable when a configuration environment is selected because no Qwen root mapping exists. |
| Factory Droid | Default `~/.factory/commands/*.md` | `$ARGUMENTS`, no individual position projection; unavailable when a configuration environment is selected because no Droid root mapping exists. |
| Codex | Unavailable | Deprecated native custom prompts are not projected; commands are never substituted with a global `AGENTS.md`. |

The library's positional convention is one-based, but native argument parsing, quoting and automatic append behavior remain client-owned. Pi substitutes tokens even after a backslash and makes `$0` empty; its `${N:-default}`, `${ARGUMENTS:-default}`, `${@:-default}` and `${@:N[:L]}` stay native. These forms, ambiguous zero/escaped tokens and native execution interpolation are blocked when a projection cannot preserve their meaning. Imported client-specific agent/model/tool-control fields also block cross-client projection. Gemini target path segments are limited to 50 characters because its native loader truncates longer command names. An unchanged imported source projected back to the same client reuses exact bytes, including BOM and CRLF. Edits preserve unknown Markdown frontmatter/comments and TOML fields; portable backups preserve the native source.

Native source contracts were examined at Pi `96667f342a8da98ec7969caee7f920ace104436f` and OpenCode `44b6938b2ad2895bdd89d5d5cf753fb01ca8e3dd` (the latter moved its command implementation to `packages/core/src/`). The removed paths in the preceding package are not evidence of a successful fetch. Magpie command/import conventions are adapted from `81c666e1c23ec2ca550bd404a0d7891a862569c6`; its existing MIT license is retained.

## Storage, isolation and recovery

The version-1 `commands.json` SSOT is private (0600) under the existing scoped provider-switch root. It holds up to 128 commands in a 4 MiB store, with individual native/body reads at 100,000 UTF-8 bytes. File reads refuse symlinks at the target or existing ancestors, special files, invalid UTF-8 and directory escapes, and recheck inode, size and timestamps. Native preview tokens also bind source identity, hash and scope; write APIs require the library's strong revision and original scope.

Discovery allows at most two concurrent scans, eight levels, 2,048 visited entries and 256 returned files; up to 512 five-minute native preview tokens can exist. Distribution allows eight five-minute previews. Sorted per-file locks supplement the library store lock. Apply writes private native/store backups and a durable transaction manifest before mutation. A fault rolls back owned before/after facts; uncertain or outside edits retain a `recovery-required` journal and block new mutations. Explicit recovery rechecks the library, all files and scope under locks. Recent terminal journals retain the latest 20 plus referenced adopted-original backups and unresolved records; the API lists the latest 24, with a bounded 1,024-record metadata scan.

Encrypted provider-switch backups include portable commands, clearing targets, native machine origins, ownership and pending transaction metadata. Import preserves destination-owned receipts/entries so explicit disable remains possible; it rejects unfinished destination transactions and retained-name collisions. Command validation and replacement share one lock across the other store writes, and all supplied JSON parses before replacement. No import projects a native command. Login stores and credentials remain outside command backups.

All command API reads and writes require local authorization and return `Cache-Control: no-store`. The browser uses the existing `x-tokentracker-local-auth` transport. Bodies and source files remain local to this authorized command feature and do not enter analytics, telemetry or cloud sync.

## Verification

Meaningful Node tests cover native conversions, source identity/BOM/unknown metadata, scope/CAS/auth, encrypted portability and lock races, ownership/adoption/rename/disable, external edits and multi-stage rollback. UI tests cover local-only saving/import, preview gating, unknown mutation results, retained conflict drafts, explicit discard, unavailable clients, recovery conflicts and late responses.

```sh
node --test test/provider-switch-command*.test.js test/provider-switch-backup-export.test.js
node scripts/acceptance/command-native-contracts.mjs /absolute/pi-prompt-templates.ts /absolute/opencode-command.ts /absolute/installed-gemini/FileCommandLoader.js
node scripts/acceptance/command-library-ui.mjs
```

The native-contract probe evaluates argument helpers read from the pinned source files and invokes the installed Gemini recursive file loader in a temporary directory. The browser script serves the production Dashboard with real authenticated command handlers and synthetic native files in isolated roots, across both Chinese locales, light/dark themes and desktop/mobile widths. Fixture statements do not constitute a real Pi/OpenCode/Qwen/Droid CLI invocation or physical-device verification. Exact checks, captures and remaining limits are recorded in [the integration progress](upstream-integration-2026-11-18.md); local screenshots stay under `.impeccable/review/20261118/commands/`.
