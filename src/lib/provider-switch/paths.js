const os = require("node:os");
const path = require("node:path");

// Provider-switch layer (ported from cc-switch's config-management module) —
// on-disk layout under ~/.aitool/provider-switch:
//   providers.json          SSOT store of per-app provider presets + current pointer
//   mcp-servers.json        SSOT store of MCP servers shared across apps (see mcp.js)
//   prompts.json            SSOT store of per-app prompt lists (see prompts.js)
//   codex-auth-stash.json   official Codex (ChatGPT) login stashed while a
//                           third-party provider is active (0600)
//   backups/<app>/…         pre-first-write + pre-switch copies of live files
//
// Live target files stay where the owning CLI tools expect them (~/.claude,
// ~/.codex, ~/.gemini) and are resolved lazily so tests can point HOME at a
// temp directory.
function home() {
  return os.homedir();
}

// Kimi Code honors KIMI_CODE_HOME for every path it owns (config, sessions,
// credentials); the server process inherits that variable.
function kimiHome({ env = process.env } = {}) {
  const override = String(env.KIMI_CODE_HOME || "").trim();
  return require("./config-environments").directory("kimi") || override || path.join(home(), ".kimi-code");
}

function providerSwitchRoot() {
  const base = path.join(home(), ".aitool", "provider-switch");
  const id = require("./config-environments").rootId();
  return id ? path.join(base, "environments", id) : base;
}

function storePath() {
  return path.join(providerSwitchRoot(), "providers.json");
}

// MCP servers SSOT (cc-switch's unified mcp_servers table): one JSON list
// shared by every app, projected into each tool's native MCP config.
function mcpStorePath() {
  return path.join(providerSwitchRoot(), "mcp-servers.json");
}

// Per-app prompt lists (cc-switch's prompt module): enabling a prompt writes
// it over the app's instruction file (CLAUDE.md / AGENTS.md / SOUL.md).
function promptsStorePath() {
  return path.join(providerSwitchRoot(), "prompts.json");
}

// Profiles (cc-switch's profiles table): named snapshots of one app's
// providers/MCP/skills/prompts state plus the per-app current marker.
function profilesStorePath() {
  return path.join(providerSwitchRoot(), "profiles.json");
}

function codexAuthStashPath() {
  return path.join(providerSwitchRoot(), "codex-auth-stash.json");
}

// Codex model catalog sidecar (~/.codex): config.toml's model_catalog_json
// points at this file to populate Codex's /model menu.
function codexModelCatalogPath() {
  return path.join(appDirectory("codex"), "aitool-model-catalog.json");
}

function backupsDir(app) {
  return path.join(providerSwitchRoot(), "backups", app);
}

// Live target file registry per supported app. `private` files hold API keys
// or OAuth tokens and are written 0600; `format` drives the live editor and
// the projection writers.
function defaultTargetFiles(app) {
  switch (app) {
    case "qoder":
    case "qoder-cn": {
      const configured = process.env[app === "qoder-cn" ? "QODERCN_CONFIG_DIR" : "QODER_CONFIG_DIR"]?.trim();
      const directory = configured ? path.resolve(home(), configured.replace(/^~[/\\]/, "")) : path.join(home(), `.${app}`);
      return [{ id: "config", labelKey: "pswitch.live.file.settings", path: path.join(directory, "settings.json"), format: "json", private: true }];
    }
    case "copilot":
      return [{ id: "config", labelKey: "pswitch.live.file.copilot", path: process.env.COPILOT_PROVIDERS_CONFIG?.trim() || path.join(process.env.COPILOT_HOME?.trim() || path.join(home(), ".copilot"), "providers.json"), format: "json", private: true }];
    case "claude":
      return [
        {
          id: "settings",
          labelKey: "pswitch.live.file.settings",
          path: path.join(home(), ".claude", "settings.json"),
          format: "json",
          private: true,
        },
      ];
    case "codex":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.config",
          path: path.join(home(), ".codex", "config.toml"),
          format: "toml",
          private: true,
        },
        {
          id: "auth",
          labelKey: "pswitch.live.file.auth",
          path: path.join(home(), ".codex", "auth.json"),
          format: "json",
          private: true,
        },
      ];
    case "gemini":
      return [
        {
          id: "env",
          labelKey: "pswitch.live.file.env",
          path: path.join(home(), ".gemini", ".env"),
          format: "env",
          private: true,
        },
      ];
    // Additive apps (cc-switch's additive mode): one native config file per
    // tool; the provider owns a keyed entry inside it (see additive.js).
    case "opencode":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.opencode_config",
          path: path.join(home(), ".config", "opencode", "opencode.json"),
          format: "json",
          private: true,
        },
      ];
    case "openclaw":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.openclaw_config",
          path: path.join(home(), ".openclaw", "openclaw.json"),
          format: "json",
          private: true,
        },
      ];
    case "mcode":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.mcode_config",
          path: path.join(home(), ".minimax", "config.yaml"),
          format: "yaml",
          private: true,
        },
      ];
    case "hermes":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.hermes_config",
          path: path.join(home(), ".hermes", "config.yaml"),
          format: "yaml",
          private: true,
        },
      ];
    case "omp":
      return [{ id: "config", labelKey: "pswitch.live.file.omp_config", path: path.join(require("./omp").agentDir(process.env), "models.yml"), format: "yaml", private: true }];
    case "dsh":
      return require("./dsh").targetFiles(require("./config-environments").directory("dsh") || process.env.DSH_HOME?.trim() || path.join(home(), ".dsh"));
    case "pi":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.pi_models",
          path: path.join(home(), ".pi", "agent", "models.json"),
          format: "json",
          private: true,
        },
      ];
    case "grokbuild":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.grokbuild_config",
          path: path.join(home(), ".grok", "config.toml"),
          format: "toml",
          private: true,
        },
      ];
    case "kimi":
      return [
        {
          id: "config",
          labelKey: "pswitch.live.file.kimi_config",
          path: path.join(kimiHome(), "config.toml"),
          format: "toml",
          private: true,
        },
      ];
    default:
      return [];
  }
}

function appDirectory(app) {
  const selected = require("./config-environments").directory(app);
  if (selected) return selected;
  if (app === "zcode") return path.join(home(), ".zcode", "v2");
  if (app === "dsh") return process.env.DSH_HOME?.trim() || path.join(home(), ".dsh");
  return path.dirname(defaultTargetFiles(app)[0]?.path || path.join(home(), "."));
}
function remapFile(app, file) {
  const selected = require("./config-environments").directory(app);
  if (!selected) return file;
  if (app === "claude" && path.basename(file) === ".claude.json") return path.join(path.dirname(selected), ".claude.json");
  if (file === selected || file.startsWith(selected + path.sep)) return file;
  const original = app === "dsh" ? (process.env.DSH_HOME?.trim() || path.join(home(), ".dsh")) : app === "kimi" ? (process.env.KIMI_CODE_HOME?.trim() || path.join(home(), ".kimi-code")) : path.dirname(defaultTargetFiles(app)[0]?.path || file);
  const relative = path.relative(original, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Configuration target escapes selected app directory");
  return path.join(selected, relative);
}
function targetFiles(app) { return defaultTargetFiles(app).map(file => ({ ...file, path: remapFile(app, file.path) })); }

function targetFile(app, fileId) {
  return targetFiles(app).find((file) => file.id === fileId) || null;
}

module.exports = {
  providerSwitchRoot,
  kimiHome,
  storePath,
  mcpStorePath,
  promptsStorePath,
  profilesStorePath,
  codexAuthStashPath,
  codexModelCatalogPath,
  backupsDir,
  targetFiles,
  appDirectory,
  remapFile,
  targetFile,
};
