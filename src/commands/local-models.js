"use strict";

const { parseArgs } = require("node:util");
const { resolveTrackerPaths } = require("../lib/tracker-paths");

async function cmdOllamaProxy(argv) {
  const [action = "status", ...args] = argv;
  const { values } = parseArgs({ args, options: { port: { type: "string" }, upstream: { type: "string" } } });
  const { trackerDir } = await resolveTrackerPaths();
  const proxy = require("../lib/ollama-proxy");
  const patch = { ...(values.port !== undefined ? { port: values.port } : {}), ...(values.upstream !== undefined ? { upstream: values.upstream } : {}) };
  let config = proxy.configValue({ ...proxy.readOllamaProxyConfig(trackerDir), ...patch });
  if (["enable", "disable"].includes(action)) {
    config = await proxy.writeOllamaProxyConfig(trackerDir, { ...patch, enabled: action === "enable" });
  } else if (action === "run") {
    const server = proxy.createOllamaProxyServer({ upstream: config.upstream, ledgerPath: proxy.resolveOllamaLedgerPath(trackerDir),
      onError: error => process.stderr.write(`Ollama usage ledger: ${error.message}\n`) });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(config.port, "127.0.0.1", resolve); });
    process.stdout.write(`Ollama usage proxy listening on http://127.0.0.1:${config.port}\n`);
    return;
  } else if (action !== "status") throw new Error("Use aitool ollama-proxy enable, disable, status or run");
  process.stdout.write(`Ollama usage proxy ${config.enabled ? "enabled for dashboard service" : "disabled"}\nhttp://127.0.0.1:${config.port} → ${config.upstream}\n`);
}

async function cmdMlxHook(argv) {
  const [action = "status", directory] = argv;
  const { trackerDir } = await resolveTrackerPaths();
  const { readRecordedMlxHooks, changeMlxHook } = require("../lib/mlx-hook");
  if (action === "status") {
    const entries = readRecordedMlxHooks(trackerDir);
    process.stdout.write(entries.length ? `${entries.join("\n")}\n` : "No AiTool MLX-LM environments configured\n");
    return;
  }
  if (!["install", "remove"].includes(action) || argv.length !== 2) throw new Error("Use aitool mlx-hook install|remove /absolute/site-packages or aitool mlx-hook status");
  const result = await changeMlxHook(trackerDir, directory, action === "install");
  process.stdout.write(`MLX-LM usage hook ${action === "install" ? "installed" : "removed"} in ${result}\n`);
}

module.exports = { cmdOllamaProxy, cmdMlxHook };
