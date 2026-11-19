// Encrypted backup of the provider-switch SSOT stores (cc-switch's backup
// import/export, tightened): providers.json + mcp-servers.json + prompts.json
// + skills.json + profiles.json in one passphrase-encrypted blob (scrypt KDF,
// AES-256-GCM). The passphrase never touches disk; without it the blob is
// opaque, so it can safely live in a dotfile repo or a sync folder. The codex
// auth stash (OAuth tokens) is deliberately excluded. Blobs written before
// skills or profiles existed simply restore without those stores — the other
// stores come back untouched.

const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const paths = require("./paths");
const { updateJsonLocked, withFileLock, writeFileAtomic } = require("../fs");

const FORMAT = "aitool-provider-backup";
const VERSION = 1;
const KDF_PARAMS = { N: 16384, r: 8, p: 1 };
const STORE_FILES = ["providers.json", "mcp-servers.json", "prompts.json", "skills.json", "profiles.json", "commands.json"];

function fail(message) {
  const error = new Error(message);
  error.code = "BACKUP";
  return error;
}

function deriveKey(passphrase, salt) {
  if (typeof passphrase !== "string" || passphrase.length < 8) {
    throw fail("Passphrase must be at least 8 characters");
  }
  return crypto.scryptSync(passphrase, salt, 32, KDF_PARAMS);
}

function b64(buffer) {
  return Buffer.from(buffer).toString("base64");
}

async function exportEncrypted(passphrase, now = new Date().toISOString()) {
  const stores = {};
  for (const name of STORE_FILES) {
    try {
      const target = path.join(paths.providerSwitchRoot(), name);
      const raw = name === "commands.json" ? (await require("./command-files").read(target, paths.providerSwitchRoot(), 4 * 1024 * 1024)).content : await fsp.readFile(target, "utf8");
      if (raw === null) continue;
      stores[name] = name === "commands.json" ? JSON.stringify(require("./commands").importable(JSON.parse(raw))) : raw;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      // Absent stores (e.g. MCP never used) are simply not in the blob.
    }
  }
  if (Object.keys(stores).length === 0) {
    throw fail("Nothing to back up yet");
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify({ version: VERSION, createdAt: now, stores });
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const payload = {
    format: FORMAT,
    version: VERSION,
    createdAt: now,
    kdf: { salt: b64(salt), ...KDF_PARAMS },
    iv: b64(iv),
    tag: b64(cipher.getAuthTag()),
    ciphertext: b64(ciphertext),
  };
  // Keep the blob importable through the same API: local-api's JSON body cap
  // is 2 MiB and base64 inflates by 4/3.
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") > 1_400_000) {
    throw fail("Backup exceeds the import size limit (stores too large)");
  }
  return payload;
}

async function importEncrypted(passphrase, payload) {
  if (!payload || typeof payload !== "object" || payload.format !== FORMAT) {
    throw fail("Not an AiTool provider backup file");
  }
  if (payload.version !== VERSION) {
    throw fail(`Unsupported backup version: ${payload.version}`);
  }
  let salt;
  let iv;
  let tag;
  let ciphertext;
  try {
    salt = Buffer.from(payload.kdf.salt, "base64");
    iv = Buffer.from(payload.iv, "base64");
    tag = Buffer.from(payload.tag, "base64");
    ciphertext = Buffer.from(payload.ciphertext, "base64");
  } catch {
    throw fail("Corrupted backup payload");
  }
  const key = deriveKey(passphrase, salt);
  let plaintext;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw fail("Wrong passphrase or corrupted backup");
  }
  let parsed;
  try {
    parsed = JSON.parse(plaintext);
  } catch {
    throw fail("Corrupted backup payload");
  }
  const stores = parsed && typeof parsed === "object" ? parsed.stores : null;
  if (!stores || typeof stores !== "object" || Array.isArray(stores)
      || !STORE_FILES.some((name) => typeof stores[name] === "string" && stores[name].trim())) {
    throw fail("Backup has no readable stores");
  }
  // Validate command meaning before any other store is replaced. Local
  // destination ownership remains available for explicit disable/recovery.
  const decoded = Object.fromEntries(STORE_FILES.filter(name => typeof stores[name] === "string" && stores[name].trim()).map(name => [name, JSON.parse(stores[name])]));
  const commandPortable = decoded["commands.json"] ? require("./commands").importable(decoded["commands.json"]) : null;
  const root = paths.providerSwitchRoot();
  const commandFile = path.join(root, "commands.json");
  async function restore() {
  // Keep command validation and replacement in the same lock, including
  // writes to the older stores. A distribution cannot begin after validation
  // and then make this import fail only after providers were replaced.
  let commandMerged;
  if (commandPortable) {
    const current = await require("./command-files").read(commandFile, root, 4 * 1024 * 1024);
    commandMerged = require("./commands").mergeImport(commandPortable, current.content === null ? null : JSON.parse(current.content));
    if (Buffer.byteLength(JSON.stringify(commandMerged)) > 4 * 1024 * 1024) throw fail("Command store exceeds the import size limit");
  }
  // Keep whatever the current files are before overwriting them.
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const preImportDir = path.join(paths.backupsDir("import"), stamp);
  const restored = [];
  for (const name of STORE_FILES) {
    const content = stores[name];
    if (typeof content !== "string" || !content.trim()) continue;
    const target = path.join(root, name);
    try {
      const current = await fsp.readFile(target, "utf8");
      await fsp.mkdir(path.join(preImportDir), { recursive: true });
      await fsp.writeFile(path.join(preImportDir, name), current, { mode: 0o600 });
    } catch {}
    // Same file lock the stores themselves use, so a concurrent provider
    // switch / failover write cannot interleave with the restore.
    if (name === "commands.json") await writeFileAtomic(target, JSON.stringify(commandMerged, null, 2) + "\n", { mode: 0o600 });
    else await updateJsonLocked(target, () => decoded[name]);
    restored.push(name);
  }
  if (restored.length === 0) throw fail("Backup has no readable stores");
  return { restored, preImportDir: restored.length > 0 ? preImportDir : null };
  }
  if (!commandPortable) return restore();
  await require("./command-files").boundary(commandFile, root);
  return withFileLock(commandFile, restore);
}

module.exports = { exportEncrypted, importEncrypted, FORMAT, STORE_FILES };
