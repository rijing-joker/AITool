"use strict";
// A termination signal is not an exit acknowledgement. Keep transaction owners
// waiting until close, including after escalation, so a late write cannot race
// the next native operation.
const owned = new Set(), exits = new WeakMap(), stops = new WeakMap();
process.once("exit", () => { for (const child of owned) child.kill(); });
function track(child, children) {
  if (!child?.once) return;
  owned.add(child); children.add(child);
  const exited = new Promise(resolve => child.once("close", () => {
    owned.delete(child); children.delete(child); resolve();
  }));
  exits.set(child, exited);
}
function stopAndWait(child) {
  if (stops.has(child)) return stops.get(child);
  const exited = exits.get(child);
  if (!exited) throw new Error("Untracked AGY native helper");
  const kill = signal => { try { child.kill(signal); } catch { /* Still wait for close. */ } };
  const timer = setTimeout(() => kill("SIGKILL"), 2000);
  const stopped = exited.finally(() => clearTimeout(timer));
  stops.set(child, stopped); kill(); return stopped;
}
const closeChildren = children => Promise.all([...children].map(stopAndWait));
module.exports = { track, stopAndWait, closeChildren };
