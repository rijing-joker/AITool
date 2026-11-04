import defaults from "../../../src/lib/provider-switch/opencode-packages.json";
const text = value => typeof value === "string" ? value.trim() : "";
export function resolveOpenCodeProvider(entry = {}, meta = {}) {
  const format = ["v1", "v2"].includes(meta.opencodeConfigFormat) ? meta.opencodeConfigFormat : entry.package != null || entry.settings != null ? "v2" : "v1";
  const section = format === "v2" ? "settings" : "options", alternate = format === "v2" ? "options" : "settings";
  const packageName = text(entry[format === "v2" ? "package" : "npm"]) || text(entry[format === "v2" ? "npm" : "package"]);
  return { format, section, packageName, baseURL: text(entry[section]?.baseURL) || text(entry[alternate]?.baseURL) || defaults[packageName.replace(/^aisdk:/, "")] || "", apiKey: text(entry[section]?.apiKey) || text(entry[alternate]?.apiKey) };
}
