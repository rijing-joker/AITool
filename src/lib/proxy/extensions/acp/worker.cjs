"use strict";
// IPC ownership survives a parent crash: disconnect terminates this worker's
// native process group, including CLI-created stdio MCP helpers.
const { spawn } = require("node:child_process");
const LIMIT = 1024 * 1024;
let child, closing = false, timer, tail = Buffer.alloc(0), sendCount = 0;
function signal(value) {
  if (!child?.pid) return;
  try { process.platform === "win32" ? child.kill(value) : process.kill(-child.pid, value); } catch {}
}
function stop() {
  if (closing) return; closing = true;
  if (!child) { process.exit(0); return; }
  signal("SIGTERM"); timer = setTimeout(() => signal("SIGKILL"), 2000);
}
function send(value) {
  if (!process.connected) { stop(); return; }
  if (++sendCount > 128) { stop(); return; }
  process.send(value, error => { sendCount--; if (error) stop(); });
}
process.on("disconnect", stop);
for (const name of ["SIGTERM", "SIGINT"]) process.on(name, stop);
process.once("exit", () => signal("SIGKILL"));
process.on("message", message => {
  if (message?.type === "start" && !child && !closing) {
    child = spawn(message.binary, message.args, { cwd: message.cwd, env: message.env, stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32", windowsHide: true, shell: false });
    child.stdin.on("error", stop); child.once("error", () => { send({ type: "failure", code: "ACP_CLI_UNAVAILABLE" }); });
    child.stdout.on("data", data => {
      if (tail.length + data.length > LIMIT) { send({ type: "failure", code: "ACP_FRAME_LIMIT" }); stop(); return; }
      tail = Buffer.concat([tail, data]); let newline;
      while ((newline = tail.indexOf(10)) >= 0) {
        const line = tail.subarray(0, newline).toString("utf8"); tail = tail.subarray(newline + 1);
        send({ type: "frame", line });
      }
    });
    child.once("close", () => { closing = true; clearTimeout(timer); signal("SIGKILL"); send({ type: "closed" }); if (process.connected) process.disconnect(); });
    send({ type: "started", pid: child.pid });
  } else if (message?.type === "write" && child && !closing) {
    if (typeof message.line !== "string" || Buffer.byteLength(message.line) > LIMIT) { stop(); return; }
    child.stdin.write(message.line + "\n");
  } else if (message?.type === "end" && child && !closing) child.stdin.end();
  else if (message?.type === "stop") stop();
});
