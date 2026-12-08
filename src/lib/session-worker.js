"use strict";
const {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} = require("node:worker_threads");
const pending = new Map();
let running = 0;
const queue = [];
function drain() {
  while (running < 2 && queue.length) {
    const { job, resolve, reject } = queue.shift();
    running++;
    const worker = new Worker(__filename, {
      workerData: { ...job, sessionWorker: true },
    });
    let settled = false;
    const timer = setTimeout(() => {
      // Native callers retain their advisory lease until the worker has
      // actually stopped, including an interrupted recovery transaction.
      void worker.terminate().then(() => reject(new Error("Session operation timed out")), reject);
    }, 60000);
    worker.once("message", (value) => {
      settled = true;
      value.error
        ? reject(
            Object.assign(new Error(value.error), { status: value.status, code: value.code, recovery: value.recovery }),
          )
        : resolve(value.result);
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      clearTimeout(timer);
      running--;
      if (!settled && code) reject(new Error("Session worker stopped"));
      drain();
    });
  }
}
function run(job) {
  const key = JSON.stringify(job);
  if (pending.has(key)) return pending.get(key);
  const task = new Promise((resolve, reject) => {
    queue.push({ job, resolve, reject });
    drain();
  }).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}
async function execute(job) {
  if (job.type === "parse") return require("./sessions").parseTranscript(job);
  if (job.type === "agyInspect") return require("./agy-session-delete").inspect(job.context);
  if (job.type === "agyDelete") return require("./agy-session-delete").execute(job.context, job.revision);
  if (job.type === "agyRestore") {
    const fs = require("node:fs/promises"), path = require("node:path"), native = require("./agy-session-delete");
    const dir = path.join(job.context.journalRoot, job.id), file = path.join(dir, "manifest.json");
    const directory = await fs.lstat(dir);
    if (!directory.isDirectory() || directory.isSymbolicLink() || await fs.realpath(dir) !== dir) throw new Error("AGY_DELETE_RECOVERY_INVALID");
    const { bytes, manifest } = await native.readManifest(dir);
    if (native.hash(bytes) !== job.revision) throw Object.assign(new Error("AGY_DELETE_RECOVERY_CHANGED"), { status: 409 });
    await native.restore(job.context, dir, manifest); return { restored: true };
  }
  const { DatabaseSync } = require("node:sqlite");
  if (job.type === "indexVersion") {
    const db = new DatabaseSync(job.file, { readOnly: true });
    try {
      return db.prepare("PRAGMA user_version").get().user_version;
    } finally {
      db.close();
    }
  }
  if (job.type === "titles") {
    const db = new DatabaseSync(job.file, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout=2000");
      return db
        .prepare(
          "SELECT id,title FROM threads WHERE title<>'' AND (first_user_message IS NULL OR TRIM(title)<>TRIM(first_user_message))",
        )
        .all();
    } finally {
      db.close();
    }
  }
  if (job.type === "deleteDatabase") {
    const db = new DatabaseSync(job.file);
    const ident = (name) => {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name))
        throw new Error("Invalid database schema");
      return `"${name}"`;
    };
    try {
      db.exec(
        "PRAGMA busy_timeout=2000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE",
      );
      const fs = require("node:fs/promises");
      for (const entry of job.stamps) {
        const stat = await fs.stat(entry[0]);
        if (
          JSON.stringify([
            entry[0],
            stat.dev,
            stat.ino,
            stat.size,
            stat.mtimeMs,
            stat.ctimeMs,
          ]) !== JSON.stringify(entry)
        )
          throw Object.assign(
            new Error("Session changed; confirm deletion again"),
            { status: 409 },
          );
      }
      const names = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((row) => row.name);
      const candidates =
        job.app === "hermes" ? ["sessions"] : ["session_v2", "session"];
      const childTables = names.filter(
        name => !candidates.includes(name) && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name),
      );
      if (job.app === "opencode") {
        const messagePart = name => Number(name === "session_part" || name === "part");
        childTables.sort((a, b) => messagePart(b) - messagePart(a));
      }
      for (const sessionId of new Set(job.sessionIds || [job.sessionId])) {
        let removed = false;
        for (const table of candidates.filter((name) => names.includes(name))) {
          const columns = db
            .prepare(`PRAGMA table_info(${ident(table)})`)
            .all()
            .map((row) => row.name);
          const key = columns.includes("id") ? "id" : "session_id";
          if (
            !db
              .prepare(`SELECT 1 FROM ${ident(table)} WHERE ${ident(key)}=?`)
              .get(sessionId)
          )
            continue;
          for (const parent of ["parent_id", "parent_session_id"].filter((name) =>
            columns.includes(name),
          )) {
            if (
              db
                .prepare(
                  `SELECT 1 FROM ${ident(table)} WHERE ${ident(parent)}=? LIMIT 1`,
                )
                .get(sessionId)
            )
              throw new Error(
                "This session has child sessions; delete them in the native app first",
              );
          }
          for (const child of childTables) {
            const childColumns = db
              .prepare(`PRAGMA table_info(${ident(child)})`)
              .all()
              .map((row) => row.name);
            if (childColumns.includes("session_id"))
              db.prepare(`DELETE FROM ${ident(child)} WHERE session_id=?`).run(
                sessionId,
              );
          }
          db.prepare(`DELETE FROM ${ident(table)} WHERE ${ident(key)}=?`).run(
            sessionId,
          );
          removed = true;
        }
        if (!removed) throw new Error("Session is unavailable");
      }
      db.exec("COMMIT");
      return true;
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {}
      throw error;
    } finally {
      db.close();
    }
  }
  throw new Error("Unknown session operation");
}
if (!isMainThread && workerData?.sessionWorker === true)
  execute(workerData).then(
    (result) => parentPort.postMessage({ result }),
    (error) =>
      parentPort.postMessage({ error: error.message, status: error.status, code: error.code, recovery: error.recovery }),
  );
module.exports = { run };
