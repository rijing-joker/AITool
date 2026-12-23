import { resolveOpenCodeProvider } from "../lib/opencode-provider.js";
import { ClaudeAccountSelect } from "./provider-claude-accounts";
import { AgyAccountSelect } from "./provider-agy-accounts";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, ExternalLink, Eye, EyeOff, Wand2, X } from "lucide-react";
import JSON5 from "json5";
import { parse as tomlParse, stringify as tomlStringify } from "smol-toml";
import { parse as yamlParse, stringify as yamlStringify } from "yaml";
import { copy } from "../lib/copy";
import { providerSwitchApi } from "../lib/provider-switch-api";
import { Button, ConfirmModal } from "../ui/components";
import { ModalFrame } from "../ui/components/ModalFrame";
import { showToast } from "../ui/components/Toast";
import { withClaudeRestartNotice } from "../lib/claude-provider-notice";
import { EndpointSpeedTestDialog } from "./provider-speed-test";
import { ProviderIconPicker, iconComponentFor } from "./provider-icon-picker";
import { CodexSubagentFields } from "./provider-codex-subagents";
import { CodexCatalogEditor } from "./provider-codex-catalog";
import { CodexCatalogOptions } from "./provider-codex-catalog-options";
import { ModelDropdown, ModelInputAction } from "./provider-model-dropdown";
import { BalanceGroupEditor } from "./provider-balance-groups";
import { withClaudeGatewayDefaults } from "./provider-claude-gateway-defaults";
import { mergePresetMeta, prefillProviderMeta, claudeApiKeyName as resolveClaudeApiKeyName } from "./provider-preset-meta";

// Additive apps (cc-switch's additive mode, backed by
// src/lib/provider-switch/additive.js): the provider owns one keyed entry in
// the tool's native config plus (where the tool has one) a default-model
// pointer. The config editor shows the whole native file — JSON for
// opencode/openclaw/pi, YAML for MiniMax Code/Hermes, TOML for Grok Build.
// Preset form-field paths address that document with `$slot` standing for
// the entry key (see resolveAdditivePath). The pointer kinds differ: most
// apps store "<key>/<modelId>" refs, Hermes writes model.default (model id)
// alongside model.provider (the slot key), and Grok Build's models.default
// points at the table name itself.
const QODER_APPS = ["qoder", "qoder-cn"];
const ADDITIVE_APPS = ["opencode", "openclaw", "mcode", "hermes", "pi", "grokbuild", "omp", "dsh", ...QODER_APPS];
const ADDITIVE_CONFIG_FORMAT = { omp: "yaml", dsh: "yaml", opencode: "json", openclaw: "json", mcode: "yaml", hermes: "yaml", pi: "json", grokbuild: "toml", qoder: "json5", "qoder-cn": "json5" };
const QODER_SPEC = { container: "providers", pointer: "model.name" };
const ADDITIVE_SPEC = {
  qoder: QODER_SPEC,
  "qoder-cn": QODER_SPEC,
  omp: { container: "providers", pointer: null },
  dsh: { container: "providers", pointer: null },
  opencode: { container: "provider", pointer: "model" },
  openclaw: { container: "models.providers", pointer: "agents.defaults.model.primary" },
  mcode: { container: "custom_provider", pointer: null },
  hermes: { container: "custom_providers", pointer: "model.default", pointerProvider: "model.provider" },
  pi: { container: "providers", pointer: null },
  grokbuild: { container: "model", pointer: "models.default", pointerKind: "slotKey" },
};
const isAdditiveApp = (app) => ADDITIVE_APPS.includes(app);

// Convert a provider row wrapper ({ slotKey, provider, modelId }) into the
// minimal native document shape, used when the editor view is unavailable
// and the dialog falls back to editing the row fragment alone.
function additiveWrapperToDoc(app, wrapper) {
  const spec = ADDITIVE_SPEC[app];
  const config = wrapper && typeof wrapper === "object" ? wrapper : {};
  const slotKey = typeof config.slotKey === "string" && config.slotKey ? config.slotKey : "custom";
  const provider = config.provider && typeof config.provider === "object" && !Array.isArray(config.provider)
    ? config.provider
    : {};
  let doc = app === "hermes"
    ? { custom_providers: [{ ...provider, name: slotKey }] }
    : QODER_APPS.includes(app) ? { providers: { [slotKey]: provider } } : setPath({}, `${spec.container}.${slotKey}`, provider);
  const pointerValue = spec.pointerKind === "slotKey" ? slotKey : QODER_APPS.includes(app) && config.modelId ? `${slotKey}/${config.modelId}` : String(config.modelId || "").trim();
  if (spec.pointer && pointerValue) {
    doc = setPath(doc, spec.pointer, pointerValue);
  }
  if (spec.pointerProvider) {
    doc = setPath(doc, spec.pointerProvider, slotKey);
  }
  // Pi entries carry their model in the models list; the dialog edits
  // models[0].id, so seed one slot when the fragment has none.
  if (["pi", "omp", "dsh"].includes(app)) {
    const entryPath = `${spec.container}.${slotKey}.models`;
    const models = getPath(doc, entryPath);
    if (!Array.isArray(models) || models.length === 0 || !models.some((model) => model && typeof model === "object")) {
      doc = setPath(doc, entryPath, [{ id: "" }]);
    }
  }
  return doc;
}

// The dialog edits the full native document once the editor view loads; the
// stored row / preset template is the wrapper shape, so the initial draft (and
// the editor-view-failure fallback) converts it to the document shape.
function additiveInitialDraft(app, settingsConfig) {
  if (!isAdditiveApp(app)) return JSON.parse(JSON.stringify(settingsConfig ?? {}));
  return additiveWrapperToDoc(app, settingsConfig);
}

// Kimi Code model aliases: a map of alias -> { model, max_context_size,
// capabilities? } rendered as a JSON textarea; parse errors block the save —
// the invalid flag is lifted to the dialog via onError so stale last-valid
// models are never saved silently.
function KimiModelsEditor({ value, onChange, onError }) {
  const [raw, setRaw] = useState(() => JSON.stringify(value ?? {}, null, 2));
  const [error, setError] = useState(false);
  useEffect(() => {
    setRaw(JSON.stringify(value ?? {}, null, 2));
    setError(false);
    onError?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div>
      <FieldLabel label={copy("pswitch.kimi.models.editor")} />
      <textarea
        value={raw}
        spellCheck={false}
        aria-label={copy("pswitch.kimi.models.editor")}
        onChange={(event) => {
          const next = event.target.value;
          setRaw(next);
          try {
            const parsed = JSON.parse(next);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              setError(false);
              onError?.(false);
              onChange(parsed);
            } else {
              setError(true);
              onError?.(true);
            }
          } catch {
            setError(true);
            onError?.(true);
          }
        }}
        rows={8}
        className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 font-mono text-xs text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
      />
      {error ? <p className="mt-1 text-xs text-red-600">{copy("pswitch.kimi.models.invalid")}</p> : null}
    </div>
  );
}

function parseAdditiveText(app, text) {
  const raw = String(text || "").trim();
  if (ADDITIVE_CONFIG_FORMAT[app] === "yaml") {
    if (!raw) return {};
    const parsed = yamlParse(raw);
    if (parsed === null || parsed === undefined) return {};
    return parsed;
  }
  if (ADDITIVE_CONFIG_FORMAT[app] === "toml") {
    if (!raw) return {};
    return tomlParse(raw);
  }
  if (ADDITIVE_CONFIG_FORMAT[app] === "json5") return JSON5.parse(raw || "{}");
  return JSON.parse(raw || "{}");
}

function stringifyAdditive(app, value) {
  if (ADDITIVE_CONFIG_FORMAT[app] === "yaml") return yamlStringify(value ?? {});
  if (ADDITIVE_CONFIG_FORMAT[app] === "toml") return tomlStringify(value ?? {});
  return `${JSON.stringify(value ?? {}, null, 2)}\n`;
}

// Add/edit provider dialog — an interaction port of cc-switch's
// AddProviderDialog / EditProviderDialog / ProviderForm: preset cards with
// search (add mode), structured per-preset fields written into the
// settingsConfig template at dotted paths, per-app advanced sections
// (endpoint speed test, full-URL switch, claude model mapping with 1M flags
// and one-click fill, model list fetching, apiFormat, custom User-Agent,
// request overrides), the always-visible config editor above the action
// buttons — cc-switch's CodexConfigEditor for codex (auth.json JSON +
// config.toml TOML) and CommonConfigEditor (JSON with quick toggles + format)
// for claude/gemini — plus an icon picker and soft validation before save.
// When editing the currently-active provider the initial values are read back
// from the live config files (read_live_provider_settings).

// Tile-style avatar (cc-switch f5db60d/c2269df): a solid color fill with a
// white glyph carries more visual weight than a pastel chip, and the inset
// ring keeps solid tiles readable on white cards and in dark mode.
const AVATAR_TILE_COLORS = {
  orange: "bg-orange-500 dark:bg-orange-500/90",
  blue: "bg-blue-500 dark:bg-blue-500/90",
  green: "bg-emerald-500 dark:bg-emerald-500/90",
  sky: "bg-sky-500 dark:bg-sky-500/90",
  violet: "bg-violet-500 dark:bg-violet-500/90",
  indigo: "bg-indigo-500 dark:bg-indigo-500/90",
  rose: "bg-rose-500 dark:bg-rose-500/90",
  amber: "bg-amber-500 dark:bg-amber-500/90",
  teal: "bg-teal-500 dark:bg-teal-500/90",
  gray: "bg-oai-gray-500 dark:bg-oai-gray-600",
};

export function providerTileClass(color) {
  return `${AVATAR_TILE_COLORS[color] || AVATAR_TILE_COLORS.gray} text-white after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/10 dark:after:ring-white/10`;
}

export function PresetIcon({ icon, color, className = "h-4 w-4" }) {
  const Icon = iconComponentFor(icon) || iconComponentFor("boxes");
  return <Icon className={className} />;
}

// Hermes paths use the provider's name, not its position in custom_providers.
// Resolve against each current document so YAML reordering and numeric names
// cannot redirect form edits to another provider.
function configPathKeys(obj, dottedPath, createEntry = false) {
  if (Array.isArray(dottedPath)) return dottedPath;
  const keys = dottedPath.split(".");
  if (keys[0] === "custom_providers" && keys.length > 1) {
    if (createEntry && obj.custom_providers === undefined) obj.custom_providers = [];
    const entries = obj?.custom_providers;
    if (Array.isArray(entries)) {
      let index = entries.findIndex((entry) => {
        return typeof entry?.name === "string" && entry.name.trim() === keys[1];
      });
      if (index < 0 && createEntry) {
        index = entries.length;
        entries.push({ name: keys[1] });
      }
      keys[1] = String(index);
    }
  }
  return keys;
}

function getPath(obj, dottedPath) {
  let current = obj;
  for (const key of configPathKeys(obj, dottedPath)) {
    if (current == null || typeof current !== "object") return undefined;
    current = current[key];
  }
  return current;
}

function setPath(obj, dottedPath, value) {
  const clone = JSON.parse(JSON.stringify(obj ?? {}));
  const keys = configPathKeys(clone, dottedPath, true);
  let current = clone;
  for (let i = 0; i < keys.length - 1; i++) {
    if (current[keys[i]] == null || typeof current[keys[i]] !== "object") {
      // A numeric next segment addresses a list item (pi's models.0.id) —
      // the missing ancestor must become a list, not a "0"-keyed map.
      current[keys[i]] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    }
    current = current[keys[i]];
  }
  current[keys[keys.length - 1]] = value;
  return clone;
}

function deletePath(obj, dottedPath) {
  const keys = dottedPath.split(".");
  const clone = JSON.parse(JSON.stringify(obj ?? {}));
  let current = clone;
  for (let i = 0; i < keys.length - 1; i++) {
    if (current == null || typeof current[keys[i]] !== "object") return clone;
    current = current[keys[i]];
  }
  delete current[keys[keys.length - 1]];
  return clone;
}

// ---------------------------------------------------------------------------
// Claude model roles (cc-switch's modelRoleRows) — display name + request
// model + [1m] context flag per role; the subagent row has no display name.
// ---------------------------------------------------------------------------

const CLAUDE_MODEL_ROLES = [
  {
    key: "sonnet",
    labelKey: "pswitch.role.sonnet",
    namePath: "env.ANTHROPIC_DEFAULT_SONNET_MODEL_NAME",
    modelPath: "env.ANTHROPIC_DEFAULT_SONNET_MODEL",
    supportsOneM: true,
  },
  {
    key: "opus",
    labelKey: "pswitch.role.opus",
    namePath: "env.ANTHROPIC_DEFAULT_OPUS_MODEL_NAME",
    modelPath: "env.ANTHROPIC_DEFAULT_OPUS_MODEL",
    supportsOneM: true,
  },
  {
    key: "fable",
    labelKey: "pswitch.role.fable",
    namePath: "env.ANTHROPIC_DEFAULT_FABLE_MODEL_NAME",
    modelPath: "env.ANTHROPIC_DEFAULT_FABLE_MODEL",
    supportsOneM: true,
  },
  {
    key: "haiku",
    labelKey: "pswitch.role.haiku",
    namePath: "env.ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME",
    modelPath: "env.ANTHROPIC_DEFAULT_HAIKU_MODEL",
    supportsOneM: true,
  },
  {
    key: "subagent",
    labelKey: "pswitch.role.subagent",
    namePath: null,
    modelPath: "env.ANTHROPIC_DEFAULT_SUBAGENT_MODEL",
    supportsOneM: false,
  },
];

const DEFAULT_MODEL_PATH = {
  claude: "env.ANTHROPIC_MODEL",
  codex: "config.model",
  agy: "config.model.name",
  gemini: "env.GEMINI_MODEL",
  // Kimi has no single default-model pointer — the model aliases table below
  // is the dialog's model editor, and default_model is the switch's job.
  opencode: "ADDITIVE_MODEL_POINTER",
  openclaw: "ADDITIVE_MODEL_POINTER",
  hermes: "custom_providers.$slot.model",
  pi: "providers.$slot.models.0.id",
  omp: "providers.$slot.models.0.id",
  dsh: "providers.$slot.models.0.id",
  qoder: "providers.$slot.model",
  "qoder-cn": "providers.$slot.model",
};
const ENDPOINT_PATH = {
  claude: "env.ANTHROPIC_BASE_URL",
  codex: "config.model_providers.custom.base_url",
  agy: "env.GOOGLE_GEMINI_BASE_URL",
  gemini: "env.GOOGLE_GEMINI_BASE_URL",
  // Kimi's draft is the native wrapper ({ slotKey, provider, models }); the
  // dialog reads/writes the node fragment inside it.
  kimi: "provider.base_url",
  opencode: "provider.$slot.options.baseURL",
  openclaw: "models.providers.$slot.baseUrl",
  mcode: "custom_provider.$slot.options.baseURL",
  hermes: "custom_providers.$slot.base_url",
  pi: "providers.$slot.baseUrl",
  omp: "providers.$slot.baseUrl",
  dsh: "providers.$slot.baseURL",
  qoder: "providers.$slot.baseUrl",
  "qoder-cn": "providers.$slot.baseUrl",
  grokbuild: "model.$slot.base_url",
};
const API_KEY_PATH = {
  claude: null,
  codex: "auth.OPENAI_API_KEY",
  agy: "env.GEMINI_API_KEY",
  gemini: "env.GEMINI_API_KEY",
  kimi: "provider.api_key",
  opencode: "provider.$slot.options.apiKey",
  openclaw: "models.providers.$slot.apiKey",
  mcode: "custom_provider.$slot.options.apiKey",
  hermes: "custom_providers.$slot.api_key",
  pi: "providers.$slot.apiKey",
  omp: "providers.$slot.apiKey",
  dsh: "providers.$slot.apiKey",
  qoder: "providers.$slot.apiKey",
  "qoder-cn": "providers.$slot.apiKey",
  grokbuild: "model.$slot.api_key",
};
// Endpoint path inside the stored row wrapper (settingsConfig), used when
// seeding endpoint candidates from the provider being edited — the wrapper's
// provider fragment sits above the per-slot document paths.
const ADDITIVE_WRAPPER_ENDPOINT_PATH = {
  opencode: "provider.options.baseURL",
  openclaw: "provider.baseUrl",
  mcode: "provider.options.baseURL",
  hermes: "provider.base_url",
  pi: "provider.baseUrl",
  qoder: "provider.baseUrl",
  "qoder-cn": "provider.baseUrl",
  grokbuild: "provider.base_url",
};

function withoutOneM(value) {
  return String(value || "").replace(/\[1m\]$/, "");
}

// cc-switch's pickCodexApiKey: the row's key lives in auth.OPENAI_API_KEY,
// falling back to an experimental_bearer_token already present in the stored
// config (route table first, then top level — the Codex Mobile 兼容形态).
function codexBearerTokenOf(config) {
  if (!config || typeof config !== "object") return "";
  const providers = config.model_providers;
  const table = providers && typeof providers === "object" ? providers.custom : null;
  if (table && typeof table === "object") {
    const token = String(table.experimental_bearer_token ?? "").trim();
    if (token) return token;
  }
  return String(config.experimental_bearer_token ?? "").trim();
}

function codexApiKeyOf(draft) {
  const authKey = String(getPath(draft, "auth.OPENAI_API_KEY") ?? "").trim();
  return authKey || codexBearerTokenOf(draft && draft.config);
}

// cc-switch's handleCodexApiKeyChange: the input always writes
// auth.OPENAI_API_KEY, and additionally updates an experimental_bearer_token
// that already exists in the stored config (route table / top level) — an
// empty value deletes it so the read fallback cannot resurrect the old token.
// Never adds a new bearer token: plain rows keep the key in auth and the
// switch projection injects it into the live route table.
function setCodexApiKeyInDraft(draft, value) {
  const auth = { ...(draft.auth || {}) };
  auth.OPENAI_API_KEY = value;
  let config = draft.config && typeof draft.config === "object" ? { ...draft.config } : {};
  const syncEntry = (holder, key) => {
    if (!holder || typeof holder !== "object" || !(key in holder)) return holder;
    const next = { ...holder };
    if (String(value).trim()) next[key] = value;
    else delete next[key];
    return next;
  };
  if (config.model_providers && typeof config.model_providers === "object" && config.model_providers.custom && typeof config.model_providers.custom === "object") {
    config = {
      ...config,
      model_providers: {
        ...config.model_providers,
        custom: syncEntry(config.model_providers.custom, "experimental_bearer_token"),
      },
    };
  }
  config = syncEntry(config, "experimental_bearer_token");
  return { ...draft, auth, config };
}

// ---------------------------------------------------------------------------
// Gemini .env text (the dialog edits the real ~/.gemini/.env content)
// ---------------------------------------------------------------------------

function parseEnvText(text) {
  const env = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) return null;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
  }
  return env;
}

function envTextOf(envObject) {
  const entries = envObject && typeof envObject === "object" ? Object.entries(envObject) : [];
  if (entries.length === 0) return "";
  return `${entries.map(([key, value]) => `${key}=${String(value ?? "")}`).join("\n")}\n`;
}

// The editor view payload → the dialog's draft (and save base): the FULL
// config file as it would look after switching to this provider. Claude is
// the projected settings.json object, codex is auth.json + the parsed full
// config.toml, gemini is the parsed full .env. Kimi's draft is the row's
// wrapper ({ slotKey, provider, models }) extracted back out of the projected
// native TOML — the save contract the backend's kimi branch expects.
function viewToConfig(app, view) {
  if (app === "claude" || app === "agy") return JSON.parse(JSON.stringify(view.settings ?? {}));
  if (app === "codex") {
    return {
      auth: JSON.parse(JSON.stringify(view.authJson ?? {})),
      config: tomlParse(view.configToml || ""),
    };
  }
  if (isAdditiveApp(app)) {
    return parseAdditiveText(app, view.configText || "");
  }
  if (app === "kimi") {
    let doc = {};
    try {
      doc = tomlParse(view.configText || "");
    } catch {
      doc = {};
    }
    return kimiWrapperOfDoc(doc, view.slotKey);
  }
  return { env: parseEnvText(view.envText || "") ?? {} };
}

// Pull one provider node + its owned aliases out of a parsed config.toml.
function kimiWrapperOfDoc(doc, slotKey) {
  const slot = typeof slotKey === "string" && slotKey.trim() ? slotKey.trim() : "";
  const providers = doc && typeof doc.providers === "object" && doc.providers !== null ? doc.providers : {};
  const node = providers[slot];
  const provider = node && typeof node === "object" && !Array.isArray(node) ? JSON.parse(JSON.stringify(node)) : {};
  const models = {};
  const modelTable = doc && typeof doc.models === "object" && doc.models !== null ? doc.models : {};
  for (const [key, model] of Object.entries(modelTable)) {
    if (model && typeof model === "object" && !Array.isArray(model) && model.provider === slot) {
      models[key] = JSON.parse(JSON.stringify(model));
    }
  }
  return { slotKey: slot, provider, models };
}

// ---------------------------------------------------------------------------
// Shared small controls
// ---------------------------------------------------------------------------

function FieldLabel({ label, required, children }) {
  return (
    <div className="mb-1 flex items-center justify-between gap-2">
      <label className="block text-sm font-medium text-oai-gray-700 dark:text-oai-gray-300">
        {label}
        {required ? <span className="ml-0.5 text-red-500">*</span> : null}
      </label>
      {children}
    </div>
  );
}

function SecretInput({ value, onChange, placeholder, ariaLabel }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        type={visible ? "text" : "password"}
        value={String(value ?? "")}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder || ""}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-label={ariaLabel}
        className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 pr-9 font-mono text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
      />
      {String(value ?? "") ? (
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-oai-gray-400 hover:text-oai-black dark:hover:text-white"
          aria-label={visible ? copy("pswitch.field.hide_key") : copy("pswitch.field.show_key")}
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      ) : null}
    </div>
  );
}

function EndpointField({ label, value, onChange, isFullUrl, onFullUrlChange, onManage, hint }) {
  return (
    <div>
      <FieldLabel label={label}>
        {onFullUrlChange ? (
          <button
            type="button"
            onClick={() => onFullUrlChange(!isFullUrl)}
            className={`rounded-full border px-2 py-0.5 text-xs transition-colors ${
              isFullUrl
                ? "border-oai-brand-500 bg-oai-brand-50 text-oai-brand-600 dark:bg-oai-brand-950/40 dark:text-oai-brand-400"
                : "border-oai-gray-200 text-oai-gray-500 dark:border-oai-gray-800 dark:text-oai-gray-400"
            }`}
            aria-pressed={!!isFullUrl}
          >
            {copy("pswitch.field.full_url")}
          </button>
        ) : null}
        {onManage ? (
          <button
            type="button"
            onClick={onManage}
            className="text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
          >
            {copy("pswitch.speed.manage")}
          </button>
        ) : null}
      </FieldLabel>
      <input
        type="text"
        value={String(value ?? "")}
        onChange={(event) => onChange(event.target.value)}
        placeholder="https://your-api-endpoint.com"
        spellCheck={false}
        aria-label={label}
        className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 font-mono text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
      />
      {hint ? (
        <div className="mt-2 rounded-lg border border-oai-amber-dark/30 bg-oai-amber-50 px-3 py-2 dark:border-oai-amber-dark/40 dark:bg-oai-amber-dark/15">
          <p className="text-xs text-oai-amber-dark dark:text-oai-amber-light">{hint}</p>
        </div>
      ) : null}
    </div>
  );
}

function ModelInput({ label, value, onChange, models, fetchState, onFetch, placeholder, hint }) {
  return (
    <div>
      <FieldLabel label={label} />
      <div className="flex gap-1">
        <input
          type="text"
          value={String(value ?? "")}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder || ""}
          spellCheck={false}
          aria-label={label}
          className="w-full min-w-0 rounded-lg border border-oai-gray-200 bg-white px-3 py-2 font-mono text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
        />
        <ModelInputAction
          models={models}
          fetchState={fetchState}
          onFetch={onFetch}
          onSelect={onChange}
        />
      </div>
      {hint ? <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">{hint}</p> : null}
    </div>
  );
}

function JsonTextarea({ value, onChange, rows = 8, error, label }) {
  const ref = useRef(null);
  // Embedded webviews can drop React's synthetic onChange for textareas while
  // still delivering real input events; this native listener keeps the commit
  // path alive there. Running alongside React's onChange is idempotent.
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const forward = () => onChange(node.value);
    node.addEventListener("input", forward);
    return () => node.removeEventListener("input", forward);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onChange]);
  return (
    <div>
      <textarea
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        rows={rows}
        aria-label={label}
        className={`w-full resize-y rounded-lg border bg-oai-gray-50 p-3 font-mono text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:bg-oai-gray-950 ${
          error
            ? "border-red-400 text-oai-black dark:text-oai-gray-100"
            : "border-oai-gray-200 text-oai-black dark:border-oai-gray-800 dark:text-oai-gray-100"
        }`}
      />
      {error ? (
        <p className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------

export function ProviderEditDialog({
  open,
  busy,
  app,
  appState,
  presets,
  editing,
  onClose,
  onSaved,
  onError,
  onDirtyChange,
}) {
  const [selectedPresetId, setSelectedPresetId] = useState(null);
  const [presetOpen, setPresetOpen] = useState(false);
  const [presetQuery, setPresetQuery] = useState("");
  const [sortAZ, setSortAZ] = useState(false);
  const [draft, setDraft] = useState({});
  const [meta, setMeta] = useState({});
  const [icon, setIcon] = useState("");
  const [iconColor, setIconColor] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("custom");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [claudeApiKeyName, setClaudeApiKeyName] = useState("ANTHROPIC_AUTH_TOKEN");
  const [rawText, setRawText] = useState("");
  const [rawError, setRawError] = useState(null);
  // Kimi's model-alias editor lifts its parse errors here; a stale
  // last-valid alias table must not save silently while the text is invalid.
  const [kimiModelsError, setKimiModelsError] = useState(false);
  // Codex (cc-switch's CodexConfigEditor): two editors instead of the merged
  // JSON one — auth.json as JSON, config.toml as TOML. Both mirror the draft
  // two-way and are the save source (same contract as rawText).
  const [codexAuthText, setCodexAuthText] = useState("");
  const [codexAuthError, setCodexAuthError] = useState(null);
  const [codexTomlText, setCodexTomlText] = useState("");
  const [codexTomlError, setCodexTomlError] = useState(null);
  // Gemini edits the real ~/.gemini/.env content (same two-way mirror
  // contract as rawText / the codex editors).
  const [envText, setEnvText] = useState("");
  const [envError, setEnvError] = useState(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [speedTestOpen, setSpeedTestOpen] = useState(false);
  const [fetchedModels, setFetchedModels] = useState(null);
  const [fetchState, setFetchState] = useState("idle");
  const [fetchError, setFetchError] = useState(null);
  // models.dev per-model metadata (normalized id → context window / reasoning
  // efforts) for the codex catalog fill; {} means tried-and-unavailable.
  const [modelMetadata, setModelMetadata] = useState(null);
  const [pendingIssues, setPendingIssues] = useState(null);
  // cc-switch's editor view: the full post-switch config the dialog opened
  // with (save base for the three-way split), the row fields that do not
  // take effect on switch, and the fallback notice when the live files
  // cannot be projected (the dialog then edits the row fragment only).
  const [editorBase, setEditorBase] = useState(null);
  // Additive apps: the editor view echoes the container key the draft's
  // provider entry was pinned under; it is sent back on save so the backend
  // can split the row's entry out of the edited document.
  const [editorSlotKey, setEditorSlotKey] = useState("");
  const [inactive, setInactive] = useState([]);
  // Why the official GPT list is unavailable (catalog editor hint; null = fine).
  const [codexOfficialModelsReason, setCodexOfficialModelsReason] = useState(null);
  const [editorFallback, setEditorFallback] = useState(null);
  const [conflictKeys, setConflictKeys] = useState(null);
  const [conflictPolicy, setConflictPolicy] = useState(null);
  const viewRequestRef = useRef(0);
  // The row fragment the editor view was opened with (cc-switch's
  // EditorSave.draft): lets the save split tell preset/draft-carried
  // exclusive keys apart from live-owned ones when the row is brand new.
  const viewDraftRef = useRef(null);

  const [initialSnapshot, setInitialSnapshot] = useState(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const snapshot = JSON.stringify({ name, category, notes, websiteUrl, icon, iconColor, meta, draft });
  let nativeDirty = false;
  if (app === "kimi" && editorBase) { try { nativeDirty = JSON.stringify(tomlParse(rawText || "")) !== JSON.stringify(editorBase); } catch { nativeDirty = true; } }
  const dirty = open && initialSnapshot !== null && (nativeDirty || snapshot !== initialSnapshot || !!rawError || !!codexAuthError || !!codexTomlError || !!envError || (app === "kimi" && kimiModelsError));
  useEffect(() => { onDirtyChange?.(dirty, saving); }, [dirty, saving, onDirtyChange]);
  const requestClose = () => {
    if (busy || savingRef.current) return;
    if (dirty) setDiscardOpen(true);
    else onClose();
  };

  const isEdit = !!editing;
  const selectedPreset = useMemo(() => {
    return presets.find((preset) => preset.id === selectedPresetId) || null;
  }, [presets, selectedPresetId]);

  // Structured fields for the current selection (add mode) or the app's
  // default field set (edit mode — stored providers don't remember their
  // preset origin).
  const fields = useMemo(() => {
    if (isEdit) {
      const custom = presets.find((preset) => preset.group === "custom");
      return custom ? custom.formFields : [];
    }
    return selectedPreset ? selectedPreset.formFields : [];
  }, [isEdit, presets, selectedPresetId]);

  // Additive apps: the document path the row's entry lives under depends on
  // the slot key pinned when the provider was created — preset templates use
  // `$slot` as a placeholder, resolved here (editor view echo first, then the
  // selected preset's own slot key).
  const additiveSlot =
    editorSlotKey ||
    (selectedPreset && selectedPreset.settingsConfig && typeof selectedPreset.settingsConfig.slotKey === "string"
      ? selectedPreset.settingsConfig.slotKey
      : "") ||
    "custom";
  const resolveAdditivePath = useCallback(
    (path) => {
      if (!isAdditiveApp(app) || typeof path !== "string") return path;
      if (QODER_APPS.includes(app) && path.includes("$slot")) return path.split(".").map(key => key === "$slot" ? additiveSlot : key);
      const spec = ADDITIVE_SPEC[app];
      const resolved = path.replace(/\$slot/g, additiveSlot).replace("ADDITIVE_MODEL_POINTER", spec ? spec.pointer || "" : "");
      const container = draft?.providers?.[additiveSlot] != null || (draft?.providers && !draft?.provider) ? "providers" : "provider";
      const entry = draft?.[container]?.[additiveSlot];
      return app === "opencode"
        ? resolved.replace(`provider.${additiveSlot}.options.`, `provider.${additiveSlot}.${resolveOpenCodeProvider(entry, meta).section}.`).replace(`provider.${additiveSlot}.npm`, `provider.${additiveSlot}.${resolveOpenCodeProvider(entry, meta).format === "v2" ? "package" : "npm"}`).replace(`provider.${additiveSlot}.`, `${container}.${additiveSlot}.`) : resolved;
    },
    [app, additiveSlot, draft, meta],
  );

  const opencodeFields = app === "opencode" ? resolveOpenCodeProvider(draft?.providers?.[additiveSlot] || draft?.provider?.[additiveSlot], meta) : null;
  const currentEndpoint = opencodeFields ? opencodeFields.baseURL : String(getPath(draft, resolveAdditivePath(ENDPOINT_PATH[app])) ?? "");
  const currentApiKey =
    app === "claude"
      ? String(getPath(draft, `env.${claudeApiKeyName}`) ?? "")
      : app === "codex"
        ? codexApiKeyOf(draft)
        : opencodeFields ? opencodeFields.apiKey : String(getPath(draft, resolveAdditivePath(API_KEY_PATH[app])) ?? "");

  const endpointCandidates = useMemo(() => {
    const list = [...(selectedPreset?.endpointCandidates || []), ...(meta.customEndpoints || [])];
    if (editing) {
      const fromConfig = String(
        (app === "opencode" ? resolveOpenCodeProvider(editing.settingsConfig?.provider, editing.meta).baseURL : getPath(editing.settingsConfig, isAdditiveApp(app) ? ADDITIVE_WRAPPER_ENDPOINT_PATH[app] : ENDPOINT_PATH[app])) ?? "",
      ).replace(/\/+$/, "");
      if (fromConfig && !list.includes(fromConfig)) list.unshift(fromConfig);
    }
    return [...new Set(list.filter(Boolean))];
  }, [selectedPreset, meta.customEndpoints, editing, app]);

  // Load the cc-switch editor view for a draft: the full post-switch config
  // becomes both the dialog's draft and the save base (editor.base for the
  // three-way split on save). Only the latest request applies — preset picks
  // can race the fetch.
  const loadEditorView = useCallback(
    (settingsConfig, opts, initial) => {
      const token = viewRequestRef.current + 1;
      viewRequestRef.current = token;
      setLoading(true);
      // New Claude providers start with the gateway default (auto mode's
      // server check is official-only) — cc-switch's editor overlay applies
      // the same default to preset and plain-custom drafts alike.
      const isAdd = !editing;
      const viewConfig = app === "claude" && isAdd
        ? withClaudeGatewayDefaults(settingsConfig ?? {}, opts?.category)
        : settingsConfig ?? {};
      viewDraftRef.current = viewConfig;
      providerSwitchApi
        .getEditorView(app, viewConfig, opts)
        .then((view) => {
          if (viewRequestRef.current !== token) return;
          const full = viewToConfig(app, view);
          setDraft(full);
          if (initial) setInitialSnapshot(JSON.stringify({ ...initial, draft: full }));
          if (app === "claude") {
            setClaudeApiKeyName(resolveClaudeApiKeyName(full.env));
          }
          setEditorBase(app === "kimi" ? tomlParse(view.configText || "") : JSON.parse(JSON.stringify(full)));
          if (app === "kimi") { rawTextRef.current = view.configText || ""; setRawText(view.configText || ""); }
          setEditorSlotKey(typeof view.slotKey === "string" ? view.slotKey : "");
          setInactive(Array.isArray(view.inactive) ? view.inactive : []);
          setCodexOfficialModelsReason(typeof view.codexOfficialModelsReason === "string" ? view.codexOfficialModelsReason : null);
          setEditorFallback(null);
        })
        .catch((err) => {
          if (viewRequestRef.current !== token) return;
          // No live file (or it does not parse): fall back to editing the
          // row fragment only, like cc-switch's toast + fallback. Additive
          // apps keep the document shape (fields and the save split address
          // document paths): the wrapper is converted, the base pins it so
          // the save still goes through the editor split, and the slot key
          // comes from the wrapper being edited.
          if (isAdditiveApp(app)) {
            const wrapper = settingsConfig;
            const slotKey = wrapper && typeof wrapper.slotKey === "string" && wrapper.slotKey ? wrapper.slotKey : "custom";
            const doc = additiveWrapperToDoc(app, wrapper);
            setDraft(doc);
            if (initial) setInitialSnapshot(JSON.stringify({ ...initial, draft: doc }));
            setEditorBase(JSON.parse(JSON.stringify(doc)));
            setEditorSlotKey(slotKey);
          } else {
            // Claude: keep the (default-carrying) fragment the view was
            // opened with, so a save without a live file still stores the
            // gateway default.
            const fallbackDraft = app === "claude" ? viewConfig : settingsConfig ?? {};
            if (initial) setInitialSnapshot(JSON.stringify({ ...initial, draft: fallbackDraft }));
            if (app === "claude") setDraft(fallbackDraft);
            setEditorBase(null);
            setEditorSlotKey("");
          }
          setInactive([]);
          setEditorFallback(
            copy("pswitch.provider.editor_view_failed", { error: err instanceof Error ? err.message : String(err) }),
          );
        })
        .finally(() => {
          if (viewRequestRef.current === token) setLoading(false);
        });
    },
    [app, editing],
  );

  const applyPreset = useCallback((preset) => {
    // cc-switch's handlePresetChange: picking a preset resets the basic
    // fields to the preset's values, not only the config template. The
    // editor view is re-projected for the preset's draft.
    setPresetOpen(false);
    setSelectedPresetId(preset.id);
    setMeta((current) => mergePresetMeta(current, preset.meta, editing?.settingsConfig?.config));
    setDraft(additiveInitialDraft(app, preset.settingsConfig ?? {}));
    setCategory(preset.group === "official" ? "official" : "custom");
    setName(preset.nameKey ? copy(preset.nameKey) : preset.name);
    setWebsiteUrl(preset.websiteUrl || "");
    setIcon(preset.icon || "");
    setIconColor(preset.color || "");
    setError(null);
    loadEditorView(preset.settingsConfig ?? {}, {
      category: preset.group === "official" ? "official" : "custom",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadEditorView]);

  // Initialize each time the dialog opens. rawText is intentionally not
  // touched here — the mirror effect below repopulates it from the new draft
  // (resetting it here would desync rawText from rawTextRef and leave the
  // editor blank).
  useEffect(() => {
    if (!open) return;
    setPresetOpen(false);
    setInitialSnapshot(null);
    setDiscardOpen(false);
    const initial = {
      name: editing?.name || "", category: editing?.category || "custom",
      notes: editing?.notes || "", websiteUrl: editing?.websiteUrl || "",
      icon: editing?.icon || "", iconColor: editing?.iconColor || "", meta: prefillProviderMeta(app, editing, presets),
    };
    setClaudeApiKeyName("ANTHROPIC_AUTH_TOKEN");
    setAdvancedOpen(false);
    setLoading(false);
    setError(null);
    setRawError(null);
    setKimiModelsError(false);
    setCodexAuthError(null);
    setCodexTomlError(null);
    setEnvError(null);
    setPendingIssues(null);
    setFetchedModels(null);
    setFetchState("idle");
    setIconPickerOpen(false);
    setSpeedTestOpen(false);
    setEditorBase(null);
    setEditorSlotKey("");
    setInactive([]);
    setEditorFallback(null);
    setConflictKeys(null);
    setConflictPolicy(null);
    viewRequestRef.current += 1;
    if (editing) {
      setName(editing.name);
      setCategory(editing.category);
      setWebsiteUrl(editing.websiteUrl || "");
      setNotes(editing.notes || "");
      setIcon(editing.icon || "");
      setIconColor(editing.iconColor || "");
      setMeta(initial.meta);
      setDraft(additiveInitialDraft(app, editing.settingsConfig ?? {}));
      if (app === "claude" && editing.settingsConfig?.env) {
        setClaudeApiKeyName(resolveClaudeApiKeyName(editing.settingsConfig.env));
      }
      const editingMeta = initial.meta;
      if (app === "claude" && claudeHasAdvancedValues(editing.settingsConfig ?? {}, editingMeta)) {
        setAdvancedOpen(true);
      }
      if (app === "codex" && codexHasAdvancedValues(editingMeta)) {
        setAdvancedOpen(true);
      }
      // cc-switch's editor view: the dialog shows the full config file as it
      // would look after switching to this provider (floor keys from the
      // row, everything else from the live files).
      loadEditorView(editing.settingsConfig ?? {}, { id: editing.id, category: editing.category }, initial);
    } else {
      setName("");
      setCategory("custom");
      setWebsiteUrl("");
      setNotes("");
      setIcon("");
      setIconColor("");
      setMeta({});
      setPresetQuery("");
      // cc-switch opens the add dialog on the Custom template, not the first
      // preset card.
      const first = presets.find((preset) => preset.group === "custom") || presets[0] || null;
      setSelectedPresetId(first ? first.id : null);
      setDraft(first ? additiveInitialDraft(app, first.settingsConfig ?? {}) : {});
      loadEditorView(first ? first.settingsConfig ?? {} : {}, undefined, initial);
    }
    return () => { viewRequestRef.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, app, appState?.current]);

  // Advanced section auto-expands when it already carries values (cc-switch's
  // hasAnyAdvancedValue). Computed from the config being loaded, not the
  // (stale) draft state.
  const codexHasAdvancedValues = (metaObject) => {
    const rows = metaObject && metaObject.codexCatalogModels;
    return (
      !!metaObject.customUserAgent ||
      !!metaObject.localProxyRequestOverrides ||
      (Array.isArray(rows) && rows.length > 0)
    );
  };
  const claudeHasAdvancedValues = (config, metaObject) => {
    const env = config && config.env && typeof config.env === "object" ? config.env : {};
    const hasMapping = CLAUDE_MODEL_ROLES.some((role) => {
      const keys = role.modelPath.split(".");
      let current = config;
      for (const key of keys) {
        if (current == null || typeof current !== "object") return false;
        current = current[key];
      }
      return current != null && current !== "";
    });
    return (
      hasMapping ||
      (metaObject.apiFormat && metaObject.apiFormat !== "anthropic") ||
      !!metaObject.customUserAgent ||
      !!metaObject.localProxyRequestOverrides ||
      Object.keys(env).some((key) => key.startsWith("ANTHROPIC_DEFAULT_"))
    );
  };

  const setMetaValue = (key, value) =>
    setMeta((current) => ({ ...current, [key]: value === undefined || value === "" || value === false ? undefined : value }));

  const setFieldValue = (field, value) => {
    if (app === "claude" && field.id === "api_key") {
      setDraft((current) => {
        const env = { ...(current.env || {}) };
        for (const keyName of ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"]) {
          if (keyName !== claudeApiKeyName) delete env[keyName];
        }
        env[claudeApiKeyName] = value;
        return { ...current, env };
      });
      return;
    }
    if (app === "codex" && field.id === "api_key") {
      setDraft((current) => setCodexApiKeyInDraft(current, value));
      return;
    }
    setDraft((current) => setPath(current, resolveAdditivePath(field.path), value));
  };

  const switchClaudeApiKeyName = (keyName) => {
    const previous = claudeApiKeyName;
    setClaudeApiKeyName(keyName);
    if (keyName === previous) return;
    setMetaValue("apiKeyField", keyName === "ANTHROPIC_API_KEY" ? "ANTHROPIC_API_KEY" : undefined);
    setDraft((current) => {
      const env = { ...(current.env || {}) };
      if (previous in env) {
        env[keyName] = env[previous];
        delete env[previous];
      }
      return { ...current, env };
    });
  };

  // --- model list fetching (cc-switch's fetchModelsForConfig) ---
  const modelMetadataRequestedRef = useRef(false);
  const ensureModelMetadata = useCallback(() => {
    // StrictMode replays state updaters — side effects live outside setState.
    if (modelMetadataRequestedRef.current) return;
    modelMetadataRequestedRef.current = true;
    fetch("/api/proxy/pricing?include=1", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        setModelMetadata(data?.ok && data.models && typeof data.models === "object" ? data.models : {});
      })
      .catch(() => setModelMetadata({}));
  }, []);

  // Fetch sequence: any request-identity input (endpoint / key / full-URL
  // flag / header override) changes which models the gateway returns — /models
  // results may be keyed per identity (cc-switch 3703306d) — so a change bumps
  // the sequence, clears the stale list, and voids an in-flight response for
  // the old identity.
  const fetchModelsSeqRef = useRef(0);
  const fetchModelsAbortRef = useRef(null);
  useEffect(() => {
    fetchModelsSeqRef.current += 1;
    fetchModelsAbortRef.current?.abort();
    fetchModelsAbortRef.current = null;
    if (!open) return;
    setFetchedModels(null);
    setFetchState("idle");
    setFetchError(null);
    return () => {
      fetchModelsSeqRef.current += 1;
      fetchModelsAbortRef.current?.abort();
      fetchModelsAbortRef.current = null;
    };
  }, [open, app, currentEndpoint, currentApiKey, selectedPreset?.modelsUrl, meta.apiFormat, meta.isFullUrl, meta.localProxyRequestOverrides?.headers]);

  const fetchModels = useCallback(async () => {
    if (fetchModelsAbortRef.current) return;
    const seq = ++fetchModelsSeqRef.current;
    const controller = new AbortController();
    fetchModelsAbortRef.current = controller;
    setFetchState("loading");
    setFetchError(null);
    try {
      const res = await providerSwitchApi.fetchModels({
        app,
        apiFormat: meta.apiFormat,
        baseUrl: currentEndpoint,
        apiKey: currentApiKey,
        modelsUrl: selectedPreset?.modelsUrl,
        isFullUrl: !!meta.isFullUrl,
        // cc-switch 315aeda: gateways behind header overrides need them on the
        // /v1/models probe too; invalid JSON falls back server-side.
        requestHeaders: meta.localProxyRequestOverrides?.headers,
      }, controller.signal);
      if (seq !== fetchModelsSeqRef.current) return; // identity changed mid-flight
      setFetchedModels(res.models);
      setFetchState("done");
      void ensureModelMetadata();
      if (res.partial) {
        showToast({ title: copy("pswitch.models.fetch_partial", { count: res.models.length }) });
      } else if (res.models.length > 0 && app !== "codex") {
        showToast({ title: copy("pswitch.models.fetch_success", { count: res.models.length }) });
      } else if (res.models.length === 0) {
        showToast({ title: copy("pswitch.models.fetch_empty") });
      }
    } catch (err) {
      if (seq !== fetchModelsSeqRef.current) return;
      setFetchState("idle");
      const message = err?.payload?.code === "MODEL_DISCOVERY_CREDENTIALS"
        ? copy("pswitch.models.credentials_invalid")
        : copy("pswitch.models.fetch_failed", { error: err instanceof Error ? err.message : String(err) });
      setFetchError(message);
      showToast({ title: message });
    } finally {
      if (fetchModelsAbortRef.current === controller) fetchModelsAbortRef.current = null;
    }
  }, [app, currentApiKey, currentEndpoint, ensureModelMetadata, meta.apiFormat, meta.isFullUrl, meta.localProxyRequestOverrides, selectedPreset]);

  // --- claude model roles helpers ---
  const oneMOn = (role) => String(getPath(draft, role.modelPath) ?? "").endsWith("[1m]");
  const toggleOneM = (role, on) => {
    setDraft((current) => {
      const value = String(getPath(current, role.modelPath) ?? "").trim();
      if (!value) return current;
      const suffix = on ? "[1m]" : "";
      return setPath(current, role.modelPath, `${withoutOneM(value)}${suffix}`);
    });
  };
  const fillAllRoles = () => {
    setDraft((current) => {
      const candidates = [
        getPath(current, DEFAULT_MODEL_PATH.claude),
        ...CLAUDE_MODEL_ROLES.map((role) => getPath(current, role.modelPath)),
      ].map((value) => withoutOneM(String(value ?? "").trim()));
      const model = candidates.find(Boolean);
      if (!model) return current;
      let next = current;
      for (const role of CLAUDE_MODEL_ROLES) {
        next = setPath(next, role.modelPath, model);
      }
      return next;
    });
  };

  // --- endpoint speed test ---
  const openSpeedTest = () => setSpeedTestOpen(true);
  const closeSpeedTest = (picked, listChanged, list) => {
    setSpeedTestOpen(false);
    if (picked) {
      setDraft((current) => setPath(current, resolveAdditivePath(ENDPOINT_PATH[app]), picked.url));
      if (picked.autoSelect) setMetaValue("endpointAutoSelect", true);
    }
    if (listChanged) {
      setMeta((current) => ({ ...current, customEndpoints: list }));
    }
  };

  // --- claude quick toggles over the config JSON (cc-switch's six checkboxes) ---
  const quickToggles = [
    {
      key: "attribution",
      labelKey: "pswitch.quick.hide_attribution",
      get: () => !!getPath(draft, "attribution"),
      set: (on) =>
        setDraft((current) => {
          if (!on) return deletePath(current, "attribution");
          return { ...current, attribution: { commit: "", pr: "", sessionUrl: false } };
        }),
    },
    {
      key: "teams",
      labelKey: "pswitch.quick.teams",
      get: () => getPath(draft, "env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS") === "1",
      set: (on) =>
        setDraft((current) =>
          on
            ? setPath(current, "env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS", "1")
            : deletePath(current, "env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS"),
        ),
    },
    {
      key: "tool_search",
      labelKey: "pswitch.quick.tool_search",
      get: () => getPath(draft, "env.ENABLE_TOOL_SEARCH") === "true",
      set: (on) =>
        setDraft((current) =>
          on ? setPath(current, "env.ENABLE_TOOL_SEARCH", "true") : deletePath(current, "env.ENABLE_TOOL_SEARCH"),
        ),
    },
    {
      key: "effort",
      labelKey: "pswitch.quick.max_effort",
      get: () => getPath(draft, "env.CLAUDE_CODE_EFFORT_LEVEL") === "max",
      set: (on) =>
        setDraft((current) =>
          on ? setPath(current, "env.CLAUDE_CODE_EFFORT_LEVEL", "max") : deletePath(current, "env.CLAUDE_CODE_EFFORT_LEVEL"),
        ),
    },
    {
      key: "autoupdater",
      labelKey: "pswitch.quick.disable_autoupdater",
      get: () => getPath(draft, "env.DISABLE_AUTOUPDATER") === "1",
      set: (on) =>
        setDraft((current) =>
          on ? setPath(current, "env.DISABLE_AUTOUPDATER", "1") : deletePath(current, "env.DISABLE_AUTOUPDATER"),
        ),
    },
    {
      key: "artifact",
      labelKey: "pswitch.quick.disable_artifact",
      get: () => getPath(draft, "env.CLAUDE_CODE_DISABLE_ARTIFACT") === "1",
      set: (on) =>
        setDraft((current) =>
          on ? setPath(current, "env.CLAUDE_CODE_DISABLE_ARTIFACT", "1") : deletePath(current, "env.CLAUDE_CODE_DISABLE_ARTIFACT"),
        ),
    },
  ];

  // --- 配置文件 editor (cc-switch's CommonConfigEditor) ---
  // Two-way mirror between the form draft and the JSON text: form edits
  // re-serialize into the textarea, typed edits parse back into the draft
  // (and therefore the form) as soon as they are valid JSON. In-progress
  // invalid text stays in the textarea and is flagged via rawError.
  // rawTextRef mirrors rawText exactly (every writer updates both) so save()
  // can rely on it; the repopulate decision reads the rawText state itself.
  // Additive apps reuse this editor over their native file format (JSON, YAML
  // for MiniMax Code/Hermes, TOML for Grok Build).
  const rawTextRef = useRef("");
  const configInvalid = (err) =>
    copy("pswitch.provider.invalid_json", { error: err instanceof Error ? err.message : String(err) });
  const additiveInvalid = (err) => {
    if (!isAdditiveApp(app)) return configInvalid(err);
    const message = err instanceof Error ? err.message : String(err);
    if (ADDITIVE_CONFIG_FORMAT[app] === "yaml") return copy("pswitch.provider.invalid_yaml", { error: message });
    if (ADDITIVE_CONFIG_FORMAT[app] === "toml") return copy("pswitch.provider.invalid_toml", { error: message });
    return configInvalid(err);
  };
  useEffect(() => {
    // Codex uses the two cc-switch editors below (auth.json + config.toml)
    // and gemini edits the real .env text — claude, kimi (the row wrapper as
    // JSON) and the additive apps keep the merged editor.
    if (app !== "claude" && app !== "kimi" && !isAdditiveApp(app)) return;
    let parsed = null;
    try {
      parsed = app === "kimi" ? kimiWrapperOfDoc(tomlParse(rawText || ""), draft?.slotKey || editorSlotKey) : isAdditiveApp(app) ? parseAdditiveText(app, rawText) : JSON.parse(rawText);
    } catch {
      parsed = null;
    }
    if (JSON.stringify(parsed) !== JSON.stringify(draft ?? {})) {
      let next;
      if (app === "kimi") {
        let doc; try { doc = tomlParse(rawText || ""); } catch { return; }
        const slot = draft?.slotKey || editorSlotKey || name;
        doc.providers ||= {}; doc.models ||= {};
        doc.providers[slot] = draft?.provider || {};
        for (const [alias, model] of Object.entries(doc.models)) if (model?.provider === slot) delete doc.models[alias];
        for (const [alias, model] of Object.entries(draft?.models || {})) {
          if (doc.models[alias] && doc.models[alias].provider !== slot) { setRawError(copy("pswitch.kimi.models.invalid")); return; }
          doc.models[alias] = model;
        }
        next = tomlStringify(doc);
      } else next = isAdditiveApp(app) ? stringifyAdditive(app, draft ?? {}) : JSON.stringify(draft ?? {}, null, 2);
      rawTextRef.current = next;
      setRawText(next);
      setRawError(null);
    }
    // rawText is read, not tracked: typed edits commit through
    // handleConfigTextChange and must not re-trigger repopulation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, app]);
  const handleConfigTextChange = (text) => {
    rawTextRef.current = text;
    setRawText(text);
    try {
      const parsed = app === "kimi" ? kimiWrapperOfDoc(tomlParse(text), draft?.slotKey || editorSlotKey) : isAdditiveApp(app) ? parseAdditiveText(app, text) : JSON.parse(text);
      if (!parsed || typeof parsed !== "object") throw new Error("config must be a JSON object");
      setDraft(parsed);
      setRawError(null);
    } catch (err) {
      setRawError(app === "kimi" ? copy("pswitch.provider.invalid_toml", { error: err.message }) : isAdditiveApp(app) ? additiveInvalid(err) : configInvalid(err));
    }
  };
  const formatConfigText = () => {
    try {
      const next = app === "kimi" ? tomlStringify(tomlParse(rawTextRef.current)) : isAdditiveApp(app)
        ? stringifyAdditive(app, parseAdditiveText(app, rawTextRef.current))
        : JSON.stringify(JSON.parse(rawTextRef.current), null, 2);
      rawTextRef.current = next;
      setRawText(next);
      setRawError(null);
    } catch (err) {
      setRawError(app === "kimi" ? copy("pswitch.provider.invalid_toml", { error: err.message }) : isAdditiveApp(app) ? additiveInvalid(err) : configInvalid(err));
    }
  };

  // --- Gemini: the real .env content as text ---
  // Same two-way mirror contract: form edits re-serialize the env object,
  // typed edits parse back into draft.env once every line is KEY=VALUE.
  const envTextRef = useRef("");
  const envInvalid = copy("pswitch.provider.invalid_env");
  useEffect(() => {
    if (app !== "gemini") return;
    const next = envTextOf(draft && typeof draft === "object" ? draft.env ?? {} : {});
    if (next !== envTextRef.current) {
      envTextRef.current = next;
      setEnvText(next);
      setEnvError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, app]);
  const handleEnvTextChange = (text) => {
    envTextRef.current = text;
    setEnvText(text);
    const parsed = parseEnvText(text);
    if (parsed) {
      setDraft((current) => ({ ...(current || {}), env: parsed }));
      setEnvError(null);
    } else {
      setEnvError(envInvalid);
    }
  };
  const formatEnvText = () => {
    const parsed = parseEnvText(envTextRef.current);
    if (!parsed) {
      setEnvError(envInvalid);
      return;
    }
    const next = envTextOf(parsed);
    envTextRef.current = next;
    setEnvText(next);
    setEnvError(null);
  };

  // --- Codex: auth.json (JSON) + config.toml (TOML) editors ---
  // Same two-way mirror contract as rawText: form edits re-serialize, typed
  // edits parse back into the draft once valid, in-progress invalid text
  // stays flagged until it parses or a form edit re-serializes over it.
  const codexAuthTextRef = useRef("");
  const codexTomlTextRef = useRef("");
  const tomlInvalid = (err) =>
    copy("pswitch.provider.invalid_toml", { error: err instanceof Error ? err.message : String(err) });
  useEffect(() => {
    if (app !== "codex") return;
    let parsed = null;
    try {
      parsed = JSON.parse(codexAuthText);
    } catch {
      parsed = null;
    }
    if (JSON.stringify(parsed) !== JSON.stringify(draft.auth ?? {})) {
      const next = JSON.stringify(draft.auth ?? {}, null, 2);
      codexAuthTextRef.current = next;
      setCodexAuthText(next);
      setCodexAuthError(null);
    }
    // codexAuthText is read, not tracked (same reasoning as rawText above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, app]);
  useEffect(() => {
    if (app !== "codex") return;
    let parsed = null;
    try {
      parsed = tomlParse(codexTomlText);
    } catch {
      parsed = null;
    }
    if (JSON.stringify(parsed) !== JSON.stringify(draft.config ?? {})) {
      let next = "";
      try {
        next = tomlStringify(draft.config ?? {});
      } catch {
        // Config values that cannot be TOML (shouldn't happen for floor
        // keys): fall back to JSON so nothing is lost while editing.
        next = JSON.stringify(draft.config ?? {}, null, 2);
      }
      codexTomlTextRef.current = next;
      setCodexTomlText(next);
      setCodexTomlError(null);
    }
    // codexTomlText is read, not tracked (same reasoning as rawText above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, app]);
  const handleCodexAuthChange = (text) => {
    codexAuthTextRef.current = text;
    setCodexAuthText(text);
    try {
      const parsed = JSON.parse(text || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setCodexAuthError(copy("pswitch.provider.auth_object_required"));
        return;
      }
      setDraft((current) => ({ ...current, auth: parsed }));
      setCodexAuthError(null);
    } catch (err) {
      setCodexAuthError(configInvalid(err));
    }
  };
  const handleCodexTomlChange = (text) => {
    codexTomlTextRef.current = text;
    setCodexTomlText(text);
    try {
      const parsed = tomlParse(text || "");
      setDraft((current) => ({ ...current, config: parsed }));
      setCodexTomlError(null);
    } catch (err) {
      setCodexTomlError(tomlInvalid(err));
    }
  };
  const formatCodexAuth = () => {
    try {
      const next = JSON.stringify(JSON.parse(codexAuthTextRef.current || "{}"), null, 2);
      codexAuthTextRef.current = next;
      setCodexAuthText(next);
      setCodexAuthError(null);
    } catch (err) {
      setCodexAuthError(configInvalid(err));
    }
  };
  const formatCodexToml = () => {
    try {
      const next = tomlStringify(tomlParse(codexTomlTextRef.current || ""));
      codexTomlTextRef.current = next;
      setCodexTomlText(next);
      setCodexTomlError(null);
    } catch (err) {
      setCodexTomlError(tomlInvalid(err));
    }
  };

  // --- soft validation (cc-switch aggregates missing name/key/endpoint) ---
  const collectIssues = () => {
    const issues = [];
    if (!name.trim()) issues.push(copy("pswitch.validate.name"));
    if (app !== "agy" && !officialSelected && showEndpointField && !currentEndpoint.trim()) {
      issues.push(copy(`pswitch.validate.endpoint.${app}`));
    }
    if (!officialSelected && showApiKeyField && !currentApiKey.trim()) {
      issues.push(copy(app === "agy" ? "pswitch.validate.key.gemini" : `pswitch.validate.key.${app}`));
    }
    // Pi entries are enabled by membership, but a provider without a model
    // id is inert — cc-switch's form requires at least one model, too.
    if (app === "pi" && !officialSelected && !String(getPath(draft, resolveAdditivePath(DEFAULT_MODEL_PATH.pi)) ?? "").trim()) {
      issues.push(copy("pswitch.validate.model.pi"));
    }
    return issues;
  };

  const save = async (force, policyOverride) => {
    if (savingRef.current) return;
    // The visible editor text is the save source (cc-switch keeps the config
    // text in its form state the same way) — it mirrors the draft exactly
    // unless the user is mid-edit on invalid text, which blocks saving.
    let payloadConfig;
    if (app === "codex") {
      let authObject;
      try {
        authObject = JSON.parse(codexAuthTextRef.current || "{}");
      } catch (err) {
        setCodexAuthError(configInvalid(err));
        return;
      }
      if (!authObject || typeof authObject !== "object" || Array.isArray(authObject)) {
        setCodexAuthError(copy("pswitch.provider.auth_object_required"));
        return;
      }
      let configObject;
      try {
        configObject = tomlParse(codexTomlTextRef.current || "");
      } catch (err) {
        setCodexTomlError(tomlInvalid(err));
        return;
      }
      payloadConfig = { auth: authObject, config: configObject };
    } else if (app === "gemini") {
      const parsed = parseEnvText(envTextRef.current || "");
      if (!parsed) {
        setEnvError(envInvalid);
        return;
      }
      payloadConfig = { env: parsed };
    } else if (app === "kimi") {
      try { payloadConfig = kimiWrapperOfDoc(tomlParse(rawTextRef.current), draft?.slotKey || editorSlotKey); }
      catch (err) { setRawError(copy("pswitch.provider.invalid_toml", { error: err.message })); return; }
    } else if (isAdditiveApp(app)) {
      // The whole native config file (JSON, or YAML for mcode) is the save
      // source; the backend splits the row's slot entry + model pointer out
      // of it (see additive.js planSaveAdditive).
      try {
        payloadConfig = parseAdditiveText(app, rawTextRef.current);
      } catch (err) {
        setRawError(additiveInvalid(err));
        return;
      }
      if (!payloadConfig || typeof payloadConfig !== "object" || Array.isArray(payloadConfig)) {
        setRawError(copy("pswitch.provider.invalid_json", { error: "config must be an object" }));
        return;
      }
    } else {
      try {
        payloadConfig = JSON.parse(rawTextRef.current);
      } catch (err) {
        setRawError(configInvalid(err));
        return;
      }
    }
    if (app === "kimi" && kimiModelsError) {
      setError(copy("pswitch.kimi.models.invalid"));
      return;
    }
    if (!force) {
      const issues = collectIssues();
      if (issues.length) {
        setPendingIssues(issues);
        return;
      }
    }
    savingRef.current = true;
    setSaving(true);
    setPendingIssues(null);
    const cleanMeta = {};
    for (const [key, value] of Object.entries(meta)) {
      if (value !== undefined && value !== "" && value !== false) cleanMeta[key] = value;
    }
    try {
      const payload = {
        name,
        category,
        settingsConfig: payloadConfig,
        notes,
        websiteUrl,
        icon,
        iconColor,
        meta: cleanMeta,
      };
      // cc-switch's EditorSave: the base is the full projected config the
      // dialog opened with; the backend splits floor keys (row) from the
      // user's other edits (three-way write into the live files). Additive
      // apps also echo the slot key from the editor view.
      if (editorBase) {
        payload.editor = {
          base: editorBase,
          ...(app === "kimi" ? { edited: tomlParse(rawTextRef.current) } : {}),
          // The row fragment the view was opened with — lets the backend keep
          // draft-carried exclusive keys (gateway defaults, presets) in the
          // new row instead of treating them as live-owned. Add mode only:
          // edits resolve against the stored row, like cc-switch.
          ...(app === "claude" && !isEdit && viewDraftRef.current ? { draft: viewDraftRef.current } : {}),
          ...(isAdditiveApp(app) && editorSlotKey ? { slotKey: editorSlotKey } : {}),
          ...(policyOverride || conflictPolicy ? { onConflict: policyOverride || conflictPolicy } : {}),
        };
      }
      if (isEdit) {
        const res = await providerSwitchApi.updateProvider(app, editing.id, payload);
        onSaved(withClaudeRestartNotice(
          res.applied
            ? copy("pswitch.provider.applied_live", { name: res.provider.name })
            : copy("pswitch.provider.saved", { name: res.provider.name }), res));
      } else {
        const res = await providerSwitchApi.createProvider(app, payload);
        onSaved(copy("pswitch.provider.created", { name: res.provider.name }));
      }
      onClose();
    } catch (err) {
      // Three-way conflict (cc-switch's LiveEditConflictDialog): offer to
      // keep the editor's values or the ones written by another program.
      const conflicts = err && typeof err === "object" && err.payload && err.payload.error === "conflict" ? err.payload.conflicts : null;
      if (Array.isArray(conflicts) && conflicts.length > 0) {
        setConflictKeys(conflicts);
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const resolveConflict = (policy) => {
    setConflictPolicy(policy);
    setConflictKeys(null);
    void save(true, policy);
  };

  // Preset grid: search + official → community → custom order, with an A→Z
  // toggle (cc-switch's ProviderPresetSelector).
  const presetGrid = useMemo(() => {
    const q = presetQuery.trim().toLowerCase();
    const displayName = (preset) => (preset.nameKey ? copy(preset.nameKey) : preset.name);
    let list = presets.filter((preset) => !q || displayName(preset).toLowerCase().includes(q));
    const rank = { official: 0, community: 1, custom: 2 };
    list = [...list].sort((a, b) => {
      if (sortAZ) return displayName(a).localeCompare(displayName(b));
      return (rank[a.group] ?? 3) - (rank[b.group] ?? 3);
    });
    return list;
  }, [presets, presetQuery, sortAZ]);

  if (!open) return null;

  // Precomputed so the JSX below has no ternary chains after closing tags
  // (the ui-hardcode JSX text scan would otherwise see them as raw text).
  const showPresetGrid = !isEdit && presets.length !== 0;
  const showNoFieldsHint = !isEdit && fields.length === 0 && !!selectedPresetId;
  // cc-switch gates the endpoint/model/key fields on the provider category:
  // official providers authenticate by their own login and never show them.
  const officialSelected = isEdit ? editing.category === "official" : !!selectedPreset && selectedPreset.group === "official";
  // Written as a loop: an arrow function here leaves a bare `>` in source
  // that the ui-hardcode JSX text scan reads as raw text.
  let showApiKeyField = false;
  for (const field of fields) {
    if (field.id === "api_key") showApiKeyField = true;
  }
  const showEndpointField = !officialSelected && (app === "claude" || app === "codex" || app === "gemini" || app === "agy" || isAdditiveApp(app));
  const showAdvancedToggle = app === "claude" || app === "codex";
  const showQuickToggles = app === "claude";
  // Precomputed so the config-editor block below has no ternary chains after
  // closing tags (the ui-hardcode JSX text scan would see them as raw text).
  const showCodexEditors = app === "codex";
  const showEnvEditor = app === "gemini";
  const showJsonEditor = !showCodexEditors && !showEnvEditor;
  const hasInactiveFields = inactive.length > 0;
  const apiKeyWebsite = selectedPreset?.websiteUrl || websiteUrl;
  const showApiKeyLink = !!apiKeyWebsite && selectedPreset?.group === "community";
  const endpointHint =
    app === "codex" ? copy("pswitch.field.codex_endpoint_hint") : app === "claude" ? copy("pswitch.field.endpoint_hint") : null;
  const avatarIconName = icon || (selectedPreset ? selectedPreset.icon : "") || "";
  // cc-switch renders the endpoint (and model) field for every non-official
  // preset even when the template pre-fills it — community presets carry
  // endpoints but no base_url field of their own.
  let hasBaseUrlField = false;
  let hasModelField = false;
  for (const field of fields) {
    if (field.id === "base_url") hasBaseUrlField = true;
    if (field.id === "model") hasModelField = true;
  }
  const showEndpointForEdit = isEdit && showEndpointField && !hasBaseUrlField;
  const showEndpointForAdd = !isEdit && showEndpointField && !hasBaseUrlField;
  // mcode has no DEFAULT_MODEL_PATH (MiniMax Code owns model selection), so
  // the fallback model field is only offered where a pointer exists.
  const showModelForEdit = isEdit && !hasModelField && !!DEFAULT_MODEL_PATH[app];
  const showModelForAdd = !isEdit && !hasModelField && !!DEFAULT_MODEL_PATH[app];
  const claudeAdvancedOpen = advancedOpen && app === "claude";
  const codexAdvancedOpen = advancedOpen && app === "codex";

  return (
    <ModalFrame open={open} onClose={requestClose} busy={busy || saving}
      className="max-w-[1008px]"
      label={isEdit ? copy("pswitch.provider.dialog.edit_title") : copy("pswitch.provider.dialog.add_title")}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-oai-gray-100 px-5 py-4 dark:border-oai-gray-800">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-oai-black dark:text-white">
              {isEdit ? copy("pswitch.provider.dialog.edit_title") : copy("pswitch.provider.dialog.add_title")}
            </h2>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy || saving}
            className="shrink-0 rounded-md p-1.5 text-oai-gray-400 transition-colors hover:bg-oai-gray-100 hover:text-oai-black disabled:opacity-50 dark:hover:bg-oai-gray-800 dark:hover:text-white"
            aria-label={copy("pswitch.action.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
        <fieldset disabled={loading || saving || busy} className="min-w-0 space-y-5 px-5 py-4">
          {loading ? (
            <p className="text-sm text-oai-gray-400 dark:text-oai-gray-500">{copy("pswitch.provider.loading_live")}</p>
          ) : null}
          {editorFallback ? (
            <div className="rounded-lg border border-oai-amber-dark/30 bg-oai-amber-50 px-3 py-2 text-xs text-oai-amber-dark dark:border-oai-amber-dark/40 dark:bg-oai-amber-dark/15 dark:text-oai-amber-light">
              {editorFallback}
            </div>
          ) : null}

          {showPresetGrid ? (
            <details open={presetOpen} onToggle={(event) => setPresetOpen(event.currentTarget.open)} className="rounded-xl border border-oai-gray-200 px-3 py-2 dark:border-oai-gray-800">
              <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium">{selectedPreset ? (selectedPreset.nameKey ? copy(selectedPreset.nameKey) : selectedPreset.name) : copy("pswitch.provider.preset")}</span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-oai-gray-500">{copy("pswitch.preset.change")}<ChevronDown className="h-4 w-4" /></span>
              </summary>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="block text-sm font-medium text-oai-gray-700 dark:text-oai-gray-300">
                  {copy("pswitch.provider.preset")}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={presetQuery}
                    onChange={(event) => setPresetQuery(event.target.value)}
                    placeholder={copy("pswitch.preset.search")}
                    aria-label={copy("pswitch.preset.search")}
                    className="w-36 rounded-lg border border-oai-gray-200 bg-white px-2.5 py-1 text-xs text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setSortAZ((current) => !current)}
                    className="rounded-lg border border-oai-gray-200 px-2 py-1 text-xs text-oai-gray-500 transition-colors hover:text-oai-black dark:border-oai-gray-800 dark:text-oai-gray-400 dark:hover:text-white"
                    aria-pressed={sortAZ}
                  >
                    {sortAZ ? copy("pswitch.preset.sort_default") : copy("pswitch.preset.sort_az")}
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {presetGrid.map((preset) => {
                  const selected = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        selected
                          ? "border-oai-brand-500 bg-oai-brand-50/60 dark:bg-oai-brand-950/30"
                          : "border-oai-gray-200 hover:border-oai-gray-300 dark:border-oai-gray-800 dark:hover:border-oai-gray-700"
                      }`}
                    >
                      <span
                        className={`relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg ${providerTileClass(preset.color)}`}
                      >
                        <PresetIcon icon={preset.icon} color={preset.color} />
                      </span>
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium text-oai-black dark:text-white">
                            {preset.nameKey ? copy(preset.nameKey) : preset.name}
                          </span>
                          <span className="rounded-full bg-oai-gray-100 px-1.5 py-0.5 text-[10px] text-oai-gray-500 dark:bg-oai-gray-800 dark:text-oai-gray-400">
                            {copy(`pswitch.preset.badge.${preset.group}`)}
                          </span>
                        </span>
                        {preset.hintKey ? (
                          <span className="mt-0.5 block text-xs leading-4 text-oai-gray-500 dark:text-oai-gray-400">
                            {copy(preset.hintKey)}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </details>
          ) : null}

              <div>
                <FieldLabel label={copy("pswitch.provider.name")} />
                <input
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={copy("pswitch.provider.name_placeholder")}
                  aria-label={copy("pswitch.provider.name")}
                  className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                />
              </div>

          {fields.length ? (
            <div className="space-y-3">
              {fields.map((field) => {
                if (field.id === "api_key") {
                  return (
                    <div key={field.id}>
                      <FieldLabel label={copy(field.labelKey)}>
                        {app === "claude" ? (
                          <select
                            value={claudeApiKeyName}
                            onChange={(event) => switchClaudeApiKeyName(event.target.value)}
                            aria-label={copy("pswitch.field.api_key_name")}
                            className="rounded-md border border-oai-gray-200 bg-white px-1.5 py-0.5 font-mono text-xs text-oai-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-oai-gray-300"
                          >
                            <option value="ANTHROPIC_AUTH_TOKEN">{copy("pswitch.field.auth_token_option")}</option>
                            <option value="ANTHROPIC_API_KEY">{copy("pswitch.field.api_key_option")}</option>
                          </select>
                        ) : null}
                        {showApiKeyLink ? (
                          <a
                            href={apiKeyWebsite}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
                          >
                            <ExternalLink className="h-3 w-3" />
                            {copy("pswitch.field.get_api_key")}
                          </a>
                        ) : null}
                      </FieldLabel>
                      <SecretInput
                        value={app === "codex" ? codexApiKeyOf(draft) : ["claude", "opencode"].includes(app) ? currentApiKey : String(getPath(draft, resolveAdditivePath(field.path)) ?? "")}
                        onChange={(value) => setFieldValue(field, value)}
                        placeholder={field.placeholderKey ? copy(field.placeholderKey) : field.placeholder}
                        ariaLabel={copy(field.labelKey)}
                      />
                      {field.hintKey ? (
                        <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy(field.hintKey)}</p>
                      ) : null}
                    </div>
                  );
                }
                if (field.id === "base_url") {
                  return (
                    <EndpointField
                      key={field.id}
                      label={copy("pswitch.field.endpoint")}
                      value={app === "opencode" ? currentEndpoint : String(getPath(draft, resolveAdditivePath(field.path)) ?? "")}
                      onChange={(value) => setDraft((current) => setPath(current, resolveAdditivePath(field.path), value))}
                      isFullUrl={!!meta.isFullUrl}
                      onFullUrlChange={(on) => setMetaValue("isFullUrl", on || undefined)}
                      onManage={openSpeedTest}
                      hint={endpointHint}
                    />
                  );
                }
                if (field.id === "model") {
                  return (
                    <ModelInput
                      key={field.id}
                      label={copy(field.labelKey)}
                      value={String(getPath(draft, resolveAdditivePath(field.path)) ?? "")}
                      onChange={(value) => setDraft((current) => setPath(current, resolveAdditivePath(field.path), value))}
                      models={fetchedModels}
                      fetchState={fetchState}
                      onFetch={fetchModels}
                      hint={field.hintKey ? copy(field.hintKey) : null}
                    />
                  );
                }
                if (field.type === "select") {
                  return (
                    <div key={field.id}>
                      <FieldLabel label={copy(field.labelKey)} />
                      <select
                        value={String(getPath(draft, resolveAdditivePath(field.path)) ?? "")}
                        onChange={(event) => setDraft((current) => setPath(current, resolveAdditivePath(field.path), event.target.value))}
                        aria-label={copy(field.labelKey)}
                        className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                      >
                        {(field.options || []).map((option) => (
                          <option key={option.value} value={option.value}>
                            {copy(option.labelKey)}
                          </option>
                        ))}
                      </select>
                      {field.hintKey ? (
                        <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy(field.hintKey)}</p>
                      ) : null}
                    </div>
                  );
                }
                return (
                  <div key={field.id}>
                    <FieldLabel label={copy(field.labelKey)} />
                    <input
                      type={field.secret ? "password" : "text"}
                      value={String(getPath(draft, resolveAdditivePath(field.path)) ?? "")}
                      onChange={(event) => setDraft((current) => setPath(current, resolveAdditivePath(field.path), event.target.value))}
                      placeholder={field.placeholder || ""}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label={copy(field.labelKey)}
                      className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 font-mono text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                    />
                    {field.hintKey ? (
                      <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy(field.hintKey)}</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {app === "kimi" ? (
            <KimiModelsEditor
              value={draft?.models && typeof draft.models === "object" && !Array.isArray(draft.models) ? draft.models : {}}
              onChange={(models) => setDraft((current) => ({ ...(current ?? {}), models }))}
              onError={setKimiModelsError}
            />
          ) : null}

          {showNoFieldsHint ? (
            <p className="rounded-lg bg-oai-gray-50 px-3 py-2 text-sm text-oai-gray-500 dark:bg-oai-gray-900 dark:text-oai-gray-400">
              {copy("pswitch.provider.preset_no_fields")}
            </p>
          ) : null}

          {showEndpointForAdd ? (
            <EndpointField
              label={copy("pswitch.field.endpoint")}
              value={currentEndpoint}
              onChange={(value) => setDraft((current) => setPath(current, resolveAdditivePath(ENDPOINT_PATH[app]), value))}
              isFullUrl={!!meta.isFullUrl}
              onFullUrlChange={(on) => setMetaValue("isFullUrl", on || undefined)}
              onManage={openSpeedTest}
              hint={endpointHint}
            />
          ) : null}
          {showModelForAdd ? (
            <ModelInput
              label={copy("pswitch.field.model")}
              value={String(getPath(draft, resolveAdditivePath(DEFAULT_MODEL_PATH[app])) ?? "")}
              onChange={(value) => setDraft((current) => setPath(current, resolveAdditivePath(DEFAULT_MODEL_PATH[app]), value))}
              models={fetchedModels}
              fetchState={fetchState}
              onFetch={fetchModels}
              hint={copy("pswitch.field.model_hint")}
            />
          ) : null}

          {showEndpointForEdit ? (
            <EndpointField
              label={copy("pswitch.field.endpoint")}
              value={currentEndpoint}
              onChange={(value) => setDraft((current) => setPath(current, resolveAdditivePath(ENDPOINT_PATH[app]), value))}
              isFullUrl={!!meta.isFullUrl}
              onFullUrlChange={(on) => setMetaValue("isFullUrl", on || undefined)}
              onManage={openSpeedTest}
              hint={endpointHint}
            />
          ) : null}
          {showModelForEdit ? (
            <ModelInput
              label={copy("pswitch.field.model")}
              value={String(getPath(draft, resolveAdditivePath(DEFAULT_MODEL_PATH[app])) ?? "")}
              onChange={(value) => setDraft((current) => setPath(current, resolveAdditivePath(DEFAULT_MODEL_PATH[app]), value))}
              models={fetchedModels}
              fetchState={fetchState}
              onFetch={fetchModels}
              hint={copy("pswitch.field.model_hint")}
            />
          ) : null}

          {app === "claude" && officialSelected ? <ClaudeAccountSelect value={meta.claudeAccountId} onChange={value => setMetaValue("claudeAccountId", value)} /> : null}
          {app === "agy" && officialSelected ? <AgyAccountSelect value={meta.agyAccountId} onChange={value => setMetaValue("agyAccountId", value)} /> : null}

          {/\.volces\.com(?:\/|$)/i.test(currentEndpoint) ? <div className="space-y-2">
            <FieldLabel label={copy("pswitch.quota.volcCredentials")} />
            {["accessKeyId", "secretAccessKey"].map(key => <SecretInput key={key} value={meta.quotaCredentials?.[key] || ""} onChange={value => setMetaValue("quotaCredentials", { ...meta.quotaCredentials, [key]: value })} placeholder={copy(`pswitch.quota.${key}`)} />)}
            <p className="text-xs text-oai-gray-500">{copy("pswitch.quota.volcHint")}</p>
          </div> : null}

          {app === "codex" && !officialSelected ? (
            <label className="block space-y-1 text-sm">
              <FieldLabel label={copy("pswitch.codex.remoteCompaction")} />
              <select className="w-full rounded-lg border border-oai-gray-200 bg-transparent p-2 dark:border-oai-gray-700" value={draft.config?.model_providers?.custom?.capabilities?.remote_compaction || ""}
                onChange={event => setDraft(current => event.target.value ? setPath(current, "config.model_providers.custom.capabilities.remote_compaction", event.target.value) : deletePath(current, "config.model_providers.custom.capabilities.remote_compaction"))}>
                <option value="">{copy("proxy.creds.settings.inherit")}</option>
                <option value="unsupported">{copy("pswitch.codex.localCompaction")}</option>
                <option value="v2">{copy("pswitch.codex.remoteCompactionV2")}</option>
              </select>
              <p className="text-xs text-oai-gray-500">{copy("pswitch.codex.remoteCompactionHint")}</p>
            </label>
          ) : null}
          {app === "codex" && !officialSelected ? (
            <CodexSubagentFields
              agents={draft.config?.agents}
              models={meta.codexCatalogModels}
              onChange={(agents) => setDraft((current) => Object.keys(agents).length
                ? setPath(current, "config.agents", agents) : deletePath(current, "config.agents"))}
              onAddModel={(model) => setMetaValue("codexCatalogModels", [
                ...(meta.codexCatalogModels || []),
                { model, displayName: model, contextWindow: "", reasoningLevels: [] },
              ])}
            />
          ) : null}

          {fetchError && app !== "claude" ? (
            <p role="alert" className="break-words text-xs text-red-600 dark:text-red-400">
              {fetchError}
            </p>
          ) : null}

          {showAdvancedToggle ? (
            <div className="rounded-xl border border-oai-gray-200 dark:border-oai-gray-800">
              <button
                type="button"
                onClick={() => setAdvancedOpen((current) => !current)}
                className="flex w-full items-center gap-1.5 px-4 py-3 text-left"
                aria-expanded={advancedOpen}
              >
                {advancedOpen ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-oai-gray-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-oai-gray-400" />
                )}
                <span className="text-sm font-medium text-oai-gray-700 dark:text-oai-gray-300">
                  {copy("pswitch.advanced.title")}
                </span>
              </button>
              {claudeAdvancedOpen ? (
                <div className="space-y-4 border-t border-oai-gray-100 px-4 py-4 dark:border-oai-gray-800">
                  <div>
                    <FieldLabel label={copy("pswitch.advanced.model_mapping")}>
                      <span className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={fillAllRoles}
                          className="inline-flex items-center gap-1 text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                          {copy("pswitch.advanced.fill_all")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void fetchModels()}
                          disabled={fetchState === "loading"}
                          className="inline-flex items-center gap-1 text-xs font-medium text-oai-brand-600 hover:underline disabled:opacity-50 dark:text-oai-brand-400"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {fetchState === "loading" ? copy("pswitch.models.fetching") : copy("pswitch.models.fetch")}
                        </button>
                      </span>
                    </FieldLabel>
                    {fetchError ? (
                      <p role="alert" className="mb-2 break-words text-xs text-red-600 dark:text-red-400">
                        {fetchError}
                      </p>
                    ) : null}
                    <div className="space-y-2">
                      {CLAUDE_MODEL_ROLES.map((role) => (
                        <div
                          key={role.key}
                          className="grid grid-cols-[84px_1fr_1fr_auto] items-center gap-2 rounded-lg bg-oai-gray-50 px-2.5 py-2 dark:bg-oai-gray-900"
                        >
                          <span className="text-xs font-medium text-oai-gray-500 dark:text-oai-gray-400">
                            {copy(role.labelKey)}
                          </span>
                          {role.namePath ? (
                            <input
                              type="text"
                              value={String(getPath(draft, role.namePath) ?? "")}
                              onChange={(event) => setDraft((current) => setPath(current, role.namePath, event.target.value))}
                              placeholder={copy("pswitch.advanced.display_name")}
                              aria-label={`${copy(role.labelKey)} ${copy("pswitch.advanced.display_name")}`}
                              className="w-full rounded-md border border-oai-gray-200 bg-white px-2 py-1.5 text-xs text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-950 dark:text-white"
                            />
                          ) : (
                            <span className="text-xs text-oai-gray-400 dark:text-oai-gray-500">
                              {copy("pswitch.advanced.no_display_name")}
                            </span>
                          )}
                          <div className="flex min-w-0 gap-1">
                            <input
                              type="text"
                              value={withoutOneM(String(getPath(draft, role.modelPath) ?? ""))}
                              onChange={(event) =>
                                setDraft((current) => {
                                  const suffix = oneMOn(role) ? "[1m]" : "";
                                  return setPath(current, role.modelPath, `${event.target.value}${suffix}`);
                                })
                              }
                              placeholder="claude-sonnet-4-6"
                              aria-label={`${copy(role.labelKey)} model`}
                              className="w-full min-w-0 rounded-md border border-oai-gray-200 bg-white px-2 py-1.5 font-mono text-xs text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-950 dark:text-white"
                            />
                            {fetchedModels && fetchedModels.length ? (
                              <ModelDropdown
                                models={fetchedModels}
                                onSelect={(model) =>
                                  setDraft((current) => {
                                    const suffix = oneMOn(role) ? "[1m]" : "";
                                    return setPath(current, role.modelPath, `${model}${suffix}`);
                                  })
                                }
                              />
                            ) : null}
                          </div>
                          {role.supportsOneM ? (
                            <label className="flex shrink-0 cursor-pointer items-center gap-1 text-xs text-oai-gray-500 dark:text-oai-gray-400">
                              <input
                                type="checkbox"
                                checked={oneMOn(role)}
                                onChange={(event) => toggleOneM(role, event.target.checked)}
                                className="h-3.5 w-3.5 rounded border-oai-gray-300 accent-oai-brand-500"
                              />
                              {copy("pswitch.advanced.one_m")}
                            </label>
                          ) : (
                            <span className="w-3" />
                          )}
                        </div>
                      ))}
                    </div>
                    <p className="mt-1.5 text-xs text-oai-gray-400 dark:text-oai-gray-500">
                      {copy("pswitch.advanced.mapping_hint")}
                    </p>
                  </div>
                  <div>
                    <FieldLabel label={copy("pswitch.advanced.api_format")} />
                    <select
                      value={meta.apiFormat || "anthropic"}
                      onChange={(event) =>
                        setMetaValue("apiFormat", event.target.value === "anthropic" ? undefined : event.target.value)
                      }
                      aria-label={copy("pswitch.advanced.api_format")}
                      className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                    >
                      <option value="anthropic">{copy("pswitch.advanced.format_anthropic")}</option>
                      <option value="openai_chat">{copy("pswitch.advanced.format_openai_chat")}</option>
                      <option value="openai_responses">{copy("pswitch.advanced.format_openai_responses")}</option>
                      <option value="gemini_native">{copy("pswitch.advanced.format_gemini_native")}</option>
                    </select>
                    <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">
                      {copy("pswitch.advanced.api_format_hint")}
                    </p>
                  </div>
                  <ModelInput
                    label={copy("pswitch.advanced.default_model")}
                    value={withoutOneM(String(getPath(draft, DEFAULT_MODEL_PATH.claude) ?? ""))}
                    onChange={(value) => setDraft((current) => setPath(current, DEFAULT_MODEL_PATH.claude, value))}
                    models={fetchedModels}
                    fetchState={fetchState}
                    hint={copy("pswitch.advanced.default_model_hint")}
                  />
                  <div>
                    <FieldLabel label={copy("pswitch.advanced.user_agent")} />
                    <input
                      type="text"
                      value={meta.customUserAgent || ""}
                      onChange={(event) => setMetaValue("customUserAgent", event.target.value)}
                      placeholder="Mozilla/5.0 …"
                      aria-label={copy("pswitch.advanced.user_agent")}
                      className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 font-mono text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <FieldLabel label={copy("pswitch.advanced.override_headers")} />
                      <JsonTextarea
                        value={(meta.localProxyRequestOverrides && meta.localProxyRequestOverrides.headers) || ""}
                        onChange={(value) =>
                          setMeta((current) => ({
                            ...current,
                            localProxyRequestOverrides: {
                              ...(current.localProxyRequestOverrides || {}),
                              headers: value || undefined,
                            },
                          }))
                        }
                        rows={3}
                        label={copy("pswitch.advanced.override_headers")}
                      />
                    </div>
                    <div>
                      <FieldLabel label={copy("pswitch.advanced.override_body")} />
                      <JsonTextarea
                        value={(meta.localProxyRequestOverrides && meta.localProxyRequestOverrides.body) || ""}
                        onChange={(value) =>
                          setMeta((current) => ({
                            ...current,
                            localProxyRequestOverrides: {
                              ...(current.localProxyRequestOverrides || {}),
                              body: value || undefined,
                            },
                          }))
                        }
                        rows={3}
                        label={copy("pswitch.advanced.override_body")}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
              {codexAdvancedOpen ? (
                <div className="space-y-4 border-t border-oai-gray-100 px-4 py-4 dark:border-oai-gray-800">
                  <CodexCatalogOptions meta={meta} onChange={setMetaValue} />
                  <CodexCatalogEditor
                    models={Array.isArray(meta.codexCatalogModels) ? meta.codexCatalogModels : []}
                    onChange={(rows) => setMetaValue("codexCatalogModels", rows)}
                    fetchedModels={fetchedModels}
                    fetchState={fetchState}
                    onFetch={() => void fetchModels()}
                    defaultModel={String(getPath(draft, DEFAULT_MODEL_PATH.codex) ?? "")}
                    modelMetadata={modelMetadata}
                    officialModelsReason={codexOfficialModelsReason}
                    onAddToMapping={() =>
                      setMeta((current) => {
                        const list = Array.isArray(current.codexCatalogModels) ? current.codexCatalogModels : [];
                        const model = String(getPath(draft, DEFAULT_MODEL_PATH.codex) ?? "").trim();
                        if (!model) return current;
                        return { ...current, codexCatalogModels: [...list, { model, displayName: model, contextWindow: "", reasoningLevels: [], defaultReasoningLevel: "" }] };
                      })
                    }
                  />
                  <div>
                    <FieldLabel label={copy("pswitch.advanced.user_agent")} />
                    <input
                      type="text"
                      value={meta.customUserAgent || ""}
                      onChange={(event) => setMetaValue("customUserAgent", event.target.value)}
                      placeholder="Mozilla/5.0 …"
                      aria-label={copy("pswitch.advanced.user_agent")}
                      className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 font-mono text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                    />
                    <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">
                      {copy("pswitch.advanced.codex_ua_hint")}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <FieldLabel label={copy("pswitch.advanced.override_headers")} />
                      <JsonTextarea
                        value={(meta.localProxyRequestOverrides && meta.localProxyRequestOverrides.headers) || ""}
                        onChange={(value) =>
                          setMeta((current) => ({
                            ...current,
                            localProxyRequestOverrides: {
                              ...(current.localProxyRequestOverrides || {}),
                              headers: value || undefined,
                            },
                          }))
                        }
                        rows={3}
                        label={copy("pswitch.advanced.override_headers")}
                      />
                    </div>
                    <div>
                      <FieldLabel label={copy("pswitch.advanced.override_body")} />
                      <JsonTextarea
                        value={(meta.localProxyRequestOverrides && meta.localProxyRequestOverrides.body) || ""}
                        onChange={(value) =>
                          setMeta((current) => ({
                            ...current,
                            localProxyRequestOverrides: {
                              ...(current.localProxyRequestOverrides || {}),
                              body: value || undefined,
                            },
                          }))
                        }
                        rows={3}
                        label={copy("pswitch.advanced.override_body")}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {["claude", "codex", "gemini", "kimi"].includes(app) && (category !== "official" || meta.balanceGroups) ? (
            <BalanceGroupEditor value={meta.balanceGroups}
              onChange={balanceGroups => setMeta(current => ({ ...current, balanceGroups }))} />
          ) : null}
          <details className="rounded-xl border border-oai-gray-200 p-3 dark:border-oai-gray-800">
            <summary className="min-h-10 cursor-pointer text-sm font-medium leading-10">{copy("pswitch.provider.appearance")}</summary>
            <div className="mb-4 flex justify-start">
              <button
                type="button"
                onClick={() => setIconPickerOpen(true)}
                className={`flex h-12 w-12 items-center justify-center rounded-xl border-2 bg-oai-gray-50 transition-colors hover:border-oai-brand-500 dark:bg-oai-gray-900 ${
                  avatarIconName ? "border-oai-gray-200 dark:border-oai-gray-800" : "border-dashed border-oai-gray-300 dark:border-oai-gray-700"
                }`}
                title={icon ? copy("pswitch.icon.change") : copy("pswitch.icon.select")}
                aria-label={icon ? copy("pswitch.icon.change") : copy("pswitch.icon.select")}
              >
                {avatarIconName ? (
                  <PresetIcon icon={avatarIconName} color={iconColor} className="h-6 w-6" />
                ) : (
                  <span className={`relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-lg text-lg font-semibold ${providerTileClass(iconColor)}`}>
                    {name.trim() ? name.trim().charAt(0).toUpperCase() : "P"}
                  </span>
                )}
              </button>
            </div>
              <div>
                <FieldLabel label={copy("pswitch.provider.notes")} />
                <input
                  type="text"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder={copy("pswitch.provider.notes_placeholder")}
                  aria-label={copy("pswitch.provider.notes")}
                  className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
                />
              </div>
            <div className="mt-4">
              <FieldLabel label={copy("pswitch.provider.website_url")} />
              <input
                type="url"
                value={websiteUrl}
                onChange={(event) => setWebsiteUrl(event.target.value)}
                placeholder={copy("pswitch.provider.website_placeholder")}
                aria-label={copy("pswitch.provider.website_url")}
                className="w-full rounded-lg border border-oai-gray-200 bg-white px-3 py-2 text-sm text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
              />
            </div>
          </details>

          {showCodexEditors ? (
            <div className="space-y-4">
              <div>
                <FieldLabel label={copy("pswitch.codex.auth_json")} />
                <JsonTextarea
                  value={codexAuthText}
                  onChange={handleCodexAuthChange}
                  rows={4}
                  error={codexAuthError}
                  label={copy("pswitch.codex.auth_json")}
                />
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy("pswitch.codex.auth_json_hint")}</p>
                  <button
                    type="button"
                    onClick={formatCodexAuth}
                    className="shrink-0 text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
                  >
                    {copy("pswitch.json.format")}
                  </button>
                </div>
              </div>
              <div>
                <FieldLabel label={copy("pswitch.codex.config_toml")} />
                <JsonTextarea
                  value={codexTomlText}
                  onChange={handleCodexTomlChange}
                  rows={12}
                  error={codexTomlError}
                  label={copy("pswitch.codex.config_toml")}
                />
                <div className="mt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={formatCodexToml}
                    className="text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
                  >
                    {copy("pswitch.json.format")}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {showEnvEditor ? (
            <div>
              <FieldLabel label={copy(app === "kimi" ? "pswitch.editor.native_toml" : "pswitch.provider.config")} />
              <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">
                {copy("pswitch.provider.config_editor_hint")}
              </p>
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={formatEnvText}
                  className="text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
                >
                  {copy("pswitch.json.format")}
                </button>
              </div>
              <JsonTextarea
                value={envText}
                onChange={handleEnvTextChange}
                rows={12}
                error={envError}
                label={copy("pswitch.provider.config")}
              />
            </div>
          ) : null}

          {showJsonEditor ? (
            <div>
              <FieldLabel label={copy(app === "kimi" ? "pswitch.editor.native_toml" : "pswitch.provider.config")} />
              <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">
                {copy("pswitch.provider.config_editor_hint")}
              </p>
              {showQuickToggles ? (
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                  {quickToggles.map((toggle) => (
                    <label
                      key={toggle.key}
                      className="flex cursor-pointer items-center gap-1.5 text-xs text-oai-gray-600 dark:text-oai-gray-300"
                    >
                      <input
                        type="checkbox"
                        checked={toggle.get()}
                        onChange={(event) => toggle.set(event.target.checked)}
                        className="h-3.5 w-3.5 rounded border-oai-gray-300 accent-oai-brand-500"
                      />
                      {copy(toggle.labelKey)}
                    </label>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={formatConfigText}
                  className="text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
                >
                  {copy("pswitch.json.format")}
                </button>
              </div>
              <JsonTextarea
                value={rawText}
                onChange={handleConfigTextChange}
                rows={12}
                error={rawError}
                label={copy("pswitch.provider.config")}
              />
            </div>
          ) : null}

          {hasInactiveFields ? (
            <div className="rounded-lg border border-oai-amber-dark/30 bg-oai-amber-50 px-3 py-2 text-xs text-oai-amber-dark dark:border-oai-amber-dark/40 dark:bg-oai-amber-dark/15 dark:text-oai-amber-light">
              <p className="font-medium">{copy("pswitch.provider.inactive_title")}</p>
              <ul className="mt-1 list-inside list-disc font-mono">
                {inactive.map((field) => (
                  <li key={field.path.join(".")}>{field.path.join(".")}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {conflictKeys ? (
            <div
              className="rounded-lg border border-red-300 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300"
              role="alert"
            >
              <p className="font-medium">{copy("pswitch.conflict.title")}</p>
              <ul className="mt-1 list-inside list-disc font-mono">
                {conflictKeys.map((key) => (
                  <li key={key}>{key}</li>
                ))}
              </ul>
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => resolveConflict("keepMine")}>
                  {copy("pswitch.conflict.keep_mine")}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => resolveConflict("keepTheirs")}>
                  {copy("pswitch.conflict.keep_theirs")}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setConflictKeys(null)}>
                  {copy("pswitch.validate.go_back")}
                </Button>
              </div>
            </div>
          ) : null}

          {pendingIssues ? (
            <div className="rounded-lg border border-oai-amber-dark/30 bg-oai-amber-50 px-3 py-2.5 text-xs text-oai-amber-dark dark:border-oai-amber-dark/40 dark:bg-oai-amber-dark/15 dark:text-oai-amber-light">
              <p className="font-medium">{copy("pswitch.validate.title")}</p>
              <ul className="mt-1 list-inside list-disc space-y-0.5">
                {pendingIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
              <div className="mt-2 flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => setPendingIssues(null)}>
                  {copy("pswitch.validate.go_back")}
                </Button>
                <Button size="sm" disabled={saving} onClick={() => void save(true)}>
                  {copy("pswitch.validate.save_anyway")}
                </Button>
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="text-sm text-red-600 dark:text-red-400" role="alert">
              {error}
            </p>
          ) : null}
        </fieldset>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-oai-gray-100 px-5 py-3 dark:border-oai-gray-800">
          <p className="min-w-0 flex-1 basis-48 text-xs leading-5 text-oai-gray-500 dark:text-oai-gray-400">{copy(isEdit && appState?.current === editing?.id ? "pswitch.provider.save_effect_active" : "pswitch.provider.save_effect")}</p>
          <div className="ml-auto flex shrink-0 gap-2">
            <Button variant="secondary" size="sm" disabled={busy || saving} onClick={requestClose}>
              {copy("pswitch.action.cancel")}
            </Button>
            <Button size="sm" disabled={busy || loading || saving || !name.trim()} onClick={() => void save(false)}>
              {copy("pswitch.action.save")}
            </Button>
          </div>
        </div>
      <ConfirmModal open={discardOpen}
        title={copy("shared.unsaved.title")} description={copy("shared.unsaved.description")}
        confirmLabel={copy("shared.unsaved.discard")} cancelLabel={copy("shared.unsaved.keep_editing")}
        onConfirm={() => { setDiscardOpen(false); onClose(); }} onCancel={() => setDiscardOpen(false)} />

      <ProviderIconPicker
        open={iconPickerOpen}
        value={icon}
        color={iconColor}
        onPick={(picked, color) => {
          setIcon(picked);
          setIconColor(color);
          setIconPickerOpen(false);
        }}
        onClose={() => setIconPickerOpen(false)}
      />

      <EndpointSpeedTestDialog
        open={speedTestOpen}
        app={app}
        currentUrl={currentEndpoint}
        presetCandidates={endpointCandidates}
        onClose={closeSpeedTest}
      />
    </ModalFrame>
  );
}

export default ProviderEditDialog;
