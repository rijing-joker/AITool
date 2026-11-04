"use strict";
// Explicit numeric fingerprint sampling through AiTool's local proxy.
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const config = require("../config"), paths = require("../paths");
const { privateFile, privateDirectory } = require("../../provider-switch/agy-fs");
const { writeFileAtomic } = require("../../fs");
const { sanitizeEvidence, serializeJobs } = require("./evidence");
const SOURCES = ["https://lm.ikale.io/data/", "https://cdn.jsdmirror.com/npm/lmfpd-data@latest/"];
function createController({ root = path.join(paths.proxyRoot, "fingerprint"), fetchImpl = fetch, loadDetector, settings = config } = {}) {
  const cache = path.join(root, "reference.bin"), store = path.join(root, "jobs.json");
  let jobs = null, active = null, refreshing = false, saving = Promise.resolve();
  const privateReference = async () => { const info = await fs.lstat(cache).catch(error => { if (error.code === "ENOENT") return null; throw error; }); if (info && (!info.isFile() || info.isSymbolicLink() || info.size > 128 * 1024 * 1024)) throw new Error("Invalid fingerprint reference cache"); };
  const sdk = () => import("./vendor/lmfpd-sdk.mjs");
  const routeHash = () => crypto.createHash("sha256").update(JSON.stringify(settings.readConfig())).digest("hex");
  const key = index => {
    const cfg = settings.readConfig(), keys = cfg?.access?.["api-keys"] || (Array.isArray(cfg?.["api-keys"]) ? cfg["api-keys"] : []);
    if (!Number.isInteger(index) || index < 0 || typeof keys[index] !== "string" || !keys[index]) throw new Error("Select a configured proxy client key");
    return keys[index];
  };
  const load = async () => {
    if (jobs) return;
    await privateFile(store); const stat = await fs.stat(store).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (stat?.size > 8 * 1024 * 1024) throw new Error("Fingerprint result store is too large");
    jobs = stat ? JSON.parse(await fs.readFile(store, "utf8")) : [];
    if (!Array.isArray(jobs) || jobs.length > 20) throw new Error("Fingerprint result store is invalid");
    for (const job of jobs) if (["loading", "running"].includes(job.state)) { job.state = "interrupted"; job.error = "Interrupted by a server restart"; }
  };
  const persist = () => saving = saving.catch(() => {}).then(async () => { const content = serializeJobs(jobs); await privateDirectory(root, path.dirname(root)); await privateFile(store); await writeFileAtomic(store, content, { mode: 0o600 }); });
  const status = async () => { await load(); await privateReference(); return { jobs: structuredClone(jobs), running: Boolean(active), referenceAvailable: Boolean(await fs.stat(cache).catch(() => null)), referenceSources: SOURCES, clientKeys: (settings.readConfig()?.access?.["api-keys"] || []).map((value, index) => ({ index, display: `••••${String(value).slice(-4)}` })), sdkVersion: "0.2.0", capabilities: { accountPin: false, reason: "The CLIProxyAPI management contract does not provide a verified per-request account pin" } }; };
  const assertPin = input => { if (input?.authIndex != null || input?.accountId != null || input?.upstreamAccount != null) throw Object.assign(new Error("Specific upstream account sampling is unavailable in this core"), { status: 422 }); };
  const models = async (index, input) => {
    assertPin(input);
    const response = await fetchImpl(`http://127.0.0.1:${settings.getServerPort()}/v1/models`, { headers: { Authorization: `Bearer ${key(index)}` }, redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Proxy model list HTTP ${response.status}`);
    const value = await response.json();
    return { models: [...new Set((value.data || []).map(row => row.id).filter(id => typeof id === "string" && id.length <= 256 && !/[\x00-\x1f]/.test(id)))].slice(0, 2000) };
  };
  const detector = async (fresh, signal) => {
    await privateDirectory(root, path.dirname(root)); await privateReference();
    const file = fresh ? path.join(root, `${crypto.randomUUID()}.reference`) : cache;
    try {
      const instance = await (loadDetector || (await sdk()).loadDetector)({ source: SOURCES, cache: file, ttl: Infinity, signal });
      if (fresh) await fs.rename(file, cache);
      const bytes = await fs.readFile(cache).catch(() => Buffer.alloc(0));
      return { instance, reference: { builtAt: instance.builtAt, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), sdkVersion: "0.2.0" } };
    } finally { if (fresh) await fs.rm(file, { force: true }).catch(() => {}); }
  };
  const refreshReference = async () => { if (active || refreshing) throw new Error("A fingerprint operation is already running"); refreshing = true; try { const loaded = await detector(true); return { reference: loaded.reference }; } finally { refreshing = false; } };
  const start = async input => {
    assertPin(input);
    await load(); if (active || refreshing) throw new Error("A fingerprint operation is already running");
    const index = input.keyIndex ?? 0, apiKey = key(index), catalog = await models(index);
    const evidence = sanitizeEvidence([apiKey]);
    if (!catalog.models.includes(input.model)) throw new Error("Select an available proxy model");
    const parallel = input.parallel ?? 1, timeout = input.timeout ?? 90;
    if (!Number.isInteger(parallel) || parallel < 1 || parallel > 3 || !Number.isFinite(timeout) || timeout < 10 || timeout > 180 || !["responses", "chat_completions", "messages"].includes(input.api || "chat_completions")) throw new Error("Invalid fingerprint sampling options");
    // Re-check after the awaited model discovery; simultaneous starts are rejected.
    if (active || refreshing) throw new Error("A fingerprint operation is already running");
    const controller = new AbortController(), job = { id: crypto.randomUUID(), model: input.model, api: input.api || "chat_completions", state: "loading", startedAt: new Date().toISOString(), samples: [], reference: null, analysis: null, error: null };
    active = { id: job.id, controller }; jobs.unshift(job); jobs.splice(20); try { await persist(); } catch (error) { active = null; jobs.shift(); throw error; }
    void (async () => {
      const deadline = setTimeout(() => controller.abort(), 600000); deadline.unref();
      try {
        const loaded = await detector(false, controller.signal); controller.signal.throwIfAborted(); job.reference = loaded.reference; job.state = "running"; await persist();
        const before = routeHash();
        controller.signal.throwIfAborted();
        const result = await loaded.instance.detect({ baseUrl: `http://127.0.0.1:${settings.getServerPort()}/v1`, apiKey, model: job.model, api: job.api, count: 3, parallel, timeout, strict: true, stream: true }, { signal: controller.signal, onSample: (index, sample) => { if (Number.isInteger(index) && index >= 0 && index < 3) job.samples[index] = evidence.sample(sample); } });
        job.samples = result.samples.slice(0, 3).map(evidence.sample);
        const responseModels = [...new Set(job.samples.map(sample => sample.response_model).filter(Boolean))];
        const stable = before === routeHash() && responseModels.length <= 1;
        job.provenance = { routeStable: stable, responseModels, upstreamAccount: "unknown", accountPinned: false };
        job.analysis = !controller.signal.aborted && stable ? evidence.analysis(result.analysis) : null;
        job.error = stable ? result.error ? evidence.redact(result.error) : null : "Proxy routing or response model changed; this round was not scored";
        job.state = controller.signal.aborted ? "cancelled" : job.error ? "failed" : "complete";
      } catch (error) { job.state = controller.signal.aborted ? "cancelled" : "failed"; job.error = evidence.redact(error.message || error); }
      finally { clearTimeout(deadline); job.finishedAt = new Date().toISOString(); await persist(); if (active?.id === job.id) active = null; }
    })().catch(() => { if (active?.id === job.id) active = null; });
    return { job: structuredClone(job) };
  };
  const cancel = async id => { if (!active || active.id !== id) throw new Error("Fingerprint job is no longer running"); active.controller.abort(); return { cancelling: true }; };
  return { status, models, start, cancel, refreshReference };
}
let instance;
module.exports = { SOURCES, createController, controller: () => instance ||= createController() };
