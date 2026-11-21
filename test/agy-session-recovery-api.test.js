"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const api = require("../src/lib/cli-sessions-api"), native = require("../src/lib/agy-session-delete"), operations = require("../src/lib/session-operations");

test("recovery inventory and restore require local authentication and never cache private results", async () => {
  const originalList = native.recoveryList, originalRestore = operations.restoreAgySession;
  let reads = 0, writes = 0, parsed = 0;
  native.recoveryList = async () => { reads++; return { records: [{ app: "agy", sessionId: "fixture-id", recoveryRevision: "fresh" }] }; };
  operations.restoreAgySession = async body => { writes++; assert.equal(body.recoveryRevision, "fresh"); return { restored: true }; };
  try {
    async function request(route, method, authorized) {
      const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; } };
      const ctx = {
        isAuthorizedLocalMutation: () => authorized,
        readJsonBody: async () => { parsed++; return { app: "agy", sessionId: "fixture-id", sourcePath: "/fixture/native", recoveryId: "fixture-journal", recoveryRevision: "fresh" }; },
        json(res, body, status = 200) { res.body = body; res.status = status; },
      };
      assert.equal(await api.handle({ method }, response, new URL("http://127.0.0.1/api/cli-sessions/" + route), ctx), true);
      assert.equal(response.headers["Cache-Control"], "no-store");
      return response;
    }
    assert.equal((await request("recovery", "GET", false)).status, 401);
    assert.equal((await request("recover", "POST", false)).status, 401);
    assert.equal(reads + writes + parsed, 0);
    assert.equal((await request("recovery", "GET", true)).body.records.length, 1);
    assert.equal(reads, 1); assert.equal(parsed, 0);
    assert.equal((await request("recover", "POST", true)).body.restored, true);
    assert.equal(writes, 1); assert.equal(parsed, 1);
  } finally { native.recoveryList = originalList; operations.restoreAgySession = originalRestore; }
});
