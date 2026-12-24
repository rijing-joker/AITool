import { describe, expect, it } from "vitest";
import { authFileHealth, oauthModelProvidersFromAuthFiles, providerKeyForFile, providerLabelForFile } from "./easy-auth";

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

it("normalizes GitHub Copilot and keeps historical appeals separate from current suspensions", () => {
  const file = { name: "copilot.json", type: "github-copilot" };
  expect(providerKeyForFile(file)).toBe("copilot");
  expect(providerLabelForFile(file)).toBe("GitHub Copilot");
  expect(oauthModelProvidersFromAuthFiles([file])).toContain("copilot");
  const blocked = { disabled: true, status_message: "tos_violation", tos_appeal_url: "https://example.test/appeal" };
  expect(authFileHealth(blocked)).toMatchObject({ suspension: "current", appealUrl: blocked.tos_appeal_url, message: "" });
  for (const bad of ["javascript:alert(1)", "http://example.test", "https://", "https://user:pass@example.com"]) {
    expect(authFileHealth({ ...blocked, tos_appeal_url: bad }).appealUrl).toBeUndefined();
  }
  const past = authFileHealth({ ...blocked, status_message: "" });
  expect(past.suspension).toBe("historical");
  expect(past.appealUrl).toBeUndefined();
  expect(authFileHealth({ ...blocked, disabled: false }).suspension).toBeUndefined();
});
