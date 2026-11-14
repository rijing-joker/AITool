import React from "react";
import { ArrowDown, ArrowUp, ChevronDown, Download, GripVertical, Plus, Trash2 } from "lucide-react";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { copy } from "../lib/copy";
import { ModelDropdown } from "./provider-model-dropdown";
import { FetchedModelPicker } from "./provider-fetched-model-picker";
import { showToast } from "../ui/components/Toast";

// Codex model mapping editor — port of cc-switch's catalog table: each row
// (menu display name, requested model, context window, reasoning levels)
// becomes one entry in the model catalog file that config.toml's
// model_catalog_json points at, feeding Codex's /model menu. Rows live in
// provider meta (codexCatalogModels); the backend renders the file on switch.

// Mirror of the backend's CODEX_REASONING_LEVELS (ascending depth).
const CODEX_REASONING_LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

// Mirror of the backend pricing.normalizeModelId — the models.dev metadata
// map from /api/proxy/pricing?include=1 is keyed by the same normalized ids.
function normalizeModelId(modelId) {
  const raw = String(modelId ?? "");
  const afterSlash = raw.slice(raw.lastIndexOf("/") + 1);
  const beforeColon = afterSlash.split(":")[0] ?? "";
  let normalized = beforeColon.trim().replace(/@/g, "-").toLowerCase();
  if (normalized.endsWith("[1m]")) {
    normalized = normalized.slice(0, -4).trim();
  }
  return normalized;
}

function metadataForModel(modelMetadata, modelId) {
  if (!modelMetadata) return null;
  const entry = modelMetadata[normalizeModelId(modelId)];
  if (!entry) return null;
  const contextWindow = Number.isFinite(entry.contextWindow) && entry.contextWindow > 0 ? String(Math.trunc(entry.contextWindow)) : "";
  const levels = Array.isArray(entry.reasoningEfforts)
    ? CODEX_REASONING_LEVELS.filter((level) => entry.reasoningEfforts.includes(level))
    : [];
  return { contextWindow, levels, inputModalities: entry.inputModalities };
}

// Only blank fields are filled — user-entered values always win
// (cc-switch's fillCodexCatalogModel rule). Returns the patch or null.
function fillRowMetadata(row, modelId, modelMetadata) {
  const metadata = metadataForModel(modelMetadata, modelId);
  if (!metadata) return null;
  const patch = {};
  if (!String(row.contextWindow ?? "").trim() && metadata.contextWindow) patch.contextWindow = metadata.contextWindow;
  if (!(row.reasoningLevels || []).length && metadata.levels.length) patch.reasoningLevels = metadata.levels;
  if (!row.inputModalities?.length && metadata.inputModalities?.length) patch.inputModalities = metadata.inputModalities;
  return Object.keys(patch).length > 0 ? patch : null;
}

function RowInput({ value, onChange, placeholder, ariaLabel, numeric }) {
  return (
    <input
      type="text"
      value={String(value ?? "")}
      onChange={(event) => {
        const next = numeric ? event.target.value.replace(/[^\d]/g, "") : event.target.value;
        onChange(next);
      }}
      placeholder={placeholder || ""}
      autoComplete="off"
      spellCheck={false}
      aria-label={ariaLabel}
      className="h-10 w-full rounded-md border border-oai-gray-200 bg-white px-2 py-1.5 font-mono text-xs text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-950 dark:text-white"
    />
  );
}

function ReasoningLevelsPicker({ levels, defaultLevel, onLevelsChange, onDefaultLevelChange }) {
  const selected = CODEX_REASONING_LEVELS.filter((level) => (levels || []).includes(level));
  const summaryLabel = selected.length > 0 ? selected.join(", ") : copy("pswitch.catalog.levels_unset");
  // Precomputed for the JSX below (the ui-hardcode JSX text scan reads bare
  // `> 0 ?` spans as raw text).
  let hasSelection = false;
  for (const level of selected) {
    if (level) hasSelection = true;
  }

  const toggleLevel = (level) => {
    const picked = selected.includes(level) ? selected.filter((item) => item !== level) : [...selected, level];
    const next = CODEX_REASONING_LEVELS.filter((item) => picked.includes(item));
    onLevelsChange(next);
    if (defaultLevel && !next.includes(defaultLevel)) onDefaultLevelChange("");
  };

  return (
    <details className="rounded-md border border-oai-gray-200 bg-white px-2 py-1.5 dark:border-oai-gray-800 dark:bg-oai-gray-950">
      <summary
        className="flex min-h-6 cursor-pointer list-none items-center justify-between gap-1 text-xs text-oai-gray-600 dark:text-oai-gray-300"
        aria-label={copy("pswitch.catalog.col_reasoning")}
      >
        <span className="min-w-0 truncate">{summaryLabel}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-oai-gray-400" />
      </summary>
      <div className="mt-2 space-y-1 border-t border-oai-gray-100 pt-2 dark:border-oai-gray-800">
        {CODEX_REASONING_LEVELS.map((level) => (
          <label
            key={level}
            className="flex cursor-pointer items-center gap-1.5 py-0.5 font-mono text-xs text-oai-gray-600 dark:text-oai-gray-300"
          >
            <input
              type="checkbox"
              checked={selected.includes(level)}
              onChange={() => toggleLevel(level)}
              className="h-3 w-3 rounded border-oai-gray-300 accent-oai-brand-500"
            />
            {level}
          </label>
        ))}
        {hasSelection ? (
          <label className="block border-t border-oai-gray-100 pt-1.5 text-[10px] uppercase tracking-wide text-oai-gray-400 dark:border-oai-gray-800">
            {copy("pswitch.catalog.levels_default")}
            <select
              value={defaultLevel || ""}
              onChange={(event) => onDefaultLevelChange(event.target.value)}
              aria-label={copy("pswitch.catalog.levels_default")}
              className="mt-1 w-full rounded-md border border-oai-gray-200 bg-white px-1.5 py-1 font-mono text-xs text-oai-black focus:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:border-oai-gray-800 dark:bg-oai-gray-900 dark:text-white"
            >
              <option value="">—</option>
              {selected.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </details>
  );
}
function SortableCatalogRow({ id, label, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`flex items-start gap-2 ${isDragging ? "relative z-10 bg-white dark:bg-oai-gray-950" : ""}`}>
    <button ref={setActivatorNodeRef} type="button" aria-label={label} {...attributes} {...listeners} className="flex h-10 w-10 shrink-0 touch-none items-center justify-center rounded-md text-oai-gray-500 hover:bg-oai-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oai-brand-500 dark:hover:bg-oai-gray-800"><GripVertical className="h-4 w-4" /></button>
    <div className="min-w-0 flex-1">{children}</div>
  </div>;
}

export function CodexCatalogEditor({ models, onChange, fetchedModels, fetchState, onFetch, defaultModel, onAddToMapping, modelMetadata, officialModelsReason }) {
  const rows = Array.isArray(models) ? models : [];
  const rowIds = React.useRef(new WeakMap());
  const nextRowId = React.useRef(0);
  const identify = row => {
    if (!rowIds.current.has(row)) rowIds.current.set(row, `catalog-${++nextRowId.current}`);
    return rowIds.current.get(row);
  };
  const ids = rows.map(identify);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const hasFetched = Array.isArray(fetchedModels);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const previousFetched = React.useRef(fetchedModels);
  React.useEffect(() => {
    if (fetchedModels !== previousFetched.current) {
      setPickerOpen(Array.isArray(fetchedModels));
      previousFetched.current = fetchedModels;
    }
  }, [fetchedModels]);

  const updateRow = (index, patch) => {
    onChange(rows.map((row, i) => {
      if (i !== index) return row;
      const next = { ...row, ...patch }; rowIds.current.set(next, identify(row)); return next;
    }));
  };
  const removeRow = (index) => {
    const next = rows.filter((row, i) => i !== index);
    onChange(next.length > 0 ? next : undefined);
  };
  const addRow = () => {
    onChange([...rows, { model: "", displayName: "", contextWindow: "", reasoningLevels: [], defaultReasoningLevel: "" }]);
  };
  const configuredIds = new Set(rows.map((row) => String(row.model || "").trim()).filter(Boolean));
  // Picked models become rows named after the model id; known context
  // windows and reasoning levels are filled from the models.dev metadata
  // (cc-switch's handleAddFetchedCatalogRows + fillCatalogRowMetadata).
  const applyFetchedRows = (ids) => {
    const selected = new Set(ids);
    const present = new Set(configuredIds);
    const additions = [];
    for (const id of ids) {
      if (!id || present.has(id)) continue;
      present.add(id);
      const row = { model: id, displayName: id, contextWindow: "", reasoningLevels: [], defaultReasoningLevel: "" };
      const patch = fillRowMetadata(row, id, modelMetadata);
      additions.push(patch ? { ...row, ...patch } : row);
    }
    const kept = rows.filter(row => !String(row.model || "").trim() || selected.has(String(row.model).trim()));
    const next = [...kept, ...additions];
    onChange(next.length ? next : undefined);
    setPickerOpen(false);
  };
  const selectRowModel = (index, row, model) => {
    const patch = fillRowMetadata(row, model, modelMetadata);
    updateRow(index, {
      model,
      displayName: String(row.displayName || "").trim() ? row.displayName : model,
      ...(patch || {}),
    });
    if (patch) showToast({ title: copy("pswitch.catalog.filled", { model }) });
  };

  const trimmedDefault = String(defaultModel || "").trim();
  // Loops, not .some(): the ui-hardcode JSX text scan reads a brace-free
  // arrow before `return (` as raw text.
  let defaultInCatalog = false;
  for (const row of rows) {
    if (String(row.model || "").trim() === trimmedDefault && trimmedDefault) defaultInCatalog = true;
  }
  let hasRows = false;
  for (const row of rows) {
    if (row) hasRows = true;
  }
  const showNotInCatalog = hasRows && !!trimmedDefault && !defaultInCatalog;

  return (
    <div>
      {officialModelsReason ? (
        <p className="mb-2 text-xs text-oai-amber-600 dark:text-oai-amber-400">
          {copy(officialModelsReason === "noCli" ? "pswitch.catalog.official.no_cli" : "pswitch.catalog.official.failed")}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-oai-gray-700 dark:text-oai-gray-300">
          {copy("pswitch.catalog.title")}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => hasFetched ? setPickerOpen(true) : onFetch()}
            disabled={fetchState === "loading"}
            className="inline-flex items-center gap-1 text-xs font-medium text-oai-brand-600 hover:underline disabled:opacity-50 dark:text-oai-brand-400"
          >
            <Download className="h-3 w-3" />
            {copy(fetchState === "loading" ? "pswitch.models.fetching" : hasFetched ? "pswitch.catalog.choose" : "pswitch.models.fetch")}
          </button>
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1 text-xs font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
          >
            <Plus className="h-3 w-3" />
            {copy("pswitch.catalog.add_model")}
          </button>
        </div>
      </div>
      <p className="mt-1 text-xs text-oai-gray-400 dark:text-oai-gray-500">{copy("pswitch.catalog.hint")}</p>
      {pickerOpen ? <FetchedModelPicker fetchedModels={fetchedModels} configuredIds={configuredIds} modelMetadata={modelMetadata} fetchState={fetchState} onFetch={onFetch} onApply={applyFetchedRows} onClose={() => setPickerOpen(false)} /> : null}
      {hasRows ? (
        <div className="mt-2 space-y-2">
          <div className="ml-12 hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px_150px_128px] gap-2 px-0.5 text-[10px] font-medium uppercase tracking-wide text-oai-gray-400 md:grid">
            <span>{copy("pswitch.catalog.col_display")}</span>
            <span>{copy("pswitch.catalog.col_model")}</span>
            <span>{copy("pswitch.catalog.col_context")}</span>
            <span>{copy("pswitch.catalog.col_reasoning")}</span>
            <span />
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
            if (over && active.id !== over.id) onChange(arrayMove(rows, ids.indexOf(active.id), ids.indexOf(over.id)));
          }}>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {rows.map((row, index) => (
            <SortableCatalogRow key={ids[index]} id={ids[index]} label={copy("pswitch.provider.drag_handle", { name: row.displayName || row.model || String(index + 1) })}>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px_150px_128px]">
              <RowInput
                value={row.displayName}
                onChange={(value) => updateRow(index, { displayName: value })}
                placeholder={copy("pswitch.catalog.col_display")}
                ariaLabel={copy("pswitch.catalog.col_display")}
              />
              <div className="flex min-w-0 gap-1">
                <RowInput
                  value={row.model}
                  onChange={(value) => updateRow(index, { model: value })}
                  placeholder={copy("pswitch.catalog.col_model")}
                  ariaLabel={copy("pswitch.catalog.col_model")}
                />
                {hasFetched ? (
                  <ModelDropdown
                    models={fetchedModels}
                    onSelect={(model) => selectRowModel(index, row, model)}
                  />
                ) : null}
              </div>
              <RowInput
                value={row.contextWindow}
                onChange={(value) => updateRow(index, { contextWindow: value })}
                placeholder="262144"
                ariaLabel={copy("pswitch.catalog.col_context")}
                numeric
              />
              <ReasoningLevelsPicker
                levels={row.reasoningLevels}
                defaultLevel={row.defaultReasoningLevel}
                onLevelsChange={(levels) => updateRow(index, { reasoningLevels: levels })}
                onDefaultLevelChange={(level) => updateRow(index, { defaultReasoningLevel: level })}
              />
              <div className="flex items-start gap-1">
                <button type="button" disabled={index === 0} onClick={() => onChange(arrayMove(rows, index, index - 1))} aria-label={copy("pswitch.catalog.move_up")} title={copy("pswitch.catalog.move_up")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-oai-gray-200 text-oai-gray-600 hover:bg-oai-gray-100 disabled:opacity-40 dark:border-oai-gray-700 dark:text-oai-gray-300 dark:hover:bg-oai-gray-800"><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" disabled={index === rows.length - 1} onClick={() => onChange(arrayMove(rows, index, index + 1))} aria-label={copy("pswitch.catalog.move_down")} title={copy("pswitch.catalog.move_down")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-oai-gray-200 text-oai-gray-600 hover:bg-oai-gray-100 disabled:opacity-40 dark:border-oai-gray-700 dark:text-oai-gray-300 dark:hover:bg-oai-gray-800"><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
              <button
                type="button"
                onClick={() => removeRow(index)}
                aria-label={copy("pswitch.action.delete")}
                title={copy("pswitch.action.delete")}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-oai-gray-500 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-oai-gray-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              </div>
              <div className="md:col-span-5 flex flex-col gap-1.5 text-xs">
                <label className="flex min-h-10 flex-wrap items-center gap-3">
                  <span className="font-medium text-oai-gray-700 dark:text-oai-gray-200">{copy("pswitch.catalog.tool_search")}</span>
                  <select aria-label={copy("pswitch.catalog.tool_search")} value={typeof row.supportsSearchTool === "boolean" ? String(row.supportsSearchTool) : "auto"}
                    onChange={event => updateRow(index, { supportsSearchTool: event.target.value === "auto" ? undefined : event.target.value === "true" })}
                    className="h-10 rounded-lg border border-oai-gray-200 bg-white px-3 text-oai-gray-700 dark:border-oai-gray-700 dark:bg-oai-gray-900 dark:text-oai-gray-200">
                    <option value="auto">{copy("pswitch.catalog.tool_search_auto")}</option>
                    <option value="true">{copy("pswitch.catalog.tool_search_on")}</option>
                    <option value="false">{copy("pswitch.catalog.tool_search_off")}</option>
                  </select>
                </label>
                <p className="text-oai-gray-500 dark:text-oai-gray-400">{copy("pswitch.catalog.tool_search_hint")}</p>
              </div>
              <details className="md:col-span-5 rounded-md border border-oai-gray-200 bg-white px-2 py-1.5 dark:border-oai-gray-800 dark:bg-oai-gray-950">
                <summary
                  className="flex cursor-pointer list-none items-center justify-between gap-1 text-xs text-oai-gray-600 dark:text-oai-gray-300"
                  aria-label={copy("pswitch.catalog.col_instructions")}
                >
                  <span className="min-w-0 truncate">
                    {String(row.baseInstructions || "").trim()
                      ? copy("pswitch.catalog.instructions_set")
                      : copy("pswitch.catalog.col_instructions")}
                  </span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-oai-gray-400" />
                </summary>
                <textarea
                  aria-label={copy("pswitch.catalog.col_instructions")}
                  rows={5}
                  spellCheck={false}
                  value={String(row.baseInstructions || "")}
                  onChange={(event) => updateRow(index, { baseInstructions: event.currentTarget.value })}
                  placeholder={copy("pswitch.catalog.instructions_placeholder")}
                  className="mt-2 w-full resize-y rounded-md border border-oai-gray-200 bg-oai-gray-50 p-2 font-mono text-xs leading-relaxed dark:border-oai-gray-800 dark:bg-oai-gray-900"
                />
                <p className="mt-1 text-[10px] text-oai-gray-400 dark:text-oai-gray-500">
                  {copy("pswitch.catalog.instructions_hint")}
                </p>
              </details>
            </div>
            </SortableCatalogRow>
          ))}
          </SortableContext>
          </DndContext>
        </div>
      ) : null}
      {showNotInCatalog ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-oai-gray-400 dark:text-oai-gray-500">
          {copy("pswitch.catalog.not_in_catalog")}
          <button
            type="button"
            onClick={onAddToMapping}
            className="font-medium text-oai-brand-600 hover:underline dark:text-oai-brand-400"
          >
            {copy("pswitch.catalog.add_to_mapping")}
          </button>
        </p>
      ) : null}
    </div>
  );
}

export default CodexCatalogEditor;
