import React from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button, Input, Select } from "../ui/components";
import { copy } from "../lib/copy";
import { detectedForge, repositoryConfigKey, repositoryLabel, repositoryErrorCopy } from "../lib/skill-repository";

export function RepositoryFailures({ errors, busy, onRetry }) {
  if (!errors.length) return null;
  return <div className="mb-4 space-y-2" role="alert">
    <p className="text-sm font-medium text-red-700 dark:text-red-300">{copy("skills.repo.discovery_unavailable")}</p>
    {errors.map(item => <p key={item.source} className="break-words text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("skills.repo.discovery_error", { name: item.source, error: repositoryErrorCopy(item.error) })}</p>)}
    <Button type="button" variant="secondary" disabled={busy} onClick={onRetry}>{copy("skills.repo.retry")}</Button>
  </div>;
}

export function RepoManager({ repos, draft, onDraft, busyKey, onAdd, onRemove, error }) {
  const busy = Boolean(busyKey);
  const inferred = detectedForge(draft.url.trim());
  const options = ["auto", "github", "gitlab", "gitea", "forgejo"].map(value => ({ value, label: copy(`skills.repo.forge.${value}`) }));
  return <section aria-label={copy("skills.repo.manage")} className="rounded-lg border border-oai-gray-200 bg-oai-white p-4 dark:border-oai-gray-800 dark:bg-oai-gray-950">
    <form onSubmit={event => { event.preventDefault(); onAdd(); }} className="space-y-3">
      <div>
        <label htmlFor="skill-repository-url" className="mb-1 block text-sm font-medium">{copy("skills.repo.url")}</label>
        <Input id="skill-repository-url" value={draft.url} disabled={busy} onChange={event => onDraft({ ...draft, url: event.target.value })} placeholder={copy("skills.repo.placeholder")} className="w-full" aria-describedby="skill-repository-hint" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div><label htmlFor="skill-repository-forge" className="mb-1 block text-sm font-medium">{copy("skills.repo.hosting")}</label>
          <Select id="skill-repository-forge" ariaLabel={copy("skills.repo.hosting")} value={draft.forge} onValueChange={value => onDraft({ ...draft, forge: value })} options={options} disabled={busy} className="w-full" matchTriggerWidth />
        </div>
        <div><label htmlFor="skill-repository-ref" className="mb-1 block text-sm font-medium">{copy("skills.repo.ref")}</label>
          <Input id="skill-repository-ref" value={draft.ref} disabled={busy} onChange={event => onDraft({ ...draft, ref: event.target.value })} placeholder={copy("skills.repo.ref_placeholder")} className="w-full" />
        </div>
        <div><label htmlFor="skill-repository-directory" className="mb-1 block text-sm font-medium">{copy("skills.repo.directory")}</label>
          <Input id="skill-repository-directory" value={draft.directory} disabled={busy} onChange={event => onDraft({ ...draft, directory: event.target.value })} placeholder={copy("skills.repo.directory_placeholder")} className="w-full" />
        </div>
      </div>
      <p id="skill-repository-hint" className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{draft.forge === "auto" && inferred ? copy("skills.repo.detected", { forge: copy(`skills.repo.forge.${inferred}`) }) : copy("skills.repo.hosting_hint")}</p>
      <p className="text-sm text-oai-gray-600 dark:text-oai-gray-400">{copy("skills.repo.scope_hint")}</p>
      {error ? <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{error}</p> : null}
      <Button type="submit" variant="secondary" size="md" disabled={busy || !draft.url.trim()}>
        {busyKey === "repo:add" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <Plus className="mr-1.5 h-4 w-4" aria-hidden />}{copy("skills.repo.add")}
      </Button>
    </form>
    {repos.length ? <ul className="mt-4 divide-y divide-oai-gray-200 dark:divide-oai-gray-800">
      {repos.map(repo => { const key = repositoryConfigKey(repo), removing = busyKey === `repo:${key}`;
        return <li key={key} className="flex items-center justify-between gap-3 py-3">
          <div className="min-w-0"><p className="break-all text-sm font-medium">{repositoryLabel(repo)}</p><p className="break-all text-xs text-oai-gray-600 dark:text-oai-gray-400">{copy(`skills.repo.forge.${repo.forge || "github"}`)} · {repo.refPath || repo.ref || repo.branch} · {repo.directory || "."}</p></div>
          <Button type="button" variant="ghost" size="md" disabled={busy} onClick={() => onRemove(repo)} className="h-10 w-10 shrink-0 p-0" aria-label={copy("skills.repo.remove_named", { name: repositoryLabel(repo) })}>{removing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}</Button>
        </li>;
      })}
    </ul> : null}
  </section>;
}
