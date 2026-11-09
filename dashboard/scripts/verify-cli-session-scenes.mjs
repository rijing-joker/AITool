// Additional synthetic visual/interaction coverage; native histories are never touched.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
const { transcriptBlocks } = createRequire(import.meta.url)("../../src/lib/session-blocks.js");
const origin = new URL(process.argv[2] || "http://127.0.0.1:5178"), output = process.env.AITOOL_PARITY_OUTPUT;
if (output) await mkdir(output, { recursive: true });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9ZkAAAAASUVORK5CYII=", "base64");
const session = { appId: "claude", sessionId: "scene", sourcePath: "/fixture/scene.jsonl", title: "Session scene fixture", projectDir: "/work/AITool", canDelete: true };
const cases = {
  diff: [
    { role: "user", content: "Review the applied changes." },
    { role: "assistant", content: "", toolCalls: [{ id: "edit", name: "Edit", input: { file_path: "/work/AITool/src/file.js", old_string: "const mode = 'old';", new_string: "const mode = 'new';" } }] },
    { role: "tool", content: "Applied", toolResults: [{ toolUseId: "edit", content: "Applied", status: "success", structuredPatch: [{ oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, lines: ["-const mode = 'old';", "+const mode = 'new';"] }] }] },
    { role: "assistant", content: "The change is applied." },
  ],
  image: [{ role: "user", content: "Inspect this screenshot.", images: [{ mediaType: "image/png", dataUrl: `data:image/png;base64,${png.toString("base64")}` }] }, { role: "assistant", content: "A synthetic image." }],
  error: [],
  delete: [{ role: "user", content: "A synthetic deletion target." }],
};
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  for (const width of [1440, 390]) for (const theme of ["light", "dark"]) for (const [scene, messages] of Object.entries(cases)) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: theme });
    const errors = [], requests = []; page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({ theme }) => { localStorage.setItem("tokentracker-theme", theme); localStorage.setItem("tokentracker-locale", "en"); localStorage.setItem("aitool.cli-sessions.collapsed", "[]"); }, { theme });
    const full = { revision: "scene-v1", messages, usage: null }, preview = transcriptBlocks(full, true);
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin.origin) return route.abort();
      if (url.pathname === "/api/local-auth") return route.fulfill({ json: { token: "synthetic-scene-token" } });
      if (url.pathname === "/api/cli-sessions") return route.fulfill({ json: { ok: true, schemaVersion: 2, apps: [{ id: "claude", available: true }] } });
      if (url.pathname === "/api/cli-sessions/list") return route.fulfill({ json: { ok: true, sessions: [session] } });
      if (url.pathname === "/api/cli-sessions/stream") {
        if (scene === "error") return route.fulfill({ status: 400, json: { ok: false, error: "Synthetic read error" } });
        return route.fulfill({ contentType: "application/x-ndjson", body: [{ type: "header", schemaVersion: 2, revision: full.revision, total: messages.length, turns: [] }, { type: "messages", start: 0, messages: preview.messages }, { type: "done", revision: full.revision }].map(chunk => JSON.stringify(chunk)).join("\n") + "\n" });
      }
      if (url.pathname === "/api/cli-sessions/read") return route.fulfill({ status: scene === "error" ? 400 : 200, json: scene === "error" ? { ok: false, error: "Synthetic read error" } : { ok: true, ...transcriptBlocks(full) } });
      if (url.pathname === "/api/cli-sessions/image") return route.fulfill({ body: png, contentType: "image/png" });
      if (url.pathname === "/api/cli-sessions/delete-preview") { requests.push("preview"); return route.fulfill({ json: { ok: true, outcomes: [{ app: "claude", sessionId: session.sessionId, sourcePath: session.sourcePath, title: session.title, revision: full.revision, ok: true }] } }); }
      if (url.pathname === "/api/cli-sessions/delete") { requests.push("delete"); return route.fulfill({ json: { ok: true, outcomes: [] } }); }
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/functions/")) return route.fulfill({ json: { ok: true, enabled: false } });
      return route.continue();
    });
    await page.goto(new URL("/cli-sessions", origin).href);
    await page.locator("[data-session-key]").first().waitFor();
    if (scene === "delete") {
      await page.locator(".cs-session-row").hover();
      await page.locator(".cs-session-row button[aria-haspopup=menu]").click();
      await page.getByRole("menuitem", { name: "Delete…", exact: true }).click();
      await page.locator(".cs-dialog .cs-danger:not(:disabled)").waitFor();
      assert.deepEqual(requests, ["preview"], "confirmation never executes a deletion by itself");
    } else {
      await page.locator("[data-session-key]").first().click();
      if (scene === "diff") {
        await page.getByRole("button", { name: "Changes", exact: true }).click();
        await page.getByText("Update", { exact: true }).click();
        await page.locator("pre").filter({ hasText: "+const mode = 'new';" }).waitFor();
      } else if (scene === "image") {
        await page.getByRole("button", { name: "Preview image", exact: true }).click();
        await page.getByRole("button", { name: "Actual size", exact: true }).click();
        await page.getByRole("button", { name: "Fit to window", exact: true }).waitFor();
      } else await page.getByRole("alert").waitFor();
    }
    if (output) await page.screenshot({ path: `${output}/aitool-${scene}-${width}-${theme}.png` });
    assert.deepEqual(errors, []);
    await page.close(); console.log(`PASS ${scene} ${width}px ${theme}`);
  }
} finally { await browser.close(); }
