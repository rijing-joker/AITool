"use strict";

// Model templates change with the installed Codex CLI. Ownership is tied to
// what AiTool actually wrote, not a reconstruction using today's templates.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const paths = require("./paths");
const { writeFileAtomic } = require("../fs");

const receiptPath = () => path.join(paths.providerSwitchRoot(), "codex-catalog-receipt.json");
function digest(value) {
  const text = JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  return crypto.createHash("sha256").update(text).digest("hex");
}
function receiptFor(content, models, options = {}) {
  return {
    version: 1,
    file: paths.codexModelCatalogPath(),
    contentHash: digest(JSON.parse(content)),
    inputHash: digest({ models, options: {
      autoReviewModel: options.autoReviewModel || null,
      speedTiersEnabled: options.speedTiersEnabled !== false,
      contextWindow: options.contextWindow ?? null,
      autoCompactTokenLimit: options.autoCompactTokenLimit ?? null,
    } }),
  };
}
async function matches(content, models, options) {
  let previous;
  try {
    const stat = await fs.lstat(receiptPath());
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192) throw new Error("Invalid Codex catalog receipt");
    previous = JSON.parse(await fs.readFile(receiptPath(), "utf8"));
  } catch (error) { if (error.code === "ENOENT") return false; throw error; }
  const expected = receiptFor(content, models, options);
  return previous?.version === expected.version && previous.file === expected.file
    && previous.contentHash === expected.contentHash && previous.inputHash === expected.inputHash;
}
async function record(content, models, options) {
  const receipt = receiptFor(content, models, options);
  await require("./agy-fs").privateFile(receiptPath());
  await writeFileAtomic(receiptPath(), JSON.stringify(receipt) + "\n", { mode: 0o600 });
}

module.exports = { matches, record };
