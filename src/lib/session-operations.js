"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { spawn } = require("node:child_process");
const { withFileLock, writeFileAtomic } = require("./fs");
const sources = require("./session-sources");
const BLOCKED_DELETE = new Set(["agy", "mcode", "dsh", "copilot"]);
function capabilities(session) {
  const agy = session.appId === "agy" && process.platform === "linux" &&
    ["native-cli", "managed-cli"].includes(session.nativeRootKind) &&
    /[/\\]antigravity-cli[/\\]brain[/\\][a-f0-9-]{36}[/\\]\.system_generated[/\\]logs[/\\]transcript(?:_full)?\.jsonl$/i.test(session.sourcePath || "");
  const openclawStore = session.appId === "openclaw" &&
    typeof session.sourcePath === "string" && session.sourcePath.startsWith("sqlite:");
  return {
    canDelete:
      Boolean(session.sourcePath) && (agy || (!BLOCKED_DELETE.has(session.appId) && !openclawStore)),
    deleteReason: openclawStore
      ? "native_openclaw"
      : !agy && BLOCKED_DELETE.has(session.appId)
        ? `native_${session.appId}`
        : session.sourcePath
          ? null
          : "unavailable",
    canResume: Boolean(session.resumeCommand),
    resumeReason: session.resumeCommand ? null : "no_resume",
    archived: session.archived ?? /(?:^|[\\/])archived_sessions(?:[\\/]|$)/.test(
      session.sourcePath || "",
    ),
  };
}
async function ompArtifacts(options) {
  const sessions = require("./sessions");
  const roots = sessions.rootsForApp(
    "omp", sessions.resolveHome(options), options.env,
  );
  const files = [], stamps = [];
  for (const candidate of [
    options.sourcePath.replace(/\.jsonl$/, ""), options.sourcePath + ".bak",
  ]) {
    try {
      await fs.lstat(candidate);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    files.push(candidate);
    const pending = [candidate];
    while (pending.length) {
      const file = pending.pop(), stat = await fs.lstat(file);
      // Removing a symlink removes the link itself, never its target.
      await sessions.resolveSessionPath(
        stat.isSymbolicLink() ? path.dirname(file) : file,
        roots, { directory: true },
      );
      stamps.push([
        file, stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeMs, stat.ctimeMs,
        stat.isSymbolicLink() ? await fs.readlink(file) : null,
      ]);
      if (stat.isDirectory()) {
        for (const name of (await fs.readdir(file)).sort().reverse())
          pending.push(path.join(file, name));
      }
    }
  }
  return { files, stamps };
}
async function deletionRevision(options) {
  const revision = await require("./sessions").sessionRevision(options);
  if (options.app !== "omp") return revision;
  const { stamps } = await ompArtifacts(options);
  return createHash("sha256")
    .update(JSON.stringify([revision, stamps])).digest("hex");
}
async function selected(options, { deleting = false } = {}) {
  const sessions = require("./sessions");
  if (
    !sessions.SESSION_APPS.includes(options.app) ||
    typeof options.sessionId !== "string" ||
    !options.sessionId ||
    options.sessionId.length > 512 ||
    /[\0\r\n]/.test(options.sessionId)
  )
    throw new Error("Invalid session identity");
  const rows = await sessions.listSessions(options);
  const row = rows.find(
    (row) =>
      row.sessionId === options.sessionId &&
      row.sourcePath === options.sourcePath,
  );
  if (!row)
    throw Object.assign(new Error("Session is unavailable"), { status: 404 });
  const revision = row.sourcePath
    ? await (deleting
      ? deletionRevision(options) : sessions.sessionRevision(options))
    : createHash("sha256").update(JSON.stringify(row)).digest("hex");
  if (options.revision && options.revision !== revision)
    throw Object.assign(new Error("Session changed; confirm again"), {
      status: 409,
    });
  return { ...row, ...capabilities(row), revision };
}
async function deletionFiles(options, row) {
  const sessions = require("./sessions"),
    home = sessions.resolveHome(options),
    roots = sessions.rootsForApp(options.app, home, options.env);
  const validate = (file) =>
    sessions.resolveSessionPath(path.resolve(file), roots, { directory: true });
  if (sources.APPS.includes(options.app)) {
    const files = await sources.dependencies(options.app, options.sourcePath, validate);
    if (options.app === "omp")
      files.push(...(await ompArtifacts(options)).files);
    return files;
  }
  const real = await validate(options.sourcePath);
  if (options.app !== "codex") return [real];
  const related = await sessions.codexTranscriptFiles(
    options.sourcePath,
    real,
    roots,
  );
  const ids = new Set([
    row.sessionId,
    ...related.pages.flatMap((file) =>
      Object.values(require("./codex-rollout-file").rolloutIds(file) || {}),
    ),
  ]);
  // Check actual native parent declarations; never infer a relationship from
  // a filename substring or silently erase a child's required replay source.
  const inventory = await sessions.listSessions({ ...options, app: "codex" });
  for (const candidate of inventory) {
    if (candidate.sessionId === row.sessionId) continue;
    const candidatePath = await validate(candidate.sourcePath);
    const dependencies = await sessions.codexTranscriptFiles(
      candidate.sourcePath,
      candidatePath,
      roots,
    );
    if (dependencies.dependencies.some((file) => related.pages.includes(file)))
      throw new Error(
        "This Codex session is required by a child thread; handle its child sessions first",
      );
  }
  const files = [];
  for (const file of related.pages)
    for (const sibling of [
      file,
      ...require("./codex-rollout-file").siblingPaths(file),
    ]) {
      try {
        const validated = await validate(sibling);
        const identity = require("./codex-rollout-file").rolloutIds(sibling);
        if (!identity || ids.has(identity.thread)) files.push(validated);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  return [...new Set(files)];
}
async function previewDelete(options) {
  if (options.app === "agy") {
    const row = await selected(options);
    if (!row.canDelete) throw new Error("Delete this session in its native agy application");
    return withAgyLease(options, async ctx => {
      const value = await require("./session-worker").run({ type: "agyInspect", context: ctx });
      return { app: "agy", sourcePath: ctx.source, sessionId: ctx.id, title: row.title, revision: value.revision, files: value.entries.filter(row => !row.directory && !row.missing).length };
    });
  }
  const row = await selected(options, { deleting: true });
  if (!row.canDelete)
    throw new Error(
      `Delete this session in its native ${row.appId} application`,
    );
  const files = await deletionFiles(options, row);
  return {
    app: options.app,
    sourcePath: options.sourcePath,
    sessionId: options.sessionId,
    title: row.title,
    revision: row.revision,
    files: files.length,
  };
}
async function deletionStore(options) {
  const sessions = require("./sessions");
  if (typeof options.sourcePath !== "string" || !options.sourcePath)
    throw new Error("Invalid session path");
  const home = sessions.resolveHome(options);
  const roots = sessions.rootsForApp(options.app, home, options.env);
  const validate = file =>
    sessions.resolveSessionPath(path.resolve(file), roots, { directory: true });
  if (sources.APPS.includes(options.app)) {
    await sources.validateSource(
      options.app, options.sourcePath, home, options.env, validate,
    );
  }
  const file = await validate(sources.splitReference(options.sourcePath).file);
  // Serialize all mutations of one native database or OpenClaw agent index.
  const store = options.app === "openclaw" ? path.dirname(file) : file;
  return { file, key: `${options.app}:${store}` };
}
async function deleteGroup(items, store) {
  if (items.some(options =>
    typeof options.revision !== "string" || !options.revision,
  ))
    throw Object.assign(
      new Error("Confirm deletion before removing a session"),
      { status: 409 },
    );
  const options = items[0], sessions = require("./sessions"),
    home = sessions.resolveHome(options);
  const lock = path.join(
    home,
    ".aitool",
    "cli-sessions",
    `delete-${createHash("sha256").update(store.key).digest("hex")}.lock`,
  );
  return withFileLock(lock, async () => {
    const entries = [];
    for (const item of items) {
      const row = await selected(item, { deleting: true });
      if (!row.canDelete)
        throw new Error(`Delete this session in its native ${row.appId} application`);
      entries.push({ options: item, row, files: await deletionFiles(item, row) });
    }
    const files = [...new Set(entries.flatMap(entry => entry.files))].sort();
    if (options.sourcePath.startsWith("sqlite:")) {
      const file = store.file;
      const stamps = await Promise.all(
        files.map(async (file) => {
          const s = await fs.stat(file);
          return [file, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs];
        }),
      );
      const revision = createHash("sha256")
        .update(JSON.stringify([options.app, stamps])).digest("hex");
      if (entries.some(entry => entry.row.revision !== revision))
        throw Object.assign(new Error("Session changed; confirm again"), { status: 409 });
      await require("./session-worker").run({
        type: "deleteDatabase",
        app: options.app,
        file,
        sessionIds: entries.map(entry => entry.row.sessionId),
        stamps,
      });
    } else {
      const roots = sessions.rootsForApp(options.app, home, options.env),
        staged = [];
      const physicalRoots = await Promise.all(
        roots.map(async (root) => {
          try {
            return await fs.realpath(root);
          } catch {
            return null;
          }
        }),
      );
      const sourceFile = await fs.realpath(options.sourcePath);
      const owningRoot = physicalRoots.find(
        (root) => root && sourceFile.startsWith(root + path.sep),
      );
      if (!owningRoot) throw new Error("Session root is unavailable");
      // Stage outside transcript roots: moving OMP artifacts inside a root
      // could make their children appear as new independent usage sessions.
      let stageBase = path.dirname(owningRoot);
      const allRoots = [];
      for (const app of sessions.SESSION_APPS)
        for (const root of sessions.rootsForApp(app, home, options.env)) {
          try {
            allRoots.push(await fs.realpath(root));
          } catch {
            /* Absent source. */
          }
        }
      while (
        allRoots.some(
          (root) => stageBase === root || stageBase.startsWith(root + path.sep),
        )
      ) {
        const parent = path.dirname(stageBase);
        if (parent === stageBase)
          throw new Error("No safe staging directory is available");
        stageBase = parent;
      }
      let index = null,
        before = null,
        after = null;
      if (options.app === "openclaw") {
        index = path.join(path.dirname(options.sourcePath), "sessions.json");
        try {
          index = await sessions.resolveSessionPath(index, roots);
          before = await fs.readFile(index, "utf8");
          const document = JSON.parse(before);
          for (const [key, value] of Object.entries(document))
            if (
              entries.some(entry =>
                value?.sessionId === entry.row.sessionId ||
                value?.sessionFile === entry.options.sourcePath,
              )
            )
              delete document[key];
          after = JSON.stringify(document, null, 2) + "\n";
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          index = null;
        }
      }
      try {
        for (const entry of entries) {
          if ((await deletionRevision(entry.options)) !== entry.row.revision)
            throw Object.assign(new Error("Session changed; confirm again"), { status: 409 });
        }
        for (const file of files.filter((file) => file !== index)) {
          const stat = await fs.lstat(file);
          if (stat.isSymbolicLink())
            await sessions.resolveSessionPath(path.dirname(file), roots, {
              directory: true,
            });
          else
            await sessions.resolveSessionPath(file, roots, { directory: true });
          const dir = await fs.mkdtemp(
            path.join(stageBase, ".aitool-session-delete-"),
          );
          const destination = path.join(dir, path.basename(file));
          try {
            await fs.rename(file, destination);
            staged.push({ file, dir, destination });
          } catch (error) {
            await fs.rmdir(dir);
            throw error;
          }
        }
        if (index)
          await writeFileAtomic(index, after, {
            expectedContent: before,
            followSymlinks: true,
          });
      } catch (error) {
        for (const entry of staged.reverse()) {
          // A native writer may have recreated the original. Keep both copies
          // for recovery instead of overwriting the new history on rollback.
          try {
            await fs.lstat(entry.file);
            throw new Error(
              `Session changed; recovery copy retained at ${entry.destination}`,
            );
          } catch (restoreError) {
            if (restoreError.code !== "ENOENT") throw restoreError;
          }
          await fs.rename(entry.destination, entry.file);
          await fs.rmdir(entry.dir);
        }
        throw error;
      }
      for (const entry of staged) await fs.rm(entry.dir, { recursive: true });
    }
    for (const entry of entries)
      sessions.invalidateSession(options.app, entry.options.sourcePath);
    for (const file of files) sessions.invalidateSession(options.app, file);
    return true;
  });
}
async function deleteSession(options) {
  if (options.app === "agy") {
    if (typeof options.revision !== "string" || !options.revision) throw Object.assign(new Error("Confirm deletion before removing a session"), { status: 409 });
    return withAgyLease(options, async ctx => {
      await require("./session-worker").run({ type: "agyDelete", context: ctx, revision: options.revision });
      require("./sessions").invalidateSession("agy", ctx.source); return true;
    });
  }
  return deleteGroup([options], await deletionStore(options));
}
async function withAgyLease(options, action) {
  if (process.platform !== "linux") throw Object.assign(new Error("AGY_DELETE_PLATFORM_UNVERIFIED"), { status: 409 });
  const ctx = await require("./agy-session-delete").context(options);
  const directory = path.dirname(ctx.presence);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if ((await fs.lstat(directory)).isSymbolicLink() || await fs.realpath(directory) !== directory) throw new Error("AGY_DELETE_PATH_CHANGED");
  await require("./provider-switch/agy-fs").privateDirectory(ctx.journalRoot, ctx.journalRoot);
  return withFileLock(path.join(ctx.journalRoot, "lifecycle"), () => require("./native-advisory-lock").withLock(ctx.presence, async lease => {
    await lease.assertHeld(); await require("./agy-session-occupancy").assertClosed(ctx);
    const result = await action(ctx); await lease.assertHeld(); return result;
  }));
}
async function restoreAgySession(options) {
  if (!require("./agy-summary-index").uuid.test(options.recoveryId) || typeof options.recoveryRevision !== "string") throw new Error("AGY_DELETE_RECOVERY_INVALID");
  return withAgyLease(options, async ctx => {
    const result = await require("./session-worker").run({ type: "agyRestore", context: ctx, id: options.recoveryId, revision: options.recoveryRevision });
    require("./sessions").invalidateSession("agy", ctx.source); return result;
  });
}
async function deleteSessions(items) {
  const groups = new Map(), outcomes = new Array(items.length);
  const outcome = (item, error) => ({
    app: item.app, sessionId: item.sessionId, sourcePath: item.sourcePath,
    ok: !error, ...(error ? { error: error.message, status: error.status || 400, ...(error.recovery ? { recovery: error.recovery } : {}) } : {}),
  });
  for (const [index, item] of items.entries()) {
    if (item.app === "agy") {
      try { await deleteSession(item); outcomes[index] = outcome(item); } catch (error) { outcomes[index] = outcome(item, error); }
      continue;
    }
    try {
      const store = await deletionStore(item);
      if (!groups.has(store.key)) groups.set(store.key, { store, entries: [] });
      groups.get(store.key).entries.push({ index, item });
    } catch (error) {
      outcomes[index] = outcome(item, error);
    }
  }
  for (const { store, entries } of groups.values()) {
    try {
      await deleteGroup(entries.map(entry => entry.item), store);
      for (const { index, item } of entries) outcomes[index] = outcome(item);
    } catch (error) {
      for (const { index, item } of entries) outcomes[index] = outcome(item, error);
    }
  }
  return outcomes;
}
async function terminalSettings({
  home = os.homedir(),
  platform = process.platform,
} = {}) {
  const choices =
    platform === "darwin"
      ? ["terminal", "iterm", "ghostty", "kitty", "wezterm", "alacritty"]
      : platform === "win32"
        ? ["wt", "powershell"]
        : [
            "x-terminal-emulator",
            "gnome-terminal",
            "konsole",
            "kitty",
            "wezterm",
            "xterm",
          ];
  const { resolveBinaryPath } = require("./command-runner");
  const terminals = [];
  for (const id of choices) {
    const executable =
      platform === "darwin"
        ? id === "terminal"
          ? "/System/Applications/Utilities/Terminal.app"
          : {
              iterm: "/Applications/iTerm.app",
              ghostty: "/Applications/Ghostty.app",
              kitty: "/Applications/kitty.app",
              wezterm: "/Applications/WezTerm.app",
              alacritty: "/Applications/Alacritty.app",
            }[id]
        : await resolveBinaryPath(id);
    try {
      if (executable) {
        await fs.access(executable);
        terminals.push({
          id,
          label:
            id === "terminal" ? "Terminal" : id === "iterm" ? "iTerm2" : id,
        });
      }
    } catch {}
  }
  let preferredTerminal = "auto";
  try {
    preferredTerminal =
      JSON.parse(
        await fs.readFile(
          path.join(home, ".aitool", "cli-sessions", "settings.json"),
          "utf8",
        ),
      ).preferredTerminal || "auto";
  } catch {}
  return {
    platform,
    preferredTerminal,
    terminals,
    canLaunch:
      terminals.length > 0 &&
      (platform !== "linux" ||
        Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)),
  };
}
async function saveSettings(preferredTerminal, options) {
  const settings = await terminalSettings(options);
  if (
    preferredTerminal !== "auto" &&
    !settings.terminals.some((row) => row.id === preferredTerminal)
  )
    throw new Error("Unsupported terminal");
  await writeFileAtomic(
    path.join(
      options?.home || os.homedir(),
      ".aitool",
      "cli-sessions",
      "settings.json",
    ),
    JSON.stringify({ preferredTerminal }) + "\n",
    { mode: 0o600 },
  );
  return { ...settings, preferredTerminal };
}
async function spawnProcess(binary, args, options, spawnImpl = spawn) {
  const child = spawnImpl(binary, args, {
    ...options,
    detached: true,
    stdio: "ignore",
  });
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  child.unref();
}
async function launch(options, overrides = {}) {
  const row = await selected(options),
    app = options.app;
  if (!row.canResume) throw new Error("This source has no CLI resume command");
  const resolve =
    overrides.resolve || require("./command-runner").resolveBinaryPath;
  const binary = await resolve(app === "grokbuild" ? "grok" : app);
  if (!binary) throw new Error("The CLI is not installed");
  const cwd = row.projectDir;
  if (cwd && !(await fs.stat(cwd)).isDirectory())
    throw new Error("The session project directory no longer exists");
  const id = row.sessionId;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,511}$/.test(id))
    throw new Error("This native session ID cannot be resumed safely");
  const args =
    app === "codex"
      ? ["resume", id]
      : app === "pi" || app === "omp"
        ? [app === "omp" ? "--resume" : "--session", row.sourcePath]
        : app === "opencode"
          ? ["-s", id]
          : app === "dsh" || app === "kimi" || app === "mcode"
            ? ["--session", id]
            : app === "agy"
              ? [`--conversation=${id.replace(/^insiders-/, "")}`]
              : ["--resume", id];
  const env = { ...process.env, ...options.env };
  const roots = require("./sessions").rootsForApp(
    app,
    require("./sessions").resolveHome(options),
    env,
  );
  if (app === "claude") env.CLAUDE_CONFIG_DIR = path.dirname(roots[0]);
  if (app === "codex") env.CODEX_HOME = path.dirname(roots[0]);
  if (app === "grokbuild") env.GROK_HOME = path.dirname(roots[0]);
  if (app === "mcode") env.MINIMAX_DATA_DIR = roots[0];
  if (app === "kimi") env.KIMI_CODE_HOME = path.dirname(roots[0]);
  if (app === "omp") {
    const root = roots.find((root) =>
      row.sourcePath?.startsWith(root + path.sep),
    );
    const profile = root?.match(/[\\/]profiles[\\/]([^\\/]+)/)?.[1];
    if (profile) {
      env.OMP_PROFILE = profile;
      env.PI_PROFILE = profile;
    }
  }
  if (app === "agy") {
    const root =
      row.resumeDirectory ||
      roots.find((root) => row.sourcePath?.startsWith(root + path.sep));
    if (root?.includes(`${path.sep}provider-switch${path.sep}agy${path.sep}`))
      args.unshift(`--gemini_dir=${path.dirname(root)}`);
  }
  const settings =
    overrides.settings ||
    (await terminalSettings({
      home: require("./sessions").resolveHome(options),
      platform: overrides.platform,
    }));
  const terminal =
    settings.preferredTerminal === "auto"
      ? settings.terminals[0]?.id
      : settings.preferredTerminal;
  if (!terminal)
    throw new Error(
      "No supported terminal was found; copy the resume command instead",
    );
  const platform = overrides.platform || process.platform;
  if (platform === "win32") {
    const executable = await resolve(terminal);
    if (!executable)
      throw new Error("The selected terminal is no longer installed");
    const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
    const command = "& " + [binary, ...args].map(quote).join(" ");
    const terminalArgs =
      terminal === "wt"
        ? [
            "-w",
            "new",
            "new-tab",
            "--inheritEnvironment",
            ...(cwd ? ["-d", cwd] : []),
            "powershell.exe",
            "-NoProfile",
            "-NoExit",
            "-EncodedCommand",
            Buffer.from(command, "utf16le").toString("base64"),
          ]
        : [
            "-NoProfile",
            "-NoExit",
            "-EncodedCommand",
            Buffer.from(command, "utf16le").toString("base64"),
          ];
    await spawnProcess(
      executable,
      terminalArgs,
      { cwd: cwd || undefined, env },
      overrides.spawn,
    );
    return { launched: true };
  }
  const broker = await (
    overrides.broker || require("./provider-switch/agy").launchBroker
  )(binary, args, env, cwd);
  const command = [
    process.execPath,
    path.join(__dirname, "provider-switch", "agy-launcher.cjs"),
    broker.socket,
  ];
  try {
    const platform = overrides.platform || process.platform;
    if (platform === "darwin") {
      const label = {
        terminal: "Terminal",
        iterm: "iTerm",
        ghostty: "Ghostty",
        kitty: "kitty",
        wezterm: "WezTerm",
        alacritty: "Alacritty",
      }[terminal];
      if (["terminal", "iterm"].includes(terminal))
        await spawnProcess(
          "/usr/bin/open",
          ["-a", label, broker.script],
          {},
          overrides.spawn,
        );
      else {
        const extra =
          terminal === "wezterm"
            ? ["start", "--", ...command]
            : ["-e", ...command];
        await spawnProcess(
          "/usr/bin/open",
          ["-na", label, "--args", ...extra],
          {},
          overrides.spawn,
        );
      }
    } else {
      const executable = await resolve(terminal);
      const terminalArgs =
        terminal === "gnome-terminal"
          ? ["--", ...command]
          : terminal === "wezterm"
            ? ["start", "--", ...command]
            : ["-e", ...command];
      await spawnProcess(
        executable,
        terminalArgs,
        { cwd: cwd || undefined },
        overrides.spawn,
      );
    }
  } catch (error) {
    await broker.close();
    throw error;
  }
  return { launched: true };
}
async function reveal(file, overrides = {}) {
  if (
    typeof file !== "string" ||
    !path.isAbsolute(file) ||
    /[\0\r\n]/.test(file)
  )
    throw new Error("Invalid path");
  if (
    (overrides.platform || process.platform) === "linux" &&
    !overrides.spawn &&
    !process.env.DISPLAY &&
    !process.env.WAYLAND_DISPLAY
  ) {
    throw new Error(
      "No graphical file manager session is available; copy the path instead",
    );
  }
  const real = await fs.realpath(file),
    stat = await fs.stat(real),
    platform = overrides.platform || process.platform;
  const target = stat.isDirectory() ? real : path.dirname(real);
  await spawnProcess(
    platform === "darwin"
      ? "/usr/bin/open"
      : platform === "win32"
        ? "explorer.exe"
        : "xdg-open",
    platform === "darwin"
      ? ["-R", real]
      : platform === "win32"
        ? ["/select,", real]
        : [target],
    {},
    overrides.spawn,
  );
  return { revealed: true };
}
module.exports = {
  capabilities,
  selected,
  previewDelete,
  deleteSession,
  deleteSessions,
  restoreAgySession,
  terminalSettings,
  saveSettings,
  launch,
  reveal,
};
