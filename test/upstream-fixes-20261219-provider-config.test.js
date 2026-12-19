"use strict";

// Upstream-derived provider-config fixes reviewed 2026-12-19. Each test names
// the upstream commit whose rule it ports.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { test, beforeEach, afterEach } = require("node:test");

const discovery = require("../src/lib/provider-switch/model-discovery");

// A new-api style relay lists image, video, embedding and rerank models beside
// its chat models and tags every one with supported_endpoint_types.
const relayData = () => [
  { id: "deepseek-flash", supported_endpoint_types: ["openai"] },
  { id: "gemini-nano-banana-2.1", supported_endpoint_types: ["image-generation", "gemini", "openai"] },
  { id: "dreamina-seedance-2-5-260628", supported_endpoint_types: ["openai-video"] },
  { id: "text-embedding-3-small", supported_endpoint_types: ["embeddings"] },
  { id: "jina-reranker-v2", supported_endpoint_types: ["jina-rerank"] },
  { id: "claude-sonnet", supported_endpoint_types: ["anthropic", "openai"] },
  { id: "plain-model" },
  { id: "empty-types", supported_endpoint_types: [] },
  { id: "odd-shape", supported_endpoint_types: "image-generation" },
  { id: "non-chat-secondary", supported_endpoint_types: ["openai", "image-generation"] },
];
const chatModelIds = ["deepseek-flash", "claude-sonnet", "plain-model", "empty-types", "odd-shape", "non-chat-secondary"];

// cc-switch 9f6bd577: drop a data[] entry only when the first supported
// endpoint type is image, video, embeddings or rerank; anything else is kept.
test("model discovery drops non-chat models only when supported_endpoint_types names one", () => {
  const payload = { object: "list", data: relayData() };
  const kept = discovery.withoutNonChatModels(payload);
  assert.deepEqual(kept.data.map(model => model.id), chatModelIds);
  assert.equal(kept.object, "list");
  assert.equal(payload.data.length, 10, "the relay payload is not mutated");

  // Only the primary type decides, and only an OpenAI-style data list is filtered.
  for (const other of [null, { models: [{ name: "models/gemini" }] }, relayData(), { data: "image-generation" }, { data: null }]) {
    assert.equal(discovery.withoutNonChatModels(other), other);
  }
});

let tmpHome, prevHome, prevUserProfile, realFetch;

beforeEach(() => {
  tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "aitool-upstream-fixes-home-"));
  prevHome = process.env.HOME;
  prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = tmpHome;
  process.env.USERPROFILE = tmpHome;
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (prevHome === undefined) delete process.env.HOME;
  else process.env.HOME = prevHome;
  if (prevUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = prevUserProfile;
  fs.rmSync(tmpHome, { recursive: true, force: true });
});

async function fetchModels(body) {
  const { handleProviderSwitchApiRequest } = require("../src/lib/provider-switch/api");
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method = "POST";
  req.url = "/api/provider-switch/fetch-models";
  req.headers = { host: "localhost" };
  const res = { statusCode: null, body: null, writeHead(status) { this.statusCode = status; }, end(payload) { this.body = payload; } };
  await handleProviderSwitchApiRequest(req, res, new URL("http://localhost/api/provider-switch/fetch-models"), { isAuthorizedLocalMutation: () => true });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

// cc-switch 9f6bd577: the fetched list feeds the model picker, where an image
// model chosen as the chat model fails every message.
test("fetch-models leaves image, video, embedding and rerank models out of the discovered list", async () => {
  const requested = [];
  globalThis.fetch = async (url, options) => {
    requested.push({ url: String(url), auth: options?.headers?.Authorization });
    return new Response(JSON.stringify({ data: relayData() }), { status: 200, headers: { "content-type": "application/json" } });
  };

  const result = await fetchModels({ app: "claude", baseUrl: "https://relay.example.com", apiKey: "fixture-key" });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.models, chatModelIds);
  assert.deepEqual(requested, [{ url: "https://relay.example.com/v1/models", auth: "Bearer fixture-key" }]);
});

test("fetch-models keeps every model of a relay that does not tag endpoint types", async () => {
  const untagged = [{ id: "nano-banana" }, { id: "deepseek-flash", owned_by: "deepseek" }];
  globalThis.fetch = async () => new Response(JSON.stringify({ data: untagged }), { status: 200, headers: { "content-type": "application/json" } });

  const result = await fetchModels({ app: "codex", baseUrl: "https://plain.example.com", apiKey: "fixture-key" });

  assert.deepEqual(result.body.models, ["nano-banana", "deepseek-flash"]);
});
