// Built-in provider presets, ported from cc-switch's src/config/*ProviderPresets.ts
// (official + community/relay templates; the sponsored-partner promotion
// catalog — affiliate links, prime badges — is intentionally not carried over).
//
// Each preset carries a `settingsConfig` template plus declarative
// `formFields` (the port of cc-switch's templateValues): the dashboard's
// add-provider dialog renders one input per field and writes values into the
// template at the dotted `path`, so presets stay data and the interaction
// mirrors the upstream dialog (preset cards → structured form → optional raw
// JSON editor).
//
// `name` is the English fallback; `nameKey`/`hintKey`/field `labelKey`s
// resolve through the dashboard copy registry. `color` keys into the
// dashboard's avatar palette. `group` drives the selector badge
// (official | community | local | custom). `endpointCandidates` seeds the endpoint
// speed-test dialog; `modelsUrl` overrides the model-list URL when the
// models endpoint lives on a different host than the API endpoint.
//
// Additive-app presets (opencode/openclaw/mcode) carry the wrapper shape
// documented in additive.js. Their `formFields` paths, though, address the
// FULL native document the dialog edits after the editor view loads:
// The container is `provider`, `models.providers`, or `custom_provider`.
// `$slot` is substituted by the dialog with the row/preset's slot key, and
// the sentinel `ADDITIVE_MODEL_POINTER`
// resolves to the app's default-model pointer path.

const CLAUDE_OFFICIAL = {
  id: "claude_official",
  name: "Anthropic Official",
  nameKey: "pswitch.preset.claude_official",
  hintKey: "pswitch.hint.claude_official",
  group: "official",
  icon: "sparkles",
  color: "orange",
  websiteUrl: "https://www.anthropic.com/claude-code",
  // Official plan: authenticated by the Claude login / OAuth token on the
  // machine, so the template carries no credentials (cc-switch does the same).
  settingsConfig: { env: {} },
  formFields: [],
};

// Community presets below are carried verbatim from cc-switch's MIT-licensed
// claudeProviderPresets.ts (affiliate parameters stripped), including their
// role-model mappings so Claude Code's /model menu keeps working per relay.
const CLAUDE_KIMI = {
  id: "claude_kimi",
  name: "Kimi",
  group: "community",
  icon: "moon",
  color: "indigo",
  websiteUrl: "https://platform.kimi.com",
  endpointCandidates: ["https://api.moonshot.cn/anthropic"],
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://api.moonshot.cn/anthropic",
      ANTHROPIC_AUTH_TOKEN: "",
      ANTHROPIC_MODEL: "kimi-k2.7-code",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "kimi-k2.7-code",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "kimi-k2.7-code",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "kimi-k2.7-code",
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "env.ANTHROPIC_AUTH_TOKEN",
      labelKey: "pswitch.field.api_key",
      placeholder: "sk-…",
      secret: true,
    },
  ],
};

const CLAUDE_DEEPSEEK = {
  id: "claude_deepseek",
  name: "DeepSeek",
  group: "community",
  icon: "waves",
  color: "blue",
  websiteUrl: "https://platform.deepseek.com",
  endpointCandidates: ["https://api.deepseek.com/anthropic"],
  // The Anthropic-compatible layer lives under /anthropic; /models is a
  // separate endpoint at the root (same note as cc-switch's preset).
  modelsUrl: "https://api.deepseek.com/models",
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic",
      ANTHROPIC_AUTH_TOKEN: "",
      ANTHROPIC_MODEL: "deepseek-v4-pro",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek-flash",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "deepseek-v4-pro",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "deepseek-v4-pro",
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "env.ANTHROPIC_AUTH_TOKEN",
      labelKey: "pswitch.field.api_key",
      placeholder: "sk-…",
      secret: true,
    },
  ],
};

const CLAUDE_MODELSCOPE = {
  id: "claude_modelscope",
  name: "ModelScope",
  group: "community",
  icon: "boxes",
  color: "violet",
  websiteUrl: "https://modelscope.cn",
  endpointCandidates: ["https://api-inference.modelscope.cn"],
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://api-inference.modelscope.cn",
      ANTHROPIC_AUTH_TOKEN: "",
      ANTHROPIC_MODEL: "ZhipuAI/GLM-5.2",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "ZhipuAI/GLM-5.2",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "ZhipuAI/GLM-5.2",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "ZhipuAI/GLM-5.2",
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "env.ANTHROPIC_AUTH_TOKEN",
      labelKey: "pswitch.field.api_key",
      placeholder: "ms-…",
      secret: true,
    },
  ],
};

const CLAUDE_COMMANDCODE = {
  id: "claude_commandcode",
  name: "Command Code",
  group: "community",
  icon: "square-terminal",
  color: "blue",
  websiteUrl: "https://commandcode.ai",
  endpointCandidates: ["https://api.commandcode.ai/provider"],
  // The Anthropic-compatible data plane lives under /provider; /models is
  // served on the sibling /provider/v1 (cc-switch 793e67d).
  modelsUrl: "https://api.commandcode.ai/provider/v1/models",
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://api.commandcode.ai/provider",
      ANTHROPIC_AUTH_TOKEN: "",
      ANTHROPIC_MODEL: "deepseek/deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek/deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "deepseek/deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "deepseek/deepseek-v4.1-flash",
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "env.ANTHROPIC_AUTH_TOKEN",
      labelKey: "pswitch.field.api_key",
      placeholder: "sk-…",
      secret: true,
    },
  ],
};

// MoArk (模力方舟) aggregator — cc-switch d4a2410. Claude Code rides the
// Anthropic-native entry; all four role slots pin deepseek-v4.1-flash.
const CLAUDE_MOARK = {
  id: "claude_moark",
  name: "MoArk",
  group: "community",
  icon: "layers",
  color: "blue",
  websiteUrl: "https://moark.com",
  endpointCandidates: ["https://moark.com/anthropic"],
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://moark.com/anthropic",
      ANTHROPIC_AUTH_TOKEN: "",
      ANTHROPIC_MODEL: "deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "deepseek-v4.1-flash",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "deepseek-v4.1-flash",
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "env.ANTHROPIC_AUTH_TOKEN",
      labelKey: "pswitch.field.api_key",
      placeholder: "sk-…",
      secret: true,
    },
  ],
};

// OpenCode Zen pay-as-you-go gateway — cc-switch 8569ddd. The endpoint only
// reads x-api-key (Bearer gets "Missing API key"), so the key lands in
// ANTHROPIC_API_KEY, not ANTHROPIC_AUTH_TOKEN.
const CLAUDE_ZEN = {
  id: "claude_opencode_zen",
  name: "OpenCode Zen",
  group: "community",
  icon: "cloud",
  color: "gray",
  websiteUrl: "https://opencode.ai/zen",
  endpointCandidates: ["https://opencode.ai/zen"],
  settingsConfig: {
    env: {
      ANTHROPIC_BASE_URL: "https://opencode.ai/zen",
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5",
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "env.ANTHROPIC_API_KEY",
      labelKey: "pswitch.field.api_key",
      placeholder: "sk-…",
      secret: true,
    },
  ],
};

const CLAUDE_CUSTOM = {
  id: "claude_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.claude_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    env: {
      ANTHROPIC_AUTH_TOKEN: "",
      ANTHROPIC_BASE_URL: "",
      ANTHROPIC_MODEL: "",
    },
  },
  formFields: [
    {
      id: "base_url",
      path: "env.ANTHROPIC_BASE_URL",
      labelKey: "pswitch.field.base_url",
      placeholder: "https://your-relay.example.com",
    },
    {
      id: "api_key",
      path: "env.ANTHROPIC_AUTH_TOKEN",
      labelKey: "pswitch.field.api_key",
      placeholder: "sk-…",
      secret: true,
    },
    {
      id: "model",
      path: "env.ANTHROPIC_MODEL",
      labelKey: "pswitch.field.model",
      placeholder: "",
      hintKey: "pswitch.field.model_hint",
    },
  ],
};

const CODEX_OFFICIAL = {
  id: "codex_official",
  name: "OpenAI Official (ChatGPT Login)",
  nameKey: "pswitch.preset.codex_official",
  hintKey: "pswitch.hint.codex_official",
  group: "official",
  icon: "terminal",
  color: "green",
  websiteUrl: "https://chatgpt.com/codex",
  settingsConfig: { auth: null, config: {} },
  formFields: [],
};

// Field set mirrors cc-switch's CodexFormFields: API Key, endpoint, default
// model — nothing else. wire_api stays "responses" in the template (cc-switch
// forces the same); relays that need another protocol are edited through the
// config editor. Relay display name, wire protocol and reasoning effort are
// template keys without dedicated inputs.
const CODEX_CUSTOM = {
  id: "codex_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.codex_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    auth: { OPENAI_API_KEY: "" },
    config: {
      model: "",
      model_provider: "custom",
      model_reasoning_effort: "high",
      model_providers: {
        custom: {
          name: "custom",
          base_url: "",
          wire_api: "responses",
        },
      },
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "auth.OPENAI_API_KEY",
      labelKey: "pswitch.field.api_key",
      placeholderKey: "pswitch.field.codex_key_placeholder",
      secret: true,
    },
    {
      id: "base_url",
      path: "config.model_providers.custom.base_url",
      labelKey: "pswitch.field.base_url",
      placeholder: "https://your-relay.example.com/v1",
    },
    {
      id: "model",
      path: "config.model",
      labelKey: "pswitch.field.default_model",
      placeholder: "",
      hintKey: "pswitch.field.default_model_hint",
    },
  ],
};

// Slot stays `custom` — the Codex projection pipeline hardcodes it (see the
// commandcode lesson); the relay name lives inside the table.
const CODEX_MOARK = {
  id: "codex_moark",
  name: "MoArk",
  group: "community",
  icon: "layers",
  color: "blue",
  websiteUrl: "https://moark.com",
  endpointCandidates: ["https://moark.com/v1"],
  meta: {
    codexCatalogModels: [
      { model: "deepseek-v4.1-flash", displayName: "DeepSeek V4.1 Flash", contextWindow: "1000000", inputModalities: ["text"], reasoningLevels: ["low", "high", "max"], defaultReasoningLevel: "high" },
      { model: "DeepSeek-V4-Pro-0813", displayName: "DeepSeek V4 Pro 0813", contextWindow: "1000000", inputModalities: ["text"], reasoningLevels: ["low", "medium", "high", "xhigh", "max"], defaultReasoningLevel: "high" },
      { model: "GLM-5.3", displayName: "GLM-5.3", contextWindow: "1048576", inputModalities: ["text"], reasoningLevels: ["none", "low", "medium", "high", "xhigh", "max"], defaultReasoningLevel: "high" },
      { model: "GLM-5.3-Flash", displayName: "GLM-5.3 Flash", contextWindow: "1000000", inputModalities: ["text", "image"], reasoningLevels: ["low", "high", "max"], defaultReasoningLevel: "high" },
      { model: "Kimi-K2.7-Code", displayName: "Kimi K2.7 Code", contextWindow: "262144", inputModalities: ["text", "image"], reasoningLevels: ["none", "minimal", "low", "medium", "high", "xhigh"], defaultReasoningLevel: "high" },
    ],
  },
  settingsConfig: {
    auth: { OPENAI_API_KEY: "" },
    config: {
      model: "deepseek-v4.1-flash",
      model_provider: "custom",
      model_reasoning_effort: "high",
      model_providers: {
        custom: {
          name: "moark",
          base_url: "https://moark.com/v1",
          wire_api: "responses",
        },
      },
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "auth.OPENAI_API_KEY",
      labelKey: "pswitch.field.api_key",
      placeholderKey: "pswitch.field.codex_key_placeholder",
      secret: true,
    },
    {
      id: "base_url",
      path: "config.model_providers.custom.base_url",
      labelKey: "pswitch.field.base_url",
      placeholder: "https://moark.com/v1",
    },
    {
      id: "model",
      path: "config.model",
      labelKey: "pswitch.field.default_model",
      placeholder: "deepseek-v4.1-flash",
      hintKey: "pswitch.field.default_model_hint",
    },
  ],
};

// Zen's /v1/responses plane; gpt-6-sol because Zen 403s gpt-5.6-sol
// (cc-switch 8569ddd, verified with a real key 2026-10-06).
const CODEX_ZEN = {
  id: "codex_opencode_zen",
  name: "OpenCode Zen",
  group: "community",
  icon: "cloud",
  color: "gray",
  websiteUrl: "https://opencode.ai/zen",
  endpointCandidates: ["https://opencode.ai/zen/v1"],
  settingsConfig: {
    auth: { OPENAI_API_KEY: "" },
    config: {
      model: "gpt-6-sol",
      model_provider: "custom",
      model_reasoning_effort: "high",
      model_providers: {
        custom: {
          name: "opencode_zen",
          base_url: "https://opencode.ai/zen/v1",
          wire_api: "responses",
        },
      },
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "auth.OPENAI_API_KEY",
      labelKey: "pswitch.field.api_key",
      placeholderKey: "pswitch.field.codex_key_placeholder",
      secret: true,
    },
    {
      id: "base_url",
      path: "config.model_providers.custom.base_url",
      labelKey: "pswitch.field.base_url",
      placeholder: "https://opencode.ai/zen/v1",
    },
    {
      id: "model",
      path: "config.model",
      labelKey: "pswitch.field.default_model",
      placeholder: "gpt-6-sol",
      hintKey: "pswitch.field.default_model_hint",
    },
  ],
};

const GEMINI_OFFICIAL = {
  id: "gemini_official",
  name: "Google Official",
  nameKey: "pswitch.preset.gemini_official",
  group: "official",
  icon: "gem",
  color: "sky",
  websiteUrl: "https://aistudio.google.com/",
  settingsConfig: { env: { GEMINI_API_KEY: "" } },
  formFields: [
    {
      id: "api_key",
      path: "env.GEMINI_API_KEY",
      labelKey: "pswitch.field.api_key",
      placeholder: "AIza…",
      secret: true,
    },
  ],
};

const GEMINI_CUSTOM = {
  id: "gemini_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.gemini_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    env: {
      GEMINI_API_KEY: "",
      GOOGLE_GEMINI_BASE_URL: "",
      GEMINI_MODEL: "",
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "env.GEMINI_API_KEY",
      labelKey: "pswitch.field.api_key",
      placeholder: "AIza…",
      secret: true,
    },
    {
      id: "base_url",
      path: "env.GOOGLE_GEMINI_BASE_URL",
      labelKey: "pswitch.field.base_url",
      placeholder: "https://your-relay.example.com",
    },
    {
      id: "model",
      path: "env.GEMINI_MODEL",
      labelKey: "pswitch.field.model",
      placeholder: "",
    },
  ],
};

// ---------------------------------------------------------------------------
// Additive apps (opencode / openclaw / mcode / hermes / pi / grokbuild) — see
// additive.js for the row wrapper shape. Community presets are carried from
// cc-switch's MIT-licensed per-app provider presets (affiliate parameters
// stripped, model lists trimmed to the rows these CLIs actively resolve
// today). mcode and pi have no default-model pointer — MiniMax Code and Pi
// own model selection — so their presets carry modelId only as entry
// metadata; grokbuild's pointer selects the provider table, not a model.
// ---------------------------------------------------------------------------

const OPENCODE_KIMI = {
  id: "opencode_kimi",
  name: "Kimi",
  group: "community",
  icon: "moon",
  color: "indigo",
  websiteUrl: "https://platform.kimi.com",
  endpointCandidates: ["https://api.moonshot.cn/v1"],
  settingsConfig: {
    slotKey: "kimi",
    modelId: "kimi/kimi-k2.7-code",
    provider: {
      npm: "@ai-sdk/openai-compatible",
      name: "Kimi",
      options: {
        baseURL: "https://api.moonshot.cn/v1",
        apiKey: "",
      },
      models: {
        "kimi-k2.7-code": { name: "Kimi K2.7 Code" },
        "kimi-k3": { name: "Kimi K3" },
        "kimi-k2.7-code-highspeed": { name: "Kimi K2.7 Code HighSpeed", limit: { context: 262144, output: 262144 } },
        "kimi-k2.6": { name: "Kimi K2.6", limit: { context: 262144, output: 262144 } },
      },
    },
  },
  formFields: [
    { id: "api_key", path: "provider.$slot.options.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "provider.$slot.options.baseURL", labelKey: "pswitch.field.base_url", placeholder: "https://api.moonshot.cn/v1" },
  ],
};

const OPENCODE_DEEPSEEK = {
  id: "opencode_deepseek",
  name: "DeepSeek",
  group: "community",
  icon: "waves",
  color: "blue",
  websiteUrl: "https://platform.deepseek.com",
  endpointCandidates: ["https://api.deepseek.com/v1"],
  settingsConfig: {
    slotKey: "deepseek",
    modelId: "deepseek/deepseek-chat",
    provider: {
      npm: "@ai-sdk/openai-compatible",
      name: "DeepSeek",
      options: {
        baseURL: "https://api.deepseek.com/v1",
        apiKey: "",
      },
      models: {
        "deepseek-chat": { name: "DeepSeek Chat" },
        "deepseek-reasoner": { name: "DeepSeek Reasoner" },
      },
    },
  },
  formFields: [
    { id: "api_key", path: "provider.$slot.options.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "provider.$slot.options.baseURL", labelKey: "pswitch.field.base_url", placeholder: "https://api.deepseek.com/v1" },
  ],
};

const OPENCODE_MODELSCOPE = {
  id: "opencode_modelscope",
  name: "ModelScope",
  group: "community",
  icon: "boxes",
  color: "violet",
  websiteUrl: "https://modelscope.cn",
  endpointCandidates: ["https://api-inference.modelscope.cn/v1"],
  settingsConfig: {
    slotKey: "modelscope",
    modelId: "modelscope/ZhipuAI/GLM-5.2",
    provider: {
      npm: "@ai-sdk/openai-compatible",
      name: "ModelScope",
      options: {
        baseURL: "https://api-inference.modelscope.cn/v1",
        apiKey: "",
      },
      models: {
        "ZhipuAI/GLM-5.2": { name: "GLM 5.2" },
        "ZhipuAI/GLM-5.1": { name: "GLM 5.1" },
      },
    },
  },
  formFields: [
    { id: "api_key", path: "provider.$slot.options.apiKey", labelKey: "pswitch.field.api_key", placeholder: "ms-…", secret: true },
    { id: "base_url", path: "provider.$slot.options.baseURL", labelKey: "pswitch.field.base_url", placeholder: "https://api-inference.modelscope.cn/v1" },
  ],
};

// MoArk on OpenCode — explicit limit.context per cc-switch d4a2410: OpenCode
// gates auto-compaction on it and treats a missing value as 0.
const OPENCODE_MOARK = {
  id: "opencode_moark",
  name: "MoArk",
  group: "community",
  icon: "layers",
  color: "blue",
  websiteUrl: "https://moark.com",
  endpointCandidates: ["https://api.moark.com/v1"],
  settingsConfig: {
    slotKey: "moark",
    modelId: "moark/deepseek-v4.1-flash",
    provider: {
      npm: "@ai-sdk/openai-compatible",
      name: "MoArk",
      options: {
        baseURL: "https://api.moark.com/v1",
        apiKey: "",
      },
      models: {
        "deepseek-v4.1-flash": { name: "DeepSeek V4.1 Flash", reasoning: true, limit: { context: 1000000, output: 384000 } },
        "DeepSeek-V4-Pro-0813": { name: "DeepSeek V4 Pro", reasoning: true, limit: { context: 1000000, output: 384000 } },
        "GLM-5.3": { name: "GLM-5.3", reasoning: true, limit: { context: 1048576, output: 131072 } },
        "GLM-5.3-Flash": { name: "GLM-5.3-Flash", reasoning: true, limit: { context: 1000000, output: 128000 } },
        "kimi-k3.1-pro": { name: "Kimi K3.1 Pro", reasoning: true, limit: { context: 1048576, output: 131072 } },
        "qwen3.8-max": { name: "Qwen3.8 Max", reasoning: true, limit: { context: 1000000, output: 65536 } },
      },
    },
  },
  formFields: [
    { id: "api_key", path: "provider.$slot.options.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "provider.$slot.options.baseURL", labelKey: "pswitch.field.base_url", placeholder: "https://api.moark.com/v1" },
  ],
};

const OPENCODE_CUSTOM = {
  id: "opencode_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.opencode_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    slotKey: "custom",
    modelId: "",
    provider: {
      npm: "@ai-sdk/openai-compatible",
      name: "custom",
      options: { baseURL: "", apiKey: "" },
      models: {},
    },
  },
  formFields: [
    { id: "api_key", path: "provider.$slot.options.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "provider.$slot.options.baseURL", labelKey: "pswitch.field.base_url", placeholder: "https://your-relay.example.com/v1" },
    {
      id: "model",
      path: "ADDITIVE_MODEL_POINTER",
      labelKey: "pswitch.field.default_model",
      placeholder: "",
      hintKey: "pswitch.field.additive_model_hint",
    },
  ],
};

const OPENCLAW_KIMI = {
  id: "openclaw_kimi",
  name: "Kimi",
  group: "community",
  icon: "moon",
  color: "indigo",
  websiteUrl: "https://platform.kimi.com",
  endpointCandidates: ["https://api.moonshot.cn/v1"],
  settingsConfig: {
    slotKey: "kimi",
    modelId: "kimi/kimi-k2.7-code",
    provider: {
      baseUrl: "https://api.moonshot.cn/v1",
      apiKey: "",
      api: "openai-completions",
      models: [
        { id: "kimi-k2.7-code", name: "Kimi K2.7 Code", contextWindow: 262144 },
        { id: "kimi-k3", name: "Kimi K3", contextWindow: 1048576 },
        { id: "kimi-k2.7-code-highspeed", name: "Kimi K2.7 Code HighSpeed", contextWindow: 262144, maxTokens: 262144 },
        { id: "kimi-k2.6", name: "Kimi K2.6", contextWindow: 262144 },
      ],
    },
  },
  formFields: [
    { id: "api_key", path: "models.providers.$slot.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "models.providers.$slot.baseUrl", labelKey: "pswitch.field.base_url", placeholder: "https://api.moonshot.cn/v1" },
  ],
};

const OPENCLAW_DEEPSEEK = {
  id: "openclaw_deepseek",
  name: "DeepSeek",
  group: "community",
  icon: "waves",
  color: "blue",
  websiteUrl: "https://platform.deepseek.com",
  endpointCandidates: ["https://api.deepseek.com/v1"],
  settingsConfig: {
    slotKey: "deepseek",
    modelId: "deepseek/deepseek-chat",
    provider: {
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "",
      api: "openai-completions",
      models: [
        { id: "deepseek-chat", name: "DeepSeek Chat" },
        { id: "deepseek-reasoner", name: "DeepSeek Reasoner", reasoning: true },
      ],
    },
  },
  formFields: [
    { id: "api_key", path: "models.providers.$slot.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "models.providers.$slot.baseUrl", labelKey: "pswitch.field.base_url", placeholder: "https://api.deepseek.com/v1" },
  ],
};

const OPENCLAW_MOARK = {
  id: "openclaw_moark",
  name: "MoArk",
  group: "community",
  icon: "layers",
  color: "blue",
  websiteUrl: "https://moark.com",
  endpointCandidates: ["https://api.moark.com/v1"],
  settingsConfig: {
    slotKey: "moark",
    modelId: "moark/deepseek-v4.1-flash",
    provider: {
      baseUrl: "https://api.moark.com/v1",
      apiKey: "",
      api: "openai-completions",
      models: [
        { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", reasoning: true, contextWindow: 1000000, maxTokens: 384000 },
        { id: "DeepSeek-V4-Pro-0813", name: "DeepSeek V4 Pro 0813", reasoning: true, contextWindow: 1000000, maxTokens: 384000 },
        { id: "GLM-5.3", name: "GLM-5.3", reasoning: true, contextWindow: 1048576, maxTokens: 131072 },
        { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", reasoning: true, input: ["text", "image"], contextWindow: 1048576, maxTokens: 131072 },
        { id: "Kimi-K2.7-Code", name: "Kimi K2.7 Code", reasoning: true, input: ["text", "image"], contextWindow: 262144, maxTokens: 262144 },
        { id: "qwen3.8-max", name: "Qwen3.8 Max", reasoning: true, contextWindow: 1000000, maxTokens: 65536 },
        { id: "GLM-5.3-Flash", name: "GLM-5.3-Flash", reasoning: true, input: ["text", "image"], contextWindow: 1000000, maxTokens: 128000 },
        { id: "MiniMax-M3", name: "MiniMax-M3", reasoning: true, input: ["text", "image"], contextWindow: 1000000 },
        { id: "qwen3.8-flash", name: "Qwen3.8 Flash", reasoning: true, contextWindow: 1000000 },
        { id: "Step-3.7-Flash", name: "Step 3.7 Flash", reasoning: true, input: ["text", "image"], contextWindow: 256000 },
      ],
    },
  },
  formFields: [
    { id: "api_key", path: "models.providers.$slot.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "models.providers.$slot.baseUrl", labelKey: "pswitch.field.base_url", placeholder: "https://api.moark.com/v1" },
  ],
};

const OPENCLAW_CUSTOM = {
  id: "openclaw_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.openclaw_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    slotKey: "custom",
    modelId: "",
    provider: {
      baseUrl: "",
      apiKey: "",
      api: "openai-completions",
      models: [],
    },
  },
  formFields: [
    { id: "api_key", path: "models.providers.$slot.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "models.providers.$slot.baseUrl", labelKey: "pswitch.field.base_url", placeholder: "https://your-relay.example.com/v1" },
    {
      id: "model",
      path: "ADDITIVE_MODEL_POINTER",
      labelKey: "pswitch.field.default_model",
      placeholder: "",
      hintKey: "pswitch.field.additive_model_hint",
    },
  ],
};

const MCODE_MINIMAX = {
  id: "mcode_minimax",
  name: "MiniMax Official",
  nameKey: "pswitch.preset.mcode_minimax",
  // Community (not official): MiniMax Code has no login flow — the official
  // service still authenticates by Console API key, and the key/endpoint
  // fields must stay visible in the add dialog.
  group: "community",
  icon: "sparkles",
  color: "amber",
  websiteUrl: "https://www.minimax.io",
  endpointCandidates: ["https://api.minimax.cn/anthropic"],
  settingsConfig: {
    slotKey: "minimax",
    provider: {
      name: "MiniMax",
      kind: "custom",
      enabled: true,
      api: "anthropic-messages",
      options: {
        baseURL: "https://api.minimax.cn/anthropic",
        apiKey: "",
      },
      models: {
        "MiniMax-M3": { name: "MiniMax M3" },
      },
    },
  },
  formFields: [
    { id: "api_key", path: "custom_provider.$slot.options.apiKey", labelKey: "pswitch.field.api_key", placeholder: "ey-…", secret: true },
    { id: "base_url", path: "custom_provider.$slot.options.baseURL", labelKey: "pswitch.field.base_url", placeholder: "https://api.minimax.cn/anthropic" },
  ],
};

const MCODE_CUSTOM = {
  id: "mcode_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.mcode_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    slotKey: "custom",
    provider: {
      name: "custom",
      kind: "custom",
      enabled: true,
      api: "anthropic-messages",
      options: { baseURL: "", apiKey: "" },
      models: {},
    },
  },
  formFields: [
    { id: "api_key", path: "custom_provider.$slot.options.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
    { id: "base_url", path: "custom_provider.$slot.options.baseURL", labelKey: "pswitch.field.base_url", placeholder: "https://your-relay.example.com" },
  ],
};

// ---------------------------------------------------------------------------
// Hermes (cc-switch's hermesProviderPresets, affiliate links stripped, model
// lists trimmed): providers live in ~/.hermes/config.yaml's custom_providers
// list keyed by the entry `name`, and the switch updates the top-level
// `model.default`/`model.provider` pointers (see additive.js). api_mode is
// carried per preset and editable through the YAML editor.
// ---------------------------------------------------------------------------

const HERMES_FORM_FIELDS = [
  { id: "api_key", path: "custom_providers.$slot.api_key", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
  { id: "base_url", path: "custom_providers.$slot.base_url", labelKey: "pswitch.field.base_url", placeholder: "https://your-relay.example.com/v1" },
  { id: "model", path: "custom_providers.$slot.model", labelKey: "pswitch.field.model", placeholder: "" },
];

const HERMES_NOUS = {
  id: "hermes_nous",
  name: "Nous Research",
  // Community (not official): the inference API authenticates by API key, so
  // the key/endpoint fields must stay visible in the add dialog.
  group: "community",
  icon: "sparkles",
  color: "violet",
  websiteUrl: "https://nousresearch.com",
  endpointCandidates: ["https://inference-api.nousresearch.com/v1"],
  settingsConfig: {
    slotKey: "aitool-nous",
    modelId: "Hermes-4-405B",
    provider: {
      name: "aitool-nous",
      base_url: "https://inference-api.nousresearch.com/v1",
      api_key: "",
      api_mode: "chat_completions",
      model: "Hermes-4-405B",
    },
  },
  formFields: HERMES_FORM_FIELDS,
};

const HERMES_KIMI = {
  id: "hermes_kimi",
  name: "Kimi",
  group: "community",
  icon: "moon",
  color: "indigo",
  websiteUrl: "https://platform.kimi.com",
  endpointCandidates: ["https://api.moonshot.cn/v1"],
  settingsConfig: {
    slotKey: "kimi",
    modelId: "kimi-k2.7-code",
    provider: {
      name: "kimi",
      base_url: "https://api.moonshot.cn/v1",
      api_key: "",
      api_mode: "chat_completions",
      model: "kimi-k2.7-code",
    },
  },
  formFields: HERMES_FORM_FIELDS,
};

const HERMES_DEEPSEEK = {
  id: "hermes_deepseek",
  name: "DeepSeek",
  group: "community",
  icon: "waves",
  color: "blue",
  websiteUrl: "https://platform.deepseek.com",
  endpointCandidates: ["https://api.deepseek.com"],
  settingsConfig: {
    slotKey: "aitool-deepseek",
    modelId: "deepseek-v4-pro",
    provider: {
      name: "aitool-deepseek",
      base_url: "https://api.deepseek.com",
      api_key: "",
      api_mode: "chat_completions",
      model: "deepseek-v4-pro",
    },
  },
  formFields: HERMES_FORM_FIELDS,
};

const HERMES_MODELSCOPE = {
  id: "hermes_modelscope",
  name: "ModelScope",
  group: "community",
  icon: "boxes",
  color: "violet",
  websiteUrl: "https://modelscope.cn",
  endpointCandidates: ["https://api-inference.modelscope.cn/v1"],
  settingsConfig: {
    slotKey: "modelscope",
    modelId: "ZhipuAI/GLM-5.2",
    provider: {
      name: "modelscope",
      base_url: "https://api-inference.modelscope.cn/v1",
      api_key: "",
      api_mode: "chat_completions",
      model: "ZhipuAI/GLM-5.2",
    },
  },
  formFields: HERMES_FORM_FIELDS,
};

const HERMES_CUSTOM = {
  id: "hermes_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.hermes_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    slotKey: "custom",
    modelId: "",
    provider: {
      name: "custom",
      base_url: "",
      api_key: "",
      api_mode: "chat_completions",
      model: "",
    },
  },
  formFields: HERMES_FORM_FIELDS,
};

// ---------------------------------------------------------------------------
// Pi (cc-switch's piProviderPresets, trimmed): providers are entries of
// ~/.pi/agent/models.json's `providers` dict; enabling = the entry exists.
// Pi owns defaultProvider/defaultModel itself, so there is no pointer to
// write and the model rides in the entry's models[0].id.
// ---------------------------------------------------------------------------

const PI_FORM_FIELDS = [
  { id: "api_key", path: "providers.$slot.apiKey", labelKey: "pswitch.field.api_key", placeholder: "sk-…", secret: true },
  { id: "base_url", path: "providers.$slot.baseUrl", labelKey: "pswitch.field.base_url", placeholder: "https://your-relay.example.com/v1" },
  { id: "model", path: "providers.$slot.models.0.id", labelKey: "pswitch.field.model", placeholder: "" },
];

const PI_KIMI = {
  id: "pi_kimi",
  name: "Kimi",
  group: "community",
  icon: "moon",
  color: "indigo",
  websiteUrl: "https://platform.kimi.com",
  endpointCandidates: ["https://api.moonshot.cn/v1"],
  settingsConfig: {
    slotKey: "kimi",
    modelId: "kimi-k2.7-code",
    provider: {
      name: "Kimi",
      baseUrl: "https://api.moonshot.cn/v1",
      api: "openai-completions",
      apiKey: "",
      models: [
        { id: "kimi-k2.7-code", name: "Kimi K2.7 Code" },
        { id: "kimi-k3", name: "Kimi K3", reasoning: true },
        { id: "kimi-k2.7-code-highspeed", name: "Kimi K2.7 Code HighSpeed" },
        { id: "kimi-k2.6", name: "Kimi K2.6" },
      ],
    },
  },
  formFields: PI_FORM_FIELDS,
};

const PI_DEEPSEEK = {
  id: "pi_deepseek",
  name: "DeepSeek",
  group: "community",
  icon: "waves",
  color: "blue",
  websiteUrl: "https://platform.deepseek.com",
  endpointCandidates: ["https://api.deepseek.com/v1"],
  settingsConfig: {
    slotKey: "deepseek",
    modelId: "deepseek-v4-pro",
    provider: {
      name: "DeepSeek",
      baseUrl: "https://api.deepseek.com/v1",
      api: "openai-completions",
      apiKey: "",
      models: [
        { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", reasoning: true },
        { id: "deepseek-flash", name: "DeepSeek Flash", reasoning: true },
      ],
    },
  },
  formFields: PI_FORM_FIELDS,
};

const PI_MODELSCOPE = {
  id: "pi_modelscope",
  name: "ModelScope",
  group: "community",
  icon: "boxes",
  color: "violet",
  websiteUrl: "https://modelscope.cn",
  endpointCandidates: ["https://api-inference.modelscope.cn/v1"],
  settingsConfig: {
    slotKey: "modelscope",
    modelId: "ZhipuAI/GLM-5.2",
    provider: {
      name: "ModelScope",
      baseUrl: "https://api-inference.modelscope.cn/v1",
      api: "openai-completions",
      apiKey: "",
      models: [{ id: "ZhipuAI/GLM-5.2", name: "GLM 5.2" }],
    },
  },
  formFields: PI_FORM_FIELDS,
};

// MoArk on Pi — aggregator gateway, so thinking tiers stay upstream-native
// (cc-switch leaves them {} for the same reason).
const PI_MOARK = {
  id: "pi_moark",
  name: "MoArk",
  group: "community",
  icon: "layers",
  color: "blue",
  websiteUrl: "https://moark.com",
  endpointCandidates: ["https://api.moark.com/v1"],
  settingsConfig: {
    slotKey: "moark",
    modelId: "deepseek-v4.1-flash",
    provider: {
      name: "MoArk",
      baseUrl: "https://api.moark.com/v1",
      api: "openai-completions",
      apiKey: "",
      models: [
        { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
        { id: "DeepSeek-V4-Pro-0813", name: "DeepSeek V4 Pro 0813" },
        { id: "GLM-5.3", name: "GLM-5.3" },
        { id: "GLM-5.3-Flash", name: "GLM-5.3 Flash" },
        { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
        { id: "qwen3.8-max", name: "Qwen3.8 Max" },
        { id: "qwen3.8-flash", name: "Qwen3.8 Flash" },
        { id: "MiniMax-M3", name: "MiniMax M3" },
        { id: "Step-3.7-Flash", name: "Step 3.7 Flash" },
      ],
    },
  },
  formFields: PI_FORM_FIELDS,
};

// Volcengine Agent / Coding Plans on Pi — separate plan endpoints
// (cc-switch 3e566a3: Agent Plan used to point at the Coding Plan URL).
const PI_VOLCENGINE_AGENT_PLAN = {
  id: "pi_volcengine_agentplan",
  name: "Volcengine Agent Plan",
  group: "official",
  icon: "cloud",
  color: "blue",
  websiteUrl: "https://www.volcengine.com/activity/agentplan",
  endpointCandidates: ["https://ark.cn-beijing.volces.com/api/plan/v3"],
  settingsConfig: {
    slotKey: "volcengine-agentplan",
    modelId: "ark-code-latest",
    provider: {
      name: "Volcengine Agent Plan",
      baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
      api: "openai-completions",
      apiKey: "",
      models: [{ id: "ark-code-latest", name: "Ark Code Latest", reasoning: true }],
    },
  },
  formFields: PI_FORM_FIELDS,
};

const PI_VOLCENGINE_CODING_PLAN = {
  id: "pi_volcengine_codingplan",
  name: "Volcengine Coding Plan",
  group: "official",
  icon: "cloud",
  color: "blue",
  websiteUrl: "https://www.volcengine.com/activity/codingplan",
  endpointCandidates: ["https://ark.cn-beijing.volces.com/api/coding/v3"],
  settingsConfig: {
    slotKey: "volcengine-codingplan",
    modelId: "ark-code-latest",
    provider: {
      name: "Volcengine Coding Plan",
      baseUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
      api: "openai-completions",
      apiKey: "",
      models: [{ id: "ark-code-latest", name: "Ark Code Latest", reasoning: true }],
    },
  },
  formFields: PI_FORM_FIELDS,
};

const PI_CUSTOM = {
  id: "pi_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.pi_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: {
    slotKey: "custom",
    modelId: "",
    provider: {
      name: "custom",
      baseUrl: "",
      api: "openai-completions",
      apiKey: "",
      models: [{ id: "" }],
    },
  },
  formFields: PI_FORM_FIELDS,
};

// ---------------------------------------------------------------------------
// Grok Build (cc-switch's grokBuildProviderPresets, trimmed): providers are
// [model."<key>"] tables in ~/.grok/config.toml and [models] default points
// at the table name. Only aggregators/relays carry grok models; api_backend
// stays "responses" (cc-switch's form pins it the same way).
// ---------------------------------------------------------------------------

const GROKBUILD_FORM_FIELDS = [
  { id: "api_key", path: "model.$slot.api_key", labelKey: "pswitch.field.api_key", placeholder: "xai-…", secret: true },
  { id: "base_url", path: "model.$slot.base_url", labelKey: "pswitch.field.base_url", placeholder: "https://your-relay.example.com/v1" },
  { id: "model", path: "model.$slot.model", labelKey: "pswitch.field.model", placeholder: "" },
];

function grokbuildWrapper(slotKey, displayName, baseUrl, model) {
  return {
    slotKey,
    modelId: model,
    provider: {
      name: displayName,
      model,
      base_url: baseUrl,
      api_key: "",
      api_backend: "responses",
      context_window: 500000,
    },
  };
}

const GROKBUILD_XAI = {
  id: "grokbuild_xai",
  name: "xAI (Grok)",
  group: "community",
  icon: "terminal",
  color: "gray",
  websiteUrl: "https://x.ai/api",
  endpointCandidates: ["https://api.x.ai/v1"],
  settingsConfig: grokbuildWrapper("xai", "xAI (Grok)", "https://api.x.ai/v1", "grok-4.7"),
  formFields: GROKBUILD_FORM_FIELDS,
};

const GROKBUILD_OPENROUTER = {
  id: "grokbuild_openrouter",
  name: "OpenRouter",
  group: "community",
  icon: "globe",
  color: "indigo",
  websiteUrl: "https://openrouter.ai",
  endpointCandidates: ["https://openrouter.ai/api/v1"],
  settingsConfig: grokbuildWrapper("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "x-ai/grok-4.7"),
  formFields: GROKBUILD_FORM_FIELDS,
};

const GROKBUILD_CUSTOM = {
  id: "grokbuild_custom",
  name: "Custom Relay",
  nameKey: "pswitch.preset.grokbuild_custom",
  group: "custom",
  icon: "shuffle",
  color: "blue",
  settingsConfig: grokbuildWrapper("custom", "custom", "", ""),
  formFields: GROKBUILD_FORM_FIELDS,
};

// Command Code's Codex endpoint: the Responses API lives under /provider/v1.
// Claude-family models are only served on /provider/v1/messages, so the
// default catalog is limited to the models accepted by /provider/v1/responses
// (cc-switch 793e67d) — the model dropdown still fetches the live list.
// The provider block must live in the `custom` slot: the Codex projection
// (targets.js projectCodex / floor.js CODEX_PROVIDER_TABLE) owns
// [model_providers.custom] exclusively and applyCodexRouteAuth injects the
// relay key only there — an arbitrary slot name would switch to a dangling
// model_provider pointer with no table and no credentials.
const CODEX_COMMANDCODE = {
  id: "codex_commandcode",
  name: "Command Code",
  group: "community",
  icon: "square-terminal",
  color: "blue",
  websiteUrl: "https://commandcode.ai",
  endpointCandidates: ["https://api.commandcode.ai/provider/v1"],
  settingsConfig: {
    auth: { OPENAI_API_KEY: "" },
    config: {
      model: "deepseek/deepseek-v4.1-flash",
      model_provider: "custom",
      model_reasoning_effort: "high",
      model_providers: {
        custom: {
          name: "command_code",
          base_url: "https://api.commandcode.ai/provider/v1",
          wire_api: "responses",
        },
      },
    },
  },
  formFields: [
    {
      id: "api_key",
      path: "auth.OPENAI_API_KEY",
      labelKey: "pswitch.field.api_key",
      placeholderKey: "pswitch.field.codex_key_placeholder",
      secret: true,
    },
    {
      id: "model",
      path: "config.model",
      labelKey: "pswitch.field.default_model",
      placeholder: "",
      hintKey: "pswitch.field.default_model_hint",
    },
  ],
};

const localPresets = require("./local-presets");

// Kimi Code presets: the native provider node (protocol, endpoint, key) plus
// the model aliases table — each alias needs the model id and a positive
// context length (cc-switch derives its kimi presets from the Pi catalog).
const KIMI_MOONSHOT_MODELS = {
  "kimi-k2.7-code": { model: "kimi-k2.7-code", max_context_size: 262144, capabilities: ["tool_use"] },
  "kimi-k3": { model: "kimi-k3", max_context_size: 262144, capabilities: ["tool_use"] },
};
const KIMI_MOONSHOT = {
  id: "kimi_moonshot",
  name: "Kimi 开放平台",
  group: "community",
  icon: "moon",
  color: "indigo",
  websiteUrl: "https://platform.kimi.com",
  settingsConfig: {
    slotKey: "kimi",
    provider: { type: "openai", base_url: "https://api.moonshot.cn/v1", api_key: "" },
    models: KIMI_MOONSHOT_MODELS,
  },
  formFields: [
    { id: "type", path: "provider.type", labelKey: "pswitch.kimi.protocol.label", type: "select", options: ["kimi", "openai", "openai_responses", "anthropic", "google-genai", "vertexai"].map(value => ({ value, labelKey: `pswitch.kimi.protocol.${value.replace(/-/g, "_")}` })) },
    { id: "api_key", path: "provider.api_key", labelKey: "pswitch.field.api_key", secret: true },
    { id: "base_url", path: "provider.base_url", labelKey: "pswitch.field.base_url", placeholder: "https://api.moonshot.cn/v1" },
  ],
};
const KIMI_MOONSHOT_GLOBAL = {
  ...KIMI_MOONSHOT,
  id: "kimi_moonshot_global",
  name: "Kimi (Global)",
  websiteUrl: "https://platform.moonshot.ai",
  endpointCandidates: ["https://api.moonshot.ai/v1"],
  settingsConfig: {
    slotKey: "kimi-global",
    provider: { type: "openai", base_url: "https://api.moonshot.ai/v1", api_key: "" },
    models: KIMI_MOONSHOT_MODELS,
  },
  formFields: KIMI_MOONSHOT.formFields,
};
const KIMI_CUSTOM = {
  id: "kimi_custom",
  nameKey: "pswitch.preset.custom",
  group: "custom",
  icon: "moon",
  color: "indigo",
  settingsConfig: {
    slotKey: "",
    provider: { type: "openai", base_url: "", api_key: "" },
    models: {},
  },
  formFields: [
    { id: "slot_key", path: "slotKey", labelKey: "pswitch.field.provider_key", placeholder: "my-provider" },
    { id: "type", path: "provider.type", labelKey: "pswitch.kimi.protocol.label", type: "select", options: ["kimi", "openai", "openai_responses", "anthropic", "google-genai", "vertexai"].map(value => ({ value, labelKey: `pswitch.kimi.protocol.${value.replace(/-/g, "_")}` })) },
    { id: "api_key", path: "provider.api_key", labelKey: "pswitch.field.api_key", secret: true },
    { id: "base_url", path: "provider.base_url", labelKey: "pswitch.field.base_url", placeholder: "https://api.moonshot.cn/v1" },
  ],
};


const PRESETS = {
  claude: [CLAUDE_OFFICIAL, CLAUDE_KIMI, CLAUDE_DEEPSEEK, CLAUDE_MODELSCOPE, CLAUDE_COMMANDCODE, CLAUDE_MOARK, CLAUDE_ZEN, ...localPresets.claude, CLAUDE_CUSTOM],
  codex: [CODEX_OFFICIAL, CODEX_COMMANDCODE, CODEX_MOARK, CODEX_ZEN, ...localPresets.codex, CODEX_CUSTOM],
  agy: [
    { id: "agy_official", name: "Antigravity", group: "official", icon: "gem", color: "sky", settingsConfig: { env: {}, config: { model: { name: "" } } }, formFields: [{ id: "model", path: "config.model.name", labelKey: "pswitch.field.default_model", placeholder: "" }] },
    { id: "agy_custom", nameKey: "pswitch.preset.custom", group: "custom", icon: "gem", color: "sky", settingsConfig: { env: { GEMINI_API_KEY: "", GOOGLE_GEMINI_BASE_URL: "" }, config: { model: { name: "" } } }, formFields: [
      { id: "api_key", path: "env.GEMINI_API_KEY", labelKey: "pswitch.field.api_key", secret: true },
      { id: "base_url", path: "env.GOOGLE_GEMINI_BASE_URL", labelKey: "pswitch.field.base_url", placeholder: "https://generativelanguage.googleapis.com" },
      { id: "model", path: "config.model.name", labelKey: "pswitch.field.default_model", placeholder: "" },
    ] },
  ],
  gemini: [GEMINI_OFFICIAL, GEMINI_CUSTOM],
  opencode: [OPENCODE_KIMI, OPENCODE_DEEPSEEK, OPENCODE_MODELSCOPE, OPENCODE_MOARK, ...localPresets.opencode, OPENCODE_CUSTOM],
  openclaw: [OPENCLAW_KIMI, OPENCLAW_DEEPSEEK, OPENCLAW_MOARK, OPENCLAW_CUSTOM],
  mcode: [MCODE_MINIMAX, MCODE_CUSTOM],
  hermes: [HERMES_NOUS, HERMES_KIMI, HERMES_DEEPSEEK, HERMES_MODELSCOPE, HERMES_CUSTOM],
  pi: [PI_KIMI, PI_DEEPSEEK, PI_MODELSCOPE, PI_VOLCENGINE_AGENT_PLAN, PI_VOLCENGINE_CODING_PLAN, PI_MOARK, PI_CUSTOM],
  grokbuild: [GROKBUILD_XAI, GROKBUILD_OPENROUTER, GROKBUILD_CUSTOM],
  kimi: [KIMI_MOONSHOT, KIMI_MOONSHOT_GLOBAL, KIMI_CUSTOM],
};

PRESETS.omp = PRESETS.pi.map(row => ({ ...row, id: row.id.replace(/^pi_/, "omp_") }));
PRESETS.dsh = [PI_DEEPSEEK, PI_CUSTOM].map(row => {
  const entry = structuredClone(row.settingsConfig.provider);
  entry.baseURL = entry.baseUrl; delete entry.baseUrl;
  entry.displayName = entry.name; delete entry.name;
  entry.models = entry.models.map(model => ({ ...model, contextWindow: model.contextWindow || 128000, maxTokens: model.maxTokens || 8192, input: ["text"] }));
  return { ...row, id: row.id.replace(/^pi_/, "dsh_"), settingsConfig: { ...row.settingsConfig, provider: entry }, formFields: row.formFields.map(field => ({ ...field, path: field.path.replace("baseUrl", "baseURL") })) };
});

for (const app of require("./qoder").apps) PRESETS[app] = [{
  id: `${app}_custom`, nameKey: "pswitch.preset.custom", group: "custom", icon: "boxes",
  settingsConfig: { slotKey: "custom", provider: { type: "openai-compatible", protocol: "openai", baseUrl: "", apiKey: "", model: "" } },
  formFields: [
    { id: "base_url", path: "providers.$slot.baseUrl", labelKey: "pswitch.field.endpoint" },
    { id: "api_key", path: "providers.$slot.apiKey", labelKey: "pswitch.field.api_key", secret: true },
    { id: "model", path: "providers.$slot.model", labelKey: "pswitch.field.default_model" },
    { id: "protocol", type: "select", path: "providers.$slot.protocol", labelKey: "pswitch.advanced.api_format",
      options: [["openai", "openai_chat"], ["openai-responses", "openai_responses"], ["anthropic", "anthropic"]]
        .map(([value, label]) => ({ value, labelKey: `pswitch.advanced.format_${label}` })) },
  ],
}];

function listPresets(app) {
  const preset = require("./opencode-free-preset").freePreset(app);
  const items = PRESETS[app] || [];
  return preset ? [...items.filter((item) => item.group !== "custom"), preset, ...items.filter((item) => item.group === "custom")] : items;
}

function getPreset(app, presetId) {
  return listPresets(app).find((preset) => preset.id === presetId) || null;
}

// Fields used by the edit dialog for providers not created from a known
// preset (or created before presets carried formFields): the per-app default
// field set, matching what the custom templates own.
function defaultFormFields(app) {
  const custom = PRESETS[app]?.find((preset) => preset.group === "custom");
  return custom ? custom.formFields : [];
}

module.exports = { listPresets, getPreset, defaultFormFields, PRESETS };
