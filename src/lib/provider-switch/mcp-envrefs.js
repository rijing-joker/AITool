"use strict";

// One stored syntax; projection never resolves a credential into a live file.
// Client mappings follow the Magpie envref audit (see docs/magpie-integration-research.md).
const REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const whole = value => /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value)?.[1];
const hasRef = value => typeof value === "string" && /\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(value);
const supplements = new Map();
const environmentKey = env => JSON.stringify([env.HOME, env.USERPROFILE, env.SHELL, env.PATH]);
function cachedEnvironment(env = process.env) {
  const cached = supplements.get(environmentKey(env));
  if (!cached || Date.now() - cached.at > 60000) return env;
  const result = { ...cached.values, ...env };
  for (const [name, value] of Object.entries(cached.values)) if (!env[name] && value) result[name] = value;
  return result;
}
// Only explicit checks/calls reach this function. Resolved values never leave
// memory or get projected into native config files.
async function resolveEnvironment(spec, { env = process.env, platform = process.platform, signal, runner } = {}) {
  const available = cachedEnvironment(env);
  const missing = referenceNames(spec).filter(name => available[name] === undefined || available[name] === "");
  if (!missing.length) return available;
  const run = runner || require("node:util").promisify(require("node:child_process").execFile);
  const options = { env, signal, timeout: 2000, maxBuffer: 256 * 1024, windowsHide: true, encoding: "utf8" };
  let values = {};
  try {
    if (platform === "win32") {
      const names = missing.map(name => `'${name}'`).join(",");
      const script = `$v=@{}; @(${names}) | ForEach-Object { $v[$_]=[Environment]::GetEnvironmentVariable($_,'User') }; $v | ConvertTo-Json -Compress`;
      const result = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], options);
      const parsed = JSON.parse(result.stdout);
      for (const name of missing) if (typeof parsed[name] === "string") values[name] = parsed[name];
    } else {
      const shell = env.SHELL && require("node:path").isAbsolute(env.SHELL) ? env.SHELL : "/bin/sh";
      const script = "printf '\\0AITOOL_ENVREFS\\0'\n" + missing.map(name => `printf '%s\\0' '${name}' "$${name}"`).join("\n");
      const result = await run(shell, ["-l", "-c", script], options);
      const marker = "\0AITOOL_ENVREFS\0";
      if (!result.stdout.includes(marker)) throw new Error("Missing environment response frame");
      const parts = result.stdout.slice(result.stdout.indexOf(marker) + marker.length).split("\0");
      for (let index = 0; index + 1 < parts.length; index += 2) if (missing.includes(parts[index])) values[parts[index]] = parts[index + 1];
    }
  } catch { /* Missing references remain an actionable environment error. */ }
  const key = environmentKey(env), old = supplements.get(key);
  values = { ...(old && Date.now() - old.at < 60000 ? old.values : {}), ...values };
  supplements.set(key, { at: Date.now(), values });
  while (supplements.size > 16) supplements.delete(supplements.keys().next().value);
  const result = { ...values, ...env };
  // Empty process values may be supplemented; non-empty process values win.
  for (const name of missing) if (values[name]) result[name] = values[name];
  return result;
}

function mapStrings(value, map) {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map(item => mapStrings(item, map));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, map)]));
  return value;
}

function commandReferences(spec, resolveHome = false, env = process.env) {
  const out = structuredClone(spec);
  const convert = value => {
    if (typeof value !== "string") return value;
    let text = value.replace(/%USERPROFILE%/gi, '${USERPROFILE}')
      .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, '$${$1}');
    const home = env.HOME || env.USERPROFILE || require("node:os").homedir();
    if (text === "~") text = home;
    else if (/^~[/\\]/.test(text)) text = home + text.slice(1);
    if (resolveHome) text = text.replace(/\$\{(?:HOME|USERPROFILE)\}/g, () => home);
    return text;
  };
  if (out.command) out.command = convert(out.command);
  if (Array.isArray(out.args)) out.args = out.args.map(convert);
  return out;
}
// A stdio server can read its own environment in argument templates
// (e.g. mcp-remote). Replacing those names from the host changes their
// meaning. Its env values can still refer to host variables independently.
function serverArgument(spec, key, name) {
  if (key !== "args" || !spec.command || !spec.env || typeof spec.env !== "object") return false;
  return Object.hasOwn(spec.env, name) || (process.platform === "win32"
    && Object.keys(spec.env).some(key => key.toLowerCase() === name.toLowerCase()));
}
function mapClientRefs(spec, replace) {
  return Object.fromEntries(Object.entries(spec).map(([key, value]) => [key, mapStrings(value,
    text => text.replace(REF, (raw, name) => serverArgument(spec, key, name) ? raw : replace(raw, name)))]));
}

function referenceNames(spec) {
  spec = commandReferences(spec);
  const names = new Set();
  mapClientRefs(spec, (raw, name) => { names.add(name); return raw; });
  // Imported native Codex references can also be checked without expansion on disk.
  const validName = value => typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
  for (const name of Array.isArray(spec?.env_vars) ? spec.env_vars : []) if (validName(name)) names.add(name);
  if (validName(spec?.bearer_token_env_var)) names.add(spec.bearer_token_env_var);
  for (const name of spec?.env_http_headers && typeof spec.env_http_headers === "object" && !Array.isArray(spec.env_http_headers) ? Object.values(spec.env_http_headers) : []) if (validName(name)) names.add(name);
  return [...names].sort();
}

function resolveReferences(spec, env = process.env) {
  spec = commandReferences(spec, true, env);
  const result = mapClientRefs(spec, (_, name) => {
    if (env[name] === undefined || env[name] === "") throw Object.assign(new Error("MCP environment variable is missing"), { reason: "environment" });
    return env[name];
  });
  for (const name of result.env_vars || []) {
    if (!env[name]) throw Object.assign(new Error("MCP environment variable is missing"), { reason: "environment" });
    result.env = { ...result.env, [name]: env[name] };
  }
  if (result.bearer_token_env_var) {
    if (!env[result.bearer_token_env_var]) throw Object.assign(new Error("MCP environment variable is missing"), { reason: "environment" });
    result.headers = { ...result.headers, Authorization: `Bearer ${env[result.bearer_token_env_var]}` };
  }
  for (const [key, name] of Object.entries(result.env_http_headers || {})) {
    if (!env[name]) throw Object.assign(new Error("MCP environment variable is missing"), { reason: "environment" });
    result.headers = { ...result.headers, [key]: env[name] };
  }
  return result;
}

function projectReferences(app, spec) {
  spec = commandReferences(spec, true);
  const has = referenceNames(spec).length > 0;
  if (!has) return structuredClone(spec);
  if (["agy", "mcode"].includes(app)) throw new Error(`${app} cannot safely read MCP environment references`);
  if (app === "opencode") return mapClientRefs(spec, (_, name) => "{env:" + name + "}");
  if (app !== "codex") return structuredClone(spec);
  const out = structuredClone(spec);
  // Codex only supports variable names in dedicated fields, never interpolation.
  for (const [key, value] of Object.entries(out)) {
    if (["env", "headers", "env_vars", "env_http_headers", "bearer_token_env_var"].includes(key)) continue;
    let found = false;
    mapStrings(value, text => {
      found ||= [...text.matchAll(REF)].some(match => !serverArgument(out, key, match[1]));
      return text;
    });
    if (found) throw new Error(`Codex cannot interpolate MCP ${key}`);
  }
  for (const [key, value] of Object.entries(out.env || {})) {
    if (!hasRef(value)) continue;
    if (whole(value) !== key) throw new Error(`Codex can pass MCP environment variables only under their own name: ${key}`);
    out.env_vars = [...new Set([...(out.env_vars || []), key])];
    delete out.env[key];
  }
  for (const [key, value] of Object.entries(out.headers || {})) {
    if (!hasRef(value)) continue;
    const bearer = key.toLowerCase() === "authorization" && value.startsWith("Bearer ") ? whole(value.slice(7)) : null;
    if (bearer) out.bearer_token_env_var = bearer;
    else if (whole(value)) out.env_http_headers = { ...out.env_http_headers, [key]: whole(value) };
    else throw new Error(`Codex requires a whole MCP header variable: ${key}`);
    delete out.headers[key];
  }
  return out;
}

function importReferences(app, spec) {
  if (app === "opencode") return mapStrings(spec, value => value.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => "${" + name + "}"));
  if (app !== "codex") return spec;
  const out = structuredClone(spec);
  for (const name of out.env_vars || []) {
    if (out.env?.[name] === undefined) out.env = { ...out.env, [name]: "${" + name + "}" };
  }
  if (out.bearer_token_env_var) out.headers = { ...out.headers, Authorization: "Bearer ${" + out.bearer_token_env_var + "}" };
  for (const [key, name] of Object.entries(out.env_http_headers || {})) out.headers = { ...out.headers, [key]: "${" + name + "}" };
  delete out.env_vars; delete out.env_http_headers; delete out.bearer_token_env_var;
  return out;
}

module.exports = { referenceNames, resolveReferences, resolveEnvironment, cachedEnvironment, projectReferences, importReferences };
