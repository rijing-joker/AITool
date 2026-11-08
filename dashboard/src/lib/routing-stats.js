// Match only proven runtime indexes or unique upstream-key digests. Raw keys
// remain in the editor's existing memory and are never sent with usage queries.
export async function routingStats(section, groups, records, hashKey = async key => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}) {
  const rows = [];
  const providers = { "codex-api-key": ["codex"], "claude-api-key": ["claude", "anthropic"], "gemini-api-key": ["gemini"], "xai-api-key": ["xai", "grok"], "vertex-api-key": ["vertex"], "meta-api-key": ["meta"], "interactions-api-key": ["interactions"] };
  for (const [groupIndex, group] of groups.entries()) for (const [keyIndex, key] of (group.keys || []).entries()) {
    const raw = key["api-key"] ?? key.apiKey;
    rows.push({ groupIndex, keyIndex, priority: key.priority ?? group.priority ?? 0,
      index: String(key["auth-index"] ?? key.auth_index ?? key.authIndex ?? ""),
      hash: typeof raw === "string" && raw ? await hashKey(raw.trim()) : "",
      providers: providers[section] || [String(group.name || "").toLowerCase()], requests: 0, failed: 0, label: "" });
  }
  for (const record of records) {
    const provider = String(record.provider || "").toLowerCase();
    const matches = rows.filter(row => row.providers.includes(provider) &&
      ((row.index && row.index === record.auth_index) || (row.hash && row.hash === record.source_hash)));
    if (matches.length !== 1) continue;
    matches[0].requests++;
    const label = String(record.source_display || "").trim();
    if (label) {
      if (!matches[0].label) matches[0].label = label;
      else if (matches[0].label !== label) matches[0].label = "";
    }
    if (record.failed) matches[0].failed++;
  }
  return rows;
}
