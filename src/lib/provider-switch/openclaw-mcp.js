"use strict";
// OpenClaw 2026.10.10 native mcp.servers (McpServerSchema and runtime reader).
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const paths = require("./paths"), { withFileLock } = require("../fs");
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value) ?? "missing").digest("hex");
const fields = ["command", "args", "env", "cwd", "url", "transport", "headers"];
function toNative(spec) {
  const type = require("./mcp").specTransportType(spec), entry = {};
  for (const key of type === "stdio" ? ["command", "args", "env", "cwd"] : ["url", "headers"]) if (spec[key] !== undefined) entry[key] = structuredClone(spec[key]);
  entry.transport = type === "http" ? "streamable-http" : type; entry.enabled = true;
  return entry;
}
function fromNative(entry) {
  const spec = {}; for (const key of fields) if (entry[key] !== undefined) spec[key] = structuredClone(entry[key]);
  spec.type = spec.transport === "streamable-http" ? "http" : spec.transport || (spec.url ? "http" : "stdio"); delete spec.transport;
  return spec;
}
async function read(file) { await require("./agy-fs").privateFile(file); const raw = await fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; }); const doc = raw ? require("json5").parse(raw) : {}; if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("Invalid OpenClaw config"); return { raw, doc }; }
async function project(file, id, spec, mode = "off", { alreadyLocked = [] } = {}) {
  const ownership = { path: path.join(paths.providerSwitchRoot(), "openclaw-mcp-ownership.json") };
  const apply = () => withFileLock(ownership.path, async () => {
    const before = await read(file.path), receipts = await read(ownership.path), key = file.path + "/" + id;
    for (const value of [before.doc.mcp, before.doc.mcp?.servers]) if (value != null && (typeof value !== "object" || Array.isArray(value))) throw new Error("Invalid OpenClaw mcp.servers object; the native file was kept");
    const live = before.doc.mcp?.servers?.[id], prior = receipts.doc[key];
    if (prior && hash(live) !== prior.entryHash) throw new Error("OpenClaw MCP entry changed outside AiTool; the entry was kept");
    if (!prior && live && (!spec || hash(fromNative(live)) !== hash(fromNative(toNative(spec))))) throw new Error("OpenClaw MCP ID belongs to an unmanaged entry; import or rename it before changing it");
    if (!spec && !prior) return;
    const next = structuredClone(before.doc), record = next.mcp ||= {}, servers = record.servers ||= {};
    if (spec) { const entry = { ...(live || {}) }; for (const field of [...fields, "type", "disabled"]) delete entry[field]; Object.assign(entry, toNative(spec)); servers[id] = entry; }
    else if (mode === "delete") delete servers[id]; else if (servers[id]) servers[id].enabled = false;
    const afterReceipts = { ...receipts.doc }; if (mode === "delete" && !spec) delete afterReceipts[key]; else afterReceipts[key] = { entryHash: hash(servers[id]) };
    return require("./native-transaction").apply("openclaw-mcp", [
      { file, before: before.raw, content: JSON.stringify(next, null, 2) + "\n" },
      { file: ownership, before: receipts.raw, content: JSON.stringify(afterReceipts, null, 2) + "\n" },
    ], { alreadyLocked: [file.path, ownership.path] });
  });
  return alreadyLocked.includes(file.path) ? apply() : require("./native-save-lock").withNativeSaveLock("openclaw", file.path, apply);
}
module.exports = { toNative, fromNative, read, project };
