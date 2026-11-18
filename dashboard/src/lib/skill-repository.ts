import { copy } from "./copy";
type Row = Record<string, any>;
export function repositoryErrorCopy(error: unknown) {
  const message = String(error instanceof Error ? error.message : error || "");
  if (message === copy("skills.error.generic")) return message;
  if (/Select the hosting type/.test(message)) return copy("skills.repo.error.hosting");
  if (/rate.limit/i.test(message)) return copy("skills.repo.error.rate_limit");
  const status = message.match(/(?:Repository HTTP|HTTP)\s+(\d{3})/);
  if (status) return copy("skills.repo.error.http", { status: status[1] });
  if (/time.?out|aborted/i.test(message)) return copy("skills.repo.error.timeout");
  if (/changed|conflict/i.test(message)) return copy("skills.repo.error.conflict");
  if (/limit|too large|incomplete/i.test(message)) return copy("skills.repo.error.limit");
  if (/Invalid|Use |Unsupported|does not match|credentials|ref URL/i.test(message)) return copy("skills.repo.error.invalid");
  return copy("skills.repo.error.unavailable");
}
function fields(row: Row) {
  const source = row.repositorySource || row;
  return { forge: source.forge || row.repoForge || "github", host: source.host || row.repoHost || "github.com", namespace: source.namespace || source.owner || row.repoOwner, repository: source.repository || source.name || row.repoName, ref: source.ref || source.branch || row.repoBranch || "main", directory: source.directory || ".", refPath: source.refPath || "" };
}
export function repositoryIdentity(row: Row) {
  const s = fields(row);
  return `${s.forge}:https://${s.host}/${s.namespace}/${s.repository}`.toLowerCase();
}
export function repositoryConfigKey(row: Row) {
  const s = fields(row);
  return `${repositoryIdentity(row)}@${s.ref}:${s.directory}:${s.refPath}`;
}
export function repositoryLabel(row: Row) {
  const s = fields(row);
  return s.namespace && s.repository ? `${s.host}/${s.namespace}/${s.repository}` : null;
}
export function skillRepositoryKey(row: Row) {
  const s = fields(row);
  if (!s.namespace || !s.repository) return row.key || row.id || `local:${row.directory}`;
  const source = s.forge === "github" && s.host === "github.com" ? `${s.namespace}/${s.repository}` : repositoryIdentity(row);
  return `${source}:${row.sourceDirectory || row.directory}`;
}
export function repositoryHref(row: Row) {
  const s = fields(row);
  if (!s.namespace || !s.repository) return null;
  try {
    const url = new URL(`https://${s.host}`);
    if (url.host !== s.host || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return `${url.origin}/${String(s.namespace).split("/").map(encodeURIComponent).join("/")}/${encodeURIComponent(s.repository)}`;
  } catch { return null; }
}
export function detectedForge(raw: string) {
  if (!raw.includes("://")) return raw.includes("/") ? "github" : "";
  try { return ({ "github.com": "github", "gitlab.com": "gitlab", "codeberg.org": "forgejo" } as Record<string, string>)[new URL(raw).host.toLowerCase()] || ""; } catch { return ""; }
}
