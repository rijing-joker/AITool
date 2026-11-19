"use strict";

const crypto = require("node:crypto");
const qianwen = require("../qianwen-plan");
const fail = code => Object.assign(new Error(code), { code });

// Device secrets stay in this process. Status reads never advance the flow.
function createLogin({ load, current, save, start = qianwen.start, poll = qianwen.poll }) {
  const flows = new Map();
  let starting = 0, closed = false;
  const active = flow => flow.status === "pending" || flow.status === "saving";
  const publicFlow = flow => ({ id: flow.id, status: flow.status, url: flow.native.url, expiresAt: flow.native.expiresAt, ...(flow.error ? { error: flow.error } : {}), ...(flow.inventory ? { inventory: flow.inventory } : {}) });
  function finish(flow, status, error) {
    clearTimeout(flow.timer); flow.controller.abort();
    flow.status = status; flow.error = error; flow.native.token = ""; flow.native.verifier = "";
    while (flows.size > 16) {
      const old = [...flows.values()].find(value => !active(value));
      if (!old) break;
      flows.delete(old.id);
    }
  }
  function schedule(flow) {
    const remaining = flow.native.expiresAt - Date.now();
    if (remaining <= 0) { finish(flow, "failed", "CLOUD_PLAN_LOGIN_EXPIRED"); return; }
    flow.timer = setTimeout(() => { flow.operation = advance(flow); }, Math.min(remaining, flow.intervalMs));
    flow.timer.unref?.();
  }
  async function advance(flow) {
    if (flow.status !== "pending") return;
    try {
      if (flow.native.expiresAt <= Date.now()) throw fail("CLOUD_PLAN_LOGIN_EXPIRED");
      await current(flow.initial.root);
      if ((await load()).revision !== flow.initial.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
      const signal = AbortSignal.any([flow.controller.signal, AbortSignal.timeout(Math.max(1, flow.native.expiresAt - Date.now()))]);
      const result = await poll(flow.native, { signal });
      signal.throwIfAborted();
      if (result.status === "complete") {
        flow.status = "saving";
        flow.inventory = await save(flow.input, result, flow.initial, signal);
        finish(flow, "complete");
      } else {
        if (result.status === "slow_down") flow.intervalMs = Math.min(60000, flow.intervalMs * 2);
        schedule(flow);
      }
    } catch (error) {
      if (!active(flow)) return;
      finish(flow, "failed", /^(?:CLOUD_PLAN_|AUTH_)[A-Z_]+$/.test(error.code || "") ? error.code : "CLOUD_PLAN_NETWORK");
    }
  }
  async function begin(input, revision, scope, signal) {
    if (closed) throw fail("CLOUD_PLAN_UNAVAILABLE");
    if (starting + [...flows.values()].filter(active).length >= 2) throw fail("CLOUD_PLAN_LIMIT");
    starting++;
    try {
      const initial = await load();
      if (initial.revision !== revision || initial.scope !== scope) throw fail("CLOUD_PLAN_STORE_CHANGED");
      await current(initial.root);
      if (typeof input.label !== "string" || !input.label.trim() || input.label.length > 120 || /[\x00-\x1f\x7f]/.test(input.label)) throw fail("CLOUD_PLAN_LABEL");
      if (input.id && !initial.state.accounts.some(row => row.id === input.id && row.kind === "qianwen")) throw fail("CLOUD_PLAN_NOT_FOUND");
      if ([...flows.values()].some(flow => active(flow) && flow.initial.root === initial.root && flow.input.id === input.id)) throw fail("CLOUD_PLAN_BUSY");
      const native = await start({ signal });
      signal?.throwIfAborted(); await current(initial.root);
      if (closed || (await load()).revision !== revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
      const flow = { id: crypto.randomUUID(), initial, input: { id: input.id, label: input.label.trim() }, native, intervalMs: native.intervalMs, controller: new AbortController(), status: "pending" };
      flows.set(flow.id, flow); schedule(flow); return publicFlow(flow);
    } finally { starting--; }
  }
  function find(id, scope) {
    const flow = flows.get(id);
    if (!flow || flow.initial.scope !== scope) throw fail("CLOUD_PLAN_NOT_FOUND");
    return flow;
  }
  async function status(id, scope) {
    const flow = find(id, scope); await current(flow.initial.root);
    if (flow.status === "complete" && (await load()).revision !== flow.inventory.revision) throw fail("CLOUD_PLAN_STORE_CHANGED");
    return publicFlow(flow);
  }
  async function cancel(id, scope) {
    const flow = find(id, scope); await current(flow.initial.root);
    if (flow.status === "saving") throw fail("CLOUD_PLAN_BUSY");
    if (flow.status === "pending") finish(flow, "canceled");
    return publicFlow(flow);
  }
  function cancelAccount(root, id) {
    for (const flow of flows.values()) if (flow.initial.root === root && flow.input.id === id && flow.status === "pending") finish(flow, "canceled");
  }
  async function close() {
    closed = true;
    for (const flow of flows.values()) {
      if (flow.status === "pending") finish(flow, "canceled");
      else if (flow.status === "saving") flow.controller.abort();
    }
    await Promise.allSettled([...flows.values()].map(flow => flow.operation));
  }
  return { begin, status, cancel, cancelAccount, close };
}
module.exports = { createLogin };
