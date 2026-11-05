"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const { execFileSync } = require("node:child_process"), YAML = require("yaml");
const paths = require("../src/lib/proxy/paths"), management = require("../src/lib/proxy/management");
const plugins = require("../src/lib/proxy/local-plugins");

test("local plugin installs remain discoverable from a different core working directory", { skip: !["linux", "darwin", "win32"].includes(process.platform) }, async t => {
  for (const kind of ["default", "relative", "absolute"]) await t.test(kind, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "aitool-plugin-path-"));
    const originalRoot = paths.proxyRoot;
    paths.proxyRoot = path.join(root, "proxy");
    t.after(async () => { paths.proxyRoot = originalRoot; await fs.rm(root, { recursive: true, force: true }); });
    const configuredDir = kind === "default" ? undefined : kind === "relative" ? "custom/plugins" : path.join(paths.proxyRoot, "custom");
    let config = { plugins: { ...(configuredDir ? { dir: configuredDir } : {}), enabled: false } }, revision = '"initial"';
    t.mock.method(management, "request", async (method, route, options) => {
      if (method === "PUT") {
        assert.equal(options.ifMatch, revision);
        config = YAML.parse(options.body); revision = '"installed"';
      }
      return { ok: true, etag: revision, data: route.endsWith("config.yaml") ? YAML.stringify(config) : { plugins: [] } };
    });
    const extension = { linux: ".so", darwin: ".dylib", win32: ".dll" }[process.platform];
    // An inert header is sufficient: installation must leave this library disabled.
    const bytes = Buffer.alloc(64);
    bytes.write("7f454c46", "hex"); bytes[4] = 2; bytes.writeUInt16LE(process.arch === "arm64" ? 183 : 62, 18);
    const file = path.join(root, "fixture" + extension);
    await fs.writeFile(file, bytes);
    const installed = await plugins.install({ file, etag: revision });
    assert.equal(config.plugins.enabled, false);
    assert.deepEqual(installed.configs.fixture, { enabled: false });
    const platformDirectory = path.join(process.platform === "win32" ? "windows" : process.platform, process.arch === "x64" ? "amd64" : process.arch);
    const launchDirectory = path.join(root, "another-working-directory");
    await fs.mkdir(launchDirectory);
    const discovered = JSON.parse(execFileSync(process.execPath, ["-e", 'console.log(JSON.stringify(require("node:fs").readdirSync(require("node:path").resolve(process.argv[1], process.argv[2]))))', config.plugins.dir, platformDirectory], { cwd: launchDirectory, encoding: "utf8" }));
    assert.deepEqual(discovered, ["fixture" + extension]);
    assert.deepEqual(await fs.readFile(path.join(config.plugins.dir, platformDirectory, "fixture" + extension)), bytes);
    await assert.rejects(plugins.install({ file, etag: '"initial"' }), /CONFLICT/);
    await assert.rejects(plugins.install({ file, etag: installed.etag }), /already installed/);
  });
});
