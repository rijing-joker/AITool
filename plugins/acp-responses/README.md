# AiTool ACP Responses

This optional local library routes registered `acp/…` models on the core's `POST /v1/responses` endpoint to AiTool's native ACP bridge. The core authenticates the caller before dispatch and the bridge binds continuation to that caller, the active account, the selected model, and its instructions and tools.

Build from the checkout with Go 1.26.10 and a native CGO compiler using `sh plugins/acp-responses/build.sh`. Enable the Antigravity ACP upstream in AiTool and install the generated `aitool-acp-responses` library under **AI Proxy → Settings → Optional local server plugins**. Merge this configuration into the core's existing plugin configuration, substituting the actual absolute AiTool ACP directory.

```yaml
plugins:
  enabled: true
  configs:
    aitool-acp-responses:
      enabled: true
      bridge_profile: /absolute/path/to/.aitool/proxy/antigravity-acp
```

Use the regular AiTool client key and the model name listed under `/v1/models`. Use `previous_response_id` with new user input or a complete pending function-tool result batch. An existing Codex HTTP conversation can also continue using an exact full-history prefix. Use different client keys for independent callers. Live continuations expire in memory, and disabling ACP cancels its processes and invalidates IDs.

Supported modes include JSON, SSE and declared function tools. The bridge returns explicit capability errors for unsupported parameters, images, hosted tools and stored Responses. Use a Codex profile with `wire_api = "responses"` and `supports_websockets = false`. WebSocket and the `/responses/compact` endpoint are outside the native HTTP relay's contract.

Adapted from [EasyCLIProxyAPI v0.3.138](https://github.com/router-for-me/EasyCLIProxyAPI/tree/v0.3.138/plugins/acp-responses) under the MIT license.
