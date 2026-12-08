"use strict";

// Public repositories only. Every operation fixes one commit before enumerating
// or reading files. No native git checkout or downloaded code is executed.
const FORGES = new Set(["github", "gitlab", "gitea", "forgejo"]);
const KNOWN = { "github.com": "github", "gitlab.com": "gitlab", "codeberg.org": "forgejo" };
const LIMITS = Object.freeze({ timeoutMs: 20_000, operationMs: 180_000, jsonBytes: 8 * 1024 * 1024, fileBytes: 10 * 1024 * 1024, totalBytes: 64 * 1024 * 1024, entries: 20_000, pages: 200, refAttempts: 32 });
const COMMIT = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

class RateLimitError extends Error {
  constructor(status = 429) { super(`Repository rate-limited this request (HTTP ${status}). Try again later.`); this.name = "RateLimitError"; this.code = "RATE_LIMITED"; this.status = 429; }
}

function safePath(value, root = false) {
  const text = String(value ?? "").trim();
  if (root && (!text || text === ".")) return ".";
  if (!text || text.length > 2048 || /[\\\x00-\x1f\x7f]/.test(text) || text.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid repository path");
  return text;
}

function safeRef(value) {
  const ref = String(value || "HEAD").trim();
  if (ref.length > 512 || /[\x00-\x20\x7f~^:?*\[\\]/.test(ref) || ref.includes("..") || ref.includes("@{") || ref.startsWith("-") || ref.endsWith(".") || ref.split("/").some(part => !part || part.endsWith(".lock"))) throw new Error("Invalid repository ref");
  return ref;
}

function normalizeRepository(input) {
  const row = typeof input === "string" ? { url: input } : input || {};
  let forge = String(row.forge || "").toLowerCase(), host = String(row.host || "").toLowerCase();
  let namespace = String(row.namespace || row.owner || "").trim(), repository = String(row.repository || row.name || "").trim();
  let ref = row.ref || row.branch || undefined, directory = row.directory || ".", refPath = row.refPath || null;
  if (row.url) {
    const raw = String(row.url).trim();
    if (!raw.includes("://")) {
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?$/.test(raw)) throw new Error("Use owner/repository or a complete HTTPS repository URL");
      host = "github.com"; forge = "github"; [namespace, repository] = raw.replace(/\.git$/, "").split("/");
    } else {
      const url = new URL(raw);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Use a public HTTPS repository URL without credentials, query or fragment");
      host = url.host.toLowerCase();
      forge ||= KNOWN[host];
      if (!forge) throw new Error("Select the hosting type for this repository host");
      // Reject encoded separators and traversal before URL's dot normalization.
      const rawPath = raw.slice(raw.indexOf("://") + 3).replace(/^[^/]+/, "");
      if (/%2f|%5c|%00|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(rawPath)) throw new Error("Invalid repository URL path");
      const parts = url.pathname.replace(/^\/+|\/+$/g, "").split("/").map(decodeURIComponent);
      let marker = -1, tail = [];
      if (forge === "gitlab") { marker = parts.indexOf("-"); if (marker >= 0) { if (!["tree", "blob"].includes(parts[marker + 1])) throw new Error("Use a repository, tree or blob URL"); tail = parts.slice(marker + 2); } }
      else if (forge === "github") { marker = parts.findIndex((part, i) => i === 2 && ["tree", "blob"].includes(part)); if (marker >= 0) tail = parts.slice(marker + 1); }
      else { marker = parts.findIndex((part, i) => i === 2 && part === "src"); if (marker >= 0) { if (!["branch", "tag", "commit"].includes(parts[marker + 1])) throw new Error("Use a repository or src/branch URL"); tail = parts.slice(marker + 2); } }
      if (marker >= 0 && (parts[marker] === "blob" || parts[marker + 1] === "blob" || /SKILL\.md$/i.test(tail.at(-1) || ""))) tail.pop();
      const base = marker < 0 ? parts : parts.slice(0, marker);
      if (base.length < 2 || (forge !== "gitlab" && base.length !== 2)) throw new Error("Invalid repository namespace");
      repository = base.at(-1).replace(/\.git$/, ""); namespace = base.slice(0, -1).join("/");
      if (tail.length) {
        if (ref) {
          const refParts = String(ref).split("/");
          if (tail.slice(0, refParts.length).join("/") !== ref) throw new Error("The selected ref does not match the repository URL");
          if (row.directory == null || row.directory === "") directory = tail.slice(refParts.length).join("/") || ".";
        } else refPath = tail.join("/");
      }
    }
  }
  host ||= "github.com"; forge ||= KNOWN[host];
  if (!FORGES.has(forge)) throw new Error("Unsupported repository hosting type");
  const origin = new URL(`https://${host}`);
  if (origin.host !== host || origin.pathname !== "/" || origin.username || origin.password || origin.search || origin.hash || host.includes("\\") || !origin.hostname) throw new Error("Invalid repository host");
  if (KNOWN[host] && KNOWN[host] !== forge) throw new Error("Hosting type does not match the known repository host");
  if (!namespace.split("/").every(part => SEGMENT.test(part)) || !SEGMENT.test(repository) || (forge !== "gitlab" && namespace.includes("/"))) throw new Error("Invalid repository owner and name (namespace)");
  const result = { forge, host, namespace, repository, ref: safeRef(ref || (!row.url && !row.forge || row.url && !String(row.url).includes("://") ? "main" : "HEAD")), directory: safePath(directory, true), enabled: row.enabled !== false };
  // Keep the legacy branch fallback through normalization and persistence.
  if (forge === "github" && host === "github.com" && result.ref === "main" && !refPath &&
      (row.legacyMainFallback === true || (!row.forge && !row.url && !row.ref))) {
    result.legacyMainFallback = true;
  }
  if (refPath) result.refPath = safePath(refPath);
  if (row.commit) { if (!COMMIT.test(row.commit)) throw new Error("Invalid repository commit"); result.commit = row.commit.toLowerCase(); }
  return result;
}

function fromSkill(skill) {
  return normalizeRepository(skill.repositorySource || { forge: skill.repoForge, host: skill.repoHost, owner: skill.repoOwner, name: skill.repoName, branch: skill.repoBranch || "main" });
}
function identity(source) { const s = normalizeRepository(source); return `${s.forge}:https://${s.host}/${s.namespace.toLowerCase()}/${s.repository.toLowerCase()}`; }
function configKey(source) { const s = normalizeRepository(source); return `${identity(s)}@${s.ref}:${s.directory}:${s.refPath || ""}`; }
function skillKey(source, directory) { const s = normalizeRepository(source); return `${s.forge === "github" && s.host === "github.com" ? `${s.namespace}/${s.repository}` : identity(s)}:${directory}`; }
function repositoryUrl(source) { const s = normalizeRepository(source); return `https://${s.host}/${s.namespace.split("/").map(encodeURIComponent).join("/")}/${encodeURIComponent(s.repository)}`; }
function docUrl(source, file) { const s = normalizeRepository(source), ref = encodeURIComponent(s.commit || s.ref), suffix = safePath(file).split("/").map(encodeURIComponent).join("/"); return `${repositoryUrl(s)}/${s.forge === "gitlab" ? "-/blob" : s.forge === "github" ? "blob" : "src/commit"}/${ref}/${suffix}`; }
function skillFields(source) { const s = normalizeRepository(source); return { repositorySource: s, repoForge: s.forge, repoHost: s.host, repoOwner: s.namespace, repoName: s.repository, repoBranch: s.ref }; }
const enc = encodeURIComponent;
function apiBase(s) { return s.forge === "github" ? `${s.host === "github.com" ? "https://api.github.com" : `https://${s.host}/api/v3`}/repos/${enc(s.namespace)}/${enc(s.repository)}` : s.forge === "gitlab" ? `https://${s.host}/api/v4/projects/${enc(`${s.namespace}/${s.repository}`)}` : `https://${s.host}/api/v1/repos/${enc(s.namespace)}/${enc(s.repository)}`; }

function createOperation({ transport = (...args) => fetch(...args), limits = {} } = {}) {
  const cap = { ...LIMITS, ...limits }, deadline = Date.now() + cap.operationMs;
  let total = 0;
  async function request(url, json = true) {
    const time = Math.min(cap.timeoutMs, deadline - Date.now());
    if (time <= 0) throw new Error("Repository operation timed out");
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), time);
    try {
      // Explicit redirect rejection also prevents cross-origin credential leaks.
      const response = await transport(url, { headers: { Accept: json ? "application/json" : "application/octet-stream", "User-Agent": "tokentracker-skills" }, redirect: "error", signal: controller.signal });
      if (response.status === 429 || (response.status === 403 && (response.headers?.get("x-ratelimit-remaining") === "0" || !response.headers))) throw new RateLimitError(response.status);
      if (!response.ok) { const error = new Error(`Repository HTTP ${response.status}`); error.status = response.status; throw error; }
      const max = json ? cap.jsonBytes : cap.fileBytes;
      if (Number(response.headers?.get("content-length")) > max) throw new Error("Repository response exceeds the size limit");
      let buffer;
      if (response.body?.getReader) {
        const reader = response.body.getReader(), chunks = []; let size = 0;
        try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; total += value.length; if (size > max || total > cap.totalBytes) { controller.abort(); throw new Error("Repository response exceeds the size limit"); } chunks.push(Buffer.from(value)); } } finally { reader.releaseLock(); }
        buffer = Buffer.concat(chunks);
      } else {
        buffer = response.arrayBuffer ? Buffer.from(await response.arrayBuffer()) : Buffer.from(JSON.stringify(await response.json()));
        total += buffer.length; if (buffer.length > max || total > cap.totalBytes) throw new Error("Repository response exceeds the size limit");
      }
      return { data: json ? JSON.parse(buffer.toString("utf8")) : buffer, headers: response.headers };
    } finally { clearTimeout(timer); }
  }
  async function resolve(input, { useCommit = false } = {}) {
    const s = normalizeRepository(input);
    if (useCommit && s.commit) return s;
    const base = apiBase(s);
    let ref = s.ref;
    if (!s.refPath && /^head$/i.test(ref)) { const { data } = await request(base); ref = safeRef(data.default_branch || "HEAD"); }
    const candidates = s.refPath ? s.refPath.split("/") : null;
    if (candidates && candidates.length > cap.refAttempts) throw new Error("Repository ref URL is too ambiguous; enter ref and directory separately");
    const tries = candidates ? candidates.map((_, i) => candidates.slice(0, candidates.length - i).join("/")) : [ref];
    if (s.legacyMainFallback) tries.push("master");
    for (let i = 0; i < tries.length; i++) {
      const candidate = safeRef(tries[i]);
      try {
        const commitPath = s.forge === "gitlab" ? "repository/commits" : s.forge === "github" ? "commits" : "git/commits";
        const { data } = await request(`${base}/${commitPath}/${enc(candidate)}`);
        const commit = s.forge === "gitlab" ? data.id : data.sha;
        if (!COMMIT.test(commit || "")) throw new Error("Repository did not return an immutable commit");
        const directory = candidates && s.directory === "." ? candidates.slice(candidate.split("/").length).join("/") || "." : s.directory;
        const source = { ...s, ref: candidate, directory: safePath(directory, true), refPath: undefined, commit: commit.toLowerCase() };
        if (candidate !== "main") delete source.legacyMainFallback;
        return source;
      } catch (error) { if (error.status !== 404 || i === tries.length - 1) throw error; }
    }
    throw new Error("Repository ref not found");
  }
  async function tree(input, options) {
    const s = await resolve(input, options), base = apiBase(s); let entries = [];
    if (s.forge === "gitlab") {
      for (let page = 1; page <= cap.pages; page++) {
        const url = new URL(`${base}/repository/tree`); url.searchParams.set("ref", s.commit); url.searchParams.set("recursive", "true"); url.searchParams.set("per_page", "100"); url.searchParams.set("page", String(page));
        const { data, headers } = await request(url.toString()); if (!Array.isArray(data)) throw new Error("Invalid repository tree");
        entries.push(...data.map(e => ({ path: e.path, sha: e.id, type: e.type, mode: e.mode })));
        if (entries.length > cap.entries) throw new Error("Repository tree exceeds the entry limit");
        const next = headers?.get("x-next-page");
        if (next === "" || (next == null && data.length < 100)) break;
        if ((next && Number(next) !== page + 1) || page === cap.pages) throw new Error("Repository tree pagination exceeds the limit");
      }
    } else {
      const { data } = await request(`${base}/git/trees/${s.commit}?recursive=1`);
      if (!Array.isArray(data.tree) || data.truncated) throw new Error("Repository tree is incomplete or too large"); entries = data.tree;
    }
    if (entries.length > cap.entries) throw new Error("Repository tree exceeds the entry limit");
    const seen = new Set();
    const normalized = entries.map(e => { const file = safePath(e.path); if (seen.has(file)) throw new Error("Repository returned duplicate paths"); seen.add(file); return { ...e, path: file }; });
    const filtered = normalized.filter(e => s.directory === "." || e.path === s.directory || e.path.startsWith(`${s.directory}/`));
    return { source: s, branch: s.ref, commit: s.commit, tree: filtered };
  }
  async function bytes(input, file) {
    const s = normalizeRepository(input); if (!s.commit) throw new Error("Fix a repository commit before reading files");
    const f = safePath(file), base = apiBase(s);
    if (s.directory !== "." && f !== s.directory && !f.startsWith(`${s.directory}/`)) throw new Error("File is outside the selected repository directory");
    const url = s.forge === "github" && s.host === "github.com" ? `https://raw.githubusercontent.com/${enc(s.namespace)}/${enc(s.repository)}/${s.commit}/${f.split("/").map(enc).join("/")}` : s.forge === "gitlab" ? `${base}/repository/files/${enc(f)}/raw?ref=${s.commit}` : s.forge === "github" ? `${base}/contents/${f.split("/").map(enc).join("/")}?ref=${s.commit}` : `${base}/raw/${enc(f)}?ref=${s.commit}`;
    if (s.forge === "github" && s.host !== "github.com") {
      const { data } = await request(url); if (data.encoding !== "base64" || typeof data.content !== "string") throw new Error("Invalid repository file response"); const buffer = Buffer.from(data.content, "base64"); if (buffer.length > cap.fileBytes) throw new Error("Repository file exceeds the size limit"); return buffer;
    }
    return (await request(url, false)).data;
  }
  return { resolve, tree, bytes, request };
}

module.exports = { LIMITS, RateLimitError, normalizeRepository, fromSkill, identity, configKey, skillKey, repositoryUrl, docUrl, skillFields, createOperation, safePath };
