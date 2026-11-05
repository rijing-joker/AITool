"use strict";
const crypto = require("node:crypto");
const sections = ["openai-compatibility", "claude", "codex", "gemini", "vertex", "xai"];
function identity(section, group, key) { return crypto.createHash("sha256").update(JSON.stringify([section, group.name || "", group.prefix || "", key["base-url"] ?? group["base-url"] ?? "", key["api-key"] || ""])).digest("hex"); }
async function query(section, selected, options = {}) {
  if (!sections.includes(section) || typeof selected !== "string" || !/^[a-f0-9]{64}$/.test(selected)) throw new Error("Invalid quota selection");
  const result = await (options.request || require("./management").request)("GET", `/v8/management/config/api-keys/${section}`);
  if (!result.ok) throw new Error("Read native upstream groups before querying quota");
  const groups = Array.isArray(result.data) ? result.data : result.data?.data;
  if (!Array.isArray(groups)) throw new Error("Invalid upstream group list");
  const matches = groups.flatMap(group => (Array.isArray(group.keys) ? group.keys : [group]).filter(key => identity(section, group, key) === selected).map(key => ({ baseUrl: key["base-url"] ?? group["base-url"], apiKey: key["api-key"] })));
  if (matches.length !== 1) throw new Error("Quota credential changed or is ambiguous; reload upstreams");
  const credential = matches[0], quota = require("../provider-switch/quota");
  const provider = quota.detectQuotaProvider(credential.baseUrl, "claude");
  if (!provider || !["zhipu", "zhipu_dev", "zhipu_en"].includes(provider.id)) throw new Error("This upstream has no supported Z.ai quota endpoint");
  return quota.queryProviderQuota({ app: "claude", provider: { id: selected, settingsConfig: { env: { ANTHROPIC_BASE_URL: credential.baseUrl, ANTHROPIC_AUTH_TOKEN: credential.apiKey } } }, fetchImpl: options.fetchImpl });
}
module.exports = { identity, query };
