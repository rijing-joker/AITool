import { describe, expect, it } from "vitest";
import { detectedForge, repositoryConfigKey, repositoryHref, repositoryIdentity, repositoryLabel, skillRepositoryKey } from "./skill-repository";
describe("Skill repository presentation identities", () => {
  it("preserves old GitHub IDs and separates same-name host and port sources", () => {
    const legacy = { repoOwner: "o", repoName: "r", directory: "review" };
    const other = { ...legacy, repositorySource: { forge: "gitea", host: "forge.test:8443", namespace: "o", repository: "r", ref: "feature/x" } };
    expect(skillRepositoryKey(legacy)).toBe("o/r:review");
    expect(skillRepositoryKey(other)).not.toBe(skillRepositoryKey(legacy));
    expect(repositoryIdentity(other)).not.toBe(repositoryIdentity({ ...other, repositorySource: { ...other.repositorySource, host: "forge.test" } }));
    expect(repositoryLabel(other)).toBe("forge.test:8443/o/r");
    expect(repositoryHref(other)).toBe("https://forge.test:8443/o/r");
  });
  it("keeps slash refs and nested namespaces and rejects an unsafe displayed host", () => {
    const row = { forge: "gitlab", host: "gitlab.test", namespace: "group/team", repository: "r", ref: "branch/x", directory: "skills" };
    expect(repositoryConfigKey(row)).toContain("@branch/x:skills");
    expect(repositoryHref(row)).toBe("https://gitlab.test/group/team/r");
    expect(repositoryHref({ ...row, host: "key@gitlab.test" })).toBeNull();
    expect(detectedForge("https://gitlab.test/group/team/r")).toBe("");
    expect(detectedForge("https://codeberg.org/o/r")).toBe("forgejo");
  });
});
