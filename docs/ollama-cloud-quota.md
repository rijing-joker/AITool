# Ollama Cloud quota

The local Usage Limits page has a **Cloud plan accounts** disclosure. It uses the configuration directories selected in Provider Switch. Expanding it reads saved local account metadata; it does not contact Ollama. **Validate and save** explicitly checks the supplied key before storing it, and **Query quota** explicitly refreshes that account's windows. Updating a label with an empty key keeps and validates the saved credential. Removing the local login removes its key and cached facts; it does not delete the cloud account.

Provider Switch also recognizes Ollama Cloud rows for Claude, Codex, Gemini and Kimi. Their **Query quota** button uses that row's saved key, through a separate authorized, revision-checked endpoint. Listing cards and the legacy quota GET endpoint never trigger an Ollama request. Local Ollama and lookalike or nonstandard origins are not recognized as cloud plans.

## Native amounts and windows

Both surfaces use `src/lib/ollama-cloud-quota.js`, exposed by `provider-switch/plan-quota.js`. The request is always `GET https://ollama.com/api/balance` with the selected Bearer key. The configured cloud origin must be exact HTTPS `ollama.com`, without URL credentials or a nonstandard port; subdomains, a hostname placed in a relay's path and local Ollama are rejected. Redirects are refused.

| Native fields | Display |
| --- | --- |
| `included.balance_usd` and positive `allowance_usd` | Actual remaining and total USD for the current period; percentage is derived only from those amounts. |
| `included.period.from` / `until` | Native period start/end are retained; the end is displayed as reset time. A missing end remains unknown. |
| Legacy `included.session.remaining_percent` | Session percentage with its native reset. No five-hour duration is invented. |
| Legacy `included.weekly.remaining_percent` | Weekly percentage with its native reset. |
| `purchased.balance_usd` | Separate purchased-credit balance, including an explicit zero. It is not added to included plan allowance. |
| Zero allowance, or a purchased-only reply without included allowance | Pay as you go; no included window is manufactured. |

Missing, boolean, nonfinite or unrecognized amounts remain unknown. An explicit zero remaining is valid and depleted. HTTP 401 reports rejected/expired credentials; 403 reports suspension; 429 and other HTTP failures retain their failure state. Error response bodies are discarded. The native JSON read is bounded to 512 KiB and the request to 15 seconds; caller cancellation reaches the transport.

The contract was checked against cc-switch `09678477ec19947f1ea67966a49271a1dddd308c` (`src-tauri/src/services/coding_plan.rs`) and Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` (`internal/provider/ollama_usage.go`). Magpie preserves the legacy session's unknown span; this implementation retains that distinction. Existing MIT notices remain in the repository.

## Local credentials, cache and conflicts

`cloud-plan-accounts.json` lives under the selected private provider-switch root, with up to 32 accounts and a 512 KiB store. Keys are opaque header-safe strings up to 4,096 characters. Store files are 0600 and the internal account directory is 0700. Existing ancestors and the file are checked against symlink/special-file redirection; bounded reads recheck inode, size and nanosecond timestamps. Mutation revisions bind the root, file identity and content, and are checked again under the store lock after validation. Directory and outside credential changes prevent committing or publishing an earlier request's result.

The process-local quota cache keeps at most 64 account entries, with a 60-second successful-result TTL, two concurrent queries and two concurrent validations. Explicit UI queries bypass this cache. Status reads can show the prior result and its query time, with a retained failed-query warning when applicable. Failed refreshes preserve a previous valid result as stale; a subsequent successful query clears that warning. Key changes and logout invalidate the account's facts and cancel its running query. A failed or disconnected mutation can have an uncertain outcome: reload accounts to inspect the actual stored result before retrying. Refresh does not silently replace a dirty editor's original save revision.

All cloud account and provider-row query endpoints require existing local authorization and return `Cache-Control: no-store`. The browser uses `x-tokentracker-local-auth`. Credentials are excluded from portable provider-switch backups. Only parsed quota metadata is cached; credentials, error bodies and account content never enter analytics queues, telemetry or cloud synchronization.

## Verification

```sh
node --test test/cloud-plan-*.test.js test/ollama-*.test.js test/provider-switch-quota.test.js
npm --prefix dashboard test -- src/pages/cloud-plan-panel.test.jsx src/pages/ollama-provider-quota.test.jsx src/pages/provider-quota-line.test.jsx
node scripts/acceptance/cloud-plan-ui.mjs
```

Tests cover amounts/unknowns, legacy spans, exact origin, HTTP failures, bounded responses, cancellation, authorization, root/CAS/file conflicts, private permissions, local-only reads, stale cache recovery and logout. UI tests cover explicit calls, dirty-route guards, retained conflict drafts, duplicate actions, credential rotation, late results and distinct purchased balances. The browser probe runs the production Dashboard and real authenticated HTTP handlers with private synthetic credentials and an official-response fixture on loopback. It checks all eight locale/theme/width combinations without reading a real account or credential.

Current counts, hashes, captures and remaining verification limits are recorded in [the integration progress](upstream-integration-2026-11-18.md). A real authenticated read of Ollama Cloud, actual balances, physical devices and screen-reader operation remain unverified; loopback responses do not replace that evidence.
