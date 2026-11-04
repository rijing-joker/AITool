import React from "react";
import { useAccountView } from "../contexts/AccountViewContext.jsx";
import { copy } from "../lib/copy";
export function DataReadScope() {
  const { accountView, localHost, setReadScope, canReadAccount } = useAccountView();
  if (!localHost || !setReadScope) return null;
  return <label className="inline-flex flex-wrap items-center gap-2 text-xs text-oai-gray-600 dark:text-oai-gray-300">
    <span>{copy("data_scope.label")}</span>
    <select className="h-10 rounded-md border border-oai-gray-300 bg-transparent px-2 dark:border-oai-gray-700" value={accountView ? "account" : "local"} onChange={event => setReadScope(event.target.value)}>
      <option value="local">{copy("data_scope.local")}</option>
      <option value="account" disabled={!canReadAccount}>{copy("data_scope.account")}</option>
    </select>
    <span>{copy("data_scope.hint")}</span>
  </label>;
}
