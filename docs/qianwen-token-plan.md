# Qwen AI Token Plan

Usage Limits → **Cloud plan accounts** stores independent Qwen console logins in the configuration directory selected in Provider Switch. Choose Qwen AI Token Plan, enter an account name, then either **Sign in to Qwen** or explicitly supply a console access token and **Validate and save**. Model invocation keys and Alibaba RAM credentials are separate; neither is substituted for a console login. Existing Qwen CLI credentials and its default account are not read or changed.

## Official login and querying

Device approval uses the official QianWen CLI 1.10.0 contract reviewed in Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` (`internal/provider/qianwen_plan.go`, MIT). A random client ID and PKCE S256 verifier bind `https://t.qianwenai.com/cli/device/code` and `/token`. Approval links must use exact HTTPS `account.qianwenai.com`, without URL credentials or a nonstandard port. The polling token and verifier remain in process memory without separate fields in dashboard responses or disk storage. The dashboard receives the issuer's approval URL, including the authorization parameters needed to open that page.

The server polls only after an explicit login action, at the issuer's interval, slowing down when requested. Local status reads do not advance the poll and never query usage. The flow ends at the issuer's deadline, on denial, cancellation, a changed store/directory, or an error. Canceling an unfinished approval prevents its late credential from being stored. Once approval enters the locked save phase, cancellation reports busy; reload accounts if a response is lost. Navigation protection lets the user keep editing while a login is pending, then cancel it from the same editor. Removing an account cancels its pending replacement login. Server shutdown cancels pending flows and waits for active save operations. A restarted server has no pending device flow.

Successful approval saves only the granted access token, native expiry and supplied user ID/email. Unknown identity and expiry stay unknown. There is no refresh token or silent login refresh; expired access requires signing in again. A directly supplied token is validated by querying quota before storage and has unknown identity/expiry. Leaving that field empty during an update retains the saved token and its native metadata.

Quota is a separate explicit action after device approval. Each query mints a console token with `GenerateCLIAccessToken` / `2026-02-10` at `https://cli.qianwenai.com/data/v2/api.json`, then calls the fixed `https://cs-data.qianwenai.com/cli/api.json` gateway with `consoleSite: QIANWENAI`, region `cn-beijing` and API `zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage`. Minted console tokens are used only for that query and are not stored.

## Native windows and private state

`per<N><Hour|Day|Week|Month>Percentage` is a **0–1 used fraction**, converted to a percentage once. Zero usage is valid. Invalid/missing values remain unknown; no token allowance is invented. Native reset timestamps stay with their own window, and unzoned console dates use Beijing time. Monthly windows carry no assumed 30-day duration. Several custom windows retain distinct native identities.

The version-1 scoped `cloud-plan-accounts.json` remains backward compatible with Ollama accounts. Files use 0600 and the account directory 0700; bounded reads, private-path checks, root/file/content revisions and a locked save guard protect writes. Account kinds cannot be changed in place. All login/account/query endpoints require local authorization and return `no-store`. Device grants, console credentials and cached facts stay outside analytics, uploads and portable backups.

Successful quota caching is process-local and short lived. Failed queries retain dated last-good facts with a visible warning, including after reopening the page. Native access expiry also marks retained facts stale without querying the cloud. Credential changes and removal cancel running queries and clear cached facts; outside revisions or directory changes prevent earlier results from being published. Reloading accounts preserves an editor's original save revision until that editor is explicitly discarded and reopened.

## Verification

```sh
node --test test/qianwen*.test.js test/cloud-plan*.test.js test/ollama*.test.js test/provider-switch-quota.test.js
npm --prefix dashboard test -- src/pages/qianwen-plan-login.test.jsx src/pages/cloud-plan-panel.test.jsx src/pages/ollama-provider-quota.test.jsx
node scripts/acceptance/qianwen-plan-ui.mjs
```

Fixtures cover exact issuers, transmitted PKCE binding, native credential casing, plain-text HTTP 400 login statuses, fractional windows, timezone, zero/unknowns, private storage, explicit calls, auth/revisions, cancellation, late approval, logout and scope conflicts. The browser probe uses the production dashboard and real authenticated local handlers with loopback official-response fixtures. It does not use a real cloud account. Counts and remaining limits are recorded in [integration progress](upstream-integration-2026-11-18.md); actual Qwen approval, real quota/billing, physical devices and screen-reader operation remain pending.
