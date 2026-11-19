// Evaluate argument helpers from pinned upstream sources and the installed
// Gemini loader. Sources are read from explicit paths, never vendored or run
// as a CLI. Gemini discovery is restricted to one temporary fixture root.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { stripTypeScriptTypes, createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
const [piFile, openCodeFile, geminiFile] = process.argv.slice(2);
for (const file of [piFile, openCodeFile, geminiFile]) assert.ok(file && path.isAbsolute(file), 'Pass absolute Pi, OpenCode and installed Gemini loader paths');
const pi = await fs.readFile(piFile, 'utf8'), openCode = await fs.readFile(openCodeFile, 'utf8');
function declaration(source, name) {
  const start = source.indexOf('function ' + name + '('); assert.ok(start >= 0, name);
  const end = source.indexOf('\n}\n', start); assert.ok(end > start, name);
  return stripTypeScriptTypes(source.slice(start, end + 2));
}
const piContext = vm.createContext({}); vm.runInContext(declaration(pi, 'substituteArgs'), piContext, { timeout: 1000 });
assert.equal(piContext.substituteArgs('$1 / $2 / $0 / \\$1 / ${2:-fallback} / ${@:2:1}', ['first']), 'first /  /  / \\first / fallback / ');
assert.equal(piContext.substituteArgs('${ARGUMENTS:-fallback} ${@:-all} $@', []), 'fallback all ');
const openContext = vm.createContext({});
const constants = ['argsRegex', 'placeholderRegex', 'quoteTrimRegex'].map(name => { const match = openCode.match(new RegExp('^const ' + name + ' = .+$', 'm')); assert.ok(match, name); return match[0]; }).join('\n');
vm.runInContext(constants + '\n' + declaration(openCode, 'parseArguments') + '\n' + declaration(openCode, 'evaluateArguments'), openContext, { timeout: 1000 });
assert.equal(openContext.evaluateArguments('$1 / $2', 'one two three'), 'one / two three');
assert.equal(openContext.evaluateArguments('No placeholder', 'one two'), 'No placeholder\n\none two');
const { FileCommandLoader } = await import(pathToFileURL(geminiFile));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'aitool-native-command-contract-'));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), require = createRequire(path.join(root, 'package.json')), adapters = require(path.join(root, 'src/lib/provider-switch/command-adapters'));
try {
  const file = path.join(temporary, 'team', 'review.toml'); await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, adapters.render({ name: 'team/review', description: 'Fixture review', prompt: 'Read $ARGUMENTS', apps: [] }, 'gemini'));
  const loader = new FileCommandLoader({ getFolderTrust: () => false, isTrustedFolder: () => true, getProjectRoot: () => temporary });
  loader.getCommandDirectories = () => [{ path: temporary }];
  const loaded = await loader.loadCommands(new AbortController().signal); assert.equal(loaded.length, 1); assert.equal(loaded[0].name, 'team:review'); assert.equal(loaded[0].description, 'Fixture review');
  const hashes = {}; for (const file of [piFile, openCodeFile, geminiFile]) hashes[file] = crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
  console.log(JSON.stringify({ assertions: 7, piCommit: '96667f342a8da98ec7969caee7f920ace104436f', openCodeCommit: '44b6938b2ad2895bdd89d5d5cf753fb01ca8e3dd', hashes, evidence: 'pinned native argument helpers and installed Gemini recursive loader; no CLI execution, shell commands, inference or real directories' }, null, 2));
} finally { await fs.rm(temporary, { recursive: true, force: true }); }
