import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { sessions, messages, canonical, preview, ccSessions, ccMessages } from "./fixtures/cli-session-parity.mjs";
const origin = new URL(process.argv[2] || "http://127.0.0.1:5178"), reference = process.argv[3];
const output = process.env.AITOOL_PARITY_OUTPUT;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  for (const width of [1440, 1280, 768, 390]) for (const theme of ["light", "dark"]) for (const locale of ["en", "zh"]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: theme });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({ theme, locale }) => { localStorage.setItem("tokentracker-theme", theme); localStorage.setItem("tokentracker-locale", locale); localStorage.setItem("aitool.cli-sessions.collapsed", "[]"); }, { theme, locale });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin.origin) return route.abort();
      if (url.pathname === "/api/cli-sessions") return route.fulfill({ json: { ok: true, schemaVersion: 2, apps: [{ id: "claude", available: true }] } });
      if (url.pathname === "/api/cli-sessions/list") return route.fulfill({ json: { ok: true, sessions } });
      if (url.pathname === "/api/cli-sessions/stream") return route.fulfill({ contentType: "application/x-ndjson", body: [
        { type: "header", schemaVersion: 2, revision: "fixture-v1", total: preview.messages.length, turns: [], usage: null },
        { type: "messages", start: 0, messages: preview.messages }, { type: "done", revision: "fixture-v1" },
      ].map(chunk => JSON.stringify(chunk)).join("\n") + "\n" });
      if (url.pathname === "/api/cli-sessions/read") return route.fulfill({ json: { ok: true, ...canonical } });
      if (url.pathname === "/api/cli-sessions/search/status") return route.fulfill({ json: { ok: true, enabled: false } });
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/functions/")) return route.fulfill({ json: { ok: true } });
      return route.continue();
    });
    await page.goto(new URL("/cli-sessions", origin).href);
    await page.getByText(sessions[0].title, { exact: true }).waitFor();
    const rowHeight = await page.locator(".cs-session-row").first().evaluate(row => row.getBoundingClientRect().height);
    assert.equal(rowHeight, 56);
    if (output) await page.screenshot({ path: `${output}/aitool-list-${width}-${theme}-${locale}.png` });
    await page.locator("[data-session-key]").first().click();
    await page.locator(".cs-reader-row").first().waitFor();
    const scroll = page.locator(".cs-reader-scroll");
    await scroll.getByRole("heading", { name: "Result" }).waitFor();
    if (output) await page.screenshot({ path: `${output}/aitool-reader-${width}-${theme}-${locale}.png` });
    // Open find with the real keyboard shortcut, then count all occurrences.
    await page.keyboard.press("Control+f");
    const find = page.locator('[role="search"] input'); await find.fill("PARITY_TOKEN");
    await page.getByRole("status").filter({ hasText: /1 \/ 4/ }).waitFor();
    await page.locator('[role="search"] button').nth(1).click();
    await page.getByRole("status").filter({ hasText: /2 \/ 4/ }).waitFor();
    assert.ok(await page.locator("mark[data-active-hit=true]").count());
    assert.equal(await page.locator(".cli-sessions").first().evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
    assert.deepEqual(errors, []);
    await page.close();
    if (reference && width === 1440) {
      const upstream = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: theme });
      const ccErrors = []; upstream.on("pageerror", error => ccErrors.push(error.message));
      await upstream.addInitScript(fixture => { window.__PARITY_FIXTURE__ = fixture; localStorage.setItem("cc-switch.sessionManager.expandedProjects", JSON.stringify(["/work/AITool"])); }, { sessions: ccSessions, messages: ccMessages, theme, locale });
      await upstream.goto(new URL("/session-parity.html", reference).href);
      await upstream.getByRole("button", { name: sessions[0].title, exact: true }).waitFor();
      if (output) await upstream.screenshot({ path: `${output}/cc-switch-list-${width}-${theme}-${locale}.png` });
      await upstream.getByRole("button", { name: sessions[0].title, exact: true }).click();
      await upstream.getByRole("heading", { name: "Result" }).waitFor();
      if (output) await upstream.screenshot({ path: `${output}/cc-switch-reader-${width}-${theme}-${locale}.png` });
      assert.deepEqual(ccErrors, []); await upstream.close();
    }
    console.log(`PASS ${width}px ${theme} ${locale}: 56px rows, stream, four individual matches, no overflow`);
  }
} finally { await browser.close(); }
