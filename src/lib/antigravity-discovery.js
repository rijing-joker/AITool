"use strict";
// One bounded, read-only inventory for analytics and the local session reader.
// A discovered native root is authority only for its own real directory;
// child transcripts and companions still require the caller's root clamp.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const MAX_PROFILES = 128, MAX_ROOTS = 256, MAX_SESSIONS = 10000;
const VARIANTS = [["antigravity-cli", "native-cli"], ["antigravity", "native-app"], ["antigravity-ide", "native-ide"], ["antigravity-insiders", "native-insiders"]];
const inside = (file, root) => { const relative = path.relative(root, file); return relative === "" || relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative); };
const trimmed = value => typeof value === "string" ? value.trim() : "";
async function entries(directory, limit) {
  const handle = await fsp.opendir(directory), rows = [];
  try { for (let row; rows.length <= limit && (row = await handle.read());) rows.push(row); return rows; }
  finally { await handle.close(); }
}
function entriesSync(directory, limit) {
  const handle = fs.opendirSync(directory), rows = [];
  try { for (let row; rows.length <= limit && (row = handle.readSync());) rows.push(row); return rows; }
  finally { handle.closeSync(); }
}
function specification({ home = os.homedir(), env = process.env, geminiHomes, platform = process.platform, resolvePaths } = {}) {
  const wsl = require("./wsl-probe"), nativeAllowed = platform !== "win32" || wsl.shouldProbeNative(env);
  let homes = geminiHomes;
  if (!homes) {
    const native = trimmed(env.GEMINI_HOME) || path.join(home, ".gemini");
    if (platform === "win32") {
      const selected = (resolvePaths || require("./install-resolver").resolveInstallPaths)({ nativeValue: native, wslDir: ".gemini", union: true }, env, { platform, passive: true });
      homes = [selected.native, selected.wsl].filter(Boolean);
      if (nativeAllowed && !selected.native && !wsl.wslUncRoot(native)) homes.unshift(native);
    } else homes = [native];
  }
  const roots = homes.flatMap(gemini => VARIANTS.map(([variant, kind]) => ({ path: path.join(gemini, variant), kind, scope: gemini, source: "antigravity" })));
  const override = trimmed(env.TOKENTRACKER_ANTIGRAVITY_HOME);
  if (override && path.isAbsolute(override)) roots.unshift({ path: path.normalize(override), kind: "explicit-native", scope: override, source: "antigravity" });
  const profileHomes = [...new Set([...(nativeAllowed ? [home] : []), ...homes.filter(gemini => wsl.wslUncRoot(gemini) && path.basename(gemini) === ".gemini").map(gemini => path.dirname(gemini))])];
  const t3Override = trimmed(env.TOKENTRACKER_T3_HOME);
  const t3Native = trimmed(env.T3CODE_HOME);
  const t3Homes = t3Override ? [t3Override] : t3Native
    ? [path.resolve(home, t3Native.replace(/^~[/\\]/, ""))]
    : profileHomes.map(hostHome => path.join(hostHome, ".t3"));
  return { roots, scopes: profileHomes.map(hostHome => path.join(hostHome, ".aitool", "provider-switch", "environments")), profiles: [
    ...profileHomes.map(hostHome => ({ path: path.join(hostHome, ".aitool", "provider-switch", "agy"), boundary: path.join(hostHome, ".aitool", "provider-switch"), leaf: "antigravity-cli", kind: "managed-cli" })),
    ...profileHomes.map(hostHome => ({ path: path.join(hostHome, ".aitool", "proxy", "antigravity-acp", "accounts"), boundary: path.join(hostHome, ".aitool", "proxy", "antigravity-acp"), leaf: path.join(".gemini", "antigravity-cli"), kind: "aitool-acp" })),
    ...t3Homes.map(t3Home => ({ path: path.join(t3Home, "userdata", "providers", "antigravity"), boundary: t3Home, leaf: "antigravity-acp", kind: "t3-acp" })),
  ] };
}
function addScopes(spec, directory, rows, report) {
  if (rows.length > 64) report.complete = false;
  for (const row of rows.slice(0, 64)) if (row.isDirectory() && /^[a-f0-9]{24}$/.test(row.name)) spec.profiles.push({ path: path.join(directory, row.name, "agy"), boundary: path.dirname(directory), leaf: "antigravity-cli", kind: "managed-cli", environment: row.name });
}
function addProfiles(spec, base, entries, report) {
  if (entries.length > MAX_PROFILES) report.complete = false;
  for (const entry of entries.slice(0, MAX_PROFILES).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || /[\\/\x00-\x1f]/.test(entry.name)) continue;
    if (base.kind === "aitool-acp" && !/^[a-f0-9]{32}$/.test(entry.name)) continue;
    if (spec.roots.length > MAX_ROOTS) { report.complete = false; break; }
    spec.roots.push({ path: path.join(base.path, entry.name, base.leaf), kind: base.kind, scope: base.path, boundary: base.boundary, profile: entry.name, ...(base.environment ? { environment: base.environment } : {}), source: "antigravity", derived: true });
  }
}
function rootError(row, error, report) {
  row.status = error.code === "ENOENT" ? "missing" : "unavailable"; row.readable = false;
  if (error.code !== "ENOENT") report.complete = false;
  return row;
}
function finish(spec, report) {
  if (spec.roots.length > MAX_ROOTS) report.complete = false;
  const unique = new Map();
  for (const row of report.roots) {
    const key = row.realpath || path.resolve(row.path);
    const prior = unique.get(key);
    if (prior) {
      prior.aliases.push(row.path);
      if (row.kind === "aitool-acp") { prior.kind = row.kind; prior.readOnly = true; prior.profile = row.profile; }
      if (prior.kind === "explicit-native" && row.kind.startsWith("native-")) {
        prior.kind = row.kind; prior.readOnly = row.kind !== "native-cli";
      }
    }
    else unique.set(key, { ...row, aliases: [row.path], readOnly: row.kind === "t3-acp" || row.kind !== "native-cli" && row.kind !== "managed-cli" });
  }
  report.roots = [...unique.values()];
  return report;
}
async function discoverRoots(options = {}) {
  const spec = specification(options), report = { roots: [], complete: true };
  for (const directory of spec.scopes) {
    try { addScopes(spec, directory, await entries(directory, 64), report); } catch (error) { if (error.code !== "ENOENT") report.complete = false; }
  }
  for (const base of spec.profiles) {
    if (spec.roots.length > MAX_ROOTS) { report.complete = false; break; }
    try { addProfiles(spec, base, await entries(base.path, MAX_PROFILES), report); }
    catch (error) { if (error.code !== "ENOENT") report.complete = false; }
  }
  for (const candidate of spec.roots.slice(0, MAX_ROOTS)) {
    const row = { ...candidate, path: path.resolve(candidate.path), scope: path.resolve(candidate.scope), ...(candidate.boundary ? { boundary: path.resolve(candidate.boundary) } : {}) };
    try {
      const real = await fsp.realpath(row.path), stat = await fsp.stat(row.path);
      if (!stat.isDirectory()) throw new Error("Antigravity root is not a directory");
      // Derived profile paths cannot turn an unrelated symlink into a new
      // read authority. Direct configured native-root aliases remain valid.
      if (row.derived) {
        const scope = await fsp.realpath(row.scope);
        if (!inside(scope, await fsp.realpath(row.boundary)) || !inside(real, scope)) throw new Error("Antigravity profile root escapes its scope");
      }
      await fsp.access(row.path, fs.constants.R_OK | fs.constants.X_OK);
      Object.assign(row, { realpath: real, readable: true, status: "ready" });
    } catch (error) { rootError(row, error, report); }
    report.roots.push(row);
  }
  return finish(spec, report);
}
function discoverRootsSync(options = {}) {
  const spec = specification(options), report = { roots: [], complete: true };
  for (const directory of spec.scopes) {
    try { addScopes(spec, directory, entriesSync(directory, 64), report); } catch (error) { if (error.code !== "ENOENT") report.complete = false; }
  }
  for (const base of spec.profiles) {
    if (spec.roots.length > MAX_ROOTS) { report.complete = false; break; }
    try { addProfiles(spec, base, entriesSync(base.path, MAX_PROFILES), report); }
    catch (error) { if (error.code !== "ENOENT") report.complete = false; }
  }
  for (const candidate of spec.roots.slice(0, MAX_ROOTS)) {
    const row = { ...candidate, path: path.resolve(candidate.path), scope: path.resolve(candidate.scope), ...(candidate.boundary ? { boundary: path.resolve(candidate.boundary) } : {}) };
    try {
      const real = fs.realpathSync(row.path), stat = fs.statSync(row.path);
      if (!stat.isDirectory()) throw new Error("Antigravity root is not a directory");
      if (row.derived) {
        const scope = fs.realpathSync(row.scope);
        if (!inside(scope, fs.realpathSync(row.boundary)) || !inside(real, scope)) throw new Error("Antigravity profile root escapes its scope");
      }
      fs.accessSync(row.path, fs.constants.R_OK | fs.constants.X_OK);
      Object.assign(row, { realpath: real, readable: true, status: "ready" });
    } catch (error) { rootError(row, error, report); }
    report.roots.push(row);
  }
  return finish(spec, report);
}
const transcriptNames = ["transcript_full.jsonl", "transcript.jsonl"];
function transcriptRoot(file) { return /[/\\]brain[/\\][\w-]+[/\\]\.system_generated[/\\]logs[/\\]transcript(?:_full)?\.jsonl$/.test(file) ? path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(file))))) : null; }
function nativeRoots(geminiHome) { return typeof geminiHome === "string" && geminiHome ? VARIANTS.map(([variant, kind]) => ({ path: path.join(geminiHome, variant), kind, scope: geminiHome, source: "antigravity" })) : []; }
function logicalSession(file) {
  const root = transcriptRoot(file); if (!root) return null;
  const id = path.basename(path.dirname(path.dirname(path.dirname(file))));
  // Only the native UUID contract can identify independent physical copies.
  // Short legacy/unknown names retain path identity.
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id) ? `${path.basename(root) === "antigravity-insiders" ? "insiders" : "main"}:${id.toLowerCase()}` : null;
}
async function listTranscripts(root, { knownFiles = new Set(), limit = MAX_SESSIONS } = {}) {
  const files = [], brain = root.brainPath || path.join(root.path, "brain"); let complete = true, sessionEntries;
  if (root.readable === false) return { files, complete: root.status === "missing" && ![...knownFiles].some(file => inside(file, brain)) };
  try { if (root.realpath && await fsp.realpath(root.path) !== root.realpath) return { files, complete: false }; }
  catch (error) { return { files, complete: error.code === "ENOENT" && ![...knownFiles].some(file => inside(file, brain)) }; }
  try { sessionEntries = await entries(brain, limit); }
  catch (error) { return { files, complete: error.code === "ENOENT" && ![...knownFiles].some(file => inside(file, brain)) }; }
  if (sessionEntries.length > limit) complete = false;
  for (const entry of sessionEntries.slice(0, limit).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !/^[\w-]+$/.test(entry.name)) continue;
    const logs = path.join(brain, entry.name, ".system_generated", "logs"), candidates = [];
    for (const name of transcriptNames) {
      const file = path.join(logs, name);
      try {
        const stat = await fsp.stat(file), real = await fsp.realpath(file);
        if (!stat.isFile() || !inside(real, root.realpath || await fsp.realpath(root.path))) { complete = false; continue; }
        candidates.push(file);
      } catch (error) { if (error.code !== "ENOENT") complete = false; }
    }
    // Only one transcript per native session reaches the ledger. Preserve an
    // existing spelling before preferring the complete native transcript.
    const selected = candidates.find(file => knownFiles.has(file)) || candidates.find(file => (root.aliases || []).some(alias => knownFiles.has(path.join(alias, "brain", entry.name, ".system_generated", "logs", path.basename(file))))) || candidates[0];
    if (selected) files.push(selected);
  }
  return { files, complete };
}
async function discoverTranscripts(options = {}) {
  const knownFiles = options.knownFiles instanceof Set ? options.knownFiles : new Set(options.knownFiles || []);
  const report = await discoverRoots(options), physical = new Map();
  // Reuse a known physical alias only after proving it still names the same
  // file. Historical cursor paths never become a new read authority.
  const knownPhysical = new Map();
  if (knownFiles.size > MAX_SESSIONS) report.complete = false;
  for (const file of [...knownFiles].slice(0, MAX_SESSIONS)) {
    if (!transcriptRoot(file)) continue;
    if (!report.roots.some(root => root.readable && root.aliases.some(alias => inside(file, path.join(alias, "brain"))))) continue;
    try { const real = await fsp.realpath(file); if (!knownPhysical.has(real)) knownPhysical.set(real, file); }
    catch (error) { if (error.code !== "ENOENT") report.complete = false; }
  }
  for (const root of report.roots) {
    const result = await listTranscripts(root, { knownFiles, limit: Math.max(1, MAX_SESSIONS - physical.size) });
    report.complete &&= result.complete;
    for (const file of result.files) {
      try {
        const real = await fsp.realpath(file);
        if (physical.size >= MAX_SESSIONS && !physical.has(real)) { report.complete = false; break; }
        if (!physical.has(real)) physical.set(real, knownPhysical.get(real) || file);
      } catch { report.complete = false; }
    }
  }
  // A policy change or unavailable historical root cannot prove that its
  // earlier contributions disappeared. Keep source-wide repairs deferred.
  if ([...knownFiles].some(file => !report.roots.some(root => root.aliases.some(alias => inside(file, path.join(alias, "brain")))))) report.complete = false;
  const knownLogical = new Map();
  for (const file of [...knownFiles].slice(0, MAX_SESSIONS)) {
    const id = logicalSession(file); if (id && !knownLogical.has(id)) knownLogical.set(id, file);
  }
  const logical = new Map();
  for (const file of physical.values()) {
    const identity = logicalSession(file) || file;
    const stat = await fsp.stat(file).catch(() => null); if (!stat) { report.complete = false; continue; }
    const previous = logical.get(identity), cursorPath = knownLogical.get(identity) || file;
    // A longer physical copy may contain newer completed history. The cursor
    // key stays native/logical while the parser rechecks its actual bytes/DB.
    if (!previous || stat.size > previous.size || stat.size === previous.size && file === cursorPath) logical.set(identity, { path: file, cursorPath, size: stat.size, source: "antigravity" });
  }
  const records = [...logical.values()].sort((a, b) => a.cursorPath.localeCompare(b.cursorPath));
  return { ...report, files: records.map(row => row.path), entries: records.map(({ size, ...row }) => row) };
}
module.exports = { discoverRoots, discoverRootsSync, discoverTranscripts, nativeRoots, listTranscripts, transcriptRoot, transcriptNames, inside, MAX_PROFILES, MAX_ROOTS, MAX_SESSIONS };
