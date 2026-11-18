// Built dashboard and real provider API; all credentials/inference are fixtures.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "dashboard/package.json"));
const { chromium } = require("playwright");
const originalHome = os.homedir(), home = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-gemini-ui-"));
os.homedir = () => home;
const { handleProviderSwitchApiRequest } = require(path.join(root, "src/lib/provider-switch/api"));
require(path.join(root, "src/lib/provider-switch/catalog")).setCodexOfficialModelsForTests([]);
const store = require(path.join(root, "src/lib/provider-switch/store"));
const out = path.join(root, ".impeccable/review/20261118/gemini");
await fs.mkdir(out, { recursive: true });
let mode = "error", nativeCalls = 0;
const captures = [], errors = [];
const json = (res, value, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost"), p = url.pathname;
  try {
    if (p === "/fixture/v1beta/models") {
      nativeCalls++;
      assert.equal(req.headers["x-goog-api-key"], "fixture-key");
      assert.equal(req.headers.authorization, undefined);
      if (mode === "error") return json(res, { error: { details: [{ reason: "API_KEY_INVALID" }] } }, 400);
      await new Promise(resolve => setTimeout(resolve, 800));
      return json(res, { models: [{ name: "models/gemini-fixture-a" }, { name: "models/gemini-fixture-b" }, ...Array.from({ length: 518 }, (_, i) => ({ name: `models/gemini-fixture-long-model-name-for-search-${i}` }))] });
    }
    if (p.startsWith("/_vercel/")) { res.writeHead(200, { "content-type": "text/javascript" }); res.end("/* synthetic */"); return; }
    if (p === "/api/local-auth") return json(res, { token: "synthetic-auth" });
    if (p.startsWith("/api/provider-switch/")) {
      if (await handleProviderSwitchApiRequest(req, res, url, { isAuthorizedLocalMutation: () => true })) return;
    }
    if (p === "/api/proxy/pricing") return json(res, { ok: true, models: {} });
    if (p.startsWith("/api/")) return json(res, { ok: true, providers: [], records: [], keys: [], tags: [], results: [], initialization: { phase: "ready" } });
    if (p.startsWith("/functions/")) return json(res, { ok: true, data: [], rows: [], total_tokens: 0, total_cost_usd: 0 });
    const dist = path.join(root, "dashboard/dist"), file = path.resolve(dist, "." + p);
    if (!file.startsWith(dist + path.sep)) return json(res, { error: "Forbidden" }, 403);
    const stat = await fs.stat(file).catch(() => null), target = stat?.isFile() ? file : path.join(dist, "index.html");
    const type = target.endsWith(".js") ? "text/javascript" : target.endsWith(".css") ? "text/css" : target.endsWith(".svg") ? "image/svg+xml" : "text/html";
    res.writeHead(200, { "content-type": type }); res.end(await fs.readFile(target));
  } catch (error) { if (!res.destroyed) json(res, { ok: false, error: error.message }, 400); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const cache = path.join(originalHome, ".cache/ms-playwright");
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(cache)).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(cache, name, "chrome-headless-shell-linux64/chrome-headless-shell"))[0];
const browser = await chromium.launch({ headless: true, executablePath });
const dictionaries = Object.fromEntries(await Promise.all(["zh", "zh-TW"].map(async locale => [locale, {
  ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/core.json`))),
  ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`))),
}])));
try {
  for (const locale of ["zh", "zh-TW"]) for (const theme of ["light", "dark"]) for (const width of [1440, 390]) {
    await fs.rm(home, { recursive: true, force: true }); await fs.mkdir(home);
    await fs.mkdir(path.join(home, ".gemini"));
    await fs.writeFile(path.join(home, ".gemini/.env"), `GEMINI_API_KEY=fixture-key\nGOOGLE_GEMINI_BASE_URL=${base}/fixture/v1\nGEMINI_MODEL=gemini-fixture-a\n`, { mode: 0o600 });
    await store.createProvider("gemini", { name: "Synthetic Gemini native discovery", category: "custom", settingsConfig: { env: { GEMINI_API_KEY: "fixture-key", GOOGLE_GEMINI_BASE_URL: base + "/fixture/v1", GEMINI_MODEL: "gemini-fixture-a" } } });
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: "reduce" });
    await context.addInitScript(({ locale, theme }) => { localStorage.setItem("tokentracker-locale", locale); localStorage.setItem("tokentracker-theme", theme); }, { locale, theme });
    await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
    const t = key => { assert.ok(dictionaries[locale][key], key); return dictionaries[locale][key]; };
    const capture = async (name, locator) => {
      await locator.scrollIntoViewIfNeeded();
      await page.evaluate(() => document.scrollingElement.scrollTo(0, 0));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const file = path.join(out, `${name}-${locale}-${theme}-${width}.png`);
      await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
      captures.push({ name, locale, theme, width, file });
    };
    await page.goto(base + "/provider-switch");
    await page.getByRole("tab", { name: t("pswitch.tab.gemini"), exact: true }).click();
    await page.getByRole("button", { name: t("pswitch.action.edit"), exact: true }).first().click();
    const fetchButton = page.getByRole("button", { name: t("pswitch.models.fetch"), exact: true }).first();
    await fetchButton.waitFor();
    const fetchBox = await fetchButton.boundingBox();
    assert.ok(fetchBox.width >= 40 && fetchBox.height >= 40);
    mode = "error";
    await fetchButton.click();
    const error = page.getByRole("alert").filter({ hasText: t("pswitch.models.credentials_invalid") });
    await error.waitFor();
    assert.equal(await page.getByLabel(t("pswitch.field.api_key"), { exact: true }).inputValue(), "fixture-key");
    await capture("credential-error", error);
    mode = "success";
    await fetchButton.click();
    await capture("loading", page.getByLabel(t("pswitch.models.fetching"), { exact: true }).first());
    const dropdown = page.getByRole("button", { name: t("pswitch.models.dropdown_aria"), exact: true }).first();
    await dropdown.waitFor(); await dropdown.click();
    const model = page.getByText("gemini-fixture-b", { exact: true }).first();
    await model.waitFor(); await capture("model-list", model);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: t("pswitch.provider.dialog.edit_title"), exact: true }).waitFor();
    await context.close();
  }
  assert.equal(captures.length, 24);
  assert.equal(errors.length, 0, JSON.stringify(errors));
  await fs.writeFile(path.join(out, "results.json"), JSON.stringify({ captures, errors, nativeCalls, synthetic: true }, null, 2));
  console.log(JSON.stringify({ captures: captures.length, nativeCalls, output: out }));
} finally {
  await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  os.homedir = () => originalHome; await fs.rm(home, { recursive: true, force: true });
}
