"use strict";
const fs = require("node:fs/promises"), path = require("node:path");
const store = require("./store"), paths = require("./paths"), catalog = require("./catalog");
const receipt = require("./catalog-receipt");
const { writeFileAtomic } = require("../fs");
const { equalDocument } = require("./three-way-document");
async function refresh({ request = require("../proxy/management").request, fetchModels = require("../proxy/alias-config").fetchAvailableModels } = {}) {
  const state = await store.listProviders("codex"), provider = state.providers.find(row => row.id === state.current);
  const file = paths.codexModelCatalogPath(), configFile = path.join(paths.appDirectory("codex"), "config.toml");
  const configText = await fs.readFile(configFile, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
  const config = require("smol-toml").parse(configText), rows = catalog.catalogRowsOf(provider);
  const profile = typeof config.profile === "string" ? config.profiles?.[config.profile] : null;
  const effective = { ...config, ...profile };
  const pointer = effective.model_catalog_json;
  const ownedPointer = pointer === catalog.CODEX_CATALOG_FILENAME || pointer === file;
  const activeProvider = effective.model_provider || "openai";
  const base = config.model_providers?.[activeProvider]?.base_url;
  let proxyRoute = false;
  try { const url = new URL(base); proxyRoute = ["http:", "https:"].includes(url.protocol) && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && Number(url.port) === require("../proxy/config").getServerPort(); } catch {}
  let before = null;
  const options = { autoReviewModel: provider?.meta?.codexAutoReviewModel, speedTiersEnabled: provider?.meta?.codexSpeedTiersEnabled !== false, ...(config.model_context_window !== undefined ? { contextWindow: config.model_context_window } : {}), ...(config.model_auto_compact_token_limit !== undefined ? { autoCompactTokenLimit: config.model_auto_compact_token_limit } : {}) };
  if (ownedPointer && proxyRoute && rows.length) {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw new Error("Managed Codex catalog is redirected or too large");
    before = await fs.readFile(file, "utf8");
    // Legacy catalogs can acquire a receipt when they still match a known
    // generated document. Never infer ownership from arbitrary observed files.
    if (!await receipt.matches(before, rows, options)
      && !equalDocument(JSON.parse(before), JSON.parse(catalog.buildCodexCatalog(rows, undefined, options)))) throw new Error("Codex catalog changed outside AiTool; reload the provider before synchronizing");
  }
  const results = await Promise.all(["/v8/management/models/refresh", "/v8/management/routing/model-definitions/refresh"].map(async route => {
    try { const result = await request("POST", route, { timeoutMs: 60000 }); return { route, ok: result.ok, status: result.status, unsupported: [404, 405].includes(result.status) }; }
    catch { return { route, ok: false, status: 0 }; }
  }));
  if (!results.some(row => row.ok)) return { results, synced: false, reason: "refreshFailed" };
  if (before === null) return { results, synced: false, reason: "unmanaged" };
  const discovered = await fetchModels();
  const models = rows.map(row => structuredClone(row)), known = new Set(models.map(row => row.model));
  for (const item of discovered) {
    const model = typeof item.name === "string" ? item.name.trim() : "";
    if (!model || model.length > 300 || known.has(model)) continue;
    known.add(model); models.push({ model, displayName: model });
    if (models.length > 512) throw new Error("Too many models for the managed catalog");
  }
  const current = await store.listProviders("codex");
  if (current.current !== state.current || !equalDocument(current.providers.find(row => row.id === current.current), provider) || await fs.readFile(configFile, "utf8") !== configText) throw new Error("Codex provider or configuration changed; retry refresh");
  const cleanMeta = { ...provider.meta, codexCatalogModels: models };
  store.sanitizeProviderFields("codex", { ...provider, meta: cleanMeta });
  const after = catalog.buildCodexCatalog(models, catalog.refreshCodexOfficialModels(), options);
  await require("./codex-client").noteCodexState();
  await writeFileAtomic(file, after, { mode: 0o600, expectedContent: before });
  try { await store.updateProvider("codex", provider.id, { meta: cleanMeta }); }
  catch (error) { await writeFileAtomic(file, before, { expectedContent: after }).catch(() => {}); throw error; }
  await receipt.record(after, models, options);
  return { results, synced: true, added: models.length - rows.length };
}
module.exports = { refresh };
