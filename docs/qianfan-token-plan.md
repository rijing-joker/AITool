# Baidu Qianfan Token Plan

Usage Limits → **Cloud plan accounts** can save an independent Baidu console session for personal Qianfan Token Plan usage. Choose Baidu Qianfan Token Plan, name the account and explicitly paste the **Cookie request-header value** from the console's `tokenPlanPersonal/resource` request in your browser's Network panel. Paste the value, without the `Cookie:` header name. The console link opens its official page; AiTool never scans browser cookies. Model API keys, BCE model keys and Alibaba RAM credentials are not console logins.

**Validate and save** reads the two native console endpoints before storing the session. **Query quota** explicitly refreshes it. Leave the credential empty during an update to retain and validate the saved Cookie. Removing a local login deletes its saved Cookie and facts, without deleting the Baidu account or changing an installed CLI login.

## Fixed console contract

The protocol adapts Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6`, `internal/provider/qianfan_plan.go` (MIT):

| Request | Native meaning |
| --- | --- |
| `GET https://console.bce.baidu.com/api/qianfan/charge/tokenPlanPersonal/resource` | Separate native resources: status, billing mode, used/total credits or tokens, expiry and renewal flag. Native `apiKey` is discarded. |
| `GET https://console.bce.baidu.com/api/qianfan/charge/tokenPlanPersonal/pack/list` | Individual packs: native ID/name/type/status, credits, expiry and availability. |

Both requests send the explicitly saved Cookie, official console Referer and `X-Requested-With: XMLHttpRequest`. The origin is fixed HTTPS; redirects are refused. Redirects, 401/403 and HTML login pages mean ended authentication. JSON errors with native login/session/unauthorized codes are treated the same. Other HTTP/schema errors remain failures with unknown current quota; raw response bodies are never returned to the dashboard. Responses are limited to 1 MiB and the combined query to 15 seconds, with caller cancellation.

The reviewed endpoints return `result.items`. Each list is bounded to 64 entries and an explicit `hasMore` response is rejected rather than silently reported as complete. Unzoned console dates are interpreted in Beijing time; the UI displays them in its locale. Expiry belongs to the native pool, and is not presented as a guessed quota reset.

## Separate pools and unknown values

Monthly resources, gifts, purchased packs and special promotional packs are separate rows. Several native resources retain their own identities/statuses; no pool amounts are added into a misleading monthly remainder. Released or expired resources stay visible as unavailable history, and a reply without an active resource reports no active personal plan. A pack-only account can still show its native gifts separately.

Native `gift` packs appear as gifts. The reviewed `guoqing_lite` / `guoqing_pro` types remain promotional; other named native types follow the reviewed purchased-pack contract. Missing type stays unknown. Each pack retains its own native ID/name, remaining/total amounts, expiry and availability flag. The account and pool-type heading stays visible while scrolling a long pack list; ended authentication and rejected credentials name the console Cookie as the recovery input. Expired/inactive packs are unavailable even if their raw native flag says usable; that raw flag remains separate metadata. Unknown flags stay unknown.

Explicit zero remains zero. Missing, boolean, nonfinite or negative amounts remain unknown. When the native remaining field is absent, a remainder is derived only from known used and total amounts. Percentage is derived only with a positive total and known remainder. The UI preserves small positive amounts using scientific notation where necessary; an unknown amount is never displayed as zero. Empty lists manufacture no allowance or credit pack.

## Credentials, renewal and recovery

The existing version-1 scoped `cloud-plan-accounts.json` stores the explicit Cookie alongside independent Ollama/Qwen accounts. The Cookie value is bounded to 16 KiB and header-safe native name/value pairs; files remain 0600 under a 0700 account directory. Strong root/file/content revisions and a locked write protect saves. The total private store remains 512 KiB/32 accounts, and all account/query operations require existing local authorization with `no-store` responses. Credentials are excluded from portable backups, analytics and uploads.

Successful console replies can renew Cookie values between the two native reads. Domain/path and deletion/expiry attributes are checked; cookies outside the official console's domain/path contract are rejected. Original Cookie order, including duplicate names, stays unchanged when no replacement is sent. A renewal that matches several same-name values is rejected because the copied header does not identify their paths; no mixed result or guessed credential is saved. A successful explicit query persists renewal only under its original scope/store revision, then returns a redacted current inventory so the dashboard can use the new revision. An editor retains its original save revision, preserving a conflict draft instead of overwriting a renewed or outside-edited credential. Validation also stores the successfully renewed Cookie, rather than the earlier supplied value.

Authentication failure preserves dated last-good facts as stale and persists an ended-login timestamp. Reopening the page does not query the console. Server restart retains the ended marker but loses the process-local quota cache; the interface reports unavailable cached facts instead of inventing a balance. A successful explicit query or credential validation clears ended authentication. Logout and credential changes cancel old queries; outside credential/store/scope changes prevent a delayed renewal or result from being published. Uncertain saves require reloading accounts to inspect the actual outcome before repeating.

## Verification

```sh
node --test test/qianfan*.test.js test/cloud-plan*.test.js test/qianwen*.test.js test/ollama*.test.js
npm --prefix dashboard test -- src/pages/qianfan-plan-facts.test.jsx src/pages/cloud-plan-panel.test.jsx
node scripts/acceptance/qianfan-plan-ui.mjs
```

Fixtures cover independent month/gift/purchased/promotional pools, zero/unknown/tiny amounts, expiry/timezone, ended authentication, Cookie renewal and safe attributes, private storage, authorization/revisions, logout and late writes. The browser probe uses the production dashboard and actual authenticated local HTTP handlers, private synthetic credentials and loopback official-response fixtures, including 64 packs and service restart. Current results and remaining limits are recorded in [integration progress](upstream-integration-2026-11-18.md). Real Baidu console authentication, quota/billing, renewal across a live session, physical devices and screen-reader operation remain pending.
