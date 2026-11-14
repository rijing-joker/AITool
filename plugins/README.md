# Optional local core plugins

Source adaptations of EasyCLIProxyAPI plugins, verified against the external CLIProxyAPI **8.0.69** core. Both plugins are opt-in; installing a library creates a disabled native configuration. No plugin or core binary is included in AiTool npm or desktop bundles.

- [semantic-router](semantic-router/README.zh-CN.md): routes an explicit `semantic-auto` alias through an existing classifier and verified candidates. Explicit concrete model requests bypass classification. Classifier calls use the core's existing credentials and accounting.
- [weekly-reset-priority](weekly-reset-priority/README.zh-CN.md): selects the soonest verified weekly reset within the core's eligible highest-priority Codex OAuth candidates. Missing/expired quota and unsupported candidates fall back to the core scheduler.

Build on the destination OS/architecture with Go 1.26.10 and a C compiler. Run `GOTOOLCHAIN=go1.26.10 bash build.sh` in either directory. Go downloads the pinned SDK for build-time use; build outputs and caches remain ignored. Linux amd64 libraries and real core integration were tested; macOS/Windows native builds were not available in this environment.

Install the resulting `.so`/`.dylib`/`.dll` through **AI Proxy → Settings → Local core plugins**, then explicitly enable the global switch and edit the selected plugin's native configuration JSON. The live list supplies its field metadata and effective status. A core restart may be required to load a newly installed library. Do not rename a library from another OS or replace an existing installed filename.

Upstream attribution and licenses are preserved in each directory. There is no plugin store registration, release or publishing automation.
