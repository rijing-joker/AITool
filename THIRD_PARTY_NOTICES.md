# Third-Party Notices

This project includes third-party assets and code. The following notices apply.

## AiTool integration code

| Source | Use in AiTool | License / reference |
| --- | --- | --- |
| [TokenTracker](https://github.com/xiufengsun/TokenTracker) | CLI, analytics, dashboard and platform apps | MIT; root [LICENSE](./LICENSE) |
| [EasyCLIProxyAPI](https://github.com/router-for-me/EasyCLIProxyAPI) / [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | Management/UI reference and external inference core | MIT upstream; core is downloaded separately, not linked or vendored into npm/native artifacts |
| [cc-switch](https://github.com/farion1231/cc-switch) | Node ports of configuration, sessions and account behavior | MIT upstream; fixed snapshots documented in [integration records](./docs/README.md) |
| [opencode-free-bridge](https://github.com/azrinaldi/opencode-free-bridge) (`f3e1c5a`) | Adapted protocol/session/tool helpers in `src/lib/proxy/opencode-free/` | Copyright © 2026 azrinaldi; [retained MIT license](./src/lib/proxy/opencode-free/LICENSE) |
| [Magpie](https://github.com/yetone/magpie) (`86254d4049cb6be4a2ccdab02edf0bd59860c603`, updated behavior references at `5143bf593aef900cc392b0255e8c722f838014a5`) | Integration/configuration/tool/routing references and adapted code; opt-in MCP Hub and shared Skill handover | Copyright © 2026 yetone; [retained MIT license](./src/lib/proxy/extensions/LICENSE.magpie) |
| Magpie community WorkBuddy adapter | Optional subscription protocol adapter | Copyright © 2026 magpie-community contributors; [retained MIT license](./src/lib/proxy/extensions/LICENSE.workbuddy); [original source snapshot](./docs/magpie-integration-research.md), WorkBuddy 0.1.47 / Zen Free 0.1.18 references at plugins `6a86762e26d3ff8e42d928c913a78f9c16da711e` |

October 31 updates use the fixed snapshots in [the upstream review](./docs/upstream-review-2026-10-31.md): TokenTracker `a9ef316f`, cc-switch `e49d12a5`, EasyCLIProxyAPI `64677d4b`, CLIProxyAPI `dbb70621`, Magpie `1e15a7a3` and community plugins `622f9503` (WorkBuddy 0.2.6). Adapted protocols retain their existing MIT notices. The large Claude Keychain writer is an AiTool implementation using Apple's Security API and receives secrets over stdin.

November 3 updates use the fixed snapshots in [the review](./docs/upstream-review-2026-11-03.md): TokenTracker `ce8bc2da`, cc-switch `7afceec1`, EasyCLIProxyAPI `68bfd041`, external CLIProxyAPI v8.0.53 `01b24f1f`, Magpie `93b1b490` and community plugins `7ea61197`. Adapted Pi usage, OpenCode models/protocols, quotas, native save locking and Hub metadata retain their existing MIT notices. New configuration-environment, credential-tag and bounded-response modules are AiTool implementations.

The numeric model-fingerprint detector is the MIT [lmfpd SDK 0.2.0 from the fixed community-plugin snapshot](https://github.com/magpie-community/plugins/tree/622f950392a020de8800efa87fee4bb88a0e21f7/packages/fingerprint/vendor/lmfpd-sdk), Copyright © 2026 xqy2006, vendored at `src/lib/proxy/fingerprint/vendor/lmfpd-sdk.mjs` with [its full license](./src/lib/proxy/fingerprint/vendor/LICENSE). AiTool adds abort propagation, restricted downloads, chunk/archive/decompression limits and SHA-256 verification. Reference data is fetched explicitly from the SDK's public sources and is not bundled; attribution does not claim that model rankings prove identity.

These notices distinguish source references, adapted code and separately downloaded executables. Keep the full retained licenses with their modules when packaging; the table does not replace license text. Docker separately fetches the core at image build time.

November 18 command-library conventions adapt Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` (`internal/library/commands.go` and `command_import.go`) under its retained MIT license. Native parameter and discovery contracts were checked against Pi `96667f342a8da98ec7969caee7f920ace104436f`, OpenCode `44b6938b2ad2895bdd89d5d5cf753fb01ca8e3dd` and the installed Gemini loader; those clients are not vendored. The scoped command SSOT, transactions, encrypted portability and authenticated UI/API are AiTool implementations.

Ollama Cloud balance/window conventions were checked against cc-switch `09678477ec19947f1ea67966a49271a1dddd308c` (`services/coding_plan.rs`) and Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` (`internal/provider/ollama_usage.go`), under their retained MIT notices. The bounded shared parser, scoped private account storage and authenticated explicit-query UI/API are AiTool implementations; neither upstream client is vendored by this feature.

Qwen console device-login and Token Plan usage contracts adapt Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` (`internal/provider/qianwen_plan.go` and `alibaba_usage.go`), under its retained MIT license, checked against the official QianWen CLI 1.10.0 behavior described in that fixed source. Scoped storage, bounded HTTP, login lifecycle and authenticated management UI/API are AiTool implementations; the official CLI is not vendored.

Qianfan console resource/pack, Cookie and renewal conventions adapt Magpie `81c666e1c23ec2ca550bd404a0d7891a862569c6` (`internal/provider/qianfan_plan.go`) under its retained MIT license. Independent native-pool parsing, scoped authenticated storage and management UI are AiTool implementations; no browser-cookie scanner or upstream client is vendored.

Antigravity ACP account/RPC/system-prompt/tool/history/parameter conventions adapt EasyCLIProxyAPI v0.3.110 `2a00436913c3d38e10f99b32b82f2f0f08767f2d` (`src-tauri/src/acp/`) under its [retained MIT license](./src/lib/proxy/extensions/acp/LICENSE.easy). The Node worker ownership, authenticated management UI, durable opt-out and signed accounting integration are AiTool implementations. Official Antigravity and CLIProxyAPI binaries are external and are not vendored by this feature.

## RunCat menu bar cat frames

The running-cat animation frames used by the macOS menu bar icon
(`TokenTrackerBar/TokenTrackerBar/Assets.xcassets/RunnerCat0…4.imageset`)
are from [menubar_runcat](https://github.com/Kyome22/menubar_runcat)
by Takuto Nakamura (Kyome22).

Copyright © 2019 Takuto Nakamura

Licensed under the Apache License, Version 2.0 (the "License");
you may not use these files except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

## Bot companion morphing engine

The vector morphing engine behind the `bot` pet character and its menu bar icon
(`dashboard/src/lib/bot/`, and the frame data generated from it by
`scripts/gen-bot-frames.cjs`) is from [bloub](https://github.com/jeremy-prt/bloub)
by Jérémy Perret, vendored unmodified at commit
[`b4bb3c1b5f93`](https://github.com/jeremy-prt/bloub/tree/b4bb3c1b5f93c7b87a2e8d620f667c4093d97749).

Note when re-vendoring: `dashboard/src/lib/bot/README.md` is ours, not upstream's, and
`decor.ts` / `skins.ts` are listed in `scripts/ui-hardcode/ui-hardcode-baseline.json`, so a
refresh needs that file re-copied and the baseline regenerated.

Copyright © 2026 Jérémy Perret

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Devin brand mark

`dashboard/public/brand-logos/devin.svg` is a monochrome vector trace of the
official Devin "nodes" mark published by Cognition at
`https://app.devin.ai/assets/pwa/apple-touch-icon.png` (also
`https://app.devin.ai/assets/pwa/pwa-icon-192.png`). The Devin name and logo
are trademarks of Cognition; the mark is bundled solely to identify the Devin
CLI source and subscription quota in the dashboard, recoloured to `currentColor` like the
other provider marks.
