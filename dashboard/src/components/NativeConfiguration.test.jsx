import { afterEach, expect, it, vi } from "vitest";
import { nativeRequest } from "./NativeConfiguration";
vi.mock("../lib/copy", () => ({ copy: key => key }));
vi.mock("../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({}) }));
afterEach(() => vi.unstubAllGlobals());
it.each([
  [409, "NATIVE_CONFIG_CONFLICT", "native_config.conflict"],
  [400, "NATIVE_DIRECTORY_ABSOLUTE", "config_directory.absolute"],
  [400, "NATIVE_DIRECTORY_EXISTING", "config_directory.existing"],
  [400, "NATIVE_SCHEMA_UNSUPPORTED", "zcode_native.unsupported"],
  [400, "NATIVE_OUTPUT_BUDGET", "zcode_native.output_budget"],
  [400, "NATIVE_SUBAGENT_FIELDS", "zcode_native.subagent_fields"],
  [400, "NATIVE_RECOVERY_INVALID", "zcode_native.recovery_error"],
])("renders localized recovery copy for native status %s / %s", async (status, code, key) => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status, json: async () => ({ ok: false, code, error: "English backend diagnostic" }) })));
  await expect(nativeRequest("zcode/native", "PUT", {})).rejects.toThrow(key);
});
it("does not expose raw network diagnostics in the native editor", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed at a private endpoint"); }));
  await expect(nativeRequest("environments")).rejects.toThrow("shared.error");
});
