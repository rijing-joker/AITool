import { describe, expect, it } from "vitest";
import { maskIdentifier, maskSensitiveText } from "./privacy-mask";

describe("maskIdentifier", () => {
  it.each([
    ["abcd", "***"],
    ["alice", "a***e"],
    ["alice@example.com", "al***@e***.com"],
    ["  my-gcp-project-123456  ", "my***56"],
  ])("masks %j", (value, expected) => {
    expect(maskIdentifier(value)).toBe(expected);
  });
});

describe("maskSensitiveText", () => {
  it("returns empty text unchanged and applies only the generic patterns without identities", () => {
    expect(maskSensitiveText("")).toBe("");
    expect(maskSensitiveText("mail bob@test.io via http://alice:password@proxy.test")).toBe("mail b***@t***.io via http://***@proxy.test");
  });

  // Regression: identities were replaced in list order, so a shorter identity
  // consumed the text of a longer one and left the rest of it visible.
  it.each([
    [["alice", "alice@example.com"]],
    [["alice@example.com", "alice"]],
  ])("masks longer overlapping identities before shorter ones, in order %j", (identities) => {
    expect(maskSensitiveText("antigravity-alice_example_com.json", identities)).toBe("antigravity-al***@e***.com.json");
    expect(maskSensitiveText("codex-alice@example.com.json", identities)).toBe("codex-al***@e***.com.json");
    expect(maskSensitiveText("Alice@Example.com and alice", identities)).toBe("al***@e***.com and a***e");
  });

  it("prefers the longest variant across identities, not only within one", () => {
    expect(maskSensitiveText("antigravity-alice_example_com.json", ["example", "alice@example.com"])).toBe("antigravity-al***@e***.com.json");
    expect(maskSensitiveText("example and my-gcp-project-123456", ["my-gcp-project", "example", "my-gcp-project-123456"])).toBe("e***e and my***56");
  });

  it("replaces every occurrence once and never rescans a mask for a shorter identity", () => {
    expect(maskSensitiveText("alice@example.com, alice, com", ["com", "alice@example.com", "alice"])).toBe("al***@e***.com, a***e, ***");
    expect(maskSensitiveText("alice@example.com", ["alice@example.com", "com"])).toBe("al***@e***.com");
  });

  it("ignores identities shorter than three characters", () => {
    expect(maskSensitiveText("a-1 b-2 ab", ["a-1", "b", "ab", "  "])).toBe("*** b-2 ab");
  });

  // Regression: the mask was passed to String.replace as a replacement string,
  // so `$&` / `$$` inside an identity were interpreted as replacement patterns
  // and `$&` re-inserted the unmasked identity.
  it("keeps replacement sequences inside identities literal", () => {
    expect(maskSensitiveText("id=$&project-9999", ["$&project-9999"])).toBe("id=$&***99");
    expect(maskSensitiveText("Account: $&dev@example.com", ["$&dev@example.com"])).toBe("Account: $&***@e***.com");
    expect(maskSensitiveText("id=$$project-9999", ["$$project-9999"])).toBe("id=$$***99");
  });

  it("masks known identities before the generic email and URL userinfo patterns", () => {
    const masked = maskSensitiveText("alice_example_com.json my-gcp-project-123456 http://alice:password@proxy.test bob@test.io", ["alice@example.com", "my-gcp-project-123456"]);
    expect(masked).not.toMatch(/alice|123456|password|bob/);
    expect(masked).toContain("my***56");
    expect(masked).toContain("http://***@proxy.test");
  });
});
