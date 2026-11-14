"use strict";
// Repository role import follows Magpie's source/hash update contract. Import
// updates the local library; native projections still require their preview.
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const YAML = require("yaml"), library = require("./library-distribution");
const { withFileLock, writeFileAtomic } = require("../fs");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const cache = new Map(), MAX_FILE = 128 * 1024, MAX_TOTAL = 8 * 1024 * 1024;
const skipped = name => [".git", ".github", "node_modules", "vendor"].includes(name);
const bodyHash = row => hash(JSON.stringify([row.description, row.prompt]));
const fail = (message, code) => Object.assign(new Error(message), { status: 409, code });
async function limitedFetch(url, fetchImpl, limit) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000), redirect: "error", headers: { accept: "application/json", "user-agent": "AiTool-role-import" } });
  if (!response.ok) throw new Error(`Repository request failed (HTTP ${response.status})`);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error("Repository response exceeds the import size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
function repository(input) {
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input)) input = `https://github.com/${input}`;
  let url; try { url = new URL(input); } catch { throw new Error("Enter a GitHub repository URL or an absolute local directory"); }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.port || url.search || url.hash) throw new Error("Use a GitHub repository or folder URL without credentials");
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const [owner, repo, kind, ref, ...folder] = parts;
  if (![owner, repo].every(value => /^[A-Za-z0-9_.-]+$/.test(value || "")) || kind && !["tree", "blob"].includes(kind) || kind && !ref || folder.some(p => !p || p === "." || p === ".." || /[\\\0]/.test(p))) throw new Error("Invalid GitHub repository path");
  return { owner, repo: repo.replace(/\.git$/, ""), ref, folder: folder.join("/") };
}
async function localText(root, relative) {
  const file = path.join(root, relative), physical = await fs.realpath(file), rel = path.relative(root, physical);
  if (!rel || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || !(await fs.lstat(file)).isFile()) throw new Error("Role source escaped its directory");
  const stat = await fs.stat(file); if (stat.size > MAX_FILE) throw new Error("Role file exceeds 128 KiB");
  return fs.readFile(file, "utf8");
}
async function sourceFiles(input, { fetchImpl = fetch } = {}) {
  if (typeof input !== "string" || !input.trim() || input.length > 2048) throw new Error("Enter a role source");
  input = input.trim();
  if (path.isAbsolute(input)) {
    const root = await fs.realpath(input);
    if (root === path.parse(root).root || !(await fs.stat(root)).isDirectory()) throw new Error("Select a specific local role directory");
    const files = [], stack = [[root, 0]]; let visited = 0;
    while (stack.length) {
      const [dir, depth] = stack.pop();
      if (depth > 8 || ++visited > 5000) throw new Error("Choose a smaller role directory");
      const entries = await fs.readdir(dir, { withFileTypes: true });
      if (entries.some(e => e.name === "SKILL.md")) continue;
      for (const entry of entries) {
        if (skipped(entry.name)) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push([file, depth + 1]);
        else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(path.relative(root, file));
      }
    }
    return { identity: `local:${root}`, files, read: relative => localText(root, relative), localRoot: root };
  }
  const repo = repository(input), api = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
  const info = repo.ref ? null : JSON.parse(await limitedFetch(api, fetchImpl, 1024 * 1024));
  const commit = JSON.parse(await limitedFetch(`${api}/commits/${encodeURIComponent(repo.ref || info.default_branch)}`, fetchImpl, 2 * 1024 * 1024));
  if (!/^[a-f0-9]{40}$/.test(commit.sha || "")) throw new Error("Repository returned no fixed revision");
  const tree = JSON.parse(await limitedFetch(`${api}/git/trees/${commit.sha}?recursive=1`, fetchImpl, 8 * 1024 * 1024));
  if (tree.truncated || !Array.isArray(tree.tree)) throw new Error("Repository tree is incomplete; use a smaller repository or a local checkout");
  const skills = new Set(tree.tree.filter(row => row.path?.endsWith("/SKILL.md") || row.path === "SKILL.md").map(row => path.posix.dirname(row.path)));
  const files = tree.tree.filter(row => {
    const p = row.path;
    if (row.type !== "blob" || typeof p !== "string" || !/\.md$/i.test(p) || p.split("/").some(skipped) || p.split("/").some(part => part === "..") || row.mode === "120000") return false;
    if (repo.folder && p !== repo.folder && !p.startsWith(repo.folder + "/")) return false;
    let dir = path.posix.dirname(p);
    while (true) { if (skills.has(dir)) return false; if (dir === ".") break; dir = path.posix.dirname(dir); }
    return true;
  }).map(row => row.path);
  return { identity: `github:${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}/${repo.folder}`, revision: commit.sha, files,
    read: relative => limitedFetch(`https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${commit.sha}/${relative.split("/").map(encodeURIComponent).join("/")}`, fetchImpl, MAX_FILE) };
}
function candidate(text, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) return null;
  let data; try { data = YAML.parse(match[1], { maxAliasCount: 20 }); } catch { return null; }
  if (typeof data?.description !== "string" || !data.description.trim() || !match[2].trim()) return null;
  const rawName = typeof data.name === "string" ? data.name : /(?:^|[/\\])(?:agents|droids)[/\\]/.test(file) ? path.basename(file, path.extname(file)) : "";
  const name = rawName.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");
  if (!/^[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$/.test(name) || ["main", "default", "system", "user", "tool", "config", "self", "model"].includes(name)) return null;
  const prompt = match[2].trim(); if (prompt.length > 100000) return null;
  return { name, description: data.description.trim().replace(/\s+/g, " ").slice(0, 1000), prompt, path: file };
}
function marked(candidates, store, source) {
  const names = new Set(store.subagents.map(row => row.name));
  return candidates.map(row => {
    const existing = store.subagents.find(item => item.importedFrom?.source === source && item.importedFrom?.path === row.path);
    if (existing) return { ...row, name: existing.name, state: bodyHash(existing) !== existing.importedFrom.hash ? "edited" : bodyHash(row) === existing.importedFrom.hash ? "have" : "update" };
    let name = row.name, i = 2;
    while (names.has(name)) name = `${row.name.slice(0, 43)}-${i++}`;
    names.add(name); return { ...row, name, state: "new" };
  });
}
async function probe(input, options) {
  const source = await sourceFiles(input.source, options);
  if (source.files.length > 200) throw new Error("Choose a folder containing at most 200 Markdown files");
  source.files.sort((a, b) => a.split(/[\\/]/).length - b.split(/[\\/]/).length || a.localeCompare(b));
  let bytes = 0; const candidates = [], left = [], names = new Set(), fingerprints = {};
  for (const file of source.files) {
    const text = await source.read(file); bytes += Buffer.byteLength(text);
    if (bytes > MAX_TOTAL) throw new Error("Role source exceeds 8 MiB");
    const row = candidate(text, file);
    if (!row) { left.push({ path: file, reason: "unsupported" }); continue; }
    if (names.has(row.name)) { left.push({ path: file, reason: "duplicate" }); continue; }
    names.add(row.name); fingerprints[file] = hash(text); candidates.push(row);
  }
  const store = await library.readStore(), token = crypto.randomUUID(), scope = library.storeFile();
  const choices = marked(candidates, store, source.identity);
  for (const [key, value] of cache) if (value.expires <= Date.now()) cache.delete(key);
  while (cache.size >= 4) cache.delete(cache.keys().next().value);
  cache.set(token, { scope, source, choices, fingerprints, storeHash: hash(JSON.stringify(store)), expires: Date.now() + 5 * 60 * 1000 });
  return { token, revision: source.revision || null, candidates: choices, left };
}
async function importSelection({ token, selected }) {
  const review = cache.get(token);
  if (!review || review.expires <= Date.now() || review.scope !== library.storeFile()) throw fail("Import preview expired; discover the source again", "ROLE_IMPORT_EXPIRED");
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length || selected.some(p => !review.choices.some(row => row.path === p))) throw new Error("Select roles from this preview");
  if (review.source.localRoot) for (const file of selected) {
    if (hash(await localText(review.source.localRoot, file)) !== review.fingerprints[file]) throw fail("Local role source changed; discover it again", "ROLE_IMPORT_SOURCE_CHANGED");
  }
  return withFileLock(library.storeFile(), async () => {
    const store = await library.readStore();
    if (hash(JSON.stringify(store)) !== review.storeHash) throw fail("Role library changed; discover the source again", "ROLE_IMPORT_LIBRARY_CHANGED");
    const added = [], updated = [], kept = [];
    for (const row of review.choices.filter(row => selected.includes(row.path))) {
      if (["edited", "have"].includes(row.state)) { kept.push(row.name); continue; }
      const previous = store.subagents.find(item => item.name === row.name);
      const next = { ...previous, name: row.name, description: row.description, prompt: row.prompt, apps: previous?.apps || [], skills: previous?.skills || [], mcp: previous?.mcp || [],
        importedFrom: { source: review.source.identity, path: row.path, revision: review.source.revision || null, hash: bodyHash(row) } };
      if (previous) store.subagents = store.subagents.map(item => item.name === row.name ? next : item);
      else store.subagents.push(next);
      (previous ? updated : added).push(row.name);
    }
    const raw = JSON.stringify(store, null, 2) + "\n";
    if (store.subagents.length > 500 || Buffer.byteLength(raw) > MAX_TOTAL) throw new Error("Role library size limit exceeded");
    await fs.mkdir(path.dirname(library.storeFile()), { recursive: true });
    const backups = path.join(path.dirname(library.storeFile()), "role-import-backups");
    await fs.mkdir(backups, { recursive: true });
    const previous = await fs.readFile(library.storeFile(), "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (previous !== null) await writeFileAtomic(path.join(backups, `${Date.now()}-${crypto.randomUUID()}.json`), previous, { mode: 0o600 });
    await writeFileAtomic(library.storeFile(), raw, { mode: 0o600 });
    const old = (await fs.readdir(backups)).filter(file => /^\d+-[a-f0-9-]+\.json$/.test(file)).sort();
    for (const file of old.slice(0, -10)) await fs.unlink(path.join(backups, file)).catch(() => {});
    cache.delete(token); return { added, updated, kept };
  });
}
module.exports = { probe, importSelection, repository };
