"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const commands = require("../src/lib/provider-switch/commands"), { createDistribution } = require("../src/lib/provider-switch/command-distribution"), api = require("../src/lib/provider-switch/command-api"), env = require("../src/lib/provider-switch/config-environments");
test("actual local command API authenticates reads, retains revision conflicts and does no native work on a library save", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-command-api-")); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const roots = { claude: path.join(root, "native-claude") }; await fs.mkdir(roots.claude);
  const service = commands.createService({ root: path.join(root, "library") }), distribution = createDistribution(service);
  const server = http.createServer((req,res) => env.run(roots, () => api.handle(req,res,new URL(req.url,"http://localhost"), { isAuthorizedLocalMutation: request => request.headers["x-tokentracker-local-auth"] === "private-local-token" }, { service, distribution })));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}/api/provider-switch/commands`;
  const request = async (route, method = "GET", body, auth = true) => {
    const response = await fetch(origin+route,{ method, headers: { ...(auth ? { "x-tokentracker-local-auth": "private-local-token" } : {}), ...(body ? { "content-type":"application/json" } : {}) }, ...(body ? { body:JSON.stringify(body) } : {}) });
    return { status:response.status, data:await response.json(), cache:response.headers.get("cache-control") };
  };
  assert.equal((await request("","GET",undefined,false)).status,403);
  const initial = await request(""); assert.equal(initial.cache,"no-store"); assert.deepEqual(initial.data.commands,[]);
  const body = { row:{name:"native/review",description:"Review",prompt:"PRIVATE_COMMAND_BODY $1"},revision:initial.data.revision,scope:initial.data.scope };
  assert.equal((await request("","POST",{...body,scope:"other-environment"})).data.error,"COMMAND_SCOPE_CHANGED");
  const saved = await request("","POST",body); assert.equal(saved.status,200); assert.deepEqual(saved.data.row.apps,[]);
  assert.equal((await request("","POST",body)).status,409); const inventory = await request(""); assert.doesNotMatch(JSON.stringify(inventory),/PRIVATE_COMMAND_BODY/);
  assert.equal((await request("/"+saved.data.row.id)).data.row.prompt,"PRIVATE_COMMAND_BODY $1"); await assert.rejects(fs.stat(path.join(roots.claude,"commands")),{code:"ENOENT"});
  const preview = await request("/distribution/preview","POST",{ id:saved.data.row.id,apps:["claude"],revision:inventory.data.revision,scope:inventory.data.scope }); assert.equal(preview.status,200);
  assert.match(preview.data.changes[0].next,/\$ARGUMENTS\[0\]/); const applied = await request("/distribution/apply","POST",{id:preview.data.id,revision:preview.data.revision}); assert.equal(applied.data.status,"completed");
  const recover = await request("/recovery/preview","POST",{id:applied.data.recoveryId}); const restored = await request("/recovery/apply","POST",{id:applied.data.recoveryId,revision:recover.data.revision}); assert.equal(restored.data.status,"restored");
  assert.equal((await request("","POST",{row:body.row})).status,428); assert.equal((await request("/discover","POST",{apps:["codex"]})).data.error,"COMMAND_NATIVE_UNSUPPORTED");
});
