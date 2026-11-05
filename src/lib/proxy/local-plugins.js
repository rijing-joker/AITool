"use strict";
const fs = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto"), YAML = require("yaml");
const paths = require("./paths"), management = require("./management"), { withFileLock } = require("../fs");
const { privateDirectory } = require("../provider-switch/agy-fs");
const extension = { linux: ".so", darwin: ".dylib", win32: ".dll" }[process.platform];
const failure = result => Object.assign(new Error(result.status === 412 ? "PROXY_CONFIG_CONFLICT" : result.data?.error || "Plugin management unavailable"), { statusCode: result.status || 502 });
async function snapshot() { const result = await management.request("GET", "/v8/management/config.yaml"); if (!result.ok) throw failure(result); return { config: YAML.parse(result.data), etag: result.etag }; }
async function status() { const [config, result] = await Promise.all([snapshot(), management.request("GET", "/v8/management/plugins")]); if (!result.ok) throw failure(result); return { ...result.data, configs: config.config.plugins?.configs || {}, etag: config.etag }; }
async function write(config, etag) { if (typeof etag !== "string" || !/^"[^"\r\n]+"$/.test(etag)) throw new Error("Plugin configuration requires a revision"); const result = await management.request("PUT", "/v8/management/config.yaml", { body: YAML.stringify(config), contentType: "application/yaml", ifMatch: etag }); if (!result.ok) throw failure(result); }
async function configure({ id, config, enabled, etag }) {
  const current = await snapshot(); if (current.etag !== etag) throw Object.assign(new Error("PROXY_CONFIG_CONFLICT"), { statusCode: 412 });
  const plugins = current.config.plugins ||= {};
  if (id) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !config || typeof config !== "object" || Array.isArray(config) || JSON.stringify(config).length > 65536 || typeof config.enabled !== "boolean") throw new Error("Invalid plugin configuration");
    const listed = await status(); if (!listed.plugins.some(row => row.id === id)) throw new Error("Install this local plugin before configuring it");
    plugins.configs ||= {}; plugins.configs[id] = config;
  } else { if (typeof enabled !== "boolean") throw new Error("Plugin enabled must be boolean"); plugins.enabled = enabled; }
  await write(current.config, etag); return status();
}
async function install({ file, etag }) {
  if (!extension || typeof file !== "string" || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== extension) throw new Error("Select a native library for this platform");
  const id = path.basename(file, extension); if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("Invalid plugin library name");
  return withFileLock(path.join(paths.proxyRoot, "plugins-install"), async () => {
    const current = await snapshot(); if (current.etag !== etag) throw Object.assign(new Error("PROXY_CONFIG_CONFLICT"), { statusCode: 412 });
    const plugins = current.config.plugins ||= {}, configuredDir = plugins.dir || "plugins", directory = path.resolve(paths.proxyRoot, configuredDir);
    if (directory !== paths.proxyRoot && !directory.startsWith(paths.proxyRoot + path.sep)) throw new Error("Plugin directory is outside the managed proxy root");
    const destinationDir = path.join(directory, process.platform === "win32" ? "windows" : process.platform, process.arch === "x64" ? "amd64" : process.arch);
    await privateDirectory(destinationDir, path.parse(paths.proxyRoot).root);
    const source = await fs.open(file, require("node:fs").constants.O_RDONLY | (require("node:fs").constants.O_NOFOLLOW || 0));
    let bytes;
    try { const stat = await source.stat(); if (!stat.isFile() || stat.size < 64 || stat.size > 64 * 1024 * 1024) throw new Error("Invalid native plugin size"); bytes = await source.readFile(); } finally { await source.close(); }
    if (process.platform === "linux" && (bytes.toString("hex", 0, 4) !== "7f454c46" || bytes[4] !== 2 || bytes.readUInt16LE(18) !== (process.arch === "arm64" ? 183 : 62))) throw new Error("Plugin ELF architecture does not match this host");
    const target = path.join(destinationDir, id + extension);
    try { await fs.lstat(target); throw new Error("A plugin with this filename is already installed"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (plugins.configs?.[id]) throw new Error("A plugin with this ID is already configured");
    // The core resolves relative plugin paths from its inherited working directory.
    plugins.dir = directory; plugins.configs ||= {}; plugins.configs[id] = { enabled: false };
    await write(current.config, etag);
    try { await fs.writeFile(target, bytes, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      // Remove only the disabled config we wrote, against its fresh ETag.
      // A concurrent user edit remains intact and reviewable.
      try { const fresh = await snapshot(); if (JSON.stringify(fresh.config.plugins?.configs?.[id]) === '{"enabled":false}') { delete fresh.config.plugins.configs[id]; await write(fresh.config, fresh.etag); } } catch { /* Preserve conflicting native changes. */ }
      throw new Error(`Plugin library could not be copied; check the local path and reload: ${error.code || "write failed"}`);
    }
    return { ...await status(), installed: { id, sha256: crypto.createHash("sha256").update(bytes).digest("hex") } };
  });
}
async function remove(id) { if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("Invalid plugin ID"); const result = await management.request("DELETE", `/v8/management/plugins/${id}`); if (!result.ok) throw failure(result); return status(); }
module.exports = { snapshot, status, install, configure, remove };
