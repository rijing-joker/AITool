"use strict";

// Official report shape and CLI compatibility from TokenTracker e3bec749 and 467814c (MIT).
const os = require("node:os");
const path = require("node:path");
const { runCommand, statBinaryInDirs } = require("./command-runner");

const windows = {
  "3p-weekly": "primary_window", "3p-5h": "secondary_window",
  "gemini-weekly": "tertiary_window", "gemini-5h": "quaternary_window",
};

function parseUsageReport(stdout, nowMs) {
  const result = JSON.parse(stdout);
  const groups = result?.command?.data?.groups;
  if (result?.status !== "SUCCESS" || result.command?.name !== "usage" || !Array.isArray(groups)) return null;
  const quotas = {};
  for (const group of groups) {
    for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
      const window = Object.hasOwn(windows, bucket?.id) ? windows[bucket.id] : null;
      const remaining = bucket?.remaining_fraction;
      if (!window || bucket.disabled || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) continue;
      const reset = Date.parse(bucket.reset_time);
      if (Number.isFinite(reset) && reset <= nowMs) continue;
      quotas[window] = {
        used_percent: Math.round((1 - remaining) * 10000) / 100,
        reset_at: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
        limit_window_seconds: bucket.id.endsWith("-5h") ? 5 * 3600 : 7 * 86400,
      };
    }
  }
  return Object.keys(quotas).length ? quotas : null;
}

async function readOfficialLimits({ home = os.homedir(), env = process.env, platform, commandRunner, signal, nowMs, budget }) {
  const domainPath = platform === "win32" ? path.win32 : path;
  const installDir = platform === "win32"
    ? domainPath.join(env.LOCALAPPDATA || domainPath.join(home, "AppData", "Local"), "agy", "bin")
    : domainPath.join(home, ".local", "bin");
  const dirs = [installDir, domainPath.join(home, ".gemini", "bin"), ...(env.PATH || env.Path || "").split(domainPath.delimiter).filter(domainPath.isAbsolute)];
  const binary = statBinaryInDirs(platform === "win32" ? "agy.exe" : "agy", dirs, platform);
  const helpTimeout = budget(2000);
  if (!binary || !helpTimeout || platform === "win32" && domainPath.basename(binary).toLowerCase() !== "agy.exe") return null;
  const options = { env: { ...env, GEMINI_HOME: env.GEMINI_HOME || domainPath.join(home, ".gemini") },
    cwd: home, platform, signal, maxBuffer: 128 * 1024, killProcessGroup: true, windowsHide: true };
  try {
    // Older CLI builds can treat an unknown positional argument as a prompt.
    const help = await runCommand(commandRunner, binary, ["usage", "--help"], { ...options, timeout: helpTimeout });
    if (help?.status !== 0 || !/^Usage:\s+agy(?:\.exe)? usage\b/m.test(`${help.stdout}\n${help.stderr}`)) return null;
    const timeout = budget(6000);
    if (!timeout) return null;
    const response = await runCommand(commandRunner, binary, ["usage", "--json"], { ...options, timeout });
    const result = response?.status === 0 ? parseUsageReport(response.stdout, nowMs) : null;
    return result ? { configured: true, error: null, source: "official-cli", ...result } : null;
  } catch {
    return null;
  }
}

module.exports = { readOfficialLimits };
