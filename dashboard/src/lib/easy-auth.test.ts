import { describe, expect, it } from "vitest";
import { oauthModelProvidersFromAuthFiles, providerKeyForFile, providerLabelForFile } from "./easy-auth";

describe("auth file provider recognition", () => {
  it("recognises the google-ultra credential type", () => {
    const file = { name: "google-ultra-account.json", type: "google-ultra" };
    expect(providerKeyForFile(file)).toBe("google-ultra");
    expect(providerLabelForFile(file)).toBe("Google AI Ultra");
    expect(providerLabelForFile({ type: "google_ultra" })).toBe("Google AI Ultra");
    expect(providerLabelForFile({ provider: "googleultra" })).toBe("Google AI Ultra");
    expect(oauthModelProvidersFromAuthFiles([file])).toContain("google-ultra");
  });

  it("keeps existing provider labels and keys unchanged", () => {
    expect(providerLabelForFile({ type: "anthropic" })).toBe("Claude");
    expect(providerLabelForFile({ type: "anti-gravity" })).toBe("Antigravity");
    expect(providerLabelForFile({ type: "xai" })).toBe("xAI");
    expect(providerLabelForFile({ type: "cognition" })).toBe("Devin");
    expect(providerKeyForFile({ provider: "openai" })).toBe("openai");
    expect(providerLabelForFile({ provider: "openai" })).toBe("Openai");
    expect(providerKeyForFile({ type: "anthropic" })).toBe("claude");
  });
});
