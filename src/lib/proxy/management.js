const paths = require("./paths");

// Thin HTTP client for the CLIProxyAPI core Management API
// (http://127.0.0.1:<port>/v8/management/*, Bearer <management secret-key>;
// the built-in /v0/management namespace retires on 2027-01-01).
// Uses undici (already a runtime dependency of the CLI).

// Every management response carries the running core's version
// (X-CPA-VERSION). Feature gating reads it from the core that actually
// answers, which may differ from the binary AiTool installed.
let serverVersion = null;
function runningServerVersion() {
  return serverVersion;
}

// The version of the core answering right now; asks it when this process has
// not recorded one yet. Unknown stays null, never a guess.
async function probeServerVersion() {
  if (serverVersion) return serverVersion;
  const result = await request("GET", "/v8/management/server/server-id", { timeoutMs: 3_000 });
  return result.serverVersion || null;
}

async function request(method, route, { query, body, ifMatch, contentType = "application/json", timeoutMs = 15_000 } = {}) {
  const config = require("./config");
  const port = config.getServerPort();
  const token = config.getManagementKey();
  if (!token) {
    return { ok: false, status: 0, error: "management-key-unavailable" };
  }
  const url = new URL(`http://127.0.0.1:${port}${route}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }
  }

  const { request: undiciRequest } = require("undici");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await undiciRequest(url, {
      method,
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${token}`,
        "accept-encoding": "identity",
        ...(body !== undefined ? { "content-type": contentType } : {}),
        ...(typeof ifMatch === "string" ? { "if-match": ifMatch } : {}),
      },
      body: body !== undefined ? contentType === "application/json" ? JSON.stringify(body) : String(body) : undefined,
    });
    const text = await response.body.text();
    let parsed = null;
    if (text) {
      try {
        parsed = route.endsWith(".yaml") && response.statusCode < 300 ? text : JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    const version = response.headers["x-cpa-version"];
    if (typeof version === "string" && version.trim()) serverVersion = version.trim();
    return { ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode, data: parsed,
      etag: typeof response.headers.etag === "string" ? response.headers.etag : null,
      ...(typeof version === "string" && version.trim() ? { serverVersion: version.trim() } : {}) };
  } catch (error) {
    return { ok: false, status: 0, error: error?.code || error?.message || String(error) };
  } finally {
    clearTimeout(timer);
  }
}

async function ping() {
  const result = await request("GET", "/v8/management/config", { timeoutMs: 3_000 });
  if (result.ok) return { reachable: true };
  if (result.status === 401 || result.status === 403) {
    return { reachable: true, authError: true };
  }
  return { reachable: false, error: result.error || `status ${result.status}` };
}

module.exports = { request, ping, runningServerVersion, probeServerVersion };
