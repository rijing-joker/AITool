"use strict";

// MLX-LM keeps no token history. TokenTracker drops a tiny Python module plus
// a .pth line into each Python environment that has mlx_lm installed; it wraps
// mlx_lm's generation entry points and appends model + token counts (never
// prompts or outputs) to mlx-usage.jsonl, parsed by sync as source "mlx".

const fs = require("node:fs");
const path = require("node:path");
const { ensureDir, withFileLock, writeFileAtomic } = require("./fs");

const HOOK_MODULE = "tokentracker_mlx_hook.py";
const HOOK_PTH = "tokentracker_mlx_hook.pth";
const LEDGER_FILE = "mlx-usage.jsonl";

function resolveMlxLedgerPath(trackerDir) {
  return path.join(trackerDir, LEDGER_FILE);
}

// Same ledger line shape as the Ollama proxy (see parseUsageLedgerIncremental).
const HOOK_SOURCE = String.raw`# Installed by AiTool. Remove with "aitool mlx-hook remove" or delete this
# file and tokentracker_mlx_hook.pth.
# Records model id + token counts only, never prompts or outputs.
import importlib.abc
import json
import os
import re
import sys
import time
import uuid
import stat

_LEDGER = os.environ.get("TOKENTRACKER_MLX_LEDGER") or __AITOOL_MLX_LEDGER_PATH__
_names = {}
# Set once mlx_lm.server actually serves (run/main), not when it is merely
# imported: only then do its responses own the recording.
_server_running = False


def _clean(name):
    name = str(name or "").rstrip("/\\")
    # A Hugging Face repo id is "org/name"; anything else with separators is a
    # local path (POSIX or Windows), reduced to its folder name so no user path
    # is stored. An HF cache snapshot keeps its repo id.
    is_path = (os.path.isabs(name) or name.startswith(("~", ".", "/")) or "\\" in name
               or re.match(r"^[A-Za-z]:", name) is not None or name.count("/") > 1)
    if is_path:
        parts = [part for part in re.split(r"[\\/]+", name) if part]
        for part in parts:
            if part.startswith("models--"):
                return part[len("models--"):].replace("--", "/")
        return parts[-1] if parts else ""
    return name


def _record(model, prompt, completion, endpoint):
    try:
        prompt, completion = int(prompt or 0), int(completion or 0)
        model = "".join(ch for ch in _clean(model) if ord(ch) >= 32 and ord(ch) != 127)[:200]
        if not model or min(prompt, completion) < 0 or prompt + completion <= 0:
            return
        now = time.time()
        at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now)) + ".%03dZ" % int((now % 1) * 1000)
        line = json.dumps({"id": str(uuid.uuid4()), "at": at, "model": model, "input_tokens": prompt,
                           "output_tokens": completion, "endpoint": endpoint})
        os.makedirs(os.path.dirname(_LEDGER), exist_ok=True)
        fd = os.open(_LEDGER, os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
        try:
            if stat.S_ISREG(os.fstat(fd).st_mode):
                os.write(fd, (line + "\n").encode("utf-8"))
        finally:
            os.close(fd)
    except Exception:
        pass


def _patch_utils(mod):
    orig = mod.load

    def load(path_or_hf_repo, *args, **kwargs):
        result = orig(path_or_hf_repo, *args, **kwargs)
        try:
            _names[id(result[0])] = _clean(path_or_hf_repo)
        except Exception:
            pass
        return result

    mod.load = load


def _patch_generate(mod):
    orig = mod.stream_generate

    def stream_generate(model, tokenizer, prompt, *args, **kwargs):
        last = None
        try:
            for response in orig(model, tokenizer, prompt, *args, **kwargs):
                last = response
                yield response
        finally:
            # The server records from its responses instead (no double count).
            if last is not None and not _server_running:
                _record(_names.get(id(model)) or "mlx-model",
                        getattr(last, "prompt_tokens", 0),
                        getattr(last, "generation_tokens", 0), "stream_generate")

    mod.stream_generate = stream_generate


def _patch_server(mod):
    handler = mod.APIHandler

    def _owned(fn):
        def wrapper(*args, **kwargs):
            global _server_running
            _server_running = True
            return fn(*args, **kwargs)
        return wrapper

    for entry in ("run", "main"):
        if callable(getattr(mod, entry, None)):
            setattr(mod, entry, _owned(getattr(mod, entry)))

    def model_name(self):
        name = getattr(self, "requested_model", None)
        if not name or name == "default_model":
            provider = getattr(getattr(self, "response_generator", None), "model_provider", None)
            key = getattr(provider, "model_key", None)
            name = key[0] if key else getattr(getattr(provider, "cli_args", None), "model", None)
        return _clean(name) or "mlx-model"

    orig_completion = handler.handle_completion

    def handle_completion(self, *args, **kwargs):
        self._aitool_usage_saved = False
        # Streams only report usage when asked; ask so they can be counted.
        if getattr(self, "stream", False) and getattr(self, "stream_options", None) is None:
            self.stream_options = {"include_usage": True}
        return orig_completion(self, *args, **kwargs)

    orig_response = handler.generate_response

    def record_once(self, prompt, completion):
        if prompt is not None and completion is not None and not getattr(self, "_aitool_usage_saved", False):
            self._aitool_usage_saved = True
            _record(model_name(self), prompt, completion, "server")

    def generate_response(self, text, finish_reason, prompt_token_count=None,
                          completion_token_count=None, *args, **kwargs):
        if not getattr(self, "stream", False):
            record_once(self, prompt_token_count, completion_token_count)
        return orig_response(self, text, finish_reason, prompt_token_count,
                             completion_token_count, *args, **kwargs)

    orig_usage = handler.completion_usage_response

    def completion_usage_response(self, prompt_token_count=None,
                                  completion_token_count=None, *args, **kwargs):
        record_once(self, prompt_token_count, completion_token_count)
        return orig_usage(self, prompt_token_count, completion_token_count, *args, **kwargs)

    handler.handle_completion = handle_completion
    handler.generate_response = generate_response
    handler.completion_usage_response = completion_usage_response


_PATCHES = {
    "mlx_lm.utils": _patch_utils,
    "mlx_lm.generate": _patch_generate,
    "mlx_lm.server": _patch_server,
}


class _Finder(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path, target=None):
        patch = _PATCHES.get(name)
        if patch is None:
            return None
        for finder in sys.meta_path:
            if finder is self or not hasattr(finder, "find_spec"):
                continue
            spec = finder.find_spec(name, path, target)
            if spec is not None:
                break
        else:
            return None
        loader = spec.loader
        orig_exec = getattr(loader, "exec_module", None)
        if orig_exec is None:
            return spec

        def exec_module(module):
            orig_exec(module)
            try:
                patch(module)
            except Exception:
                pass

        loader.exec_module = exec_module
        return spec


if not any(isinstance(f, _Finder) for f in sys.meta_path):
    sys.meta_path.insert(0, _Finder())
`;

const INSTALLS_FILE = "mlx-hook-installs.json";
const HOOK_PTH_SOURCE = "import tokentracker_mlx_hook\n";
const sourceFor = trackerDir => HOOK_SOURCE.replace("__AITOOL_MLX_LEDGER_PATH__", () => JSON.stringify(resolveMlxLedgerPath(trackerDir)));

function readRecordedMlxHooks(trackerDir) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(trackerDir, INSTALLS_FILE), "utf8"));
    return Array.isArray(list) ? list.filter((p) => typeof p === "string") : [];
  } catch (_e) {
    return [];
  }
}

function readHook(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 65536) throw new Error("The MLX hook path is occupied by another file");
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function changeMlxHook(trackerDir, directory, install) {
  if (!directory) throw new Error("Specify the MLX-LM environment's site-packages directory");
  const sitePackages = fs.realpathSync(path.resolve(directory));
  if (!fs.statSync(sitePackages).isDirectory() || install && !fs.existsSync(path.join(sitePackages, "mlx_lm", "__init__.py"))) {
    throw new Error("Select a site-packages directory where MLX-LM is installed");
  }
  const module = path.join(sitePackages, HOOK_MODULE), pth = path.join(sitePackages, HOOK_PTH);
  const source = sourceFor(trackerDir);
  await ensureDir(trackerDir);
  return withFileLock(module, async () => {
    const before = readHook(module), beforePth = readHook(pth);
    if (before !== null && before !== source || beforePth !== null && beforePth !== HOOK_PTH_SOURCE) {
      throw new Error("An existing MLX hook differs from the AiTool-managed files");
    }
    if (install) {
      if (before === null) await writeFileAtomic(module, source, { mode: 0o600 });
      try { if (beforePth === null) await writeFileAtomic(pth, HOOK_PTH_SOURCE, { mode: 0o600 }); }
      catch (error) {
        if (before === null && readHook(module) === source) fs.rmSync(module, { force: true });
        throw error;
      }
    } else {
      if (beforePth !== null && readHook(pth) === beforePth) fs.rmSync(pth);
      if (before !== null && readHook(module) === before) fs.rmSync(module);
    }
    const registry = path.join(trackerDir, INSTALLS_FILE);
    try {
      await withFileLock(registry, async () => {
        const entries = readRecordedMlxHooks(trackerDir).filter(value => value !== sitePackages);
        if (install) entries.push(sitePackages);
        await writeFileAtomic(registry, JSON.stringify(entries, null, 2) + "\n", { mode: 0o600 });
      });
    } catch (error) {
      if (install && beforePth === null && readHook(pth) === HOOK_PTH_SOURCE) fs.rmSync(pth);
      if (install && before === null && readHook(module) === source) fs.rmSync(module);
      throw error;
    }
    return sitePackages;
  });
}

module.exports = { readRecordedMlxHooks, changeMlxHook, resolveMlxLedgerPath };
